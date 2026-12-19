// Army-cap weighted model (Q1 of TEST_ROADMAP.md) is opt-in via env flag.
// When disabled, getGlobalTroopStatus keeps the legacy TH-based headcount cap.
import { isArmyCapEnabled, isArmyCapWarningEnabled, getArmyCapStatus, PHASE } from './army-cap.js';

// 2026-08-11 (Олег): per-unit combat power (ATK+HP+DEF) rescaled so it is
// INVERSE to each type's army-cap (UNIT_CAP_BY_LEVEL / UNIT_POWER). The unit
// with the SMALLEST cap (catapults, 8600) is now the strongest per unit, the
// unit with the LARGEST cap (infantry, 13900) the weakest — so a FULL army of
// ANY single type delivers the same ~750k power. This is what Олег asked for:
// «сила определяется составом армии» и одинакова у полной армии любого типа
// (раньше своп кэпов подарил силу пехоте: 13900×68 = 945k ≫ 8600×74 = 636k).
// Per-unit totals target 750000/cap: infantry 54, archers 68, cavalry 74,
// catapults 87 — each unit's atk/hp/def ratio (flavour) is preserved.
// UNIT_POWER in army-cap.js MUST mirror these totals; keep them in sync.
export const TROOP_CONFIG = {
  infantry: {
    name: 'Infantryman',
    namePlural: 'Infantry',
    icon: '/uploads/icon_troop_infantry.png',
    baseATK: 8,
    baseHP: 40,
    baseDEF: 6,
    // 2026-08-21 (Олег): все войска дешевле в постройке на 10% (×0.9).
    // 2026-08-22 (Олег): ещё −10% к стоимости постройки (×0.9 от текущей).
    // 2026-08-23 (Олег): ещё −10% к стоимости постройки (×0.9 от текущей).
    costPerUnit: { food: 72.9, wood: 36.45, ore: 18.225, gold: 18.225 },
    baseTrainTime: 30,
    batchPerLevel: [5, 10, 15, 25, 50],
  },
  archers: {
    name: 'Archer',
    namePlural: 'Archers',
    icon: '/uploads/icon_troop_archers.png',
    baseATK: 18,
    baseHP: 44,
    baseDEF: 6,
    // 2026-08-21 (Олег): −10% к стоимости постройки.
    // 2026-08-22 (Олег): ещё −10% (×0.9 от текущей).
    // 2026-08-23 (Олег): ещё −10% (×0.9 от текущей).
    costPerUnit: { food: 54.675, wood: 72.9, ore: 18.225, gold: 18.225 },
    baseTrainTime: 45,
    batchPerLevel: [4, 8, 12, 20, 40],
  },
  cavalry: {
    name: 'Rider',
    namePlural: 'Cavalry',
    icon: '/uploads/icon_troop_cavalry.png',
    baseATK: 15,
    baseHP: 50,
    baseDEF: 9,
    // 2026-08-21 (Олег): −10% к стоимости постройки.
    // 2026-08-22 (Олег): ещё −10% (×0.9 от текущей).
    // 2026-08-23 (Олег): ещё −10% (×0.9 от текущей).
    costPerUnit: { food: 91.125, wood: 18.225, ore: 36.45, gold: 72.9 },
    baseTrainTime: 60,
    batchPerLevel: [3, 6, 10, 16, 30],
  },
  catapults: {
    name: 'Catapult',
    namePlural: 'Catapults',
    icon: '/uploads/icon_troop_catapults.png',
    baseATK: 35,
    baseHP: 47,
    baseDEF: 5,
    // 2026-08-21 (Олег): −10% к стоимости постройки.
    // 2026-08-22 (Олег): ещё −10% (×0.9 от текущей).
    // 2026-08-23 (Олег): ещё −10% (×0.9 от текущей).
    costPerUnit: { food: 36.45, wood: 91.125, ore: 91.125, gold: 36.45 },
    baseTrainTime: 90,
    batchPerLevel: [2, 4, 6, 10, 20],
  },
};

export const UPKEEP_RATES = {
  infantry:  { food: 0.25 },
  archers:   { food: 0.25, wood: 0.125 },
  cavalry:   { food: 0.5, gold: 0.125 },
  catapults:  { food: 0.25, wood: 0.25, ore: 0.125 },
};

export const TH_PENALTY_SCALE = { 1: 0.0, 2: 0.25, 3: 0.50, 4: 0.75, 5: 1.0 };

