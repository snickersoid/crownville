import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESEARCH_OVERRIDES_PATH = path.join(__dirname, 'data', 'research-overrides.json');

const r = Math.round;

const TIME = [60, 300, 1200, 3600, 14400, 43200, 86400, 216000, 432000, 604800];

function costs(m = 1, tShift = 0) {
  const t = (i) => TIME[Math.min(i + tShift, 9)];
  return [
    { food: r(100*m), ore: r(10*m), time: t(0) },
    { food: r(300*m), ore: r(30*m), time: t(1) },
    { food: r(800*m), wood: r(200*m), ore: r(60*m), time: t(2) },
    { food: r(2000*m), wood: r(600*m), ore: r(150*m), time: t(3) },
    { food: r(5000*m), wood: r(2000*m), ore: r(500*m), time: t(4) },
    { food: r(12000*m), wood: r(5000*m), ore: r(2000*m), time: t(5) },
    { food: r(30000*m), wood: r(12000*m), ore: r(5000*m), time: t(6) },
    { food: r(80000*m), wood: r(30000*m), ore: r(15000*m), time: t(7) },
    // Oleg 2026-08-15: TON-гейт уровней 9/10 = фикс. 5 / 10 TON (без ×m), как у героев.
    // Голд-эквивалент — автоматически (goldCostForTon). heroic/artifact ветки ×5/×3 от этой базы.
    { food: r(200000*m), wood: r(80000*m), ore: r(40000*m), ton: 5, time: t(8) },
    { food: r(500000*m), wood: r(200000*m), ore: r(100000*m), ton: 10, time: t(9) },
  ];
}

// Heroic / artifact research costs — tuned significantly harder than base.
//   - time    × 3
//   - gold    added, = 10 × base food value  (heavy economy sink)
//   - food    × 5
//   - wood    × 5
//   - ore     × 5
//   - ton     × 5
// Rationale: heroic branch unlocks artifact amplification and therefore has
// much higher long-term value than the baseline economic tree. We want
// the price of this power to be painful enough that it is a real
// decision for advanced players, not a default click-through.
function heroicCosts(m = 1) {
  return costs(m).map((c) => {
    const out = { time: c.time * 3 };
    if (c.food != null) {
      out.food = r(c.food * 5);
      out.gold = r(c.food * 10);
    }
    if (c.wood != null) out.wood = r(c.wood * 5);
    if (c.ore  != null) out.ore  = r(c.ore  * 5);
    if (c.ton  != null) out.ton  = r(c.ton  * 5);
    return out;
  });
}

// Softer heroic costs for artifact meta-research — still expensive but not
// "1M food + 2M gold" at level 7 for mid-game players.
function heroicCostsArtifacts(m = 1) {
  return costs(m).map((c) => {
    const out = { time: Math.round(c.time * 2) };
    if (c.food != null) {
      out.food = r(c.food * 3);
      out.gold = r(c.food * 3);
    }
    if (c.wood != null) out.wood = r(c.wood * 3);
    if (c.ore  != null) out.ore  = r(c.ore  * 3);
    if (c.ton  != null) out.ton  = r(c.ton  * 3);
    return out;
  });
}

const PCT_LOW =  [2, 5, 9, 14, 20, 27, 35, 44, 55, 70];
const PCT_MED =  [3, 7, 12, 18, 25, 33, 42, 52, 65, 80];
const PCT_HIGH = [5, 10, 16, 23, 31, 40, 50, 62, 76, 95];
const FLAT_WORKERS = [1, 2, 3, 5, 7, 10, 13, 17, 22, 30];
const PCT_SMALL = [1, 2, 3, 5, 7, 9, 12, 15, 19, 25];
const COMMISSION_REDUCE = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5];

// Olegka 2026-08-23 (voice): «сила от прокачек/улучшений должна быть ярче
// выражена относительно героев». Боевые герои на ур.9-10 (чистый TON-донат)
// спайкуют до 160-175% (PCT_COMBAT_*), а военные исследования упирались в
// 70% (PCT_LOW, общий ствол) / 80% (PCT_MED, ветки родов войск) — из-за чего
// у держателей Guardian и на катапультах герои перевешивали прокачку. Ввожу
// отдельные боевые кривые исследований (общий ствол max100, ветки max130),
// чтобы сила армии в первую очередь шла от ПРОКАЧКИ, а платных героев не
// трогаю (чтобы не обесценить донат). Влияет только на PvP-силу (getArmyPower),
// ресурсную эмиссию не затрагивает.
const PCT_RES_COMBAT_GEN  = [3, 7, 13, 20, 29, 39, 51, 65, 82, 100]; // all_troops atk/def/hp (было PCT_LOW max70)
const PCT_RES_COMBAT_SPEC = [4, 9, 16, 25, 36, 49, 64, 82, 105, 130]; // per-type atk/def/hp (было PCT_MED max80)

