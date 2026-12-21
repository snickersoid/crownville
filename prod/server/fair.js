import db from './db.js';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ITEM_CONFIG, addItems } from './items.js';
import { SHOP_CATALOG } from './shop.js';
import { addSpendEntry } from './wallet-history.js';
import { TAROT_PHRASES, tarotCardLuck } from './tarot-voice.js';
import { goldCostForTon, getGoldPerTon } from './gold-pricing.js';
import { creditSystem } from './system-treasury.js';
import { ARTIFACT_CONFIG, newArtifactInstance } from './artifacts.js';
import { getUiIcons } from './game.js';
import { notifyPlayer } from './notify.js';
import { isWinter, WINTER_STARTS_AT } from './winter.js';
import { tt } from './_ticktimer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_UPLOADS = path.join(__dirname, 'data', 'uploads');
const CLIENT_UPLOADS = path.join(__dirname, '..', 'client', 'dist', 'uploads');

const RES_UI_KEYS = { gold: 'res_gold', food: 'res_food', wood: 'res_wood', ore: 'res_ore' };

// Owner Oleg 2026-08-08: рулетка остановлена по запросу владельца. Поставь false, чтобы снова открыть.
// Oleg 2026-08-08: ТОН-дроп снижен (weight ×0.01 + amount ×⅓), рулетку снова открываем.
const ROULETTE_STOPPED = false;
const ROULETTE_STOPPED_MSG = 'Рулетка временно остановлена';

function wheelAssetExists(iconPath) {
  if (!iconPath?.startsWith('/uploads/')) return false;
  const name = iconPath.slice('/uploads/'.length);
  return fs.existsSync(path.join(SERVER_UPLOADS, name))
    || fs.existsSync(path.join(CLIENT_UPLOADS, name));
}

/** Use PNG only when the file is actually deployed; otherwise keep sector emoji. */
function asWheelIcon(candidate, emojiFallback) {
  if (typeof candidate === 'string' && candidate.startsWith('/uploads/')) {
    return wheelAssetExists(candidate) ? candidate : emojiFallback;
  }
  return emojiFallback;
}

function wheelResIcon(resource, fallback) {
  const ui = getUiIcons();
  return asWheelIcon(ui[RES_UI_KEYS[resource]], fallback);
}

function wheelItemIcon(itemId, fallback) {
  return asWheelIcon(ITEM_CONFIG[itemId]?.icon, fallback);
}

function wheelTonIcon(fallback) {
  return asWheelIcon(getUiIcons().currency_ton, fallback);
}

function wheelFreeSpinIcon(fallback) {
  return asWheelIcon(getUiIcons().ui_clock, fallback);
}

function wheelPaidSpinIcon(fallback) {
  return asWheelIcon(getUiIcons().ui_boost, fallback);
}

function wheelArtifactIcon(rarity, fallback) {
  const pool = ARTIFACT_KINDS_BY_RARITY[rarity] || [];
  for (const kind of pool) {
    const icon = ARTIFACT_CONFIG[kind]?.icon;
    if (icon?.startsWith('/') && wheelAssetExists(icon)) return icon;
  }
  return asWheelIcon(getUiIcons().nav_forge, fallback);
}

function resolveSectorIcon(sector) {
  const fallback = sector.icon;
  if (sector.icon?.startsWith('/') || sector.icon?.startsWith('http')) {
    return asWheelIcon(sector.icon, fallback);
  }
  const rw = sector.reward;
  if (!rw) return fallback;
  if (rw.grandPrize || rw.giftPrize || sector.grandPrize) {
    if (rw.kind && ARTIFACT_CONFIG[rw.kind]?.icon) {
      return asWheelIcon(ARTIFACT_CONFIG[rw.kind].icon, fallback);
    }
    return fallback;
  }
  if (rw.type === 'resource') return wheelResIcon(rw.resource, fallback);
  if (rw.type === 'item') return wheelItemIcon(rw.itemId, fallback);
  if (rw.type === 'tons') return wheelTonIcon(fallback);
  if (rw.type === 'freeSpin') return wheelFreeSpinIcon(fallback);
  if (rw.type === 'paidSpin') return wheelPaidSpinIcon(fallback);
  if (rw.type === 'artifact') {
    if (rw.kind && ARTIFACT_CONFIG[rw.kind]?.icon) {
      return asWheelIcon(ARTIFACT_CONFIG[rw.kind].icon, fallback);
    }
    return wheelArtifactIcon(rw.rarity, fallback);
  }
  return fallback;
}

function withResolvedIcons(sectors) {
  return sectors.map((s) => ({ ...s, icon: resolveSectorIcon(s) }));
}

// Random-artifact rolls for the wheels. Lazily computed pools keyed by rarity.
// Picking a kind happens at apply-time so each spin really does roll among
// every common/uncommon artifact instead of always handing out the same one.
const ARTIFACT_KINDS_BY_RARITY = (() => {
  const out = {};
  for (const cfg of Object.values(ARTIFACT_CONFIG)) {
    if (!cfg?.kind || !cfg?.rarity) continue;
    if (cfg.giftPrize || cfg.nonTradable) continue;
    if (!out[cfg.rarity]) out[cfg.rarity] = [];
    out[cfg.rarity].push(cfg.kind);
  }
  return out;
})();

function pickRandomArtifactKind(rarity) {
  const pool = ARTIFACT_KINDS_BY_RARITY[rarity] || [];
  if (!pool.length) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}

// ═══════════════════════════════════════
//  1. TRADER — unique merchant with random prices
// ═══════════════════════════════════════

const TRADER_REFRESH_HOURS = 6;
const TRADER_ITEM_COUNT = 18;
const TRADER_PRICE_RANGE = { min: 0.4, max: 2.5 };
const TRADER_MAX_BUYS = 3;

const TRADER_POOL = Object.entries(SHOP_CATALOG)
  // 2026-04-27: exclude tariffs (×2 production passes). Trader has its own
  // TRADER_MAX_BUYS quota and refreshes every 6h, which breaks the shop's
  // `oneTimePerUser` semantics. The buy path also used to drop tariffs into
  // inventory as plain items (they did nothing there), costing affected
  // players ~3 TON each. See fix in `buyFromTrader` for the defensive
  // belt-and-braces handling that activates a tariff if it ever leaks back.
  .filter(([, s]) => !s.grant && !s.tariff && !s.oneTimePerUser)
  .map(([id, s]) => ({ id, basePrice: s.price, category: s.category }));

function generateTraderStock(seed) {
  const rng = seedRng(seed);
  const shuffled = [...TRADER_POOL].sort(() => rng() - 0.5);
  const picked = shuffled.slice(0, TRADER_ITEM_COUNT);

  return picked.map(item => {
    const mult = TRADER_PRICE_RANGE.min + rng() * (TRADER_PRICE_RANGE.max - TRADER_PRICE_RANGE.min);
    const price = {};
    for (const [cur, val] of Object.entries(item.basePrice)) {
      price[cur] = cur === 'tons'
        ? +(val * mult).toFixed(2)
        : Math.round(val * mult);
    }
    const cfg = ITEM_CONFIG[item.id];
    const cheaper = mult < 0.85;
    const expensive = mult > 1.3;

    return {
      itemId: item.id,
      name: cfg?.name || item.id,
      icon: cfg?.icon || '📦',
      description: cfg?.description || '',
      category: item.category,
      basePrice: item.basePrice,
      traderPrice: price,
      discount: +(1 - mult).toFixed(2),
      tag: cheaper ? 'deal' : expensive ? 'overpriced' : 'normal',
    };
  });
}

function seedRng(seed) {
  let s = 0;
  for (let i = 0; i < seed.length; i++) s = ((s << 5) - s + seed.charCodeAt(i)) | 0;
  return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
}

function getTraderSeed() {
  const now = new Date();
  const epoch = Math.floor(now.getTime() / (TRADER_REFRESH_HOURS * 3600000));
  return `trader_${epoch}`;
}

// Олег 20.12.2026: Торговец убран с ярмарки (цены не пересмотрены под доходы игроков), покупки откачены.
export const TRADER_DISABLED = true;

export function getTraderCatalog(telegramId) {
  if (TRADER_DISABLED) return { stock: [], refreshAt: 0, refreshHours: TRADER_REFRESH_HOURS, disabled: true };
  const seed = getTraderSeed();
  const stock = generateTraderStock(seed);
  const now = Date.now();
  const periodMs = TRADER_REFRESH_HOURS * 3600000;
  const nextRefresh = Math.ceil(now / periodMs) * periodMs;

  let bought = {};
  if (telegramId) {
    const player = db.getPlayer(telegramId);
    const pb = player?.traderBought?.[seed] || {};
    bought = pb;
  }

  const enriched = stock.map(item => ({
    ...item,
    boughtCount: bought[item.itemId] || 0,
    maxBuys: TRADER_MAX_BUYS,
    soldOut: (bought[item.itemId] || 0) >= TRADER_MAX_BUYS,
  }));

  return { stock: enriched, refreshAt: nextRefresh, refreshHours: TRADER_REFRESH_HOURS };
}

export function buyFromTrader(telegramId, itemId) {
  if (TRADER_DISABLED) return { error: 'Trader closed' };
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'Player not found' };

  const catalog = getTraderCatalog(telegramId);
  const item = catalog.stock.find(i => i.itemId === itemId);
  if (!item) return { error: 'Item not in trader stock' };

  const bought = player.traderBought || {};
  const seed = getTraderSeed();
  const count = bought[seed]?.[itemId] || 0;
  if (count >= TRADER_MAX_BUYS) return { error: 'Purchase limit reached' };

  const price = item.traderPrice;
  if (price.gold && (player.resources?.gold || 0) < price.gold) {
    return { error: 'Not enough gold' };
  }
  // Olegka 2026-09-20: компенсационный (игровой) TON (player.lockedTons) НЕЛЬЗЯ
  // тратить у Торговца. Разрешено только на прокачки героев, ускорения зданий и
  // улучшения прокачек. Оплата — ТОЛЬКО реальным TON = tons - lockedTons.
  if (price.tons) {
    const lockedT = Math.max(0, Number(player.lockedTons) || 0);
    const spendableT = Math.max(0, +(((player.tons || 0) - lockedT)).toFixed(4));
    if (spendableT < price.tons) return { error: 'Not enough GRAM', code: 'COMP_TON_NOT_ALLOWED' };
  }

  const updates = {};
  if (price.gold) {
    const res = { ...player.resources };
    res.gold = +((res.gold || 0) - price.gold).toFixed(1);
    updates.resources = res;
  }
  if (price.tons) {
    updates.tons = Math.max(0, +((player.tons || 0) - price.tons).toFixed(2));
    updates.walletHistory = addSpendEntry(player, { type: 'trader_buy', amount: price.tons, note: item.name || itemId });
  }

  // 2026-04-27 belt-and-braces: tariffs must NEVER live in inventory.
  // If a tariff somehow makes it through TRADER_POOL filter (legacy stock
  // cached in a still-running cycle, manual stock seed, etc.), apply it
  // the same way `buyFromShop` does instead of dropping it as an item.
  const shopCfg = SHOP_CATALOG[itemId];
  if (shopCfg?.tariff) {
    const nowSec = Math.floor(Date.now() / 1000);
    const durationSec = shopCfg.tariff.days * 86400;
    const mult = shopCfg.tariff.multiplier || 2;
    const cur = player.productionBoost;
    const newBoost = (cur && cur.expiresAt > nowSec)
      ? { multiplier: Math.max(cur.multiplier || 1, mult), expiresAt: cur.expiresAt + durationSec }
      : { multiplier: mult, expiresAt: nowSec + durationSec };
    updates.productionBoost = newBoost;
    const purchasedTariffs = { ...(player.purchasedTariffs || {}) };
    if (!purchasedTariffs[itemId]) purchasedTariffs[itemId] = nowSec;
    updates.purchasedTariffs = purchasedTariffs;
  } else {
    let inv = { ...(player.inventory || {}) };
    inv = addItems(inv, itemId, 1);
    updates.inventory = inv;
  }

  const newBought = { ...bought };
  if (!newBought[seed]) newBought[seed] = {};
  newBought[seed][itemId] = (newBought[seed][itemId] || 0) + 1;

  const oldSeeds = Object.keys(newBought).filter(s => s !== seed);
  for (const s of oldSeeds) delete newBought[s];
  updates.traderBought = newBought;

  db.updatePlayer(telegramId, updates);

  creditSystem({ gold: price.gold || 0, tons: price.tons || 0, source: `trader_buy ${itemId}` });

  const spentEntry = {};
  if (price.gold) spentEntry.gold = price.gold;
  if (price.tons) spentEntry.tons = price.tons;
  addToHistory(player, {
    game: 'trader', spent: spentEntry,
    prizes: [{ type: 'item', itemId }], count: 1,
  });

  return {
    success: true, item, price,
    gold: updates.resources?.gold ?? player.resources?.gold,
    tons: updates.tons ?? player.tons,
    boughtCount: newBought[seed][itemId],
    maxBuys: TRADER_MAX_BUYS,
    inventory: updates.inventory,
  };
}


// ═══════════════════════════════════════
//  2. PRIZE WHEELS — free + resource tiers
// ═══════════════════════════════════════

const FREE_SPINS_PER_DAY = 3;

// 2026-05-06 fair v2: paid wheel costs trimmed (~25% across the board)
// after the previous run showed packs barely sell because raw resource
// payment had a -30..-55% expected return — there was no upside in
// converting TON → spins. New tuning brings food-pay to ~ -10%, gold
// ~ -40%, so spending on packs (which give bonus spins on top) actually
// looks like the smart move instead of grinding resources.
// Олег 20.12 «всё в плюс игре»: аудит показал возврат платного спина за голду ~112% → 1500 → 1800
// (с яйцами 0.2 возврат ≈70–80%). Ресурсы и паки и так в плюс игре.
export const RES_SPIN_COSTS = {
  gold: 1800,
  food: 2000,
  wood: 1700,
  ore:  1000,
};

// owner 2026-08-10 (Oleg): нельзя скидывать ресурсы/голду в 0 на ярмарке и
// рулетке — минимум 50 000 каждого ресурса должно всегда оставаться на балансе.
// Oleg 2026-08-14: правило отменено — теперь есть отдельный склад грабежа для PvP,
// поэтому ресурсы можно тратить в 0 (колесо/рулетка/рынок/банк).
export const RES_MIN_FLOOR = 0;

// 2026-04-30 TON nerf: withdrawal spike during the fair + accumulated
// cash-out wave. `FAIR_TON_WEIGHT_MULT` env lets us tune/kill the TON
// drop probability without a code change (1.0 = original; 0 = disabled).
// 2026-05-06 v2: raw weights of TON sectors halved further (1.0 → 0.4)
// because last run minted ~460 TON via wheel drops alone, and packs
// barely sold so net flow was break-even by accident, not design. With
// the new weights × current env mult (0.1) effective TON drop rates
// drop to free=0.034%, paid=0.041%.
const TON_WEIGHT_MULT = (() => {
  const raw = parseFloat(process.env.FAIR_TON_WEIGHT_MULT);
  return Number.isFinite(raw) && raw >= 0 ? raw : 0; // 20.12: без env TON-сектор выключен (было 0.1 → колесо 230%)
})();

// ── Cross-game «яйца Василиска» (Oleg 2026-08-08) ─────────────────────────────
// Возвращаем выпадение яиц Basilisk в колесе. Яйца уходят в аккаунт Basilisk
// игрока через внутренний мост (EVENT_BRIDGE_SECRET). Fire-and-forget: если мост
// выключен — no-op, но приз всё равно засчитывается в счётчик basiliskEggsWon и
// показывается в результате спина. Лимит: не больше BAS_EGG_DAILY_CAP яиц в день
// на игрока (проверяется в applyReward, ключ дня = getTodayKey()).
const BAS_EGG_URL = (process.env.BASILISK_TRACK_URL || '').replace(/\/$/, '');
const BAS_EGG_SECRET = process.env.EVENT_BRIDGE_SECRET || process.env.EVENT_MINT_SECRET || '';
const BAS_EGG_DAILY_CAP = 700; // макс. яиц в день на человека (Oleg 2026-08-10: 500→700)
// Olegka 2026-08-23: «яйца в Колесе фортуны не падают — сделай 400 на человека в
// период зимы в сутки». Зимой яйца критичны (греют очаг), поэтому в зимний период
// (1) дневной лимит = 400 яиц/чел., (2) вес egg-секторов сильно поднимается, чтобы
// яйца реально выпадали и 400/сут были достижимы (см. WINTER_EGG_WEIGHT_MULT).
const BAS_EGG_DAILY_CAP_WINTER = 400;
// Множитель веса egg-секторов зимой. База: free 0.5 (50🥚), paid 0.6 (75🥚) из ~130
// суммарного веса ≈ 0.4%/спин → яйца почти не падали. ×40 → ~13–15% веса, egg-дроп
// становится частым: несколько десятков спинов набирают 400🥚 за день.
const WINTER_EGG_WEIGHT_MULT = 40;

// Дневной лимит яиц с учётом сезона (зимой ниже — 400, иначе 700).
function basEggDailyCap() {
  return isWinter() ? BAS_EGG_DAILY_CAP_WINTER : BAS_EGG_DAILY_CAP;
}

function getBasiliskLink(crownvilleTgId) {
  try {
    const links = db.getSetting('basiliskEggLink') || {};
    return links[String(crownvilleTgId)] || null;
  } catch (_) { return null; }
}

// Возвращает true, только если Basilisk РЕАЛЬНО принял яйца (HTTP 2xx).
// Раньше был fire-and-forget: при недоступном/404 Basilisk яйца молча терялись
// (баланс уже списан). Теперь вызывающий (sendBasiliskEggs) списывает баланс
// ТОЛЬКО после подтверждённой доставки.
async function grantBasiliskEggs(telegramId, amount) {
  if (!BAS_EGG_URL || !BAS_EGG_SECRET || !telegramId || !(amount > 0)) return false;
  // Если игрок связал ОТДЕЛЬНЫЙ аккаунт Basilisk — роутим туда; иначе тот же tg id.
  let target = String(telegramId);
  const linked = getBasiliskLink(target);
  if (linked) target = String(linked);
  const grantId = `fair-${telegramId}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  try {
    const r = await fetch(`${BAS_EGG_URL}/api/internal/grant-eggs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Event-Secret': BAS_EGG_SECRET },
      body: JSON.stringify({ telegramId: target, amount, grantId, source: 'crownville_fair' }),
    });
    return r.ok;
  } catch (_) { return false; }
}

// Возврат юнита «Basilisk Lega1» ИЗ Crownville обратно В Basilisk (Oleg 2026-08-09).
// Игрок жмёт «Вернуть в Basilisk» в слоте Кузни HydraNFT — юнит уходит обратно в
// Basilisk через тот же мост (короткий путь /api/internal/grant-basilisk-unit,
// симметрично приёму). Возвращает true ТОЛЬКО при подтверждённой доставке (HTTP
// 2xx), чтобы вызывающий очищал слот и списывал плату лишь после успеха — как в
// мосте яиц (без потери юнита при недоступном Basilisk).
//
// Идемпотентность приёмки (Oleg 2026-08-09): grantId ПРИВЯЗАН К САМОМУ ЮНИТУ
// (его transferId, присвоенному при приёме в Crownville), а НЕ к моменту вызова.
// Иначе при потерянном ответе (Basilisk принял юнит, но HTTP-ответ не дошёл)
// повторная отправка сгенерировала бы НОВЫЙ grantId → Basilisk засчитал бы один
// и тот же юнит ДВАЖДЫ (дубликат легендарки = дыра в экономике). Стабильный
// grantId → приёмник Basilisk отвечает replay и кредитует ровно один раз.
// Каждый успешный возврат пишем в реестр settings.basiliskUnitReturnsOut для
// сверки (только аудит, на игровой баланс не влияет).
const UNIT_RETURNS_OUT_KEY = 'basiliskUnitReturnsOut';

