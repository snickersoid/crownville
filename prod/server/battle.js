import { TROOP_CONFIG, getTroopStats, getArmyPower } from './troops.js';

const TROOP_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];

const MAX_VISUAL_UNITS = 100;

const LANE_WIDTH = 14;
const MAX_Y = 45;
const Y_SPEED_FACTOR = 0.5;
const Y_DRIFT = 0.15;

const BATTLE_CONFIG = {
  fieldWidth: 600,
  baseX: { player: 30, enemy: 570 },
  baseHP: 500,
  tickDuration: 0.05,
  maxTicks: 2500,
  minDistance: 14,
  cooldownSec: 300,
  // 2026-05-21: reduced losses across the board after player complaints
  // (Дрон, Tolik, Иван): "целыми днями делай войско чтобы пару боев сыграть".
  // Was winner=10%, loser=25%. Cut by ~40% so attrition per battle is closer
  // to RTS norms and you can play 5-10 fights between army rebuilds, not 1-2.
  // The PvP min-loss floor (PVP_MIN_LOSS_PCT, default 0.01) still applies.
  lossPct: { winner: 0.06, loser: 0.15 },
  rewards: {
    gold: [300, 1200],
    food: [300, 1200],
    wood: [200, 800],
    ore: [120, 500],
  },
};

const UNIT_DEFS = {
  infantry: { speed: 40, meleeRange: 24, rangedRange: 0, meleeDmgMult: 1.0, rangedDmgMult: 0, meleeCD: 0.8, rangedCD: 0, size: 10, projectileSpeed: 0 },
  archers:  { speed: 32, meleeRange: 20, rangedRange: 140, meleeDmgMult: 0.4, rangedDmgMult: 1.0, meleeCD: 1.0, rangedCD: 1.2, size: 9, projectileSpeed: 250 },
  cavalry:  { speed: 40, meleeRange: 26, rangedRange: 0, meleeDmgMult: 1.2, rangedDmgMult: 0, meleeCD: 0.7, rangedCD: 0, size: 13, projectileSpeed: 0 },
  catapults: { speed: 22, meleeRange: 18, rangedRange: 180, meleeDmgMult: 0.3, rangedDmgMult: 1.0, meleeCD: 1.5, rangedCD: 2.2, size: 15, projectileSpeed: 180 },
};

// 2026-05-20 INTRO / 2026-05-21 BUFF: Counter (rock-paper-scissors) damage
// multipliers between unit types. Applied to every unit-vs-unit damage tick
// (both melee and ranged). NOT applied to damage on bases / towers /
// sub-buildings — those use their own def reduction.
//
// Motivation: production audit (200 last PvP battles) showed pure-infantry
// composition winrate = 94.6%, mixed = 86.1%, inf-heavy = 93.2%. Without
// counters, the per-army-cap-point math always favours infantry because
// they pack the most HP per cap point with comparable ATK.
//
// Roles:
//   infantry  → meatshield + anti-cavalry (long spears)
//   archers   → anti-infantry (whittle the meat-wall from range)
//   cavalry   → anti-archers + anti-catapults (run down squishy ranged)
//   catapults → anti-infantry crowds + anti-buildings (AoE shots)
//
// 2026-05-21 NUMBER ITERATIONS:
//   v1: +50% / -30% (swing ×2.15) — "не ощущается" feedback, infantry
//       still dominated because the buff was eaten by 2× size advantage.
//   v2: +80% / -40% (swing ×3.0)  — too sharp the other way; players
//       with maxed defenses (5/5/5/5/5 fortress) reported losing 18%
//       troops to a 1.7× stronger archer-heavy army hitting their
//       infantry stack while only taking 2% themselves (7651364142
//       ticket). Counters did the job but felt deterministic.
//   v3: +60% / -35% (swing ×2.46). Right matchup still wins
//       decisively (≈2.5× damage versus an exposed counter), but you
//       can recover from a bad matchup with size/fortress/heroes,
//       not get steamrolled. Soft counters (archer→cat, cat→inf)
//       stay at +30% / -20%.
//   v4 (CURRENT, 2026-08-13, Серёга→Oleg "контра не работает"): production
//       audit of the exact ticket screenshot (2.6k cavalry + 6.4k catapults
//       vs an 8k-catapult army at equal army-power) showed the cavalry→cat
//       counter had ZERO effect: cavalry lost 100% of pure equal-power
//       matchups. ROOT CAUSE — the battle is a positional RTS: RANGED units
//       (catapults 180, archers 140) get free hits while MELEE counter units
//       (cavalry, infantry) close the gap. The v3 counter magnitudes (×1.6-1.8)
//       were far too small to offset that free-hit advantage, so RANGE, not
//       the rock-paper-scissors matrix, decided every fight (catapults beat
//       EVERYTHING 100%, archers beat all melee). The counter system was
//       effectively dead. v4 makes counters decisive enough to overcome the
//       range disadvantage: a full counter-comp now wins ~100% at EQUAL power
//       but is still overcome by a ≥1.5× stronger army (verified by
//       simulateBattle sweeps). Melee-vs-melee (infantry→cavalry) is smoother
//       (~89% at equal power) since there's no range asymmetry. Directions are
//       unchanged from v3 (same "who counters whom"); only magnitudes grew.
//       Net effect: cavalry now hard-counter the catapult-spam meta.
export const COUNTER_MATRIX = Object.freeze({
  infantry:  { infantry: 1.0, archers: 1.0, cavalry: 2.2, catapults: 1.0 },
  archers:   { infantry: 1.9, archers: 1.0, cavalry: 0.3, catapults: 2.3 },
  cavalry:   { infantry: 0.45, archers: 3.0, cavalry: 1.0, catapults: 3.0 },
  catapults: { infantry: 1.4, archers: 0.5, cavalry: 0.15, catapults: 1.0 },
});

function counterMult(attackerType, defenderType) {
  return COUNTER_MATRIX[attackerType]?.[defenderType] ?? 1.0;
}

// ── Composition counter advantage (2026-08-16, Oleg forwarded @Grafak477:
//    «равная мощь, у него все каты, у меня лошади — а толку нет 😂») ──────────
// ROOT CAUSE the player hit: COUNTER_MATRIX only steers the VISUAL winner inside
// simulateBattle. The actual troop LOSSES (calculateLosses) were a flat % scaled
// only by the raw army-power ratio (≈1.03× in his fight) — composition was
// ignored, so a perfect cavalry-vs-catapult counter bled ~evenly on both sides
// and «контра» felt useless off the battlefield. These helpers turn the counter
// matchup into an effective-power multiplier that we fold into the loss ratio,
// so bringing the right counter units actually cuts YOUR losses and raises the
// ENEMY's — the reward the player expected.
//
// armyCounterScore: weighted average counter multiplier of `attackerTroops`
// composition vs `defenderTroops` composition (each type weighted by its share
// of raw army power). ~0.15 (fully hard-countered) .. ~3.5 (perfect counter).
export function armyCounterScore(attackerTroops, defenderTroops) {
  const share = (troops) => {
    const w = {}; let tot = 0;
    for (const t of TROOP_TYPES) {
      const c = Math.max(0, troops?.[t] || 0);
      const cfg = TROOP_CONFIG[t];
      const pw = c * (cfg.baseATK + cfg.baseHP + cfg.baseDEF);
      w[t] = pw; tot += pw;
    }
    if (tot <= 0) return null;
    for (const t of TROOP_TYPES) w[t] /= tot;
    return w;
  };
  const a = share(attackerTroops), d = share(defenderTroops);
  if (!a || !d) return 1;
  let score = 0;
  for (const i of TROOP_TYPES) {
    if (!a[i]) continue;
    for (const j of TROOP_TYPES) {
      if (!d[j]) continue;
      score += a[i] * d[j] * counterMult(i, j);
    }
  }
  return score;
}