export function getArmyUpkeepPerHour(troops) {
  const upkeep = { gold: 0, food: 0, wood: 0, ore: 0 };
  for (const [type, rates] of Object.entries(UPKEEP_RATES)) {
    const count = troops?.[type] || 0;
    if (count <= 0) continue;
    for (const [res, rate] of Object.entries(rates)) {
      upkeep[res] += count * rate;
    }
  }
  return upkeep;
}

const MILITARY_TYPES = Object.keys(TROOP_CONFIG);

// ── Global army cap ─────────────────────────────────────────────────────────
// Hard ceiling on total army size across all troop types. Scales with Town
// Hall level. Research / clan / hero bonuses can push the cap further via
// `army_size_pct` (not yet exposed as a research node — future work).
//
// If a player's current total troop count already exceeds their cap (e.g.
// legacy overcap after the prod→beta import or from past balance changes),
// `/train` hard-blocks all new troop production until they naturally bleed
// back down through battles or swap the excess for rewards in a future NFT
// exchange mechanic.
const GLOBAL_CAP_BY_TH = { 1: 1000, 2: 2000, 3: 4000, 4: 7000, 5: 12000 };

export function getTotalTroops(troops) {
  if (!troops) return 0;
  let s = 0;
  for (const t of MILITARY_TYPES) s += Math.max(0, troops[t] || 0);
  return s;
}

export function getGlobalTroopCap(thLevel, researchBonuses, heroBonuses, clanBonuses) {
  const lvl = Math.max(1, Math.min(5, thLevel || 1));
  const base = GLOBAL_CAP_BY_TH[lvl] || GLOBAL_CAP_BY_TH[1];
  const sources = [researchBonuses || {}, heroBonuses || {}, clanBonuses || {}];
  const sumPct = (key) => sources.reduce((s, src) => s + (src[key] || 0), 0);
  const mult = 1 + sumPct('army_size_pct') / 100;
  return Math.max(base, Math.round(base * mult));
}

export function getGlobalTroopStatus(player, thLevel, researchBonuses, heroBonuses, clanBonuses, opts = {}) {
  // 2026-05-23: when the army-cap feature is on, delegate to the
  // POWER-based model in army-cap.js. `total` carries army power
  // (base ATK+HP+DEF, no research/heroes), `cap` carries the
  // power-cap (default 750k @ all-L5). `mode: 'power'` so UIs render
  // a power bar instead of a unit-count bar. We keep the legacy
  // `mode: 'weighted'` field name alive in `legacyMode` for any
  // ancient client that hasn't refreshed yet.
  if (isArmyCapWarningEnabled()) {
    const status = getArmyCapStatus(player, opts.buildings || [], {
      kingReinfPool: opts.kingReinfPool || null,
    });
    // Only enforce the cap (freeze training, drain `remaining`) once we've
    // actually crossed into TRANSITION or ENFORCED. PRE_ANNOUNCED is a
    // pure advisory window — players keep training under their old legacy
    // headcount cap while the banner counts down to activation.
    const enforcing =
      isArmyCapEnabled() &&
      (status.phase === PHASE.TRANSITION || status.phase === PHASE.ENFORCED);

    let effectiveRemaining = status.remaining;
    let effectiveFreeze = status.freezeTraining;
    let effectiveCap = status.cap;
    if (!enforcing) {
      // Fall back to the legacy headcount cap so the player isn't silently
      // throttled by globalRoomLeft = 0 during the warning window.
      const legacyCap = getGlobalTroopCap(thLevel, researchBonuses, heroBonuses, clanBonuses);
      const legacyTotal = getTotalTroops(player?.troops);
      effectiveRemaining = Math.max(0, legacyCap - legacyTotal);
      effectiveFreeze = false;
      effectiveCap = legacyCap;
    }

    return {
      mode: 'power',
      total: status.points,
      cap: status.cap,
      overcap: status.overcap,
      freezeTraining: effectiveFreeze,
      excess: status.excess,
      remaining: effectiveRemaining,
      legacyCap: effectiveCap,
      enforcing,
      phase: status.phase,
      activationAt: status.activationAt,
      transitionEndAt: status.transitionEndAt,
      secondsUntilActivation: status.secondsUntilActivation,
      secondsUntilTransitionEnd: status.secondsUntilTransitionEnd,
      units: status.units,
      breakdown: status.breakdown,
    };
  }

  const total = getTotalTroops(player?.troops);
  const cap = getGlobalTroopCap(thLevel, researchBonuses, heroBonuses, clanBonuses);
  return {
    mode: 'headcount',
    total,
    cap,
    overcap: total > cap,
    freezeTraining: total >= cap,
    excess: Math.max(0, total - cap),
    remaining: Math.max(0, cap - total),
  };
}

