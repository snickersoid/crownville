// Economy cap — the second pillar of TEST_ROADMAP.md.
//
// Two enforcement surfaces:
//
//   1. Per-player HOLD cap:
//        A player cannot receive into their warehouse more than they can
//        hold. The existing game already has a warehouse capacity, but the
//        market /buy-order path doesn't check it when crediting the buyer
//        with the purchased resource. Without this check a player can
//        accumulate well beyond the warehouse and the whole rebalance
//        (upkeep, decay-over-3x-cap, garrison) becomes easy to bypass.
//
//        This module adds a gate that is opt-in via ECONOMY_CAP_ENABLED
//        and returns a structured { ok, reason, cap, current, needSpace }
//        result so UIs can render a meaningful error.
//
//   2. Global EMISSION cap (across all players, all time):
//        A running counter of net-new resources that entered the economy
//        via productive means (collect, quest rewards, loot drops, market
//        fills from the system MM). Stored under `settings.economyEmission`
//        as { gold, food, wood, ore, lastResetAt }.
//        When a hard cap is breached (env ECONOMY_EMISSION_CAP_*), new
//        orders from the system MM are blocked (real players keep trading
//        with each other — we don't want to freeze the market, just slow
//        net inflation).
//
// Feature flags (env):
//   ECONOMY_CAP_ENABLED            "true" | "false"
//   ECONOMY_CAP_HARD               "true" (block) | "false" (log-only)
//   ECONOMY_CAP_WAREHOUSE_BONUS    optional float; multiplier on the raw
//                                  warehouse capacity (defaults to 1.0).
//   ECONOMY_EMISSION_CAP_GOLD      unsigned int, 0 to disable
//   ECONOMY_EMISSION_CAP_FOOD      unsigned int, 0 to disable
//   ECONOMY_EMISSION_CAP_WOOD      unsigned int, 0 to disable
//   ECONOMY_EMISSION_CAP_ORE       unsigned int, 0 to disable
//
// This module never hits the DB directly for hold checks — callers pass
// in the `buildings` array and the player record. The emission tracker
// does use db.getSetting / setSetting.

import db from './db.js';
import {
  getWarehouseCapacity,
  getBuildingProduction,
  getTownhallBonus,
  getGarrisonMult,
  getThPenaltyScale,
  getGraceMult,
} from './game.js';
import { getResearchBonuses } from './research.js';
import { getHeroBonuses } from './heroes.js';
import { getClanResearchBonuses, CLAN_LEVEL_BONUSES } from './clan-research.js';
import { seasonPoolMult } from './season.js';
import {
  recordEmissionLog as _recordEmissionLog,
  ensureEmissionLogFlusher as _ensureEmissionLogFlusher,
  flushEmissionLogNow as _flushEmissionLogNow,
  getEmissionLogSnapshot as _getEmissionLogSnapshot,
} from './emission-log.js';

const RESOURCES = ['gold', 'food', 'wood', 'ore'];

// ── Emission pool feature flags ─────────────────────────────────────────
//
// The pool is a separate evolution of `recordEmission` above. Where the old
// counter is unbounded (lifetime accumulator used to gate the system MM),
// the pool is a daily share-of-pool model that controls how much resource
// every player accrues from production. See the rollout plan in
// `docs/emission-pool.md` for the full design.
//
// Three flags work together:
//
//   EMISSION_POOL_ENABLED   — master switch for the new model. When ON,
//                             production replaces `prod*mult*minutes` with
//                             `(pool/1440) * (myWeight/totalWeight)`.
//   EMISSION_POOL_LOG_ONLY  — Phase 0 telemetry: keep the OLD formula but
//                             record what we WOULD have emitted, so we can
//                             pick a calibrated daily pool size before flip.
//   EMISSION_POOL_HARD      — placeholder for a future "do not exceed cap
//                             at all" mode (emergency stop). Right now we
//                             always pro-rate and never block, so this is
//                             read but not enforced. Kept for symmetry with
//                             `ECONOMY_CAP_HARD` so admins have one mental
//                             model: "ENABLED + HARD" = active + blocking.

// 🏭 Олег (голос 2026-08-26): «пул ресурсов ПОЛНОСТЬЮ убрать из системы, нет его
// больше, забудь». Пул отключён НАМЕРТВО на уровне кода — вся добыча считается
// напрямую по зданиям (классический режим) в game.js calculatePendingResources,
// а прокачка предприятий/навыки и уровни героев дают реальную прибыль. Env-флаги
// EMISSION_POOL_* больше НЕ читаются, чтобы пул нельзя было случайно вернуть.
export function isEmissionPoolEnabled() {
  return false;
}

export function isEmissionPoolLogOnly() {
  return false;
}

// Owner 2026-08-06 ("откуп пула"): the game/owner account buys up a fixed
// fraction of the daily MAIN pool, throttling every established (non-newbie)
// player's farm by that fraction. 0 = off (default). Newbies (flat starter
// income) and the owner account itself are exempt. Instantly reversible by
// changing the env value and restarting — no rebuild.
export function ownerAbsorbPct() {
  const raw = Number(process.env.EMISSION_POOL_OWNER_ABSORB_PCT);
  return Number.isFinite(raw) && raw > 0 ? Math.min(0.95, raw) : 0;
}
const OWNER_ACCOUNT_ID = String(process.env.MM_PLAYER_ID || '<ADMIN_TG_ID>');

// ── Flag helpers ─────────────────────────────────────────────────────────

export function isEconomyCapEnabled() {
  return String(process.env.ECONOMY_CAP_ENABLED || '').toLowerCase() === 'true';
}

export function isEconomyCapHard() {
  // When ON and the hard flag is also ON, we block the action. When the
  // hard flag is OFF we still record the event and return it, so the UI
  // can show a warning without breaking flows — handy for the warning
  // phase of the rollout.
  return String(process.env.ECONOMY_CAP_HARD || '').toLowerCase() === 'true';
}

function warehouseBonusMult() {
  const v = Number(process.env.ECONOMY_CAP_WAREHOUSE_BONUS);
  if (!Number.isFinite(v) || v <= 0) return 1;
  return v;
}

