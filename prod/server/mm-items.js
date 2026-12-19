// ─────────────────────────────────────────────────────────────────────────────
// MM для РЫНКА АРТЕФАКТОВ (Olegka 2026-08-28: «Сделай на рынке артефактов ММ тоже,
// покупай все дешевле и продавай все дороже с моего аккаунта»).
//
// Отдельный маркет-мейкер поверх магазина предметов (routes/market-items.js,
// ордера kind === 'item', category === 'artifact'). Работает с аккаунта Олега
// (<ADMIN_TG_ID>). Логика — «выкуп флора + перевыставление с маркапом», как у ресурсного
// дирижёра (mm-engine.js), но по УНИКАЛЬНЫМ артефактам:
//   • для каждого вида (kind) + валюты (gold/ton) держим свой «пол» = самая дешёвая
//     наша активная перепродажа;
//   • откупаем любой ЧУЖОЙ лот дешевле нашего пола (если пола нет — самый дешёвый),
//   • тут же перевыставляем его на +markup% (продаём дороже).
// Так дешёвые артефакты уходят в аккаунт Олега, а рынок держит поднятую цену.
//
// Артефакты ниже эпического торгуются за ЗОЛОТО, эпик+ — за TON (как в market-items.js).
// TON тратим ВНУТРЕННЕ (баланс player.tons, эскроу), как уже одобренный gold_ton ММ:
// это НЕ вывод/выплата и не движение с кошелька — просто перекладка внутри игры.
// Защита капитала: суточный TON-кап, резервы gold/TON, лимит покупок за цикл.
// ─────────────────────────────────────────────────────────────────────────────

import db from './db.js';
import { getArtifactByKind, isProtectedPrizeArtifact, RARITY } from './artifacts.js';
import { isSystemPlayer, SYSTEM_PLAYER_ID } from './system-market.js';
import { creditSystem, takePlatformFeeTon } from './system-treasury.js';
import { notifyPlayerLotSale } from './notify.js';

const DEFAULT_MM_ID = '<ADMIN_TG_ID>'; // аккаунт Олега (владелец)
const COMMISSION = 0.10;           // совпадает с routes/market-items.js
const EPIC_ORDER = 4;              // < epic → золото, ≥ epic → TON
const MIN_PRICE_TON = 0.01;
const MAX_PRICE_TON = 100000;
const MIN_PRICE_GOLD = 1;
const MAX_PRICE_GOLD = 100000000;

let MM_ID = DEFAULT_MM_ID;
let _timer = null;

function safeNum(v) { return Number.isFinite(v) ? v : 0; }
function nowSec() { return Math.floor(Date.now() / 1000); }

function getConfig() {
  return db.getSetting('mm_items_config') || {
    enabled: true,
    playerId: DEFAULT_MM_ID,
    markupPercent: 25,     // на сколько дороже перевыставляем
    intervalSec: 120,
    maxBuysPerCycle: 8,
    tonDailyCap: 12,       // суточный лимит TON на выкуп эпик+ артефактов
    goldReserve: 200000,   // не тратим последние N золота аккаунта
    tonReserve: 5,         // не тратим последние N TON аккаунта
  };
}

function setConfig(patch) {
  const merged = { ...getConfig(), ...patch };
  if (merged.playerId) MM_ID = String(merged.playerId);
  db.setSetting('mm_items_config', merged);
  if (merged.enabled) startItemMM();
  else stopItemMM();
  return merged;
}

// Валюта артефакта: ниже эпического — золото, эпик+ — TON.
function artifactCurrency(rarity) {
  const ord = RARITY[rarity]?.order || 0;
  return ord >= EPIC_ORDER ? 'ton' : 'gold';
}
function orderCurrency(o) {
  if (o.currency) return o.currency;
  return artifactCurrency(o.meta?.rarity);
}
function artifactMeta(kind) {
  const a = getArtifactByKind(kind);
  if (!a) return null;
  return { kind, name: a.name, icon: a.icon, slot: a.slot, rarity: a.rarity, bonuses: a.bonuses || [], setId: a.setId || null };
}