// counterPowerAdvantage: how decisively MY composition counters the enemy's,
// relative to the reverse — softened (sqrt, the raw swing reaches ~14×) and
// clamped to [1/CAP, CAP]. 1.0 = neutral, >1 = I hard-counter them. Fed into the
// effective power ratio used for losses (NOT into who wins — the sim already
// applies counters tick-by-tick). CAP env-tunable so we can rebalance live.
export function counterPowerAdvantage(myTroops, enemyTroops) {
  const mine = armyCounterScore(myTroops, enemyTroops);
  const theirs = armyCounterScore(enemyTroops, myTroops);
  if (!(mine > 0) || !(theirs > 0)) return 1;
  const CAP = (() => {
    const r = Number(process.env.BATTLE_COUNTER_ADV_CAP);
    return Number.isFinite(r) && r >= 1 && r <= 6 ? r : 3;
  })();
  const raw = Math.sqrt(mine / theirs);
  return Math.max(1 / CAP, Math.min(CAP, raw));
}

// Потери по родам войск (Дрон 17.12, ответ 3Б): «каждый род теряет по-своему — кого враг
// контрит, тот гибнет больше». Общее число погибших не меняется (баланс прежний), меняется
// раскладка: вес рода = sqrt(как сильно враг бьёт этот род / как сильно род бьёт врага),
// в пределах 0.4..2.5. Пример: катапульты против конницы гибнут в ~2.5 раза чаще конницы.
export function spreadLossesByCounter(losses, myTroops, enemyTroops) {
  if (!losses) return losses;
  const total = TROOP_TYPES.reduce((s, t) => s + Math.max(0, Math.floor(losses[t] || 0)), 0);
  const eShare = {}; let eTot = 0;
  for (const t of TROOP_TYPES) {
    const cfg = TROOP_CONFIG[t];
    const pw = Math.max(0, Number(enemyTroops?.[t]) || 0) * (cfg.baseATK + cfg.baseHP + cfg.baseDEF);
    eShare[t] = pw; eTot += pw;
  }
  if (total <= 0 || eTot <= 0) return losses;
  const have = {}; const w = {}; let wSum = 0;
  for (const t of TROOP_TYPES) {
    have[t] = Math.max(0, Math.floor(Number(myTroops?.[t]) || 0));
    let inc = 0, out = 0;
    for (const j of TROOP_TYPES) { const e = eShare[j] / eTot; inc += e * counterMult(j, t); out += e * counterMult(t, j); }
    w[t] = Math.max(0.4, Math.min(2.5, Math.sqrt(inc / Math.max(0.01, out))));
    wSum += have[t] * w[t];
  }
  const cap = Math.min(total, TROOP_TYPES.reduce((s, t) => s + have[t], 0));
  if (wSum <= 0 || cap <= 0) return losses;
  // Делим cap пропорционально have×w; кто упёрся в свою численность — остаток делят остальные.
  const out = {}; for (const t of TROOP_TYPES) out[t] = 0;
  let left = cap; let open = TROOP_TYPES.filter(t => have[t] > 0);
  for (let it = 0; it < 6 && left > 0 && open.length; it++) {
    const ws = open.reduce((s, t) => s + have[t] * w[t], 0);
    const next = [];
    let used = 0;
    for (const t of open) {
      const want = left * (have[t] * w[t]) / ws;
      const room = have[t] - out[t];
      if (want >= room) { out[t] += room; used += room; } else { out[t] += want; used += want; next.push(t); }
    }
    left -= used; open = next;
  }
  // Целые числа: округляем вниз, недостающих добираем по наибольшему остатку.
  const res = {}; let placed = 0;
  for (const t of TROOP_TYPES) { res[t] = Math.min(have[t], Math.floor(out[t] + 1e-9)); placed += res[t]; }
  const order = TROOP_TYPES.slice().sort((a, b) => (out[b] - Math.floor(out[b])) - (out[a] - Math.floor(out[a])));
  for (let k = 0; placed < cap && k < 40; k++) { const t = order[k % order.length]; if (res[t] < have[t]) { res[t]++; placed++; } }
  return res;
}

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function scaleArmy(troops) {
  const total = TROOP_TYPES.reduce((s, t) => s + (troops[t] || 0), 0);
  if (total <= MAX_VISUAL_UNITS) {
    return { scaled: { ...troops }, multiplier: 1 };
  }
  const ratio = MAX_VISUAL_UNITS / total;
  const scaled = {};
  let placed = 0;
  for (const type of TROOP_TYPES) {
    const real = troops[type] || 0;
    if (real === 0) { scaled[type] = 0; continue; }
    scaled[type] = Math.max(1, Math.round(real * ratio));
    placed += scaled[type];
  }
  while (placed > MAX_VISUAL_UNITS) {
    for (const type of [...TROOP_TYPES].reverse()) {
      if (scaled[type] > 1) { scaled[type]--; placed--; break; }
    }
  }
  const multiplier = total / placed;
  return { scaled, multiplier };
}

// Пропорциональное масштабирование обеих армий.
// Коэффициент сжатия берётся по самой крупной стороне; если она не пересекает лимит,
// обе идут как есть. Иначе обе армии сжимаются одним и тем же ratio, а HP/ATK/DEF
// юнитов домножаются на общий multiplier — реальное соотношение сил сохраняется.
function scaleArmiesPaired(playerTroops, enemyTroops) {
  const pTotal = TROOP_TYPES.reduce((s, t) => s + (playerTroops[t] || 0), 0);
  const eTotal = TROOP_TYPES.reduce((s, t) => s + (enemyTroops[t] || 0), 0);
  const maxTotal = Math.max(pTotal, eTotal);
  if (maxTotal <= MAX_VISUAL_UNITS || maxTotal === 0) {
    return {
      p: { scaled: { ...playerTroops }, multiplier: 1 },
      e: { scaled: { ...enemyTroops }, multiplier: 1 },
    };
  }
  const ratio = MAX_VISUAL_UNITS / maxTotal;
  const roundSide = (troops, total) => {
    const scaled = {};
    let placed = 0;
    for (const type of TROOP_TYPES) {
      const real = troops[type] || 0;
      if (real === 0) { scaled[type] = 0; continue; }
      scaled[type] = Math.max(1, Math.round(real * ratio));
      placed += scaled[type];
    }
    const cap = Math.min(MAX_VISUAL_UNITS, Math.max(1, total));
    while (placed > cap) {
      let shrunk = false;
      for (const type of [...TROOP_TYPES].reverse()) {
        if (scaled[type] > 1) { scaled[type]--; placed--; shrunk = true; break; }
      }
      if (!shrunk) break;
    }
    return { scaled, placed };
  };
  const p = roundSide(playerTroops, pTotal);
  const e = roundSide(enemyTroops, eTotal);
  const pMult = p.placed > 0 ? pTotal / p.placed : 1;
  const eMult = e.placed > 0 ? eTotal / e.placed : 1;
  return {
    p: { scaled: p.scaled, multiplier: pMult },
    e: { scaled: e.scaled, multiplier: eMult },
  };
}

function calcLaunchAngle(dx, speed, gravity) {
  const s2 = speed * speed;
  const g = gravity;
  const adx = Math.abs(dx);
  const disc = s2 * s2 - g * g * adx * adx;
  if (disc < 0) return Math.PI / 4;
  const tanA = (s2 - Math.sqrt(disc)) / (g * adx);
  return Math.atan(tanA);
}

