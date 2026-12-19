import db from './db.js';

const r = Math.round;

const CLAN_LEVEL_BONUSES = {
  1: { all_production_pct: 2, all_troops_atk_pct: 1, all_troops_def_pct: 1, drop_chance_bonus: 0 },
  2: { all_production_pct: 4, all_troops_atk_pct: 2, all_troops_def_pct: 2, drop_chance_bonus: 2 },
  3: { all_production_pct: 6, all_troops_atk_pct: 3, all_troops_def_pct: 3, drop_chance_bonus: 5 },
  4: { all_production_pct: 8, all_troops_atk_pct: 5, all_troops_def_pct: 5, drop_chance_bonus: 10 },
  5: { all_production_pct: 10, all_troops_atk_pct: 7, all_troops_def_pct: 7, drop_chance_bonus: 15 },
};

const PCT_CLAN = [3, 7, 12, 18, 25];
const PCT_CLAN_SM = [2, 4, 7, 11, 16];
const PCT_CLAN_LG = [5, 10, 16, 23, 32];
const FLAT_CLAN = [1, 3, 5, 8, 12];

function clanCosts(m = 1) {
  return [
    { gold: r(5000*m), food: r(5000*m), wood: r(2000*m), ore: r(1000*m) },
    { gold: r(15000*m), food: r(15000*m), wood: r(8000*m), ore: r(4000*m) },
    { gold: r(50000*m), food: r(50000*m), wood: r(25000*m), ore: r(12000*m), tons: 2*m },
    { gold: r(150000*m), food: r(150000*m), wood: r(80000*m), ore: r(40000*m), tons: 5*m },
    { gold: r(400000*m), food: r(400000*m), wood: r(200000*m), ore: r(100000*m), tons: 15*m },
  ];
}

