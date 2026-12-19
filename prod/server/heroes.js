import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  getArtifactBonusesForHero,
  getSetBonuses,
  getFullKitBonuses,
  SLOT_DEFS,
  getUnlockedSlots,
  getSlotsForHero,
} from './artifacts.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HERO_OVERRIDES_PATH = path.join(__dirname, 'data', 'hero-overrides.json');

const r = Math.round;

const TIME = [120, 600, 1800, 7200, 21600, 43200, 86400, 172800, 345600, 432000];

// Olegka 2026-08-16: перерасчёт TON-цен прокачки героев уровней 8/9/10. Цены
// теперь ПЛОСКИЕ (одинаковые для всех героев, множитель `m` на TON больше не
// действует — только на ресурсы/время). Supreme Commander дороже отдельным
// прайсом. Ранее было r(15*m)/r(35*m)/r(80*m).
const HERO_TON_TIERS = [5, 10, 25];       // lv8 / lv9 / lv10 — все герои
const COMMANDER_TON_TIERS = [7, 15, 35];  // lv8 / lv9 / lv10 — Supreme Commander

function costs(m = 1, tShift = 0, tonTiers = HERO_TON_TIERS) {
  const t = (i) => TIME[Math.min(i + tShift, 9)];
  return [
    { food: r(200*m), ore: r(20*m), time: t(0) },
    { food: r(600*m), ore: r(50*m), time: t(1) },
    { food: r(1500*m), wood: r(400*m), ore: r(100*m), time: t(2) },
    { food: r(4000*m), wood: r(1200*m), ore: r(300*m), time: t(3) },
    { food: r(10000*m), wood: r(4000*m), ore: r(1000*m), time: t(4) },
    { food: r(25000*m), wood: r(10000*m), ore: r(4000*m), time: t(5) },
    { food: r(60000*m), wood: r(25000*m), ore: r(10000*m), time: t(6) },
    { food: r(150000*m), wood: r(60000*m), ore: r(30000*m), ton: tonTiers[0], time: t(7) },
    { food: r(350000*m), wood: r(150000*m), ore: r(70000*m), ton: tonTiers[1], time: t(8) },
    { food: r(800000*m), wood: r(350000*m), ore: r(180000*m), ton: tonTiers[2], time: t(9) },
  ];
}

// Primary (farm) resource бонус ресурсных героев. Олег 2026-08-25 (правка):
// «все ресурсные герои 10 уровня дают +1000% к тому, что идёт у них фарм».
// 10-й уровень гейтится TON (чистый донат), поэтому делаем резкий скачок
// 65→1000% ровно на максимальном уровне — как боевая топ-кривая. Отменяет
// прежний плоский +1000/ч (PROD_FLAT_L10), теперь это процент к добыче.
const PCT_PRIMARY =  [3, 7, 12, 18, 25, 33, 42, 52, 65, 80]; // 10 ур. 1000->80 (Дрон/владелец 2026-09-02: автопилот раздул до 1000, топило экономику ×26)
const PCT_SECONDARY = [2, 5, 9, 14, 20, 27, 35, 44, 55, 70];

// Single-resource heroes (food/wood/ore/gold) — усиленная кривая среднего звена.
// Олег 2026-08-26: «вкачал героя до 8 уровня — прибавки добычи не заметил от
// слова совсем». Причина: процент героя СКЛАДЫВАЕТСЯ (аддитивно) с уже большими
// множителями исследований+клана (база ×4-5), поэтому шаг одного уровня (+10-13
// п.п.) растворялся до ~+3-5% на баре, а вся отдача копилась в скачке L10 (1000%).
// Поднимаем уровни 4-9 (гейтятся вложениями/TON) так, чтобы КАЖДЫЙ уровень давал
// заметный шаг (~+12-20% к добыче ресурса), не трогая L1-3, максималку L10 и
// Grand Steward (all_res остаётся на PCT_PRIMARY, иначе бонус ×4 по всем ресурсам
// раздул бы эмиссию). per_worker (PCT_SECONDARY) не трогаем — у него есть смежные
// потребители (портрет/воркеры).
const PCT_PRIMARY_RES = [3, 7, 12, 20, 30, 48, 82, 140, 240, 400]; // 10 ур. 1000->400 (см. выше)
const COMMISSION =   [0.3, 0.7, 1.2, 1.8, 2.5, 3.3, 4.2, 5.2, 6.5, 8];