export function simulateBattle(playerTroops, playerStats, enemyTroops, enemyStats, baseStats, fortressOpts, enemyFortressOpts) {
  const paired = scaleArmiesPaired(playerTroops, enemyTroops);
  const pScale = paired.p;
  const eScale = paired.e;

  const dt = BATTLE_CONFIG.tickDuration;
  let nextId = 1;

  // --- Fortress sub-system setup (defender = player base) ---
  const fort = fortressOpts || {};
  const fRB = fort.researchBonuses || {};

  const pBase = baseStats?.player || {};
  const eBase = baseStats?.enemy || {};
  const armorMult = 1 + ((fRB.armorPct || 0) / 100);
  const pHp = Math.round((pBase.hp || BATTLE_CONFIG.baseHP) * armorMult);

  // --- Enemy fortress (attacker's fortress at reduced effectiveness) ---
  const eFort = enemyFortressOpts || {};
  const eFRB = eFort.researchBonuses || {};
  const eArmorMult = 1 + ((eFRB.armorPct || 0) / 100);
  const eHp = Math.round((eBase.hp || BATTLE_CONFIG.baseHP) * eArmorMult);

  const bases = {
    player: { hp: pHp, maxHp: pHp, def: Math.round((pBase.def || 0) * armorMult), x: BATTLE_CONFIG.baseX.player },
    enemy:  { hp: eHp, maxHp: eHp, def: eBase.def || 0, x: BATTLE_CONFIG.baseX.enemy },
  };
  // dmgScale lets a fortress fight at reduced effectiveness (used when the
  // attacker brings their own fortress on offense — it stays home, so only a
  // fraction counts). Defender forts never set it → stays 1 (full strength).
  const pDmgScale = fort.dmgScale || 1;
  const moatLvl = fort.moat?.level || 0;
  const spikeLvl = fort.spikes?.level || 0;
  const towersLvl = fort.towers?.level || 0;
  const logsLvl = fort.logs?.level || 0;

  const moatSlowPct = moatLvl > 0 ? (fort.moat.slowPct || moatLvl * 10) * (1 + (fRB.moatSlowPct || 0) / 100) * pDmgScale : 0;
  const baseSpikeDps = spikeLvl > 0 ? (fort.spikes.dps || 5 + 7 * spikeLvl) : 0;
  const spikeDps = baseSpikeDps * (1 + (fRB.spikeDpsPct || 0) / 100) * pDmgScale;
  const spikeSlowPct = spikeLvl > 0 ? (fort.spikes.slowPct || spikeLvl * 5) * pDmgScale : 0;

  const playerBaseX = BATTLE_CONFIG.baseX.player;
  const moatZone = moatLvl > 0 ? { x1: playerBaseX + 50, x2: playerBaseX + 100 } : null;
  const spikeZone = spikeLvl > 0 ? { x1: playerBaseX + 30, x2: playerBaseX + 80 } : null;

  const logTriggerX = playerBaseX + 120;
  const logMaxCount = logsLvl > 0 ? (fort.logs.count || 1 + logsLvl) : 0;
  const baseLogDmg = logsLvl > 0 ? (fort.logs.damage || 20 + 10 * logsLvl) : 0;
  const logDamage = Math.round(baseLogDmg * (1 + (fRB.logDmgPct || 0) / 100) * pDmgScale);
  const logKnockback = logsLvl > 0 ? (fort.logs.knockback || 30 + 10 * logsLvl) * pDmgScale : 0;
  const logCooldownSec = logsLvl > 0 ? (fort.logs.cooldownSec || 8 - logsLvl * 0.5) : 999;
  let logsFired = 0;
  let logCooldownTimer = 0;

  // --- Tower archers ---
  const towerCount = towersLvl > 0 ? (fort.towers.towerCount || towersLvl) : 0;
  const perTowerCap = towersLvl > 0 ? (fort.towers.capacityPerTower || fort.towers.capacity || 2) : 0;
  const towerCapacity = towerCount * perTowerCap;
  const garrisonedArchers = Math.min(fort.garrisonedArchers || 0, towerCapacity);
  const towerResearchDmg = fRB.towerDmgPct || 0;
  const towerRangeBonusPct = towersLvl > 0 ? (fort.towers.rangeBonusPct || 30) + towerResearchDmg : 0;
  const towerDmgBonusPct = towersLvl > 0 ? (fort.towers.dmgBonusPct || 30) + towerResearchDmg : 0;

  // --- Catapult towers ---
  const catTowersLvl = fort.catapult_towers?.level || 0;
  const catTowerCount = catTowersLvl > 0 ? (fort.catapult_towers.towerCount || 1) : 0;
  const catPerTowerCap = catTowersLvl > 0 ? (fort.catapult_towers.capacityPerTower || 1) : 0;
  const catTowerCapacity = catTowerCount * catPerTowerCap;
  const garrisonedCatapults = Math.min(fort.garrisonedCatapults || 0, catTowerCapacity);
  const catRangeBonusPct = catTowersLvl > 0 ? (fort.catapult_towers.rangeBonusPct || 20) + towerResearchDmg : 0;
  const catDmgBonusPct = catTowersLvl > 0 ? (fort.catapult_towers.dmgBonusPct || 40) + towerResearchDmg : 0;

  // --- Enemy fortress sub-system (attacker's fortress, protects enemy base) ---
  const eDmgScale = eFort.dmgScale || 1;
  const eMoatLvl = eFort.moat?.level || 0;
  const eSpikeLvl = eFort.spikes?.level || 0;
  const eTowersLvl = eFort.towers?.level || 0;
  const eLogsLvl = eFort.logs?.level || 0;

  const enemyBaseX = BATTLE_CONFIG.baseX.enemy;
  const eMoatSlowPct = eMoatLvl > 0 ? ((eFort.moat.slowPct || eMoatLvl * 10) * (1 + (eFRB.moatSlowPct || 0) / 100)) * eDmgScale : 0;
  const eBaseSpikeDps = eSpikeLvl > 0 ? (eFort.spikes.dps || 5 + 7 * eSpikeLvl) : 0;
  const eSpikeDps = eBaseSpikeDps * (1 + (eFRB.spikeDpsPct || 0) / 100) * eDmgScale;
  const eSpikeSlowPct = eSpikeLvl > 0 ? (eFort.spikes.slowPct || eSpikeLvl * 5) * eDmgScale : 0;

  const eMoatZone = eMoatLvl > 0 ? { x1: enemyBaseX - 100, x2: enemyBaseX - 50 } : null;
  const eSpikeZone = eSpikeLvl > 0 ? { x1: enemyBaseX - 80, x2: enemyBaseX - 30 } : null;

  const eLogTriggerX = enemyBaseX - 120;
  const eLogMaxCount = eLogsLvl > 0 ? (eFort.logs.count || 1 + eLogsLvl) : 0;
  const eBaseLogDmg = eLogsLvl > 0 ? (eFort.logs.damage || 20 + 10 * eLogsLvl) : 0;
  const eLogDamage = Math.round(eBaseLogDmg * (1 + (eFRB.logDmgPct || 0) / 100) * eDmgScale);
  const eLogKnockback = eLogsLvl > 0 ? (eFort.logs.knockback || 30 + 10 * eLogsLvl) * eDmgScale : 0;
  const eLogCooldownSec = eLogsLvl > 0 ? (eFort.logs.cooldownSec || 8 - eLogsLvl * 0.5) : 999;
  let eLogsFired = 0;
  let eLogCooldownTimer = 0;

  const eTowerResearchDmg = eFRB.towerDmgPct || 0;
  const eTowerCount = eTowersLvl > 0 ? (eFort.towers.towerCount || eTowersLvl) : 0;
  const ePerTowerCap = eTowersLvl > 0 ? (eFort.towers.capacityPerTower || 2) : 0;
  const eTowerCap = eTowerCount * ePerTowerCap;
  const eGarrisonedArchers = Math.min(eFort.garrisonedArchers || 0, eTowerCap);
  const eTowerRangePct = eTowersLvl > 0 ? (eFort.towers.rangeBonusPct || 30) + eTowerResearchDmg : 0;
  const eTowerDmgPct = eTowersLvl > 0 ? (eFort.towers.dmgBonusPct || 30) + eTowerResearchDmg : 0;

  const eCatTowersLvl = eFort.catapult_towers?.level || 0;
  const eCatTowerCount = eCatTowersLvl > 0 ? (eFort.catapult_towers.towerCount || 1) : 0;
  const eCatPerTowerCap = eCatTowersLvl > 0 ? (eFort.catapult_towers.capacityPerTower || 1) : 0;
  const eCatTowerCap = eCatTowerCount * eCatPerTowerCap;
  const eGarrisonedCatapults = Math.min(eFort.garrisonedCatapults || 0, eCatTowerCap);
  const eCatRangePct = eCatTowersLvl > 0 ? (eFort.catapult_towers.rangeBonusPct || 20) + eTowerResearchDmg : 0;
  const eCatDmgPct = eCatTowersLvl > 0 ? (eFort.catapult_towers.dmgBonusPct || 40) + eTowerResearchDmg : 0;

  const units = [];
  const projectiles = [];
  const activeLogProjectiles = [];
  const activeELogProjectiles = [];
  const spawnQueues = { player: [], enemy: [] };

  for (const type of TROOP_TYPES) {
    for (let i = 0; i < (pScale.scaled[type] || 0); i++) spawnQueues.player.push(type);
    for (let i = 0; i < (eScale.scaled[type] || 0); i++) spawnQueues.enemy.push(type);
  }
  for (const q of [spawnQueues.player, spawnQueues.enemy]) {
    for (let i = q.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [q[i], q[j]] = [q[j], q[i]];
    }
  }

  // Winner-effect fix (owner 2026-08-07: "у меня 3.4М мощи, приходит 3.0М и сносит").
  // Make raw power matter more so a clearly stronger side reliably wins instead of
  // losing coin-flip upsets. Compute each side's army-power proxy = Σ count×(atk+hp)
  // and give the STRONGER side an atk+hp multiplier scaled by the gap (capped,
  // env-tunable BATTLE_POWER_TILT). Equal power → no tilt, so composition/counters
  // still decide even fights. Replay stays consistent (units genuinely hit harder).
  const _powProxy = (troops, stats) => {
    let p = 0;
    for (const type of TROOP_TYPES) {
      const c = troops[type] || 0;
      if (!c) continue;
      const st = stats[type];
      const atk = st ? st.atk : TROOP_CONFIG[type].baseATK;
      const hp = st ? st.hp : TROOP_CONFIG[type].baseHP;
      p += c * ((atk || 0) + (hp || 0));
    }
    return p;
  };
  // 2026-08-11 (Oleg/Серёга: "люди слабее всё равно выносят; кто нападёт — тот и
  // выигрывает, хотя силы меньше и контр-юнитов нет"). ROOT CAUSE: the tilt below
  // was LINEAR in the power gap, so a близкий бой (1.03×, gap ≈ 3%) gave the
  // stronger side only ~2% edge — invisible against battle RNG, so close fights
  // stayed coin-flips and the attacker "always" won. Switch to a sqrt curve
  // (BATTLE_POWER_TILT now = MAX boost at the +50% cap): even a small power edge
  // yields a decisive, reliably-winning advantage (3% gap ≈ +18% atk/hp), while
  // counters (±60%, a bigger swing) still let a proper counter-comp upset a
  // slightly-stronger army. Equal power → no tilt, composition decides.
  const POWER_TILT = (() => { const r = Number(process.env.BATTLE_POWER_TILT); return Number.isFinite(r) && r >= 0 && r <= 3 ? r : 0.75; })();
  const POWER_TILT_CAP = 0.5; // ignore power gaps beyond +50%
  let pPowerMult = 1, ePowerMult = 1;
  if (POWER_TILT > 0) {
    const _pPow = _powProxy(playerTroops, playerStats);
    const _ePow = _powProxy(enemyTroops, enemyStats);
    if (_pPow > 0 && _ePow > 0 && _pPow !== _ePow) {
      const strong = Math.max(_pPow, _ePow);
      const weak = Math.min(_pPow, _ePow);
      const gap = Math.min(POWER_TILT_CAP, strong / weak - 1); // 0 .. 0.5
      const boost = POWER_TILT * Math.sqrt(gap / POWER_TILT_CAP);
      if (_pPow > _ePow) pPowerMult = 1 + boost;
      else ePowerMult = 1 + boost;
    }
  }

  function getStats(type, side) {
    const s = side === 'player' ? playerStats : enemyStats;
    const base = s[type] || { atk: TROOP_CONFIG[type].baseATK, hp: TROOP_CONFIG[type].baseHP, def: TROOP_CONFIG[type].baseDEF };
    const tilt = side === 'player' ? pPowerMult : ePowerMult;
    return tilt === 1 ? base : { atk: base.atk * tilt, hp: base.hp * tilt, def: base.def };
  }

  function spawnUnit(type, side) {
    const stats = getStats(type, side);
    const def = UNIT_DEFS[type];
    const mult = side === 'player' ? pScale.multiplier : eScale.multiplier;
    const xSpread = 20 + Math.random() * 50;
    const baseX = side === 'player' ? BATTLE_CONFIG.baseX.player + xSpread : BATTLE_CONFIG.baseX.enemy - xSpread;
    const ySpread = (Math.random() - 0.5) * 2 * MAX_Y;
    units.push({
      id: nextId++, type, side, x: baseX, y: ySpread,
      hp: Math.round(stats.hp * mult),
      maxHp: Math.round(stats.hp * mult),
      atk: Math.round(stats.atk * mult),
      def: Math.round(stats.def * mult),
      speed: def.speed, meleeRange: def.meleeRange, rangedRange: def.rangedRange,
      meleeDmgMult: def.meleeDmgMult, rangedDmgMult: def.rangedDmgMult,
      meleeCD: def.meleeCD, rangedCD: def.rangedCD,
      meleeCooldown: 0, rangedCooldown: def.rangedCD * 0.3,
      size: def.size, state: 'moving',
      projSpeed: def.projectileSpeed,
    });
  }

  // Tower/wall units are stationary. Stacking them in one tall vertical line
  // (yPos = base + i*step) made the garrison "wall" run right off the bottom of
  // the battlefield whenever a fort held many archers — Oleg 2026-09-04 «стена
  // в PvP едет». Wrap them into a compact multi-column block near the base so the
  // wall stays a tidy cluster on the castle instead of a column sliding downward.
  const towerSlot = (i, { baseY, rows, rowStep, colStep, dir }) => {
    const row = i % rows;
    const col = Math.floor(i / rows);
    return { y: baseY + row * rowStep, dx: dir * col * colStep };
  };

  // Spawn tower archers as stationary units
  if (garrisonedArchers > 0) {
    const archerStats = getStats('archers', 'player');
    const mult = pScale.multiplier;
    const baseRange = UNIT_DEFS.archers.rangedRange;
    const range = Math.round(baseRange * (1 + towerRangeBonusPct / 100));
    const dmgMult = 1 + towerDmgBonusPct / 100;
    for (let i = 0; i < garrisonedArchers; i++) {
      const slot = towerSlot(i, { baseY: -20, rows: 7, rowStep: 8, colStep: 6, dir: 1 });
      units.push({
        id: nextId++, type: 'tower_archer', side: 'player',
        x: playerBaseX + 15 + slot.dx, y: slot.y,
        hp: Math.round(archerStats.hp * mult * 1.5),
        maxHp: Math.round(archerStats.hp * mult * 1.5),
        atk: Math.round(archerStats.atk * mult * dmgMult),
        def: Math.round(archerStats.def * mult * 1.5),
        speed: 0, meleeRange: 0, rangedRange: range,
        meleeDmgMult: 0, rangedDmgMult: 1.0,
        meleeCD: 999, rangedCD: UNIT_DEFS.archers.rangedCD * 0.8,
        meleeCooldown: 999, rangedCooldown: UNIT_DEFS.archers.rangedCD * 0.3,
        size: 9, state: 'shooting',
        projSpeed: UNIT_DEFS.archers.projectileSpeed,
        isTower: true,
      });
    }
  }

  // Spawn tower catapults as stationary units
  if (garrisonedCatapults > 0) {
    const catStats = getStats('catapults', 'player');
    const mult = pScale.multiplier;
    const baseRange = UNIT_DEFS.catapults.rangedRange;
    const range = Math.round(baseRange * (1 + catRangeBonusPct / 100));
    const dmgMult = 1 + catDmgBonusPct / 100;
    for (let i = 0; i < garrisonedCatapults; i++) {
      const slot = towerSlot(i, { baseY: 20, rows: 4, rowStep: 10, colStep: 8, dir: 1 });
      units.push({
        id: nextId++, type: 'tower_catapult', side: 'player',
        x: playerBaseX + 10 + slot.dx, y: slot.y,
        hp: Math.round(catStats.hp * mult * 2),
        maxHp: Math.round(catStats.hp * mult * 2),
        atk: Math.round(catStats.atk * mult * dmgMult),
        def: Math.round(catStats.def * mult * 2),
        speed: 0, meleeRange: 0, rangedRange: range,
        meleeDmgMult: 0, rangedDmgMult: 1.0,
        meleeCD: 999, rangedCD: UNIT_DEFS.catapults.rangedCD * 0.85,
        meleeCooldown: 999, rangedCooldown: UNIT_DEFS.catapults.rangedCD * 0.3,
        size: 12, state: 'shooting',
        projSpeed: UNIT_DEFS.catapults.projectileSpeed,
        isTower: true,
        splashRadius: 25,
      });
    }
  }

  // Spawn enemy fortress tower archers
  if (eGarrisonedArchers > 0) {
    const archerStats = getStats('archers', 'enemy');
    const mult = eScale.multiplier;
    const baseRange = UNIT_DEFS.archers.rangedRange;
    const range = Math.round(baseRange * (1 + eTowerRangePct / 100));
    const dmgMult = (1 + eTowerDmgPct / 100) * eDmgScale;
    for (let i = 0; i < eGarrisonedArchers; i++) {
      const slot = towerSlot(i, { baseY: -20, rows: 7, rowStep: 8, colStep: 6, dir: -1 });
      units.push({
        id: nextId++, type: 'tower_archer', side: 'enemy',
        x: enemyBaseX - 15 + slot.dx, y: slot.y,
        hp: Math.round(archerStats.hp * mult * 1.5),
        maxHp: Math.round(archerStats.hp * mult * 1.5),
        atk: Math.round(archerStats.atk * mult * dmgMult),
        def: Math.round(archerStats.def * mult * 1.5),
        speed: 0, meleeRange: 0, rangedRange: range,
        meleeDmgMult: 0, rangedDmgMult: 1.0,
        meleeCD: 999, rangedCD: UNIT_DEFS.archers.rangedCD * 0.8,
        meleeCooldown: 999, rangedCooldown: UNIT_DEFS.archers.rangedCD * 0.3,
        size: 9, state: 'shooting',
        projSpeed: UNIT_DEFS.archers.projectileSpeed,
        isTower: true,
      });
    }
  }

  // Spawn enemy fortress tower catapults
  if (eGarrisonedCatapults > 0) {
    const catStats = getStats('catapults', 'enemy');
    const mult = eScale.multiplier;
    const baseRange = UNIT_DEFS.catapults.rangedRange;
    const range = Math.round(baseRange * (1 + eCatRangePct / 100));
    const dmgMult = (1 + eCatDmgPct / 100) * eDmgScale;
    for (let i = 0; i < eGarrisonedCatapults; i++) {
      const slot = towerSlot(i, { baseY: 20, rows: 4, rowStep: 10, colStep: 8, dir: -1 });
      units.push({
        id: nextId++, type: 'tower_catapult', side: 'enemy',
        x: enemyBaseX - 10 + slot.dx, y: slot.y,
        hp: Math.round(catStats.hp * mult * 2),
        maxHp: Math.round(catStats.hp * mult * 2),
        atk: Math.round(catStats.atk * mult * dmgMult),
        def: Math.round(catStats.def * mult * 2),
        speed: 0, meleeRange: 0, rangedRange: range,
        meleeDmgMult: 0, rangedDmgMult: 1.0,
        meleeCD: 999, rangedCD: UNIT_DEFS.catapults.rangedCD * 0.85,
        meleeCooldown: 999, rangedCooldown: UNIT_DEFS.catapults.rangedCD * 0.3,
        size: 12, state: 'shooting',
        projSpeed: UNIT_DEFS.catapults.projectileSpeed,
        isTower: true,
        splashRadius: 25,
      });
    }
  }

  let spawnTimer = 0;
  const spawnInterval = 0.5;
  const ticks = [];
  const gravity = 300;
  let spikeTimer = 0;
  let eSpikeTimer = 0;

  const zones = {};
  if (moatZone) zones.moat = moatZone;
  if (spikeZone) zones.spikes = spikeZone;
  if (eMoatZone) zones.eMoat = eMoatZone;
  if (eSpikeZone) zones.eSpikes = eSpikeZone;

  for (let tick = 0; tick < BATTLE_CONFIG.maxTicks; tick++) {
    const tickEffects = [];

    spawnTimer += dt;
    if (spawnTimer >= spawnInterval) {
      spawnTimer -= spawnInterval;
      if (spawnQueues.player.length > 0) spawnUnit(spawnQueues.player.shift(), 'player');
      if (spawnQueues.enemy.length > 0) spawnUnit(spawnQueues.enemy.shift(), 'enemy');
    }

    const alive = units.filter(u => u.hp > 0);
    const playerUnits = alive.filter(u => u.side === 'player').sort((a, b) => b.x - a.x);
    const enemyUnits = alive.filter(u => u.side === 'enemy').sort((a, b) => a.x - b.x);

    // ---- Spike DPS zone ----
    if (spikeLvl > 0) {
      spikeTimer += dt;
      if (spikeTimer >= 0.5) {
        spikeTimer -= 0.5;
        for (const u of enemyUnits) {
          if (u.hp > 0 && u.x >= spikeZone.x1 && u.x <= spikeZone.x2) {
            const dmg = Math.round(spikeDps * 0.5);
            u.hp = Math.max(0, u.hp - dmg);
            tickEffects.push({ type: 'spike_hit', x: Math.round(u.x), y: Math.round(u.y) });
            if (u.hp <= 0) { u.state = 'dead'; tickEffects.push({ type: 'death', x: Math.round(u.x), y: Math.round(u.y) }); }
          }
        }
      }
    }

    // ---- Rolling Logs ----
    if (logsLvl > 0) {
      logCooldownTimer = Math.max(0, logCooldownTimer - dt);
      if (logsFired < logMaxCount && logCooldownTimer <= 0) {
        let shouldFire = false;
        for (const u of enemyUnits) {
          if (u.hp > 0 && u.x <= logTriggerX) { shouldFire = true; break; }
        }
        if (shouldFire) {
          logsFired++;
          logCooldownTimer = logCooldownSec;
          activeLogProjectiles.push({ id: nextId++, x: playerBaseX + 30, speed: 200 });
          tickEffects.push({ type: 'log_launch', x: playerBaseX + 30, y: 0 });
        }
      }
    }

    for (let li = activeLogProjectiles.length - 1; li >= 0; li--) {
      const log = activeLogProjectiles[li];
      log.x += log.speed * dt;
      let hitAny = false;
      for (const u of enemyUnits) {
        if (u.hp > 0 && Math.abs(u.x - log.x) < 30) {
          u.hp = Math.max(0, u.hp - logDamage);
          u.x = Math.max(playerBaseX + 40, u.x - logKnockback);
          hitAny = true;
          if (u.hp <= 0) { u.state = 'dead'; tickEffects.push({ type: 'death', x: Math.round(u.x), y: Math.round(u.y) }); }
        }
      }
      if (hitAny) tickEffects.push({ type: 'log_hit', x: Math.round(log.x), y: 0 });
      if (log.x > BATTLE_CONFIG.fieldWidth + 20) activeLogProjectiles.splice(li, 1);
    }

    // ---- Enemy fortress: Spike DPS zone (damages player units) ----
    if (eSpikeLvl > 0) {
      eSpikeTimer += dt;
      if (eSpikeTimer >= 0.5) {
        eSpikeTimer -= 0.5;
        for (const u of playerUnits) {
          if (u.hp > 0 && !u.isTower && u.x >= eSpikeZone.x1 && u.x <= eSpikeZone.x2) {
            const dmg = Math.round(eSpikeDps * 0.5);
            u.hp = Math.max(0, u.hp - dmg);
            tickEffects.push({ type: 'spike_hit', x: Math.round(u.x), y: Math.round(u.y) });
            if (u.hp <= 0) { u.state = 'dead'; tickEffects.push({ type: 'death', x: Math.round(u.x), y: Math.round(u.y) }); }
          }
        }
      }
    }

    // ---- Enemy fortress: Rolling Logs (fires towards player units from enemy base) ----
    if (eLogsLvl > 0) {
      eLogCooldownTimer = Math.max(0, eLogCooldownTimer - dt);
      if (eLogsFired < eLogMaxCount && eLogCooldownTimer <= 0) {
        let shouldFire = false;
        for (const u of playerUnits) {
          if (u.hp > 0 && !u.isTower && u.x >= eLogTriggerX) { shouldFire = true; break; }
        }
        if (shouldFire) {
          eLogsFired++;
          eLogCooldownTimer = eLogCooldownSec;
          activeELogProjectiles.push({ id: nextId++, x: enemyBaseX - 30, speed: -200 });
          tickEffects.push({ type: 'log_launch', x: enemyBaseX - 30, y: 0 });
        }
      }
    }

    for (let li = activeELogProjectiles.length - 1; li >= 0; li--) {
      const log = activeELogProjectiles[li];
      log.x += log.speed * dt;
      let hitAny = false;
      for (const u of playerUnits) {
        if (u.hp > 0 && !u.isTower && Math.abs(u.x - log.x) < 30) {
          u.hp = Math.max(0, u.hp - eLogDamage);
          u.x = Math.min(enemyBaseX - 40, u.x + eLogKnockback);
          hitAny = true;
          if (u.hp <= 0) { u.state = 'dead'; tickEffects.push({ type: 'death', x: Math.round(u.x), y: Math.round(u.y) }); }
        }
      }
      if (hitAny) tickEffects.push({ type: 'log_hit', x: Math.round(log.x), y: 0 });
      if (log.x < -20) activeELogProjectiles.splice(li, 1);
    }

    // ---- Projectiles (visual only, damage already applied on shoot) ----
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy -= gravity * dt;
      p.age += dt;
      if (p.y <= 0 || p.age > 4) {
        tickEffects.push({ type: 'hit', x: Math.round(p.targetX || p.x), y: 5 });
        projectiles.splice(i, 1);
      }
    }

    // ---- Unit AI (with Y-axis spreading) ----
    for (const u of alive) {
      if (u.hp <= 0) continue;
      u.meleeCooldown = Math.max(0, u.meleeCooldown - dt);
      u.rangedCooldown = Math.max(0, u.rangedCooldown - dt);

      // Tower archers: stationary, only shoot
      if (u.isTower) {
        const opponents = u.side === 'player' ? enemyUnits : playerUnits;
        let nearest = null, nearDist = Infinity;
        for (const opp of opponents) {
          if (opp.hp <= 0) continue;
          const d = Math.abs(u.x - opp.x);
          if (d < nearDist) { nearDist = d; nearest = opp; }
        }
        if (nearest && u.rangedRange > 0 && nearDist <= u.rangedRange) {
          u.state = 'shooting';
          if (u.rangedCooldown <= 0) {
            // towers also respect the counter matrix vs the unit they shoot
            const cm = counterMult(u.type, nearest.type);
            const dmg = Math.max(1, Math.round(u.atk * u.rangedDmgMult * cm) - Math.floor(nearest.def * 0.15));
            nearest.hp -= dmg;
            u.rangedCooldown = u.rangedCD;
            tickEffects.push({ type: 'shoot', x: Math.round(u.x), y: Math.round(u.y) });
            if (nearest.hp <= 0) { nearest.hp = 0; nearest.state = 'dead'; tickEffects.push({ type: 'death', x: Math.round(nearest.x), y: Math.round(nearest.y) }); }
            if (u.splashRadius > 0) {
              for (const opp of opponents) {
                if (opp === nearest || opp.hp <= 0) continue;
                const splashDist = Math.sqrt((opp.x - nearest.x) ** 2 + (opp.y - nearest.y) ** 2);
                if (splashDist <= u.splashRadius) {
                  // re-apply counter for splash target (it might be a different type)
                  const cmSplash = counterMult(u.type, opp.type);
                  const splashDmg = Math.max(1, Math.round(dmg * 0.5 * (cmSplash / cm)));
                  opp.hp -= splashDmg;
                  if (opp.hp <= 0) { opp.hp = 0; opp.state = 'dead'; tickEffects.push({ type: 'death', x: Math.round(opp.x), y: Math.round(opp.y) }); }
                }
              }
            }
            const ddx = nearest.x - u.x;
            const angle = calcLaunchAngle(ddx, u.projSpeed, gravity);
            const vx = Math.cos(angle) * u.projSpeed * (ddx > 0 ? 1 : -1);
            const vy = Math.sin(angle) * u.projSpeed;
            const projType = u.splashRadius > 0 ? 'rock' : 'arrow';
            projectiles.push({ id: nextId++, side: u.side, type: projType, x: u.x + 5, y: 20, vx, vy, targetX: nearest.x, age: 0 });
          }
        } else {
          u.state = 'idle';
        }
        continue;
      }

      const opponents = u.side === 'player' ? enemyUnits : playerUnits;
      const friendlies = (u.side === 'player' ? playerUnits : enemyUnits).filter(f => f.id !== u.id && f.hp > 0 && !f.isTower);
      const enemyBase = u.side === 'player' ? bases.enemy : bases.player;
      const dir = u.side === 'player' ? 1 : -1;

      let nearest = null, nearDist = Infinity;
      for (const opp of opponents) {
        if (opp.hp <= 0 || opp.isTower) continue;
        const d = Math.abs(u.x - opp.x);
        if (d < nearDist) { nearDist = d; nearest = opp; }
      }

      const distToBase = Math.abs(u.x - enemyBase.x);

      let speedMult = 1;
      if (u.side === 'enemy') {
        if (moatZone && u.x >= moatZone.x1 && u.x <= moatZone.x2) speedMult *= (1 - moatSlowPct / 100);
        if (spikeZone && u.x >= spikeZone.x1 && u.x <= spikeZone.x2) speedMult *= (1 - spikeSlowPct / 100);
      }
      if (u.side === 'player' && !u.isTower) {
        if (eMoatZone && u.x >= eMoatZone.x1 && u.x <= eMoatZone.x2) speedMult *= (1 - eMoatSlowPct / 100);
        if (eSpikeZone && u.x >= eSpikeZone.x1 && u.x <= eSpikeZone.x2) speedMult *= (1 - eSpikeSlowPct / 100);
      }

      let blocked = false;
      for (const fr of friendlies) {
        const frontDist = u.side === 'player' ? (fr.x - u.x) : (u.x - fr.x);
        if (frontDist <= 0) continue;
        const dy = Math.abs(fr.y - u.y);
        if (frontDist < BATTLE_CONFIG.minDistance && dy < LANE_WIDTH) {
          blocked = true;
          break;
        }
      }

      if (nearest && nearDist <= u.meleeRange) {
        u.state = 'fighting';
        if (u.meleeCooldown <= 0 && u.meleeDmgMult > 0) {
          // counter-matrix bonus (e.g. infantry hits cavalry for +50%, etc.)
          const cm = counterMult(u.type, nearest.type);
          const rawDmg = Math.round(u.atk * u.meleeDmgMult * cm);
          const dmg = Math.max(1, rawDmg - Math.floor(nearest.def * 0.2));
          nearest.hp -= dmg;
          u.meleeCooldown = u.meleeCD;
          tickEffects.push({ type: 'melee', x: Math.round((u.x + nearest.x) / 2), y: Math.round(u.y) });
          if (nearest.hp <= 0) { nearest.hp = 0; nearest.state = 'dead'; tickEffects.push({ type: 'death', x: Math.round(nearest.x), y: Math.round(nearest.y) }); }
        }
      }
      else if (nearest && u.rangedRange > 0 && nearDist <= u.rangedRange && nearDist > u.meleeRange) {
        u.state = 'shooting';
        if (u.rangedCooldown <= 0) {
          const cm = counterMult(u.type, nearest.type);
          const rawDmg = Math.max(1, Math.round(u.atk * u.rangedDmgMult * cm));
          const dmg = Math.max(1, rawDmg - Math.floor(nearest.def * 0.15));
          nearest.hp -= dmg;
          u.rangedCooldown = u.rangedCD;
          tickEffects.push({ type: 'shoot', x: Math.round(u.x), y: Math.round(u.y) });
          if (nearest.hp <= 0) { nearest.hp = 0; nearest.state = 'dead'; tickEffects.push({ type: 'death', x: Math.round(nearest.x), y: Math.round(nearest.y) }); }

          const dx = nearest.x - u.x;
          const angle = calcLaunchAngle(dx, u.projSpeed, gravity);
          const vx = Math.cos(angle) * u.projSpeed * (dx > 0 ? 1 : -1);
          const vy = Math.sin(angle) * u.projSpeed;
          const projType = u.type === 'catapults' ? 'rock' : 'arrow';
          projectiles.push({ id: nextId++, side: u.side, type: projType, x: u.x + dir * 5, y: 12, vx, vy, targetX: nearest.x, age: 0 });
        }
      }
      else if (!nearest && distToBase <= u.meleeRange + 20) {
        u.state = 'attacking_base';
        if (u.meleeCooldown <= 0) {
          const defPct = (enemyBase.def || 0) / ((enemyBase.def || 0) + 500);
          const baseDmg = Math.max(1, Math.round(u.atk * (1 - defPct)));
          enemyBase.hp = Math.max(0, enemyBase.hp - baseDmg);
          u.meleeCooldown = u.meleeCD;
          tickEffects.push({ type: 'baseHit', x: Math.round(enemyBase.x), y: Math.round(u.y) });
        }
      }
      else if (!nearest && u.rangedRange > 0 && distToBase <= u.rangedRange) {
        u.state = 'shooting';
        if (u.rangedCooldown <= 0) {
          const defPct = (enemyBase.def || 0) / ((enemyBase.def || 0) + 500);
          const baseDmg = Math.max(1, Math.round(u.atk * u.rangedDmgMult * (1 - defPct)));
          enemyBase.hp = Math.max(0, enemyBase.hp - baseDmg);
          u.rangedCooldown = u.rangedCD;
          tickEffects.push({ type: 'baseHit', x: Math.round(enemyBase.x), y: Math.round(u.y) });

          const dx = enemyBase.x - u.x;
          const angle = calcLaunchAngle(dx, u.projSpeed, gravity);
          const vx = Math.cos(angle) * u.projSpeed * (dx > 0 ? 1 : -1);
          const vy = Math.sin(angle) * u.projSpeed;
          projectiles.push({ id: nextId++, side: u.side, type: u.type === 'catapults' ? 'rock' : 'arrow', x: u.x + dir * 5, y: 12, vx, vy, targetX: enemyBase.x, age: 0 });
        }
      }
      else if (!blocked) {
        u.state = 'moving';
        u.x += u.speed * speedMult * dir * dt;
        if (Math.abs(u.y) > 2) {
          u.y -= Math.sign(u.y) * u.speed * Y_DRIFT * dt;
        }
      } else {
        u.state = 'moving';
        let upCount = 0, downCount = 0;
        for (const fr of friendlies) {
          if (Math.abs(fr.x - u.x) < BATTLE_CONFIG.minDistance * 2) {
            if (fr.y > u.y) upCount++;
            else downCount++;
          }
        }
        const spreadDir = upCount <= downCount ? 1 : -1;
        u.y = Math.max(-MAX_Y, Math.min(MAX_Y, u.y + spreadDir * u.speed * Y_SPEED_FACTOR * dt));
        u.x += u.speed * speedMult * dir * dt * 0.5;
      }
    }

    if (tick % 6 === 0) {
      const allLogs = activeLogProjectiles.map(l => ({ id: l.id, type: 'log', side: 'player', x: Math.round(l.x), y: 0 }));
      ticks.push({
        units: alive.filter(u => u.hp > 0).map(u => ({ id: u.id, type: u.type, side: u.side, x: Math.round(u.x), y: Math.round(u.y), hp: u.hp, maxHp: u.maxHp, state: u.state, isTower: u.isTower || undefined })),
        projectiles: [...projectiles.map(p => ({ id: p.id, type: p.type, side: p.side, x: Math.round(p.x), y: Math.round(p.y * 10) / 10 })), ...allLogs],
        bases: { player: { hp: bases.player.hp, maxHp: bases.player.maxHp, def: bases.player.def }, enemy: { hp: bases.enemy.hp, maxHp: bases.enemy.maxHp, def: bases.enemy.def } },
        effects: tickEffects.length > 0 ? tickEffects : undefined,
        zones: Object.keys(zones).length > 0 ? zones : undefined,
      });
    }

    if (bases.player.hp <= 0 || bases.enemy.hp <= 0) break;

    const pAlive = alive.filter(u => u.hp > 0 && u.side === 'player' && !u.isTower).length;
    const eAlive = alive.filter(u => u.hp > 0 && u.side === 'enemy').length;
    const pRemain = pAlive + spawnQueues.player.length;
    const eRemain = eAlive + spawnQueues.enemy.length;

    if (pRemain === 0 && eRemain === 0 && projectiles.length === 0 && activeLogProjectiles.length === 0) break;

    if (pRemain > 0 && eRemain === 0 && projectiles.length === 0 && activeLogProjectiles.length === 0) break;
    if (eRemain > 0 && pRemain === 0 && projectiles.length === 0 && activeLogProjectiles.length === 0) break;
  }

  const pSurvivors = units.filter(u => u.hp > 0 && u.side === 'player' && !u.isTower).length + spawnQueues.player.length;
  const eSurvivors = units.filter(u => u.hp > 0 && u.side === 'enemy').length + spawnQueues.enemy.length;

  let winner;
  if (pSurvivors > 0 && eSurvivors === 0) {
    winner = 'player';
  } else if (eSurvivors > 0 && pSurvivors === 0) {
    winner = 'enemy';
  } else if (bases.enemy.hp <= 0 && bases.player.hp <= 0) {
    winner = pSurvivors >= eSurvivors ? 'player' : 'enemy';
  } else if (bases.enemy.hp <= 0) {
    winner = 'player';
  } else if (bases.player.hp <= 0) {
    winner = 'enemy';
  } else {
    const pTotalHp = units.filter(u => u.hp > 0 && u.side === 'player').reduce((s, u) => s + u.hp, 0);
    const eTotalHp = units.filter(u => u.hp > 0 && u.side === 'enemy').reduce((s, u) => s + u.hp, 0);
    winner = pTotalHp >= eTotalHp ? 'player' : 'enemy';
  }

  return { ticks, winner, finalBases: bases, fieldWidth: BATTLE_CONFIG.fieldWidth, zones };
}