// ── Суточный счётчик потраченного TON (переживает рестарт; MSK-день) ──
function getMskDate() { return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' }); }
function _tonSpentToday() {
  const rec = db.getSetting('mm_items_ton_day');
  return (rec && rec.date === getMskDate()) ? safeNum(rec.spent) : 0;
}
function _addTonSpent(amount) {
  const today = getMskDate();
  const rec = db.getSetting('mm_items_ton_day');
  const base = (rec && rec.date === today) ? safeNum(rec.spent) : 0;
  db.setSetting('mm_items_ton_day', { date: today, spent: +(base + safeNum(amount)).toFixed(4) });
}

// ── Покупка чужого лота артефакта от имени ММ (Олега) ──
// Покупатель платит полную цену; продавец получает 90% (минус 1% сбор площадки для
// TON), 10% комиссии — в казну. Артефакт доставляется в инвентарь ММ.
function mmItemBuy(order) {
  const buyer = db.getOrCreatePlayer(MM_ID);
  const sellerId = order.playerId;
  const isSys = isSystemPlayer(sellerId);
  const currency = orderCurrency(order);
  const inst = { instanceId: order.instanceId, kind: order.meta?.kind, acquiredAt: nowSec(), source: 'mm_market' };

  if (currency === 'gold') {
    const totalCost = Math.round(order.pricePerUnit);
    const buyerGold = safeNum(buyer.resources?.gold);
    if (buyerGold < totalCost) throw new Error('not_enough_gold');
    // Минимум 1 золота продавцу: при цене 1 голд floor(0.9)=0, продавец получал 0 (баг 13.12).
    const goldForSeller = Math.max(1, Math.floor(totalCost * (1 - COMMISSION)));
    const houseCut = totalCost - goldForSeller;

    const buyerRes = { ...(buyer.resources || {}) };
    buyerRes.gold = +(buyerGold - totalCost).toFixed(1);
    db.updatePlayer(MM_ID, { resources: buyerRes, artifactInventory: [...(buyer.artifactInventory || []), inst] });

    if (isSys) {
      const sysRes = { ...(db.getOrCreatePlayer(SYSTEM_PLAYER_ID).resources || {}) };
      sysRes.gold = +(safeNum(sysRes.gold) + totalCost).toFixed(1);
      db.updatePlayer(SYSTEM_PLAYER_ID, { resources: sysRes });
    } else {
      const seller = db.getOrCreatePlayer(sellerId);
      const sellerRes = { ...(seller.resources || {}) };
      sellerRes.gold = +(safeNum(sellerRes.gold) + goldForSeller).toFixed(1);
      db.updatePlayer(sellerId, { resources: sellerRes });
      notifyPlayerLotSale(sellerId, `💰 Твой артефакт на рынке продан: <b>${order.meta?.name || 'артефакт'}</b>.\nЗачислено <b>${goldForSeller} 🪙 золота</b> на баланс.`);
    }
    if (houseCut > 0) creditSystem({ gold: houseCut, source: `mm_items_fill_gold #${order.id}` });
    db.updateOrder(order.id, { status: 'filled', amount: 0, filledAt: nowSec(), filledBy: MM_ID, buyerName: 'MM' });
    return { totalCost, currency, instanceId: order.instanceId, kind: order.meta?.kind };
  }

  // TON (эпик+)
  const totalCost = +order.pricePerUnit.toFixed(4);
  if (safeNum(buyer.tons) < totalCost) throw new Error('not_enough_ton');
  const platformFee = takePlatformFeeTon(totalCost, `mm_items_fill #${order.id}`);
  const tonForSeller = Math.max(0, +(totalCost * (1 - COMMISSION) - platformFee).toFixed(4));
  const houseCut = +(totalCost * COMMISSION).toFixed(4);

  db.updatePlayer(MM_ID, {
    tons: Math.max(0, +(safeNum(buyer.tons) - totalCost).toFixed(4)),
    artifactInventory: [...(buyer.artifactInventory || []), inst],
  });
  if (isSys) {
    const sys = db.getOrCreatePlayer(SYSTEM_PLAYER_ID);
    db.updatePlayer(SYSTEM_PLAYER_ID, { tons: +(safeNum(sys.tons) + totalCost).toFixed(4) });
  } else {
    const seller = db.getOrCreatePlayer(sellerId);
    db.updatePlayer(sellerId, {
      tons: +(safeNum(seller.tons) + tonForSeller).toFixed(4),
      marketTonEarned: +((seller.marketTonEarned || 0) + tonForSeller).toFixed(4),
    });
    notifyPlayerLotSale(sellerId, `💰 Твой артефакт на рынке продан: <b>${order.meta?.name || 'артефакт'}</b>.\nЗачислено <b>${tonForSeller} GRAM</b> на баланс.`);
  }
  if (houseCut > 0) creditSystem({ tons: houseCut, source: `mm_items_fill #${order.id}` });
  db.updateOrder(order.id, { status: 'filled', amount: 0, filledAt: nowSec(), filledBy: MM_ID, buyerName: 'MM' });
  return { totalCost, currency, instanceId: order.instanceId, kind: order.meta?.kind };
}

// ── Перевыставление купленного артефакта дороже (buyPrice × (1+markup)) ──
// ММ освобождён от комиссии за листинг (свой аккаунт Дома).
// marketFloor — рыночный якорь (медиана книги по этому виду+валюте). ММ НИКОГДА
// не перевыставляет ДЕШЕВЛЕ рынка: цена = max(buyPrice×(1+markup), marketFloor).
// Так выкуп дешёвого дампа не тянет цену вниз — кольца/леги держат рыночную цену.
function mmItemRelist(instanceId, kind, buyPrice, currency, markup, marketFloor = 0) {
  const mm = db.getOrCreatePlayer(MM_ID);
  const inv = mm.artifactInventory || [];
  const idx = inv.findIndex((i) => i && i.instanceId === instanceId);
  if (idx === -1) return null;
  const meta = artifactMeta(kind);
  if (!meta) return null;

  let price;
  if (currency === 'gold') {
    price = Math.ceil(buyPrice * (1 + markup));
    if (marketFloor > 0 && price < marketFloor) price = Math.ceil(marketFloor);
    if (price < MIN_PRICE_GOLD) price = MIN_PRICE_GOLD;
    if (price > MAX_PRICE_GOLD) price = MAX_PRICE_GOLD;
  } else {
    price = +(buyPrice * (1 + markup)).toFixed(4);
    if (marketFloor > 0 && price < marketFloor) price = +marketFloor.toFixed(4);
    if (price < MIN_PRICE_TON) price = MIN_PRICE_TON;
    if (price > MAX_PRICE_TON) price = MAX_PRICE_TON;
  }

  db.updatePlayer(MM_ID, { artifactInventory: inv.filter((_, i) => i !== idx) }); // эскроу
  const order = db.createItemOrder({ playerId: MM_ID, category: 'artifact', instanceId, meta, amount: 1, pricePerUnit: price, currency });
  return order;
}

// ── Один цикл: выкуп дешёвых лотов + перевыставление дороже ──
function runItemMMOnce() {
  const cfg = getConfig();
  if (!cfg.enabled) return { buys: 0 };
  MM_ID = String(cfg.playerId || DEFAULT_MM_ID);
  const markup = (cfg.markupPercent || 25) / 100;
  const maxBuys = cfg.maxBuysPerCycle || 8;
  const tonCap = cfg.tonDailyCap ?? 12;
  const goldReserve = cfg.goldReserve ?? 200000;
  const tonReserve = cfg.tonReserve ?? 5;

  // Наш «пол» перепродажи по каждому виду+валюте.
  const mmOrders = db.getPlayerItemOrders(MM_ID).filter((o) => o.status === 'active' && o.category === 'artifact');
  const ourFloor = {};
  for (const o of mmOrders) {
    const k = `${o.meta?.kind}|${orderCurrency(o)}`;
    if (ourFloor[k] == null || o.pricePerUnit < ourFloor[k]) ourFloor[k] = o.pricePerUnit;
  }

  const orders = db.getActiveItemOrders('artifact'); // отсортированы по цене ↑

  // Рыночный якорь: медиана цен активной книги по каждому виду+валюте (включая
  // наши и чужие лоты). Один дешёвый дамп не двигает медиану → ММ перевыставляет
  // около рынка, а не по цене «самого дешёвого ундеркатчика ×1.25».
  const bookByKind = {};
  for (const o of orders) {
    if (!o.meta?.kind) continue;
    const bk = `${o.meta.kind}|${orderCurrency(o)}`;
    (bookByKind[bk] || (bookByKind[bk] = [])).push(o.pricePerUnit);
  }
  const marketAnchor = (bk) => {
    const arr = bookByKind[bk];
    if (!arr || !arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    return safeNum(s[Math.floor(s.length / 2)]); // медиана
  };

  // Разовая коррекция: поднять НАШИ уже выставленные под-рыночные лоты до медианы
  // (чинит текущий дамп колец/лег — Олег обвёл лоты 0.4375/0.4875 при цене рынка ~0.5).
  // Только вверх, только свои лоты; идемпотентно (на медиане больше не двигает).
  let repriced = 0;
  for (const o of mmOrders) {
    if (!o.meta?.kind) continue;
    if (isProtectedPrizeArtifact(o.meta.kind)) continue;
    const cur = orderCurrency(o);
    const anchor = marketAnchor(`${o.meta.kind}|${cur}`);
    if (!(anchor > 0) || !(o.pricePerUnit < anchor)) continue;
    const newPrice = cur === 'gold' ? Math.ceil(anchor) : +anchor.toFixed(4);
    if (newPrice > o.pricePerUnit) { db.updateOrder(o.id, { pricePerUnit: newPrice }); repriced++; }
  }
  if (repriced > 0) console.log(`[mm-items] repriced ${repriced} under-market MM lot(s) up to market median`);

  // «Ни у кого ничего не выкупай» — свои лоты уже переставили выше, а скупку чужих
  // лотов пропускаем целиком (Olegka 2026-09-02).
  if (MM_NO_BUYOUT) return { buys: 0, done: [], repriced };

  let buys = 0;
  const done = [];

  for (const o of orders) {
    if (buys >= maxBuys) break;
    if (String(o.playerId) === MM_ID) continue;      // не свой лот
    if (isSystemPlayer(o.playerId)) continue;        // системные не трогаем
    if (!o.meta?.kind) continue;
    if (isProtectedPrizeArtifact(o.meta.kind)) continue;
    if (!artifactMeta(o.meta.kind)) continue;        // неизвестный вид
    const currency = orderCurrency(o);
    const k = `${o.meta.kind}|${currency}`;
    const floor = ourFloor[k] ?? Infinity;
    if (!(o.pricePerUnit < floor)) continue;         // берём только дешевле нашего пола

    const mm = db.getOrCreatePlayer(MM_ID);
    if (currency === 'gold') {
      const cost = Math.round(o.pricePerUnit);
      if (safeNum(mm.resources?.gold) - cost < goldReserve) continue; // не хватает золота
    } else {
      const cost = +o.pricePerUnit.toFixed(4);
      if (safeNum(mm.tons) - cost < tonReserve) continue;             // резерв TON
      if (_tonSpentToday() + cost > tonCap) continue;                 // суточный TON-кап
    }

    try {
      const r = mmItemBuy(o);
      buys++;
      if (currency === 'ton') _addTonSpent(r.totalCost);
      const anchor = marketAnchor(k);
      const relist = mmItemRelist(r.instanceId, o.meta.kind, o.pricePerUnit, currency, markup, anchor);
      const newFloor = relist ? relist.pricePerUnit : Math.max(o.pricePerUnit * (1 + markup), anchor);
      if (ourFloor[k] == null || newFloor < ourFloor[k]) ourFloor[k] = newFloor;
      done.push({ kind: o.meta.kind, currency, buyPrice: o.pricePerUnit, relistPrice: relist?.pricePerUnit });
    } catch (e) {
      console.error('[mm-items] buy error:', e.message);
    }
  }

  if (buys > 0) {
    const g = done.filter((d) => d.currency === 'gold').length;
    const t = done.filter((d) => d.currency === 'ton').length;
    console.log(`[mm-items] cycle: bought+relisted ${buys} artifact(s) (${g} gold, ${t} ton); tonToday=${_tonSpentToday().toFixed(2)}/${tonCap}`);
  }
  return { buys, done };
}

// Kill-switch «вольное плавание» (Olegka 2026-09-02): все ММ выключены, рынок
// отпущен в свободное плавание. Реверс — убрать env MM_FREE_FLOAT (docker-compose).
const MM_FREE_FLOAT = process.env.MM_FREE_FLOAT === 'true' || process.env.MM_FREE_FLOAT === '1';
// «Только сами с собой» (Olegka 2026-09-02): артефактный ММ продолжает вести СВОЮ
// книгу (репрайс своих под-рыночных лотов вверх к медиане), но НЕ скупает лоты
// игроков. Реверс — убрать env MM_NO_BUYOUT.
const MM_NO_BUYOUT = process.env.MM_NO_BUYOUT === 'true' || process.env.MM_NO_BUYOUT === '1';

function startItemMM() {
  stopItemMM();
  if (MM_FREE_FLOAT) { console.log('[mm-items] ВОЛЬНОЕ ПЛАВАНИЕ: артефактный ММ выключен (env MM_FREE_FLOAT)'); return; }
  if (MM_NO_BUYOUT) console.log('[mm-items] БЕЗ ВЫКУПА: артефактный ММ ведёт свою книгу, но лоты игроков не скупает (env MM_NO_BUYOUT)');
  const cfg = getConfig();
  if (!cfg.enabled) { console.log('[mm-items] disabled'); return; }
  MM_ID = String(cfg.playerId || DEFAULT_MM_ID);
  const interval = Math.max(cfg.intervalSec || 120, 30) * 1000;
  _timer = setInterval(() => {
    try { runItemMMOnce(); } catch (e) { console.error('[mm-items] cycle error:', e.message); }
  }, interval);
  console.log(`[mm-items] ON (every ${interval / 1000}s, markup ${cfg.markupPercent}%, account ${MM_ID})`);
}

function stopItemMM() {
  if (_timer) { clearInterval(_timer); _timer = null; }
}

function initItemMM() {
  const cfg = getConfig();
  if (!db.getSetting('mm_items_config')) db.setSetting('mm_items_config', cfg); // засеять дефолт
  MM_ID = String(cfg.playerId || DEFAULT_MM_ID);
  console.log(`[mm-items] Init: enabled=${cfg.enabled}, account=${MM_ID}, markup=${cfg.markupPercent}%`);
  if (cfg.enabled) startItemMM();
}

export { initItemMM, startItemMM, stopItemMM, runItemMMOnce, getConfig, setConfig };