export function getMaxBatch(troopType, buildingLevel) {
  const cfg = TROOP_CONFIG[troopType];
  if (!cfg) return 0;
  const idx = Math.min((buildingLevel || 1) - 1, cfg.batchPerLevel.length - 1);
  return cfg.batchPerLevel[Math.max(0, idx)];
}

// Per-troop unit cap by building level. At L5 buildings any single troop
// type can fill the global power cap (HARD_CEILING = 755k pwr). Per-unit
// power (UNIT_POWER in army-cap.js) is INVERSE to the cap, so every full
// single-type army delivers the same ~750k power:
//   L5 catapults (87 pwr/u)  →  8 600 units = 748k pwr
//   L5 cavalry   (74 pwr/u)  → 10 200 units = 755k pwr
//   L5 archers   (68 pwr/u)  → 11 100 units = 755k pwr
//   L5 infantry  (54 pwr/u)  → 13 900 units = 751k pwr
// A mixed army obeys one unified budget: Σ(count_type / cap_type) ≤ 1, i.e.
// «либо 8600 кат, либо 10200 всадников, либо 11100 лучников, либо 13900
// пехоты, либо смесь — но не больше того, что даёт каждый юнит своей
// категории» (Олег 2026-08-11). Counters and fort decide the fight on top.
//
// Lower levels scale roughly proportionally — early players get less
// per-type room from L1 buildings; full single-type capacity unlocks at L5.
// 2026-08-11 (Олег): per-type caps are catapults 8600 / cavalry 10200 /
// archers 11100 / infantry 13900; UNIT_POWER weights + TROOP_CONFIG combat
// stats were made inverse to these caps so cap-budget == combat power (no
// more «дал силу вместе с числом юнитов»).
export const UNIT_CAP_BY_LEVEL = Object.freeze({
  infantry:  [2_500, 5_000,  7_500, 10_600, 13_900],
  archers:   [2_000, 4_000,  6_000,  8_500, 11_100],
  cavalry:   [1_800, 3_700,  5_500,  7_800, 10_200],
  catapults: [1_500, 3_100,  4_700,  6_600,  8_600],
});

export function getUnitCap(troopType, buildingLevel) {
  const arr = UNIT_CAP_BY_LEVEL[troopType];
  if (!arr) return 0;
  const idx = Math.min(Math.max(0, (buildingLevel || 1) - 1), arr.length - 1);
  return arr[idx];
}

export function getTrainCost(troopType, count) {
  const cfg = TROOP_CONFIG[troopType];
  if (!cfg) return null;
  const cost = {};
  for (const [r, v] of Object.entries(cfg.costPerUnit)) {
    cost[r] = +(v * count).toFixed(1);
  }
  return cost;
}

// Minimum fraction of base train time that speed bonuses can reduce to.
// 0.12 = training can be at most 88% faster. This ONLY bites the extreme
// train_speed stack (many speed legendaries across heroes) that used to collapse
// training to the 1s floor and made speedups worthless (players 2026-07-01).
// Normal invested players sit above this floor, so their times are unchanged —
// artifact speed works exactly as before. Mirrors construction's 0.1 floor.
const TRAIN_TIME_MIN_FRAC = (() => {
  const v = Number(process.env.TRAIN_TIME_MIN_FRAC);
  return Number.isFinite(v) && v > 0 && v <= 1 ? v : 0.12;
})();

export function getTrainTime(troopType, count, buildingLevel, researchBonuses, opts = {}) {
  const cfg = TROOP_CONFIG[troopType];
  if (!cfg) return 0;
  const levelReduction = 1 - Math.min((buildingLevel - 1) * 0.05, 0.4);
  // opts.noFloor — владелец HydraNFT (Олег 11.09.2026): предел не применяется, найм может быть за секунды.
  const speedMult = Math.max(opts && opts.noFloor ? 0 : TRAIN_TIME_MIN_FRAC, 1 - (researchBonuses?.train_speed_pct || 0) / 100);
  return Math.max(1, Math.round(cfg.baseTrainTime * count * levelReduction * speedMult));
}