// PvP loot percentages — env-tunable so we can rebalance without redeploying.
// Defaults bumped 2026-04-27 (cap-10k era): 0.15 → 0.22, 0.40 → 0.50.
// At cap 10k, max winner losses ≈ 1k units (~54k mixed res); 22% loot from a
// typical overflowing defender (~100k surplus) ≈ +22k, so net is positive in
// the common case. See economy notes in deploy log.
const PVP_LOOT_PCT = (() => {
  const raw = Number(process.env.PVP_LOOT_PCT);
  return Number.isFinite(raw) && raw > 0 && raw <= 1 ? raw : 0.22;
})();
const PVP_LOOT_UNDEFENDED_PCT = (() => {
  const raw = Number(process.env.PVP_LOOT_UNDEFENDED_PCT);
  return Number.isFinite(raw) && raw > 0 && raw <= 1 ? raw : 0.50;
})();

export function calculateRewards(winner, playerPower) {
  if (winner !== 'player') return { gold: 0, food: 0, wood: 0, ore: 0 };
  const mult = Math.min(2.5, Math.max(1, Math.log10(Math.max(100, playerPower)) / 2.5));
  const r = BATTLE_CONFIG.rewards;
  return { gold: Math.round(randInt(r.gold[0], r.gold[1]) * mult), food: Math.round(randInt(r.food[0], r.food[1]) * mult), wood: Math.round(randInt(r.wood[0], r.wood[1]) * mult), ore: Math.round(randInt(r.ore[0], r.ore[1]) * mult) };
}