export const CLAN_RESEARCH_TREE = {

  // ═══════════════════════════════════════════
  //  CLAN LABORATORY — Economy (10 techs)
  // ═══════════════════════════════════════════

  clan_efficient_farming: {
    id: 'clan_efficient_farming', name: 'Communal Farming',
    icon: '/uploads/clan_res_farming.png',
    description: 'Food production for all clan members',
    branch: 'clan_lab', category: 'economy', maxLevel: 5,
    requires: [], minClanLevel: 1,
    effect: { type: 'food_production_pct', values: PCT_CLAN },
    costs: clanCosts(1),
  },
  clan_forestry: {
    id: 'clan_forestry', name: 'Clan Forestry',
    icon: '/uploads/clan_res_forestry.png',
    description: 'Wood production for all clan members',
    branch: 'clan_lab', category: 'economy', maxLevel: 5,
    requires: [{ id: 'clan_efficient_farming', minLevel: 1 }], minClanLevel: 1,
    effect: { type: 'wood_production_pct', values: PCT_CLAN },
    costs: clanCosts(1.2),
  },
  clan_mining: {
    id: 'clan_mining', name: 'Clan Mining',
    icon: '/uploads/clan_res_mining.png',
    description: 'Ore production for all clan members',
    branch: 'clan_lab', category: 'economy', maxLevel: 5,
    requires: [{ id: 'clan_forestry', minLevel: 1 }], minClanLevel: 2,
    effect: { type: 'ore_production_pct', values: PCT_CLAN },
    costs: clanCosts(1.5),
  },
  clan_gold_rush: {
    id: 'clan_gold_rush', name: 'Gold Rush',
    icon: '/uploads/clan_res_gold_rush.png',
    description: 'Gold production for all clan members',
    branch: 'clan_lab', category: 'economy', maxLevel: 5,
    requires: [{ id: 'clan_mining', minLevel: 1 }], minClanLevel: 2,
    effect: { type: 'gold_production_pct', values: PCT_CLAN },
    costs: clanCosts(1.5),
  },
  clan_total_production: {
    id: 'clan_total_production', name: 'Mass Production',
    icon: '/uploads/clan_res_mass_production.png',
    description: 'ALL resource production for the clan',
    branch: 'clan_lab', category: 'economy', maxLevel: 5,
    requires: [{ id: 'clan_gold_rush', minLevel: 2 }], minClanLevel: 3,
    effect: { type: 'all_production_pct', values: PCT_CLAN_LG },
    costs: clanCosts(3),
  },
  clan_construction: {
    id: 'clan_construction', name: 'Clan Construction Crew',
    icon: '/uploads/clan_res_construction.png',
    description: 'Construction speed for all members',
    branch: 'clan_lab', category: 'economy', maxLevel: 5,
    requires: [{ id: 'clan_efficient_farming', minLevel: 2 }], minClanLevel: 1,
    effect: { type: 'construction_speed_pct', values: PCT_CLAN_SM },
    costs: clanCosts(1.5),
  },
  clan_research_speed: {
    id: 'clan_research_speed', name: 'Scientific Collaboration',
    icon: '/uploads/clan_res_science.png',
    description: 'Research speed for all members',
    branch: 'clan_lab', category: 'economy', maxLevel: 5,
    requires: [{ id: 'clan_construction', minLevel: 2 }], minClanLevel: 2,
    effect: { type: 'research_speed_pct', values: PCT_CLAN_SM },
    costs: clanCosts(2),
  },
  clan_trade_routes: {
    id: 'clan_trade_routes', name: 'Clan Trade Routes',
    icon: '/uploads/clan_res_trade.png',
    description: 'Reduces market commission',
    branch: 'clan_lab', category: 'economy', maxLevel: 5,
    requires: [{ id: 'clan_gold_rush', minLevel: 1 }], minClanLevel: 2,
    effect: { type: 'market_commission_reduce', values: [0.5, 1, 1.5, 2, 3] },
    costs: clanCosts(2),
  },
  clan_treasury_growth: {
    id: 'clan_treasury_growth', name: 'Treasury Growth',
    icon: '/uploads/clan_res_treasury.png',
    description: 'Increases % of contributions to clan treasury',
    branch: 'clan_lab', category: 'economy', maxLevel: 5,
    requires: [{ id: 'clan_total_production', minLevel: 1 }], minClanLevel: 3,
    effect: { type: 'treasury_bonus_pct', values: [10, 20, 35, 50, 75] },
    costs: clanCosts(2.5),
  },
  clan_warehouse: {
    id: 'clan_warehouse', name: 'Clan Warehouse',
    icon: '/uploads/clan_res_warehouse.png',
    description: 'Warehouse capacity for all members',
    branch: 'clan_lab', category: 'economy', maxLevel: 5,
    requires: [{ id: 'clan_construction', minLevel: 1 }], minClanLevel: 2,
    effect: { type: 'warehouse_capacity_pct', values: PCT_CLAN },
    costs: clanCosts(1.5),
  },

  // ═══════════════════════════════════════════
  //  CLAN FORGE — Military (12 techs)
  // ═══════════════════════════════════════════

  clan_army_atk: {
    id: 'clan_army_atk', name: 'Clan Attack',
    icon: '/uploads/clan_res_attack.png',
    description: 'ATK of ALL clan member troops',
    branch: 'clan_forge', category: 'military', maxLevel: 5,
    requires: [], minClanLevel: 1,
    effect: { type: 'all_troops_atk_pct', values: PCT_CLAN },
    costs: clanCosts(1.5),
  },
  clan_army_def: {
    id: 'clan_army_def', name: 'Clan Defense',
    icon: '/uploads/clan_res_defense.png',
    description: 'DEF of ALL clan member troops',
    branch: 'clan_forge', category: 'military', maxLevel: 5,
    requires: [], minClanLevel: 1,
    effect: { type: 'all_troops_def_pct', values: PCT_CLAN },
    costs: clanCosts(1.5),
  },
  clan_army_hp: {
    id: 'clan_army_hp', name: 'Clan Resilience',
    icon: '/uploads/clan_res_resilience.png',
    description: 'HP of ALL clan member troops',
    branch: 'clan_forge', category: 'military', maxLevel: 5,
    requires: [{ id: 'clan_army_def', minLevel: 1 }], minClanLevel: 1,
    effect: { type: 'all_troops_hp_pct', values: PCT_CLAN },
    costs: clanCosts(1.5),
  },
  clan_infantry: {
    id: 'clan_infantry', name: 'Infantry Brotherhood',
    icon: '/uploads/clan_res_infantry.png',
    description: 'Clan infantry ATK and HP',
    branch: 'clan_forge', category: 'military', maxLevel: 5,
    requires: [{ id: 'clan_army_atk', minLevel: 2 }], minClanLevel: 2,
    effect: { type: 'infantry_atk_pct', values: PCT_CLAN_SM, secondary: { type: 'infantry_hp_pct', values: PCT_CLAN_SM } },
    costs: clanCosts(2),
  },
  clan_archers: {
    id: 'clan_archers', name: 'Archer Corps',
    icon: '/uploads/clan_res_archers.png',
    description: 'Clan archer ATK and HP',
    branch: 'clan_forge', category: 'military', maxLevel: 5,
    requires: [{ id: 'clan_army_atk', minLevel: 2 }], minClanLevel: 2,
    effect: { type: 'archers_atk_pct', values: PCT_CLAN_SM, secondary: { type: 'archers_hp_pct', values: PCT_CLAN_SM } },
    costs: clanCosts(2),
  },
  clan_cavalry: {
    id: 'clan_cavalry', name: 'Mounted Order',
    icon: '/uploads/clan_res_cavalry.png',
    description: 'Clan cavalry ATK and HP',
    branch: 'clan_forge', category: 'military', maxLevel: 5,
    requires: [{ id: 'clan_infantry', minLevel: 2 }, { id: 'clan_archers', minLevel: 2 }], minClanLevel: 3,
    effect: { type: 'cavalry_atk_pct', values: PCT_CLAN_SM, secondary: { type: 'cavalry_hp_pct', values: PCT_CLAN_SM } },
    costs: clanCosts(2.5),
  },
  clan_catapults: {
    id: 'clan_catapults', name: 'Siege Engineers',
    icon: '/uploads/clan_res_siege.png',
    description: 'Clan catapult ATK and HP',
    branch: 'clan_forge', category: 'military', maxLevel: 5,
    requires: [{ id: 'clan_cavalry', minLevel: 1 }], minClanLevel: 3,
    effect: { type: 'catapults_atk_pct', values: PCT_CLAN_SM, secondary: { type: 'catapults_hp_pct', values: PCT_CLAN_SM } },
    costs: clanCosts(2.5),
  },
  clan_fortress: {
    id: 'clan_fortress', name: 'Clan Fortification',
    icon: '/uploads/clan_res_fortification.png',
    description: 'HP and DEF of clan member buildings',
    branch: 'clan_forge', category: 'military', maxLevel: 5,
    requires: [{ id: 'clan_army_def', minLevel: 2 }], minClanLevel: 2,
    effect: { type: 'building_hp_pct', values: PCT_CLAN, secondary: { type: 'building_def_pct', values: PCT_CLAN_SM } },
    costs: clanCosts(2),
  },
  clan_training_speed: {
    id: 'clan_training_speed', name: 'Military Drills',
    icon: '/uploads/clan_res_drills.png',
    description: 'Clan troop training speed',
    branch: 'clan_forge', category: 'military', maxLevel: 5,
    requires: [{ id: 'clan_army_atk', minLevel: 1 }], minClanLevel: 1,
    effect: { type: 'train_speed_pct', values: PCT_CLAN_SM },
    costs: clanCosts(1.5),
  },
  clan_battle_loot: {
    id: 'clan_battle_loot', name: 'War Spoils',
    icon: '/uploads/clan_res_war_spoils.png',
    description: 'Increases battle loot',
    branch: 'clan_forge', category: 'military', maxLevel: 5,
    requires: [{ id: 'clan_army_atk', minLevel: 2 }, { id: 'clan_army_def', minLevel: 2 }], minClanLevel: 3,
    effect: { type: 'battle_loot_pct', values: [5, 10, 16, 23, 32] },
    costs: clanCosts(2.5),
  },
  clan_loss_reduction: {
    id: 'clan_loss_reduction', name: 'Loss Reduction',
    icon: '/uploads/clan_res_loss_reduction.png',
    description: 'Reduces troop losses in battle',
    branch: 'clan_forge', category: 'military', maxLevel: 5,
    requires: [{ id: 'clan_army_hp', minLevel: 2 }], minClanLevel: 3,
    effect: { type: 'loss_reduction_pct', values: [3, 6, 10, 15, 22] },
    costs: clanCosts(3),
  },
  clan_drop_luck: {
    id: 'clan_drop_luck', name: 'Clan Luck',
    icon: '/uploads/clan_res_luck.png',
    description: 'Item drop chance (domes, boosts)',
    branch: 'clan_forge', category: 'military', maxLevel: 5,
    requires: [{ id: 'clan_battle_loot', minLevel: 1 }], minClanLevel: 3,
    effect: { type: 'drop_chance_bonus', values: [5, 10, 18, 28, 40] },
    costs: clanCosts(3),
  },
};