// Combat top-end curve (Oleg 2026-08-10): «чтобы герои, которых вкачал донат,
// были НАМНОГО сильнее тех, кто дошёл до 8 уровня и не донатил дальше». Уровни
// 8-10 гейтятся TON, поэтому лвл 1-8 оставляем как есть, а 9 и 10 (чистый донат)
// делаем резким скачком — только для БОЕВЫХ героев (атака/защита войск), чтобы
// не раздувать ресурсную эмиссию. Ресурсные герои остаются на PCT_PRIMARY/SECONDARY.
const PCT_COMBAT_PRIMARY   = [3, 7, 12, 18, 25, 33, 42, 52, 95, 160];
const PCT_COMBAT_SECONDARY = [2, 5, 9, 14, 20, 27, 35, 44, 82, 140];
const PCT_COMBAT_GUARDIAN  = [5, 10, 16, 23, 30, 38, 47, 57, 105, 175];
const PCT_COMBAT_BUILDING  = [2, 5, 9, 14, 20, 27, 35, 44, 78, 130];

const HERO_CONFIG = {
  hero_crown_guardian: {
    id: 'hero_crown_guardian',
    name: 'Crown Guardian',
    description: 'Exclusive hero for early minters. Boosts attack and defense of all troops. Cannot be obtained elsewhere.',
    type: 'combat',
    researchKey: 'grand_strategy',
    exclusive: true,
    requiredBuildingLevel: 0,
    maxLevel: 10,
    effects: [
      { type: 'all_troops_atk_pct', values: PCT_COMBAT_GUARDIAN },
      { type: 'all_troops_def_pct', values: PCT_COMBAT_GUARDIAN },
      { type: 'building_def_pct', values: PCT_COMBAT_BUILDING },
    ],
    costs: costs(1.5, 1),
  },

  hero_food: {
    id: 'hero_food',
    name: 'Harvest Keeper',
    description: 'Master of agriculture. Increases food production and gathering efficiency.',
    type: 'resource',
    researchKey: 'harvest_mastery',
    requiredBuildingLevel: 2,
    maxLevel: 10,
    effects: [
      { type: 'food_production_pct', values: PCT_PRIMARY_RES },
      { type: 'food_per_worker_pct', values: PCT_SECONDARY },
    ],
    costs: costs(1),
  },

  hero_wood: {
    id: 'hero_wood',
    name: 'Forest Warden',
    description: 'Guardian of ancient forests. Speeds up wood harvesting and processing.',
    type: 'resource',
    researchKey: 'lumber_mastery',
    requiredBuildingLevel: 2,
    maxLevel: 10,
    effects: [
      { type: 'wood_production_pct', values: PCT_PRIMARY_RES },
      { type: 'wood_per_worker_pct', values: PCT_SECONDARY },
    ],
    costs: costs(1),
  },

  hero_ore: {
    id: 'hero_ore',
    name: 'Ore Master',
    description: 'Expert of mountain depths. Increases ore mining and miner productivity.',
    type: 'resource',
    researchKey: 'mining_mastery',
    requiredBuildingLevel: 3,
    maxLevel: 10,
    effects: [
      { type: 'ore_production_pct', values: PCT_PRIMARY_RES },
      { type: 'ore_per_worker_pct', values: PCT_SECONDARY },
    ],
    costs: costs(1.3),
  },

  hero_infantry: {
    id: 'hero_infantry',
    name: 'Warlord',
    description: 'Experienced commander. Strengthens infantry and archers in battle.',
    type: 'combat',
    researchKey: 'infantry_doctrine',
    requiredBuildingLevel: 3,
    maxLevel: 10,
    effects: [
      { type: 'infantry_atk_pct', values: PCT_COMBAT_SECONDARY },
      { type: 'infantry_def_pct', values: PCT_COMBAT_SECONDARY },
      { type: 'archers_atk_pct', values: PCT_COMBAT_SECONDARY },
      { type: 'archers_def_pct', values: PCT_COMBAT_SECONDARY },
    ],
    costs: costs(1.3),
  },

  hero_gold: {
    id: 'hero_gold',
    name: 'Treasurer',
    description: 'Wise financier. Increases gold income and reduces trade commission.',
    type: 'resource',
    researchKey: 'gold_mastery',
    requiredBuildingLevel: 4,
    maxLevel: 10,
    effects: [
      { type: 'gold_production_pct', values: PCT_PRIMARY_RES },
      { type: 'market_commission_reduce', values: COMMISSION },
    ],
    costs: costs(1.6),
  },

  hero_cavalry: {
    id: 'hero_cavalry',
    name: 'Cavalry Marshal',
    description: 'Marshal of cavalry. Strengthens riders and catapults.',
    type: 'combat',
    researchKey: 'cavalry_doctrine',
    requiredBuildingLevel: 4,
    maxLevel: 10,
    effects: [
      { type: 'cavalry_atk_pct', values: PCT_COMBAT_SECONDARY },
      { type: 'cavalry_def_pct', values: PCT_COMBAT_SECONDARY },
      { type: 'catapults_atk_pct', values: PCT_COMBAT_SECONDARY },
      { type: 'catapults_def_pct', values: PCT_COMBAT_SECONDARY },
    ],
    costs: costs(1.6),
  },

  hero_all_res: {
    id: 'hero_all_res',
    name: 'Grand Steward',
    description: 'Economy genius. Boosts all resource production and speeds up construction.',
    type: 'resource',
    researchKey: 'stewards_legacy',
    requiredBuildingLevel: 5,
    maxLevel: 10,
    effects: [
      { type: 'all_production_pct', values: PCT_PRIMARY },
      { type: 'construction_speed_pct', values: PCT_SECONDARY },
    ],
    costs: costs(2),
  },

  hero_commander: {
    id: 'hero_commander',
    name: 'Supreme Commander',
    description: 'Legendary strategist. Strengthens all troops and city fortifications.',
    type: 'combat',
    researchKey: 'grand_strategy',
    requiredBuildingLevel: 5,
    maxLevel: 10,
    effects: [
      { type: 'all_troops_atk_pct', values: PCT_COMBAT_PRIMARY },
      { type: 'all_troops_def_pct', values: PCT_COMBAT_PRIMARY },
      { type: 'building_hp_pct', values: PCT_COMBAT_BUILDING },
      { type: 'building_def_pct', values: PCT_COMBAT_BUILDING },
    ],
    costs: costs(2, 0, COMMANDER_TON_TIERS),
  },
};

