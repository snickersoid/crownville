// Daily market slot reset — 2026-05-28 (Oleg), moved to 12:00 MSK (2026-05-30).
// Once per day at 12:00 MSK, cancel every active player order (free, resources
// returned). Forces farmers to relist or spend resources elsewhere.
// System/MM orders are untouched.

import db from './db.js';
import { tt } from './_ticktimer.js';
import { isSystemPlayer } from './system-market.js';

const RESET_HOUR_MSK = 12;

const PAIR_META = {
  food_gold: { sell: 'food', quote: 'gold' },
  wood_gold: { sell: 'wood', quote: 'gold' },
  ore_gold: { sell: 'ore', quote: 'gold' },
  gold_ton: { sell: 'gold', quote: 'ton' },
  eggs_ton: { sell: 'eggs', quote: 'ton' },
  eggs_gold: { sell: 'eggs', quote: 'gold' },
};

function getMskDate() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' });
}

function getMskHour() {
  return parseInt(
    new Date().toLocaleString('en-US', { timeZone: 'Europe/Moscow', hour: 'numeric', hour12: false }),
    10,
  );
}

/** Period key changes at 12:00 MSK (not midnight). Before noon → previous calendar day. */
function getMskResetPeriod() {
  const date = getMskDate();
  if (getMskHour() >= RESET_HOUR_MSK) return date;
  const [y, m, d] = date.split('-').map(Number);
  const prev = new Date(Date.UTC(y, m - 1, d));
  prev.setUTCDate(prev.getUTCDate() - 1);
  return prev.toISOString().slice(0, 10);
}

function safeNum(v) { return Number.isFinite(v) ? v : 0; }

function returnOrderResources(telegramId, order) {
  const player = db.getPlayer(telegramId);
  if (!player) return false;
  const meta = PAIR_META[order.pair];
  if (!meta) return false;
  const returnAmount = order.originalAmount || order.amount;
  if (meta.sell === 'eggs') {
    const bal = Math.floor(safeNum(Number(player.basiliskEggs)));
    db.updatePlayer(telegramId, { basiliskEggs: Math.max(0, bal + returnAmount) });
    return true;
  }
  const playerRes = { ...player.resources };
  if (order.pair === 'gold_ton') {
    playerRes.gold = +(safeNum(playerRes.gold) + returnAmount).toFixed(1);
  } else {
    playerRes[meta.sell] = +(safeNum(playerRes[meta.sell]) + returnAmount).toFixed(1);
  }
  db.updatePlayer(telegramId, { resources: playerRes });
  return true;
}

let _lastResetPeriod = null;
const SETTINGS_PERIOD_KEY = 'marketDailyResetLastPeriod';
const SETTINGS_DATE_KEY = 'marketDailyResetLastCalendarDate';

function loadLastResetState() {
  if (_lastResetPeriod != null) return _lastResetPeriod;
  _lastResetPeriod = db.getSetting(SETTINGS_PERIOD_KEY) || null;
  return _lastResetPeriod;
}

function isDailyResetEnabled() {
  const v = (process.env.MARKET_DAILY_RESET_ENABLED || 'false').toLowerCase();
  return v === 'true' || v === '1' || v === 'yes';
}

export function runMarketDailyResetIfNeeded() {
  if (!isDailyResetEnabled()) return;

  const period = getMskResetPeriod();
  const calendarToday = getMskDate();
  const lastPeriod = loadLastResetState();
  const lastCalendarDate = db.getSetting(SETTINGS_DATE_KEY) || null;

  // Already reset during this 12:00→12:00 window.
  if (lastPeriod === period) return;

  // Guard: midnight reset (old code) or earlier 12:00 reset same MSK day.
  if (lastCalendarDate === calendarToday) {
    _lastResetPeriod = period;
    db.setSetting(SETTINGS_PERIOD_KEY, period);
    return;
  }

  const prev = lastPeriod;
  _lastResetPeriod = period;
  db.setSetting(SETTINGS_PERIOD_KEY, period);

  if (!prev) return; // first run ever — don't wipe existing orders

  const orders = db.getActiveOrders(null).filter((o) => !isSystemPlayer(o.playerId));
  let cancelled = 0;
  const now = Math.floor(Date.now() / 1000);
  for (const order of orders) {
    try {
      if (returnOrderResources(order.playerId, order)) {
        db.updateOrder(order.id, { status: 'cancelled', cancelledAt: now, cancelReason: 'daily_reset' });
        cancelled++;
      }
    } catch (e) {
      console.error(`[market-daily] cancel #${order.id} failed:`, e.message);
    }
  }
  db.setSetting(SETTINGS_DATE_KEY, calendarToday);
  if (cancelled > 0) {
    console.log(`[market-daily] MSK period ${period} (12:00 reset): auto-cancelled ${cancelled} active orders (free return)`);
  }
}

export function startMarketDailyResetPoller() {
  if (!isDailyResetEnabled()) {
    console.log('[market-daily] disabled (MARKET_DAILY_RESET_ENABLED=false); using per-order TTL expiry');
    return;
  }
  runMarketDailyResetIfNeeded();
  setInterval(() => tt('marketDailyReset', runMarketDailyResetIfNeeded), 60_000);
}