export async function deliverBasiliskUnitToBasilisk(telegramId, unit) {
  if (!BAS_EGG_URL || !BAS_EGG_SECRET || !telegramId) return false;
  let target = String(telegramId);
  const linked = getBasiliskLink(target);
  if (linked) target = String(linked);
  const unitKey = (unit && (unit.transferId || unit.instanceId))
    || `${(unit && unit.kind) || 'unit'}-${(unit && unit.at) || 0}`;
  const grantId = `return-${target}-${unitKey}`;
  const payload = {
    telegramId: target,
    grantId,
    kind: (unit && unit.kind) || 'basilisk_lega1',
    name: (unit && unit.name) || 'Basilisk Lega1',
    rarity: (unit && unit.rarity) || 'legendary',
    source: 'crownville_return',
  };
  let replay = false;
  try {
    const r = await fetch(`${BAS_EGG_URL}/api/internal/grant-basilisk-unit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Event-Secret': BAS_EGG_SECRET },
      body: JSON.stringify(payload),
    });
    if (!r.ok) return false;
    try { const j = await r.json(); replay = !!(j && j.replay); } catch (_) {}
  } catch (_) { return false; }
  try {
    let ledger = db.getSetting(UNIT_RETURNS_OUT_KEY);
    if (!ledger || typeof ledger !== 'object') ledger = {};
    ledger[grantId] = {
      telegramId: target, kind: payload.kind, name: payload.name,
      at: Math.floor(Date.now() / 1000), replay,
    };
    db.setSetting(UNIT_RETURNS_OUT_KEY, ledger);
  } catch (_) {}
  return true;
}

// Отправка накопленных в Складе яиц обратно в Basilisk (Oleg 2026-08-08).
// Игрок жмёт кнопку в разделе «Драгоценности»: 10% отправленного остаётся «в
// игре» (сжигается как сток, учитывается в settings.basiliskEggGameCut), 90%
// уходит игроку в Basilisk через мост grantBasiliskEggs. Списываем локальный
// баланс player.basiliskEggs атомарно.
export const BAS_EGG_GAME_CUT = 0.10;
export async function sendBasiliskEggs(telegramId, amount) {
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  const bal = Math.floor(player.basiliskEggs || 0);
  const amt = Math.floor(Number(amount) || 0);
  if (!(amt > 0)) return { error: 'bad_amount' };
  if (amt > bal) return { error: 'not_enough_eggs', balance: bal };
  const gameCut = Math.floor(amt * BAS_EGG_GAME_CUT); // 10% в пользу игры
  const toBasilisk = amt - gameCut;                   // 90% игроку в Basilisk
  // ВАЖНО: доставляем В Basilisk СНАЧАЛА и списываем баланс только при успехе.
  // Если Basilisk недоступен (404/сеть) — НИЧЕГО не списываем, яйца остаются в
  // Складе, игрок повторит позже. Это чинит потерю яиц у @profeccy и др.
  const delivered = toBasilisk > 0
    ? await grantBasiliskEggs(player.id || player.telegramId, toBasilisk)
    : true;
  if (!delivered) return { error: 'basilisk_unavailable', balance: bal };
  const newBal = bal - amt;
  db.updatePlayer(telegramId, { basiliskEggs: newBal });
  try {
    const sink = db.getSetting('basiliskEggGameCut') || 0;
    db.setSetting('basiliskEggGameCut', sink + gameCut);
  } catch (_) {}
  try { db.burnEggs(gameCut, 'sendGameCut'); } catch (_) {}
  // Реестр исходящих отправок (Oleg 2026-08-09): фиксируем КАЖДУЮ подтверждённую
  // доставку в Basilisk персистентно (не только в ephemeral-логи, которые
  // теряются при рестарте). Нужен, чтобы отвечать «куда ушли яйца» и точно
  // восстанавливать при спорах — без него нельзя доказать сумму отправки.
  try {
    let ledger = db.getSetting('basiliskEggSendsOut');
    if (!ledger || typeof ledger !== 'object') ledger = {};
    const key = `${telegramId}-${Date.now()}`;
    ledger[key] = {
      telegramId: String(telegramId), sent: toBasilisk, gameCut,
      balanceBefore: bal, balanceAfter: newBal, at: Math.floor(Date.now() / 1000),
    };
    db.setSetting('basiliskEggSendsOut', ledger);
  } catch (_) {}
  return { ok: true, sent: toBasilisk, gameCut, balance: newBal };
}

// ─── Авто-доставка яиц в Basilisk (Oleg 2026-08-09) ───
// Проблема: яйца, выигранные на колесе, копились в Складе и НЕ доходили до
// Basilisk — ручную кнопку «Отправить» игроки не жали (0 отправок за 96ч,
// 158k яиц зависло у 143 игроков). Фикс: фоновый поллер САМ доставляет
// накопленные яйца в Basilisk (полная сумма, БЕЗ 10% удержания — это перевод
// выигранной кросс-игровой валюты, а не добровольная трата). Доставка
// best-effort: списываем локально ТОЛЬКО после подтверждённого HTTP 2xx,
// поэтому при недоступном Basilisk яйца остаются в Складе до следующего тика.
// Ручная кнопка sendBasiliskEggs остаётся как фолбэк.
let eggFlushRunning = false;
export async function flushAllBasiliskEggs() {
  if (eggFlushRunning) return;               // не наслаивать тики
  if (!BAS_EGG_URL || !BAS_EGG_SECRET) return; // мост не настроен — no-op
  eggFlushRunning = true;
  let deliveredPlayers = 0, deliveredEggs = 0;
  try {
    const players = Object.values(db.data?.players || {});
    for (const p of players) {
      const amt = Math.floor(p.basiliskEggs || 0);
      if (!(amt > 0)) continue;
      const target = p.id || p.telegramId;
      let ok = false;
      try { ok = await grantBasiliskEggs(target, amt); } catch (_) { ok = false; }
      if (!ok) continue;                       // Basilisk недоступен — оставляем на потом
      // Перечитываем свежий баланс: во время сетевого вызова игрок мог выиграть
      // ещё яйца на колесе — их не теряем, вычитаем ровно доставленное.
      const fresh = db.getPlayer(target);
      const cur = Math.floor(fresh?.basiliskEggs || 0);
      const newBal = Math.max(0, cur - amt);
      db.updatePlayer(String(target), { basiliskEggs: newBal });
      deliveredPlayers += 1;
      deliveredEggs += amt;
    }
    if (deliveredEggs > 0) {
      console.log(`[basilisk-eggs-autoflush] delivered ${deliveredEggs} eggs to ${deliveredPlayers} players`);
    }
  } finally {
    eggFlushRunning = false;
  }
}

// Запуск поллера авто-доставки (вызывается из index.js после init).
export function startEggFlushPoller() {
  const tick = () => { flushAllBasiliskEggs().catch((e) => console.error('[basilisk-eggs-autoflush] error:', e.message)); };
  setInterval(tick, 2 * 60 * 1000); // каждые 2 минуты
  setTimeout(tick, 15 * 1000);       // первый прогон вскоре после старта
}

// Free wheel: modest prizes + chance at paid spins.
// 2026-05-19: bumped artifact visibility per player feedback (Drone
// 2026-05-19 — "добавить в рулетку шанс артефактов и куполов"). Common
// stays the same; uncommon added at weight 0.2 so free spinners get a
// rare "wow" moment without turning the daily claim into an artifact
// farm. Reactive-shield prototype removed when the universal dome rule
// (12h max + 12h cooldown, see server/bots.js) made it redundant.
// Oleg 2026-08-08: колесо переработано —
//  • дерева/еды выпадает БОЛЬШЕ, золота МЕНЬШЕ;
//  • купола (dome) убраны полностью;
//  • из артефактов остались только обычные (common), их шанс срезан вдвое;
//  • добавлены «яйца Василиска» (не много, лимит 300 яиц/день на игрока);
//  • шанс TON срезан ещё в 3 раза (0.4 → 0.133 базового веса).
// Oleg 2026-08-08 (v2): «колесо выдаёт ресурсов больше, чем тратят» —
// СУММЫ ресурсов на всех секторах срезаны ×0.5, чтобы колесо стало НЕТТО-
// СТОКОМ (трата за спин > ожидаемой отдачи), а не краном. Веса, спины,
// артефакты, яйца и TON не трогаем — они и есть «крючок». Дневные пулы
// добычи НЕ трогаем (см. docker-compose). Реверсивно: вернуть суммы ×2.
// ПОРЯДОК секторов = визуальный порядок долек колеса. Oleg 2026-08-12:
// «раздели эти секции через одну, а то не эстетично» — золотые (жёлтые)
// сектора чередуем с остальными, чтобы одинаковые цвета не стояли подряд
// (в т.ч. с учётом стыка последнего и первого). Веса/призы НЕ трогаем —
// сервер возвращает sectorIndex в этот же массив, спины остаются верными.
// Исторический контекст весов: ускорения не выпадают (Oleg 2026-08-07),
// голда меньше — дерева/еды больше (08-08), обычные артефакты ×2 (08-10),
// добавлены uncommon-артефакты и яйца, лимит 500/день (08-09).
// Olegka 2026-08-23 (АНТИ-АБУЗ): «крутят рулетку сильно — ресурсов выпадает
// много, продают их нашим же ботам за голду, голды в разы больше, чем вложили».
// Причина: MM-боты (mm-market-sim.js) держат цену ресурсов wood≈4.1 / food≈3.6 /
// ore≈4.6 голд за штуку → на ПЛАТНОМ колесе EV ресурсов+голды был ~2450 голд/спин
// при цене спина 1500 голд = чистый КРАН +950/спин (до артефактов). Фикс: суммы
// РЕСУРСНЫХ секторов (дерево/еда/руда) срезаны ~×⅓ на платном и ~×½ на free,
// чтобы EV стал НЕТТО-СТОКОМ (платный ~965 голд/спин < 1500). Голд-сектора,
// веса, артефакты, TON и яйца НЕ трогаем — они и есть «крючок». Реверсивно:
// paid wood 900/ore 500/food 1200; free wood 200/ore 100/food 250.
export const FREE_SECTORS = [
  { id: 'f_gold300',   label: '150 Gold',        icon: '🪙', color: '#f5c842', weight: 14, reward: { type: 'resource', resource: 'gold', amount: 150 } },
  { id: 'f_wood400',   label: '100 Wood',        icon: '🪵', color: '#6aaa40', weight: 30, reward: { type: 'resource', resource: 'wood', amount: 100 } },
  { id: 'f_ore200',    label: '50 Ore',          icon: '⛏️', color: '#8899aa', weight: 20, reward: { type: 'resource', resource: 'ore', amount: 50 } },
  { id: 'f_boost5m',   label: '200 Gold',        icon: '🪙', color: '#f5c842', weight: 6,  reward: { type: 'resource', resource: 'gold', amount: 200 } },
  { id: 'f_pspin1',    label: '+1 Paid Spin',    icon: '🎰', color: '#22c55e', weight: 4,  reward: { type: 'paidSpin', amount: 1 } },
  { id: 'f_food500',   label: '120 Food',        icon: '🍖', color: '#e87040', weight: 30, reward: { type: 'resource', resource: 'food', amount: 120 } },
  { id: 'f_boost10m',  label: '250 Gold',        icon: '🪙', color: '#f5c842', weight: 5,  reward: { type: 'resource', resource: 'gold', amount: 250 } },
  { id: 'f_pspin2',    label: '+2 Paid Spins',   icon: '🎰', color: '#16a34a', weight: 2,  reward: { type: 'paidSpin', amount: 2 } },
  { id: 'f_ton005',    label: '0.1 GRAM',         icon: '💎', color: '#7c3aed', weight: 0.133 * 4 * TON_WEIGHT_MULT, reward: { type: 'tons', amount: 0.1 } }, // Olegka 2026-08-27: сумма TON ×2 (0.05→0.1); шанс ×4 (0.133→0.532)
  { id: 'f_gold800',   label: '400 Gold',        icon: '🪙', color: '#daa520', weight: 4,  reward: { type: 'resource', resource: 'gold', amount: 400 } },
  // Olegka 2026-08-19: «добавь выпадение необычных и обычных артефактов в рулетку» —
  // подняли вес секторов артефактов, чтобы они реально выпадали (было 0.375/1.5).
  { id: 'f_artU',      label: 'Uncommon Artifact', icon: '🗡️', color: '#5ad663', weight: 2, reward: { type: 'artifact', rarity: 'uncommon' } },
  { id: 'f_artC',      label: 'Common Artifact', icon: '🗡️', color: '#9ca3af', weight: 4, reward: { type: 'artifact', rarity: 'common' } },
  { id: 'f_boost30m',  label: '300 Gold',        icon: '🪙', color: '#f5c842', weight: 3,  reward: { type: 'resource', resource: 'gold', amount: 300 } },
  { id: 'f_basegg',    label: '50 🥚 в Склад',   icon: '🥚', color: '#6aaa40', weight: 0.5, reward: { type: 'basiliskEggs', amount: 50 } },
];

// Paid wheel: better prizes. Cost trimmed by ~25% (see RES_SPIN_COSTS).
// 2026-05-19 v3: artifact bias bumped (common 1.5 → 2.5, uncommon 0.5 →
// 1.0) and a rare-artifact sector added (weight 0.2) so paid spins feel
// meaningfully different from resource grinding. Reactive shield sector
// removed when the universal dome rule replaced the per-item reactive
// prototype (see server/bots.js DOME_DURATION / DOME_COOLDOWN).
// Oleg 2026-08-08: те же правила, что и на free-колесе (см. FREE_SECTORS) —
// больше дерева/еды, меньше золота, купола убраны, из артефактов только common
// (шанс ×0.5), добавлены яйца Василиска, TON срезан ×3.
// Порядок = визуальный порядок долек (см. FREE_SECTORS). Oleg 2026-08-12:
// золотые сектора чередуем с остальными, чтобы одинаковые цвета не стояли
// подряд (были 4 жёлтые монеты рядом справа). Веса/призы не изменены.
export const PAID_SECTORS = [
  { id: 'p_gold1k',    label: '600 Gold',        icon: '🪙', color: '#f5c842', weight: 12, reward: { type: 'resource', resource: 'gold', amount: 600 } },
  { id: 'p_wood1500',  label: '300 Wood',        icon: '🪵', color: '#6aaa40', weight: 26, reward: { type: 'resource', resource: 'wood', amount: 300 } },
  { id: 'p_boost1h',   label: '700 Gold',        icon: '🪙', color: '#f5c842', weight: 5,  reward: { type: 'resource', resource: 'gold', amount: 700 } },
  { id: 'p_ore800',    label: '170 Ore',         icon: '⛏️', color: '#8899aa', weight: 15, reward: { type: 'resource', resource: 'ore', amount: 170 } },
  { id: 'p_boost3h',   label: '1000 Gold',       icon: '🪙', color: '#f5c842', weight: 4,  reward: { type: 'resource', resource: 'gold', amount: 1000 } },
  { id: 'p_fspin3',    label: '+2 Free Spins',   icon: '🎟️', color: '#22c55e', weight: 3,  reward: { type: 'freeSpin', amount: 2 } },
  { id: 'p_boost3hr',  label: '1000 Gold',       icon: '🪙', color: '#f5c842', weight: 4,  reward: { type: 'resource', resource: 'gold', amount: 1000 } },
  { id: 'p_food2k',    label: '400 Food',        icon: '🍖', color: '#e87040', weight: 26, reward: { type: 'resource', resource: 'food', amount: 400 } },
  { id: 'p_gold5k',    label: '2500 Gold',       icon: '🏆', color: '#ffd700', weight: 2,  reward: { type: 'resource', resource: 'gold', amount: 2500 } },
  { id: 'p_artU',      label: 'Uncommon Artifact', icon: '🗡️', color: '#5ad663', weight: 3, reward: { type: 'artifact', rarity: 'uncommon' } },
  { id: 'p_ton02',     label: '0.4 GRAM',         icon: '💎', color: '#7c3aed', weight: 0.133 * 4 * TON_WEIGHT_MULT, reward: { type: 'tons', amount: 0.4 } }, // Olegka 2026-08-27: сумма TON ×2 (0.2→0.4); шанс ×4 (0.133→0.532)
  { id: 'p_basegg',    label: '75 🥚 в Склад',   icon: '🥚', color: '#6aaa40', weight: 0.2 /* 20.12: 0.6 → 0.2, колесо в плюс игре */, reward: { type: 'basiliskEggs', amount: 75 } },
  { id: 'p_artC',      label: 'Common Artifact', icon: '🗡️', color: '#9ca3af', weight: 8, reward: { type: 'artifact', rarity: 'common' } },
];

const FREE_TOTAL_W = FREE_SECTORS.reduce((s, x) => s + x.weight, 0);
const PAID_TOTAL_W = PAID_SECTORS.reduce((s, x) => s + x.weight, 0);

// ── Fair season Telegram Gift grand prize ─────────────────────────────────────
// Separate 1/N roll per paid spin (not free, not part of sector weights). Only one
// winner per season; after claim the sector disappears from the paid wheel.
// defaults to 10000000 on prod; stage sets a lower value for visual testing.
export const FAIR_TELEGRAM_GIFT_KIND = 'telegram_gift_blades';

// Пул сезонных Telegram-Gift гранд-призов. Каждый NFT разыгрывается не более
// одного раза за сезон: как только конкретный гифт выигран, он убирается из
// пула, а сектор исчезает с колеса, когда выиграны все. Olegka 2026-08-14:
// «Два гифта, а не 3 — один уже выиграли, удали его». Убран ChillFlame-275645
// (уже выигран); остаются два: 212707 и 423413.
// Olegka 2026-11-05: убран ChillFlame-212707 (подарен активному игроку).
// Olegka 2026-11-13: «Убери из колеса Фортуны факел» — убран ChillFlame-423413,
// пул пуст: сектор гранд-приза и промо-баннер на колесе не показываются.
const FAIR_GIFT_POOL = [];

// Back-compat: первый гифт пула как «представитель» (дефолтная ссылка в
// уведомлении, если конкретный гифт не передан).
export const FAIR_TELEGRAM_GIFT_URL = FAIR_GIFT_POOL[0]?.url || '';

// Сектор(а) гранд-приза на платном колесе. Olegka 2026-08-14: показывать ВСЕ
// ещё не выигранные гифты пула отдельными секторами (в этом сезоне два факела
// на колесе одновременно), а не только первый. Конкретный NFT сектора хранится
// в sector.giftId и резервируется именно он при выигрыше.
const TELEGRAM_GIFT_SECTOR_ID = 'fair_telegram_gift';
function buildGiftSectors(tid) {
  return getAvailableGifts(tid).map((gift) => ({
    id: `${TELEGRAM_GIFT_SECTOR_ID}:${gift.giftId}`,
    label: gift.label,
    icon: gift.icon,
    // Distinct regal magenta so the grand-prize wedge doesn't merge with the
    // adjacent gold sectors (p_gold1k #f5c842).
    color: '#ff2d95',
    weight: 0,
    grandPrize: true,
    isGift: true,
    giftId: gift.giftId,
    reward: { type: 'artifact', kind: FAIR_TELEGRAM_GIFT_KIND },
  }));
}

function getFairGiftSpinOdds() {
  const raw = parseInt(process.env.FAIR_GIFT_SPIN_ODDS, 10);
  return Number.isFinite(raw) && raw >= 1 ? raw : 10000000;
}

export { getFairGiftSpinOdds };

function getFairSeasonKey() {
  return String(FAIR_REOPENS_AT);
}

// Выигранные gift-id за текущий сезон: { seasonKey, claimed: [giftId, …] }.
function getGiftClaims() {
  const seasonKey = getFairSeasonKey();
  const raw = db.getSetting('fairTelegramGiftClaims');
  if (raw && raw.seasonKey === seasonKey && Array.isArray(raw.claimed)) return raw;
  return { seasonKey, claimed: [] };
}

// Ещё не выигранные гифты пула (пусто, если ярмарка закрыта / приз выключен).
// tid позволяет показать гифт игрокам, зашедшим на ярмарку по платному
// пропуску (после закрытия сезонного окна). Без tid — только сезон.
export function getAvailableGifts(tid) {
  if (!FAIR_GRAND_PRIZE_ENABLED) return []; // season run without a grand prize
  if (!isFairOpen(tid)) return [];
  const { claimed } = getGiftClaims();
  return FAIR_GIFT_POOL.filter((g) => !claimed.includes(g.giftId));
}

export function isTelegramGiftAvailable(tid) {
  return getAvailableGifts(tid).length > 0;
}

// Резервирует (помечает выигранным) первый доступный гифт пула. Возвращает
// объект гифта или null, если свободных гифтов не осталось.
function tryReserveTelegramGift(telegramId, playerName, preferredGiftId) {
  const claims = getGiftClaims();
  const avail = FAIR_GIFT_POOL.filter((g) => !claims.claimed.includes(g.giftId));
  // Резервируем именно тот гифт, чей сектор выпал (preferredGiftId); если его
  // уже забрали — берём любой ещё доступный.
  const gift = (preferredGiftId && avail.find((g) => g.giftId === preferredGiftId)) || avail[0];
  if (!gift) return null;
  db.setSetting('fairTelegramGiftClaims', {
    seasonKey: claims.seasonKey,
    claimed: [...claims.claimed, gift.giftId],
  });
  // Аудит победителя по конкретному NFT.
  const winners = db.getSetting('fairTelegramGiftWinners') || {};
  winners[`${claims.seasonKey}:${gift.giftId}`] = {
    winnerId: String(telegramId),
    winnerName: playerName || 'Player',
    claimedAt: Date.now(),
  };
  db.setSetting('fairTelegramGiftWinners', winners);
  return gift;
}

async function notifyTelegramGiftWon(player, instanceId, gift) {
  const winnerId = player?.id || player?.telegramId;
  const name = player?.displayName || player?.username || winnerId || '?';
  const giftLabel = gift?.label || 'Chill Flame';
  const giftUrl = gift?.url || FAIR_TELEGRAM_GIFT_URL;

  // Поздравление самому победителю (Oleg 2026-08-12): уведомление приходит
  // тому, кто выиграл главный приз в рулетке.
  try {
    notifyPlayer(winnerId, `🎉 <b>Поздравляем!</b>\n\nТы выиграл главный приз ярмарочной рулетки — <b>${giftLabel}</b> (Telegram Gift NFT)! 🔥\n\nПодарок скоро будет отправлен тебе вручную. Спасибо, что играешь в Crownville!`);
  } catch (_) { /* ignore */ }

  // Уведомление владельцу/админам, чтобы отправить NFT вручную.
  const token = process.env.STATS_BOT_TOKEN || '';
  const chats = (process.env.STATS_CHAT_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
  const urlLine = giftUrl ? `\n🔗 ${giftUrl}` : '';
  const text = `🎁 <b>FAIR GRAND PRIZE</b>\n\n${giftLabel} (Telegram Gift) выпал в рулетке!\n\n👤 ${name} (<code>${winnerId}</code>)\n🎁 ${giftLabel}${urlLine}\n🆔 ${instanceId}\n\n⚠️ Отправить NFT победителю вручную.`;
  console.log(`[fair-gift] GRAND PRIZE won by ${winnerId} inst=${instanceId} gift=${gift?.giftId || '?'}`);
  if (!token || !chats.length) return;
  for (const chatId of chats) {
    try {
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
      });
    } catch (e) {
      console.error('[fair-gift] notify error:', e.message);
    }
  }
}

// Сколько яиц игрок ещё может получить сегодня (учитывает running-состояние
// в updates для мульти-спина). 0 → игрок упёрся в дневной лимит.
function eggsRemainingToday(player, updates) {
  const today = getTodayKey();
  const prevDay = updates?.fairEggsDay ?? player?.fairEggsDay;
  const day = (prevDay && prevDay.date === today) ? prevDay : { date: today, count: 0 };
  return Math.max(0, basEggDailyCap() - (day.count || 0));
}

// Разносит гифт-секторы по разным местам колеса, чтобы два гранд-приза не
// стояли соседними ячейками (Olegka 2026-08-14: «Разведи их по разным
// ячейкам»). Вставляет каждый гифт в равномерно распределённые позиции базы.
function spreadGiftSectors(base, giftSectors) {
  if (!giftSectors.length) return base;
  const result = [...base];
  const gap = Math.max(1, Math.floor(base.length / (giftSectors.length + 1)));
  giftSectors.forEach((gift, i) => {
    // gap*(i+1) — целевая позиция в исходной базе; +i компенсирует сдвиг от
    // уже вставленных гифтов.
    const pos = Math.min(result.length, gap * (i + 1) + i);
    result.splice(pos, 0, gift);
  });
  return result;
}

function buildWheelSectors(wheelType, opts = {}) {
  const base = wheelType === 'free' ? FREE_SECTORS : PAID_SECTORS;
  const giftSectors = wheelType === 'paid' ? buildGiftSectors(opts.tid) : [];
  let sectors = giftSectors.length ? spreadGiftSectors(base, giftSectors) : base;
  // «Пустые яйца не выпадают вообще» (Oleg 2026-08-10): egg-сектор больше НЕ
  // может выпасть, если игрок не получит ПОЛНУЮ сумму яиц (упёрся в дневной
  // лимит BAS_EGG_DAILY_CAP или остатка < номинала сектора). Раньше при
  // остатке 0 приз показывал полное число, но зачислял 0/частично — «пустое
  // яйцо». Зануляем вес такого сектора, оставляя его на колесе визуально
  // (индексы секторов не смещаются). opts.eggsRemaining — сколько яиц игрок
  // ещё может получить сегодня; opts.excludeEggs (legacy) = остаток исчерпан.
  const eggsRemaining = opts.excludeEggs ? 0
    : (typeof opts.eggsRemaining === 'number' ? opts.eggsRemaining : Infinity);
  // Olegka 2026-08-23: зимой сильно поднимаем вес egg-секторов, чтобы яйца реально
  // падали (иначе ≈0.4%/спин) и 400🥚/сут были достижимы. Вне зимы вес не трогаем.
  const winterBoost = isWinter() ? WINTER_EGG_WEIGHT_MULT : 1;
  sectors = sectors.map((s) => {
    if (s.reward?.type !== 'basiliskEggs') return s;
    // Пустые яйца не выпадают: если остатка меньше номинала сектора — вес 0.
    if ((s.reward.amount || 0) > eggsRemaining) return { ...s, weight: 0 };
    return winterBoost !== 1 ? { ...s, weight: s.weight * winterBoost } : s;
  });
  return withResolvedIcons(sectors);
}

function pickWeightedSector(sectors) {
  const pool = sectors
    .map((s, i) => ({ s, i }))
    .filter((x) => x.s.weight > 0);
  const totalW = pool.reduce((sum, x) => sum + x.s.weight, 0);
  if (!(totalW > 0)) return { sectorIndex: 0, sector: sectors[0] };
  let roll = Math.random() * totalW;
  for (const { s, i } of pool) {
    roll -= s.weight;
    if (roll <= 0) return { sectorIndex: i, sector: s };
  }
  const last = pool[pool.length - 1];
  return { sectorIndex: last.i, sector: last.s };
}

/** Roll wheel outcome: optional grand prize on paid wheel only, else weighted pick. */
function pickWheelOutcome(wheelType, opts = {}) {
  const sectors = buildWheelSectors(wheelType, opts);
  const giftIdxs = sectors.map((s, i) => (s.isGift ? i : -1)).filter((i) => i >= 0);
  if (wheelType === 'paid' && giftIdxs.length && Math.random() < 1 / getFairGiftSpinOdds()) {
    const giftIdx = giftIdxs[Math.floor(Math.random() * giftIdxs.length)];
    return { sectors, sectorIndex: giftIdx, sector: sectors[giftIdx], isGiftRoll: true };
  }
  const picked = pickWeightedSector(sectors);
  return { sectors, ...picked, isGiftRoll: false };
}

// TON spin packs (buy paid wheel spins)
// spins = total credited (base + bonus), bonus shown separately for UI
const SPIN_PACKS = [
  { id: 'pack5',   spins: 5,    bonus: 0,   price: 0.1  },
  { id: 'pack12',  spins: 12,   bonus: 2,   price: 0.2  },
  { id: 'pack30',  spins: 30,   bonus: 5,   price: 0.4  },
  { id: 'pack80',  spins: 80,   bonus: 15,  price: 1.0  },
  { id: 'pack180', spins: 180,  bonus: 40,  price: 2.0  },
  { id: 'pack600', spins: 600,  bonus: 150, price: 6.0  },
];

function getTodayKey() {
  return new Date().toISOString().slice(0, 10);
}

const IGNORED_BUILDING_TYPES = new Set(['market']);

function isActivePlayer(telegramId) {
  const buildings = db.getPlayerBuildings(telegramId);
  const meaningful = buildings.filter(b => !IGNORED_BUILDING_TYPES.has(b.type));
  const hasTownhall = meaningful.some(b => b.type === 'townhall');
  const hasOther = meaningful.some(b => b.type !== 'townhall');
  return hasTownhall && hasOther;
}

// Free spins come in two buckets:
//   * daily  – 3 per day for active players, reset on new calendar day
//   * banked – bonus spins won from wheel rewards ("+3 Free Spins" sector),
//              NEVER reset, carry over indefinitely.
// Historical schema stored everything in a single `sp.free` field which was
// silently truncated at day rollover (regression – players lost accumulated
// rewards). We migrate on read: any `sp.free` > FREE_SPINS_PER_DAY from a
// previous day is moved into `banked`.
function getSpins(player) {
  const today = getTodayKey();
  const sp = player.fairSpins || {};
  const paid = sp.paid ?? 0;

  if (!isActivePlayer(player.telegramId || player.id)) {
    return { free: 0, paid, daily: 0, banked: 0 };
  }

  let daily;
  let banked;
  if (sp.daily === undefined && sp.banked === undefined && sp.free !== undefined) {
    // Legacy record – split on the fly.
    const legacyFree = Math.max(0, sp.free || 0);
    if (sp.date === today) {
      daily = Math.min(legacyFree, FREE_SPINS_PER_DAY);
      banked = Math.max(0, legacyFree - FREE_SPINS_PER_DAY);
    } else {
      // Yesterday's (or earlier) balance — everything saved is treated as
      // banked bonus spins so the player doesn't lose them.
      daily = FREE_SPINS_PER_DAY;
      banked = legacyFree;
    }
  } else {
    banked = Math.max(0, sp.banked ?? 0);
    daily = sp.date === today ? Math.max(0, sp.daily ?? 0) : FREE_SPINS_PER_DAY;
  }

  return { free: daily + banked, paid, daily, banked };
}

// Build an updated fairSpins record after consuming N free spins. Daily
// bucket is drained first, then banked.
function consumeFreeSpins(spins, today, count = 1) {
  let daily = spins.daily ?? 0;
  let banked = spins.banked ?? 0;
  let n = count;
  while (n > 0 && daily > 0) { daily--; n--; }
  while (n > 0 && banked > 0) { banked--; n--; }
  return { daily, banked, date: today };
}

function pickFromWheel(sectors, totalW) {
  if (!(totalW > 0)) {
    for (let i = 0; i < sectors.length; i++) if (sectors[i].weight > 0) return i;
    return 0;
  }
  let roll = Math.random() * totalW;
  for (let i = 0; i < sectors.length; i++) {
    if (sectors[i].weight <= 0) continue;
    roll -= sectors[i].weight;
    if (roll <= 0) return i;
  }
  // Float edge: fallback to the last sector that actually has weight, so a
  // weight=0 sector (e.g. disabled TON drop) can never be picked.
  for (let i = sectors.length - 1; i >= 0; i--) {
    if (sectors[i].weight > 0) return i;
  }
  return 0;
}

// Apply the sector reward to the player and return the *resolved* reward.
// For artifact sectors, "resolved" means the random kind that was rolled
// and the instance id we just minted — this lets the caller show
// `Steel Blade` to the user instead of `Uncommon Artifact`. The sector
// config object is never mutated; we always clone the reward before
// adding any per-spin fields.
function applyReward(player, reward, updates) {
  const resolved = { ...reward };
  if (reward.type === 'resource') {
    const res = updates.resources || { ...player.resources };
    res[reward.resource] = +((res[reward.resource] || 0) + reward.amount).toFixed(1);
    updates.resources = res;
  } else if (reward.type === 'item') {
    let inv = updates.inventory || { ...(player.inventory || {}) };
    inv = addItems(inv, reward.itemId, 1);
    updates.inventory = inv;
  } else if (reward.type === 'tons') {
    const cur = updates.tons ?? player.tons ?? 0;
    updates.tons = +(cur + reward.amount).toFixed(2);
  } else if (reward.type === 'paidSpin') {
    const sp = updates.fairSpins || { ...(player.fairSpins || {}) };
    sp.paid = (sp.paid || 0) + reward.amount;
    updates.fairSpins = sp;
  } else if (reward.type === 'freeSpin') {
    const sp = updates.fairSpins || { ...(player.fairSpins || {}) };
    sp.banked = (sp.banked ?? 0) + reward.amount;
    if (sp.free !== undefined && sp.daily === undefined) {
      const legacy = Math.max(0, sp.free);
      sp.daily = Math.min(legacy, FREE_SPINS_PER_DAY);
      sp.banked = (sp.banked || 0) + Math.max(0, legacy - FREE_SPINS_PER_DAY);
      delete sp.free;
    }
    updates.fairSpins = sp;
  } else if (reward.type === 'artifact') {
    const kind = reward.kind || pickRandomArtifactKind(reward.rarity);
    if (kind) {
      const inv = updates.artifactInventory || [...(player.artifactInventory || [])];
      const inst = newArtifactInstance(kind, reward.kind ? 'fair_gift' : 'fair_wheel');
      inv.push(inst);
      updates.artifactInventory = inv;
      const cfg = ARTIFACT_CONFIG[kind];
      resolved.kind = kind;
      resolved.instanceId = inst.instanceId;
      resolved.name = cfg?.name || kind;
      if (cfg?.giftPrize) {
        resolved.grandPrize = true;
        resolved.giftPrize = true;
      }
    }
  } else if (reward.type === 'basiliskEggs') {
    // Кросс-игровой приз: яйца для аккаунта Basilisk игрока. Лимит
    // BAS_EGG_DAILY_CAP яиц в день на человека (Oleg 2026-08-08). Считаем через
    // running-состояние в updates (важно для мульти-спина), ключ дня = getTodayKey().
    const today = getTodayKey();
    const prevDay = updates.fairEggsDay ?? player.fairEggsDay;
    const day = (prevDay && prevDay.date === today) ? prevDay : { date: today, count: 0 };
    const remaining = Math.max(0, basEggDailyCap() - (day.count || 0));
    const amt = Math.min(reward.amount || 0, remaining);
    resolved.basiliskEggs = amt;
    resolved.basiliskEggsCapped = amt < (reward.amount || 0); // упёрлись в дневной лимит
    if (amt > 0) {
      updates.fairEggsDay = { date: today, count: (day.count || 0) + amt };
      updates.basiliskEggsWon = (updates.basiliskEggsWon ?? player.basiliskEggsWon ?? 0) + amt;
      // Oleg 2026-08-08 v3: яйца больше НЕ уходят сразу в Basilisk — копятся в
      // Складе (раздел «Драгоценности»). Игрок сам отправляет их кнопкой
      // (sendBasiliskEggs, 10% остаётся в игре).
      updates.basiliskEggs = (updates.basiliskEggs ?? player.basiliskEggs ?? 0) + amt;
    }
  }
  return resolved;
}

export function getWheelState(telegramId) {
  const player = db.getPlayer(telegramId);
  const active = player ? isActivePlayer(player.id) : false;
  const spins = player ? getSpins(player) : { free: 0, paid: 0 };
  const availableGifts = getAvailableGifts(telegramId);
  const giftAvailable = availableGifts.length > 0;
  // Витрина колеса строится через buildWheelSectors, чтобы зимний буст egg-веса
  // (WINTER_EGG_WEIGHT_MULT) отражался и в отрисовке долек, а не только в исходе.
  const eggsRemaining = player ? eggsRemainingToday(player, {}) : Infinity;
  const dispOpts = { tid: telegramId, eggsRemaining, excludeEggs: eggsRemaining <= 0 };
  return {
    stopped: ROULETTE_STOPPED,
    stoppedMsg: ROULETTE_STOPPED_MSG,
    freeSectors: buildWheelSectors('free', dispOpts),
    paidSectors: buildWheelSectors('paid', dispOpts),
    freeSpins: spins.free,
    paidSpins: spins.paid,
    resSpinCosts: RES_SPIN_COSTS,
    spinPacks: SPIN_PACKS,
    activePlayer: active,
    telegramGift: {
      available: giftAvailable,
      count: availableGifts.length,
      paidOnly: true,
      odds: getFairGiftSpinOdds(),
      kind: FAIR_TELEGRAM_GIFT_KIND,
      url: availableGifts[0]?.url || FAIR_TELEGRAM_GIFT_URL,
      gifts: availableGifts.map((g) => ({ giftId: g.giftId, label: g.label, icon: g.icon, url: g.url })),
    },
  };
}

// wheelType = 'free' | 'paid'
// payResource = 'gold'|'food'|'wood'|'ore' (only when wheelType='paid' and no stored spins)
export function spinWheel(telegramId, wheelType, payResource) {
  if (ROULETTE_STOPPED) return { error: 'roulette_stopped', message: ROULETTE_STOPPED_MSG };
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'Player not found' };

  const today = getTodayKey();
  const spins = getSpins(player);
  const updates = {};
  let spent = null;

  if (wheelType === 'free') {
    if (spins.free <= 0) return { error: 'No free spins left' };
    const consumed = consumeFreeSpins(spins, today, 1);
    updates.fairSpins = { ...(player.fairSpins || {}), ...consumed, paid: spins.paid };
    delete updates.fairSpins.free;
  } else if (wheelType === 'paid') {
    if (spins.paid > 0) {
      updates.fairSpins = { ...(player.fairSpins || {}), date: today, daily: spins.daily, banked: spins.banked, paid: spins.paid - 1 };
      delete updates.fairSpins.free;
    } else {
      const validRes = ['gold', 'food', 'wood', 'ore'];
      if (!validRes.includes(payResource)) return { error: 'Choose a resource to pay with' };
      const cost = RES_SPIN_COSTS[payResource];
      if ((player.resources?.[payResource] || 0) < cost) return { error: `Not enough ${payResource}` };
      // owner 2026-08-10 (Oleg): минимум 50 000 ресурса должно оставаться на балансе
      if (((player.resources?.[payResource] || 0) - cost) < RES_MIN_FLOOR) {
        return { error: `Нужно оставить минимум ${RES_MIN_FLOOR} ${payResource}`, minFloor: RES_MIN_FLOOR };
      }
      const res = { ...player.resources };
      res[payResource] = +((res[payResource] || 0) - cost).toFixed(1);
      updates.resources = res;
      updates.fairSpins = { ...(player.fairSpins || {}), date: today, daily: spins.daily, banked: spins.banked, paid: spins.paid };
      delete updates.fairSpins.free;
      spent = { resource: payResource, amount: cost };
    }
  } else {
    return { error: 'Invalid wheel type' };
  }

  const eggsRemaining = eggsRemainingToday(player, updates);
  const opts = { eggsRemaining, excludeEggs: eggsRemaining <= 0, tid: telegramId };
  const sectors = buildWheelSectors(wheelType, opts);
  let { sectorIndex, sector, isGiftRoll } = pickWheelOutcome(wheelType, opts);

  let awardedGift = null;
  if (isGiftRoll) {
    const playerName = player.displayName || player.username || String(telegramId);
    awardedGift = tryReserveTelegramGift(telegramId, playerName, sector.giftId);
    if (!awardedGift) {
      const fallback = pickWeightedSector(sectors);
      sectorIndex = fallback.sectorIndex;
      sector = fallback.sector;
      isGiftRoll = false;
    }
  }

  const resolved = applyReward(player, sector.reward, updates);

  if (isGiftRoll && resolved.grandPrize) {
    notifyTelegramGiftWon(player, resolved.instanceId, awardedGift).catch(() => {});
  }

  if (wheelType === 'free' && sector.reward.type === 'tons') {
    updates.freeSpinTonWon = +((player.freeSpinTonWon || 0) + sector.reward.amount).toFixed(4);
  }

  updates._noLootSkim = true; // Olegka 2026-08-14: выигрыш колеса не отдаёт 20% в склад грабежа
  db.updatePlayer(telegramId, updates);

  if (spent) creditSystem({ [spent.resource]: spent.amount, source: 'wheel_spin' });

  const fs = updates.fairSpins || {};
  const newDaily = fs.daily ?? spins.daily;
  const newBanked = fs.banked ?? spins.banked;
  const newSpins = { free: newDaily + newBanked, paid: fs.paid ?? spins.paid };
  addToHistory(player, {
    game: 'wheel', wheelType, spent, prizes: [resolved], count: 1,
  });

  const updatedRes = updates.resources || player.resources;
  return {
    sectorIndex,
    sector: { id: sector.id, label: sector.label, icon: sector.icon, color: sector.color },
    reward: resolved,
    freeSpins: newSpins.free,
    paidSpins: newSpins.paid,
    resources: { gold: updatedRes?.gold, food: updatedRes?.food, wood: updatedRes?.wood, ore: updatedRes?.ore },
    tons: updates.tons ?? player.tons,
    artifactInventory: updates.artifactInventory,
    spent,
  };
}

// Multi-spin: spin N times at once, collect all results
// Дрон 2026-11-15 («крутить по 100 млн»): при тысячах спинов за раз ответ и
// fairHistory раздувались (по записи на каждый спин). Ответ группируем по
// сектору (+kind для артефактов) с полем n; в истории суммируем ресурсы/TON/
// спины/яйца, предметы — с n. Артефакты в истории остаются поштучно (аудит).
function groupSpinResults(results) {
  const keyOf = (r) => (r.reward?.type === 'artifact' && r.reward.kind ? `${r.sector.id}__${r.reward.kind}` : r.sector.id);
  const map = new Map();
  for (const r of results) {
    const key = keyOf(r);
    const g = map.get(key);
    if (g) g.n++;
    else map.set(key, { ...r, n: 1 });
  }
  // группа последнего спина — в конец: по ней клиент крутит анимацию колеса
  const lastKey = keyOf(results[results.length - 1]);
  const lastG = map.get(lastKey);
  map.delete(lastKey);
  return [...map.values(), lastG];
}

// perf 2026-12-02: «простые» артефакты (только type/kind/name/rarity/instanceId) в
// истории пакетного спина храним группой { type, kind, name, rarity, n, instanceIds[] }
// вместо тысячи отдельных объектов (запись доходила до 140 КБ). instanceId сохраняются
// все (аудит), начисления не меняются — это только запись в fairHistory. Для клиента
// getFairStats разворачивает группу обратно в поштучный список (expandHistoryPrizes),
// поэтому вид истории и восстановление спина по истории остаются прежними.
const ART_GROUP_KEYS = new Set(['type', 'kind', 'name', 'rarity', 'instanceId']);
function isPlainArtifactPrize(p) {
  if (!p || p.type !== 'artifact' || !p.kind || !p.instanceId) return false;
  for (const k of Object.keys(p)) if (!ART_GROUP_KEYS.has(k)) return false;
  return true;
}
function expandHistoryPrizes(prizes) {
  if (!Array.isArray(prizes)) return prizes;
  let has = false;
  for (const p of prizes) if (p && p.type === 'artifact' && Array.isArray(p.instanceIds)) { has = true; break; }
  if (!has) return prizes;
  const out = [];
  for (const p of prizes) {
    if (p && p.type === 'artifact' && Array.isArray(p.instanceIds)) {
      for (const id of p.instanceIds) {
        const one = { type: 'artifact', kind: p.kind };
        if (p.name !== undefined) one.name = p.name;
        if (p.rarity !== undefined) one.rarity = p.rarity;
        one.instanceId = id;
        out.push(one);
      }
    } else out.push(p);
  }
  return out;
}

function compactPrizes(prizes) {
  const out = [];
  const sums = new Map();
  const artGroups = new Map();
  for (const p of prizes) {
    if (!p) continue;
    if (isPlainArtifactPrize(p)) {
      const ak = `${p.kind}|${p.name ?? ''}|${p.rarity ?? ''}`;
      const g = artGroups.get(ak);
      if (!g) {
        const c = { type: 'artifact', kind: p.kind };
        if (p.name !== undefined) c.name = p.name;
        if (p.rarity !== undefined) c.rarity = p.rarity;
        c.n = 1;
        c.instanceIds = [p.instanceId];
        artGroups.set(ak, c);
        out.push(c);
      } else { g.n++; g.instanceIds.push(p.instanceId); }
      continue;
    }
    let key = null;
    if (p.type === 'resource') key = `res:${p.resource}`;
    else if (p.type === 'tons' || p.type === 'freeSpin' || p.type === 'paidSpin') key = p.type;
    else if (p.type === 'item') key = `item:${p.itemId}`;
    else if (p.type === 'basiliskEggs') key = 'eggs';
    if (!key) { out.push(p); continue; }
    const g = sums.get(key);
    if (!g) { const c = { ...p, n: 1 }; sums.set(key, c); out.push(c); continue; }
    g.n++;
    if (p.type === 'item') continue;
    g.amount = +((g.amount || 0) + (p.amount || 0)).toFixed(4);
    if (p.type === 'basiliskEggs') g.basiliskEggs = (g.basiliskEggs || 0) + (p.basiliskEggs || 0);
  }
  return out;
}

export function spinWheelMulti(telegramId, wheelType, payResource, count) {
  if (ROULETTE_STOPPED) return { error: 'roulette_stopped', message: ROULETTE_STOPPED_MSG };
  // owner 2026-08-08 (Oleg): «безлим спины» — per-request cap raised 100 → 1000
  // Дрон 2026-11-15: макс. ставка рулетки ×10 — cap 1000 → 10000
  count = Math.min(Math.max(1, count || 1), 10000);
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'Player not found' };

  const today = getTodayKey();
  let spins = getSpins(player);
  const updates = {};
  const results = [];
  let totalSpent = {};

  for (let i = 0; i < count; i++) {
    const curPlayer = { ...player, resources: updates.resources || { ...player.resources }, tons: updates.tons ?? player.tons, fairSpins: updates.fairSpins || { ...(player.fairSpins || {}) }, inventory: updates.inventory || { ...(player.inventory || {}) } };
    const curFS = updates.fairSpins || {};
    const curDaily = curFS.daily ?? spins.daily;
    const curBanked = curFS.banked ?? spins.banked;
    const curPaid = curFS.paid ?? spins.paid;
    const curSpins = { free: curDaily + curBanked, paid: curPaid, daily: curDaily, banked: curBanked };

    if (wheelType === 'free') {
      if (curSpins.free <= 0) break;
      const consumed = consumeFreeSpins(curSpins, today, 1);
      updates.fairSpins = { ...(curPlayer.fairSpins || {}), ...consumed, paid: curSpins.paid };
      delete updates.fairSpins.free;
    } else if (wheelType === 'paid') {
      if (curSpins.paid > 0) {
        updates.fairSpins = { ...(curPlayer.fairSpins || {}), date: today, daily: curSpins.daily, banked: curSpins.banked, paid: curSpins.paid - 1 };
        delete updates.fairSpins.free;
      } else {
        const validRes = ['gold', 'food', 'wood', 'ore'];
        if (!validRes.includes(payResource)) break;
        const cost = RES_SPIN_COSTS[payResource];
        const curRes = updates.resources || { ...player.resources };
        if (((curRes[payResource] || 0) - cost) < RES_MIN_FLOOR) break; // owner 2026-08-10: минимум 50 000 остаётся
        curRes[payResource] = +((curRes[payResource] || 0) - cost).toFixed(1);
        updates.resources = curRes;
        updates.fairSpins = { ...(curPlayer.fairSpins || {}), date: today, daily: curSpins.daily, banked: curSpins.banked, paid: curSpins.paid };
        delete updates.fairSpins.free;
        totalSpent[payResource] = (totalSpent[payResource] || 0) + cost;
      }
    } else break;

    const eggsRemaining = eggsRemainingToday(curPlayer, updates);
    const opts = { eggsRemaining, excludeEggs: eggsRemaining <= 0, tid: telegramId };
    const sectors = buildWheelSectors(wheelType, opts);
    let { sectorIndex, sector, isGiftRoll } = pickWheelOutcome(wheelType, opts);

    let awardedGift = null;
    if (isGiftRoll) {
      const playerName = curPlayer.displayName || curPlayer.username || String(telegramId);
      awardedGift = tryReserveTelegramGift(telegramId, playerName, sector.giftId);
      if (!awardedGift) {
        const fallback = pickWeightedSector(sectors);
        sectorIndex = fallback.sectorIndex;
        sector = fallback.sector;
        isGiftRoll = false;
      }
    }

    const resolved = applyReward(curPlayer, sector.reward, updates);
    if (isGiftRoll && resolved.grandPrize) {
      notifyTelegramGiftWon(curPlayer, resolved.instanceId, awardedGift).catch(() => {});
    }
    if (wheelType === 'free' && sector.reward.type === 'tons') {
      updates.freeSpinTonWon = +((updates.freeSpinTonWon ?? player.freeSpinTonWon ?? 0) + sector.reward.amount).toFixed(4);
    }
    results.push({ sectorIndex, sector: { id: sector.id, label: sector.label, icon: sector.icon, color: sector.color }, reward: resolved });
  }

  if (results.length === 0) return { error: 'Cannot spin' };
  updates._noLootSkim = true; // Olegka 2026-08-14: выигрыш колеса (мульти) не отдаёт 20% в склад грабежа
  db.updatePlayer(telegramId, updates);

  if (Object.keys(totalSpent).length > 0) {
    creditSystem({ ...totalSpent, source: `wheel_multi_spin x${results.length}` });
  }

  addToHistory(player, {
    game: 'wheel', wheelType,
    spent: Object.keys(totalSpent).length > 0 ? totalSpent : null,
    prizes: compactPrizes(results.map(r => r.reward)),
    count: results.length,
  });

  const updatedRes = updates.resources || player.resources;
  const fs2 = updates.fairSpins || {};
  const finalDaily = fs2.daily ?? spins.daily;
  const finalBanked = fs2.banked ?? spins.banked;
  const newSpins = { free: finalDaily + finalBanked, paid: fs2.paid ?? spins.paid };
  return {
    results: groupSpinResults(results),
    count: results.length,
    freeSpins: newSpins.free,
    paidSpins: newSpins.paid,
    resources: { gold: updatedRes?.gold, food: updatedRes?.food, wood: updatedRes?.wood, ore: updatedRes?.ore },
    tons: updates.tons ?? player.tons,
    artifactInventory: updates.artifactInventory,
    spent: totalSpent,
  };
}

export function buySpinPack(telegramId, packId) {
  if (ROULETTE_STOPPED) return { error: 'roulette_stopped', message: ROULETTE_STOPPED_MSG };
  const pack = SPIN_PACKS.find(p => p.id === packId);
  if (!pack) return { error: 'Invalid pack' };

  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'Player not found' };
  // Olegka 2026-09-18: платные прокрутки покупаются только за СПЕНДЕБЕЛЬНЫЙ TON
  // (tons - lockedTons). Несъёмная игровая/компенсационная бронь в Ярмарке не
  // участвует — иначе её можно «отмыть» в выводимый TON через TON-дроп колеса.
  const lockedT = Math.max(0, Number(player.lockedTons) || 0);
  const spendableT = Math.max(0, +(((player.tons || 0) - lockedT)).toFixed(4));
  if (spendableT < pack.price) return { error: 'Not enough GRAM' };

  const newTons = Math.max(0, +((player.tons || 0) - pack.price).toFixed(2));
  const cur = getSpins(player);
  const sp = { ...(player.fairSpins || {}), date: getTodayKey() };
  sp.daily = cur.daily;
  sp.banked = cur.banked;
  sp.paid = (sp.paid || 0) + pack.spins;
  delete sp.free;

  const packLabel = pack.bonus > 0
    ? `${pack.spins - pack.bonus} + ${pack.bonus} bonus = ${pack.spins} spins`
    : `${pack.spins} spins`;
  const wh = addSpendEntry(player, { type: 'spin_pack', amount: pack.price, note: packLabel });
  db.updatePlayer(telegramId, { tons: newTons, fairSpins: sp, walletHistory: wh });

  creditSystem({ tons: pack.price, source: `spin_pack ${packId}` });

  addToHistory(player, {
    game: 'pack', spent: { tons: pack.price },
    prizes: [{ type: 'paidSpin', amount: pack.spins }], count: 1,
  });

  return { success: true, paidSpins: sp.paid, tons: newTons, pack };
}

export function getRouletteConfig() {
  return { freeSectors: FREE_SECTORS, paidSectors: PAID_SECTORS };
}


// ═══════════════════════════════════════
//  3. ROLLS — resource roulette
// ═══════════════════════════════════════

const ROLLS_MAX_PLAYERS = 10;
const ROLLS_FEE = 0.05;
const ROLLS_TIMER_MS = 60_000;
const ROLLS_FINISH_GRACE_MS = 3000;
const ROLLS_MIN_GOLD_EQUIV = 100;
const FALLBACK_RATES = { gold: 1, food: 0.5, wood: 0.8, ore: 1.5 };
// 20.12: было 100 (в 111 800 раз дешевле реального курса) — TON в Rolls «дарили» голдовым игрокам.
const TON_TO_GOLD = () => getGoldPerTon();

const ROLLS_BOT_NAMES = [
  'Martin', 'Patsy Smith', 'Steven Wilson', 'Cheryl Jacobson',
  'Nate Parrish', 'Bill Caldwell', 'Judith Johnson', 'Beverly Henson',
  'Brandi Simon', 'Pamela Lawson', 'Jose Rodriguez', 'Otavio Firmino',
  'Bruno D.', 'Silvia', 'Carla Vega', 'Morteza A.',
  'Kerem S.', 'Naga Raj', 'Vicky Kalai', 'Kushagra S.',
  'Tom Garza', 'Jim Levesque', 'Martha Thompson', 'Misty Stevenson',
  'Michael A.', 'Charles Lewis', 'Alfred', 'Fritz',
  'Ozan', 'Emil', 'Arda', 'Tokito',
];
const BOT_AVATAR_COUNT = 35;
function getBotAvatarUrl(botName) {
  let hash = 0;
  for (let i = 0; i < botName.length; i++) hash = ((hash << 5) - hash + botName.charCodeAt(i)) | 0;
  const idx = (Math.abs(hash) % BOT_AVATAR_COUNT) + 1;
  return `/bot-avatars/${idx}.jpg`;
}
let rollsBotTimers = [];

// 20.12 аудит: ставить можно только выводимый TON (tons − lockedTons), как в казино/у Торговца —
// иначе несъёмная бронь через ставку и выигрыш «отмывалась» в выводимый TON.
function fairSpendableTons(p) {
  return Math.max(0, +(((Number(p?.tons) || 0) - Math.max(0, Number(p?.lockedTons) || 0))).toFixed(4));
}

export function getMarketGoldRates() {
  const rates = { gold: 1, food: 0, wood: 0, ore: 0 };
  for (const pair of ['food_gold', 'wood_gold', 'ore_gold']) {
    const orders = db.getActiveOrders(pair);
    if (!orders.length) { rates[pair.split('_')[0]] = FALLBACK_RATES[pair.split('_')[0]]; continue; }
    const sorted = [...orders].sort((a, b) => a.pricePerUnit - b.pricePerUnit);
    const top = sorted.slice(0, 10);
    const avgTop = top.reduce((s, o) => s + o.pricePerUnit, 0) / top.length;
    // 20.12 аудит: 10 копеечных лотов по 100 шт. роняли курс до ~0 и делали Rolls выгодным для голды.
    const median = sorted[Math.floor(sorted.length / 2)].pricePerUnit;
    const res = pair.split('_')[0];
    rates[res] = +Math.max(avgTop, 0.7 * median, FALLBACK_RATES[res]).toFixed(6);
  }
  if (!rates.food) rates.food = FALLBACK_RATES.food;
  if (!rates.wood) rates.wood = FALLBACK_RATES.wood;
  if (!rates.ore) rates.ore = FALLBACK_RATES.ore;
  return rates;
}

function toGoldEquiv(res, rates) {
  return +(
    (res.gold || 0) * rates.gold +
    (res.food || 0) * rates.food +
    (res.wood || 0) * rates.wood +
    (res.ore || 0) * rates.ore +
    (res.tons || 0) * TON_TO_GOLD()
  ).toFixed(1);
}

let rollsRound = null;
let rollsTimer = null;
let rollsLastResult = null;
let rollsAutoTimer = null;
let rollsCooldownUntil = 0;
const ROLLS_COOLDOWN_MS = 12_000;

function createRollsRound() {
  return {
    id: crypto.randomBytes(8).toString('hex'),
    players: [],
    pot: { gold: 0, food: 0, wood: 0, ore: 0, tons: 0 },
    totalGoldEquiv: 0,
    status: 'open',
    createdAt: Date.now(),
    endsAt: null,
    winner: null,
    prize: null,
  };
}

function ensureRollsRound() {
  if (Date.now() < rollsCooldownUntil) return null;
  if (!rollsRound || rollsRound.status !== 'open') {
    rollsRound = createRollsRound();
    seedRollsRound();
  }
  return rollsRound;
}

function seedRollsRound() {
  const round = rollsRound;
  if (!round || round.status !== 'open') return;

  const seedCount = 1 + Math.floor(Math.random() * 3);
  const shuffled = [...ROLLS_BOT_NAMES].sort(() => Math.random() - 0.5);
  for (let i = 0; i < seedCount; i++) {
    addBotToRollsRaw(shuffled[i], round);
  }

  round.endsAt = Date.now() + ROLLS_TIMER_MS;
  rollsTimer = setTimeout(() => rollsTimerFired(), ROLLS_TIMER_MS + ROLLS_FINISH_GRACE_MS);
  scheduleRollsBots(seedCount);
  console.log(`[rolls] New round seeded with ${seedCount} bots, scheduling more`);
}

function startAutoRollsCycle() {
  if (rollsAutoTimer) return;
  const delay = ROLLS_COOLDOWN_MS + 2000 + Math.floor(Math.random() * 5000);
  rollsAutoTimer = setTimeout(() => {
    rollsAutoTimer = null;
    ensureRollsRound();
  }, delay);
}

export function getRollsState(telegramId) {
  const round = ensureRollsRound();
  const rates = getMarketGoldRates();

  let lr = rollsLastResult;
  if (lr && telegramId && lr.winner) {
    lr = {
      ...lr,
      winner: { ...lr.winner, isYou: lr.winner.id === String(telegramId) },
      round: lr.round ? {
        ...lr.round,
        players: lr.round.players.map(p => ({ ...p, isYou: p.id === String(telegramId) })),
      } : lr.round,
    };
  }

  return {
    round: round ? formatRollsRound(round, telegramId) : null,
    rates,
    tonToGold: TON_TO_GOLD(),
    lastResult: lr,
    cooldown: Date.now() < rollsCooldownUntil,
    cooldownUntil: rollsCooldownUntil,
    maxPlayers: ROLLS_MAX_PLAYERS,
    fee: ROLLS_FEE,
    minGoldEquiv: ROLLS_MIN_GOLD_EQUIV,
  };
}

export function joinRolls(telegramId, bet) {
  const round = ensureRollsRound();
  if (!round) return { error: 'Round starting soon...' };
  if (round.status !== 'open') return { error: 'Round closed' };

  const existing = round.players.find(p => p.id === String(telegramId));
  if (!existing && round.players.length >= ROLLS_MAX_PLAYERS) return { error: 'Round full' };

  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'Player not found' };

  const gold = Math.max(0, Math.floor(+bet.gold || 0));
  const food = Math.max(0, Math.floor(+bet.food || 0));
  const wood = Math.max(0, Math.floor(+bet.wood || 0));
  const ore = Math.max(0, Math.floor(+bet.ore || 0));
  const tons = Math.max(0, +(+bet.tons || 0).toFixed(4));
  if (gold + food + wood + ore + tons <= 0) return { error: 'Empty bet' };

  const rates = getMarketGoldRates();
  const contrib = { gold, food, wood, ore, tons };
  const goldEquiv = toGoldEquiv(contrib, rates);

  if (!existing && goldEquiv < ROLLS_MIN_GOLD_EQUIV) {
    return { error: `Minimum bet: ${ROLLS_MIN_GOLD_EQUIV} gold equivalent` };
  }

  const pr = player.resources || {};
  if ((pr.gold || 0) < gold) return { error: 'Not enough gold' };
  if ((pr.food || 0) < food) return { error: 'Not enough food' };
  if ((pr.wood || 0) < wood) return { error: 'Not enough wood' };
  if ((pr.ore || 0) < ore) return { error: 'Not enough ore' };
  if (fairSpendableTons(player) < tons) return { error: 'Not enough GRAM' };

  // owner 2026-08-10 (Oleg): нельзя скидывать ресурсы/голду в 0 — после ставки
  // минимум 50 000 каждого ресурса должно оставаться на балансе.
  if (gold > 0 && (pr.gold || 0) - gold < RES_MIN_FLOOR) return { error: `Нужно оставить минимум ${RES_MIN_FLOOR} gold`, minFloor: RES_MIN_FLOOR };
  if (food > 0 && (pr.food || 0) - food < RES_MIN_FLOOR) return { error: `Нужно оставить минимум ${RES_MIN_FLOOR} food`, minFloor: RES_MIN_FLOOR };
  if (wood > 0 && (pr.wood || 0) - wood < RES_MIN_FLOOR) return { error: `Нужно оставить минимум ${RES_MIN_FLOOR} wood`, minFloor: RES_MIN_FLOOR };
  if (ore > 0 && (pr.ore || 0) - ore < RES_MIN_FLOOR) return { error: `Нужно оставить минимум ${RES_MIN_FLOOR} ore`, minFloor: RES_MIN_FLOOR };

  const res = { ...pr };
  res.gold = +((res.gold || 0) - gold).toFixed(1);
  res.food = +((res.food || 0) - food).toFixed(1);
  res.wood = +((res.wood || 0) - wood).toFixed(1);
  res.ore = +((res.ore || 0) - ore).toFixed(1);
  const updates = { resources: res };
  if (tons > 0) {
    updates.tons = Math.max(0, +((player.tons || 0) - tons).toFixed(4));
  }
  db.updatePlayer(telegramId, updates);

  round.pot.gold += gold;
  round.pot.food += food;
  round.pot.wood += wood;
  round.pot.ore += ore;
  round.pot.tons = +((round.pot.tons || 0) + tons).toFixed(4);
  round.totalGoldEquiv += goldEquiv;

  if (existing) {
    existing.contributed.gold += gold;
    existing.contributed.food += food;
    existing.contributed.wood += wood;
    existing.contributed.ore += ore;
    existing.contributed.tons = +((existing.contributed.tons || 0) + tons).toFixed(4);
    existing.goldEquiv += goldEquiv;
  } else {
    const pName = player.displayName || player.username || player.firstName || `#${String(telegramId).slice(-4)}`;
    round.players.push({ id: String(telegramId), name: pName, contributed: contrib, goldEquiv, joinedAt: Date.now() });
  }

  for (const p of round.players) {
    p.share = round.totalGoldEquiv > 0 ? +(p.goldEquiv / round.totalGoldEquiv * 100).toFixed(1) : 0;
  }

  if (!existing && round.players.length >= ROLLS_MAX_PLAYERS) {
    clearRollsBotTimers();
    if (rollsTimer) { clearTimeout(rollsTimer); rollsTimer = null; }
    return finishRollsRound(telegramId);
  }

  return {
    joined: true,
    added: !!existing,
    round: formatRollsRound(round, telegramId),
    resources: res,
    tons: updates.tons ?? player.tons,
  };
}

function clearRollsBotTimers() {
  for (const t of rollsBotTimers) clearTimeout(t);
  rollsBotTimers = [];
}

function scheduleRollsBots(alreadySeeded = 0) {
  clearRollsBotTimers();
  const totalBots = 4 + Math.floor(Math.random() * 6); // 4-9 total
  const remaining = totalBots - alreadySeeded;
  if (remaining <= 0) return;

  const usedNames = new Set((rollsRound?.players || []).map(p => p.name));
  const available = ROLLS_BOT_NAMES.filter(n => !usedNames.has(n))
    .sort(() => Math.random() - 0.5).slice(0, remaining);

  console.log(`[rolls] Scheduling ${available.length} more bots (${alreadySeeded} seeded)`);
  for (let i = 0; i < available.length; i++) {
    const delay = 4000 + Math.floor(Math.random() * 40000);
    const name = available[i];
    const t = setTimeout(() => {
      try { addBotToRolls(name); }
      catch (e) { console.error(`[rolls] Bot join error (${name}):`, e.message); }
    }, delay);
    rollsBotTimers.push(t);
  }
}

function addBotToRollsRaw(botName, round) {
  const rates = getMarketGoldRates();
  const contrib = { gold: 0, food: 0, wood: 0, ore: 0 };
  const count = 1 + Math.floor(Math.random() * 3);
  const chosen = ['gold', 'food', 'wood', 'ore'].sort(() => Math.random() - 0.5).slice(0, count);
  for (const r of chosen) {
    if (r === 'gold') contrib.gold = 200 + Math.floor(Math.random() * 4800);
    else if (r === 'food') contrib.food = 300 + Math.floor(Math.random() * 7000);
    else if (r === 'wood') contrib.wood = 200 + Math.floor(Math.random() * 5000);
    else if (r === 'ore') contrib.ore = 100 + Math.floor(Math.random() * 3000);
  }

  let goldEquiv = toGoldEquiv(contrib, rates);
  if (goldEquiv < ROLLS_MIN_GOLD_EQUIV) {
    contrib.gold += Math.ceil(ROLLS_MIN_GOLD_EQUIV - goldEquiv);
    goldEquiv = toGoldEquiv(contrib, rates);
  }

  round.pot.gold += contrib.gold;
  round.pot.food += contrib.food;
  round.pot.wood += contrib.wood;
  round.pot.ore += contrib.ore;
  round.totalGoldEquiv += goldEquiv;

  const botId = `rollsbot_${botName.replace(/\s/g, '_').toLowerCase()}`;
  round.players.push({
    id: botId, name: botName, contributed: contrib,
    goldEquiv, joinedAt: Date.now(), isBot: true,
    avatarUrl: getBotAvatarUrl(botName),
  });

  for (const p of round.players) {
    p.share = round.totalGoldEquiv > 0 ? +(p.goldEquiv / round.totalGoldEquiv * 100).toFixed(1) : 0;
  }
  return goldEquiv;
}

function addBotToRolls(botName) {
  if (!rollsRound || rollsRound.status !== 'open') return;
  if (rollsRound.players.length >= ROLLS_MAX_PLAYERS) return;

  const eq = addBotToRollsRaw(botName, rollsRound);
  console.log(`[rolls] Bot "${botName}" joined (${rollsRound.players.length}/${ROLLS_MAX_PLAYERS}), equiv=${eq}`);

  if (rollsRound.players.length >= ROLLS_MAX_PLAYERS) {
    clearRollsBotTimers();
    if (rollsTimer) { clearTimeout(rollsTimer); rollsTimer = null; }
    finishRollsRound(null);
  }
}

function rollsTimerFired() {
  rollsTimer = null;
  clearRollsBotTimers();
  if (!rollsRound || rollsRound.status !== 'open') return;
  if (rollsRound.players.length >= 2) {
    finishRollsRound(null);
  } else {
    refundRollsRound();
  }
}

function refundRollsRound() {
  const round = rollsRound;
  if (!round) return;
  for (const p of round.players) {
    if (p.isBot) continue;
    const pl = db.getPlayer(p.id);
    if (!pl) continue;
    const res = { ...pl.resources };
    res.gold = +((res.gold || 0) + p.contributed.gold).toFixed(1);
    res.food = +((res.food || 0) + p.contributed.food).toFixed(1);
    res.wood = +((res.wood || 0) + p.contributed.wood).toFixed(1);
    res.ore = +((res.ore || 0) + p.contributed.ore).toFixed(1);
    const refundUpd = { resources: res, _noLootSkim: true }; // возврат ставки — не через склад грабежа
    if (p.contributed.tons > 0) {
      refundUpd.tons = +((pl.tons || 0) + p.contributed.tons).toFixed(4);
    }
    db.updatePlayer(p.id, refundUpd);
  }
  rollsLastResult = { refunded: true, round: formatRollsRound(round, null), finishedAt: Date.now() };
  rollsRound = null;
  startAutoRollsCycle();
}

function finishRollsRound(viewerId) {
  const round = rollsRound;
  if (!round) return null;
  round.status = 'finished';

  const total = round.totalGoldEquiv;
  let roll = Math.random() * total;
  let winner = round.players[0];
  for (const p of round.players) {
    roll -= p.goldEquiv;
    if (roll <= 0) { winner = p; break; }
  }
  round.winner = winner;

  const mult = 1 - ROLLS_FEE;
  const prize = {
    gold: Math.floor(round.pot.gold * mult),
    food: Math.floor(round.pot.food * mult),
    wood: Math.floor(round.pot.wood * mult),
    ore: Math.floor(round.pot.ore * mult),
    tons: +((round.pot.tons || 0) * mult).toFixed(4),
  };
  round.prize = prize;

  const feeGold = round.pot.gold - prize.gold;
  const feeFood = round.pot.food - prize.food;
  const feeWood = round.pot.wood - prize.wood;
  const feeOre = round.pot.ore - prize.ore;
  const feeTons = +((round.pot.tons || 0) - prize.tons).toFixed(4);
  creditSystem({ gold: feeGold, food: feeFood, wood: feeWood, ore: feeOre, tons: feeTons, source: 'rolls_fee' });

  if (!winner.isBot) {
    const winnerPlayer = db.getPlayer(winner.id);
    if (winnerPlayer) {
      const res = { ...winnerPlayer.resources };
      res.gold = +((res.gold || 0) + prize.gold).toFixed(1);
      res.food = +((res.food || 0) + prize.food).toFixed(1);
      res.wood = +((res.wood || 0) + prize.wood).toFixed(1);
      res.ore = +((res.ore || 0) + prize.ore).toFixed(1);
      const wUpd = { resources: res, _noLootSkim: true }; // выигрыш рулетки не отдаёт 20% в склад грабежа
      if (prize.tons > 0) {
        wUpd.tons = +((winnerPlayer.tons || 0) + prize.tons).toFixed(4);
      }
      db.updatePlayer(winner.id, wUpd);
    }
  } else {
    creditSystem({ gold: prize.gold, food: prize.food, wood: prize.wood, ore: prize.ore, tons: prize.tons, source: 'rolls_bot_win' });
  }

  const rates = getMarketGoldRates();
  for (const p of round.players) {
    if (p.isBot) continue;
    const isWinner = p.id === winner.id;
    addToHistory(db.getPlayer(p.id), {
      game: 'rolls',
      spent: { gold: p.contributed.gold, food: p.contributed.food, wood: p.contributed.wood, ore: p.contributed.ore, tons: p.contributed.tons || 0 },
      prizes: isWinner ? [
        { type: 'resource', resource: 'gold', amount: prize.gold },
        { type: 'resource', resource: 'food', amount: prize.food },
        { type: 'resource', resource: 'wood', amount: prize.wood },
        { type: 'resource', resource: 'ore', amount: prize.ore },
        ...(prize.tons > 0 ? [{ type: 'ton', amount: prize.tons }] : []),
      ].filter(x => x.amount > 0) : [],
      goldEquiv: p.goldEquiv,
      delta: isWinner ? toGoldEquiv(prize, rates) - p.goldEquiv : -p.goldEquiv,
    });
  }

  const winnerIdx = round.players.indexOf(winner);
  rollsLastResult = {
    finished: true,
    round: formatRollsRound(round, null),
    winner: { id: winner.id, name: winner.name, index: winnerIdx },
    prize,
    pot: { ...round.pot },
    players: round.players.length,
    finishedAt: Date.now(),
  };

  rollsRound = null;
  rollsCooldownUntil = Date.now() + ROLLS_COOLDOWN_MS;
  startAutoRollsCycle();

  return {
    ...rollsLastResult,
    resources: viewerId ? db.getPlayer(viewerId)?.resources : null,
  };
}

function formatRollsRound(round, viewerId) {
  return {
    id: round.id,
    status: round.status,
    pot: round.pot,
    totalGoldEquiv: round.totalGoldEquiv,
    endsAt: round.endsAt,
    players: round.players.map(p => {
      const player = p.isBot ? null : db.getPlayer(p.id);
      return {
        id: p.id,
        name: p.name,
        contributed: p.contributed,
        goldEquiv: p.goldEquiv,
        share: p.share,
        isYou: p.id === String(viewerId),
        avatarUrl: p.isBot ? (p.avatarUrl || getBotAvatarUrl(p.name)) : (player?.avatarUrl || null),
      };
    }),
    winner: round.winner ? { id: round.winner.id, name: round.winner.name } : null,
    prize: round.prize,
  };
}


// ═══════════════════════════════════════
//  4. TON ROLLS — TON-only roulette
// ═══════════════════════════════════════

const TON_ROLLS_MAX_PLAYERS = 10;
const TON_ROLLS_FEE = 0.05;
const TON_ROLLS_TIMER_MS = 60_000;
const TON_ROLLS_MIN_BET = 0.1;
const TON_ROLLS_COOLDOWN_MS = 15_000;

const TON_ROLLS_BOT_NAMES = [
  'Carlos R.', 'Anya K.', 'Jin Woo', 'Fatima Z.', 'Liam O.', 'Priya S.',
  'Diego M.', 'Suki T.', 'Hans F.', 'Amira B.', 'Viktor N.', 'Lucia P.',
  'Yuto H.', 'Elena V.', 'Omar A.', 'Mia Chen',
];

let tonRollsRound = null;
let tonRollsTimer = null;
let tonRollsLastResult = null;
let tonRollsAutoTimer = null;
let tonRollsCooldownUntil = 0;
let tonRollsBotTimers = [];

function createTonRollsRound() {
  return {
    id: crypto.randomBytes(8).toString('hex'),
    players: [],
    pot: 0,
    status: 'open',
    createdAt: Date.now(),
    endsAt: null,
    winner: null,
    prize: null,
  };
}

function ensureTonRollsRound() {
  if (Date.now() < tonRollsCooldownUntil) return null;
  if (!tonRollsRound || tonRollsRound.status !== 'open') {
    tonRollsRound = createTonRollsRound();
    seedTonRollsRound();
  }
  return tonRollsRound;
}

function seedTonRollsRound() {
  const round = tonRollsRound;
  if (!round || round.status !== 'open') return;
  // No bots in TON Rolls — real players only
}

function addBotToTonRollsRaw(botName, round) {
  if (!round || round.players.length >= TON_ROLLS_MAX_PLAYERS) return 0;
  if (round.players.some(p => p.name === botName)) return 0;
  const tons = +(0.1 + Math.random() * 2.9).toFixed(2);
  round.pot = +(round.pot + tons).toFixed(4);
  const botId = `tonbot_${botName.replace(/\s/g, '_').toLowerCase()}`;
  round.players.push({
    id: botId, name: botName, contributed: tons,
    joinedAt: Date.now(), isBot: true,
    avatarUrl: getBotAvatarUrl(botName),
  });
  for (const p of round.players) {
    p.share = round.pot > 0 ? +(p.contributed / round.pot * 100).toFixed(1) : 0;
  }
  return tons;
}

function addBotToTonRolls(botName) {
  if (!tonRollsRound || tonRollsRound.status !== 'open') return;
  if (tonRollsRound.players.length >= TON_ROLLS_MAX_PLAYERS) return;
  addBotToTonRollsRaw(botName, tonRollsRound);
}

function clearTonRollsBotTimers() {
  tonRollsBotTimers.forEach(t => clearTimeout(t));
  tonRollsBotTimers = [];
}

function scheduleTonRollsBots(round) {
  clearTonRollsBotTimers();
  const alreadySeeded = round.players.filter(p => p.isBot).length;
  const remaining = Math.min(3, TON_ROLLS_MAX_PLAYERS - round.players.length) - 0;
  if (remaining <= 0) return;
  const usedNames = new Set(round.players.map(p => p.name));
  const available = TON_ROLLS_BOT_NAMES.filter(n => !usedNames.has(n))
    .sort(() => Math.random() - 0.5).slice(0, remaining);
  for (let i = 0; i < available.length; i++) {
    const delay = 5000 + Math.random() * 25000;
    const name = available[i];
    tonRollsBotTimers.push(setTimeout(() => addBotToTonRolls(name), delay));
  }
}

function startAutoTonRollsCycle() {
  // No auto-cycle needed — rounds created on demand when real players join
}

export function joinTonRolls(telegramId, tons) {
  const round = ensureTonRollsRound();
  if (!round) return { error: 'Round starting soon...' };
  if (round.status !== 'open') return { error: 'Round closed' };

  const existing = round.players.find(p => p.id === String(telegramId));
  if (!existing && round.players.length >= TON_ROLLS_MAX_PLAYERS) return { error: 'Round full' };

  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'Player not found' };

  const amount = Math.max(0, +(+tons || 0).toFixed(4));
  if (amount <= 0) return { error: 'Empty bet' };
  if (!existing && amount < TON_ROLLS_MIN_BET) return { error: `Minimum bet: ${TON_ROLLS_MIN_BET} GRAM` };
  if (fairSpendableTons(player) < amount) return { error: 'Not enough GRAM' };

  const newTons = Math.max(0, +((player.tons || 0) - amount).toFixed(4));
  db.updatePlayer(telegramId, { tons: newTons });

  round.pot = +(round.pot + amount).toFixed(4);

  if (existing) {
    existing.contributed = +(existing.contributed + amount).toFixed(4);
  } else {
    const pName = player.displayName || player.username || player.firstName || `#${String(telegramId).slice(-4)}`;
    round.players.push({
      id: String(telegramId), name: pName, contributed: amount,
      joinedAt: Date.now(), isBot: false,
    });
  }

  for (const p of round.players) {
    p.share = round.pot > 0 ? +(p.contributed / round.pot * 100).toFixed(1) : 0;
  }

  if (!round.endsAt) {
    round.endsAt = Date.now() + TON_ROLLS_TIMER_MS;
    tonRollsTimer = setTimeout(tonRollsTimerFired, TON_ROLLS_TIMER_MS + ROLLS_FINISH_GRACE_MS);
  }

  if (!existing && round.players.length >= TON_ROLLS_MAX_PLAYERS) {
    clearTonRollsBotTimers();
    if (tonRollsTimer) { clearTimeout(tonRollsTimer); tonRollsTimer = null; }
    return finishTonRollsRound(telegramId);
  }

  return {
    joined: true,
    added: !!existing,
    round: formatTonRollsRound(round, telegramId),
    tons: newTons,
  };
}

