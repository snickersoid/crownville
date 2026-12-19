// Player action snapshot for cross-product verification (Basilisk event tasks
// + external partner integrations). Derives a compact, read-only view of what
// a player has DONE in Crownville from existing player/building data — no new
// storage, so it can never drift from the source of truth.
import db from './db.js';

// walletHistory entry types that are NOT a "purchase" (deposits, withdrawals,
// internal transfers, payouts, and resource-denominated burns). Everything
// else with a positive TON amount counts as a real TON spend.
const NON_PURCHASE_TYPES = new Set([
  'deposit', 'direct_deposit', 'withdraw',
  'referral_bonus', 'king_treasury_payout', 'ambassador_payout',
  'market_buy', 'market_sell', 'market_cancel_fee',
  'clan_donate', 'clan_receive', 'bank_deposit', 'reinvest_burn',
]);

export function getPlayerActionStatus(telegramId) {
  const id = String(telegramId);
  const player = db.getPlayer(id);
  if (!player) return { exists: false };

  const buildings = db.getPlayerBuildings(id) || [];
  const townhall = buildings.find(b => b.type === 'townhall');

  let depositTotalTon = 0, depositCount = 0, purchaseCount = 0, tonSpentTotal = 0;
  for (const h of (player.walletHistory || [])) {
    if (h.status && h.status !== 'completed') continue;
    const amount = Number(h.amount || 0);
    if (h.type === 'deposit' || h.type === 'direct_deposit') {
      if (amount > 0) { depositTotalTon += amount; depositCount++; }
    } else if (!NON_PURCHASE_TYPES.has(h.type) && amount > 0) {
      tonSpentTotal += amount; purchaseCount++;
    }
  }

  return {
    exists: true,
    createdAt: player.createdAt || null,
    lastActiveAt: player.lastActiveAt || null,
    depositCount,
    depositTotalTon: +depositTotalTon.toFixed(6),
    townhallLevel: townhall?.level || 0,
    battlesTotal: player.battlesTotal || 0,
    buildingsCount: buildings.length,
    purchaseCount,
    tonSpentTotal: +tonSpentTotal.toFixed(6),
  };
}

// Evaluate one metric against a threshold. Shared by the partner API and the
// (future) Basilisk-side checks so the semantics stay identical everywhere.
export const ACTION_METRICS = ['account', 'deposit', 'townhall', 'battle', 'building', 'purchase'];

export function metricValue(status, metric) {
  switch (metric) {
    case 'account':  return status.exists ? 1 : 0;
    case 'deposit':  return Number(status.depositTotalTon || 0);
    case 'townhall': return Number(status.townhallLevel || 0);
    case 'battle':   return Number(status.battlesTotal || 0);
    case 'building': return Number(status.buildingsCount || 0);
    case 'purchase': return Number(status.purchaseCount || 0);
    default:         return 0;
  }
}
