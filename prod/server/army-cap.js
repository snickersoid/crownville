// Army cap system — POWER-based budget (Pavel's proposal, 2026-05-23).
//
// Rationale: previously the cap was raw headcount (TH-scaled), so 11 000
// infantry was strictly stronger than 11 000 catapults because the per-
// unit power varies by type. Players who stacked infantry won by sheer
// hp/atk-per-slot math, regardless of counter-matrix. To fix this we
// switched the cap unit from "headcount" / "weighted points" to *real
// base power* (ATK + HP + DEF, no research/heroes baked in). Now any
// pure-type army that hits the cap delivers the same army-power budget,
// and composition is a true choice driven by counters and play-style.
//
// Per-type base power (matches TROOP_CONFIG in troops.js). 2026-08-11 (Олег):
// rescaled INVERSE to each type's cap so the per-type unit cap == the true
// single-type maximum and every full army carries the same ~750k power:
//   infantry  8  + 40 + 6 = 54 pwr/unit  (cap 13 900 → 751k)
//   archers   18 + 44 + 6 = 68 pwr/unit  (cap 11 100 → 755k)
//   cavalry   15 + 50 + 9 = 74 pwr/unit  (cap 10 200 → 755k)
//   catapults 35 + 47 + 5 = 87 pwr/unit  (cap  8 600 → 748k)
//
// At HARD_CEILING = 755k pwr a pure army can therefore field its full
// per-type cap, and a MIX obeys one unified budget Σ(count/cap) ≤ 1 —
// so 8000 catapults already spends ~92% of the budget and leaves almost
// no room for other troops (fixes «Дрон сделал 8000 катапульт и
// продолжает строить»). Counters and fort decide the fight on top.
//
// Audit 2026-05-23 (prod, 5892 real players):
//   • top-1 army = 717k pwr (446223925)
//   • all others ≤ 660k → cap=750k overcaps NOBODY today
//   • soft enforcement: training freezes when over cap; existing
//     overcap players (if any future ones appear) keep their army,
//     just can't add to it until they bleed back down through battles.
//
// Feature flag: server.env `ARMY_CAP_ENABLED` (string "true"/"false").

// ── Config ─────────────────────────────────────────────────────────────────

// Real base power per unit (ATK + HP + DEF) — must stay in sync with
// TROOP_CONFIG in server/troops.js. If you change unit stats there, mirror
// the change here so the cap accounting matches what the player feels.
export const UNIT_POWER = Object.freeze({
  infantry:  54,
  archers:   68,
  cavalry:   74,
  catapults: 87,
});

// Backwards-compat alias for any external code that imported the old
// name. Will be removed once all call sites switch to UNIT_POWER. New
// code should NOT use UNIT_WEIGHTS.
export const UNIT_WEIGHTS = UNIT_POWER;

export const ARMY_CAP_CONFIG = Object.freeze({
  // 755k power: max army a TH5 player with all military buildings L5
  // can field. 2026-08-11: bumped 750k→755k so every per-type cap
  // (archers/cavalry pure = 754,800) is exactly reachable and the
  // per-type unit cap — not the global cap — is the binding limit for
  // a pure army, while a mixed army still obeys Σ(count/cap) ≤ 1.
  HARD_CEILING: 755_000,
  // 100k power floor: even a fresh TH1 with no military buildings can
  // field roughly 1500 infantry (1500 × 68 ≈ 102k). Enough to fight
  // PvE bots and the first PvP without feeling artificially gated.
  BASE:         100_000,
  // Per-level power bonus per military building. L5 of all 4 buildings:
  //   100k + (30+32+36+35) × 5 = 100k + 665k = 765k → capped at 750k.
  // L5 of all 4 at L4: 100k + 532k = 632k. L3 of all 4: 499k. L2: 366k.
  // Bonuses are roughly proportional to per-unit power so a player who
  // focuses on one military building gets more "room" for that type.
  BUILDING_BONUS: Object.freeze({
    infantry:  30_000,
    archers:   32_000,
    cavalry:   36_000,
    catapults: 35_000,
  }),
});