export function getClanResearchBonuses(clanResearch) {
  const bonuses = {};
  if (!clanResearch) return bonuses;

  for (const [resId, level] of Object.entries(clanResearch)) {
    if (!level || level <= 0) continue;
    const tech = CLAN_RESEARCH_TREE[resId];
    if (!tech) continue;
    const lvl = Math.min(level, tech.maxLevel);
    const val = tech.effect.values[lvl - 1] || 0;
    bonuses[tech.effect.type] = (bonuses[tech.effect.type] || 0) + val;
    if (tech.effect.secondary) {
      const sVal = tech.effect.secondary.values[lvl - 1] || 0;
      bonuses[tech.effect.secondary.type] = (bonuses[tech.effect.secondary.type] || 0) + sVal;
    }
  }
  return bonuses;
}

// 2026-08-20 (Олег, владелец): «Почему кланбонусы влияют на силу отдельного
// человека, не все люди состоят в клане, это надо отменить.»
// Клан — групповая фича, но БОЕВАЯ СИЛА игрока (getArmyPower/getTroopStats)
// должна быть личной. Поэтому вырезаем из клан-бонусов все ключи, которые
// напрямую поднимают atk/def/hp войск. Экономика (производство, склад, лут,
// дроп, снижение потерь) у клана остаётся — она не входит в число «силы».
const CLAN_POWER_KEYS = new Set([
  'all_troops_atk_pct', 'all_troops_def_pct', 'all_troops_hp_pct',
  'infantry_atk_pct', 'infantry_def_pct', 'infantry_hp_pct',
  'archers_atk_pct', 'archers_def_pct', 'archers_hp_pct',
  'cavalry_atk_pct', 'cavalry_def_pct', 'cavalry_hp_pct',
  'catapults_atk_pct', 'catapults_def_pct', 'catapults_hp_pct',
]);

