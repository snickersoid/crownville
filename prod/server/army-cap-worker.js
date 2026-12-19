// Scheduled maintenance for the army cap transition window.
//
// Responsibilities:
//   1. Watch for the phase transition PRE_ANNOUNCED/TRANSITION -> ENFORCED
//      and, on the first tick after entering ENFORCED, walk every real
//      player and trim any remaining overcap army proportionally.
//      "Overcap" is computed across:
//        - standing troops (player.troops)
//        - training queue (player.training.*.count)
//        - king reinforcement pool contribution
//        - clan siege pool contribution(s)
//      so a player can't park 50K of points in a siege pool to bypass cap.
//
//   2. Persist a "trim already applied" flag in the settings table so
//      restarting the server (or a second worker tick) does not trim the
//      same players twice.
//
// Trim algorithm (per player, when total > cap):
//   * the training queue is burned outright (consistent with the 7-day
//     window: anything that was in flight at deadline is forfeit);
//   * factor = cap / (standing + king + siege), applied with floor() to
//     each unit type in standing, king pool, siege pool;
//   * the corresponding pool settings (kingReinforcements,
//     siegePool_<clanId>) are rewritten with the new contributor values
//     and totals decremented.
//
// Design notes:
//   - The worker runs on a plain setInterval (10 min). Even if it ticks
//     several times before the ENFORCED phase, all branches short-circuit
//     cheaply.
//   - Pool writes use db.setSetting (synchronous PG write via _writeSetting
//     queueing). For a one-shot pass on ~5k players this is fine — the
//     overcap subset is small (dozens, not thousands).

import db from './db.js';
import {
  PHASE,
  getPhase,
  computeCap,
  UNIT_WEIGHTS,
} from './army-cap.js';

const TICK_MS = Number(process.env.ARMY_CAP_WORKER_INTERVAL_MS) || 10 * 60 * 1000;
const SETTING_KEY = 'army_cap_trim_applied_v1';
const TROOP_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];

function isBotRow(p) {
  return !!p?.isBot || String(p?.telegramId || '').startsWith('bot_');
}

function unitsToPoints(u) {
  if (!u) return 0;
  return TROOP_TYPES.reduce((s, t) => s + (Number(u[t] || 0)) * UNIT_WEIGHTS[t], 0);
}

function emptyTroops() {
  return { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };
}

// Build a flat index of king-pool contributions by player so the per-
// player loop is O(N) instead of O(N²).
function buildKingPoolIndex() {
  const setting = db.getSetting('kingReinforcements');
  const idx = new Map(); // pid -> {troops}
  if (!setting?.contributors) return idx;
  for (const [pid, entry] of Object.entries(setting.contributors)) {
    const t = entry?.troops || {};
    idx.set(String(pid), {
      infantry:  Math.max(0, Number(t.infantry  || 0)),
      archers:   Math.max(0, Number(t.archers   || 0)),
      cavalry:   Math.max(0, Number(t.cavalry   || 0)),
      catapults: Math.max(0, Number(t.catapults || 0)),
    });
  }
  return idx;
}

// Build siege-pool contributions by player. A player can be in only one
// clan at a time, so each player has at most ONE siege-pool contribution,
// but we walk all settings with the siegePool_ prefix to be defensive
// (e.g. ghost data from a clan they used to be in).
function buildSiegePoolIndex() {
  const idx = new Map(); // pid -> [{ clanId, troops }]
  const all = db.data?.settings || {};
  for (const key of Object.keys(all)) {
    if (!key.startsWith('siegePool_')) continue;
    const clanId = key.slice('siegePool_'.length);
    const setting = db.getSetting(key) || {};
    const contribs = setting.contributors || {};
    for (const [pid, entry] of Object.entries(contribs)) {
      const t = entry?.troops || {};
      const troops = {
        infantry:  Math.max(0, Number(t.infantry  || 0)),
        archers:   Math.max(0, Number(t.archers   || 0)),
        cavalry:   Math.max(0, Number(t.cavalry   || 0)),
        catapults: Math.max(0, Number(t.catapults || 0)),
      };
      const entries = idx.get(String(pid)) || [];
      entries.push({ clanId, troops });
      idx.set(String(pid), entries);
    }
  }
  return idx;
}

// Apply factor to a unit map and return the new units. Uses Math.floor
// so we never accidentally push back over the cap.
function scaleUnits(u, factor) {
  return {
    infantry:  Math.max(0, Math.floor(Number(u.infantry  || 0) * factor)),
    archers:   Math.max(0, Math.floor(Number(u.archers   || 0) * factor)),
    cavalry:   Math.max(0, Math.floor(Number(u.cavalry   || 0) * factor)),
    catapults: Math.max(0, Math.floor(Number(u.catapults || 0) * factor)),
  };
}

