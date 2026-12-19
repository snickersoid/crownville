import db from './db.js';

export const SYSTEM_PLAYER_ID = 'SYSTEM';

export function cleanupSystemMarket() {
  const allOrders = db.getAllOrders().filter(o => o.playerId === SYSTEM_PLAYER_ID && o.status === 'active');
  if (allOrders.length === 0) {
    console.log('[system-market] No active system orders to clean up');
    return;
  }
  for (const o of allOrders) {
    db.updateOrder(o.id, { status: 'cancelled', cancelledAt: Math.floor(Date.now() / 1000) });
  }
  console.log(`[system-market] Cancelled ${allOrders.length} system orders`);
}

export function isSystemPlayer(telegramId) {
  return telegramId === SYSTEM_PLAYER_ID;
}