// Transition schedule (seconds). Flow:
//   T+0 .......... warning banner starts showing ("через 48ч — cap")
//   T+48h ........ cap enforcement turns on; production freezes above cap;
//                  7-day transition window opens (exchange / burn)
//   T+48h+7d ..... excess is trimmed automatically (proportional cut)
//
// The ACTIVATION_AT timestamp is read from env ARMY_CAP_ACTIVATION_TS
// (unix seconds). When unset and ARMY_CAP_ENABLED=true, the system falls
// back to "enforce immediately" (ACTIVATION_AT = 0), which is fine for a
// clean beta start without legacy players.
export const ARMY_CAP_SCHEDULE = Object.freeze({
  WARNING_WINDOW_SEC:    48 * 3600,         // 48 hours warning
  TRANSITION_WINDOW_SEC: 7  * 24 * 3600,    // 7 days transition
});

// Exchange rates: army POWER per 1 rusty / common / rare item.
// 2026-05-23 rescaled from "weighted points" to power units. Old rates
// were 50–900 pts; multiplied by ~70 (the rough average pwr/unit) to
// keep the same intuitive value (burn ~50 pwr → 1 rusty sword ≈
// 1 infantry unit, etc.). Soft-enforced cap right now means nobody
// actually overflows, but the exchange API is still wired up if a
// future cap drop creates overcap players who want to convert excess
// to crafting parts.
export const EXCHANGE_RATES = Object.freeze({
  rusty_sword:    3_500,
  rusty_bow:      4_000,
  rusty_shield:   5_500,
  rusty_armor:    7_000,
  rusty_catapult: 8_500,
  common_part:    21_000,
  rare_part:      63_000,
});

// ── Flag helpers ────────────────────────────────────────────────────────────

export function isArmyCapEnabled() {
  return String(process.env.ARMY_CAP_ENABLED || '').toLowerCase() === 'true';
}

export function isArmyCapWarningEnabled() {
  return (
    isArmyCapEnabled() ||
    String(process.env.ARMY_CAP_WARNING || '').toLowerCase() === 'true'
  );
}

export function getActivationTs() {
  const raw = process.env.ARMY_CAP_ACTIVATION_TS;
  if (!raw) return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.floor(n) : 0;
}

// ── Power math ──────────────────────────────────────────────────────────────

// Total army power for a unit bag (base stats only, no research/heroes).
// Used for cap accounting. Real in-battle power is computed elsewhere
// via getArmyPower(troops, researchBonuses, heroBonuses, clanBonuses).
export function unitsToPower(units) {
  if (!units) return 0;
  let s = 0;
  for (const [k, w] of Object.entries(UNIT_POWER)) {
    const n = Math.max(0, Number(units[k] || 0));
    s += n * w;
  }
  return s;
}

// Legacy alias. New code should call `unitsToPower`. Older call sites
// (publicSummary, computePlayerPoints, /train, etc.) keep working
// because the math is identical now that UNIT_WEIGHTS === UNIT_POWER.
export const unitsToPoints = unitsToPower;

/**
 * Sum of army points for a single player across:
 *   - standing troops (player.troops)
 *   - in-training queue (player.training.*.count)
 *   - king reinforcements contributed by this player
 *     (read via the optional `kingReinfPool` arg to avoid a DB lookup here)
 *   - in-flight attacks are best-effort: the server does not persist them
 *     in player.data today, so we treat them as zero. When/if we wire up
 *     pending attacks into the player model they should be added here too.
 *
 * @param {object} player                  player record (may be partial)
 * @param {object} [opts]
 * @param {object} [opts.kingReinfPool]    object keyed by playerId -> {inf,arc,...}
 * @returns {object} { points, breakdown: { standing, queue, reinf }, units }
 */
