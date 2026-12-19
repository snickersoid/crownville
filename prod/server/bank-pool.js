// Central "City Bank" pool. Every taxed resource movement (PVP loot, withdrawals,
// standing-lot carry, ...) is routed here via routeToBank() and split three ways:
//   40% -> Yield Fund   (backs deposit interest; interest is PAID FROM this, never minted)
//   35% -> King         (reigning king's granary for resources / kingTon ledger for TON)
//   25% -> Platform     (our revenue share)
// This is a pure sink layer: it only ever RECEIVES from taxes and PAYS OUT deposit
// interest bounded by the fund, so it can never mint resources or go negative.
// (Owner-approved 2026-07-20, "Variant 2" balanced package.)
import db from './db.js';

const POOL_KEY = 'bankPool';
const ALL = ['gold', 'food', 'wood', 'ore', 'tons'];

export const BANK_SPLIT = { yield: 0.40, king: 0.35, platform: 0.25 };
// 2026-07-25 (Oleg, co-founder): withdraw tax RESTORED at 10%. It was removed 2026-07-21 on
// player complaints that it ate bank-deposit yield — but that conflated two actions. This tax is
// on WALLET cash-out (real TON leaving the game), NOT on withdrawing a bank deposit back into the
// in-game balance, so pure bank investors are unaffected; only players exiting with TON pay it
// ("if you sold something and have something to withdraw, pay the tax"). 40% of it feeds
// yieldFund.tons, which is now the source that pays TON deposit interest. Newcomers (<3d) exempt.
export const BANK_TAX = { pvpLoot: 0.15, withdraw: 0.10, standingLotDaily: 0.03 };
export const BANK_NEWCOMER_SEC = 3 * 86400; // first 3 days tax-free

// Yield-fund level (per resource) at/above which deposits pay their FULL rate.
// Below it, the accrual rate scales down linearly (0..1). Tunable via settings
// key 'bankHealthTarget'. Interest is additionally hard-capped by the fund at
// payout time, so these numbers only smooth the curve — they cannot overpay.
const DEFAULT_HEALTH_TARGET = { gold: 50000, food: 10000, wood: 10000, ore: 10000, tons: 20 };

const emptyBuckets = () => ({ gold: 0, food: 0, wood: 0, ore: 0, tons: 0 });

function blankPool() {
  return {
    yieldFund: emptyBuckets(),   // funds deposit interest
    kingGranary: emptyBuckets(), // reigning king's in-game resource pool (tons tracked in kingTon)
    kingTon: 0,                  // king's TON share (in-game ledger; settle on-chain separately)
    platform: emptyBuckets(),    // our revenue share
    lifetime: emptyBuckets(),    // total ever routed (audit)
    updatedAt: 0,
  };
}

export function getBankPool() {
  const p = db.getSetting(POOL_KEY);
  if (!p) { const b = blankPool(); db.setSetting(POOL_KEY, b); return b; }
  const base = blankPool();
  return {
    ...base,
    ...p,
    yieldFund: { ...base.yieldFund, ...(p.yieldFund || {}) },
    kingGranary: { ...base.kingGranary, ...(p.kingGranary || {}) },
    platform: { ...base.platform, ...(p.platform || {}) },
    lifetime: { ...base.lifetime, ...(p.lifetime || {}) },
    kingTon: +(p.kingTon || 0),
  };
}

function savePool(p) {
  p.updatedAt = Math.floor(Date.now() / 1000);
  db.setSetting(POOL_KEY, p);
}

const dp = (n, res) => (res === 'tons' ? +Number(n).toFixed(4) : +Number(n).toFixed(1));

/**
 * Route a taxed amount of one resource into the bank, split 40/35/25.
 * resource: 'gold' | 'food' | 'wood' | 'ore' | 'tons'. Returns the split, or null.
 */
export function routeToBank(resource, amount, source = '') {
  const amt = Number(amount) || 0;
  if (!ALL.includes(resource) || amt <= 0) return null;
  const pool = getBankPool();
  const y = amt * BANK_SPLIT.yield;
  const k = amt * BANK_SPLIT.king;
  const pl = amt * BANK_SPLIT.platform;
  pool.yieldFund[resource] = dp((pool.yieldFund[resource] || 0) + y, resource);
  if (resource === 'tons') pool.kingTon = +((pool.kingTon || 0) + k).toFixed(4);
  else pool.kingGranary[resource] = dp((pool.kingGranary[resource] || 0) + k, resource);
  pool.platform[resource] = dp((pool.platform[resource] || 0) + pl, resource);
  pool.lifetime[resource] = dp((pool.lifetime[resource] || 0) + amt, resource);
  savePool(pool);
  return { yield: y, king: k, platform: pl };
}

