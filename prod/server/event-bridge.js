// Outbound postback: push a player's action snapshot to the Basilisk event so
// it can verify tasks like "deposited in Crownville" / "townhall lvl 5"
// without polling. Fire-and-forget, throttled per player, fully gated by env
// so it stays inert on environments that don't run the event bridge.
import { getPlayerActionStatus } from './event-actions.js';

const BASILISK_TRACK_URL = (process.env.BASILISK_TRACK_URL || '').replace(/\/$/, '');
const SECRET = process.env.EVENT_BRIDGE_SECRET || process.env.EVENT_MINT_SECRET || '';
const ENABLED = process.env.EVENT_BRIDGE_ENABLED === 'true' && !!BASILISK_TRACK_URL && !!SECRET;
const THROTTLE_MS = 5 * 60 * 1000;

const _lastPush = new Map(); // telegramId -> ms

export function isEventBridgeEnabled() {
  return ENABLED;
}

// Push the snapshot for a player. `force` bypasses the throttle (use on
// high-signal events like a fresh deposit). Never throws.
export function pushPlayerStatus(telegramId, { force = false } = {}) {
  if (!ENABLED) return;
  const id = String(telegramId);
  const now = Date.now();
  if (!force && now - (_lastPush.get(id) || 0) < THROTTLE_MS) return;
  _lastPush.set(id, now);

  let status;
  try {
    status = getPlayerActionStatus(id);
  } catch (e) {
    console.error('[event-bridge] status error:', e.message);
    return;
  }
  if (!status?.exists) return;

  fetch(`${BASILISK_TRACK_URL}/api/internal/track`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Event-Secret': SECRET },
    body: JSON.stringify({ userId: id, status }),
  }).catch(e => console.error('[event-bridge] push failed:', e.message));
}