export function computePlayerPoints(player, opts = {}) {
  const { kingReinfPool = null } = opts;

  const standing = {
    infantry:  Math.max(0, Number(player?.troops?.infantry  || 0)),
    archers:   Math.max(0, Number(player?.troops?.archers   || 0)),
    cavalry:   Math.max(0, Number(player?.troops?.cavalry   || 0)),
    catapults: Math.max(0, Number(player?.troops?.catapults || 0)),
  };

  const tr = player?.training || {};
  const queue = {
    infantry:  Math.max(0, Number(tr?.infantry?.count  || 0)),
    archers:   Math.max(0, Number(tr?.archers?.count   || 0)),
    cavalry:   Math.max(0, Number(tr?.cavalry?.count   || 0)),
    catapults: Math.max(0, Number(tr?.catapults?.count || 0)),
  };

  const pid = String(player?.telegramId || player?.id || '');
  const reinfRaw = (kingReinfPool && pid && kingReinfPool[pid]) || {};
  const reinf = {
    infantry:  Math.max(0, Number(reinfRaw.infantry  || 0)),
    archers:   Math.max(0, Number(reinfRaw.archers   || 0)),
    cavalry:   Math.max(0, Number(reinfRaw.cavalry   || 0)),
    catapults: Math.max(0, Number(reinfRaw.catapults || 0)),
  };

  const units = {
    infantry:  standing.infantry  + queue.infantry  + reinf.infantry,
    archers:   standing.archers   + queue.archers   + reinf.archers,
    cavalry:   standing.cavalry   + queue.cavalry   + reinf.cavalry,
    catapults: standing.catapults + queue.catapults + reinf.catapults,
  };

  return {
    points: unitsToPoints(units),
    breakdown: {
      standing: { ...standing, points: unitsToPoints(standing) },
      queue:    { ...queue,    points: unitsToPoints(queue) },
      reinf:    { ...reinf,    points: unitsToPoints(reinf) },
    },
    units,
  };
}

/**
 * Compute a player's maximum army-POWER cap based on their military
 * building levels. Formula (2026-05-23):
 *   cap_pwr = min(HARD_CEILING, BASE + Σ(building_level × power_bonus))
 *
 * Sample caps with all 4 military buildings at the same level:
 *   L0  → 100k pwr (just base — enough for very early game)
 *   L1  → 233k pwr
 *   L2  → 366k pwr
 *   L3  → 499k pwr
 *   L4  → 632k pwr
 *   L5  → 750k pwr (cap saturated)
 *
 * @param {Array|object} buildings  may be the `buildings` array, or a keyed
 *                                  object { infantry: {level}, ... }
 * @returns {number} cap in power units (ATK + HP + DEF baseline)
 */
export function computeCap(buildings) {
  let lvls = { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };

  if (Array.isArray(buildings)) {
    for (const b of buildings) {
      if (b && typeof b === 'object' && lvls[b.type] !== undefined) {
        lvls[b.type] = Math.max(lvls[b.type], Number(b.level || 0));
      }
    }
  } else if (buildings && typeof buildings === 'object') {
    for (const k of Object.keys(lvls)) {
      const v = buildings[k];
      const level = Number(v?.level ?? v ?? 0);
      if (level > lvls[k]) lvls[k] = level;
    }
  }

  const { BASE, HARD_CEILING, BUILDING_BONUS } = ARMY_CAP_CONFIG;
  const raw =
    BASE +
    lvls.infantry  * BUILDING_BONUS.infantry +
    lvls.archers   * BUILDING_BONUS.archers +
    lvls.cavalry   * BUILDING_BONUS.cavalry +
    lvls.catapults * BUILDING_BONUS.catapults;
  return Math.min(HARD_CEILING, Math.max(BASE, Math.round(raw)));
}

// ── Transition phase ────────────────────────────────────────────────────────

export const PHASE = Object.freeze({
  DISABLED:      'disabled',     // feature flag is off
  PRE_ANNOUNCED: 'pre',          // warning shown, no enforcement yet (≤48h)
  TRANSITION:    'transition',   // enforcement on, 7-day exchange window
  ENFORCED:      'enforced',     // transition done; burn excess and go
});

/**
 * Returns current phase based on env flags and activation timestamp.
 * @param {number} [nowSec]  unix seconds (defaults to Date.now/1000)
 */
export function getPhase(nowSec = Math.floor(Date.now() / 1000)) {
  if (!isArmyCapEnabled() && !isArmyCapWarningEnabled()) return PHASE.DISABLED;

  // Warning-only mode: no activation timestamp, just show the banner.
  if (isArmyCapWarningEnabled() && !isArmyCapEnabled()) return PHASE.PRE_ANNOUNCED;

  const activation = getActivationTs();
  // Safer default: without an explicit activation timestamp we show the
  // warning banner (PRE_ANNOUNCED) instead of jumping straight to enforced.
  // This matches the roadmap's "48h warn → 7d transition → enforce" flow
  // and avoids surprise "training frozen" for beta testers on a hot server.
  if (!activation) return PHASE.PRE_ANNOUNCED;

  const warnStart      = activation - ARMY_CAP_SCHEDULE.WARNING_WINDOW_SEC;
  const transitionEnd  = activation + ARMY_CAP_SCHEDULE.TRANSITION_WINDOW_SEC;

  if (nowSec < warnStart)     return PHASE.PRE_ANNOUNCED; // way before activation
  if (nowSec < activation)    return PHASE.PRE_ANNOUNCED;
  if (nowSec < transitionEnd) return PHASE.TRANSITION;
  return PHASE.ENFORCED;
}

