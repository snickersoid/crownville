// Daily lot burn — owner request 2026-08-08 (Oleg).
// Sell lots are NO LONGER removed from the market on a TTL. Instead, once per
// day, any unsold sell lot loses 1% of its remaining amount (the burned units
// are destroyed — a deflationary sink; they were already escrowed out of the
// seller's balance when the lot was created, so nothing is refunded).
// A lot that burns down to 0 units is closed (nothing left to sell).
//
// Buy orders (bids) are excluded automatically: db.getActiveOrders() only
// returns sell listings. System/MM orders are excluded too.

import db from './db.js';
import { isSystemPlayer } from './system-market.js';
import { tt } from './_ticktimer.js';

const DAY_SEC = 86400;
const BURN_RATE = 0.01;            // 1% per day
const MAX_CATCHUP_DAYS = 60;       // cap iterations if the poller was offline
const POLL_MS = 60_000;

export function burnMarketLotsIfNeeded() {
  const now = Math.floor(Date.now() / 1000);
  const orders = db.getActiveOrders(null).filter((o) => !isSystemPlayer(o.playerId));
  let burnedLots = 0;
  let closedLots = 0;

  for (const order of orders) {
    try {
      let lastBurn = order.lastBurnAt || order.createdAt || now;
      if (now - lastBurn < DAY_SEC) continue;

      let amount = order.amount;
      let days = 0;
      while (now - lastBurn >= DAY_SEC && amount > 0 && days < MAX_CATCHUP_DAYS) {
        amount = Math.floor(amount * (1 - BURN_RATE));
        lastBurn += DAY_SEC;
        days++;
      }

      if (amount <= 0) {
        db.updateOrder(order.id, { status: 'cancelled', amount: 0, cancelledAt: now, cancelReason: 'burned_out' });
        closedLots++;
        continue;
      }
      if (amount !== order.amount) {
        db.updateOrder(order.id, { amount, lastBurnAt: lastBurn });
        burnedLots++;
      } else {
        // No integer change (tiny lot) — still advance the clock so we don't
        // re-scan it every minute.
        db.updateOrder(order.id, { lastBurnAt: lastBurn });
      }
    } catch (e) {
      console.error(`[market-burn] lot #${order.id} failed:`, e.message);
    }
  }

  if (burnedLots > 0 || closedLots > 0) {
    console.log(`[market-burn] daily 1% burn: ${burnedLots} lots reduced, ${closedLots} fully burned & closed`);
  }
}

export function startMarketOrderExpiryPoller() {
  console.log('[market-burn] daily 1% lot burn active (lots are never auto-removed on TTL)');
  burnMarketLotsIfNeeded();
  setInterval(() => tt('marketBurn', burnMarketLotsIfNeeded), POLL_MS);
}