// --- Bonus calculation ---
// 10 heroic research branches; each key maps to a `hero_boost_<key>` bonus
// provided by `getResearchBonuses`. Values are percent (0..100). When present
// every effect of the matching hero is multiplied by (1 + pct/100).
export const HEROIC_RESEARCH_KEYS = [
  'harvest_mastery',
  'lumber_mastery',
  'mining_mastery',
  'gold_mastery',
  'stewards_legacy',
  'infantry_doctrine',
  'cavalry_doctrine',
  'grand_strategy',
  'artifact_lore',
  'runesmithing',
];

// Compute the heroic research multiplier for a specific hero instance.
export function getHeroResearchMult(hero, researchBonuses) {
  if (!hero?.researchKey || !researchBonuses) return 1;
  const pct = Math.max(0, Number(researchBonuses['hero_boost_' + hero.researchKey]) || 0);
  return 1 + pct / 100;
}

// Returns a bonuses bag identical in shape to the legacy one but takes
// optional artifacts + research multipliers into account. Safe to call as
// `getHeroBonuses(playerHeroes)` — backward compatible.
//
//   opts.artifactInventory  — player.artifactInventory array
//   opts.researchBonuses    — { hero_boost_<key>: pct, ... }
//   opts.includeSets        — whether to also add set bonuses (default true)
export const HERO_PRODUCTION_CUT = 0.1;
export const HERO_PROD_KEY = /^(all|gold|food|wood|ore)_(production_pct|production_flat|per_worker_pct|speed_pct)$/;
// Олег 12.12.2026 («Новый мир»): в бою герои и артефакты вместе дают не больше +100% — отдельно к атаке, защите и здоровью
// (общий бонус + бонус рода войск), и столько же к прочности зданий. Сами герои и вещи не меняются. Поднять: env HERO_COMBAT_CAP_PCT.
export const HERO_COMBAT_CAP = Number(process.env.HERO_COMBAT_CAP_PCT) > 0 ? Number(process.env.HERO_COMBAT_CAP_PCT) : 100;
const HERO_COMBAT_KEY = /^(all_troops|infantry|archers|cavalry|catapults)_(atk|def|hp)_pct$|^building_(hp|def)_pct$/;
function capCombatBonuses(b, hydra = {}) {
  // Олег 18.12.2026: вклад надетых HydraNFT в бой идёт сверх потолка +100% (потолок режет только остальных героев и вещи).
  for (const k of Object.keys(hydra)) if (b[k] != null) b[k] -= hydra[k];
  for (const st of ['atk', 'def', 'hp']) {
    const all = `all_troops_${st}_pct`;
    if (b[all] > HERO_COMBAT_CAP) b[all] = HERO_COMBAT_CAP;
    const left = Math.max(0, HERO_COMBAT_CAP - (b[all] || 0));
    for (const t of ['infantry', 'archers', 'cavalry', 'catapults']) { const k = `${t}_${st}_pct`; if (b[k] > left) b[k] = left; }
  }
  for (const k of ['building_hp_pct', 'building_def_pct']) if (b[k] > HERO_COMBAT_CAP) b[k] = HERO_COMBAT_CAP;
  for (const k of Object.keys(hydra)) b[k] = +((b[k] || 0) + hydra[k]).toFixed(4);
}
export function getHeroBonuses(playerHeroes, opts = {}) {
  const bonuses = {};
  if (!playerHeroes) return bonuses;

  const researchBonuses = opts.researchBonuses || null;
  const artifactInventory = opts.artifactInventory || null;
  const runeMult = researchBonuses ? Math.max(0, Number(researchBonuses.hero_boost_runesmithing) || 0) : 0;
  // Олег 18.12.2026: HydraNFT по добыче работают как до 12.12 - урезка HERO_PRODUCTION_CUT их не касается.
  const hydraInv = (artifactInventory || []).filter((i) => i && i.hydraNft);
  const hydraProd = {};
  const hydraCombat = {};

  for (const [heroId, state] of Object.entries(playerHeroes)) {
    const hero = HERO_CONFIG[heroId];
    if (!hero || !state.level || state.level <= 0) continue;
    const lvl = Math.min(state.level, hero.maxLevel);
    const heroMult = getHeroResearchMult(hero, researchBonuses);

    for (const eff of hero.effects) {
      const val = (eff.values[lvl - 1] || 0) * heroMult;
      bonuses[eff.type] = (bonuses[eff.type] || 0) + val;
    }

    // Artifacts equipped on this hero — full strength (no per-source cap).
    // The abuse case (stacking speed gear across many heroes → training in
    // "seconds") is bounded at the FORMULA instead, via a train-time floor in
    // troops.js:getTrainTime (mirrors construction's 10% floor). That way normal
    // invested players keep their artifact speed exactly as before, and only the
    // extreme stack gets clamped away from the 1s floor.
    if (artifactInventory) {
      const artBonuses = getArtifactBonusesForHero(state, artifactInventory, runeMult);
      for (const [type, value] of Object.entries(artBonuses)) {
        bonuses[type] = (bonuses[type] || 0) + value;
      }
      if (hydraInv.length) {
        for (const [type, value] of Object.entries(getArtifactBonusesForHero(state, hydraInv, runeMult))) {
          if (HERO_PROD_KEY.test(type)) hydraProd[type] = (hydraProd[type] || 0) + value;
          else if (HERO_COMBAT_KEY.test(type)) hydraCombat[type] = (hydraCombat[type] || 0) + value;
        }
      }
    }
  }

  // Set bonuses (not multiplied by Runesmithing; they're standalone rewards)
  if (opts.includeSets !== false && artifactInventory) {
    const setBonuses = getSetBonuses(playerHeroes, artifactInventory);
    for (const [type, value] of Object.entries(setBonuses)) {
      bonuses[type] = (bonuses[type] || 0) + value;
    }
    // Full Kit bonus — reward for fully equipping ONE hero (full strength).
    const fullKit = getFullKitBonuses(playerHeroes, artifactInventory);
    for (const [type, value] of Object.entries(fullKit)) {
      bonuses[type] = (bonuses[type] || 0) + value;
    }
  }

  // Олег 12.12.2026: добыча от героев (и надетых на них артефактов) в 10 раз меньше. Бой, стройка и обучение не тронуты.
  for (const k of Object.keys(bonuses)) if (HERO_PROD_KEY.test(k)) bonuses[k] = +(bonuses[k] * HERO_PRODUCTION_CUT + (hydraProd[k] || 0) * (1 - HERO_PRODUCTION_CUT)).toFixed(4);
  capCombatBonuses(bonuses, hydraCombat);
  return bonuses;
}