const RESEARCH_TREE = {
  // ============================================================
  //  LABORATORY — Economy (21 technologies)
  // ============================================================

  // --- General trunk ---
  // Olegka 2026-08-19: «3 основных скила основы, остальное бесполезное — запихнуть
  // всё в основы». Основы земледелия/лесозаготовки/добычи теперь МЕГА-узлы: один
  // уровень даёт сразу все эффекты бывшей ветки (extraEffects). Отдельные под-
  // исследования (эффективная добыча/урожайность/помол/расширения/лесоповал/
  // заточка/глубокие шахты/обогащение и т.д.) удалены; прогресс игроков свёрнут
  // миграцией _migrateResearchMerge20260819 (survivor.level = max по группе).
  farming_basics: {
    id: 'farming_basics', name: 'Farming Basics', description: 'Boosts all food economy: production, yield per worker, milling speed and mill workers',
    building: 'laboratory', branch: 'general', maxLevel: 10,
    requires: [], requiredBuildingLevel: 1,
    effect: { type: 'food_production_pct', values: PCT_LOW },
    extraEffects: [
      { type: 'all_production_pct', values: PCT_MED },      // ← efficient_extraction
      { type: 'food_per_worker_pct', values: PCT_MED },     // ← crop_yield
      { type: 'food_speed_pct', values: PCT_MED },          // ← milling
      { type: 'mill_max_workers', values: FLAT_WORKERS },   // ← mill_expansion
    ],
    costs: costs(1),
  },
  logging_basics: {
    id: 'logging_basics', name: 'Logging Basics', description: 'Boosts all wood economy: production, yield per worker, processing speed and sawmill workers',
    building: 'laboratory', branch: 'general', maxLevel: 10,
    requires: [{ id: 'farming_basics', minLevel: 3 }], requiredBuildingLevel: 1,
    effect: { type: 'wood_production_pct', values: PCT_LOW },
    extraEffects: [
      { type: 'wood_per_worker_pct', values: PCT_MED },       // ← felling
      { type: 'wood_speed_pct', values: PCT_MED },            // ← tool_sharpening
      { type: 'sawmill_max_workers', values: FLAT_WORKERS },  // ← sawmill_expansion
    ],
    costs: costs(1.2),
  },
  mining_basics: {
    id: 'mining_basics', name: 'Mining Basics', description: 'Boosts all ore economy: production, yield per worker, mining speed and mine workers',
    building: 'laboratory', branch: 'general', maxLevel: 10,
    requires: [{ id: 'logging_basics', minLevel: 3 }], requiredBuildingLevel: 2,
    effect: { type: 'ore_production_pct', values: PCT_LOW },
    extraEffects: [
      { type: 'ore_per_worker_pct', values: PCT_MED },      // ← deep_mines
      { type: 'ore_speed_pct', values: PCT_MED },           // ← ore_enrichment
      { type: 'mine_max_workers', values: FLAT_WORKERS },   // ← mine_expansion
    ],
    costs: costs(1.5),
  },

  // --- Trade branch (Торговые пути + Объём торговли объединены) ---
  trade_routes: {
    id: 'trade_routes', name: 'Trade Routes', description: 'Reduces market commission and increases trade deal volume',
    building: 'laboratory', branch: 'trade', maxLevel: 10,
    requires: [{ id: 'farming_basics', minLevel: 3 }], requiredBuildingLevel: 3,
    effect: { type: 'market_commission_reduce', values: COMMISSION_REDUCE },
    extraEffects: [
      { type: 'trade_volume_pct', values: [2, 4, 7, 10, 14, 18, 23, 28, 34, 40] }, // ← trade_volume
    ],
    costs: costs(2),
  },

  // --- Construction branch (Строительство + Архитектура + Научный подход + Высшая наука) ---
  construction: {
    id: 'construction', name: 'Construction', description: 'Speeds up construction & research and reduces building upgrade costs',
    building: 'laboratory', branch: 'construction', maxLevel: 10,
    requires: [{ id: 'logging_basics', minLevel: 3 }], requiredBuildingLevel: 2,
    effect: { type: 'construction_speed_pct', values: PCT_SMALL },
    extraEffects: [
      { type: 'upgrade_cost_reduce_pct', values: PCT_SMALL },                       // ← architecture
      // scientific_method (PCT_SMALL) + higher_science (PCT_MED), сложены поэлементно
      { type: 'research_speed_pct', values: [4, 9, 15, 23, 32, 42, 54, 67, 84, 105] },
    ],
    costs: costs(1.5),
  },

  // --- Population branch (Рост населения + Жилые кварталы объединены) ---
  // Olegka 2026-08-19: «эти тоже объедини в один — это всё что про рабочих».
  // population_growth теперь МЕГА-узел: скорость роста населения + макс. население
  // в доме (бывший housing). Узел housing удалён, прогресс свёрнут миграцией
  // _migrateResearchMergePop20260819 (survivor.level = max по группе).
  population_growth: {
    id: 'population_growth', name: 'Population Growth', description: 'Speeds up population growth and increases max population per house',
    building: 'laboratory', branch: 'population', maxLevel: 10,
    requires: [{ id: 'farming_basics', minLevel: 3 }], requiredBuildingLevel: 2,
    effect: { type: 'pop_growth_pct', values: PCT_MED },
    extraEffects: [
      { type: 'pop_max_pct', values: PCT_MED },   // ← housing
    ],
    costs: costs(1.2),
  },

  // ============================================================
  //  FORGE — Military (19 technologies)
  // ============================================================

  // --- General trunk ---
  combat_training: {
    id: 'combat_training', name: 'Combat Training', description: 'Increases ATK of all troops',
    building: 'forge', branch: 'general', maxLevel: 10,
    requires: [], requiredBuildingLevel: 1,
    effect: { type: 'all_troops_atk_pct', values: PCT_RES_COMBAT_GEN },
    costs: costs(1),
  },
  defensive_tactics: {
    id: 'defensive_tactics', name: 'Defensive Tactics', description: 'Increases DEF of all troops',
    building: 'forge', branch: 'general', maxLevel: 10,
    requires: [{ id: 'combat_training', minLevel: 3 }], requiredBuildingLevel: 2,
    effect: { type: 'all_troops_def_pct', values: PCT_RES_COMBAT_GEN },
    costs: costs(1.5),
  },
  hardening: {
    id: 'hardening', name: 'Hardening', description: 'Increases HP of all troops',
    building: 'forge', branch: 'general', maxLevel: 10,
    requires: [{ id: 'defensive_tactics', minLevel: 3 }], requiredBuildingLevel: 3,
    effect: { type: 'all_troops_hp_pct', values: PCT_RES_COMBAT_GEN },
    costs: costs(2),
  },

  // --- Infantry branch ---
  // Olegka 2026-08-19 (2-я волна): «объединить мечи/щиты + броня пехоты +
  // выносливость пехоты в ОДНО исследование». swords_shields теперь МЕГА-узел:
  // атака + защита + HP пехоты одним уровнем. Узлы infantry_armor/infantry_stamina
  // удалены, прогресс свёрнут миграцией _migrateResearchMergeMil20260819.
  swords_shields: {
    id: 'swords_shields', name: 'Swords & Shields', description: 'Increases infantry ATK, DEF and HP',
    building: 'forge', branch: 'infantry', maxLevel: 10,
    requires: [{ id: 'combat_training', minLevel: 2 }], requiredBuildingLevel: 1,
    effect: { type: 'infantry_atk_pct', values: PCT_RES_COMBAT_SPEC },
    extraEffects: [
      { type: 'infantry_def_pct', values: PCT_RES_COMBAT_SPEC },  // ← infantry_armor
      { type: 'infantry_hp_pct', values: PCT_RES_COMBAT_SPEC },   // ← infantry_stamina
    ],
    costs: costs(1),
  },

  // --- Archers branch ---
  // Olegka 2026-08-19: составные луки + лёгкая броня + выносливость лучников → одно.
  composite_bows: {
    id: 'composite_bows', name: 'Composite Bows', description: 'Increases archer ATK, DEF and HP',
    building: 'forge', branch: 'archers', maxLevel: 10,
    requires: [{ id: 'combat_training', minLevel: 2 }], requiredBuildingLevel: 1,
    effect: { type: 'archers_atk_pct', values: PCT_RES_COMBAT_SPEC },
    extraEffects: [
      { type: 'archers_def_pct', values: PCT_RES_COMBAT_SPEC },  // ← light_armor
      { type: 'archers_hp_pct', values: PCT_RES_COMBAT_SPEC },   // ← archer_endurance
    ],
    costs: costs(1),
  },

  // --- Cavalry branch ---
  // Olegka 2026-08-19: боевые кони + конская броня + выносливость кавалерии → одно.
  war_horses: {
    id: 'war_horses', name: 'War Horses', description: 'Increases cavalry ATK, DEF and HP',
    building: 'forge', branch: 'cavalry', maxLevel: 10,
    requires: [{ id: 'defensive_tactics', minLevel: 2 }], requiredBuildingLevel: 2,
    effect: { type: 'cavalry_atk_pct', values: PCT_RES_COMBAT_SPEC },
    extraEffects: [
      { type: 'cavalry_def_pct', values: PCT_RES_COMBAT_SPEC },  // ← horse_armor
      { type: 'cavalry_hp_pct', values: PCT_RES_COMBAT_SPEC },   // ← cavalry_endurance
    ],
    costs: costs(1.5),
  },

  // --- Catapults branch ---
  // Olegka 2026-08-19: осадная инженерия + усиленные рамы + прочность → одно.
  siege_engineering: {
    id: 'siege_engineering', name: 'Siege Engineering', description: 'Increases catapult ATK, DEF and HP',
    building: 'forge', branch: 'catapults', maxLevel: 10,
    requires: [{ id: 'defensive_tactics', minLevel: 2 }], requiredBuildingLevel: 2,
    effect: { type: 'catapults_atk_pct', values: PCT_RES_COMBAT_SPEC },
    extraEffects: [
      { type: 'catapults_def_pct', values: PCT_RES_COMBAT_SPEC },  // ← reinforced_frames
      { type: 'catapults_hp_pct', values: PCT_RES_COMBAT_SPEC },   // ← siege_durability
    ],
    costs: costs(1.5),
  },

  // --- Fortifications branch ---
  // Olegka 2026-08-19: каменные стены + укреплённые ворота + инженерия рва +
  // мастерство шипов + мастерство башен + осадные брёвна + броня крепости →
  // ОДНО исследование. stone_walls — МЕГА-узел (вся оборона крепости). Бывшие
  // fortress-узлы имели maxLevel 5 — их values-массивы продлены до 10, чтобы на
  // уровнях 6-10 бонус не обнулялся (getResearchBonuses берёт values[lvl-1]).
  stone_walls: {
    id: 'stone_walls', name: 'Stone Walls', description: 'Boosts all fortress defenses: building HP/DEF, moat, spikes, towers, logs and outpost armor',
    building: 'forge', branch: 'fortifications', maxLevel: 10,
    requires: [{ id: 'hardening', minLevel: 2 }], requiredBuildingLevel: 3,
    effect: { type: 'building_hp_pct', values: PCT_MED },
    extraEffects: [
      { type: 'building_def_pct', values: PCT_MED },                                          // ← reinforced_gates
      { type: 'fortress_moat_slow_pct', values: [5, 10, 16, 23, 30, 38, 47, 57, 68, 80] },    // ← moat_engineering
      { type: 'fortress_spike_dps_pct', values: [10, 20, 32, 45, 60, 76, 93, 112, 132, 154] }, // ← spike_mastery
      { type: 'fortress_tower_dmg_pct', values: [8, 16, 25, 35, 48, 62, 77, 93, 110, 128] },  // ← tower_expertise
      { type: 'fortress_log_dmg_pct', values: [15, 30, 48, 68, 90, 114, 140, 168, 198, 230] }, // ← log_engineering
      { type: 'fortress_armor_pct', values: [5, 10, 16, 23, 30, 38, 47, 57, 68, 80] },        // ← fortress_armor
    ],
    costs: costs(2),
  },

  // --- Tactics branch ---
  march_speed: {
    id: 'march_speed', name: 'March Speed', description: 'Increases army speed',
    building: 'forge', branch: 'tactics', maxLevel: 10,
    requires: [{ id: 'combat_training', minLevel: 3 }], requiredBuildingLevel: 2,
    effect: { type: 'march_speed_pct', values: PCT_MED },
    costs: costs(1.2),
  },
  scouting: {
    id: 'scouting', name: 'Scouting', description: 'Improves scouting of enemy cities',
    building: 'forge', branch: 'tactics', maxLevel: 10,
    requires: [{ id: 'march_speed', minLevel: 3 }], requiredBuildingLevel: 3,
    effect: { type: 'scouting_level', values: [2, 4, 6, 8, 10, 12, 14, 16, 18, 20] },
    costs: costs(2),
  },

  // --- Fortress branch (свёрнута в stone_walls — см. Olegka 2026-08-19 выше) ---
  // moat_engineering / spike_mastery / tower_expertise / log_engineering /
  // fortress_armor удалены: их эффекты теперь extraEffects узла stone_walls.

  // ============================================================
  //  HEROIC BRANCH — amplifies hero effects & artifacts (10 techs)
  //  Values here scale hero/artifact bonuses multiplicatively
  //  (see `hero_boost_<key>` handling in heroes.js).
  // ============================================================

  // -- Resource hero boosts (laboratory) --
  // Olegka 2026-08-19: это скиллы усиления героев — им поставлены аватарки
  // соответствующих героев (icon = портрет Harvest Keeper / Forest Warden / …).
  harvest_mastery: {
    id: 'harvest_mastery', name: 'Harvest Mastery', description: 'Amplifies Harvest Keeper effects',
    building: 'laboratory', branch: 'heroic', maxLevel: 10, icon: '/uploads/hero_food.png',
    requires: [{ id: 'farming_basics', minLevel: 5 }], requiredBuildingLevel: 4,
    effect: { type: 'hero_boost_harvest_mastery', values: [3, 6, 9, 12, 16, 20, 25, 30, 36, 42] },
    costs: heroicCosts(2),
  },
  lumber_mastery: {
    id: 'lumber_mastery', name: 'Lumber Mastery', description: 'Amplifies Forest Warden effects',
    building: 'laboratory', branch: 'heroic', maxLevel: 10, icon: '/uploads/hero_wood.png',
    requires: [{ id: 'logging_basics', minLevel: 5 }], requiredBuildingLevel: 4,
    effect: { type: 'hero_boost_lumber_mastery', values: [3, 6, 9, 12, 16, 20, 25, 30, 36, 42] },
    costs: heroicCosts(2),
  },
  mining_mastery: {
    id: 'mining_mastery', name: 'Mining Mastery', description: 'Amplifies Ore Master effects',
    building: 'laboratory', branch: 'heroic', maxLevel: 10, icon: '/uploads/hero_ore.png',
    requires: [{ id: 'mining_basics', minLevel: 5 }], requiredBuildingLevel: 4,
    effect: { type: 'hero_boost_mining_mastery', values: [3, 6, 9, 12, 16, 20, 25, 30, 36, 42] },
    costs: heroicCosts(2),
  },
  gold_mastery: {
    id: 'gold_mastery', name: 'Gold Mastery', description: 'Amplifies Treasurer effects',
    building: 'laboratory', branch: 'heroic', maxLevel: 10, icon: '/uploads/hero_gold.png',
    requires: [{ id: 'trade_routes', minLevel: 3 }], requiredBuildingLevel: 5,
    effect: { type: 'hero_boost_gold_mastery', values: [3, 6, 9, 12, 16, 20, 25, 30, 36, 42] },
    costs: heroicCosts(2.5),
  },
  stewards_legacy: {
    id: 'stewards_legacy', name: "Steward's Legacy", description: 'Amplifies Grand Steward effects',
    building: 'laboratory', branch: 'heroic', maxLevel: 10, icon: '/uploads/hero_all_res.png',
    requires: [{ id: 'farming_basics', minLevel: 5 }], requiredBuildingLevel: 5,
    effect: { type: 'hero_boost_stewards_legacy', values: [3, 6, 9, 12, 16, 20, 25, 30, 36, 42] },
    costs: heroicCosts(3),
  },

  // -- Combat hero boosts (forge) --
  infantry_doctrine: {
    id: 'infantry_doctrine', name: 'Infantry Doctrine', description: 'Amplifies Warlord effects',
    building: 'forge', branch: 'heroic', maxLevel: 10, icon: '/uploads/hero_infantry.png',
    requires: [{ id: 'swords_shields', minLevel: 5 }], requiredBuildingLevel: 4,
    // Oleg 2026-08-23: усилен, чтобы вклад в боевую СИЛУ был заметен (как ранее
    // пересмотрели другие PvP-скилы). Раньше max +42% амплификации героя почти
    // не двигал power; теперь max +100% (эффект боевого героя удваивается).
    effect: { type: 'hero_boost_infantry_doctrine', values: [5, 10, 16, 24, 33, 43, 55, 68, 84, 100] },
    costs: heroicCosts(2),
  },
  cavalry_doctrine: {
    id: 'cavalry_doctrine', name: 'Cavalry Doctrine', description: 'Amplifies Cavalry Marshal effects',
    building: 'forge', branch: 'heroic', maxLevel: 10, icon: '/uploads/hero_cavalry.png',
    requires: [{ id: 'war_horses', minLevel: 3 }], requiredBuildingLevel: 4,
    // Oleg 2026-08-23: усилен (см. infantry_doctrine) — max +100% амплификации.
    effect: { type: 'hero_boost_cavalry_doctrine', values: [5, 10, 16, 24, 33, 43, 55, 68, 84, 100] },
    costs: heroicCosts(2.5),
  },
  grand_strategy: {
    id: 'grand_strategy', name: 'Grand Strategy', description: 'Amplifies Supreme Commander / Crown Guardian effects',
    building: 'forge', branch: 'heroic', maxLevel: 10, icon: '/uploads/hero_commander.png',
    requires: [{ id: 'hardening', minLevel: 5 }], requiredBuildingLevel: 5,
    // Oleg 2026-08-23: усилен (см. infantry_doctrine) — max +100% амплификации.
    // Бьёт по Supreme Commander И Crown Guardian (обе — все войска + здания).
    effect: { type: 'hero_boost_grand_strategy', values: [5, 10, 16, 24, 33, 43, 55, 68, 84, 100] },
    costs: heroicCosts(3),
  },

  // -- Artifact meta-research --
  artifact_lore: {
    id: 'artifact_lore', name: 'Artifact Lore', description: 'Unlocks hero artifact slots earlier',
    building: 'forge', branch: 'heroic', maxLevel: 10, icon: '/uploads/hero_crown_guardian.png',
    requires: [{ id: 'combat_training', minLevel: 3 }], requiredBuildingLevel: 3,
    effect: { type: 'hero_boost_artifact_lore', values: [5, 10, 15, 20, 25, 30, 35, 40, 45, 50] },
    costs: heroicCostsArtifacts(1.5),
  },
  runesmithing: {
    id: 'runesmithing', name: 'Runesmithing', description: 'Amplifies bonuses from all equipped artifacts',
    building: 'forge', branch: 'heroic', maxLevel: 10, icon: '/uploads/artifact_runic_pendant.png',
    requires: [{ id: 'artifact_lore', minLevel: 3 }], requiredBuildingLevel: 4,
    // Oleg 2026-08-23: усилен — амплификация всех надетых артефактов max +36% → +82%.
    effect: { type: 'hero_boost_runesmithing', values: [4, 8, 13, 19, 26, 34, 44, 55, 68, 82] },
    costs: heroicCostsArtifacts(2),
  },
};