function tonRollsTimerFired() {
  tonRollsTimer = null;
  clearTonRollsBotTimers();
  if (!tonRollsRound || tonRollsRound.status !== 'open') return;
  if (tonRollsRound.players.length >= 2) {
    finishTonRollsRound(null);
  } else {
    refundTonRollsRound();
  }
}

function refundTonRollsRound() {
  const round = tonRollsRound;
  if (!round) return;
  for (const p of round.players) {
    if (p.isBot) continue;
    const pl = db.getPlayer(p.id);
    if (!pl) continue;
    db.updatePlayer(p.id, { tons: +((pl.tons || 0) + p.contributed).toFixed(4) });
  }
  tonRollsLastResult = { refunded: true, round: formatTonRollsRound(round, null), finishedAt: Date.now() };
  tonRollsRound = null;
  startAutoTonRollsCycle();
}

function finishTonRollsRound(viewerId) {
  const round = tonRollsRound;
  if (!round) return null;
  round.status = 'finished';

  const total = round.pot;
  let roll = Math.random() * total;
  let winner = round.players[0];
  for (const p of round.players) {
    roll -= p.contributed;
    if (roll <= 0) { winner = p; break; }
  }
  round.winner = winner;

  const prize = +((round.pot) * (1 - TON_ROLLS_FEE)).toFixed(4);
  const fee = +(round.pot - prize).toFixed(4);
  round.prize = prize;

  creditSystem({ tons: fee, source: 'ton_rolls_fee' });

  if (!winner.isBot) {
    const winnerPlayer = db.getPlayer(winner.id);
    if (winnerPlayer) {
      db.updatePlayer(winner.id, { tons: +((winnerPlayer.tons || 0) + prize).toFixed(4) });
    }
  } else {
    creditSystem({ tons: prize, source: 'ton_rolls_bot_win' });
  }

  for (const p of round.players) {
    if (p.isBot) continue;
    const isWinner = p.id === winner.id;
    addToHistory(db.getPlayer(p.id), {
      game: 'ton_rolls',
      spent: { tons: p.contributed },
      prizes: isWinner ? [{ type: 'ton', amount: prize }] : [],
      delta: isWinner ? prize - p.contributed : -p.contributed,
    });
  }

  const winnerIdx = round.players.indexOf(winner);
  tonRollsLastResult = {
    finished: true,
    round: formatTonRollsRound(round, null),
    winner: { id: winner.id, name: winner.name, index: winnerIdx },
    prize,
    pot: round.pot,
    players: round.players.length,
    finishedAt: Date.now(),
  };

  tonRollsRound = null;
  tonRollsCooldownUntil = Date.now() + TON_ROLLS_COOLDOWN_MS;
  startAutoTonRollsCycle();

  return {
    ...tonRollsLastResult,
    tons: viewerId ? db.getPlayer(viewerId)?.tons : null,
  };
}