// Convenience wrapper: resolves artifacts + research from a player object.
// If researchBonuses is not supplied, it is computed on the fly (requires the
// research module to be loaded). Pass it explicitly in hot paths to avoid
// re-computation.
let _getResearchBonusesFn = null;
export function _registerResearchGetter(fn) {
  _getResearchBonusesFn = fn;
}
export function getPlayerHeroBonuses(player, researchBonuses) {
  if (!player) return {};
  let rb = researchBonuses;
  if (!rb && _getResearchBonusesFn) {
    try { rb = _getResearchBonusesFn(player.research || {}); } catch {}
  }
  return getHeroBonuses(player.heroes || {}, {
    artifactInventory: player.artifactInventory || [],
    researchBonuses: rb || null,
  });
}

// Aggregates hero+artifact+research effects into the 4 HoMM3-like "portrait"
// stats so the UI can display them. Values are percent.
//   Attack    — sum of *_atk_pct
//   Defense   — sum of *_def_pct + building_def_pct
//   Power     — sum of *_production_pct + *_per_worker_pct
//   Knowledge — construction_speed_pct + train_speed_pct + market_commission_reduce (*10 for weight)
export function computeHeroPortraitStats(heroInstance, heroConfig, researchBonuses, artifactInventory) {
  const out = { attack: 0, defense: 0, power: 0, knowledge: 0, bonuses: {} };
  if (!heroInstance || !heroConfig) return out;
  const lvl = Math.min(heroInstance.level || 0, heroConfig.maxLevel);
  const heroMult = getHeroResearchMult(heroConfig, researchBonuses);
  const bag = {};
  if (lvl > 0) {
    for (const eff of heroConfig.effects) {
      const val = (eff.values[lvl - 1] || 0) * heroMult;
      bag[eff.type] = (bag[eff.type] || 0) + val;
    }
  }
  const runeMult = researchBonuses ? Math.max(0, Number(researchBonuses.hero_boost_runesmithing) || 0) : 0;
  if (artifactInventory) {
    const artB = getArtifactBonusesForHero(heroInstance, artifactInventory, runeMult);
    for (const [t, v] of Object.entries(artB)) bag[t] = (bag[t] || 0) + v;
  }
  out.bonuses = bag;
  for (const [type, value] of Object.entries(bag)) {
    if (type.endsWith('_atk_pct')) out.attack += value;
    else if (type.endsWith('_def_pct') || type === 'building_def_pct') out.defense += value;
    else if (type.endsWith('_production_pct') || type.endsWith('_per_worker_pct')) out.power += value;
    else if (type === 'construction_speed_pct' || type === 'train_speed_pct') out.knowledge += value;
    else if (type === 'market_commission_reduce') out.knowledge += value * 10;
    else if (type === 'building_hp_pct') out.defense += value;
  }
  // Round to 1 decimal for display
  out.attack = Math.round(out.attack * 10) / 10;
  out.defense = Math.round(out.defense * 10) / 10;
  out.power = Math.round(out.power * 10) / 10;
  out.knowledge = Math.round(out.knowledge * 10) / 10;
  return out;
}