// Slot upgrade costs
// 2026-08-19 (Oleg): цена 2-го слота 2→5 TON; оплатить можно TON ИЛИ золотом по
// курсу (см. gold-pricing.js, payWith:'gold' в /research/buy-slot).
const SLOT_COSTS = {
  2: { ton: 5 },
  3: { ton: 150, gold: 300000, food: 300000 },
};

// --- Bonus calculation ---

export function getResearchBonuses(playerResearch) {
  const bonuses = {};
  if (!playerResearch) return bonuses;
  const artifactsEnabled = process.env.ARTIFACTS_ENABLED === 'true';

  for (const [resId, state] of Object.entries(playerResearch)) {
    const tech = RESEARCH_TREE[resId];
    if (!tech || !state.level || state.level <= 0) continue;
    if (tech.branch === 'heroic' && !artifactsEnabled) continue;
    const lvl = Math.min(state.level, tech.maxLevel);
    const applyEff = (eff) => {
      if (!eff || !eff.type || !eff.values) return;
      bonuses[eff.type] = (bonuses[eff.type] || 0) + (eff.values[lvl - 1] || 0);
    };
    applyEff(tech.effect);
    // Merged mega-nodes (2026-08-19): grant folded sub-research effects too.
    if (Array.isArray(tech.extraEffects)) tech.extraEffects.forEach(applyEff);
  }
  return bonuses;
}