function formatTonRollsRound(round, viewerId) {
  return {
    id: round.id,
    status: round.status,
    pot: round.pot,
    endsAt: round.endsAt,
    players: round.players.map(p => {
      const player = p.isBot ? null : db.getPlayer(p.id);
      return {
        id: p.id,
        name: p.name,
        contributed: p.contributed,
        share: p.share,
        isYou: p.id === String(viewerId),
        avatarUrl: p.isBot ? (p.avatarUrl || getBotAvatarUrl(p.name)) : (player?.avatarUrl || null),
      };
    }),
    winner: round.winner ? { id: round.winner.id, name: round.winner.name } : null,
    prize: round.prize,
  };
}

export function getTonRollsState(telegramId) {
  const round = ensureTonRollsRound();

  let lr = tonRollsLastResult;
  if (lr && telegramId && lr.winner) {
    lr = {
      ...lr,
      winner: { ...lr.winner, isYou: lr.winner.id === String(telegramId) },
      round: lr.round ? {
        ...lr.round,
        players: lr.round.players.map(p => ({ ...p, isYou: p.id === String(telegramId) })),
      } : lr.round,
    };
  }

  return {
    round: round ? formatTonRollsRound(round, telegramId) : null,
    lastResult: lr,
    cooldown: Date.now() < tonRollsCooldownUntil,
    cooldownUntil: tonRollsCooldownUntil,
    maxPlayers: TON_ROLLS_MAX_PLAYERS,
    fee: TON_ROLLS_FEE,
    minBet: TON_ROLLS_MIN_BET,
  };
}