export function calculatePvPRewards(winner, defenderResources, defenderWarehouseCap, defenderTroops) {
  if (winner !== 'player') return { gold: 0, food: 0, wood: 0, ore: 0 };
  const totalDefTroops = defenderTroops ? Object.values(defenderTroops).reduce((s, v) => s + (v || 0), 0) : 0;
  const lootPct = totalDefTroops === 0 ? PVP_LOOT_UNDEFENDED_PCT : PVP_LOOT_PCT;
  const rewards = {};
  for (const res of ['gold', 'food', 'wood', 'ore']) {
    const total = defenderResources[res] || 0;
    const prot = Math.min(total, defenderWarehouseCap[res] || 0);
    const vulnerable = Math.max(0, total - prot);
    const loot = Math.floor(vulnerable * lootPct);
    rewards[res] = Math.min(loot, Math.floor(total));
  }
  return rewards;
}

export function calculateLosses(troops, winner, powerRatio = 1, opts = {}) {
  // Owner 2026-08-05 (Oleg spec): attacking a 0-power / empty target (defender has
  // no troops) costs the attacker ZERO troops.
  if (opts.enemyTroopTotal === 0) {
    const zero = {}; for (const t of TROOP_TYPES) zero[t] = 0; return zero;
  }
  // 2026-05-21 CLOSE-FIGHT SYMMETRY:
  //
  // Bug reported by 313953188 (and similar by 7651364142):
  //   defender power 1.75M vs attacker 1.71M (defender +2.4% stronger),
  //   max fortifications 5/5/5/5/5, near-mirror compositions →
  //   simulateBattle picked attacker as winner (essentially a coin flip
  //   at that power ratio), then calculateLosses dumped a flat
  //   15% / 6% on the loser/winner regardless of how close the fight
  //   actually was. Defender ate 17.5% losses, attacker 6.5%
  //   (3× asymmetry) — feels unfair and wrong when defender had max
  //   defenses and slightly more power.
  //
  // Fix: scale the winner/loser baselines toward each other when the
  // power gap is small. `closeFactor` is 1.0 when ratio == 1.0 and
  // fades to 0 at ratio outside [0.5, 2.0]. At closeFactor=1 the
  // loser baseline drops 40% (15% → 9%) and the winner baseline
  // grows 50% (6% → 9%) — both meet at ~9% for a true coin-flip
  // fight, which matches RTS intuition: a Pyrrhic victory bleeds the
  // winner too, not just the loser. Heavy mismatches (≥1.5× power)
  // keep the original 6%/15% asymmetry intact.
  // Convention: caller passes `winner === 'player'` to mean "this side
  // (the one whose losses we're computing) won". The same function is
  // called twice per battle, once per side, so this is correct.
  const sideWon = winner === 'player';
  // 2026-08-13 (Oleg): "снизь потери армии в 3 раза и в атаке и в защите,
  // очень много убивается солдат в PvP". Cut realized attrition ~3× for all
  // non-King battles (PvP/PvE/tournament). King battles keep their stricter
  // baseline/floor untouched.
  const LOSS_DIVISOR = opts.isKingBattle ? 1 : 3;
  const basePctLoser  = BATTLE_CONFIG.lossPct.loser  / LOSS_DIVISOR;
  const basePctWinner = BATTLE_CONFIG.lossPct.winner / LOSS_DIVISOR;
  const powerDiff = Math.abs(1 - powerRatio); // 0 = equal, 1 = 2× gap
  const closeFactor = Math.max(0, 1 - powerDiff / 0.5); // 1.0 → 0.0 over [0%, 50%] gap
  const tunedLoser  = basePctLoser  * (1 - 0.40 * closeFactor); // 15% → 9% when even
  const tunedWinner = basePctWinner * (1 + 0.50 * closeFactor); //  6% → 9% when even
  const basePct = sideWon ? tunedWinner : tunedLoser;

  const ratio = Math.max(0.005, Math.min(1, powerRatio));
  let pct = basePct * ratio;
  if (sideWon && powerRatio < 0.1) {
    pct *= powerRatio / 0.1;
  }
  if (opts.lossReductionPct > 0) {
    pct *= (1 - Math.min(opts.lossReductionPct, 50) / 100);
  }
  if (opts.fortressBonus > 0) {
    // 2026-04-27: was additive (`pct += opts.fortressBonus`) which made every
    // L4-5 defender's fortress add a flat ~10–17% on top of the winner's loss
    // pct, blowing realized losses up to ~30% per type. Switch to a capped
    // multiplicative scale: fortress can grow winner losses by at most +20%
    // of base, so stacked towers/moats no longer make PvP unwinnable.
    const fortContribution = Math.min(opts.fortressBonus, 0.20);
    pct *= (1 + fortContribution);
  }
  // King battles keep their stricter floor (0.03). Regular PvP min-loss is
  // env-tunable (default lowered 2026-04-27 from 0.02 → 0.01) so cleaning up
  // weak/empty targets isn't a guaranteed −5% army hit.
  const minLossPvp = (() => {
    const raw = Number(process.env.PVP_MIN_LOSS_PCT);
    return Number.isFinite(raw) && raw >= 0 && raw <= 0.5 ? raw : 0.01;
  })();
  const MIN_LOSS_PCT = opts.isKingBattle ? 0.03 : minLossPvp;
  pct = Math.max(pct, MIN_LOSS_PCT);

  const myTotal = TROOP_TYPES.reduce((s, t) => s + (troops[t] || 0), 0);
  const enemyTotal = opts.enemyTroopTotal;
  // armyScale floor — caps how much the "I outnumber the defender" discount
  // can shrink your losses. Lowered 2026-04-27 from 0.5 → 0.30 so attacking
  // empty/weak defenders is meaningfully cheaper.
  const armyScaleFloor = (() => {
    const raw = Number(process.env.PVP_ARMY_SCALE_FLOOR);
    return Number.isFinite(raw) && raw > 0 && raw <= 1 ? raw : 0.50;
  })();
  const armyScale = (enemyTotal != null && myTotal > 0 && enemyTotal < myTotal)
    ? Math.max(armyScaleFloor, enemyTotal / myTotal)
    : 1;

  const losses = {};
  let totalLoss = 0;
  for (const type of TROOP_TYPES) {
    losses[type] = Math.floor((troops[type] || 0) * pct * armyScale);
    totalLoss += losses[type];
  }
  // 2026-06-15: when the winner massively outpowers the loser (≥1.5×),
  // don't let them walk away at ~1% losses — target ~1:1.5 loss ratio
  // (Oleg: "разрыв 1x3 → 1x1.5").
  // 2026-06-15b: scale the 4% floor by actual troop ratio when the loser
  // fielded a tiny raid army (446223925 vs 7902500416: flat 4% of 10k
  // catapults = 405 losses vs raider's 140 — feels broken despite a win).
  if (sideWon && powerRatio < 0.67 && myTotal > 0 && !opts.isKingBattle) {
    const floorArmyScale = (enemyTotal != null && enemyTotal > 0 && enemyTotal < myTotal)
      ? enemyTotal / myTotal
      : 1;
    const minTotalLoss = Math.max(1, Math.ceil(myTotal * (0.04 / LOSS_DIVISOR) * floorArmyScale));
    if (totalLoss < minTotalLoss) {
      const scaleUp = minTotalLoss / Math.max(totalLoss, 1);
      totalLoss = 0;
      for (const type of TROOP_TYPES) {
        losses[type] = Math.min(troops[type] || 0, Math.floor((losses[type] || 0) * scaleUp));
        totalLoss += losses[type];
      }
      if (totalLoss === 0) {
        let maxType = null;
        let maxCount = 0;
        for (const type of TROOP_TYPES) {
          if ((troops[type] || 0) > maxCount) { maxCount = troops[type]; maxType = type; }
        }
        if (maxType) { losses[maxType] = Math.min(maxCount, minTotalLoss); totalLoss = losses[maxType]; }
      }
    }
  }
  if (totalLoss === 0) {
    let maxType = null, maxCount = 0;
    for (const type of TROOP_TYPES) {
      if ((troops[type] || 0) > maxCount) { maxCount = troops[type]; maxType = type; }
    }
    if (maxType) { losses[maxType] = 1; totalLoss = 1; }
  }
  if (opts.maxTotalLoss && totalLoss > opts.maxTotalLoss) {
    const scale = opts.maxTotalLoss / totalLoss;
    for (const type of TROOP_TYPES) losses[type] = Math.floor(losses[type] * scale);
    const cappedTotal = TROOP_TYPES.reduce((s, t) => s + losses[t], 0);
    if (cappedTotal === 0 && opts.maxTotalLoss > 0) {
      let maxType = null, maxCount = 0;
      for (const type of TROOP_TYPES) {
        if ((troops[type] || 0) > maxCount) { maxCount = troops[type]; maxType = type; }
      }
      if (maxType) losses[maxType] = 1;
    }
  }
  return losses;
}

export { BATTLE_CONFIG, PVP_LOOT_PCT, PVP_LOOT_UNDEFENDED_PCT, randInt };