function emissionHardCap(resource) {
  const key = `ECONOMY_EMISSION_CAP_${resource.toUpperCase()}`;
  const v = Number(process.env[key]);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

// ── Hold cap ─────────────────────────────────────────────────────────────

/**
 * Compute the max a player is allowed to hold for each resource.
 * This is the warehouse capacity from the building config, optionally
 * multiplied by ECONOMY_CAP_WAREHOUSE_BONUS.
 */
export function computeHoldCap(buildings, clanWarehousePctBonus = 0) {
  const baseCap = getWarehouseCapacity(buildings, clanWarehousePctBonus || 0);
  const bonusMult = warehouseBonusMult();
  const cap = {};
  for (const r of RESOURCES) {
    cap[r] = Math.round((baseCap[r] || 0) * bonusMult);
  }
  return cap;
}

/**
 * Check whether `amount` more of `resource` can fit in the player's
 * warehouse right now.
 *
 * @param {object} params
 * @param {object} params.player       player row (reads .resources)
 * @param {Array}  params.buildings    player buildings
 * @param {string} params.resource     one of 'gold'|'food'|'wood'|'ore'
 * @param {number} params.amount       amount about to be added
 * @param {number} [params.clanWarehousePctBonus]
 * @returns {{ ok: boolean, cap: number, current: number, available: number, reason?: string }}
 */
export function canReceive({ player, buildings, resource, amount, clanWarehousePctBonus = 0 }) {
  if (!RESOURCES.includes(resource)) return { ok: false, reason: 'bad_resource', cap: 0, current: 0, available: 0 };

  const cap = computeHoldCap(buildings, clanWarehousePctBonus)[resource] || 0;
  const current = Math.max(0, Number(player?.resources?.[resource] || 0));
  const available = Math.max(0, cap - current);

  // Feature flag off → always ok, but still report numbers so UIs can
  // preview behavior before we flip the switch.
  if (!isEconomyCapEnabled()) {
    return { ok: true, cap, current, available, skipped: true };
  }

  if (Number(amount || 0) <= available) {
    return { ok: true, cap, current, available };
  }

  // Soft mode: return ok=false with recommendation, but caller decides.
  // Hard mode: caller is expected to reject.
  return {
    ok: false,
    reason: 'hold_cap_exceeded',
    cap,
    current,
    available,
    needSpace: Number(amount || 0) - available,
    hard: isEconomyCapHard(),
  };
}

// ── Global emission tracker ──────────────────────────────────────────────

const SETTINGS_KEY = 'economyEmission';
const DEFAULT_EMISSION = { gold: 0, food: 0, wood: 0, ore: 0, lastResetAt: null, lastUpdatedAt: null };

function getEmission() {
  const raw = db.getSetting(SETTINGS_KEY);
  if (!raw) return { ...DEFAULT_EMISSION };
  const e = typeof raw === 'string' ? JSON.parse(raw) : raw;
  return {
    gold: Number(e.gold || 0),
    food: Number(e.food || 0),
    wood: Number(e.wood || 0),
    ore:  Number(e.ore  || 0),
    lastResetAt:   e.lastResetAt   || null,
    lastUpdatedAt: e.lastUpdatedAt || null,
  };
}

function saveEmission(e) {
  db.setSetting(SETTINGS_KEY, { ...e, lastUpdatedAt: Math.floor(Date.now() / 1000) });
}

/**
 * Add `amount` to the global emission counter. Pass negative amounts to
 * record burn (e.g. when a player consumes resources in building upgrades
 * or training). The counter is not used for rewards, only for analytics
 * and gating market MM orders.
 *
 * @param {string} resource
 * @param {number} amount
 * @param {object} [meta]  optional info for future audit logs
 */
export function recordEmission(resource, amount, meta = {}) {
  if (!RESOURCES.includes(resource)) return;
  const delta = Number(amount || 0);
  if (!Number.isFinite(delta) || delta === 0) return;

  const e = getEmission();
  e[resource] = Math.max(0, (e[resource] || 0) + delta);
  saveEmission(e);
  // meta is accepted for future logging; intentionally ignored today.
  void meta;
}

/**
 * Check whether issuing `amount` more of `resource` would breach the
 * global emission hard cap.
 */
export function checkEmissionCap(resource, amount = 0) {
  const hardCap = emissionHardCap(resource);
  if (hardCap <= 0) return { ok: true, hardCap: 0, current: 0, remaining: Infinity, disabled: true };
  const e = getEmission();
  const current = Math.max(0, e[resource] || 0);
  const projected = current + Math.max(0, Number(amount || 0));
  const ok = projected <= hardCap;
  return {
    ok,
    hardCap,
    current,
    projected,
    remaining: Math.max(0, hardCap - current),
    breach: ok ? 0 : projected - hardCap,
  };
}

/**
 * Summary struct for /api/game/economy-cap/status.
 * Used by the UI to render a debug panel, but also safe to expose in prod.
 */
export function getEconomyStatus(player, buildings, clanWarehousePctBonus = 0) {
  const cap = computeHoldCap(buildings, clanWarehousePctBonus);
  const current = {
    gold: Number(player?.resources?.gold || 0),
    food: Number(player?.resources?.food || 0),
    wood: Number(player?.resources?.wood || 0),
    ore:  Number(player?.resources?.ore  || 0),
  };
  const fill = {};
  for (const r of RESOURCES) fill[r] = cap[r] > 0 ? Math.min(1, current[r] / cap[r]) : 0;

  const emission = getEmission();
  const emissionCaps = {};
  for (const r of RESOURCES) emissionCaps[r] = emissionHardCap(r);

  return {
    enabled: isEconomyCapEnabled(),
    hard: isEconomyCapHard(),
    cap,
    current,
    fill,
    emission,
    emissionCaps,
  };
}

/**
 * Admin-only helper: reset the emission counters (e.g. after a big
 * economy patch). Not wired to a public endpoint on purpose.
 */
export function resetEmission() {
  saveEmission({ gold: 0, food: 0, wood: 0, ore: 0, lastResetAt: Math.floor(Date.now() / 1000) });
}

export const ECONOMY_CAP_RESOURCES = RESOURCES;

// ── Emission pool model (share-of-pool with Reinvestment) ───────────────
//
// Every real player has a per-resource "production weight" derived from
// buildings + research/hero/clan/boost multipliers + bought reinvestment
// points. Daily emission of each resource is fixed by the operator
// (env-driven pool sizes, defaults set on first deploy). Each player
// accrues at a rate proportional to their share of the global weight.
//
// Newbies (account age < EMISSION_POOL_NEWBIE_AGE_DAYS OR town hall level
// below EMISSION_POOL_NEWBIE_TH_LEVEL) receive their share from a SEPARATE
// pool sized as a percentage of main (default 30% extra). This guarantees
// new accounts can earn even if veterans dominate the main pool.
//
// Reinvestment Yard (server/routes/game.js) lets a player burn resource X
// to buy +1 production point of X. Cost grows as BASE * GROWTH^bought.
// Burnt resources are NOT re-emitted (they leave the economy entirely),
// which closes the inflation loop the old design was missing.

const POOL_SETTINGS_KEY = 'emission_pool_daily';

function _envNum(name, fallback) {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v >= 0 ? v : fallback;
}

function _envFloat01(name, fallback) {
  const v = Number(process.env[name]);
  if (!Number.isFinite(v)) return fallback;
  if (v < 0) return 0;
  if (v > 10) return 10; // sanity, allow up to 1000% extra
  return v;
}

// Default daily pool sizes. These are deliberately ZERO so the feature
// behaves like a no-op on first deploy — operators must set real values
// in admin UI or via env (EMISSION_POOL_DAILY_GOLD etc.) before flipping
// EMISSION_POOL_ENABLED. With a 0 pool the share is 0 and players get
// nothing, which would break the game; the calculation below treats 0
// as "fall back to old formula even if ENABLED" defensively.
const DEFAULT_POOL = { gold: 0, food: 0, wood: 0, ore: 0 };

// Weight per +1 reinvestment point. Defaults match base building
// production rates (one point ≈ one extra building level) so the
// gameplay tutorial "+1 = +1 small mine level" is intuitive.
function _weightPerPoint(res) {
  const map = {
    gold: _envNum('EMISSION_POOL_WEIGHT_PER_POINT_GOLD', 10),
    food: _envNum('EMISSION_POOL_WEIGHT_PER_POINT_FOOD', 15),
    wood: _envNum('EMISSION_POOL_WEIGHT_PER_POINT_WOOD', 10),
    ore:  _envNum('EMISSION_POOL_WEIGHT_PER_POINT_ORE',  8),
  };
  return map[res] || 0;
}

function _reinvestBase(res) {
  const map = {
    gold: _envNum('EMISSION_POOL_REINVEST_BASE_GOLD', 5000),
    food: _envNum('EMISSION_POOL_REINVEST_BASE_FOOD', 10000),
    wood: _envNum('EMISSION_POOL_REINVEST_BASE_WOOD', 6000),
    ore:  _envNum('EMISSION_POOL_REINVEST_BASE_ORE',  4000),
  };
  return map[res] || 1000;
}

function _reinvestGrowth() {
  const v = Number(process.env.EMISSION_POOL_REINVEST_GROWTH);
  if (!Number.isFinite(v) || v < 1.01 || v > 5) return 1.15;
  return v;
}

export function getReinvestNextCost(resource, alreadyBought) {
  // cost(n+1) = BASE * GROWTH^n. Inclusive: bought=0 → cost is BASE.
  const base = _reinvestBase(resource);
  const growth = _reinvestGrowth();
  const n = Math.max(0, Math.floor(Number(alreadyBought) || 0));
  return Math.ceil(base * Math.pow(growth, n));
}

export function getReinvestBatchCost(resource, alreadyBought, count) {
  // Sum of geometric series: cost(n) + cost(n+1) + … + cost(n+count-1).
  const base = _reinvestBase(resource);
  const growth = _reinvestGrowth();
  const n = Math.max(0, Math.floor(Number(alreadyBought) || 0));
  const c = Math.max(1, Math.floor(Number(count) || 0));
  let total = 0;
  for (let i = 0; i < c; i++) {
    total += base * Math.pow(growth, n + i);
  }
  return Math.ceil(total);
}

// ── Pool size getters (env first, then settings, then default) ─────────

export function getDailyPool() {
  const main = { ...DEFAULT_POOL };
  for (const r of RESOURCES) {
    const envV = Number(process.env[`EMISSION_POOL_DAILY_${r.toUpperCase()}`]);
    if (Number.isFinite(envV) && envV > 0) {
      main[r] = envV;
    } else {
      const setting = db.getSetting(POOL_SETTINGS_KEY);
      if (setting && Number.isFinite(Number(setting[r])) && Number(setting[r]) > 0) {
        main[r] = Number(setting[r]);
      }
    }
  }
  // 🌱 Сезонная распутица (Олег 2026-08-24): после зимы закрома пусты — пул
  // работает на 25% весной / 50% летом / 100% осенью-норме (season.js). Штраф
  // применяем к ОСНОВНОМУ пулу; новичковый флэт-доход (NEWBIE_START_RATE) идёт
  // мимо пула и сезоном не режется — старт остаётся предсказуемым.
  const sMult = seasonPoolMult();
  if (sMult !== 1) {
    for (const r of RESOURCES) main[r] = Math.round(main[r] * sMult);
  }
  const newbiePct = _envFloat01('EMISSION_POOL_NEWBIE_PCT', 0.30);
  const newbie = {};
  for (const r of RESOURCES) newbie[r] = Math.round(main[r] * newbiePct);
  return { main, newbie, newbiePct };
}

// ── Newbie detection ───────────────────────────────────────────────────

function _newbieAgeDays() {
  return _envNum('EMISSION_POOL_NEWBIE_AGE_DAYS', 14);
}

function _newbieThLevel() {
  return _envNum('EMISSION_POOL_NEWBIE_TH_LEVEL', 4);
}

// Owner 2026-08-05 (Oleg spec #12): NEW accounts get a FLAT guaranteed starter
// income (per MINUTE), granted OUTSIDE the shared emission pool, while they are
// still newbies (age < 14d AND townhall < 4 — see isNewbiePlayer). This fixes
// "новые аккаунты — нет дохода" (they used to compete in the pool for ~0 share).
// Olegka 2026-08-15: старый флэт-доход новичка был чудовищно завышен —
// 200 food/мин = 288 000 food/сутки (в 8× больше, чем производит полностью
// прокачанная база владельца), и за 14-дневное окно новичка любой, кто просто
// зарегистрировался и ничего не строил, накапливал ~1M gold / 4M food / 2M wood/ore
// «из воздуха». Это и был источник «откуда у людей столько ресурсов».
// Урезано ×10 (пропорция 1:4:2:2 сохранена): предсказуемый, но вменяемый старт
// ~7200 gold / 28 800 food / 14 400 wood/ore в сутки, за 14 дней ~100k/400k/200k/200k.
const NEWBIE_START_RATE = {
  gold: _envNum('NEWBIE_START_GOLD_PER_MIN', 5),
  food: _envNum('NEWBIE_START_FOOD_PER_MIN', 20),
  wood: _envNum('NEWBIE_START_WOOD_PER_MIN', 10),
  ore:  _envNum('NEWBIE_START_ORE_PER_MIN', 10),
};

function _getThLevel(buildings) {
  if (!Array.isArray(buildings)) return 1;
  const th = buildings.find(b => b && b.type === 'townhall');
  return th ? Math.max(1, th.level || 1) : 1;
}

// 2026-05-19 (Phase 1 of pool rebalance):
// Newbie criterion was OR — either condition would put a player into the
// newbie bucket. Result: a TH=5 player nine days into the game (Tolik on
// prod) was eligible for the newbie pool and ate 55% of it alone, because
// the bucket had ~300 mostly-passive accounts and his weight dwarfed
// theirs. We changed it to AND, so newbie = "both fresh AND undeveloped".
// Veterans-with-low-TH (Николай-style: 47d, TH=2, dep=0) and
// fresh-but-developed (Tolik) now both go to main pool where their weight
// gets diluted appropriately.
export function isNewbiePlayer(player, buildings) {
  if (!player) return true; // unknown player = newbie shield (defensive)
  const createdAt = Math.max(Number(player.createdAt || player.created_at || 0), Number(player.newWorldAt) || 0); // «Новый мир» 12.12
  const ageDays = createdAt > 0 ? (Date.now() / 1000 - createdAt) / 86400 : 9999;
  const th = _getThLevel(buildings);
  const ageLimit = 14; // owner 2026-08-05: newbie pool = age < 14 days OR townhall < 4
  let thLimit = 4;
  // 2026-05-26: prod EMISSION_POOL_NEWBIE_TH_LEVEL=3 drops players at TH3 into
  // the main pool (share ~0.02%) — feels like x2 premium is broken. Payers who
  // deposited or bought a tariff stay in the newbie bucket until TH4.
  const minDep = Number(process.env.EMISSION_POOL_MIN_DEPOSIT_TON);
  const minDepTon = Number.isFinite(minDep) && minDep >= 0 ? minDep : 0.5;
  const paid = _totalDeposited(player) >= minDepTon
    || Object.keys(player.purchasedTariffs || {}).length > 0;
  if (paid) thLimit = Math.max(thLimit, 4);
  return ageDays < ageLimit && th < thLimit;
}

// ❄️ Событие «Заморозка добычи золота» (Олег 2026-09-03). По сюжету: лазутчики
// просочились сквозь недостроенную (<¼) стену и заморозили здания, несущие
// золото — Рынок и Ратушу. Пока событие активно, у всех НЕ-новичков золото от
// Рынка и Ратуши = 0 (остальные ресурсы Ратуши идут как обычно). «Растопить»
// здания могут только держатели «горячих отчеканенных монет CROWN». Новичков
// это не касается — у них свой флэт-доход мимо зданий. Тумблер через env:
// GOLD_FREEZE_EVENT=0 отключает событие без правок кода.
const GOLD_FREEZE_EVENT = String(process.env.GOLD_FREEZE_EVENT ?? '1') !== '0';

/** Держит ли игрок хотя бы одну «горячую отчеканенную монету CROWN» → растопил здания. */
export function holdsCrownCoin(player) {
  if (!player) return false;
  const n = Number(player.crownCoins ?? player.crown_coins ?? 0);
  return Number.isFinite(n) && n > 0;
}

// ── Растопка золота держателям токена CROWN (владелец, 11.09.2026, по вики «голда только держателям»):
// шахта ≥ CROWN_THAW_MINE_LVL (6) + на ПРИВЯЗАННОМ кошельке (player.walletAddress) лежит ≥ CROWN_THAW_MIN
// реального жетона CROWN (ончейн через tonapi, кэш 10 мин). Пока только CROWN_THAW_ALLOW (владелец);
// после листинга список расширить. Продал токены → в течение 10 мин золото снова замерзает. ──
const CROWN_THAW_ALLOW = new Set(String(process.env.CROWN_THAW_ALLOW || '').split(',').map((s) => s.trim()).filter(Boolean));
const CROWN_THAW_MIN = Number(process.env.CROWN_THAW_MIN || 1);
const CROWN_THAW_MINE_LVL = Number(process.env.CROWN_THAW_MINE_LVL || 6);
const CROWN_JETTON_ADDR = String(process.env.CROWN_JETTON || 'EQAU00W6spteZHUV6UijgGkUXLT1ZP6E5NcDCYiUsGjtLzBs');
const TONAPI_HDR = process.env.TONAPI_KEY ? { Authorization: 'Bearer ' + process.env.TONAPI_KEY } : {};   // ключ tonapi из .env.prod
const _crownHold = new Map();   // id -> { bal, ts, wallet, busy }
function _refreshCrownHold(id, wallet) {
  const rec = _crownHold.get(id) || { bal: 0, ts: 0, wallet: '', busy: false };
  if (rec.busy) return;
  rec.busy = true; _crownHold.set(id, rec);
  fetch(`https://tonapi.io/v2/accounts/${encodeURIComponent(wallet)}/jettons/${CROWN_JETTON_ADDR}`, { headers: TONAPI_HDR, signal: AbortSignal.timeout(8000) })
    .then((r) => (r.ok ? r.json() : (r.status === 404 ? { balance: '0' } : null)))
    .then((j) => { if (j) { rec.bal = Number(j.balance || 0) / 1e9; rec.ts = Date.now(); rec.wallet = wallet; console.log(`[crown-thaw] ${id} ${wallet.slice(0, 8)}… CROWN=${rec.bal}`); _persistCrownHold(id, wallet, rec.bal); } else throw new Error('tonapi http'); })
    .catch((e) => { console.warn('[crown-thaw]', id, e.message); if (rec.wallet !== wallet) { rec.wallet = wallet; rec.bal = 0; } rec.ts = Date.now() - 9 * 60000; })   // ретрай через ~1 мин, не долбим tonapi
    .finally(() => { rec.busy = false; });
}
/** Сколько реального CROWN на привязанном кошельке игрока (из кэша; обновление в фоне). */
// Дрон 30.09: кэш in-memory пуст после каждого рестарта → у редко заходящих первый запрос
// давал bal=0 и ВСЁ накопленное за отсутствие золото Рынка/Ратуши умножалось на 0 («рынок
// заморожен» при наличии токена). Последний известный баланс храним в игроке
// (crownHoldBal/crownHoldWallet) и сеем им холодный кэш; плюс прогрев кэша после старта.
function _persistCrownHold(id, wallet, bal) {
  try {
    const p = db.data?.players?.[id];
    if (!p || (p.crownHoldWallet === wallet && Number(p.crownHoldBal) === bal)) return;
    db.updatePlayer(id, { crownHoldBal: bal, crownHoldWallet: wallet });
  } catch (e) { console.warn('[crown-thaw] persist', id, e.message); }
}
setTimeout(() => {
  let list = [];
  // только без сохранённого баланса и только владельцы кошелька; tonapi-тариф режет частоту (429) → 1 запрос / 1.5 с
  try { list = (db.getAllPlayersRaw ? db.getAllPlayersRaw() : []).filter((p) => p?.id && p?.walletAddress && p.crownHoldWallet !== p.walletAddress && crownWalletOwner(p.walletAddress) === String(p.id)); } catch { list = []; }
  console.log(`[crown-thaw] прогрев кэша CROWN: ${list.length} кошельков`);
  list.forEach((p, i) => setTimeout(() => { try { crownHoldBalance(p); } catch {} }, i * 1500));
}, 20000).unref?.();
export function crownHoldBalance(player) {
  const id = String(player?.id || ''), wallet = String(player?.walletAddress || '');
  if (!id || !wallet) return 0;
  if (!_crownHold.has(id) && player.crownHoldWallet === wallet && Number(player.crownHoldBal) > 0) {
    _crownHold.set(id, { bal: Number(player.crownHoldBal), ts: 0, wallet, busy: false });   // холодный кэш → последний известный баланс
  }
  const rec = _crownHold.get(id);
  if (!rec || rec.wallet !== wallet || Date.now() - rec.ts > 10 * 60000) _refreshCrownHold(id, wallet);
  return rec && rec.wallet === wallet ? rec.bal : 0;
}
// ── Олег 28.09.2026: растопка ПРОПОРЦИОНАЛЬНО CROWN на кошельке, для всех. 10 000 CROWN = 100%
// золота Рынка/Ратуши; шаг 10% за каждую полную 1000 (2000–2999 → 20%, 3000 → 30%, <1000 → 0).
// Один кошелёк растапливает только ОДИН аккаунт одновременно: владелец кошелька = аккаунт с
// самым свежим player.crownWalletClaimAt среди привязавших этот адрес (claim — при смене адреса,
// явном «Подключить кошелёк» или если кошелёк ещё ничей). walletAddress других аккаунтов НЕ трогаем
// (он же адрес вывода) — они просто не получают растопку. ──
const CROWN_THAW_FULL = Number(process.env.CROWN_THAW_FULL || 10000);
const CROWN_THAW_STEP = Number(process.env.CROWN_THAW_STEP || 1000);
let _walletOwner = null, _walletOwnerTs = 0;   // wallet -> { id, at }
function _walletOwners() {
  if (_walletOwner && Date.now() - _walletOwnerTs < 60000) return _walletOwner;
  const m = new Map();
  let players = [];
  try { players = db.getAllPlayersRaw ? db.getAllPlayersRaw() : []; } catch { players = []; }
  for (const p of players) {
    const w = String(p?.walletAddress || '');
    if (!w) continue;
    const at = Number(p.crownWalletClaimAt) || 0;
    const cur = m.get(w);
    if (!cur) m.set(w, { id: String(p.id), at, n: 1 });
    else { cur.n++; if (at > cur.at) { cur.id = String(p.id); cur.at = at; } else if (at === cur.at) cur.id = ''; }
  }
  _walletOwner = m; _walletOwnerTs = Date.now();
  return m;
}
/** Аккаунт, которому сейчас принадлежит растопка этого кошелька ('' — никому). */
export function crownWalletOwner(wallet) {
  const rec = _walletOwners().get(String(wallet || ''));
  return rec ? rec.id : '';
}
/** Закрепить кошелёк за аккаунтом (force=true — явное подключение / смена адреса). */
export function claimCrownWallet(id, wallet, force = false) {
  id = String(id || ''); wallet = String(wallet || '');
  if (!id || !wallet) return;
  const owner = crownWalletOwner(wallet);
  if (!force && owner) return;   // кошелёк уже чей-то — восстановление сессии не перехватывает
  if (owner === id) return;
  const at = Date.now();
  db.updatePlayer(id, { crownWalletClaimAt: at });
  _walletOwners().set(wallet, { id, at, n: 2 });
  console.log(`[crown-thaw] кошелёк ${wallet.slice(0, 8)}… закреплён за ${id}${owner ? ` (был ${owner})` : ''}`);
}
/** Доля растопленного золота Рынка/Ратуши 0..1 по CROWN на кошельке. */
export function crownThawPct(player) {
  const id = String(player?.id || ''), wallet = String(player?.walletAddress || '');
  if (!id || !wallet) return 0;
  if (crownWalletOwner(wallet) !== id) return 0;   // кошелёк растапливает другой аккаунт
  const bal = crownHoldBalance(player);
  const steps = Math.floor(bal / CROWN_THAW_STEP);
  return Math.max(0, Math.min(1, (steps * CROWN_THAW_STEP) / CROWN_THAW_FULL));
}
// Олег 06.10: сверх 10 000 CROWN — +1% к золоту Рынка/Ратуши за каждую полную 1000 (11 000 → +1%, 25 000 → +15%),
// но не более +100% (110 000+ CROWN → ×2). CROWN_BONUS_PER_STEP=0 — бонус выключен.
const CROWN_BONUS_PER_STEP = Number(process.env.CROWN_BONUS_PER_STEP ?? 0.01);
const CROWN_BONUS_MAX = Number(process.env.CROWN_BONUS_MAX ?? 1);
/** Надбавка к золоту Рынка/Ратуши (доля, 0.01 = +1%) за CROWN сверх полной растопки. */
export function crownGoldBonus(player) {
  if (!(CROWN_BONUS_PER_STEP > 0) || crownThawPct(player) < 1) return 0;
  const extra = crownHoldBalance(player) - CROWN_THAW_FULL;
  return Math.min(CROWN_BONUS_MAX, Math.max(0, Math.floor(extra / CROWN_THAW_STEP)) * CROWN_BONUS_PER_STEP);
}
/** Растоплено ли золото полностью (10 000+ CROWN). */
export function crownThawActive(player, buildings) {
  return crownThawPct(player) >= 1;
}
/** Множитель золота Рынка/Ратуши: 1 — заморозки нет, 0 — заморожено, между — частично. */
export function goldThawMult(player, buildings, isNewbie) {
  if (!GOLD_FREEZE_EVENT || isNewbie) return 1 + crownGoldBonus(player);
  const pct = crownThawPct(player);
  return pct >= 1 ? 1 + crownGoldBonus(player) : pct;
}

/** Заморожена ли добыча золота Рынка/Ратуши у этого игрока прямо сейчас. */
export function isGoldFrozen(player, buildings) {
  if (!GOLD_FREEZE_EVENT) return false;
  if (isNewbiePlayer(player, buildings)) return false; // новичков не касается
  // Олег 2026-09-07 «не размораживай золото никому»: держатели «монеты CROWN»
  // БОЛЬШЕ НЕ растапливают золото — заморозка держится у всех не-новичков.
  if (crownThawPct(player) > 0) return false;   // Олег 28.09: держит ≥1000 CROWN → хотя бы частично растоплено
  return true;
}

// Типы зданий, чью золото-добычу морозит событие.
export const GOLD_FROZEN_BUILDING_TYPES = ['market', 'townhall'];

// ── Phase 2 + Phase 3C helpers ─────────────────────────────────────────

function _ageDays(player) {
  const createdAt = Math.max(Number(player?.createdAt || player?.created_at || 0), Number(player?.newWorldAt) || 0); // «Новый мир» 12.12
  return createdAt > 0 ? (Date.now() / 1000 - createdAt) / 86400 : 9999;
}

// Sum completed deposits. Prefer denormalised totalDeposited (fast path);
// fall back to scanning walletHistory for legacy/imported accounts.
//
// 2026-05-20 IMPORTANT: must include `pack_purchase` in the fallback. Pack
// purchases burn real TON (same as a deposit) and the player has clearly
// paid into the system. Without this, players who bought only packs ended
// up with freeMult=0.5 (50% throttle) despite spending real money — see
// 1657473399 ticket / 230 broken accounts backfilled via SQL migration on
// 2026-05-20. Also note that legacy processed_deposits with type='pack'
// never made it into walletHistory at all, so the denormalised
// player.totalDeposited field is now the source of truth for those.
function _totalDeposited(player) {
  let dep = Number(player?.totalDeposited || 0);
  if (dep === 0 && Array.isArray(player?.walletHistory)) {
    for (const w of player.walletHistory) {
      if (!w || w.status !== 'completed') continue;
      if (w.type === 'deposit' || w.type === 'pack_purchase') {
        dep += Number(w.amount || 0);
      }
    }
  }
  return dep;
}

function _maxShareForBucket(isNewbie) {
  if (isNewbie) {
    const v = Number(process.env.EMISSION_POOL_NEWBIE_MAX_SHARE);
    if (Number.isFinite(v) && v > 0 && v <= 1) return v;
    return 0.10; // 10% default cap inside newbie bucket
  }
  const v = Number(process.env.EMISSION_POOL_MAIN_MAX_SHARE);
  if (Number.isFinite(v) && v > 0 && v <= 1) return v;
  return 0.05; // 5% default cap inside main bucket (cosmetic for now)
}

// Phase 3C: free players (deposit < MIN_DEPOSIT_TON) get full rate during
// a grace window, then drop to FREE_RATE_AFTER_GRACE. Ratio applied as a
// post-cap multiplier — the freed portion of the pool simply doesn't get
// emitted (deflationary, safer than redistributing).
//
// 2026-05-20 defaults changed (also reflected in env on prod/stage):
//   - grace 7d → 0d (no honeymoon, same rule from day 1, prevents the
//     surprise "rate cliff" complaints we got on day 8)
//   - throttle 0.10 → 0.50 (2x gap payer/freebie instead of 10x; players
//     who invest into reinvest yard see their effort actually pay off)
function _freeRateMultiplier(player) {
  const minDeposit = Number(process.env.EMISSION_POOL_MIN_DEPOSIT_TON);
  const minDep = Number.isFinite(minDeposit) && minDeposit >= 0 ? minDeposit : 0.5;

  const dep = _totalDeposited(player);
  if (dep >= minDep) return 1; // paid → full rate

  const graceRaw = Number(process.env.EMISSION_POOL_FREE_GRACE_DAYS);
  const graceDays = Number.isFinite(graceRaw) && graceRaw >= 0 ? graceRaw : 0;
  if (graceDays > 0 && _ageDays(player) <= graceDays) return 1; // still in grace

  const afterRaw = Number(process.env.EMISSION_POOL_FREE_RATE_AFTER_GRACE);
  const afterMult = Number.isFinite(afterRaw) && afterRaw >= 0 && afterRaw <= 1
    ? afterRaw
    : 0.50;
  return afterMult;
}

// ── Player weight computation ──────────────────────────────────────────
//
// Hybrid model (decision A=A3 in the rollout plan):
//   weight[res] = production_per_min(res) * all_multipliers
//                 + boughtPoints[res] * WEIGHT_PER_POINT[res]
//
// "production_per_min" matches the loop in calculatePendingResources so
// the share calculation stays consistent with what players see in the
// UI's "+X/min" indicator.

function _computeBaseProductionWeight(buildings, researchBonuses = {}, heroBonuses = {}, clanBonuses = {}, playerBoosts = {}) {
  const result = { gold: 0, food: 0, wood: 0, ore: 0 };
  if (!Array.isArray(buildings) || buildings.length === 0) return result;

  const merged = { ...researchBonuses };
  for (const src of [heroBonuses, clanBonuses]) {
    for (const [k, v] of Object.entries(src || {})) {
      merged[k] = (merged[k] || 0) + v;
    }
  }
  const allProdBonus = (merged.all_production_pct || 0) / 100;
  const resBonusKeys = {
    gold: ['gold_production_pct', 'gold_per_worker_pct', 'gold_speed_pct'],
    food: ['food_production_pct', 'food_per_worker_pct', 'food_speed_pct'],
    wood: ['wood_production_pct', 'wood_per_worker_pct', 'wood_speed_pct'],
    ore:  ['ore_production_pct',  'ore_per_worker_pct',  'ore_speed_pct'],
  };

  let globalMult = 1;
  const now = Math.floor(Date.now() / 1000);
  const { productionBoost, permanentProductionBoost, damagePenalty } = playerBoosts;
  if (permanentProductionBoost && permanentProductionBoost.multiplier > 1) {
    globalMult *= permanentProductionBoost.multiplier;
  }
  if (productionBoost && productionBoost.multiplier > 1 && productionBoost.expiresAt > now) {
    globalMult *= productionBoost.multiplier;
  }
  if (damagePenalty > 0) {
    globalMult *= (1 - damagePenalty / 100);
  }

  const bonus = getTownhallBonus(buildings);
  for (const b of buildings) {
    const prod = getBuildingProduction(b, bonus);
    for (const res of RESOURCES) {
      let mult = 1 + allProdBonus;
      for (const k of resBonusKeys[res] || []) {
        if (merged[k]) mult += merged[k] / 100;
      }
      result[res] += (prod[res] || 0) * mult;
    }
  }
  for (const res of RESOURCES) {
    result[res] *= globalMult;
  }
  return result;
}

export function computePlayerWeight(player, buildings, researchBonuses = {}, heroBonuses = {}, clanBonuses = {}, playerBoosts = {}) {
  const base = _computeBaseProductionWeight(buildings, researchBonuses, heroBonuses, clanBonuses, playerBoosts);
  const bought = (player && player.boughtPoints) || {};
  const out = {};
  for (const res of RESOURCES) {
    const points = Math.max(0, Number(bought[res] || 0));
    out[res] = +(base[res] + points * _weightPerPoint(res)).toFixed(4);
  }
  return out;
}

// ── Total weights cache ────────────────────────────────────────────────
//
// Recomputing total weight for ~5k players on every player tick would
// be wasteful. We cache the aggregate in module memory with TTL. The
// cache is invalidated explicitly when a building is upgraded / created
// / destroyed, when a new player is created, when a reinvestment point
// is bought, and when an env flag changes.

let _totalWeightsCache = null;
let _totalWeightsCacheAt = 0;
// 2026-05-14: bumped from 30s to 5min because the recompute is now heavier
// (full bonus stack per player, see _recomputeTotalWeights). 5 min is fine
// because the share is only used for "+X/min" rate display and pending
// resource accrual — players don't notice 5-min staleness in their
// per-minute rate. Cache is also explicitly invalidated on building
// upgrade / reinvest / new player so structural changes propagate fast.
const TOTAL_WEIGHTS_TTL_MS = 5 * 60_000;

// 2026-05-14: optional safety multiplier on top of total weights. Use as
// a quick-tune knob if monitoring shows actual emission drifts above the
// pool size. Setting it to 1.5 reduces every player's share by ~33%
// (because their weight is divided by 1.5×total). Default 1.0 = no
// correction; the math should be self-consistent without it now that
// _recomputeTotalWeights uses full bonuses.
function _totalWeightSafetyMult() {
  const v = Number(process.env.EMISSION_POOL_TOTAL_BONUS_MULT);
  if (!Number.isFinite(v) || v < 0.5 || v > 5) return 1;
  return v;
}

export function invalidateTotalWeightsCache(reason = '') {
  _totalWeightsCache = null;
  _totalWeightsCacheAt = 0;
  if (reason && process.env.EMISSION_POOL_DEBUG === 'true') {
    console.log(`[emission-pool] total weights cache invalidated: ${reason}`);
  }
}

function _isRealPlayerId(id) {
  if (!id) return false;
  const s = String(id);
  return !s.startsWith('SYSTEM') && !s.startsWith('npc_') && !s.startsWith('bot_') && !s.startsWith('demo_');
}

// 2026-05-14: bulk-load clan bonuses once instead of per-player db.getClan.
// Returns a Map<clanId, mergedClanBonuses>.
function _bulkClanBonuses() {
  const out = new Map();
  let clans = [];
  try { clans = db.getAllClans ? db.getAllClans() : []; } catch { clans = []; }
  for (const clan of clans) {
    if (!clan || !clan.id) continue;
    const levelBonuses = CLAN_LEVEL_BONUSES[clan.level] || {};
    const researchBonuses = getClanResearchBonuses(clan.research || {});
    const merged = { ...levelBonuses };
    for (const [k, v] of Object.entries(researchBonuses)) {
      merged[k] = (merged[k] || 0) + v;
    }
    out.set(clan.id, merged);
  }
  return out;
}

// Compute a single player's full weight using all available bonuses
// (research + heroes + artifacts + clan + boosts). Used both for the
// global aggregate AND for the player's own share — they MUST use the
// same formula for the share to sum to ~1.0 across all players.
//
// Without this consistency, the share calculation would be inflated by
// the average bonus multiplier (1.5-2× on prod), causing emission to
// exceed the daily pool by the same factor — exactly the bug that hit
// May 7 2026 when the pool was first enabled.
function _computePlayerFullWeight(player, buildings, clanBonusesMap) {
  const research = player.research || {};
  let researchBonuses = {};
  try { researchBonuses = getResearchBonuses(research); } catch { researchBonuses = {}; }

  let heroBonuses = {};
  try {
    heroBonuses = getHeroBonuses(player.heroes || {}, {
      artifactInventory: player.artifactInventory || [],
      researchBonuses,
    });
  } catch { heroBonuses = {}; }

  const clanId = player.clanId;
  const clanBonuses = (clanId && clanBonusesMap.get(clanId)) || {};

  // playerBoosts: include permanent production boost and (optionally)
  // active short-term boost. Damage penalty is intentionally left out
  // here because the aggregate is computed once every 5 min and a
  // building's HP can change frequently — this is a reasonable
  // approximation that keeps the global aggregate stable.
  const playerBoosts = {
    permanentProductionBoost: player.permanentProductionBoost || null,
    productionBoost: player.productionBoost || null,
    damagePenalty: 0,
  };

  const base = _computeBaseProductionWeight(
    buildings,
    researchBonuses,
    heroBonuses,
    clanBonuses,
    playerBoosts,
  );

  const bought = player.boughtPoints || {};
  const out = { gold: 0, food: 0, wood: 0, ore: 0 };
  for (const r of RESOURCES) {
    out[r] = base[r] + Math.max(0, Number(bought[r] || 0)) * _weightPerPoint(r);
  }
  return out;
}

function _recomputeTotalWeights() {
  const t0 = Date.now();
  // Group buildings by playerId once to avoid per-player O(N) filters.
  const buildingsByPlayer = new Map();
  try {
    const allBuildings = db.getAllBuildings ? db.getAllBuildings() : [];
    for (const b of allBuildings) {
      if (!buildingsByPlayer.has(b.playerId)) buildingsByPlayer.set(b.playerId, []);
      buildingsByPlayer.get(b.playerId).push(b);
    }
  } catch {
    /* db not initialized yet; return zeros */
  }

  // Bulk-load clan bonuses once (5-100 clans, very cheap) so per-player
  // weight only does in-memory lookups.
  const clanBonusesMap = _bulkClanBonuses();

  const main   = { gold: 0, food: 0, wood: 0, ore: 0 };
  const newbie = { gold: 0, food: 0, wood: 0, ore: 0 };
  let mainCount = 0;
  let newbieCount = 0;

  let players = [];
  try { players = db.getAllPlayers ? db.getAllPlayers() : []; } catch { players = []; }

  // 2026-05-19 Phase 3D: optionally weight each player's contribution to
  // the total by their freeMult. Without this, a long-tail of free
  // farmers keeps the denominator huge and the pool underutilised:
  // freebies get 10% rate (Phase 3C), but their full weight still sits
  // in totalW, so paying players' shares stay tiny. With the flag on,
  // totalW shrinks proportionally, paying players' shares grow, and the
  // pool gets used to ~100% again — concentrating emission on payers.
  const weightByPaid = String(process.env.EMISSION_POOL_WEIGHT_BY_PAID || '').toLowerCase() === 'true';

  for (const p of players) {
    if (!_isRealPlayerId(p.id || p.telegramId)) continue;
    if (p.demo) continue;
    const builds = buildingsByPlayer.get(p.id || p.telegramId) || [];
    if (!builds.length) continue;

    const w = _computePlayerFullWeight(p, builds, clanBonusesMap);

    const isNewbie = isNewbiePlayer(p, builds);
    const target = isNewbie ? newbie : main;
    const effMult = weightByPaid ? _freeRateMultiplier(p) : 1;
    for (const r of RESOURCES) target[r] += w[r] * effMult;
    if (isNewbie) newbieCount++; else mainCount++;
  }

  // Apply safety multiplier (defaults to 1.0 — no-op).
  const mult = _totalWeightSafetyMult();
  if (mult !== 1) {
    for (const r of RESOURCES) {
      main[r] *= mult;
      newbie[r] *= mult;
    }
  }

  const elapsedMs = Date.now() - t0;
  if (process.env.EMISSION_POOL_DEBUG === 'true' || elapsedMs > 300) {
    console.log(`[emission-pool] total weights recomputed in ${elapsedMs}ms (main=${mainCount}, newbie=${newbieCount}, safetyMult=${mult})`);
  }

  return { main, newbie, mainCount, newbieCount, computedAt: Date.now(), elapsedMs };
}

export function getTotalWeights() {
  const now = Date.now();
  if (_totalWeightsCache && (now - _totalWeightsCacheAt) < TOTAL_WEIGHTS_TTL_MS) {
    return _totalWeightsCache;
  }
  _totalWeightsCache = _recomputeTotalWeights();
  _totalWeightsCacheAt = now;
  return _totalWeightsCache;
}

// 2026-05-14: optional background refresh so the first user request after
// a TTL expiry doesn't pay the recompute cost. Spawns a single setInterval
// at the configured cadence (default = TTL minus a small safety margin).
// Safe to call multiple times — guarded by a module-level flag.
let _bgSnapshotTimer = null;
export function ensureTotalWeightsSnapshotJob() {
  if (_bgSnapshotTimer) return;
  if (!isEmissionPoolEnabled() && !isEmissionPoolLogOnly()) return;
  const intervalMs = Math.max(60_000, TOTAL_WEIGHTS_TTL_MS - 30_000);
  _bgSnapshotTimer = setInterval(() => {
    try {
      _totalWeightsCache = _recomputeTotalWeights();
      _totalWeightsCacheAt = Date.now();
    } catch (e) {
      console.error('[emission-pool] snapshot job error:', e.message);
    }
  }, intervalMs);
  if (typeof _bgSnapshotTimer.unref === 'function') _bgSnapshotTimer.unref();
  console.log(`[emission-pool] background snapshot job scheduled every ${intervalMs / 1000}s`);
}

// ── Per-player share & rate ────────────────────────────────────────────

// Newbie flat starter rate WITH production bonuses applied (Oleg 2026-08-29):
// so an invested newbie's artifacts/research/clan production % actually boost
// their guaranteed starter income too (was flat, ignored all bonuses).
const NEWBIE_FLAT_CUT = _envNum('NEWBIE_FLAT_CUT', 0.1); // Олег 12.12.2026: добыча в 10 раз меньше
function _boostedNewbieRate(researchBonuses = {}, heroBonuses = {}, clanBonuses = {}) {
  const merged = { ...researchBonuses };
  for (const src of [heroBonuses, clanBonuses]) {
    for (const [k, v] of Object.entries(src || {})) merged[k] = (merged[k] || 0) + v;
  }
  const allProdBonus = (merged.all_production_pct || 0) / 100;
  const resKeys = {
    gold: ['gold_production_pct', 'gold_per_worker_pct', 'gold_speed_pct'],
    food: ['food_production_pct', 'food_per_worker_pct', 'food_speed_pct'],
    wood: ['wood_production_pct', 'wood_per_worker_pct', 'wood_speed_pct'],
    ore:  ['ore_production_pct',  'ore_per_worker_pct',  'ore_speed_pct'],
  };
  const out = {};
  for (const r of RESOURCES) {
    let mult = 1 + allProdBonus;
    for (const k of (resKeys[r] || [])) mult += (merged[k] || 0) / 100;
    out[r] = +(Number(NEWBIE_START_RATE[r] || 0) * NEWBIE_FLAT_CUT * mult).toFixed(6);
  }
  return out;
}

export function buildEconomyContext({ player, buildings, researchBonuses = {}, heroBonuses = {}, clanBonuses = {}, playerBoosts = {} }) {
  const enabled = isEmissionPoolEnabled();
  const logOnly = isEmissionPoolLogOnly();

  // 🏭 Олег (голос 2026-08-26): «от пула ОТКАЗАТЬСЯ, пересчитать добычу так,
  // будто пула нет». Пул выключен → добыча считается НАПРЯМУЮ по зданиям в
  // calculatePendingResources (классический режим), и прокачка предприятия
  // хорошо влияет на прибыль (game.js getCumulativeProductionMult, ×2/уровень).
  // Пул больше НЕ начисляет. Единственное, что сохраняем в обход зданий —
  // гарантированный флэт-старт НОВИЧКА (иначе доход первых дней рухнул бы в
  // десятки раз: пул раньше выдавал новичку фикс. доход мимо зданий).
  // LOG_ONLY (если включён) продолжает писать телеметрию эмиссии.
  if (!enabled) {
    const isNewbie = isNewbiePlayer(player, buildings);
    return {
      enabled: false,
      logOnly,
      isNewbie,
      // ❄️ Заморозка золота Рынка/Ратуши (см. isGoldFrozen). Новичков не касается.
      goldFrozen: goldThawMult(player, buildings, isNewbie) <= 0, // Олег 28.09: частичная растопка по CROWN (см. goldThawMult)
      goldThawMult: goldThawMult(player, buildings, isNewbie),
      // Классический режим: флэт-доход только новичкам, остальным — по зданиям.
      // Олег 12.12: паёк новичка отменён — доход только от построенных зданий.
      // Олег 12.12 (позже): «режь добычу в 10 раз всем» — стартовый доход остаётся, но в 10 раз меньше (NEWBIE_FLAT_CUT).
      // INCOME-1312 (Олег 13.12.2026): стартовый доход у всех живых игроков, плюсом к зданиям; на Ратуше 4 и после 14 дней не пропадает.
      newbieFlat: (player && !player.isBot && !/^(bot_|npc_|mmk_|SYSTEM)/.test(String(player.telegramId ?? player.id ?? ''))) ? _boostedNewbieRate(researchBonuses, heroBonuses, clanBonuses) : null,
      weights: null,
      pool: null,
      totals: null,
      ratePerMin: { gold: 0, food: 0, wood: 0, ore: 0 },
      myShare: { gold: 0, food: 0, wood: 0, ore: 0 },
    };
  }

  const isNewbie = isNewbiePlayer(player, buildings);
  const myWeight = computePlayerWeight(player, buildings, researchBonuses, heroBonuses, clanBonuses, playerBoosts);
  const pool = getDailyPool();
  const totals = getTotalWeights();
  const target = isNewbie ? totals.newbie : totals.main;
  const targetPool = isNewbie ? pool.newbie : pool.main;

  // Phase 2: cap each player's share inside their bucket. Defends against
  // a single weighty player (esp. in newbie bucket where total weight is
  // small) eating most of the pool. Excess simply isn't emitted — that's
  // fine, deflationary side-effect is safer than redistributing.
  // Phase 3C: free-rate multiplier on top of the share-based rate. After
  // a grace period, accounts without a meaningful deposit get a fraction
  // of the pool rate. Closes the "non-paying farmers eat 10% of all
  // emission" hole the audit found on prod.
  const maxShare = _maxShareForBucket(isNewbie);
  const freeMult = _freeRateMultiplier(player);

  // "Откуп пула" (owner 2026-08-06): the owner absorbs a slice of the MAIN pool,
  // so every established non-owner player's rate is scaled down by that slice.
  const absorbPct = ownerAbsorbPct();
  const isOwnerAcct = String(player?.id ?? player?.telegramId ?? '') === OWNER_ACCOUNT_ID;
  const absorbMult = (!isNewbie && !isOwnerAcct && absorbPct > 0) ? (1 - absorbPct) : 1;

  const ratePerMin = { gold: 0, food: 0, wood: 0, ore: 0 };
  const myShare = { gold: 0, food: 0, wood: 0, ore: 0 };
  for (const r of RESOURCES) {
    const totalW = Math.max(0, Number(target[r] || 0));
    const myW = Math.max(0, Number(myWeight[r] || 0));
    let rawShare = 0;
    if (totalW > 0 && targetPool[r] > 0) {
      rawShare = myW / totalW;
    } else if (targetPool[r] > 0 && myW > 0) {
      // Edge case: this player is the only one with weight in their
      // bucket. Give them the entire bucket (still capped below).
      rawShare = 1;
    }
    const cappedShare = Math.min(rawShare, maxShare);
    myShare[r] = cappedShare;
    ratePerMin[r] = (targetPool[r] / 1440) * cappedShare * freeMult * absorbMult;
  }

  const thScale = getThPenaltyScale(buildings);
  const graceMult = getGraceMult();
  const penaltyMult = thScale * graceMult;
  const garrisonRaw = getGarrisonMult(buildings, player?.troops || null);
  const garrisonPenaltyPart = 1 - garrisonRaw;
  const effectiveGarrisonMult = 1 - garrisonPenaltyPart * penaltyMult;
  for (const r of RESOURCES) {
    ratePerMin[r] = +(ratePerMin[r] * effectiveGarrisonMult).toFixed(6);
  }

  // Owner 2026-08-05 (Oleg spec #12): newbies bypass the pool entirely and get a
  // FLAT guaranteed starter income. Overrides the share-based rate + penalties so
  // the start is predictable. They fall into the shared pool automatically once
  // isNewbiePlayer() flips false (age >= 14d OR townhall >= 4).
  if (isNewbie) {
    { const _nr = _boostedNewbieRate(researchBonuses, heroBonuses, clanBonuses); for (const r of RESOURCES) ratePerMin[r] = _nr[r]; }
  }

  // 2026-05-23 (Кристина/Дрон/all newbie-pool confusion tickets): players
  // can't tell which pool they're in or why. Expose the deciding fields
  // explicitly so the client can render "you're in main pool because TH4
  // (threshold: <TH4 and <14d old)" without guessing.
  const ageDaysPlayer = _ageDays(player);
  const thLevelPlayer = _getThLevel(buildings);
  const newbieAgeThr  = 14; // owner 2026-08-05: match isNewbiePlayer (age<14 & th<4)
  const newbieThThr   = 4;

  return {
    enabled,
    logOnly,
    isNewbie,
    // ❄️ Заморозка золота Рынка/Ратуши (см. isGoldFrozen). Новичков не касается.
    goldFrozen: goldThawMult(player, buildings, isNewbie) <= 0, // Олег 28.09: частичная растопка по CROWN (см. goldThawMult)
    goldThawMult: goldThawMult(player, buildings, isNewbie),
    weights: myWeight,
    ratePerMin,
    myShare,
    pool,
    totals,
    // Player-facing context so the UI can render a real explainer:
    //   "You are in the MAIN pool. Newbie pool requires age < 14d AND
    //    townhall < 4. You: 22d, TH3 → main pool."
    poolContext: {
      ageDays: +ageDaysPlayer.toFixed(1),
      thLevel: thLevelPlayer,
      newbieMaxAgeDays: newbieAgeThr,
      newbieMaxThLevel: newbieThThr,
      qualifyAge: ageDaysPlayer < newbieAgeThr,
      qualifyTh:  thLevelPlayer < newbieThThr,
    },
    // Diagnostics for admin / debug panel — not used by gameplay.
    rebalance: {
      maxShare,
      freeMult,
      isPaid: _totalDeposited(player) >= (Number(process.env.EMISSION_POOL_MIN_DEPOSIT_TON) || 0.5),
      ageDays: _ageDays(player),
    },
  };
}

export function getPlayerShareInfo({ player, buildings, researchBonuses = {}, heroBonuses = {}, clanBonuses = {}, playerBoosts = {} }) {
  const ec = buildEconomyContext({ player, buildings, researchBonuses, heroBonuses, clanBonuses, playerBoosts });
  if (!ec) {
    // Pool feature not flipped; return informative summary anyway so the
    // UI can preview "what your share would be" with debug=true.
    const myWeight = computePlayerWeight(player, buildings, researchBonuses, heroBonuses, clanBonuses, playerBoosts);
    const pool = getDailyPool();
    const totals = getTotalWeights();
    const isNewbie = isNewbiePlayer(player, buildings);
    return {
      enabled: false,
      logOnly: false,
      isNewbie,
      weights: myWeight,
      pool,
      totals,
      ratePerMin: { gold: 0, food: 0, wood: 0, ore: 0 },
      myShare: { gold: 0, food: 0, wood: 0, ore: 0 },
    };
  }
  return ec;
}

// ── Phase 0 / Phase 2 emission logger ──────────────────────────────────
//
// The implementation now lives in `server/emission-log.js` to avoid a
// circular import (economy-cap → game → economy-cap). We re-export here
// so existing callers and the admin endpoint don't need to change.

export const recordEmissionLog        = _recordEmissionLog;
export const ensureEmissionLogFlusher = _ensureEmissionLogFlusher;
export const flushEmissionLogNow      = _flushEmissionLogNow;
export const getEmissionLogSnapshot   = _getEmissionLogSnapshot;