/**
 * One-stop status for /train, UI banners, transition panel. Combines
 * point math, cap math, and phase awareness.
 *
 * @param {object} player
 * @param {Array|object} buildings
 * @param {object} [opts]   { kingReinfPool, now }
 * @returns {{
 *   enabled: boolean,
 *   phase: string,
 *   activationAt: number,
 *   transitionEndAt: number,
 *   warningStartsAt: number,
 *   secondsUntilActivation: number,
 *   secondsUntilTransitionEnd: number,
 *   points: number,
 *   cap: number,
 *   excess: number,
 *   remaining: number,
 *   overcap: boolean,
 *   freezeTraining: boolean,
 *   units: object,
 *   breakdown: object,
 * }}
 */
export function getArmyCapStatus(player, buildings, opts = {}) {
  const { kingReinfPool = null, now = Math.floor(Date.now() / 1000) } = opts;
  const enabled = isArmyCapEnabled();
  const warnOnly = isArmyCapWarningEnabled() && !enabled;
  const activationAt = getActivationTs();
  const warningStartsAt   = activationAt ? activationAt - ARMY_CAP_SCHEDULE.WARNING_WINDOW_SEC : 0;
  const transitionEndAt   = activationAt ? activationAt + ARMY_CAP_SCHEDULE.TRANSITION_WINDOW_SEC : 0;

  const { points, breakdown, units } = computePlayerPoints(player, { kingReinfPool });
  const cap = computeCap(buildings);

  const phase = getPhase(now);

  // Enforcement rules per phase:
  //   DISABLED, PRE_ANNOUNCED  -> do not freeze training, just advisory
  //   TRANSITION, ENFORCED     -> freeze training when over cap
  const freezeTraining = (phase === PHASE.TRANSITION || phase === PHASE.ENFORCED) && points >= cap;

  return {
    enabled: enabled || warnOnly,
    enforced: phase === PHASE.TRANSITION || phase === PHASE.ENFORCED,
    phase,
    activationAt,
    transitionEndAt,
    warningStartsAt,
    secondsUntilActivation:    activationAt ? Math.max(0, activationAt - now) : 0,
    secondsUntilTransitionEnd: transitionEndAt ? Math.max(0, transitionEndAt - now) : 0,
    points,
    cap,
    excess: Math.max(0, points - cap),
    remaining: Math.max(0, cap - points),
    overcap: points > cap,
    freezeTraining,
    units,
    breakdown,
  };
}

// ── Exchange (unit -> rusty items) ──────────────────────────────────────────

/**
 * Given a player's current troops and a request to exchange N units of
 * some type for an item, check whether the exchange is valid. Returns
 * the exact unit cost and item award.
 *
 * Exchange semantics:
 *   - Input is specified in *points* (the player picks "I want to burn 500
 *     points worth of my cavalry for shields"), and the server computes
 *     how many actual units to deduct.
 *   - The server rounds DOWN the point count to a multiple of the item
 *     cost, so we never give a partial item.
 *   - If the player has fewer units of that type than needed, return
 *     { ok: false, reason: 'insufficient_units' }.
 *
 * @param {string} unitType    one of 'infantry'|'archers'|'cavalry'|'catapults'
 * @param {number} unitCount   how many units to burn
 * @param {string} itemKey     one of EXCHANGE_RATES keys
 * @param {object} player
 */