// ═══════════════════════════════════════
//  HISTORY / STATS (shared)
// ═══════════════════════════════════════

function addToHistory(player, entry) {
  if (!player) return;
  const history = player.fairHistory || [];
  history.push({ ...entry, ts: Math.floor(Date.now() / 1000) });
  if (history.length > 100) history.splice(0, history.length - 100);
  db.updatePlayer(player.id || player.telegramId, { fairHistory: history });
}

export function getFairStats(telegramId) {
  const player = db.getPlayer(telegramId);
  if (!player) return { history: [], stats: {} };

  // 2026-05-18: scope stats to the CURRENT fair opening only — players were
  // confused seeing aggregated numbers from previous seasons (lifetime totals
  // looked like the new run's stats hadn't refreshed). fairHistory still
  // accumulates everything in storage, but the public response only counts
  // entries with `ts` after the current FAIR_REOPENS_AT.
  const seasonStartSec = Math.floor(FAIR_REOPENS_AT / 1000);
  const all = (player.fairHistory || []).filter(h => (h?.ts || 0) >= seasonStartSec);
  // perf 2026-12-02: группы артефактов (instanceIds) разворачиваем только в ответе
  const history = all.slice(-50).map(h => (h && Array.isArray(h.prizes) && h.prizes.some(p => p && Array.isArray(p.instanceIds)))
    ? { ...h, prizes: expandHistoryPrizes(h.prizes) } : h);

  function addSpent(s, spent) {
    if (!spent) return;
    if (spent.resource) { s[spent.resource] = (s[spent.resource] || 0) + (spent.amount || 0); return; }
    for (const [r, v] of Object.entries(spent)) if (v > 0) s[r] = (s[r] || 0) + v;
  }

  function addPrizes(target, prizes) {
    for (const p of (prizes || [])) {
      if (p.type === 'resource') target.resources[p.resource] = (target.resources[p.resource] || 0) + (p.amount || 0);
      else if (p.type === 'item') target.items[p.itemId] = (target.items[p.itemId] || 0) + (p.n || 1);
      else if (p.type === 'tons') target.tons += p.amount || 0;
      else if (p.type === 'freeSpin') target.freeSpins += p.amount || 0;
      else if (p.type === 'paidSpin') target.paidSpins += p.amount || 0;
    }
  }

  const mkWon = () => ({ resources: { gold: 0, food: 0, wood: 0, ore: 0 }, items: {}, tons: 0, freeSpins: 0, paidSpins: 0 });

  const s = {
    wheel: { total: 0, free: 0, paid: 0, storedUsed: 0, spent: { gold: 0, food: 0, wood: 0, ore: 0 }, won: mkWon() },
    rolls: { played: 0, won: 0, spent: { gold: 0, food: 0, wood: 0, ore: 0, tons: 0 }, wonResources: { gold: 0, food: 0, wood: 0, ore: 0, tons: 0 } },
    packs: { bought: 0, spentTons: 0, spinsReceived: 0 },
    trader: { bought: 0, spent: { gold: 0, tons: 0 }, items: {} },
    totals: { spent: { gold: 0, food: 0, wood: 0, ore: 0, tons: 0 }, won: mkWon() },
  };

  for (const h of all) {
    if (h.game === 'wheel') {
      const cnt = h.count || 1;
      if (h.prizes) {
        s.wheel.total += cnt;
        if (h.wheelType === 'free') s.wheel.free += cnt;
        else {
          s.wheel.paid += cnt;
          if (!h.spent || (typeof h.spent === 'object' && Object.values(h.spent).every(v => !v))) {
            s.wheel.storedUsed += cnt;
          }
        }
        addSpent(s.wheel.spent, h.spent);
        addSpent(s.totals.spent, h.spent);
        addPrizes(s.wheel.won, h.prizes);
        addPrizes(s.totals.won, h.prizes);
      } else {
        s.wheel.total++; s.wheel.paid++;
        if (h.bet) { s.wheel.spent.gold += h.bet; s.totals.spent.gold += h.bet; }
        if (h.delta > 0) { s.wheel.won.resources.gold += h.delta; s.totals.won.resources.gold += h.delta; }
        if (h.tonDelta > 0) { s.wheel.won.tons += h.tonDelta; s.totals.won.tons += h.tonDelta; }
      }
    } else if (h.game === 'rolls' || h.game === 'ton_rolls') {
      s.rolls.played++;
      if (h.spent) {
        for (const r of ['gold', 'food', 'wood', 'ore']) {
          const a = h.spent[r] || 0;
          if (a > 0) { s.rolls.spent[r] = (s.rolls.spent[r] || 0) + a; s.totals.spent[r] = (s.totals.spent[r] || 0) + a; }
        }
        if (h.spent.resource) { const r = h.spent.resource; const a = h.spent.amount || 0; s.rolls.spent[r] = (s.rolls.spent[r] || 0) + a; s.totals.spent[r] = (s.totals.spent[r] || 0) + a; }
        if (h.spent.tons) { s.rolls.spent.tons += h.spent.tons; s.totals.spent.tons += h.spent.tons; }
      } else if (h.bet) { s.rolls.spent.gold += h.bet; s.totals.spent.gold += h.bet; }
      if (h.delta > 0) {
        s.rolls.won++;
        if (h.prizes) {
          for (const p of h.prizes) {
            if (p.type === 'resource' && p.resource) {
              s.rolls.wonResources[p.resource] = (s.rolls.wonResources[p.resource] || 0) + (p.amount || 0);
            }
            if (p.type === 'tons' || p.type === 'ton') {
              s.rolls.wonResources.tons = (s.rolls.wonResources.tons || 0) + (p.amount || 0);
            }
          }
          addPrizes(s.totals.won, h.prizes);
        }
      }
    } else if (h.game === 'pack') {
      s.packs.bought++;
      if (h.spent?.tons) { s.packs.spentTons += h.spent.tons; s.totals.spent.tons += h.spent.tons; }
      for (const p of (h.prizes || [])) {
        if (p.type === 'paidSpin') s.packs.spinsReceived += p.amount || 0;
      }
    } else if (h.game === 'trader') {
      s.trader.bought++;
      if (h.spent?.gold) { s.trader.spent.gold += h.spent.gold; s.totals.spent.gold += h.spent.gold; }
      if (h.spent?.tons) { s.trader.spent.tons += h.spent.tons; s.totals.spent.tons += h.spent.tons; }
      for (const p of (h.prizes || [])) {
        if (p.type === 'item') s.trader.items[p.itemId] = (s.trader.items[p.itemId] || 0) + 1;
      }
      addPrizes(s.totals.won, h.prizes || []);
    }
  }

  return {
    history,
    stats: s,
    gold: player.resources?.gold || 0,
    food: player.resources?.food || 0,
    wood: player.resources?.wood || 0,
    ore: player.resources?.ore || 0,
    tons: player.tons || 0,
  };
}

// ═══════════════════════════════════════
//  5. AMBASSADOR ROLLS ROOMS
// ═══════════════════════════════════════

const ambassadorRooms = new Map();
const AMB_FEE = 0.05;
const AMB_ROOM_INACTIVITY_MS = 30 * 60 * 1000;
const AMB_COOLDOWN_MS = 5000;
const AMB_MIN_TON_BET = 0.1;
const AMB_MIN_GOLD_EQUIV = 100;
const AMB_FINISH_GRACE_MS = 3000;

function genRoomId() {
  return crypto.randomBytes(4).toString('hex');
}

export function createAmbassadorRoom(telegramId, type, maxPlayers, timerSec) {
  const player = db.getPlayer(telegramId);
  if (!player || !player.ambassador) return { error: 'Only ambassadors can create rooms' };
  if (type !== 'resources' && type !== 'ton') return { error: 'Invalid room type' };
  maxPlayers = Math.max(2, Math.min(10, Math.floor(+maxPlayers || 2)));
  timerSec = Math.max(30, Math.min(600, Math.floor(+timerSec || 60)));

  for (const [, room] of ambassadorRooms) {
    if (room.ownerId === String(telegramId) && room.active) {
      return { error: 'You already have an active room' };
    }
  }

  const id = genRoomId();
  const room = {
    id,
    ownerId: String(telegramId),
    ownerName: player.displayName || player.username || `#${String(telegramId).slice(-4)}`,
    type,
    config: { maxPlayers, timerSec },
    round: null,
    active: true,
    createdAt: Date.now(),
    lastActivity: Date.now(),
  };

  ambassadorRooms.set(id, room);
  startAmbRound(room);
  console.log(`[amb-rolls] Room ${id} created by ${telegramId} (${type}, max=${maxPlayers}, timer=${timerSec}s)`);
  return { room: formatAmbRoom(room, telegramId) };
}

function startAmbRound(room) {
  if (!room.active) return;
  const roundId = crypto.randomBytes(3).toString('hex');
  room.round = {
    id: roundId,
    players: [],
    pot: room.type === 'ton' ? { tons: 0 } : { gold: 0, food: 0, wood: 0, ore: 0 },
    totalGoldEquiv: 0,
    totalTons: 0,
    status: 'open',
    endsAt: null,
    winner: null,
    prize: null,
    timer: null,
  };
}

export function getAmbassadorRoom(roomId) {
  return ambassadorRooms.get(roomId) || null;
}

export function getAmbRoomState(roomId, telegramId) {
  const room = ambassadorRooms.get(roomId);
  if (!room) return { error: 'Room not found' };
  const player = db.getPlayer(telegramId);
  return { room: formatAmbRoom(room, telegramId), resources: player?.resources, tons: player?.tons };
}

export function getMyAmbRoom(telegramId) {
  const player = db.getPlayer(telegramId);
  for (const [, room] of ambassadorRooms) {
    if (room.ownerId === String(telegramId) && room.active) {
      return { room: formatAmbRoom(room, telegramId), resources: player?.resources, tons: player?.tons };
    }
  }
  return { room: null, resources: player?.resources, tons: player?.tons };
}

export function joinAmbassadorRoom(roomId, telegramId, bet) {
  const room = ambassadorRooms.get(roomId);
  if (!room || !room.active) return { error: 'Room not found or closed' };
  if (!room.round || room.round.status !== 'open') return { error: 'No open round' };
  const existing = room.round.players.find(p => p.id === String(telegramId));
  if (!existing && room.round.players.length >= room.config.maxPlayers) return { error: 'Round full' };

  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'Player not found' };

  const round = room.round;

  if (room.type === 'ton') {
    const tonBet = +(+bet.tons || 0).toFixed(4);
    if (tonBet < AMB_MIN_TON_BET) return { error: `Minimum bet: ${AMB_MIN_TON_BET} GRAM` };
    if (fairSpendableTons(player) < tonBet) return { error: 'Not enough GRAM' };

    db.updatePlayer(telegramId, { tons: +((player.tons || 0) - tonBet).toFixed(4) });
    round.pot.tons = +(round.pot.tons + tonBet).toFixed(4);
    round.totalTons = +(round.totalTons + tonBet).toFixed(4);

    if (existing) {
      existing.contributed.tons = +((existing.contributed.tons || 0) + tonBet).toFixed(4);
      existing.tonAmount = +((existing.tonAmount || 0) + tonBet).toFixed(4);
    } else {
      const pName = player.displayName || player.username || `#${String(telegramId).slice(-4)}`;
      round.players.push({
        id: String(telegramId), name: pName,
        contributed: { tons: tonBet },
        tonAmount: tonBet, joinedAt: Date.now(),
      });
    }

    for (const p of round.players) {
      p.share = round.totalTons > 0 ? +(p.tonAmount / round.totalTons * 100).toFixed(1) : 0;
    }
  } else {
    const gold = Math.max(0, Math.floor(+bet.gold || 0));
    const food = Math.max(0, Math.floor(+bet.food || 0));
    const wood = Math.max(0, Math.floor(+bet.wood || 0));
    const ore = Math.max(0, Math.floor(+bet.ore || 0));
    if (gold + food + wood + ore <= 0) return { error: 'Empty bet' };

    const rates = getMarketGoldRates();
    const contrib = { gold, food, wood, ore };
    const goldEquiv = toGoldEquiv(contrib, rates);
    if (!existing && goldEquiv < AMB_MIN_GOLD_EQUIV) return { error: `Minimum bet: ${AMB_MIN_GOLD_EQUIV} gold equivalent` };

    const pr = player.resources || {};
    if ((pr.gold || 0) < gold) return { error: 'Not enough gold' };
    if ((pr.food || 0) < food) return { error: 'Not enough food' };
    if ((pr.wood || 0) < wood) return { error: 'Not enough wood' };
    if ((pr.ore || 0) < ore) return { error: 'Not enough ore' };

    const res = { ...pr };
    res.gold = +((res.gold || 0) - gold).toFixed(1);
    res.food = +((res.food || 0) - food).toFixed(1);
    res.wood = +((res.wood || 0) - wood).toFixed(1);
    res.ore = +((res.ore || 0) - ore).toFixed(1);
    db.updatePlayer(telegramId, { resources: res });

    round.pot.gold += gold;
    round.pot.food += food;
    round.pot.wood += wood;
    round.pot.ore += ore;
    round.totalGoldEquiv += goldEquiv;

    if (existing) {
      existing.contributed.gold = (existing.contributed.gold || 0) + gold;
      existing.contributed.food = (existing.contributed.food || 0) + food;
      existing.contributed.wood = (existing.contributed.wood || 0) + wood;
      existing.contributed.ore = (existing.contributed.ore || 0) + ore;
      existing.goldEquiv = (existing.goldEquiv || 0) + goldEquiv;
    } else {
      const pName = player.displayName || player.username || `#${String(telegramId).slice(-4)}`;
      round.players.push({
        id: String(telegramId), name: pName,
        contributed: contrib, goldEquiv, joinedAt: Date.now(),
      });
    }

    for (const p of round.players) {
      p.share = round.totalGoldEquiv > 0 ? +(p.goldEquiv / round.totalGoldEquiv * 100).toFixed(1) : 0;
    }
  }

  room.lastActivity = Date.now();

  if (round.players.length >= 2 && !round.endsAt) {
    round.endsAt = Date.now() + room.config.timerSec * 1000;
    round.timer = setTimeout(() => finishAmbRound(room), room.config.timerSec * 1000 + AMB_FINISH_GRACE_MS);
    console.log(`[amb-rolls] Room ${room.id} timer started (${room.config.timerSec}s + ${AMB_FINISH_GRACE_MS}ms grace)`);
  }

  if (!existing && round.players.length >= room.config.maxPlayers) {
    if (round.timer) { clearTimeout(round.timer); round.timer = null; }
    return finishAmbRound(room, telegramId);
  }

  const updated = db.getPlayer(telegramId);
  return {
    joined: true,
    added: !!existing,
    room: formatAmbRoom(room, telegramId),
    resources: updated?.resources,
    tons: updated?.tons,
  };
}