/** Pay interest for a deposit FROM the yield fund, capped by what the fund holds. Never mints. */
export function drawInterestFromFund(resource, desired) {
  const want = Number(desired) || 0;
  const res = resource === 'tons' ? 'tons' : resource;
  if (want <= 0 || !ALL.includes(res)) return 0;
  const pool = getBankPool();
  const avail = pool.yieldFund[res] || 0;
  const paid = Math.min(want, avail);
  if (paid <= 0) return 0;
  pool.yieldFund[res] = dp(avail - paid, res);
  savePool(pool);
  return res === 'tons' ? +paid.toFixed(4) : +paid.toFixed(1);
}

/** 0..1 rate multiplier reflecting how full the yield fund is for that resource. */
export function fundHealth(resource) {
  const res = resource === 'tons' ? 'tons' : resource;
  const targets = db.getSetting('bankHealthTarget') || DEFAULT_HEALTH_TARGET;
  const target = targets[res] || DEFAULT_HEALTH_TARGET[res] || 1;
  const pool = getBankPool();
  return Math.max(0, Math.min(1, (pool.yieldFund[res] || 0) / target));
}

export function isNewcomer(player) {
  if (!player) return false;
  const now = Math.floor(Date.now() / 1000);
  return now - (player.createdAt || 0) < BANK_NEWCOMER_SEC;
}

/** King's in-game treasury view (resources from granary + TON from ledger). */
export function getKingGranary() {
  const p = getBankPool();
  return { ...p.kingGranary, tons: p.kingTon };
}

// Standing-lot carry: every active market sell-order pays a small daily fee on its
// escrowed resource into the bank (discourages parking resources in dead lots forever).
// Accrues continuously (≈2%/day), floored so a lot never fully drains from carry alone.
// Taxed resource = the sell side of the pair (food_gold->food, gold_ton->gold, ...).
const CARRY_RES = new Set(['gold', 'food', 'wood', 'ore']);
export function tickStandingLotCarry() {
  let orders;
  try { orders = (db.getAllOrders() || []).filter(o => o.status === 'active' && o.kind !== 'item'); }
  catch (e) { console.error('[bank] carry tick error:', e.message); return 0; }
  if (!orders || !orders.length) return 0;
  const now = Math.floor(Date.now() / 1000);
  let taxedOrders = 0;
  for (const o of orders) {
    const resource = String(o.pair || '').split('_')[0];
    if (!CARRY_RES.has(resource)) continue;
    const amt = Number(o.amount) || 0;
    if (amt < 2) continue;
    const seller = db.getPlayer(o.playerId);
    if (isNewcomer(seller)) continue;
    const since = o.carryAt || o.createdAt || now;
    const elapsed = now - since;
    if (elapsed < 3600) continue; // accrue at most hourly
    const days = elapsed / 86400;
    let tax = Math.floor(amt * BANK_TAX.standingLotDaily * days);
    const maxTax = Math.floor(amt) - 1; // never drain the lot below 1 via carry
    if (maxTax < 1) continue;
    if (tax < 1) continue; // let it accrue until worth >= 1 unit (carryAt not advanced)
    if (tax > maxTax) tax = maxTax;
    db.updateOrder(o.id, { amount: +(amt - tax).toFixed(1), carryAt: now });
    routeToBank(resource, tax, 'standing_lot');
    taxedOrders++;
  }
  return taxedOrders;
}

// Owner funds the TON yield fund with REAL TON (we can't mint TON): a deposit to the game
// wallet with the comment "BANKFUND" lands here (see deposit.js), backing TON deposit interest.
export function addToTonYieldFund(amount) {
  const amt = Number(amount) || 0;
  if (amt <= 0) return 0;
  const pool = getBankPool();
  pool.yieldFund.tons = +((pool.yieldFund.tons || 0) + amt).toFixed(4);
  savePool(pool);
  return pool.yieldFund.tons;
}

/** Public-safe subset for the client (fund backing + health), hides platform/king detail. */
export function getBankPublic() {
  const p = getBankPool();
  return {
    yieldFund: p.yieldFund,
    health: { gold: fundHealth('gold'), food: fundHealth('food'), wood: fundHealth('wood'), ore: fundHealth('ore'), tons: fundHealth('tons') },
    kingGranary: getKingGranary(),
    updatedAt: p.updatedAt,
  };
}