export function exchangeUnitsForItem({ unitType, unitCount, itemKey, player }) {
  if (!UNIT_WEIGHTS[unitType]) return { ok: false, reason: 'bad_unit' };
  const rate = EXCHANGE_RATES[itemKey];
  if (!rate) return { ok: false, reason: 'bad_item' };

  const owned = Math.max(0, Number(player?.troops?.[unitType] || 0));
  if (unitCount <= 0 || unitCount > owned) {
    return { ok: false, reason: 'insufficient_units', owned };
  }

  const weight = UNIT_WEIGHTS[unitType];
  const pointsBurned = unitCount * weight;
  const itemCount = Math.floor(pointsBurned / rate);
  if (itemCount <= 0) {
    return { ok: false, reason: 'below_rate', needUnits: Math.ceil(rate / weight) };
  }

  // If the player over-burns (e.g. 130 points for a 50-point sword),
  // refund the change by rounding unitCount down to the exact multiple.
  const exactPoints = itemCount * rate;
  const exactUnits = Math.floor(exactPoints / weight);
  if (exactUnits < 1) return { ok: false, reason: 'rounding', needUnits: Math.ceil(rate / weight) };

  return {
    ok: true,
    unitType,
    unitsBurned: exactUnits,
    itemKey,
    itemCount,
    pointsBurned: exactUnits * weight,
  };
}

/**
 * When transition window closes, excess troops are trimmed proportionally
 * across unit types (Q1.5). Returns the updated troops block and a
 * `burned` summary. Does NOT mutate the input.
 *
 * @param {object} troops              current player.troops
 * @param {object} [training]          current player.training (to include queue)
 * @param {number} cap                 point-based cap
 */
export function trimExcessProportional(troops, training, cap) {
  const units = {
    infantry:  Math.max(0, Number(troops?.infantry  || 0)),
    archers:   Math.max(0, Number(troops?.archers   || 0)),
    cavalry:   Math.max(0, Number(troops?.cavalry   || 0)),
    catapults: Math.max(0, Number(troops?.catapults || 0)),
  };
  const qTotal = {
    infantry:  Number(training?.infantry?.count  || 0),
    archers:   Number(training?.archers?.count   || 0),
    cavalry:   Number(training?.cavalry?.count   || 0),
    catapults: Number(training?.catapults?.count || 0),
  };

  const pointsStanding = unitsToPoints(units);
  const pointsQueue    = unitsToPoints(qTotal);
  const totalPoints    = pointsStanding + pointsQueue;

  if (totalPoints <= cap) {
    return { troops: { ...units }, burned: { infantry: 0, archers: 0, cavalry: 0, catapults: 0 }, ok: true, reason: 'within_cap' };
  }

  // Proportional cut factor: survivors/total.
  // Apply to standing army and queue separately (queue is cleared first;
  // the roadmap says "blocked, not auto-trained-past-cap", but being cut
  // during auto-trim is cleaner than leaving a zombie queue).
  const factor = cap / totalPoints;
  const newStanding = {};
  const burned = {};
  for (const k of Object.keys(units)) {
    const keep = Math.floor(units[k] * factor);
    newStanding[k] = keep;
    burned[k] = units[k] - keep;
  }

  // Any queue just dies outright (the excess players already had 7 days;
  // the queue was probably started after the warning and is the primary
  // target for cleanup).
  const queueBurned = { ...qTotal };

  return {
    troops: newStanding,
    burned,
    queueBurned,
    ok: true,
    reason: 'trimmed',
    factor,
    pointsBefore: totalPoints,
    pointsAfter:  unitsToPoints(newStanding),
  };
}

// ── Public summary (for /api/army-cap/status endpoint) ──────────────────────

export function publicSummary(status) {
  return {
    enabled: status.enabled,
    enforced: status.enforced,
    phase: status.phase,
    activationAt: status.activationAt,
    transitionEndAt: status.transitionEndAt,
    warningStartsAt: status.warningStartsAt,
    secondsUntilActivation: status.secondsUntilActivation,
    secondsUntilTransitionEnd: status.secondsUntilTransitionEnd,
    // 2026-05-23: in power mode `points` carries army POWER (ATK+HP+DEF
    // baseline), `cap` is the power-cap. Field name kept for client
    // backwards-compat so existing UI components don't break.
    points: status.points,
    cap: status.cap,
    excess: status.excess,
    remaining: status.remaining,
    overcap: status.overcap,
    freezeTraining: status.freezeTraining,
    units: status.units,
    breakdown: status.breakdown,
    exchangeRates: EXCHANGE_RATES,
    unitPower: UNIT_POWER,
    // Legacy field. Same values now. Keep for any client still reading `weights`.
    weights: UNIT_POWER,
  };
}