// --- Prereq checking ---

export function canResearch(researchId, playerResearch, playerBuildings, researchSlots, activeCount) {
  const tech = RESEARCH_TREE[researchId];
  if (!tech) return { ok: false, reason: 'Research not found' };

  const state = playerResearch?.[researchId];
  const currentLevel = state?.level || 0;
  if (currentLevel >= tech.maxLevel) return { ok: false, reason: 'Max level reached' };
  if (state?.researching) return { ok: false, reason: 'Already researching' };

  const buildingType = tech.building;
  const building = playerBuildings.find((b) => b.type === buildingType);
  if (!building) return { ok: false, reason: `Requires ${buildingType === 'laboratory' ? 'Laboratory' : 'Forge'}` };
  if ((building.level || 1) < tech.requiredBuildingLevel) {
    return { ok: false, reason: `Requires ${buildingType === 'laboratory' ? 'Laboratory' : 'Forge'} lv.${tech.requiredBuildingLevel}` };
  }

  const maxSlots = researchSlots?.[buildingType] || 1;
  if (activeCount >= maxSlots) return { ok: false, reason: `All research slots occupied (${maxSlots})` };

  for (const req of tech.requires) {
    const reqState = playerResearch?.[req.id];
    if (!reqState || (reqState.level || 0) < req.minLevel) {
      const reqTech = RESEARCH_TREE[req.id];
      return { ok: false, reason: `Requires: ${reqTech?.name || req.id} lv.${req.minLevel}` };
    }
  }

  return { ok: true };
}

