// Lightweight in-memory emission aggregator.
//
// Lives in its own module so both `game.js` (writer) and
// `economy-cap.js` (reader / API) can import without creating a circular
// dependency. `economy-cap.js` already imports several helpers from
// `game.js`, so putting the logger there would force a cycle every time
// `calculatePendingResources` calls it.
//
// What it does:
//   recordEmissionLog(resource, amount)  — bumps an in-memory counter
//   ensureEmissionLogFlusher()           — starts the 30s flush timer
//   flushEmissionLogNow()                — synchronous flush (admin/testing)
//   getEmissionLogSnapshot()             — read lifetime + per-day buckets
//
// The counters are flushed to two settings keys:
//   emission_pool_log         — lifetime total since first deploy
//   emission_pool_log_daily   — { 'YYYY-MM-DD': {gold, food, wood, ore} }
//                               trimmed to last 30 days

import db from './db.js';
import { tt } from './_ticktimer.js';

const RESOURCES = ['gold', 'food', 'wood', 'ore'];
const POOL_LOG_KEY = 'emission_pool_log';
const POOL_LOG_DAILY_KEY = 'emission_pool_log_daily';
const FLUSH_INTERVAL_MS = 30_000;
const DAILY_BUCKETS_KEEP = 30;

const _state = {
  bucketDay: '',                 // YYYY-MM-DD UTC
  cur: { gold: 0, food: 0, wood: 0, ore: 0 },
  flushedAt: 0,
};

function _todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

function _flush(force = false) {
  const now = Date.now();
  const today = _todayUtc();
  const rollover = _state.bucketDay && _state.bucketDay !== today;

  if (!force && !rollover && (now - _state.flushedAt) < FLUSH_INTERVAL_MS) return;

  const cur = _state.cur;
  const isEmpty = cur.gold === 0 && cur.food === 0 && cur.wood === 0 && cur.ore === 0;
  if (!rollover && isEmpty) {
    _state.flushedAt = now;
    return;
  }

  try {
    const stored = db.getSetting(POOL_LOG_KEY) || {};
    // Capture firstSeenAt the first time we ever flush a non-empty bucket.
    // Needed so the calibration script can compute an elapsed-hours window
    // even before a full UTC day rolls over (24h tuning mode).
    const firstSeenAt = Number(stored.firstSeenAt) || Math.floor(now / 1000);
    const next = {
      gold: Number(stored.gold || 0) + cur.gold,
      food: Number(stored.food || 0) + cur.food,
      wood: Number(stored.wood || 0) + cur.wood,
      ore:  Number(stored.ore  || 0) + cur.ore,
      firstSeenAt,
      lastUpdatedAt: Math.floor(now / 1000),
    };
    db.setSetting(POOL_LOG_KEY, next);

    const daily = db.getSetting(POOL_LOG_DAILY_KEY) || {};
    const day = _state.bucketDay || today;
    const cell = daily[day] || { gold: 0, food: 0, wood: 0, ore: 0 };
    cell.gold = Number(cell.gold || 0) + cur.gold;
    cell.food = Number(cell.food || 0) + cur.food;
    cell.wood = Number(cell.wood || 0) + cur.wood;
    cell.ore  = Number(cell.ore  || 0) + cur.ore;
    daily[day] = cell;

    const dayKeys = Object.keys(daily).sort();
    while (dayKeys.length > DAILY_BUCKETS_KEEP) {
      delete daily[dayKeys.shift()];
    }
    db.setSetting(POOL_LOG_DAILY_KEY, daily);
  } catch (e) {
    if (process.env.EMISSION_POOL_DEBUG === 'true') {
      console.warn('[emission-log] flush failed:', e?.message || e);
    }
  }

  _state.cur = { gold: 0, food: 0, wood: 0, ore: 0 };
  _state.bucketDay = today;
  _state.flushedAt = now;
}

let _flushTimer = null;

export function ensureEmissionLogFlusher() {
  if (_flushTimer) return;
  _state.bucketDay = _todayUtc();
  _flushTimer = setInterval(() => tt('emissionLogFlush', () => _flush(false)), FLUSH_INTERVAL_MS);
  if (_flushTimer.unref) _flushTimer.unref();
}

export function recordEmissionLog(resource, amount) {
  if (!RESOURCES.includes(resource)) return;
  const v = Number(amount);
  if (!Number.isFinite(v) || v <= 0) return;
  const today = _todayUtc();
  if (_state.bucketDay && _state.bucketDay !== today) {
    _flush(true);
  }
  if (!_state.bucketDay) _state.bucketDay = today;
  _state.cur[resource] += v;
}

export function flushEmissionLogNow() {
  _flush(true);
}

export function getEmissionLogSnapshot() {
  let lifetime = {};
  let daily = {};
  try {
    lifetime = db.getSetting(POOL_LOG_KEY) || {};
    daily = db.getSetting(POOL_LOG_DAILY_KEY) || {};
  } catch { /* ignore */ }
  return {
    lifetime,
    daily,
    pendingInMemory: { ..._state.cur, bucketDay: _state.bucketDay },
    lastFlushAt: _state.flushedAt ? Math.floor(_state.flushedAt / 1000) : 0,
  };
}