// Subtract `b` from `a` per type, clamped at 0.
function subUnits(a, b) {
  return {
    infantry:  Math.max(0, Number(a.infantry  || 0) - Number(b.infantry  || 0)),
    archers:   Math.max(0, Number(a.archers   || 0) - Number(b.archers   || 0)),
    cavalry:   Math.max(0, Number(a.cavalry   || 0) - Number(b.cavalry   || 0)),
    catapults: Math.max(0, Number(a.catapults || 0) - Number(b.catapults || 0)),
  };
}

function runTrimPass({ dryRun = false } = {}) {
  if (!dryRun) {
    const applied = db.getSetting(SETTING_KEY);
    if (applied && applied.done) return { skipped: 'already_applied', at: applied.at };
  }

  const kingIndex  = buildKingPoolIndex();
  const siegeIndex = buildSiegePoolIndex();

  const all = db.getAllPlayers ? db.getAllPlayers() : [];
  let touched = 0;
  let pointsBurnedTotal = 0;
  const details = [];

  // Mutable working copies of pool settings — we collect changes here and
  // write each pool setting once at the end. This avoids per-touch JSON
  // round-trips and keeps the write set deterministic.
  const kingSetting = db.getSetting('kingReinforcements');
  const siegeWorking = new Map(); // clanId -> setting object

  function getSiegeWorking(clanId) {
    if (siegeWorking.has(clanId)) return siegeWorking.get(clanId);
    const s = db.getSetting(`siegePool_${clanId}`) || null;
    siegeWorking.set(clanId, s);
    return s;
  }

  for (const player of all) {
    if (!player || isBotRow(player)) continue;
    const tid = String(player.telegramId || player.id || '');
    if (!tid) continue;

    const buildings = db.getPlayerBuildings(tid) || [];
    const cap = computeCap(buildings);

    const standing = {
      infantry:  Math.max(0, Number(player?.troops?.infantry  || 0)),
      archers:   Math.max(0, Number(player?.troops?.archers   || 0)),
      cavalry:   Math.max(0, Number(player?.troops?.cavalry   || 0)),
      catapults: Math.max(0, Number(player?.troops?.catapults || 0)),
    };
    const queue = {
      infantry:  Math.max(0, Number(player?.training?.infantry?.count  || 0)),
      archers:   Math.max(0, Number(player?.training?.archers?.count   || 0)),
      cavalry:   Math.max(0, Number(player?.training?.cavalry?.count   || 0)),
      catapults: Math.max(0, Number(player?.training?.catapults?.count || 0)),
    };
    const kingReinf = kingIndex.get(tid) || emptyTroops();
    const siegeEntries = siegeIndex.get(tid) || [];
    const siegeAggregate = siegeEntries.reduce(
      (acc, e) => ({
        infantry:  acc.infantry  + e.troops.infantry,
        archers:   acc.archers   + e.troops.archers,
        cavalry:   acc.cavalry   + e.troops.cavalry,
        catapults: acc.catapults + e.troops.catapults,
      }),
      emptyTroops()
    );

    // factor base excludes the queue (queue is burned outright); pools
    // are included so that big pool stacks don't escape the cap.
    const factorBase = unitsToPoints(standing) + unitsToPoints(kingReinf) + unitsToPoints(siegeAggregate);
    const totalPoints = factorBase + unitsToPoints(queue);

    if (totalPoints <= cap) continue;

    // factor = cap / (standing + pools); when factorBase is 0 (entire
    // overcap is in the training queue), there's nothing to scale, only
    // the queue gets burned.
    const factor = factorBase > 0 ? cap / factorBase : 0;

    const newStanding  = factorBase > 0 ? scaleUnits(standing,  factor) : { ...standing };
    const newKingReinf = factorBase > 0 ? scaleUnits(kingReinf, factor) : { ...kingReinf };

    const newSiegeEntries = siegeEntries.map((e) => ({
      clanId: e.clanId,
      troops: factorBase > 0 ? scaleUnits(e.troops, factor) : { ...e.troops },
    }));

    const newPoints = unitsToPoints(newStanding) + unitsToPoints(newKingReinf) +
      newSiegeEntries.reduce((s, e) => s + unitsToPoints(e.troops), 0);

    const burnedStanding   = subUnits(standing,  newStanding);
    const burnedKing       = subUnits(kingReinf, newKingReinf);
    const burnedSiege      = subUnits(siegeAggregate, newSiegeEntries.reduce(
      (acc, e) => ({
        infantry:  acc.infantry  + e.troops.infantry,
        archers:   acc.archers   + e.troops.archers,
        cavalry:   acc.cavalry   + e.troops.cavalry,
        catapults: acc.catapults + e.troops.catapults,
      }),
      emptyTroops()
    ));
    const burnedQueue = { ...queue }; // queue burned 100%

    // Apply standing (+ clear queue) via db.updatePlayer.
    if (!dryRun) {
      const updates = { troops: newStanding };
      // Clear queue: keep the structure but zero counts and timers.
      if (player.training) {
        const newTraining = { ...player.training };
        for (const t of TROOP_TYPES) {
          if (newTraining[t]) {
            newTraining[t] = { ...newTraining[t], count: 0, finishAt: null, startedAt: null };
          }
        }
        updates.training = newTraining;
      }
      db.updatePlayer(tid, updates);
    }

    // Apply king pool change (if any).
    if ((unitsToPoints(kingReinf) > 0) && !dryRun && kingSetting?.contributors?.[tid]) {
      const entry = kingSetting.contributors[tid];
      entry.troops = newKingReinf;
      // recompute totalTroops below in one shot
    }

    // Apply siege pool changes (if any).
    if (!dryRun) {
      for (const e of newSiegeEntries) {
        const sSetting = getSiegeWorking(e.clanId);
        if (!sSetting?.contributors?.[tid]) continue;
        sSetting.contributors[tid].troops = e.troops;
      }
    }

    touched += 1;
    pointsBurnedTotal += (totalPoints - newPoints);
    details.push({
      tid,
      username: player?.username || null,
      pointsBefore: totalPoints,
      pointsAfter:  newPoints,
      cap,
      burned: {
        standing: burnedStanding,
        queue:    burnedQueue,
        king:     burnedKing,
        siege:    burnedSiege,
      },
      newKingReinf,
      newSiegeEntries,
    });
  }

  // Flush king pool: recompute totalTroops and remove zero-troop entries.
  if (!dryRun && kingSetting?.contributors) {
    const totals = emptyTroops();
    for (const [pid, entry] of Object.entries(kingSetting.contributors)) {
      const t = entry?.troops || {};
      const cnt = (Number(t.infantry || 0)) + (Number(t.archers || 0)) +
                  (Number(t.cavalry  || 0)) + (Number(t.catapults || 0));
      if (cnt === 0) {
        delete kingSetting.contributors[pid];
        continue;
      }
      for (const tp of TROOP_TYPES) totals[tp] += Number(t[tp] || 0);
    }
    kingSetting.totalTroops = totals;
    db.setSetting('kingReinforcements', kingSetting);
  }

  // Flush siege pools.
  if (!dryRun) {
    for (const [clanId, sSetting] of siegeWorking.entries()) {
      if (!sSetting) continue;
      const totals = emptyTroops();
      for (const [pid, entry] of Object.entries(sSetting.contributors || {})) {
        const t = entry?.troops || {};
        const cnt = (Number(t.infantry || 0)) + (Number(t.archers || 0)) +
                    (Number(t.cavalry  || 0)) + (Number(t.catapults || 0));
        if (cnt === 0) {
          delete sSetting.contributors[pid];
          continue;
        }
        for (const tp of TROOP_TYPES) totals[tp] += Number(t[tp] || 0);
      }
      sSetting.totalTroops = totals;
      db.setSetting(`siegePool_${clanId}`, sSetting);
    }
  }

  if (!dryRun) {
    db.setSetting(SETTING_KEY, {
      done: true,
      at: Math.floor(Date.now() / 1000),
      touched,
      pointsBurnedTotal,
      // Not storing per-player breakdown to keep the setting payload
      // small; details are also printed to stdout below.
    });
  }

  const tag = dryRun ? '[army-trim:DRY]' : '[army-trim]';
  console.log(`${tag} ENFORCED phase ${dryRun ? 'simulated' : 'reached'} — trimmed ${touched} player(s), burned ~${pointsBurnedTotal} army points (standing+queue+king+siege)`);
  if (details.length > 0 && details.length <= 30) {
    for (const d of details) {
      console.log(`${tag} ${d.tid} ${d.username || ''}: ${d.pointsBefore} -> ${d.pointsAfter} (cap ${d.cap})`);
    }
  } else if (details.length > 30) {
    for (const d of details.slice(0, 30)) {
      console.log(`${tag} ${d.tid} ${d.username || ''}: ${d.pointsBefore} -> ${d.pointsAfter} (cap ${d.cap})`);
    }
    console.log(`${tag} ... ${details.length - 30} more (truncated)`);
  }
  return { ok: true, touched, pointsBurnedTotal, details };
}

let timer = null;

export function startArmyCapWorker() {
  if (timer) return;
  const tick = () => {
    try {
      const phase = getPhase();
      if (phase === PHASE.ENFORCED) runTrimPass();
    } catch (e) {
      console.error('[army-trim] tick error:', e.message);
    }
  };
  // First tick shortly after startup so restarts after the enforced
  // boundary still apply the trim promptly.
  setTimeout(tick, 15_000);
  timer = setInterval(tick, TICK_MS);
  console.log(`[army-trim] worker scheduled every ${Math.round(TICK_MS / 60000)}m`);
}

export function stopArmyCapWorker() {
  if (timer) { clearInterval(timer); timer = null; }
}

export { runTrimPass as _runTrimPassForTesting };