// Returns slot ids unlocked for a given hero instance. Respects Artifact Lore
// research which reduces the hero-level requirement (1 level per 2 research
// levels → max -5 levels at research lv 10).
export function getHeroUnlockedSlots(heroInstance, researchBonuses, heroId = null) {
  const heroLevel = heroInstance?.level || 0;
  const artifactLorePct = researchBonuses ? Math.max(0, Number(researchBonuses.hero_boost_artifact_lore) || 0) : 0;
  // every 10% = -0.5 hero-level-equivalent, round down (cap at -5)
  const shift = Math.min(5, Math.floor(artifactLorePct / 10));
  return getSlotsForHero(heroId)
    .filter((s) => heroLevel + shift >= s.minHeroLevel)
    .map((s) => s.id);
}

// --- Cost lookup ---

export function getHeroCost(heroId, level) {
  const hero = HERO_CONFIG[heroId];
  if (!hero || level < 1 || level > hero.maxLevel) return null;
  return hero.costs[level - 1];
}

// --- Auto-complete ---

export function completeHeroUpgrades(playerHeroes) {
  if (!playerHeroes) return false;
  const now = Math.floor(Date.now() / 1000);
  let changed = false;

  for (const [heroId, state] of Object.entries(playerHeroes)) {
    if (state.upgrading && state.finishAt && state.finishAt <= now) {
      state.level = (state.level || 0) + 1;
      state.upgrading = false;
      state.finishAt = null;
      state.startedAt = null;
      changed = true;
    }
  }
  return changed;
}