export function getClanBonuses(telegramId) {
  const player = db.getPlayer(telegramId);
  if (!player?.clanId) return {};
  const clan = db.getClan(player.clanId);
  if (!clan) return {};

  const levelBonuses = CLAN_LEVEL_BONUSES[clan.level] || {};
  const researchBonuses = getClanResearchBonuses(clan.research || {});

  const merged = { ...levelBonuses };
  for (const [k, v] of Object.entries(researchBonuses)) {
    merged[k] = (merged[k] || 0) + v;
  }
  // 2026-08-22 (Олег, владелец): «Верни доп силу игрокам по клановой прокачке
  // тоже, что ты отключал в PvP». Возвращаем боевые ключи клана (atk/def/hp
  // войск) в личную силу игрока — откат вырезки от 2026-08-20.
  // (CLAN_POWER_KEYS оставлен объявленным на случай будущих правок.)
  void CLAN_POWER_KEYS;
  return merged;
}

export function canClanResearch(researchId, clan) {
  const tech = CLAN_RESEARCH_TREE[researchId];
  if (!tech) return { ok: false, reason: 'Research not found' };

  const current = (clan.research || {})[researchId] || 0;
  if (current >= tech.maxLevel) return { ok: false, reason: 'Max level reached' };

  if (clan.level < tech.minClanLevel) {
    return { ok: false, reason: `Requires clan level ${tech.minClanLevel}` };
  }

  for (const req of tech.requires) {
    const reqLvl = (clan.research || {})[req.id] || 0;
    if (reqLvl < req.minLevel) {
      const reqTech = CLAN_RESEARCH_TREE[req.id];
      return { ok: false, reason: `Requires: ${reqTech?.name || req.id} lv.${req.minLevel}` };
    }
  }

  const cost = tech.costs[current];
  if (!cost) return { ok: false, reason: 'No cost data available' };

  const treasury = clan.treasury || {};
  for (const [res, amount] of Object.entries(cost)) {
    if ((treasury[res] || 0) < amount) {
      return { ok: false, reason: `Not enough resources in treasury`, missingResource: res };
    }
  }

  return { ok: true, cost };
}

export { CLAN_LEVEL_BONUSES };