export function getResearchCost(researchId, level) {
  const tech = RESEARCH_TREE[researchId];
  if (!tech || level < 1 || level > tech.maxLevel) return null;
  return tech.costs[level - 1];
}

// --- Auto-complete ---

export function completeResearches(playerResearch) {
  if (!playerResearch) return { changed: false, completedEffects: [] };
  const now = Math.floor(Date.now() / 1000);
  let changed = false;
  const completedEffects = [];

  for (const [resId, state] of Object.entries(playerResearch)) {
    if (state.researching && state.finishAt && state.finishAt <= now) {
      state.level = (state.level || 0) + 1;
      state.researching = false;
      state.finishAt = null;
      state.startedAt = null;
      changed = true;
      const tech = RESEARCH_TREE[resId];
      if (tech?.effect?.type) completedEffects.push(tech.effect.type);
    }
  }
  return { changed, completedEffects };
}

// --- Persistence for admin overrides ---

let overrides = {};

export function loadResearchOverrides() {
  try {
    if (fs.existsSync(RESEARCH_OVERRIDES_PATH)) {
      overrides = JSON.parse(fs.readFileSync(RESEARCH_OVERRIDES_PATH, 'utf-8'));
      for (const [id, vals] of Object.entries(overrides)) {
        if (RESEARCH_TREE[id]) {
          if (vals.costs) RESEARCH_TREE[id].costs = vals.costs;
          if (vals.effect) RESEARCH_TREE[id].effect = vals.effect;
          if (vals.icon !== undefined) RESEARCH_TREE[id].icon = vals.icon;
        }
      }
    }
  } catch {}
}

export function saveResearchOverrides(newOverrides) {
  overrides = newOverrides;
  for (const [id, vals] of Object.entries(overrides)) {
    if (RESEARCH_TREE[id]) {
      if (vals.costs) RESEARCH_TREE[id].costs = vals.costs;
      if (vals.effect) RESEARCH_TREE[id].effect = vals.effect;
      if (vals.icon !== undefined) RESEARCH_TREE[id].icon = vals.icon;
    }
  }
  fs.writeFileSync(RESEARCH_OVERRIDES_PATH, JSON.stringify(overrides, null, 2), 'utf-8');
}

loadResearchOverrides();

// Register with heroes module so getPlayerHeroBonuses can lazily
// resolve research bonuses without circular imports.
import { _registerResearchGetter } from './heroes.js';
_registerResearchGetter(getResearchBonuses);

export { RESEARCH_TREE, SLOT_COSTS };