function finishAmbRound(room, viewerId) {
  const round = room.round;
  if (!round || round.status !== 'open') return { room: formatAmbRoom(room, viewerId) };
  if (round.timer) { clearTimeout(round.timer); round.timer = null; }

  if (round.players.length < 2) {
    refundAmbRound(room);
    return { room: formatAmbRoom(room, viewerId), refunded: true };
  }

  round.status = 'finished';
  const ambShare = AMB_FEE / 2;
  const sysShare = AMB_FEE / 2;
  const winnerMult = 1 - AMB_FEE;

  let winner;
  if (room.type === 'ton') {
    let roll = Math.random() * round.totalTons;
    winner = round.players[0];
    for (const p of round.players) {
      roll -= p.tonAmount;
      if (roll <= 0) { winner = p; break; }
    }

    const prize = { tons: +(round.pot.tons * winnerMult).toFixed(4) };
    const ambTons = +(round.pot.tons * ambShare).toFixed(4);
    const sysTons = +(round.pot.tons * sysShare).toFixed(4);

    round.winner = winner;
    round.prize = prize;

    const isAmbWinner = winner.id === room.ownerId;

    if (isAmbWinner) {
      const ambPlayer = db.getPlayer(room.ownerId);
      if (ambPlayer) {
        db.updatePlayer(room.ownerId, { tons: +((ambPlayer.tons || 0) + prize.tons + ambTons).toFixed(4) });
      }
    } else {
      const winnerPlayer = db.getPlayer(winner.id);
      if (winnerPlayer) {
        db.updatePlayer(winner.id, { tons: +((winnerPlayer.tons || 0) + prize.tons).toFixed(4) });
      }
      const ambPlayer = db.getPlayer(room.ownerId);
      if (ambPlayer) {
        db.updatePlayer(room.ownerId, { tons: +((ambPlayer.tons || 0) + ambTons).toFixed(4) });
      }
    }
    creditSystem({ tons: sysTons, source: `amb_rolls_fee_ton room=${room.id}` });

    console.log(`[amb-rolls] TON room ${room.id} finished: winner=${winner.name}, prize=${prize.tons} TON, amb=${ambTons}, sys=${sysTons}`);
  } else {
    let roll = Math.random() * round.totalGoldEquiv;
    winner = round.players[0];
    for (const p of round.players) {
      roll -= p.goldEquiv;
      if (roll <= 0) { winner = p; break; }
    }

    const prize = {
      gold: Math.floor(round.pot.gold * winnerMult),
      food: Math.floor(round.pot.food * winnerMult),
      wood: Math.floor(round.pot.wood * winnerMult),
      ore: Math.floor(round.pot.ore * winnerMult),
    };
    round.winner = winner;
    round.prize = prize;

    const feeGold = round.pot.gold - prize.gold;
    const feeFood = round.pot.food - prize.food;
    const feeWood = round.pot.wood - prize.wood;
    const feeOre = round.pot.ore - prize.ore;

    const ambGold = Math.floor(feeGold / 2);
    const ambFood = Math.floor(feeFood / 2);
    const ambWood = Math.floor(feeWood / 2);
    const ambOre = Math.floor(feeOre / 2);

    const isAmbWinnerRes = winner.id === room.ownerId;

    if (isAmbWinnerRes) {
      const ambPlayer = db.getPlayer(room.ownerId);
      if (ambPlayer) {
        const res = { ...ambPlayer.resources };
        res.gold = +((res.gold || 0) + prize.gold + ambGold).toFixed(1);
        res.food = +((res.food || 0) + prize.food + ambFood).toFixed(1);
        res.wood = +((res.wood || 0) + prize.wood + ambWood).toFixed(1);
        res.ore = +((res.ore || 0) + prize.ore + ambOre).toFixed(1);
        db.updatePlayer(room.ownerId, { resources: res, _noLootSkim: true });
      }
    } else {
      const winnerPlayer = db.getPlayer(winner.id);
      if (winnerPlayer) {
        const res = { ...winnerPlayer.resources };
        res.gold = +((res.gold || 0) + prize.gold).toFixed(1);
        res.food = +((res.food || 0) + prize.food).toFixed(1);
        res.wood = +((res.wood || 0) + prize.wood).toFixed(1);
        res.ore = +((res.ore || 0) + prize.ore).toFixed(1);
        db.updatePlayer(winner.id, { resources: res, _noLootSkim: true });
      }
      const ambPlayer = db.getPlayer(room.ownerId);
      if (ambPlayer) {
        const res = { ...ambPlayer.resources };
        res.gold = +((res.gold || 0) + ambGold).toFixed(1);
        res.food = +((res.food || 0) + ambFood).toFixed(1);
        res.wood = +((res.wood || 0) + ambWood).toFixed(1);
        res.ore = +((res.ore || 0) + ambOre).toFixed(1);
        db.updatePlayer(room.ownerId, { resources: res, _noLootSkim: true });
      }
    }

    creditSystem({
      gold: feeGold - ambGold, food: feeFood - ambFood,
      wood: feeWood - ambWood, ore: feeOre - ambOre,
      source: `amb_rolls_fee room=${room.id}`,
    });

    console.log(`[amb-rolls] Resource room ${room.id} finished: winner=${winner.name}`);
  }

  room.round = { ...round, finishedAt: Date.now() };

  setTimeout(() => {
    if (room.active) {
      startAmbRound(room);
      console.log(`[amb-rolls] Room ${room.id} next round started`);
    }
  }, AMB_COOLDOWN_MS);

  const viewer = viewerId ? db.getPlayer(viewerId) : null;
  return {
    finished: true,
    room: formatAmbRoom(room, viewerId),
    winner: { id: winner.id, name: winner.name, index: round.players.indexOf(winner) },
    prize: round.prize,
    resources: viewer?.resources,
    tons: viewer?.tons,
  };
}

function refundAmbRound(room) {
  const round = room.round;
  if (!round) return;
  for (const p of round.players) {
    const pl = db.getPlayer(p.id);
    if (!pl) continue;
    if (room.type === 'ton') {
      db.updatePlayer(p.id, { tons: +((pl.tons || 0) + (p.contributed?.tons || p.tonAmount || 0)).toFixed(4) });
    } else {
      const res = { ...pl.resources };
      res.gold = +((res.gold || 0) + (p.contributed?.gold || 0)).toFixed(1);
      res.food = +((res.food || 0) + (p.contributed?.food || 0)).toFixed(1);
      res.wood = +((res.wood || 0) + (p.contributed?.wood || 0)).toFixed(1);
      res.ore = +((res.ore || 0) + (p.contributed?.ore || 0)).toFixed(1);
      db.updatePlayer(p.id, { resources: res, _noLootSkim: true }); // возврат ставки посольских роллов
    }
  }
  startAmbRound(room);
}

export function stopAmbassadorRoom(telegramId) {
  for (const [id, room] of ambassadorRooms) {
    if (room.ownerId === String(telegramId) && room.active) {
      room.active = false;
      if (room.round?.timer) { clearTimeout(room.round.timer); room.round.timer = null; }
      if (room.round && room.round.status === 'open' && room.round.players.length > 0) {
        refundAmbRound(room);
      }
      room.round = null;
      console.log(`[amb-rolls] Room ${id} stopped by ${telegramId}`);
      return { success: true, room: formatAmbRoom(room, telegramId) };
    }
  }
  return { error: 'No active room found' };
}

export function updateAmbassadorRoom(telegramId, config) {
  for (const [, room] of ambassadorRooms) {
    if (room.ownerId === String(telegramId) && room.active) {
      if (room.round && room.round.status === 'open' && room.round.players.length > 0) {
        return { error: 'Cannot change settings during active round with players' };
      }
      if (config.maxPlayers != null) room.config.maxPlayers = Math.max(2, Math.min(10, Math.floor(+config.maxPlayers)));
      if (config.timerSec != null) room.config.timerSec = Math.max(30, Math.min(600, Math.floor(+config.timerSec)));
      return { success: true, room: formatAmbRoom(room, telegramId) };
    }
  }
  return { error: 'No active room found' };
}

function formatAmbRoom(room, viewerId) {
  const round = room.round;
  return {
    id: room.id,
    ownerId: room.ownerId,
    ownerName: room.ownerName,
    type: room.type,
    config: room.config,
    active: room.active,
    round: round ? {
      id: round.id,
      status: round.status,
      pot: round.pot,
      totalGoldEquiv: round.totalGoldEquiv,
      totalTons: round.totalTons,
      endsAt: round.endsAt,
      finishedAt: round.finishedAt,
      players: round.players.map(p => {
        const player = db.getPlayer(p.id);
        return {
          id: p.id, name: p.name,
          contributed: p.contributed,
          goldEquiv: p.goldEquiv, tonAmount: p.tonAmount,
          share: p.share,
          isYou: p.id === String(viewerId),
          avatarUrl: player?.avatarUrl || null,
        };
      }),
      winner: round.winner ? {
        id: round.winner.id, name: round.winner.name,
        isYou: round.winner.id === String(viewerId),
        index: round.players.findIndex(p => p.id === round.winner.id),
      } : null,
      prize: round.prize,
    } : null,
  };
}

setInterval(() => tt('ambRoomsExpire', () => {
  const now = Date.now();
  for (const [id, room] of ambassadorRooms) {
    if (room.active && now - room.lastActivity > AMB_ROOM_INACTIVITY_MS) {
      room.active = false;
      if (room.round?.timer) { clearTimeout(room.round.timer); room.round.timer = null; }
      if (room.round && room.round.status === 'open' && room.round.players.length > 0) {
        refundAmbRound(room);
      }
      room.round = null;
      console.log(`[amb-rolls] Room ${id} auto-expired (inactivity)`);
    }
    if (!room.active && now - (room.lastActivity || room.createdAt) > AMB_ROOM_INACTIVITY_MS * 2) {
      ambassadorRooms.delete(id);
    }
  }
}), 60000);

export function refundAllActiveRounds() {
  let refunded = 0;
  if (rollsRound && rollsRound.status === 'open') {
    const humanPlayers = rollsRound.players.filter(p => !p.isBot);
    if (humanPlayers.length > 0) {
      if (rollsTimer) { clearTimeout(rollsTimer); rollsTimer = null; }
      clearRollsBotTimers();
      refundRollsRound();
      refunded += humanPlayers.length;
      console.log(`[shutdown-refund] Refunded ${humanPlayers.length} players in resource Rolls`);
    }
  }
  if (tonRollsRound && tonRollsRound.status === 'open') {
    const humanPlayers = tonRollsRound.players.filter(p => !p.isBot);
    if (humanPlayers.length > 0) {
      if (tonRollsTimer) { clearTimeout(tonRollsTimer); tonRollsTimer = null; }
      clearTonRollsBotTimers();
      refundTonRollsRound();
      refunded += humanPlayers.length;
      console.log(`[shutdown-refund] Refunded ${humanPlayers.length} players in TON Rolls`);
    }
  }
  for (const [id, room] of ambassadorRooms) {
    if (room.active && room.round && room.round.status === 'open' && room.round.players.length > 0) {
      if (room.round.timer) { clearTimeout(room.round.timer); room.round.timer = null; }
      refundAmbRound(room);
      refunded += room.round.players.length;
      console.log(`[shutdown-refund] Refunded ambassador room ${id}`);
    }
  }
  return refunded;
}

// 2026-05-06 v2 reopen: открыто немедленно (2026-05-06 20:00 MSK)
// и работает 4 дня до 2026-05-10 20:00 MSK. Прошлый сезон шёл 27-30
// апреля; v2 включает: уменьшенные шансы TON, артефакты в призах,
// сниженные цены paid-спина (см. RES_SPIN_COSTS / FREE_SECTORS / PAID_SECTORS).
// 2026-05-13: third opening — 3 days. The previous run (2026-05-06 → 05-10)
// uncovered a UI bug in the multi-spin result panel (artifacts of the same
// rarity were grouped under one row, so players believed extra rolls were
// lost). Fixed in client/src/components/FairPanel.jsx#summarizeResults
// before this reopen, and the forge alert was replaced with a dedicated
// modal in HeroArtifacts.jsx so result notifications never get swallowed
// by Telegram WebView.
// 2026-06-15: seventh opening — 5 days. Variant A artifact weights + one
// Telegram Gift grand prize per season (~1/100k spins, FAIR_GIFT_SPIN_ODDS).
// 2026-06-25: eighth opening — 7 days. Adds the casino mini-games launch
// (Crash/Mines/Plinko/Ladder, GAMES_ENABLED on prod) alongside the wheel.
// New season key → the Paladin grand prize becomes available again.
// 2026-07-04: ninth opening — 7 days. Owner: run the fair WITHOUT any grand
// prize this season (no "investment" headline, no Paladin NFT) — just the
// games/wheel/trader/rolls. See FAIR_GRAND_PRIZE_ENABLED below.
// 2026-08-08: reopening — 3 days (owner Oleg). Open immediately, closes
// 2026-08-11 00:00 MSK.
// 2026-08-14: юбилейное открытие «Нам 5 месяцев» (owner Oleg) — ярмарка снова
// открыта БЕСПЛАТНО (без платы яйцами) до конца вс 16.08.2026 23:59 МСК.
export const FAIR_REOPENS_AT = new Date('2026-08-14T00:00:00+03:00').getTime();
// Olegka 2026-09-09: «Включи ярмарку для всех бесплатно и все аттракционы
// бесплатно, до начала зимы». Ярмарка приезжает от игры (бесплатный вход для
// всех, без платы яйцами) и стоит ДО НАЧАЛА ЗИМЫ. Вход и все развлечения
// (Колесо/Игры/Гадалка) и так бесплатны (hasFairEntertainment / клиентский
// isEntUnlocked → true) — оставалось только открыть сезонное окно.
//   • Если следующая зима назначена на будущее (WINTER_STARTS_AT) — ярмарка
//     закрывается ровно с её приходом (клиент покажет обратный отсчёт до зимы).
//   • Пока зима не назначена (её дата в прошлом) — держим ярмарку открытой
//     бессрочно (сентинел), а isFairScheduledOpen() дополнительно гасит её,
//     если зима всё же наступит (страховка на случай открытия зимы без
//     пересборки контейнера).
const FAIR_FREE_OPEN_SENTINEL = new Date('2099-01-01T00:00:00+03:00').getTime();
export const FAIR_ENDS_AT = WINTER_STARTS_AT > Date.now() ? WINTER_STARTS_AT : FAIR_FREE_OPEN_SENTINEL;
const FAIR_OPEN_UNTIL_WINTER_OPEN_ENDED = FAIR_ENDS_AT === FAIR_FREE_OPEN_SENTINEL;

// Master switch for the seasonal grand prize (Paladin / Telegram Gift NFT).
// Flip back to true for a future season to restore it "как всегда".
export const FAIR_GRAND_PRIZE_ENABLED = true;

// ─── Ярмарка снова РАБОТАЕТ, но ТОЛЬКО платная за яйца (Olegka 2026-09-21) ───
// «Ярмарка пусть работает, только платная за яйца.» Ревертнул полный кил-свитч
// (был FAIR_DISABLED=true 2026-09-21). Теперь ярмарка НЕ закрыта совсем — попасть
// можно, но ТОЛЬКО купив суточный пропуск за яйца Василиска (FAIR_PASS_EGG_COST).
export const FAIR_DISABLED = false; // Олег 20.12.2026: новая ярмарка открыта (воскресенье бесплатно + вход за яйца). Было true с 12.12
export function isFairDisabled() { return FAIR_DISABLED; }

// «Только платная за яйца» (Olegka 2026-09-21): ярмарка больше НЕ приезжает
// бесплатно от игры — бесплатное сезонное окно выключено этим флагом. Вход в
// ярмарку — исключительно через платный пропуск buyFairPass (2000 🥚 / 24 ч).
// Хардкод (в образе → клоббер-устойчив к рестартам/пересборке).
// Olegka 2026-10-04: «Открой ярмарку для всех и открывай её на сутки каждое
// воскресенье, плату не бери в яйцах ни за вход ни за аттракционы» — платный
// режим снят, ярмарка приезжает от игры бесплатно по недельному расписанию.
export const FAIR_PAID_ONLY = false;
// Продажа суточного пропуска за яйца выключена (вход только бесплатный, по
// воскресеньям). Уже купленные пропуска доживают свои 24 часа.
// Олег 21.12.2026: «включи ярмарку за оплату 10000 зелёных яиц» — продажа пропуска включена.
export const FAIR_PASS_SALE_ENABLED = true;

// Еженедельное бесплатное окно: каждое воскресенье 00:00–24:00 МСК.
const FAIR_DAY_MS = 24 * 60 * 60 * 1000;
const FAIR_WEEK_MS = 7 * FAIR_DAY_MS;
// Первое воскресенье эпохи (04.01.1970) 00:00 МСК (UTC+3).
const FAIR_SUNDAY_BASE = 3 * FAIR_DAY_MS - 3 * 60 * 60 * 1000;
export function getFairSundayWindow(now = Date.now()) {
  const start = FAIR_SUNDAY_BASE + Math.floor((now - FAIR_SUNDAY_BASE) / FAIR_WEEK_MS) * FAIR_WEEK_MS;
  const end = start + FAIR_DAY_MS;
  return { start, end, open: now < end, nextStart: start + FAIR_WEEK_MS };
}

// «Приезд» ярмарки от игры — бесплатное сезонное окно по расписанию.
export function isFairScheduledOpen() {
  // Ярмарка выключена владельцем — закрыта для всех.
  if (FAIR_DISABLED) return false;
  // «Только платная за яйца» — бесплатное сезонное окно выключено, остаётся
  // лишь платный вход за яйца (isFairOpen через hasFairPass).
  if (FAIR_PAID_ONLY) return false;
  // Stage-only manual override for testing (prod never sets this flag).
  if (process.env.FAIR_FORCE_OPEN === 'true') return true;
  // Каждое воскресенье на сутки (МСК), бесплатно для всех (Olegka 2026-10-04).
  return getFairSundayWindow().open;
}

// Платный вход на ярмарку в любой момент за яйца Василиска (Oleg 2026-08-12):
// доступ на 24 часа за FAIR_PASS_EGG_COST яиц. Olegka 2026-09-21: «подними плату
// за яйца Василиска в 2000 яиц за заход в ярмарку» — 1000 → 2000 🥚.
// Олег 21.12.2026: 2000 → 10000 🥚 за вход на 24 ч.
export const FAIR_PASS_EGG_COST = 10000;
export const FAIR_PASS_DURATION_MS = 24 * 60 * 60 * 1000;

export function hasFairPass(tidOrPlayer) {
  const player = (tidOrPlayer && typeof tidOrPlayer === 'object')
    ? tidOrPlayer : db.getPlayer(tidOrPlayer);
  return !!player && (player.fairPassUntil || 0) > Date.now();
}

// Ярмарка открыта для игрока, если она приехала от игры (сезон) ЛИБО у игрока
// есть активный платный пропуск. Без tid — только сезонное окно (для мест, где
// игрок неизвестен: телеграм-гифт, фоновые проверки).
export function isFairOpen(tid) {
  if (FAIR_DISABLED) return false; // выключена — даже платный пропуск не открывает
  if (isFairScheduledOpen()) return true;
  if (tid != null) return hasFairPass(tid);
  return false;
}

// Покупка суточного пропуска на ярмарку за яйца Василиска. Пока ярмарка
// приехала от игры — покупка не нужна (вход бесплатный), возвращаем ошибку.
export function buyFairPass(telegramId) {
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  if (FAIR_DISABLED) {
    return { error: 'fair_closed', message: 'Ярмарка сейчас закрыта' };
  }
  if (isFairScheduledOpen()) {
    return { error: 'fair_free_open', message: 'Ярмарка сейчас открыта бесплатно — вход не нужен' };
  }
  if (!FAIR_PASS_SALE_ENABLED) {
    return { error: 'fair_closed', message: 'Ярмарка открывается бесплатно каждое воскресенье' };
  }
  const now = Date.now();
  if ((player.fairPassUntil || 0) > now) {
    return { error: 'pass_active', fairPassUntil: player.fairPassUntil, message: 'Пропуск уже активен' };
  }
  const bal = Math.floor(player.basiliskEggs || 0);
  if (bal < FAIR_PASS_EGG_COST) {
    return { error: 'not_enough_eggs', have: bal, need: FAIR_PASS_EGG_COST };
  }
  const newBal = bal - FAIR_PASS_EGG_COST;
  const fairPassUntil = now + FAIR_PASS_DURATION_MS;
  db.updatePlayer(telegramId, { basiliskEggs: newBal, fairPassUntil });
  // Учитываем сожжённые на входе яйца как игровой сток (та же копилка, что и
  // 10%-удержание при отправке в Basilisk) — для аудита эмиссии.
  try {
    const sink = db.getSetting('basiliskEggGameCut') || 0;
    db.setSetting('basiliskEggGameCut', sink + FAIR_PASS_EGG_COST);
  } catch (_) {}
  try { db.burnEggs(FAIR_PASS_EGG_COST, 'fairPass'); } catch (_) {}
  // Счётчик спроса: сколько людей покупает платный вход на ярмарку
  // (settings.fairPassStat, только для владельца).
  bumpDemandStat('fairPassStat', telegramId, FAIR_PASS_EGG_COST, now, 'totalPasses', 'totalEggs');
  return { ok: true, basiliskEggs: newBal, fairPassUntil, cost: FAIR_PASS_EGG_COST };
}