// --- Persistence for admin overrides ---

let overrides = {};

export function loadHeroOverrides() {
  try {
    if (fs.existsSync(HERO_OVERRIDES_PATH)) {
      overrides = JSON.parse(fs.readFileSync(HERO_OVERRIDES_PATH, 'utf-8'));
      for (const [id, vals] of Object.entries(overrides)) {
        if (HERO_CONFIG[id]) {
          if (vals.costs) HERO_CONFIG[id].costs = vals.costs;
          if (vals.effects) HERO_CONFIG[id].effects = vals.effects;
          if (vals.icon !== undefined) HERO_CONFIG[id].icon = vals.icon;
        }
      }
    }
  } catch {}
}

export function saveHeroOverrides(newOverrides) {
  overrides = newOverrides;
  for (const [id, vals] of Object.entries(overrides)) {
    if (HERO_CONFIG[id]) {
      if (vals.costs) HERO_CONFIG[id].costs = vals.costs;
      if (vals.effects) HERO_CONFIG[id].effects = vals.effects;
      if (vals.icon !== undefined) HERO_CONFIG[id].icon = vals.icon;
    }
  }
  fs.writeFileSync(HERO_OVERRIDES_PATH, JSON.stringify(overrides, null, 2), 'utf-8');
}

loadHeroOverrides();

export { HERO_CONFIG };
