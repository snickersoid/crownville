import db from './db.js';
import { tt } from './_ticktimer.js';

const SYSTEM_ID = 'SYSTEM';
const FLUSH_INTERVAL_MS = 30_000;
let _dirty = false;

// ── Золотой пул квеста «Хранитель Сокровищ» (Oleg 2026-08-18) ────────────────
// Пещера Василиска показывает растущий золотой пул: старт 10 млн (то, что было),
// плюс 10% от ВСЕГО золота, что поступает в казну Дома (SYSTEM). Копим прирост
// в памяти и сбрасываем в настройку treasureGoldPool на общем 30-секундном
// флаше — чтобы не делать запись в БД на каждый creditSystem.
const TREASURE_GOLD_POOL_KEY = 'treasureGoldPool';
const TREASURE_GOLD_POOL_BASE = 10_000_000;
const TREASURE_GOLD_POOL_RATE = 0.10;
let _goldPoolPending = 0;

function flushTreasureGoldPool() {
  if (_goldPoolPending === 0) return;
  const cur = db.getSetting(TREASURE_GOLD_POOL_KEY);
  const base = (typeof cur === 'number' && cur >= TREASURE_GOLD_POOL_BASE)
    ? cur : TREASURE_GOLD_POOL_BASE;
  // Пул растёт на 10% входящего золота и СИММЕТРИЧНО тает на 10% исходящего
  // (Oleg 2026-08-20: «не должен только расти, должен и уменьшаться если оттуда
  // уносится»). Ниже базового значения не опускаем.
  const next = Math.max(TREASURE_GOLD_POOL_BASE, +(base + _goldPoolPending).toFixed(1));
  db.setSetting(TREASURE_GOLD_POOL_KEY, next);
  _goldPoolPending = 0;
}

function applyToMemory({ tons = 0, gold = 0, food = 0, wood = 0, ore = 0 } = {}) {
  const sys = db.getOrCreatePlayer(SYSTEM_ID);
  if (tons > 0) {
    sys.tons = +((sys.tons || 0) + tons).toFixed(4);
  }
  if (gold > 0 || food > 0 || wood > 0 || ore > 0) {
    const res = { ...(sys.resources || { gold: 0, food: 0, wood: 0, ore: 0 }) };
    if (gold > 0) res.gold = +((res.gold || 0) + gold).toFixed(1);
    if (food > 0) res.food = +((res.food || 0) + food).toFixed(1);
    if (wood > 0) res.wood = +((res.wood || 0) + wood).toFixed(1);
    if (ore > 0) res.ore = +((res.ore || 0) + ore).toFixed(1);
    sys.resources = res;
  }
  _dirty = true;
}

// ── AMM: доля реальной торговой комиссии → пул пары (Oleg 2026-08-25) ──────────
// Владелец: «почему АММ платит из бюджета Дома? он должен участвовать в реальных
// торгах и распределять прибыль ПО МЕРЕ ТОРГОВ, а не от балды». Здесь — единая
// точка сбора: каждая рыночная/биржевая/ММ комиссия, попавшая в казну по паре
// маркет-мейкера, откладывает свою quote-долю × AMM_LP_FEE_SHARE в пул ammFeePool.
// Оттуда amm.js распределяет накопленное между ЛП пропорционально ликвидности.
// (Держим список пар локально, чтобы не импортировать amm.js — иначе цикл импортов.)
const AMM_LP_FEE_SHARE = 0.5;
const AMM_PAIR_QUOTE = {
  gold_ton: 'tons', eggs_ton: 'tons',
  eggs_gold: 'gold', wood_gold: 'gold', food_gold: 'gold', ore_gold: 'gold',
};
// Кап пула на случай, если по паре временно нет ни одного ЛП (не копим бесконечно).
const AMM_POOL_CAP = { gold: 50_000_000, tons: 100 };
const _AMM_FEE_SRC = /market_fill|market_bid_fill|mm_fill|platform_fee_1pct/;
let _ammFeePending = {};

function recordAmmFeeFromCredit(source, tons, gold) {
  if (!source || !_AMM_FEE_SRC.test(source)) return;
  let pair = null;
  for (const p of Object.keys(AMM_PAIR_QUOTE)) { if (source.includes(p)) { pair = p; break; } }
  if (!pair) return;
  const amt = AMM_PAIR_QUOTE[pair] === 'tons' ? tons : gold;
  if (!(amt > 0)) return;
  _ammFeePending[pair] = (_ammFeePending[pair] || 0) + amt * AMM_LP_FEE_SHARE;
}

function flushAmmFeePool() {
  const keys = Object.keys(_ammFeePending);
  if (!keys.length) return;
  const pool = db.getSetting('ammFeePool') || {};
  for (const pair of keys) {
    const cap = AMM_POOL_CAP[AMM_PAIR_QUOTE[pair]] || Infinity;
    pool[pair] = +Math.min(cap, (pool[pair] || 0) + _ammFeePending[pair]).toFixed(8);
  }
  _ammFeePending = {};
  db.setSetting('ammFeePool', pool);
}