// Stage-only force-open: expose a far-future endsAt so the client's
// `fairExpired` check (Date.now() >= endsAt) stays false. Prod never sets
// the flag, so the real season schedule is returned untouched.
const FAIR_FORCE_OPEN = process.env.FAIR_FORCE_OPEN === 'true';
const FAIR_FORCE_ENDS_AT = new Date('2099-01-01T00:00:00+03:00').getTime();

export const FAIR_CONFIG = {
  freeSectors: FREE_SECTORS,
  paidSectors: PAID_SECTORS,
  // Геттеры: окно недельное, считаем на момент ответа (конец текущего
  // воскресенья / начало следующего).
  get endsAt() { return FAIR_FORCE_OPEN ? FAIR_FORCE_ENDS_AT : getFairSundayWindow().end; },
  get reopensAt() {
    if (FAIR_FORCE_OPEN) return 0;
    const w = getFairSundayWindow();
    return w.open ? w.start : w.nextStart;
  },
  passSaleEnabled: FAIR_PASS_SALE_ENABLED,
  // Платный вход за яйца Василиска (когда ярмарка НЕ приехала от игры).
  passEggCost: FAIR_PASS_EGG_COST,
  passDurationHours: Math.round(FAIR_PASS_DURATION_MS / 3600000),
  // Stage-only flag so the client hides the season countdown (endsAt is a
  // 2099 sentinel under force-open and would otherwise show "26488д left").
  // Также true, когда ярмарка открыта «до зимы» бессрочно (следующая зима не
  // назначена → endsAt = сентинел), чтобы клиент не показывал отсчёт до 2099.
  forceOpen: FAIR_FORCE_OPEN,
};

// ─── Платное открытие развлечений на ярмарке (Oleg 2026-08-12) ───
// Каждое развлечение (Колесо, Игры-казино) нужно ОТКРЫТЬ за 100 яиц Василиска.
// После оплаты развлечение доступно до конца текущей открытой для игрока
// ярмарки (сезонное окно ИЛИ его платный 24-часовой пропуск). Когда ярмарка
// для игрока закрывается — разблокировка сгорает, и в следующую ярмарку её
// нужно купить заново.
export const FAIR_ENTERTAINMENTS = ['roulette', 'casino', 'tarot'];
export const FAIR_ENT_UNLOCK_EGG_COST = 100;
// Персональная цена входа за развлечение (яйца Василиска). По умолчанию 100.
// Гадалка (Таро) — плата за вход 200 яиц (Oleg 2026-08-12).
export const FAIR_ENT_UNLOCK_EGG_COSTS = { tarot: 200 };
export function entUnlockCost(entId) {
  return FAIR_ENT_UNLOCK_EGG_COSTS[entId] || FAIR_ENT_UNLOCK_EGG_COST;
}

function _resolvePlayer(tidOrPlayer) {
  return (tidOrPlayer && typeof tidOrPlayer === 'object')
    ? tidOrPlayer : db.getPlayer(tidOrPlayer);
}

// Момент, когда для игрока закрывается текущая ярмарка:
// max(сезонный конец, конец его платного пропуска).
export function fairSessionEndsAt(tidOrPlayer) {
  const player = _resolvePlayer(tidOrPlayer);
  const now = Date.now();
  let end = 0;
  if (isFairScheduledOpen()) {
    // На стейдже (force-open) сезонного конца нет — держим сутки вперёд.
    end = Math.max(end, FAIR_FORCE_OPEN ? now + FAIR_PASS_DURATION_MS : getFairSundayWindow(now).end);
  }
  const pass = player?.fairPassUntil || 0;
  if (pass > now) end = Math.max(end, pass);
  return end;
}

// Открыто ли развлечение для игрока прямо сейчас (и ярмарка открыта, и
// разблокировка ещё не истекла).
export function hasFairEntertainment(tidOrPlayer, entId) {
  const player = _resolvePlayer(tidOrPlayer);
  if (!player) return false;
  const open = isFairScheduledOpen() || (player.fairPassUntil || 0) > Date.now();
  if (!open) return false;
  // Ярмарка бесплатная: развлечения открыты всем без оплаты яйцами.
  return true;
}

// Карта активных разблокировок развлечений для клиента: entId → timestamp конца
// (0 если не открыто/истекло).
export function getFairEntUnlocks(tidOrPlayer) {
  const player = _resolvePlayer(tidOrPlayer);
  const now = Date.now();
  const unlocks = player?.fairEntUnlocks || {};
  const out = {};
  for (const id of FAIR_ENTERTAINMENTS) {
    out[id] = (unlocks[id] || 0) > now ? unlocks[id] : 0;
  }
  return out;
}

// Счётчики спроса на ярмарке (только для владельца, игрокам не показываются).
// Записывают уникальных игроков, число событий и сожжённые яйца в settings.
function bumpDemandStat(key, telegramId, eggs, now, countField, eggField) {
  try {
    const stat = db.getSetting(key) || {};
    if (!stat.players) stat.players = {};
    const pk = String(telegramId);
    const wasNew = !stat.players[pk];
    stat.players[pk] = (stat.players[pk] || 0) + 1;
    if (wasNew) stat.uniquePlayers = (stat.uniquePlayers || 0) + 1;
    stat[countField] = (stat[countField] || 0) + 1;
    stat[eggField] = (stat[eggField] || 0) + (eggs || 0);
    stat.lastAt = now;
    db.setSetting(key, stat);
  } catch (_) {}
}

// Спрос на конкретное развлечение (roulette/casino/tarot) → settings.fairEntStats.
function bumpFairEntStat(entId, telegramId, eggs, now) {
  try {
    const all = db.getSetting('fairEntStats') || {};
    const stat = all[entId] || {};
    if (!stat.players) stat.players = {};
    const pk = String(telegramId);
    const wasNew = !stat.players[pk];
    stat.players[pk] = (stat.players[pk] || 0) + 1;
    if (wasNew) stat.uniquePlayers = (stat.uniquePlayers || 0) + 1;
    stat.totalUnlocks = (stat.totalUnlocks || 0) + 1;
    stat.totalEggs = (stat.totalEggs || 0) + (eggs || 0);
    stat.lastAt = now;
    all[entId] = stat;
    db.setSetting('fairEntStats', all);
  } catch (_) {}
}

// Свёртка счётчиков развлечений + входа для админ-дэшборда (спрос на ярмарке).
export function getFairDemandStats() {
  const ent = db.getSetting('fairEntStats') || {};
  const pass = db.getSetting('fairPassStat') || {};
  const pick = (s = {}) => ({
    uniquePlayers: s.uniquePlayers || 0,
    totalUnlocks: s.totalUnlocks || 0,
    totalPasses: s.totalPasses || 0,
    totalEggs: s.totalEggs || 0,
    lastAt: s.lastAt || 0,
  });
  const entertainments = {};
  for (const id of FAIR_ENTERTAINMENTS) entertainments[id] = pick(ent[id]);
  return { entertainments, pass: pick(pass) };
}

// Купить открытие развлечения за 100 яиц Василиска.
export function buyFairEntertainment(telegramId, entId) {
  if (!FAIR_ENTERTAINMENTS.includes(entId)) return { error: 'bad_entertainment' };
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  if (!isFairOpen(telegramId)) return { error: 'fair_closed' };
  const now = Date.now();
  const unlocks = { ...(player.fairEntUnlocks || {}) };
  if ((unlocks[entId] || 0) > now) {
    return {
      ok: true, already: true, entId,
      fairEntUnlocks: getFairEntUnlocks(player),
      basiliskEggs: Math.floor(player.basiliskEggs || 0),
    };
  }
  const cost = entUnlockCost(entId);
  const bal = Math.floor(player.basiliskEggs || 0);
  if (bal < cost) {
    return { error: 'not_enough_eggs', have: bal, need: cost };
  }
  const newBal = bal - cost;
  unlocks[entId] = fairSessionEndsAt(player);
  db.updatePlayer(telegramId, { basiliskEggs: newBal, fairEntUnlocks: unlocks });
  // Сожжённые на открытии яйца — в тот же игровой сток, что и вход/10%-удержание.
  try {
    const sink = db.getSetting('basiliskEggGameCut') || 0;
    db.setSetting('basiliskEggGameCut', sink + cost);
  } catch (_) {}
  try { db.burnEggs(cost, 'fairUnlock'); } catch (_) {}
  // Счётчик спроса на развлечения (для владельца, игрокам не виден): сколько
  // человек открывало каждое развлечение (Колесо/Игры/Гадалка), сколько всего
  // открытий и сожжённых яиц. Хранится в settings.fairEntStats.
  bumpFairEntStat(entId, telegramId, cost, now);
  return {
    ok: true, entId, cost,
    basiliskEggs: newBal, until: unlocks[entId],
    fairEntUnlocks: getFairEntUnlocks({ ...player, fairEntUnlocks: unlocks }),
  };
}


// ═══════════════════════════════════════
//  ГАДАЛКА НА ЯРМАРКЕ — малый (3 карты) и большой (10 карт) расклады Таро
//  Цены в GRAM, голдой по курсу; толкование всего расклада — composeTarotReading.
// ═══════════════════════════════════════

export const TAROT_SPREAD_COST = 10000; // старая цена (до 20.12), больше не используется
// Олег 20.12: три расклада. «На удачу» (3 карты) — первый за день, бесплатно: повезёт ли сегодня на ярмарке.
// Малый («на день», 3 карты) — 0,1 GRAM, большой (Кельтский крест, 10 карт) — 10 GRAM. Голдой — по курсу GRAM.
// Гадалка проговаривает всё толкование голосом (кусочки — server/tarot-voice.js, записи — /assets/fair/voice/t/).
export const TAROT_FREE_DAILY = true;
export const TAROT_FATE_GRAM = 0.1; // совместимость: цена малого расклада
export function tarotGoldCost(gram = TAROT_FATE_GRAM) { return goldCostForTon(gram); }

// Позиции: cat — какое толкование карты брать (daily / love / wealth / happiness); v — кусочек голоса.
export const TAROT_SPREADS = {
  luck: {
    id: 'luck', title: 'Расклад на удачу', sub: 'повезёт ли сегодня', emoji: '🍀', gram: 0, freeDaily: true, freeOnly: true,
    positions: [
      { key: 'luck', name: 'Удача сегодня', cat: 'daily', v: 'p-luck' },
      { key: 'help', name: 'Что поможет', cat: 'happiness', v: 'p-help' },
      { key: 'mind', name: 'На что обратить внимание', cat: 'daily', v: 'p-mind' },
    ],
  },
  small: {
    id: 'small', title: 'Малый расклад', sub: 'на день', emoji: '🌙', gram: 0.1,
    positions: [
      { key: 'past', name: 'Что было', cat: 'daily', v: 'p-past' },
      { key: 'now', name: 'Что есть', cat: 'daily', v: 'p-now' },
      { key: 'next', name: 'Что будет', cat: 'daily', v: 'p-next' },
    ],
  },
  big: {
    id: 'big', title: 'Большой расклад', sub: 'Кельтский крест', emoji: '🔮', gram: 10,
    positions: [
      { key: 'core', name: 'Суть дела', cat: 'daily', v: 'p-core' },
      { key: 'cross', name: 'Испытание', cat: 'daily', v: 'p-cross' },
      { key: 'root', name: 'Корни', cat: 'happiness', v: 'p-root' },
      { key: 'past', name: 'Уходящее', cat: 'daily', v: 'p-gone' },
      { key: 'crown', name: 'Цель', cat: 'wealth', v: 'p-crown' },
      { key: 'future', name: 'Ближайшее будущее', cat: 'daily', v: 'p-future' },
      { key: 'self', name: 'Ты сам', cat: 'happiness', v: 'p-self' },
      { key: 'env', name: 'Люди вокруг', cat: 'love', v: 'p-env' },
      { key: 'hopes', name: 'Надежды и страхи', cat: 'happiness', v: 'p-hopes' },
      { key: 'outcome', name: 'Итог', cat: 'daily', v: 'p-outcome' },
    ],
  },
};
export const TAROT_SPREAD_ALIAS = { daily: 'luck', fate: 'small', love: 'small', wealth: 'small', happiness: 'small' };