export function getTroopStats(troopType, researchBonuses, heroBonuses, clanBonuses) {
  const cfg = TROOP_CONFIG[troopType];
  if (!cfg) return null;
  // Пул героя+клана+артефактов(incl HydraNFT) — АДДИТИВНЫЙ между собой.
  const pool = [heroBonuses || {}, clanBonuses || {}];
  const sumPool = (key) => pool.reduce((s, src) => s + (src[key] || 0), 0);
  const rb = researchBonuses || {};
  const rget = (key) => (rb[key] || 0);

  const atkPool = sumPool('all_troops_atk_pct') + sumPool(`${troopType}_atk_pct`);
  const defPool = sumPool('all_troops_def_pct') + sumPool(`${troopType}_def_pct`);
  const hpPool  = sumPool('all_troops_hp_pct')  + sumPool(`${troopType}_hp_pct`);

  // ── Боевые ИССЛЕДОВАНИЯ — отдельный МУЛЬТИПЛИКАТИВНЫЙ слой (владелец 2026-09-03, вариант A) ──
  // Раньше % исследований складывались в общий пул с героем/кланом/NFT, и рядом с NFT
  // (+тысячи %) дорогая прокачка давала ~2-3% реального прироста («скиллы неочем»).
  // Теперь исследования множатся ПОВЕРХ пула: +100% боевого скилла = ×2 к силе ВСЕГДА,
  // независимо от NFT. Герой/клан/артефакты между собой по-прежнему аддитивны.
  const atkRes = rget('all_troops_atk_pct') + rget(`${troopType}_atk_pct`);
  const defRes = rget('all_troops_def_pct') + rget(`${troopType}_def_pct`);
  const hpRes  = rget('all_troops_hp_pct')  + rget(`${troopType}_hp_pct`);

  return {
    atk: Math.round(cfg.baseATK * (1 + atkPool / 100) * (1 + atkRes / 100)),
    hp:  Math.round(cfg.baseHP  * (1 + hpPool  / 100) * (1 + hpRes  / 100)),
    def: Math.round(cfg.baseDEF * (1 + defPool / 100) * (1 + defRes / 100)),
  };
}

export function completeTraining(player) {
  if (!player.training) return false;
  const now = Math.floor(Date.now() / 1000);
  let changed = false;
  if (!player.troops) player.troops = { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };

  for (const type of MILITARY_TYPES) {
    const t = player.training[type];
    if (!t || !t.count || !t.finishAt || !t.startedAt) continue;

    if (t.finishAt <= now) {
      player.troops[type] = (player.troops[type] || 0) + t.count;
      player.training[type] = { count: 0, startedAt: null, finishAt: null };
      changed = true;
    } else {
      const totalDuration = t.finishAt - t.startedAt;
      if (totalDuration <= 0) continue;
      const elapsed = now - t.startedAt;
      const timePerUnit = totalDuration / t.count;
      const completedUnits = Math.floor(elapsed / timePerUnit);
      if (completedUnits > 0) {
        player.troops[type] = (player.troops[type] || 0) + completedUnits;
        const remaining = t.count - completedUnits;
        player.training[type] = {
          count: remaining,
          totalCount: t.totalCount || t.count,
          startedAt: t.startedAt + completedUnits * timePerUnit,
          finishAt: t.finishAt,
        };
        changed = true;
      }
    }
  }
  return changed;
}

export function getArmyPower(troops, researchBonuses, heroBonuses, clanBonuses) {
  let total = 0;
  for (const type of MILITARY_TYPES) {
    const count = troops?.[type] || 0;
    if (count <= 0) continue;
    const stats = getTroopStats(type, researchBonuses, heroBonuses, clanBonuses);
    if (!stats) continue;
    total += count * (stats.atk + stats.def + stats.hp);
  }
  return total;
}

// 2026-05-23 (Денис, ID 313953188): players asked for a power breakdown
// "сколько от прокачки, сколько от клана, сколько от артефактов" so they
// can make informed upgrade decisions instead of guessing why their power
// number jumps after a new research / hero level.
//
// We compute 4 cumulative snapshots and diff them so each layer's
// contribution is in-place additive (no overlap accounting issues):
//   base    = army with NO bonuses (raw cfg.baseATK + baseHP + baseDEF)
//   research+= base + research-only bonuses
//   heroes  += research + hero bonuses (heroes include artifact bonuses
//             today — artifacts plug into the same hero-bonus pipeline)
//   clan    += heroes + clan bonuses
// Returned per-layer values are the *delta* from the previous layer.
export function getArmyPowerBreakdown(troops, researchBonuses, heroBonuses, clanBonuses) {
  const base       = getArmyPower(troops, {}, {}, {});
  const withRes    = getArmyPower(troops, researchBonuses || {}, {}, {});
  const withHeroes = getArmyPower(troops, researchBonuses || {}, heroBonuses || {}, {});
  const total      = getArmyPower(troops, researchBonuses || {}, heroBonuses || {}, clanBonuses || {});
  return {
    base,
    fromResearch: Math.max(0, withRes    - base),
    fromHeroes:   Math.max(0, withHeroes - withRes),    // heroes + artifacts
    fromClan:     Math.max(0, total      - withHeroes),
    total,
  };
}