function flushSystemTreasury() {
  flushTreasureGoldPool();
  flushAmmFeePool();
  if (!_dirty) return;
  const sys = db.getPlayer(SYSTEM_ID);
  if (!sys) return;
  // Persist in-memory SYSTEM snapshot; avoids one PG write per train/upgrade.
  if (db.pool) {
    db.pool.query(
      'INSERT INTO players(id, data) VALUES($1, $2) ON CONFLICT(id) DO UPDATE SET data = $2',
      [SYSTEM_ID, JSON.stringify(sys)],
    ).catch((e) => console.error('[treasury] flush error:', e.message));
  }
  _dirty = false;
}

setInterval(() => tt('systemTreasuryFlush', flushSystemTreasury), FLUSH_INTERVAL_MS).unref();

/**
 * Credit resources and/or TON to the SYSTEM account (game treasury).
 * All in-game sinks should call this so the economy is trackable.
 */
export function creditSystem({ tons = 0, gold = 0, food = 0, wood = 0, ore = 0, eggs = 0, source = '' } = {}) {
  if (tons <= 0 && gold <= 0 && food <= 0 && wood <= 0 && ore <= 0 && eggs <= 0) return;
  applyToMemory({ tons, gold, food, wood, ore });
  // 10% от золота, поступающего в казну Дома, копится в золотой пул пещеры.
  if (gold > 0) _goldPoolPending += gold * TREASURE_GOLD_POOL_RATE;
  // Реальная торговая комиссия по паре ММ → доля в пул ЛП АММ (доход по мере торгов).
  recordAmmFeeFromCredit(source, tons, gold);
  // Яйца, поступающие в казну (SYSTEM.basiliskEggs + трекер treasuryEggPool).
  if (eggs > 0 && typeof db.addTreasuryEggs === 'function') {
    db.addTreasuryEggs(eggs, source || 'credit');
  }
}

/**
 * Debit resources and/or TON from the SYSTEM account (game treasury).
 * Used by house-banked games (crash/mines/plinko/ladder) to pay winners out
 * of the same treasury that collected their stakes — so net flow over time is
 * exactly the house edge (a sink). Balances are floored at 0: a transient
 * "house owes" is absorbed (the edge recovers it), and SYSTEM never goes
 * negative for other systems that may read it.
 */
export function debitSystem({ tons = 0, gold = 0, food = 0, wood = 0, ore = 0, eggs = 0, source = '' } = {}) {
  if (tons <= 0 && gold <= 0 && food <= 0 && wood <= 0 && ore <= 0 && eggs <= 0) return;
  const sys = db.getOrCreatePlayer(SYSTEM_ID);
  if (tons > 0) sys.tons = Math.max(0, +((sys.tons || 0) - tons).toFixed(4));
  if (gold > 0 || food > 0 || wood > 0 || ore > 0) {
    const res = { ...(sys.resources || { gold: 0, food: 0, wood: 0, ore: 0 }) };
    if (gold > 0) res.gold = Math.max(0, +((res.gold || 0) - gold).toFixed(1));
    if (food > 0) res.food = Math.max(0, +((res.food || 0) - food).toFixed(1));
    if (wood > 0) res.wood = Math.max(0, +((res.wood || 0) - wood).toFixed(1));
    if (ore > 0) res.ore = Math.max(0, +((res.ore || 0) - ore).toFixed(1));
    sys.resources = res;
  }
  // Золото уходит из казны — золотой пул пещеры тает симметрично (10%).
  if (gold > 0) _goldPoolPending -= gold * TREASURE_GOLD_POOL_RATE;
  // Яйца уходят из казны — уменьшаем SYSTEM.basiliskEggs + трекер treasuryEggPool.
  if (eggs > 0 && typeof db.removeTreasuryEggs === 'function') {
    db.removeTreasuryEggs(eggs, source || 'debit');
  }
  _dirty = true;
}

export function flushSystemTreasuryNow() {
  flushSystemTreasury();
}

// ── 1%-сбор площадки в казну игры (Oleg 2026-08-24) ─────────────────────────
// Владелец: «везде где есть оборот ТОН — сделки купли-продажи, аренды и т.д. —
// 1% от суммы сделки в казну игры, чтобы было на что создавать контент».
// Это ОТДЕЛЬНЫЙ от рыночной комиссии сбор (тег platform_fee_1pct), удерживается
// с выручки продавца/арендодателя. НЕ применять к тому, что продаёт сама игра
// (прокачки/герои/шоп/входные unlock-сборы — это уже деньги игры).
export const PLATFORM_FEE_RATE = 0.01;

// Считает 1% от суммы TON-сделки, зачисляет его в казну (SYSTEM) и ВОЗВРАЩАЕТ
// размер сбора, чтобы вызывающий вычел его из выручки получателя. gross ≤ 0 → 0.
export function takePlatformFeeTon(grossTon, source = '') {
  const g = Number(grossTon) || 0;
  if (g <= 0) return 0;
  const fee = +(g * PLATFORM_FEE_RATE).toFixed(4);
  if (fee <= 0) return 0;
  creditSystem({ tons: fee, source: `platform_fee_1pct ${source}`.trim() });
  return fee;
}