// Полная колода Таро (78 карт). Каждая карта даёт своё предсказание для каждого расклада.
export const TAROT_DECK = [
  { id: 'fool', name: 'Шут', emoji: '🃏',
    daily: 'Сегодня день новых начинаний — доверься первому порыву, и удача пойдёт следом.',
    love: 'Впереди лёгкое и искреннее чувство — не бойся сделать первый шаг.',
    wealth: 'Смелая идея принесёт неожиданный доход. Рискни немного — окупится.',
    happiness: 'Радость придёт из простого и неожиданного. Отпусти тревоги.' },
  { id: 'magician', name: 'Маг', emoji: '🎩',
    daily: 'Всё в твоих руках — задуманное сегодня удастся исполнить.',
    love: 'Ты притягиваешь внимание. Твоё обаяние творит чудеса.',
    wealth: 'Умение и воля обратят замысел в прибыль — действуй уверенно.',
    happiness: 'Ты сам творец своего счастья сегодня. Сила внутри тебя.' },
  { id: 'priestess', name: 'Жрица', emoji: '🌙',
    daily: 'Прислушайся к интуиции — она подскажет верный путь.',
    love: 'Тайное чувство скоро откроется. Загляни в своё сердце.',
    wealth: 'Скрытая возможность рядом. Наблюдай — и заметишь её.',
    happiness: 'Покой души важнее суеты. Тишина принесёт ясность.' },
  { id: 'empress', name: 'Императрица', emoji: '👑',
    daily: 'День изобилия и заботы — тебя ждёт тёплая встреча.',
    love: 'Отношения расцветают. Нежность вернётся сторицей.',
    wealth: 'Дела идут в рост, ресурсы множатся. Плодородное время.',
    happiness: 'Уют и достаток наполнят день радостью.' },
  { id: 'emperor', name: 'Император', emoji: '🏛️',
    daily: 'Твёрдость и порядок принесут успех. Держи слово.',
    love: 'Надёжность и опора — основа крепкого союза.',
    wealth: 'Разумное управление приумножит богатство. Планируй.',
    happiness: 'Уверенность в завтрашнем дне подарит спокойствие.' },
  { id: 'lovers', name: 'Влюблённые', emoji: '💞',
    daily: 'Важный выбор сделает день судьбоносным — слушай сердце.',
    love: 'Настоящая любовь стучится в дверь. Скажи «да».',
    wealth: 'Выгодный союз или партнёрство принесёт прибыль.',
    happiness: 'Гармония с близкими наполнит сердце теплом.' },
  { id: 'chariot', name: 'Колесница', emoji: '🐎',
    daily: 'Вперёд к цели — сегодня ничто тебя не остановит.',
    love: 'Решительность приведёт к желанному сближению.',
    wealth: 'Напор и целеустремлённость откроют новый источник дохода.',
    happiness: 'Победа над сомнениями подарит гордость и радость.' },
  { id: 'strength', name: 'Сила', emoji: '🦁',
    daily: 'Мягкая сила и терпение решат любую задачу.',
    love: 'Нежность укротит любое сердце. Будь собой.',
    wealth: 'Стойкость поможет удержать и приумножить нажитое.',
    happiness: 'Внутренняя сила — источник спокойного счастья.' },
  { id: 'hermit', name: 'Отшельник', emoji: '🏮',
    daily: 'День размышлений подарит важное озарение.',
    love: 'Дай чувству время. Ясность придёт в тишине.',
    wealth: 'Мудрый совет наставника укажет верное вложение.',
    happiness: 'Уединение восстановит силы и покой.' },
  { id: 'wheel', name: 'Колесо Фортуны', emoji: '🎡',
    daily: 'Колесо судьбы поворачивается в твою пользу!',
    love: 'Счастливая случайность изменит сердечные дела к лучшему.',
    wealth: 'Удача улыбнётся — возможен внезапный прибыток.',
    happiness: 'Перемены принесут радость. Всё складывается удачно.' },
  { id: 'justice', name: 'Справедливость', emoji: '⚖️',
    daily: 'Честность будет вознаграждена. Всё встанет на места.',
    love: 'Отношения обретут баланс и взаимность.',
    wealth: 'Справедливая сделка принесёт заслуженную выгоду.',
    happiness: 'Совесть чиста — и на душе легко.' },
  { id: 'star', name: 'Звезда', emoji: '⭐',
    daily: 'Надежда и вдохновение освещают путь. Верь в лучшее.',
    love: 'Светлое чувство впереди — мечты сбываются.',
    wealth: 'Благоприятные перспективы. Загаданное исполнится.',
    happiness: 'Душа наполняется светом и надеждой.' },
  { id: 'sun', name: 'Солнце', emoji: '☀️',
    daily: 'Яркий, счастливый день! Успех во всём.',
    love: 'Любовь сияет — тебя ждут радостные встречи.',
    wealth: 'Золотая полоса удачи в делах и деньгах.',
    happiness: 'Чистая радость и тепло озарят этот день.' },
  { id: 'moon', name: 'Луна', emoji: '🌕',
    daily: 'Доверься чутью — не всё видно, но путь верен.',
    love: 'Загадка притягивает. Тайные чувства оживают.',
    wealth: 'Будь внимателен к деталям — интуиция убережёт от ошибки.',
    happiness: 'Мечты и фантазии подарят вдохновение.' },
  { id: 'world', name: 'Мир', emoji: '🌍',
    daily: 'Завершение и триумф — дело увенчается успехом.',
    love: 'Союз обретает полноту и гармонию.',
    wealth: 'Долгожданная награда за труды уже близко.',
    happiness: 'Целостность и удовлетворение — ты на своём месте.' },
  { id: 'temperance', name: 'Умеренность', emoji: '🕊️',
    daily: 'Равновесие принесёт спокойный и плодотворный день.',
    love: 'Терпение и мера укрепят отношения.',
    wealth: 'Взвешенный подход сбережёт и приумножит средства.',
    happiness: 'Внутренний баланс подарит умиротворение.' },
  // ── Полная колода (Олег 20.12): ещё 6 старших + 56 младших арканов ──
  { id: "hierophant", name: "Иерофант", emoji: "⛪",
    daily: "Мудрый совет придёт вовремя — прислушайся к тому, кто опытнее.",
    love: "Чувства крепнут, когда в них есть верность и общие правила.",
    wealth: "Проверенный путь надёжнее риска — держись старых добрых способов.",
    happiness: "Покой найдёшь в традициях и тёплом кругу близких." },
  { id: "hanged", name: "Повешенный", emoji: "🙃",
    daily: "Посмотри на дело с другой стороны — и ответ найдётся сам.",
    love: "Пауза в отношениях пойдёт на пользу: не торопи события.",
    wealth: "Немного подожди с вложениями — время работает на тебя.",
    happiness: "Отпусти лишнее, и на душе станет светло." },
  { id: "death", name: "Смерть", emoji: "🌅",
    daily: "Одно дело закончится — и откроется дверь для нового.",
    love: "Старое уходит, чтобы освободить место настоящему чувству.",
    wealth: "Пора отпустить то, что не приносит дохода, и начать заново.",
    happiness: "Перемены к лучшему — поверь в новый рассвет." },
  { id: "devil", name: "Дьявол", emoji: "⛓️",
    daily: "Не поддавайся соблазну лёгких путей — и день пройдёт удачно.",
    love: "Сильная страсть рядом, но помни о свободе друг друга.",
    wealth: "Осторожно с азартом и лишними тратами — держи кошелёк крепче.",
    happiness: "Освободись от того, что тебя держит, — станет легче." },
  { id: "tower", name: "Башня", emoji: "⚡",
    daily: "Неожиданная встряска окажется к лучшему.",
    love: "Правда выйдет наружу — и отношения станут честнее.",
    wealth: "Пересмотри планы: неожиданный поворот откроет новый путь.",
    happiness: "После грозы воздух чище — готовься к обновлению." },
  { id: "judgement", name: "Суд", emoji: "📯",
    daily: "Время подводить итоги — тебя ждёт заслуженная награда.",
    love: "Прошлое прощено, впереди новая глава.",
    wealth: "Твои усилия будут оценены по достоинству.",
    happiness: "Ты услышишь свой зов — и поймёшь, куда идти." },
  { id: "wands-01", name: "Туз Жезлов", emoji: "🔥",
    daily: "Новая искра — начни то, что давно задумал.",
    love: "Вспыхнет симпатия, смелее делай шаг.",
    wealth: "Свежая идея принесёт доход — действуй.",
    happiness: "Внутри загорается огонь вдохновения." },
  { id: "wands-02", name: "Двойка Жезлов", emoji: "🌍",
    daily: "Строй планы — мир открыт перед тобой.",
    love: "Подумай, куда ведут ваши общие мечты.",
    wealth: "Пора выбирать направление для роста.",
    happiness: "Радость — в смелых планах на будущее." },
  { id: "wands-03", name: "Тройка Жезлов", emoji: "⛵",
    daily: "Твои старания скоро вернутся с прибылью.",
    love: "Отношения выходят на новый простор.",
    wealth: "Корабли с добычей уже на горизонте.",
    happiness: "Хорошо смотреть вдаль и ждать добрых вестей." },
  { id: "wands-04", name: "Четвёрка Жезлов", emoji: "🎉",
    daily: "Праздник и добрая встреча ждут тебя.",
    love: "Время радоваться вместе — может, и до свадьбы недалеко.",
    wealth: "Первый успех стоит отметить.",
    happiness: "Дом полон смеха и тепла." },
  { id: "wands-05", name: "Пятёрка Жезлов", emoji: "🤺",
    daily: "Немного соперничества только раззадорит — играй честно.",
    love: "Мелкие споры не страшны, если держать улыбку.",
    wealth: "Конкуренция сделает тебя сильнее.",
    happiness: "Азарт борьбы приносит радость." },
  { id: "wands-06", name: "Шестёрка Жезлов", emoji: "🏆",
    daily: "Победа и признание — твой день.",
    love: "Тобой восхищаются — принимай внимание.",
    wealth: "Успех заметят и вознаградят.",
    happiness: "Гордость за себя — заслуженная." },
  { id: "wands-07", name: "Семёрка Жезлов", emoji: "🛡️",
    daily: "Стой на своём — ты прав.",
    love: "Защити то, что тебе дорого.",
    wealth: "Отстаивай свою цену — уступать не нужно.",
    happiness: "Уверенность в себе даёт силы." },
  { id: "wands-08", name: "Восьмёрка Жезлов", emoji: "💨",
    daily: "Всё случится быстро — будь наготове.",
    love: "Весточка от симпатии уже летит к тебе.",
    wealth: "Дела ускоряются, деньги придут скоро.",
    happiness: "Лёгкость и движение вперёд." },
  { id: "wands-09", name: "Девятка Жезлов", emoji: "💪",
    daily: "Ещё немного усилий — и цель твоя.",
    love: "Терпение сохранит отношения.",
    wealth: "Не сдавайся на финишной прямой.",
    happiness: "Стойкость принесёт заслуженный покой." },
  { id: "wands-10", name: "Десятка Жезлов", emoji: "🪵",
    daily: "Раздели ношу — не тащи всё один.",
    love: "Попроси о помощи, и вам станет легче.",
    wealth: "Отдай часть дел другим — прибыли станет больше.",
    happiness: "Сними лишний груз — и вздохнёшь свободно." },
  { id: "wands-page", name: "Паж Жезлов", emoji: "📜",
    daily: "Добрые новости и новые идеи на пороге.",
    love: "Лёгкий флирт и интерес — наслаждайся.",
    wealth: "Учись новому — это окупится.",
    happiness: "Любопытство приведёт к радости." },
  { id: "wands-knight", name: "Рыцарь Жезлов", emoji: "🐎",
    daily: "Действуй смело и с огоньком.",
    love: "Страсть и приключения — не сиди на месте.",
    wealth: "Быстрое решение принесёт выгоду.",
    happiness: "Путешествие поднимет настроение." },
  { id: "wands-queen", name: "Королева Жезлов", emoji: "🌻",
    daily: "Твоё обаяние открывает любые двери.",
    love: "Ты притягиваешь — будь собой.",
    wealth: "Уверенность поможет в делах.",
    happiness: "Солнечное настроение заразительно." },
  { id: "wands-king", name: "Король Жезлов", emoji: "👑",
    daily: "Бери инициативу — за тобой пойдут.",
    love: "Будь щедрым и смелым в чувствах.",
    wealth: "Крупный замысел — по силам тебе.",
    happiness: "Вдохновляй других, и радость вернётся." },
  { id: "cups-01", name: "Туз Кубков", emoji: "🏆",
    daily: "Сердце откроется для доброго.",
    love: "Начинается новое глубокое чувство.",
    wealth: "Удача придёт через доброе дело.",
    happiness: "Переполняет радость и нежность." },
  { id: "cups-02", name: "Двойка Кубков", emoji: "💞",
    daily: "Встреча с близким по духу человеком.",
    love: "Взаимность и союз двух сердец.",
    wealth: "Удачное партнёрство принесёт пользу.",
    happiness: "Счастье — в понимании друг друга." },
  { id: "cups-03", name: "Тройка Кубков", emoji: "🥂",
    daily: "Весёлая компания и дружба.",
    love: "Друзья помогут в делах сердечных.",
    wealth: "Общий успех стоит отпраздновать.",
    happiness: "Радость удваивается, когда ею делишься." },
  { id: "cups-04", name: "Четвёрка Кубков", emoji: "🤔",
    daily: "Оглянись — новая возможность рядом.",
    love: "Не пропусти внимание того, кто рядом.",
    wealth: "Подарок судьбы ближе, чем кажется.",
    happiness: "Заметь хорошее — его много." },
  { id: "cups-05", name: "Пятёрка Кубков", emoji: "🌉",
    daily: "Не горюй о прошлом — главное ещё впереди.",
    love: "Повернись к тем, кто остался рядом.",
    wealth: "Потери малы, а сохранённое важнее.",
    happiness: "За поворотом — светлый мост." },
  { id: "cups-06", name: "Шестёрка Кубков", emoji: "🌼",
    daily: "Приятные воспоминания и тёплая встреча.",
    love: "Нежность, как в первый раз.",
    wealth: "Старое знакомство принесёт выгоду.",
    happiness: "Детская радость вернётся." },
  { id: "cups-07", name: "Семёрка Кубков", emoji: "☁️",
    daily: "Выбирай мечту с умом — не все миражи реальны.",
    love: "Смотри на человека, а не на образ.",
    wealth: "Отличи настоящую выгоду от пустых обещаний.",
    happiness: "Мечтай, но выбирай главное." },
  { id: "cups-08", name: "Восьмёрка Кубков", emoji: "🌙",
    daily: "Смело уходи от того, что не радует.",
    love: "Ищи то, что действительно греет душу.",
    wealth: "Пора искать лучшее место.",
    happiness: "Новый путь подарит смысл." },
  { id: "cups-09", name: "Девятка Кубков", emoji: "😊",
    daily: "Желание исполнится — загадывай!",
    love: "Сбудется то, о чём мечтаешь.",
    wealth: "Довольство и достаток.",
    happiness: "Ты на своём месте — и это прекрасно." },
  { id: "cups-10", name: "Десятка Кубков", emoji: "🌈",
    daily: "Мир и лад в доме.",
    love: "Счастливая семья и крепкий союз.",
    wealth: "Благополучие для всех близких.",
    happiness: "Полное счастье под радугой." },
  { id: "cups-page", name: "Паж Кубков", emoji: "🐟",
    daily: "Приятный сюрприз и добрая весть.",
    love: "Робкое признание или нежное письмо.",
    wealth: "Интуиция подскажет неожиданный доход.",
    happiness: "Чудо в мелочах." },
  { id: "cups-knight", name: "Рыцарь Кубков", emoji: "🦄",
    daily: "Приглашение или красивое предложение.",
    love: "Романтика и ухаживания.",
    wealth: "Выгодное предложение придёт само.",
    happiness: "Следуй за сердцем." },
  { id: "cups-queen", name: "Королева Кубков", emoji: "🧜",
    daily: "Доверься чутью — оно не подведёт.",
    love: "Забота и понимание без слов.",
    wealth: "Мягкость поможет договориться.",
    happiness: "Внутренний покой и доброта." },
  { id: "cups-king", name: "Король Кубков", emoji: "🌊",
    daily: "Спокойствие поможет в любой буре.",
    love: "Мудрость и зрелое чувство.",
    wealth: "Хладнокровие сбережёт средства.",
    happiness: "Гармония чувств и разума." },
  { id: "swords-01", name: "Туз Мечей", emoji: "🗡️",
    daily: "Ясность мысли — решение найдено.",
    love: "Честный разговор всё прояснит.",
    wealth: "Точный расчёт приведёт к успеху.",
    happiness: "Правда освобождает." },
  { id: "swords-02", name: "Двойка Мечей", emoji: "⚖️",
    daily: "Сделай выбор — промедление утомляет.",
    love: "Открой глаза и сердце.",
    wealth: "Взвесь всё и реши.",
    happiness: "Равновесие найдётся." },
  { id: "swords-03", name: "Тройка Мечей", emoji: "🌧️",
    daily: "Грусть пройдёт, как дождь, — после него солнце.",
    love: "Отпусти обиду — станет легче.",
    wealth: "Небольшая потеря научит важному.",
    happiness: "Слёзы очищают, за ними — радость." },
  { id: "swords-04", name: "Четвёрка Мечей", emoji: "🛌",
    daily: "Отдохни — силы вернутся.",
    love: "Пауза пойдёт на пользу обоим.",
    wealth: "Не торопись, восстанови силы.",
    happiness: "Покой и тишина лечат." },
  { id: "swords-05", name: "Пятёрка Мечей", emoji: "🏳️",
    daily: "Не каждая победа того стоит — выбирай битвы.",
    love: "Мир дороже правоты.",
    wealth: "Честная игра выгоднее хитрости.",
    happiness: "Уступи — и выиграешь больше." },
  { id: "swords-06", name: "Шестёрка Мечей", emoji: "🚣",
    daily: "Переход к спокойным временам.",
    love: "Вместе вы уплывёте от бурь.",
    wealth: "Дела выправляются.",
    happiness: "Впереди тихая гавань." },
  { id: "swords-07", name: "Семёрка Мечей", emoji: "🦊",
    daily: "Будь хитрее — и обойдёшь препятствие.",
    love: "Не всё сказано вслух — присмотрись.",
    wealth: "Береги своё, проверяй договоры.",
    happiness: "Смекалка выручит." },
  { id: "swords-08", name: "Восьмёрка Мечей", emoji: "🎗️",
    daily: "Ты свободнее, чем думаешь, — сделай шаг.",
    love: "Сними повязку сомнений.",
    wealth: "Выход есть, просто посмотри иначе.",
    happiness: "Сбрось путы — и почувствуешь лёгкость." },
  { id: "swords-09", name: "Девятка Мечей", emoji: "🌃",
    daily: "Тревоги ночи растают утром.",
    love: "Поговори — страхи окажутся пустыми.",
    wealth: "Беспокойство напрасно, всё под контролем.",
    happiness: "Рассвет всегда приходит." },
  { id: "swords-10", name: "Десятка Мечей", emoji: "🌄",
    daily: "Худшее позади — начинается новый день.",
    love: "Тяжёлая глава закрыта.",
    wealth: "Дно пройдено, теперь только вверх.",
    happiness: "После темноты — яркое утро." },
  { id: "swords-page", name: "Паж Мечей", emoji: "🌬️",
    daily: "Будь внимателен — заметишь важное.",
    love: "Любопытство и живой разговор.",
    wealth: "Новости помогут принять решение.",
    happiness: "Свежий ветер перемен." },
  { id: "swords-knight", name: "Рыцарь Мечей", emoji: "⚔️",
    daily: "Действуй решительно и быстро.",
    love: "Прямота — твоё оружие.",
    wealth: "Стремительный рывок принесёт выгоду.",
    happiness: "Смелость окрыляет." },
  { id: "swords-queen", name: "Королева Мечей", emoji: "🦋",
    daily: "Честность и ясный ум ведут к цели.",
    love: "Говори прямо — тебя поймут.",
    wealth: "Трезвый расчёт сбережёт средства.",
    happiness: "Свобода в правде." },
  { id: "swords-king", name: "Король Мечей", emoji: "🦅",
    daily: "Решай головой — и не ошибёшься.",
    love: "Справедливость и уважение.",
    wealth: "Мудрое решение умножит доход.",
    happiness: "Порядок в мыслях — покой в душе." },
  { id: "pentacles-01", name: "Туз Пентаклей", emoji: "🪙",
    daily: "Новая возможность для достатка.",
    love: "Надёжное начало отношений.",
    wealth: "Пришла удача в деньгах.",
    happiness: "Земное счастье в руках." },
  { id: "pentacles-02", name: "Двойка Пентаклей", emoji: "🤹",
    daily: "Ловко справишься со всеми делами.",
    love: "Найдите баланс между делами и чувствами.",
    wealth: "Гибкость поможет в финансах.",
    happiness: "Лёгкость и игривость." },
  { id: "pentacles-03", name: "Тройка Пентаклей", emoji: "🏛️",
    daily: "Командная работа принесёт успех.",
    love: "Стройте будущее вместе.",
    wealth: "Мастерство оценят по заслугам.",
    happiness: "Радость от хорошо сделанного дела." },
  { id: "pentacles-04", name: "Четвёрка Пентаклей", emoji: "🔒",
    daily: "Сбереги силы и средства.",
    love: "Не держи чувства взаперти.",
    wealth: "Копи — пригодится.",
    happiness: "Надёжность даёт спокойствие." },
  { id: "pentacles-05", name: "Пятёрка Пентаклей", emoji: "⛪",
    daily: "Помощь ближе, чем кажется, — попроси.",
    love: "Поддержите друг друга в трудный час.",
    wealth: "Временные трудности пройдут.",
    happiness: "Тёплый свет ждёт за дверью." },
  { id: "pentacles-06", name: "Шестёрка Пентаклей", emoji: "🤲",
    daily: "Доброе дело вернётся сторицей.",
    love: "Отдавай и принимай заботу.",
    wealth: "Щедрость привлечёт достаток.",
    happiness: "Радость — в том, чтобы делиться." },
  { id: "pentacles-07", name: "Семёрка Пентаклей", emoji: "🌱",
    daily: "Терпение — урожай уже зреет.",
    love: "Отношения растут, дай им время.",
    wealth: "Вложения скоро принесут плоды.",
    happiness: "Приятно видеть плоды своего труда." },
  { id: "pentacles-08", name: "Восьмёрка Пентаклей", emoji: "🔨",
    daily: "Трудись с душой — мастерство растёт.",
    love: "Вкладывай силы в отношения.",
    wealth: "Усердие принесёт стабильный доход.",
    happiness: "Радость любимого дела." },
  { id: "pentacles-09", name: "Девятка Пентаклей", emoji: "🦜",
    daily: "Ты заслужил отдых и удовольствие.",
    love: "Самодостаточность притягивает.",
    wealth: "Достаток и независимость.",
    happiness: "Наслаждайся плодами успеха." },
  { id: "pentacles-10", name: "Десятка Пентаклей", emoji: "🏰",
    daily: "Семья и дом — твоя опора.",
    love: "Надёжный союз на годы.",
    wealth: "Богатство, которое останется надолго.",
    happiness: "Счастье рода и дома." },
  { id: "pentacles-page", name: "Паж Пентаклей", emoji: "📚",
    daily: "Учись — знание принесёт пользу.",
    love: "Серьёзные намерения.",
    wealth: "Новое дело с хорошим будущим.",
    happiness: "Радость открытий." },
  { id: "pentacles-knight", name: "Рыцарь Пентаклей", emoji: "🐂",
    daily: "Шаг за шагом — и цель достигнута.",
    love: "Верность и надёжность.",
    wealth: "Упорство даст прибыль.",
    happiness: "Спокойная уверенность." },
  { id: "pentacles-queen", name: "Королева Пентаклей", emoji: "🌸",
    daily: "Забота о доме принесёт уют.",
    love: "Тепло и забота согреют.",
    wealth: "Хозяйственность приумножит доход.",
    happiness: "Уют и изобилие." },
  { id: "pentacles-king", name: "Король Пентаклей", emoji: "🍇",
    daily: "Успех в делах и уверенность.",
    love: "Надёжный и щедрый партнёр.",
    wealth: "Большой достаток.",
    happiness: "Изобилие во всём." },
];

function pickTarotCards(n = 3) {
  const pool = [...TAROT_DECK];
  const chosen = [];
  for (let i = 0; i < n && pool.length; i++) {
    const idx = Math.floor(Math.random() * pool.length);
    chosen.push(pool.splice(idx, 1)[0]);
  }
  return chosen;
}

function tarotCardOut(card, cfg, i = 0) {
  const pos = cfg.positions[i] || { key: 'extra', name: '', cat: 'daily' };
  return { id: card.id, name: card.name, emoji: card.emoji, pos: pos.key, posName: pos.name, cat: pos.cat, meaning: card[pos.cat] || card.daily };
}

// ─── «Мини-программка» гадалки (Олег 20.12): толкование всего расклада целиком + голос ───
// Каждый кусочек текста = своя запись голоса (TAROT_PHRASES из tarot-voice.js; n-<id>/m-<id>-<cat> — карты).
// Читает карты вместе: старшие арканы, ведущая стихия, тузы/придворные/повторы чисел, связь «сути» и «итога».
function tarotCardInfo(card) {
  const m = /^(wands|cups|swords|pentacles)-(.+)$/.exec(card.id);
  if (!m) return { major: true, suit: null, rank: null, court: false };
  const r = m[2];
  const court = ['page', 'knight', 'queen', 'king'].includes(r);
  return { major: false, suit: m[1], rank: court ? r : Number(r), court };
}

export function composeTarotReading(cfg, cards) {
  const n = cards.length;
  const info = cards.map(tarotCardInfo);
  const paragraphs = [];
  const voice = [];
  // абзац = набор кусочков; ph(key) — готовая фраза, card(i) — «позиция — «Карта»: толкование»
  let cur = [];
  const ph = (k) => { cur.push(TAROT_PHRASES[k]); voice.push(k); };
  const card = (i) => {
    const pos = cfg.positions[i]; const c = cards[i]; if (!pos || !c) return;
    const cat = c[pos.cat] ? pos.cat : 'daily';
    const t = String(c[cat] || '').trim();
    cur.push(`${TAROT_PHRASES[pos.v] || pos.name + ' —'} «${c.name}»: ${t.charAt(0).toLowerCase()}${t.slice(1)}`);
    if (pos.v) voice.push(pos.v);
    voice.push(`n-${c.id}`, `m-${c.id}-${cat}`);
  };
  const flush = () => { if (cur.length) paragraphs.push(cur.join(' ')); cur = []; };

  ph(`intro-${cfg.id}`); flush();

  if (cfg.id === 'luck') {
    for (let i = 0; i < n; i++) { card(i); flush(); }
    const score = cards.reduce((s, c) => s + tarotCardLuck(c.id), 0);
    ph(score >= 3 ? 'luck-yes' : score >= 0 ? 'luck-mid' : 'luck-no'); flush();
    return { paragraphs, voice, luck: score >= 3 ? 'yes' : score >= 0 ? 'mid' : 'no' };
  }

  const majors = info.filter(x => x.major).length;
  const minors = info.filter(x => !x.major);
  const suitCount = {};
  for (const x of minors) suitCount[x.suit] = (suitCount[x.suit] || 0) + 1;
  const ss = Object.entries(suitCount).sort((a, b) => b[1] - a[1]);
  const lead = ss[0] && ss[0][1] >= 2 && (!ss[1] || ss[0][1] > ss[1][1]) ? ss[0][0] : null;
  const courts = minors.filter(x => x.court).length;
  const aces = minors.filter(x => x.rank === 1).length;
  const rankCount = {};
  for (const x of minors) if (typeof x.rank === 'number' && x.rank >= 2) rankCount[x.rank] = (rankCount[x.rank] || 0) + 1;
  const repeat = Object.entries(rankCount).filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1])[0];

  // 1. Сила судьбы
  const share = majors / n;
  ph(share >= 0.4 ? 'maj-many' : majors >= 2 ? 'maj-some' : majors === 1 ? 'maj-one' : 'maj-none');
  // 2. Ведущая стихия
  if (lead) ph(`el-${lead}`);
  else if (minors.length >= 3) ph('el-balance');
  flush();
  // 3. Особые знаки
  if (aces === 1) ph('sign-ace'); else if (aces > 1) ph('sign-aces');
  if (courts >= 2) ph('sign-courts'); else if (courts === 1) ph('sign-court');
  if (repeat) ph(`rep-${repeat[0]}`);
  flush();
  // 4. Сюжет по позициям
  if (cfg.id === 'small') {
    for (let i = 0; i < n; i++) card(i);
    flush();
  } else {
    card(0); card(1); flush();
    card(2); card(3); flush();
    card(4); card(5); flush();
    card(6); card(7); card(8); flush();
    card(9);
    const core = info[0], out = info[9];
    if (core && out) {
      if (!core.major && !out.major && core.suit === out.suit) ph('link-same');
      else if (!core.major && out.major) ph('link-up');
      else if (core.major && !out.major) ph('link-down');
      else if (core.major && out.major) ph('link-fate');
    }
    flush();
  }
  // 5. Совет гадалки
  const adviceSuit = lead || (out => out && out.suit)(info[n - 1]);
  ph(adviceSuit ? `adv-${adviceSuit}` : share >= 0.4 ? 'adv-fate' : 'adv-calm');
  flush();
  return { paragraphs, voice };
}

// Можно ли сейчас бесплатный расклад на удачу (первый за день).
export function tarotFreeNow(player) {
  if (!TAROT_FREE_DAILY) return false;
  const d = player && player.tarotDaily;
  return !(d && d.date === getTodayKey());
}

// Для клиента: расклады с ценами (GRAM и голдой по курсу) и доступен ли сегодня бесплатный «на удачу».
export function getTarotState(telegramId, stage = false) {
  const p = db.getPlayer(telegramId);
  const free = tarotFreeNow(p);
  const spreads = Object.values(TAROT_SPREADS)
    .filter(s => !s.freeOnly || free)
    .map(s => ({
      id: s.id, title: s.title, sub: s.sub, emoji: s.emoji, cards: s.positions.length,
      positions: s.positions.map(x => x.name),
      gram: s.gram, gold: s.gram ? tarotGoldCost(s.gram) : 0, freeToday: !!(s.freeDaily && free),
    }));
  return { dailyDone: !free, spreads, cost: tarotGoldCost(), costGram: TAROT_FATE_GRAM, gramStub: !!stage, deckSize: TAROT_DECK.length };
}

// Расклад. spread: luck|small|big (старые daily → luck, fate → small). payWith: free|gold|ton|stub(только стейдж, по env).
export function drawTarot(telegramId, spreadIn, payWith = 'gold') {
  const spread = TAROT_SPREAD_ALIAS[spreadIn] || spreadIn;
  const cfg = TAROT_SPREADS[spread];
  if (!cfg) return { error: 'unknown_spread' };
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'Player not found' };
  const pr = player.resources || {};
  const need = cfg.positions.length;
  const out = (cards, extra) => {
    const reading = composeTarotReading(cfg, cards);
    return {
      spread, title: cfg.title, sub: cfg.sub,
      cards: cards.map((c, i) => tarotCardOut(c, cfg, i)),
      reading, voice: reading.voice,
      gold: Math.floor(pr.gold || 0),
      ...extra,
    };
  };

  // Бесплатный расклад на удачу — первый за день (только он, только бесплатно).
  if (cfg.freeOnly) {
    if (!tarotFreeNow(player)) return { error: 'free_used' };
    const cards = pickTarotCards(need);
    db.updatePlayer(telegramId, { tarotDaily: { date: getTodayKey(), cardIds: cards.map(c => c.id) } });
    return out(cards, { cost: 0, free: true });
  }
  // Оплата только явная (критик 20.12): без payWith голду НЕ списываем.
  if (!['gold', 'ton', 'stub'].includes(payWith)) return { error: 'choose_payment' };

  // Стейдж (Олег 20.12): GRAM не списываем — заглушка, цена показывается та, что будет на проде.
  // Сюда попадает только при env STAGE_TAROT_GRAM_STUB=1 (проверка в routes/fair.js).
  if (payWith === 'stub') {
    return out(pickTarotCards(need), { cost: cfg.gram, currency: 'ton', stub: true });
  }
  if (payWith === 'ton') {
    const cost = cfg.gram;
    // Как у Торговца: компенсационный (игровой) TON тратить нельзя — только реальный.
    const lockedT = Math.max(0, Number(player.lockedTons) || 0);
    const spendableT = Math.max(0, +(((player.tons || 0) - lockedT)).toFixed(4));
    if (spendableT < cost) return { error: 'Недостаточно GRAM', need: cost, currency: 'ton' };
    const tons = Math.max(0, +((player.tons || 0) - cost).toFixed(4));
    db.updatePlayer(telegramId, { tons, walletHistory: addSpendEntry(player, { type: 'tarot', amount: cost, note: cfg.title }) });
    creditSystem({ tons: cost, source: `tarot ${spread}` });
    return out(pickTarotCards(need), { cost, currency: 'ton', tons });
  }
  const cost = tarotGoldCost(cfg.gram);
  if (!(cost > 0)) return { error: 'price_unavailable' };
  if ((pr.gold || 0) < cost) return { error: 'Недостаточно голда', need: cost, currency: 'gold' };
  const res = { ...pr, gold: +((pr.gold || 0) - cost).toFixed(1) };
  db.updatePlayer(telegramId, { resources: res });
  creditSystem({ gold: cost, source: `tarot ${spread}` });
  const r = out(pickTarotCards(need), { cost, currency: 'gold' });
  r.gold = Math.floor(res.gold);
  return r;
}
