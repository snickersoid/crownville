import * as fsSeason from 'fs'; // Сезон 1 (12.12)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import db from './db.js';
import { faucetOpen } from './faucets.js'; // СУНДУКИ-1312
import { getResearchBonuses } from './research.js';
import { getHeroBonuses, getPlayerHeroBonuses } from './heroes.js';
import { getArmyPower, getArmyPowerBreakdown, getArmyUpkeepPerHour, TH_PENALTY_SCALE } from './troops.js';
import { getClanBonuses } from './clan-research.js';
import { getPlayerReinforcementTroops } from './king-reinforcements.js';
import { getPlayerSiegePoolTroops } from './siege-pool.js';
import { recordEmissionLog, ensureEmissionLogFlusher } from './emission-log.js';
import { hasNftRelikt, hasNftReliktShield, activeReliktKindOf } from './nft-relikt.js';
// Рамка в рейтингах — по АКТИВНОМУ реликту игрока (не по сырому владению).
const _frameKind = (id) => { try { const p = db.getPlayer(id); return p ? activeReliktKindOf(p, [p.username, p.basiliskLinkUsername]) : null; } catch { return null; } };
import { ARTIFACT_CONFIG, newArtifactInstance, pickRandomArtifactKind } from './artifacts.js';
import { seasonProductionMult } from './season.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(__dirname, 'data', 'admin-config.json');
const UI_ICONS_PATH = path.join(__dirname, 'data', 'ui-icons.json');
const BUILDING_OVERRIDES_PATH = path.join(__dirname, 'data', 'building-overrides.json');

const BUILDING_CONFIG = {
  townhall: {
    name: 'Town Hall',
    icon: '🏛️',
    description: 'Settlement center. Produces all resources.',
    maxSlots: 1,
    slotCosts: [1],
    production: { gold: 0, food: 0, ore: 0, wood: 0 },
    baseHP: 500,
    baseDEF: 30,
  },
  hut: {
    name: 'Houses',
    icon: '🛖',
    description: 'Residents bring gold, food and population.',
    // Слоты 1-5 — исторические цены. Слоты 6-10 (Oleg 2026-08-25): «ещё 5 домов,
    // покупка слота либо 1 TON либо 1 млн голд» — raw 10 → getSlotCost /10 = 1 TON;
    // gold-альтернатива задаётся в getSlotResourceCost (ровно 1 000 000 голд).
    maxSlots: 10,
    slotCosts: [2, 4, 8, 16, 32, 10, 10, 10, 10, 10],
    production: { gold: 2, food: 10, ore: 0, wood: 0 },
    populationConfig: {
      baseMax: 5,
      baseRate: 1,
      initialPopulation: 1,
    },
    baseHP: 100,
    baseDEF: 5,
  },
  market: {
    name: 'Market',
    icon: '🏪',
    description: 'Merchants earn gold through trade.',
    buildRequirements: [],
    workerBuilding: true,
    maxSlots: 1,
    slotCosts: [0],
    production: { gold: 8, food: 0, ore: 0, wood: 0 },
    baseHP: 150,
    baseDEF: 10,
  },
  mill: {
    name: 'Mill',
    icon: '🌾',
    description: 'Mill. Workers produce food.',
    buildRequirements: [{ type: 'hut', minLevel: 2 }],
    workerBuilding: true,
    maxSlots: 1,
    slotCosts: [5],
    production: { gold: 0, food: 15, ore: 0, wood: 0 },
    baseHP: 100,
    baseDEF: 5,
  },
  sawmill: {
    name: 'Sawmill',
    icon: '🪵',
    description: 'Lumberjacks harvest wood.',
    buildRequirements: [{ type: 'hut', minLevel: 2 }],
    workerBuilding: true,
    maxSlots: 1,
    slotCosts: [5],
    production: { gold: 0, food: 0, ore: 0, wood: 10 },
    baseHP: 100,
    baseDEF: 5,
  },
  mine: {
    name: 'Mine',
    icon: '⛏️',
    description: 'Miners extract ore.',
    buildRequirements: [{ type: 'hut', minLevel: 3 }],
    workerBuilding: true,
    maxSlots: 1,
    slotCosts: [7],
    production: { gold: 0, food: 0, ore: 8, wood: 0 },
    baseHP: 100,
    baseDEF: 8,
  },
  warehouse: {
    name: 'Warehouse',
    icon: '📦',
    description: 'Protects resources during attacks.',
    maxSlots: 1,
    slotCosts: [6],
    production: { gold: 0, food: 0, ore: 0, wood: 0 },
    baseHP: 200,
    baseDEF: 20,
  },
  infantry: {
    name: 'Infantry',
    icon: '🗡️',
    description: 'Train infantry units.',
    buildRequirements: [{ type: 'hut', minLevel: 3 }],
    maxSlots: 1,
    slotCosts: [10],
    production: { gold: 0, food: 0, ore: 0, wood: 0 },
    baseHP: 150,
    baseDEF: 20,
  },
  archers: {
    name: 'Archers',
    icon: '🏹',
    description: 'Train archer units.',
    buildRequirements: [{ type: 'hut', minLevel: 3 }],
    maxSlots: 1,
    slotCosts: [10],
    production: { gold: 0, food: 0, ore: 0, wood: 0 },
    baseHP: 120,
    baseDEF: 12,
  },
  cavalry: {
    name: 'Cavalry',
    icon: '🐴',
    description: 'Train cavalry units.',
    buildRequirements: [{ type: 'hut', minLevel: 3 }, { type: 'forge', minLevel: 1 }],
    maxSlots: 1,
    slotCosts: [15],
    production: { gold: 0, food: 0, ore: 0, wood: 0 },
    baseHP: 150,
    baseDEF: 18,
  },
  catapults: {
    name: 'Catapults',
    icon: '🪨',
    description: 'Siege weapons.',
    buildRequirements: [{ type: 'hut', minLevel: 3 }, { type: 'forge', minLevel: 2 }],
    maxSlots: 1,
    slotCosts: [20],
    production: { gold: 0, food: 0, ore: 0, wood: 0 },
    baseHP: 130,
    baseDEF: 10,
  },
  laboratory: {
    name: 'Laboratory',
    icon: '🔬',
    description: 'Research and improvements.',
    buildRequirements: [{ type: 'hut', minLevel: 3 }, { type: 'forge', minLevel: 1 }],
    maxSlots: 1,
    slotCosts: [15],
    production: { gold: 0, food: 0, ore: 0, wood: 0 },
    baseHP: 120,
    baseDEF: 10,
  },
  forge: {
    name: 'Forge',
    icon: '🔨',
    description: 'Weapon and armor forging. (Coming soon)',
    buildRequirements: [{ type: 'hut', minLevel: 2 }],
    maxSlots: 1,
    slotCosts: [15],
    production: { gold: 0, food: 0, ore: 0, wood: 0 },
    baseHP: 120,
    baseDEF: 15,
  },
  herohouse: {
    name: 'Heroes',
    icon: '🦸',
    description: 'Home of a great hero. (Coming soon)',
    buildRequirements: [{ type: 'hut', minLevel: 4 }],
    maxSlots: 1,
    slotCosts: [30],
    production: { gold: 0, food: 0, ore: 0, wood: 0 },
    baseHP: 150,
    baseDEF: 15,
  },
  fortress: {
    name: 'Fortress',
    icon: '🏰',
    description: 'Defensive fortification. Protects the city during attacks.',
    buildRequirements: [{ type: 'townhall', minLevel: 3 }],
    maxSlots: 1,
    slotCosts: [20],
    production: { gold: 0, food: 0, ore: 0, wood: 0 },
    baseHP: 800,
    baseDEF: 150,
  },
  // reinvest_yard («Биржа добычи») удалён 2026-08-26 (Олег): пул добычи
  // ресурсов полностью убран, добыча только по зданиям — биржа больше не нужна.
};

const BUILDING_ORDER = [
  'townhall', 'hut', 'market', 'mill', 'sawmill', 'mine', 'warehouse',
  'infantry', 'archers', 'cavalry', 'catapults', 'forge', 'laboratory', 'herohouse', 'fortress',
];

const NAV_ITEMS = [
  { id: 'townhall', type: 'single' },
  { id: 'hut', type: 'single' },
  { id: 'market', type: 'single' },
  // Bank — a non-building panel (deposits + interest, server side always ran).
  // Restored 2026-08-04 after its nav entry was lost in a rollback (Дрон: "пропал
  // банк"). `custom` type carries its own icon/name, no buildingType needed.
  { id: 'bank', type: 'custom', name: 'Банк', icon: '/uploads/bank_building.png' },
  { id: 'resources', type: 'group', name: 'Resources', icon: '⚒️', children: ['mill', 'sawmill', 'mine'] },
  { id: 'military', type: 'group', name: 'Military', icon: '⚔️', children: ['infantry', 'archers', 'cavalry', 'catapults', 'fortress'] },
  { id: 'upgrades', type: 'group', name: 'Upgrades', icon: '🔧', children: ['forge', 'laboratory'] },
  { id: 'herohouse', type: 'single' },
  { id: 'warehouse', type: 'single' },
];

const FORTRESS_SUB_CONFIG = {
  moat: {
    name: 'Moat', icon: '/uploads/fortress_moat.png',
    description: 'Slows down approaching enemy units.',
    maxLevel: 5, unlockFortressLevel: 1,
    levels: {
      1: { cost: { gold: 5000, food: 3000, wood: 2000, ore: 1000 }, timeSec: 300, slowPct: 10 },
      2: { cost: { gold: 12000, food: 8000, wood: 5000, ore: 3000 }, timeSec: 1800, slowPct: 20 },
      3: { cost: { gold: 25000, food: 15000, wood: 10000, ore: 7000 }, timeSec: 7200, slowPct: 30 },
      4: { cost: { gold: 50000, food: 30000, wood: 20000, ore: 15000 }, timeSec: 28800, slowPct: 40 },
      5: { cost: { gold: 100000, food: 60000, wood: 40000, ore: 30000 }, timeSec: 57600, slowPct: 50 },
    },
  },
  spikes: {
    name: 'Spikes', icon: '/uploads/fortress_spikes.png',
    description: 'Deal damage and slow down enemy units.',
    maxLevel: 5, unlockFortressLevel: 1,
    levels: {
      1: { cost: { gold: 4000, food: 2000, wood: 3000, ore: 2000 }, timeSec: 300, dps: 5, slowPct: 5 },
      2: { cost: { gold: 10000, food: 6000, wood: 8000, ore: 5000 }, timeSec: 1800, dps: 10, slowPct: 10 },
      3: { cost: { gold: 22000, food: 12000, wood: 15000, ore: 10000 }, timeSec: 7200, dps: 18, slowPct: 15 },
      4: { cost: { gold: 45000, food: 25000, wood: 30000, ore: 20000 }, timeSec: 28800, dps: 28, slowPct: 20 },
      5: { cost: { gold: 90000, food: 50000, wood: 60000, ore: 40000 }, timeSec: 57600, dps: 40, slowPct: 25 },
    },
  },
  towers: {
    name: 'Archer Towers', icon: '/uploads/fortress_towers.png',
    description: 'Towers for placing archers. Enhanced range and damage.',
    maxLevel: 5, unlockFortressLevel: 2,
    levels: {
      1: { cost: { gold: 8000, food: 5000, wood: 6000, ore: 3000 }, timeSec: 1200, towerCount: 1, capacityPerTower: 2, rangeBonusPct: 30, dmgBonusPct: 30 },
      2: { cost: { gold: 18000, food: 12000, wood: 15000, ore: 8000 }, timeSec: 3600, towerCount: 2, capacityPerTower: 3, rangeBonusPct: 40, dmgBonusPct: 40 },
      3: { cost: { gold: 35000, food: 22000, wood: 28000, ore: 15000 }, timeSec: 14400, towerCount: 3, capacityPerTower: 4, rangeBonusPct: 50, dmgBonusPct: 50 },
      4: { cost: { gold: 70000, food: 45000, wood: 55000, ore: 30000 }, timeSec: 43200, towerCount: 4, capacityPerTower: 5, rangeBonusPct: 65, dmgBonusPct: 65 },
      5: { cost: { gold: 140000, food: 90000, wood: 110000, ore: 60000 }, timeSec: 72000, towerCount: 5, capacityPerTower: 6, rangeBonusPct: 80, dmgBonusPct: 80 },
    },
  },
  logs: {
    name: 'Logs', icon: '/uploads/fortress_logs.png',
    description: 'Rolling logs deal massive damage and push back.',
    maxLevel: 5, unlockFortressLevel: 3,
    levels: {
      1: { cost: { gold: 6000, food: 3000, wood: 8000, ore: 2000 }, timeSec: 1200, count: 2, damage: 30, knockback: 40, cooldownSec: 7.5 },
      2: { cost: { gold: 15000, food: 8000, wood: 20000, ore: 6000 }, timeSec: 3600, count: 3, damage: 45, knockback: 50, cooldownSec: 7 },
      3: { cost: { gold: 30000, food: 18000, wood: 40000, ore: 12000 }, timeSec: 14400, count: 4, damage: 65, knockback: 60, cooldownSec: 6.5 },
      4: { cost: { gold: 60000, food: 35000, wood: 80000, ore: 25000 }, timeSec: 43200, count: 5, damage: 90, knockback: 75, cooldownSec: 6 },
      5: { cost: { gold: 120000, food: 70000, wood: 160000, ore: 50000 }, timeSec: 72000, count: 6, damage: 120, knockback: 90, cooldownSec: 5.5 },
    },
  },
  catapult_towers: {
    name: 'Catapult Towers', icon: '/uploads/fortress_catapult_towers.png',
    description: 'Towers with catapults for siege defense. Area-of-effect damage.',
    maxLevel: 5, unlockFortressLevel: 3,
    levels: {
      1: { cost: { gold: 10000, food: 6000, wood: 10000, ore: 5000 }, timeSec: 1800, towerCount: 1, capacityPerTower: 1, rangeBonusPct: 20, dmgBonusPct: 40 },
      2: { cost: { gold: 22000, food: 14000, wood: 22000, ore: 12000 }, timeSec: 5400, towerCount: 1, capacityPerTower: 2, rangeBonusPct: 30, dmgBonusPct: 50 },
      3: { cost: { gold: 45000, food: 28000, wood: 45000, ore: 25000 }, timeSec: 18000, towerCount: 1, capacityPerTower: 3, rangeBonusPct: 40, dmgBonusPct: 60 },
      4: { cost: { gold: 90000, food: 55000, wood: 90000, ore: 50000 }, timeSec: 50400, towerCount: 2, capacityPerTower: 2, rangeBonusPct: 50, dmgBonusPct: 75 },
      5: { cost: { gold: 180000, food: 110000, wood: 180000, ore: 100000 }, timeSec: 86400, towerCount: 2, capacityPerTower: 3, rangeBonusPct: 60, dmgBonusPct: 90 },
    },
  },
};

const RESOURCE_TYPES = {
  gold:  { name: 'Gold',  icon: '🪙' },
  food:  { name: 'Food',  icon: '🍖' },
  ore:   { name: 'Ore',   icon: '⛏️' },
  wood:  { name: 'Wood',  icon: '🪵' },
};

const RESOURCE_SOURCE = {
  gold: 'market',
  food: 'mill',
  wood: 'sawmill',
  ore: 'mine',
};

const RESOURCE_BUILDING_TYPES = ['market', 'mill', 'sawmill', 'mine'];
const RESOURCE_BUILDING_MAP = { market: 'gold', mill: 'food', sawmill: 'wood', mine: 'ore' };

const DEFAULT_UPGRADE_CONFIG = {
  townhall: {
    maxLevel: 5,
    levels: {
      1: { resourceCostDays: { gold: 0, food: 0, wood: 0, ore: 0 }, tonCost: 0, upgradeTimeSec: 0, productionMultiplier: 1, dependencies: [], icon: '🏛️', iconLabel: 'Wooden Town Hall' },
      2: { resourceCostDays: { gold: 1, food: 1, wood: 0, ore: 0 }, tonCost: 0.5, upgradeTimeSec: 120, productionMultiplier: 1, dependencies: [{ type: 'hut', minLevel: 1 }], icon: '🏛️', iconLabel: 'Stone Town Hall' },
      3: { resourceCostDays: { gold: 2, food: 2, wood: 1, ore: 0 }, tonCost: 1, upgradeTimeSec: 1800, productionMultiplier: 1, dependencies: [{ type: 'hut', minLevel: 2 }, { type: 'market', minLevel: 1 }, { type: 'mill', minLevel: 1 }, { type: 'sawmill', minLevel: 1 }, { type: 'forge', minLevel: 1 }, { type: 'warehouse', minLevel: 1 }], icon: '🏛️', iconLabel: 'Fortified Town Hall' },
      4: { resourceCostDays: { gold: 4, food: 4, wood: 2, ore: 1 }, tonCost: 5, upgradeTimeSec: 10800, productionMultiplier: 1, dependencies: [{ type: 'hut', minLevel: 3 }, { type: 'market', minLevel: 2 }, { type: 'mill', minLevel: 2 }, { type: 'sawmill', minLevel: 2 }, { type: 'mine', minLevel: 1 }, { type: 'infantry', minLevel: 1 }, { type: 'forge', minLevel: 2 }, { type: 'warehouse', minLevel: 2 }], icon: '🏛️', iconLabel: 'Marble Town Hall' },
      5: { resourceCostDays: { gold: 7, food: 7, wood: 4, ore: 2 }, tonCost: 15, upgradeTimeSec: 36000, productionMultiplier: 1, dependencies: [{ type: 'hut', minLevel: 4 }, { type: 'market', minLevel: 3 }, { type: 'mill', minLevel: 3 }, { type: 'sawmill', minLevel: 3 }, { type: 'mine', minLevel: 2 }, { type: 'infantry', minLevel: 2 }, { type: 'archers', minLevel: 1 }, { type: 'forge', minLevel: 3 }, { type: 'warehouse', minLevel: 3 }, { type: 'herohouse', minLevel: 1 }], icon: '🏛️', iconLabel: 'Royal Town Hall' },
    },
  },
  hut: {
    maxLevel: 5,
    levels: {
      1: { resourceCostDays: { gold: 0, food: 0, wood: 0, ore: 0 }, tonCost: 0, upgradeTimeSec: 0, productionMultiplier: 1, dependencies: [], icon: '🛖', iconLabel: 'Simple Hut' },
      // 2026-08-26 (Oleg): ресурсные цены улучшения домиков подняты ×2.
      2: { resourceCostDays: { gold: 2, food: 2, wood: 0, ore: 0 }, tonCost: 0.1, upgradeTimeSec: 300, productionMultiplier: 2, dependencies: [], icon: '🏠', iconLabel: 'Brick House' },
      3: { resourceCostDays: { gold: 4, food: 4, wood: 2, ore: 0 }, tonCost: 0.2, upgradeTimeSec: 3600, productionMultiplier: 2, dependencies: [{ type: 'sawmill', minLevel: 1 }], icon: '🏡', iconLabel: 'White Brick and Tile' },
      4: { resourceCostDays: { gold: 8, food: 8, wood: 4, ore: 2 }, tonCost: 0.5, upgradeTimeSec: 10800, productionMultiplier: 2, dependencies: [{ type: 'sawmill', minLevel: 1 }, { type: 'mine', minLevel: 1 }], icon: '🏘️', iconLabel: 'Improved Brickwork' },
      5: { resourceCostDays: { gold: 14, food: 14, wood: 8, ore: 4 }, tonCost: 3, upgradeTimeSec: 36000, productionMultiplier: 2, dependencies: [{ type: 'sawmill', minLevel: 1 }, { type: 'mine', minLevel: 1 }], icon: '🏰', iconLabel: 'Stone and Gold Tile' },
    },
  },
  market: {
    maxLevel: 5,
    levels: {
      1: { resourceCostDays: { gold: 0, food: 0, wood: 0, ore: 0 }, tonCost: 0, upgradeTimeSec: 0, productionMultiplier: 1, dependencies: [], icon: '🏪', iconLabel: 'Shop' },
      2: { resourceCostDays: { gold: 1, food: 1, wood: 0, ore: 0 }, tonCost: 0.1, upgradeTimeSec: 300, productionMultiplier: 2, dependencies: [], icon: '🏪', iconLabel: 'Trading Row' },
      3: { resourceCostDays: { gold: 2, food: 2, wood: 1, ore: 0 }, tonCost: 0.2, upgradeTimeSec: 3600, productionMultiplier: 2, dependencies: [{ type: 'sawmill', minLevel: 1 }], icon: '🏪', iconLabel: 'Market' },
      4: { resourceCostDays: { gold: 4, food: 4, wood: 2, ore: 1 }, tonCost: 0.5, upgradeTimeSec: 10800, productionMultiplier: 2, dependencies: [{ type: 'sawmill', minLevel: 1 }, { type: 'mine', minLevel: 1 }], icon: '🏪', iconLabel: 'Trade Square' },
      5: { resourceCostDays: { gold: 7, food: 7, wood: 4, ore: 2 }, tonCost: 3, upgradeTimeSec: 36000, productionMultiplier: 2, dependencies: [{ type: 'sawmill', minLevel: 2 }, { type: 'mine', minLevel: 2 }], icon: '🏪', iconLabel: 'Merchant Guild' },
    },
  },
  mill: {
    maxLevel: 6,
    levels: {
      1: { resourceCostDays: { gold: 0, food: 0, wood: 0, ore: 0 }, tonCost: 0, upgradeTimeSec: 0, productionMultiplier: 1, dependencies: [], icon: '🌾', iconLabel: 'Hand Mill' },
      2: { resourceCostDays: { gold: 1, food: 1, wood: 0, ore: 0 }, tonCost: 0.1, upgradeTimeSec: 300, productionMultiplier: 2, dependencies: [], icon: '🌾', iconLabel: 'Windmill' },
      3: { resourceCostDays: { gold: 2, food: 2, wood: 1, ore: 0 }, tonCost: 0.2, upgradeTimeSec: 3600, productionMultiplier: 2, dependencies: [{ type: 'sawmill', minLevel: 1 }], icon: '🌾', iconLabel: 'Stone Mill' },
      4: { resourceCostDays: { gold: 4, food: 4, wood: 2, ore: 1 }, tonCost: 0.3, upgradeTimeSec: 10800, productionMultiplier: 2, dependencies: [{ type: 'sawmill', minLevel: 1 }, { type: 'mine', minLevel: 1 }], icon: '🌾', iconLabel: 'Grand Mill' },
      5: { resourceCostDays: { gold: 7, food: 7, wood: 4, ore: 2 }, tonCost: 2, upgradeTimeSec: 36000, productionMultiplier: 2, dependencies: [{ type: 'sawmill', minLevel: 2 }, { type: 'mine', minLevel: 2 }], icon: '🌾', iconLabel: 'Royal Mill' },
      6: { resourcesOverride: {}, goldAlt: 3000000, freeResourcesOverride: { gold: 3000000, wood: 30000, food: 20000 }, workerCapacity: 300, tonCost: 30, upgradeTimeSec: 172800, productionMultiplier: 2, dependencies: [{ type: 'townhall', minLevel: 5 }, { type: 'sawmill', minLevel: 3 }, { type: 'mine', minLevel: 3 }, { type: 'warehouse', minLevel: 3 }], icon: '🌾', iconLabel: 'Colossal Mill' },
    },
  },
  sawmill: {
    maxLevel: 6,
    levels: {
      1: { resourceCostDays: { gold: 0, food: 0, wood: 0, ore: 0 }, tonCost: 0, upgradeTimeSec: 0, productionMultiplier: 1, dependencies: [], icon: '🪵', iconLabel: 'Woodcutter' },
      2: { resourceCostDays: { gold: 1, food: 1, wood: 0, ore: 0 }, tonCost: 0.1, upgradeTimeSec: 300, productionMultiplier: 2, dependencies: [], icon: '🪵', iconLabel: 'Sawmill' },
      3: { resourceCostDays: { gold: 2, food: 2, wood: 1, ore: 0 }, tonCost: 0.2, upgradeTimeSec: 3600, productionMultiplier: 2, dependencies: [], icon: '🪵', iconLabel: 'Large Sawmill' },
      4: { resourceCostDays: { gold: 4, food: 4, wood: 2, ore: 1 }, tonCost: 0.3, upgradeTimeSec: 10800, productionMultiplier: 2, dependencies: [{ type: 'mine', minLevel: 1 }], icon: '🪵', iconLabel: 'Mechanical Sawmill' },
      5: { resourceCostDays: { gold: 7, food: 7, wood: 4, ore: 2 }, tonCost: 2, upgradeTimeSec: 36000, productionMultiplier: 2, dependencies: [{ type: 'mine', minLevel: 2 }], icon: '🪵', iconLabel: 'Lumber Workshop' },
      6: { resourcesOverride: {}, goldAlt: 3500000, freeResourcesOverride: { gold: 3500000, food: 40000, ore: 20000 }, workerCapacity: 300, tonCost: 35, upgradeTimeSec: 172800, productionMultiplier: 2, dependencies: [{ type: 'townhall', minLevel: 5 }, { type: 'mine', minLevel: 3 }, { type: 'warehouse', minLevel: 3 }], icon: '🪵', iconLabel: 'Timber Guild' },
    },
  },
  mine: {
    maxLevel: 6,
    levels: {
      1: { resourceCostDays: { gold: 0, food: 0, wood: 0, ore: 0 }, tonCost: 0, upgradeTimeSec: 0, productionMultiplier: 1, dependencies: [], icon: '⛏️', iconLabel: 'Quarry' },
      2: { resourceCostDays: { gold: 1, food: 1, wood: 0, ore: 0 }, tonCost: 0.1, upgradeTimeSec: 300, productionMultiplier: 2, dependencies: [], icon: '⛏️', iconLabel: 'Mine' },
      3: { resourceCostDays: { gold: 2, food: 2, wood: 1, ore: 0 }, tonCost: 0.2, upgradeTimeSec: 3600, productionMultiplier: 2, dependencies: [{ type: 'sawmill', minLevel: 1 }], icon: '⛏️', iconLabel: 'Deep Mine' },
      4: { resourceCostDays: { gold: 4, food: 4, wood: 2, ore: 1 }, tonCost: 0.3, upgradeTimeSec: 10800, productionMultiplier: 2, dependencies: [{ type: 'sawmill', minLevel: 1 }], icon: '⛏️', iconLabel: 'Ore Mine' },
      5: { resourceCostDays: { gold: 7, food: 7, wood: 4, ore: 2 }, tonCost: 2, upgradeTimeSec: 36000, productionMultiplier: 2, dependencies: [{ type: 'sawmill', minLevel: 2 }], icon: '⛏️', iconLabel: 'Royal Mine' },
      6: { resourcesOverride: {}, goldAlt: 8000000, freeResourcesOverride: { gold: 8000000, wood: 120000, food: 100000 }, workerCapacity: 300, tonCost: 80, upgradeTimeSec: 172800, productionMultiplier: 2, dependencies: [{ type: 'townhall', minLevel: 5 }, { type: 'sawmill', minLevel: 3 }, { type: 'warehouse', minLevel: 3 }], icon: '⛏️', iconLabel: 'Deep Vein Mine' },
    },
  },
  warehouse: {
    maxLevel: 5,
    levels: {
      1: { resourceCostDays: { gold: 0, food: 0, wood: 0, ore: 0 }, tonCost: 0, upgradeTimeSec: 0, productionMultiplier: 1, dependencies: [], icon: '📦', iconLabel: 'Shed' },
      2: { resourceCostDays: { gold: 1, food: 1, wood: 0, ore: 0 }, tonCost: 0.1, upgradeTimeSec: 300, productionMultiplier: 1, dependencies: [], icon: '📦', iconLabel: 'Barn' },
      3: { resourceCostDays: { gold: 2, food: 2, wood: 1, ore: 0 }, tonCost: 0.2, upgradeTimeSec: 3600, productionMultiplier: 1, dependencies: [{ type: 'sawmill', minLevel: 1 }], icon: '📦', iconLabel: 'Storage' },
      4: { resourceCostDays: { gold: 4, food: 4, wood: 2, ore: 1 }, tonCost: 0.5, upgradeTimeSec: 10800, productionMultiplier: 1, dependencies: [{ type: 'sawmill', minLevel: 1 }, { type: 'mine', minLevel: 1 }], icon: '📦', iconLabel: 'Large Warehouse' },
      5: { resourceCostDays: { gold: 7, food: 7, wood: 4, ore: 2 }, tonCost: 3, upgradeTimeSec: 36000, productionMultiplier: 1, dependencies: [{ type: 'sawmill', minLevel: 2 }, { type: 'mine', minLevel: 2 }], icon: '📦', iconLabel: 'Vault' },
    },
  },
  infantry: {
    maxLevel: 5,
    levels: {
      1: { resourceCostDays: { gold: 0, food: 0, wood: 0, ore: 0 }, tonCost: 0, upgradeTimeSec: 0, productionMultiplier: 1, dependencies: [], icon: '🗡️', iconLabel: 'Militia' },
      2: { resourceCostDays: { gold: 1, food: 1, wood: 0, ore: 0 }, tonCost: 0.1, upgradeTimeSec: 300, productionMultiplier: 1, dependencies: [], icon: '🗡️', iconLabel: 'Swordsmen' },
      3: { resourceCostDays: { gold: 2, food: 2, wood: 1, ore: 1 }, tonCost: 0.3, upgradeTimeSec: 3600, productionMultiplier: 1, dependencies: [{ type: 'forge', minLevel: 1 }], icon: '🗡️', iconLabel: 'Men-at-Arms' },
      4: { resourceCostDays: { gold: 4, food: 4, wood: 2, ore: 2 }, tonCost: 2, upgradeTimeSec: 10800, productionMultiplier: 1, dependencies: [{ type: 'forge', minLevel: 2 }], icon: '🗡️', iconLabel: 'Heavy Infantry' },
      5: { resourceCostDays: { gold: 7, food: 7, wood: 4, ore: 4 }, tonCost: 5, upgradeTimeSec: 36000, productionMultiplier: 1, dependencies: [{ type: 'forge', minLevel: 3 }], icon: '🗡️', iconLabel: 'Elite Guard' },
    },
  },
  archers: {
    maxLevel: 5,
    levels: {
      1: { resourceCostDays: { gold: 0, food: 0, wood: 0, ore: 0 }, tonCost: 0, upgradeTimeSec: 0, productionMultiplier: 1, dependencies: [], icon: '🏹', iconLabel: 'Hunters' },
      2: { resourceCostDays: { gold: 1, food: 1, wood: 1, ore: 0 }, tonCost: 0.1, upgradeTimeSec: 300, productionMultiplier: 1, dependencies: [{ type: 'sawmill', minLevel: 1 }], icon: '🏹', iconLabel: 'Archers' },
      3: { resourceCostDays: { gold: 2, food: 2, wood: 2, ore: 0 }, tonCost: 0.3, upgradeTimeSec: 3600, productionMultiplier: 1, dependencies: [{ type: 'sawmill', minLevel: 2 }], icon: '🏹', iconLabel: 'Crossbowmen' },
      4: { resourceCostDays: { gold: 4, food: 4, wood: 3, ore: 1 }, tonCost: 2, upgradeTimeSec: 10800, productionMultiplier: 1, dependencies: [{ type: 'sawmill', minLevel: 2 }, { type: 'forge', minLevel: 1 }], icon: '🏹', iconLabel: 'Sharpshooters' },
      5: { resourceCostDays: { gold: 7, food: 7, wood: 5, ore: 2 }, tonCost: 5, upgradeTimeSec: 36000, productionMultiplier: 1, dependencies: [{ type: 'sawmill', minLevel: 3 }, { type: 'forge', minLevel: 2 }], icon: '🏹', iconLabel: 'Elite Marksmen' },
    },
  },
  cavalry: {
    maxLevel: 5,
    levels: {
      1: { resourceCostDays: { gold: 0, food: 0, wood: 0, ore: 0 }, tonCost: 0, upgradeTimeSec: 0, productionMultiplier: 1, dependencies: [], icon: '🐴', iconLabel: 'Scouts' },
      2: { resourceCostDays: { gold: 1, food: 2, wood: 0, ore: 1 }, tonCost: 0.2, upgradeTimeSec: 300, productionMultiplier: 1, dependencies: [{ type: 'forge', minLevel: 1 }], icon: '🐴', iconLabel: 'Riders' },
      3: { resourceCostDays: { gold: 2, food: 3, wood: 1, ore: 2 }, tonCost: 0.5, upgradeTimeSec: 3600, productionMultiplier: 1, dependencies: [{ type: 'forge', minLevel: 2 }], icon: '🐴', iconLabel: 'Knights' },
      4: { resourceCostDays: { gold: 4, food: 5, wood: 2, ore: 3 }, tonCost: 3, upgradeTimeSec: 10800, productionMultiplier: 1, dependencies: [{ type: 'forge', minLevel: 2 }, { type: 'mine', minLevel: 2 }], icon: '🐴', iconLabel: 'Heavy Cavalry' },
      5: { resourceCostDays: { gold: 7, food: 8, wood: 4, ore: 5 }, tonCost: 8, upgradeTimeSec: 36000, productionMultiplier: 1, dependencies: [{ type: 'forge', minLevel: 3 }, { type: 'mine', minLevel: 3 }], icon: '🐴', iconLabel: 'Paladins' },
    },
  },
  catapults: {
    maxLevel: 5,
    levels: {
      1: { resourceCostDays: { gold: 0, food: 0, wood: 0, ore: 0 }, tonCost: 0, upgradeTimeSec: 0, productionMultiplier: 1, dependencies: [], icon: '🪨', iconLabel: 'Sling' },
      2: { resourceCostDays: { gold: 2, food: 1, wood: 2, ore: 1 }, tonCost: 0.2, upgradeTimeSec: 600, productionMultiplier: 1, dependencies: [{ type: 'sawmill', minLevel: 1 }, { type: 'forge', minLevel: 1 }], icon: '🪨', iconLabel: 'Ballista' },
      3: { resourceCostDays: { gold: 3, food: 2, wood: 3, ore: 2 }, tonCost: 0.5, upgradeTimeSec: 3600, productionMultiplier: 1, dependencies: [{ type: 'sawmill', minLevel: 2 }, { type: 'forge', minLevel: 2 }], icon: '🪨', iconLabel: 'Catapult' },
      4: { resourceCostDays: { gold: 5, food: 3, wood: 5, ore: 3 }, tonCost: 3, upgradeTimeSec: 10800, productionMultiplier: 1, dependencies: [{ type: 'sawmill', minLevel: 2 }, { type: 'forge', minLevel: 2 }, { type: 'mine', minLevel: 2 }], icon: '🪨', iconLabel: 'Trebuchet' },
      5: { resourceCostDays: { gold: 8, food: 5, wood: 7, ore: 5 }, tonCost: 8, upgradeTimeSec: 36000, productionMultiplier: 1, dependencies: [{ type: 'sawmill', minLevel: 3 }, { type: 'forge', minLevel: 3 }, { type: 'mine', minLevel: 3 }], icon: '🪨', iconLabel: 'Siege Tower' },
    },
  },
  laboratory: {
    maxLevel: 5,
    levels: {
      1: { resourceCostDays: { gold: 0, food: 0, wood: 0, ore: 0 }, tonCost: 0, upgradeTimeSec: 0, productionMultiplier: 1, dependencies: [], icon: '🔬', iconLabel: 'Workshop' },
      2: { resourceCostDays: { gold: 2, food: 1, wood: 1, ore: 1 }, tonCost: 0.2, upgradeTimeSec: 600, productionMultiplier: 1, dependencies: [{ type: 'forge', minLevel: 1 }], icon: '🔬', iconLabel: 'Alchemical Lab' },
      3: { resourceCostDays: { gold: 3, food: 2, wood: 2, ore: 2 }, tonCost: 0.5, upgradeTimeSec: 3600, productionMultiplier: 1, dependencies: [{ type: 'forge', minLevel: 2 }, { type: 'mine', minLevel: 1 }], icon: '🔬', iconLabel: 'Research Center' },
      4: { resourceCostDays: { gold: 5, food: 3, wood: 3, ore: 3 }, tonCost: 3, upgradeTimeSec: 10800, productionMultiplier: 1, dependencies: [{ type: 'forge', minLevel: 2 }, { type: 'mine', minLevel: 2 }], icon: '🔬', iconLabel: 'Academy' },
      5: { resourceCostDays: { gold: 8, food: 5, wood: 5, ore: 5 }, tonCost: 8, upgradeTimeSec: 36000, productionMultiplier: 1, dependencies: [{ type: 'forge', minLevel: 3 }, { type: 'mine', minLevel: 3 }], icon: '🔬', iconLabel: 'Grand Academy' },
    },
  },
  forge: {
    maxLevel: 5,
    levels: {
      1: { resourceCostDays: { gold: 0, food: 0, wood: 0, ore: 0 }, tonCost: 0, upgradeTimeSec: 0, productionMultiplier: 1, dependencies: [], icon: '🔨', iconLabel: 'Anvil' },
      2: { resourceCostDays: { gold: 1, food: 1, wood: 0, ore: 0 }, tonCost: 0.1, upgradeTimeSec: 300, productionMultiplier: 1, dependencies: [], icon: '🔨', iconLabel: 'Forge' },
      3: { resourceCostDays: { gold: 2, food: 2, wood: 1, ore: 1 }, tonCost: 0.3, upgradeTimeSec: 3600, productionMultiplier: 1, dependencies: [{ type: 'sawmill', minLevel: 1 }, { type: 'mine', minLevel: 1 }], icon: '🔨', iconLabel: 'Armory' },
      4: { resourceCostDays: { gold: 4, food: 4, wood: 2, ore: 2 }, tonCost: 2, upgradeTimeSec: 10800, productionMultiplier: 1, dependencies: [{ type: 'sawmill', minLevel: 2 }, { type: 'mine', minLevel: 2 }], icon: '🔨', iconLabel: 'Weaponsmith' },
      5: { resourceCostDays: { gold: 7, food: 7, wood: 4, ore: 4 }, tonCost: 5, upgradeTimeSec: 36000, productionMultiplier: 1, dependencies: [{ type: 'sawmill', minLevel: 3 }, { type: 'mine', minLevel: 3 }], icon: '🔨', iconLabel: 'Royal Forge' },
    },
  },
  herohouse: {
    maxLevel: 5,
    levels: {
      1: { resourceCostDays: { gold: 0, food: 0, wood: 0, ore: 0 }, tonCost: 0, upgradeTimeSec: 0, productionMultiplier: 1, dependencies: [], icon: '🦸', iconLabel: 'Hero Tent' },
      2: { resourceCostDays: { gold: 2, food: 2, wood: 0, ore: 0 }, tonCost: 0.2, upgradeTimeSec: 600, productionMultiplier: 1, dependencies: [], icon: '🦸', iconLabel: 'Hero House' },
      3: { resourceCostDays: { gold: 4, food: 4, wood: 2, ore: 1 }, tonCost: 0.5, upgradeTimeSec: 7200, productionMultiplier: 1, dependencies: [{ type: 'sawmill', minLevel: 1 }, { type: 'mine', minLevel: 1 }], icon: '🦸', iconLabel: 'Hero Mansion' },
      4: { resourceCostDays: { gold: 7, food: 7, wood: 4, ore: 2 }, tonCost: 3, upgradeTimeSec: 43200, productionMultiplier: 1, dependencies: [{ type: 'sawmill', minLevel: 2 }, { type: 'mine', minLevel: 2 }], icon: '🦸', iconLabel: 'Hero Palace' },
      5: { resourceCostDays: { gold: 14, food: 14, wood: 7, ore: 4 }, tonCost: 8, upgradeTimeSec: 36000, productionMultiplier: 1, dependencies: [{ type: 'sawmill', minLevel: 3 }, { type: 'mine', minLevel: 3 }], icon: '🦸', iconLabel: 'Hero Citadel' },
    },
  },
  fortress: {
    maxLevel: 5,
    levels: {
      1: { resourceCostDays: { gold: 2, food: 2, wood: 2, ore: 1 }, tonCost: 5, upgradeTimeSec: 0, productionMultiplier: 1, dependencies: [], icon: '🏰', iconLabel: 'Outpost' },
      2: { resourceCostDays: { gold: 4, food: 4, wood: 3, ore: 2 }, tonCost: 0.5, upgradeTimeSec: 3600, productionMultiplier: 1, dependencies: [{ type: 'forge', minLevel: 2 }], icon: '🏰', iconLabel: 'Fortified Outpost' },
      3: { resourceCostDays: { gold: 6, food: 6, wood: 5, ore: 3 }, tonCost: 5, upgradeTimeSec: 10800, productionMultiplier: 1, dependencies: [{ type: 'forge', minLevel: 3 }], icon: '🏯', iconLabel: 'Citadel' },
      4: { resourceCostDays: { gold: 10, food: 10, wood: 7, ore: 5 }, tonCost: 10, upgradeTimeSec: 57600, productionMultiplier: 1, dependencies: [{ type: 'forge', minLevel: 4 }], icon: '🏯', iconLabel: 'Fortified Citadel' },
      5: { resourceCostDays: { gold: 15, food: 15, wood: 10, ore: 8 }, tonCost: 20, upgradeTimeSec: 36000, productionMultiplier: 1, dependencies: [{ type: 'forge', minLevel: 5 }], icon: '♜', iconLabel: 'Castle' },
    },
  },
  // reinvest_yard («Биржа добычи») удалён 2026-08-26 (Олег) — пул добычи убран.
};

let UPGRADE_CONFIG = structuredClone(DEFAULT_UPGRADE_CONFIG);

export function loadUpgradeConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
      UPGRADE_CONFIG = { ...structuredClone(DEFAULT_UPGRADE_CONFIG), ...raw };
      return;
    }
  } catch {}
  UPGRADE_CONFIG = structuredClone(DEFAULT_UPGRADE_CONFIG);
}

export function saveUpgradeConfig(config) {
  UPGRADE_CONFIG = config;
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf-8');
}

export function getUpgradeConfig() {
  return UPGRADE_CONFIG;
}

loadUpgradeConfig();

// --- Building config overrides (admin-editable baseHP/baseDEF) ---

export function loadBuildingOverrides() {
  try {
    if (fs.existsSync(BUILDING_OVERRIDES_PATH)) {
      const raw = JSON.parse(fs.readFileSync(BUILDING_OVERRIDES_PATH, 'utf-8'));
      for (const [type, overrides] of Object.entries(raw)) {
        if (BUILDING_CONFIG[type]) {
          if (overrides.baseHP != null) BUILDING_CONFIG[type].baseHP = overrides.baseHP;
          if (overrides.baseDEF != null) BUILDING_CONFIG[type].baseDEF = overrides.baseDEF;
        }
      }
    }
  } catch {}
}

export function saveBuildingOverrides(overrides) {
  for (const [type, vals] of Object.entries(overrides)) {
    if (BUILDING_CONFIG[type]) {
      if (vals.baseHP != null) BUILDING_CONFIG[type].baseHP = vals.baseHP;
      if (vals.baseDEF != null) BUILDING_CONFIG[type].baseDEF = vals.baseDEF;
    }
  }
  fs.writeFileSync(BUILDING_OVERRIDES_PATH, JSON.stringify(overrides, null, 2), 'utf-8');
}

loadBuildingOverrides();

// --- Slot cost overrides ---
const SLOT_OVERRIDES_PATH = path.join(__dirname, 'data', 'slot-overrides.json');

function loadSlotOverrides() {
  try {
    if (fs.existsSync(SLOT_OVERRIDES_PATH)) {
      const raw = JSON.parse(fs.readFileSync(SLOT_OVERRIDES_PATH, 'utf-8'));
      for (const [type, overrides] of Object.entries(raw)) {
        if (BUILDING_CONFIG[type] && Array.isArray(overrides.slotCosts)) {
          BUILDING_CONFIG[type].slotCosts = overrides.slotCosts;
        }
      }
    }
  } catch {}
}
loadSlotOverrides();

// --- UI Icons (resources, currency, stats, nav groups, UI elements) ---

const DEFAULT_UI_ICONS = {
  res_gold: '🪙',
  res_food: '🍖',
  res_ore: '⛏️',
  res_wood: '🪵',
  currency_ton: '💎',
  stat_population: '👤',
  stat_worker: '👷',
  nav_townhall: '🏛️',
  nav_hut: '🏠',
  nav_market: '🏪',
  nav_resources: '⚒️',
  nav_barracks: '⚔️',
  nav_upgrades: '🔧',
  nav_forge: '🔨',
  nav_lab: '🔬',
  nav_hero: '🦸',
  nav_warehouse: '📦',
  nav_mill: '🌾',
  nav_sawmill: '🪵',
  nav_mine: '⛏️',
  nav_infantry: '🗡️',
  nav_archers: '🏹',
  nav_cavalry: '🐴',
  nav_catapults: '🪨',
  nav_fortress: '🏰',
  nav_military: '⚔️',
  ui_shield: '🛡️',
  ui_boost: '⚡',
  ui_clock: '⏱',
  ui_upgrade: '⬆️',
};

let UI_ICONS = { ...DEFAULT_UI_ICONS };

function loadUiIcons() {
  try {
    if (fs.existsSync(UI_ICONS_PATH)) {
      const raw = JSON.parse(fs.readFileSync(UI_ICONS_PATH, 'utf-8'));
      UI_ICONS = { ...DEFAULT_UI_ICONS, ...raw };
      return;
    }
  } catch {}
  UI_ICONS = { ...DEFAULT_UI_ICONS };
}

export function saveUiIcons(icons) {
  UI_ICONS = { ...DEFAULT_UI_ICONS, ...icons };
  fs.writeFileSync(UI_ICONS_PATH, JSON.stringify(UI_ICONS, null, 2), 'utf-8');
}

export function getUiIcons() {
  return UI_ICONS;
}

loadUiIcons();

// --- Slot costs ---

export function getRawSlotCost(type, slotIndex) {
  const config = BUILDING_CONFIG[type];
  if (!config || slotIndex < 0 || slotIndex >= config.maxSlots) return Infinity;
  return config.slotCosts[slotIndex];
}

// 2026-08-14 (Oleg): TON-цена за постройку слотов зданий (в т.ч. слоты Хижины) порезана в 100 раз.
// 2026-08-16 (Oleg): цены на постройку были слишком низкими — подняты ×10 (делитель 100→10).
export function getSlotCost(type, slotIndex) {
  const raw = getRawSlotCost(type, slotIndex);
  if (raw === Infinity) return Infinity;
  return +(raw / 10).toFixed(4);
}

const SLOT_RESOURCE_PER_TON = { gold: 200, food: 800, wood: 500, ore: 300 };

export function getSlotResourceCost(type, slotIndex) {
  const tonCost = getRawSlotCost(type, slotIndex); // resource alt-path stays on the original (undivided) base
  if (tonCost === Infinity || tonCost <= 0) return null;
  // Новые слоты домов 6-10 (Oleg 2026-08-25): альтернатива 1 TON — ровно 1 млн голд
  // (чистый голд-сток в казну Дома, без еды/дерева/руды). Стимул строить домики,
  // чтобы плодить жителей на стройку Стены; голд-сток не разгоняет инфляцию.
  if (type === 'hut' && slotIndex >= 5) {
    return { gold: 1000000, food: 0, wood: 0, ore: 0 };
  }
  return {
    gold: Math.round(tonCost * SLOT_RESOURCE_PER_TON.gold),
    food: Math.round(tonCost * SLOT_RESOURCE_PER_TON.food),
    wood: Math.round(tonCost * SLOT_RESOURCE_PER_TON.wood),
    ore: Math.round(tonCost * SLOT_RESOURCE_PER_TON.ore),
  };
}

// --- Population ---

export function getPopulationStats(level, townhallBonusPct = 0) {
  const baseMax = 5;
  const baseRate = 1;
  const mult = Math.pow(2, level - 1);
  const bonusMult = townhallBonusPct > 0 ? (1 + townhallBonusPct / 100) : 1;
  return {
    maxPopulation: Math.floor(baseMax * mult * bonusMult),
    ratePerHour: baseRate * mult,
  };
}

export function getWorkerCapacity(level, townhallBonusPct = 0, buildingType = null) {
  // 2026-08-26 (Oleg): флэт-потолок ёмкости рабочих на тире (напр. L6 = 300/здание, жёсткий,
  // без ратушного бонуса — предсказуемо). Иначе натуральная формула 5×2^(lvl−1).
  if (buildingType) {
    const conf = UPGRADE_CONFIG[buildingType];
    const flat = conf && conf.levels && conf.levels[level] && conf.levels[level].workerCapacity;
    if (flat && flat > 0) return flat;
  }
  const base = 5 * Math.pow(2, level - 1);
  const bonusMult = townhallBonusPct > 0 ? (1 + townhallBonusPct / 100) : 1;
  return Math.floor(base * bonusMult);
}

export function calculateBuildingPopulation(building, townhallBonusPct = 0, researchBonuses = {}) {
  if (building.type !== 'hut' && building.type !== 'townhall') return null;

  const level = building.level || 1;
  const bonus = building.type === 'townhall' ? 0 : townhallBonusPct;
  const stats = getPopulationStats(level, bonus);
  const popMaxMult = 1 + (researchBonuses.pop_max_pct || 0) / 100;
  const popGrowthMult = 1 + (researchBonuses.pop_growth_pct || 0) / 100;
  const effectiveMax = Math.floor(stats.maxPopulation * popMaxMult);
  const effectiveRate = +(stats.ratePerHour * popGrowthMult).toFixed(2);
  const currentPop = building.population ?? 1;

  const now = Math.floor(Date.now() / 1000);
  const lastUpdate = building.lastPopulationUpdate || building.createdAt || now;
  const elapsedHours = Math.max(0, (now - lastUpdate) / 3600);
  const grown = currentPop + effectiveRate * elapsedHours;
  const newPop = Math.min(effectiveMax, Math.floor(grown));

  return { population: newPop, maxPopulation: effectiveMax, ratePerHour: effectiveRate };
}

// --- Town hall bonus ---

export function getTownhallBonus(buildings) {
  const townhall = buildings.find((b) => b.type === 'townhall');
  if (!townhall) return 0;
  const level = townhall.level || 1;
  return level * 10;
}

export function getFortressBonus(buildings) {
  const fort = buildings.find(b => b.type === 'fortress');
  if (!fort) return 0;
  // 2026-08-12 Oleg: fortress city HP/DEF bonus max 15% (was 75% at lvl5) — ×3 per level.
  return (fort.level || 1) * 3;
}

export function getFortressData(buildings) {
  const fort = buildings.find(b => b.type === 'fortress');
  if (!fort) return null;
  const fd = fort.fortressData || { moat: 0, spikes: 0, towers: 0, catapult_towers: 0, logs: 0, garrisonedArchers: 0, garrisonedCatapults: 0 };
  const level = fort.level || 1;
  const result = { level };
  for (const sub of ['moat', 'spikes', 'towers', 'catapult_towers', 'logs']) {
    const sLvl = fd[sub] || 0;
    if (sLvl > 0 && FORTRESS_SUB_CONFIG[sub]) {
      const cfg = FORTRESS_SUB_CONFIG[sub].levels[sLvl];
      result[sub] = { level: sLvl, ...cfg };
    } else {
      result[sub] = { level: 0 };
    }
  }
  result.garrisonedArchers = fd.garrisonedArchers || 0;
  result.garrisonedCatapults = fd.garrisonedCatapults || 0;
  return result;
}

// Returns the REAL fortress bonus percentage that is actually applied in
// combat (see server/routes/battle.js). Formula mirrors the defender-side
// block: spikes×2% (×spikeResearch), moat×1.5%, towers×2%, logs×1.5%,
// catapult_towers×2%. Garrisoned units are not a percentage — they spawn
// as real stationary units in simulation, so they are reported separately.
export function estimateFortressDefenseBonus(fortressData, researchBonuses = {}) {
  if (!fortressData) return 0;
  const moatLvl = fortressData.moat?.level || 0;
  const spikeLvl = fortressData.spikes?.level || 0;
  const towersLvl = fortressData.towers?.level || 0;
  const catTowersLvl = fortressData.catapult_towers?.level || 0;
  const logLvl = fortressData.logs?.level || 0;
  const spikeResearch = 1 + (researchBonuses?.fortress_spike_dps_pct || 0) / 100;

  const fraction =
    (spikeLvl * 0.02 * spikeResearch) +
    (moatLvl * 0.015) +
    (towersLvl * 0.02) +
    (logLvl * 0.015) +
    (catTowersLvl * 0.02);

  return Math.round(fraction * 1000) / 10;
}

/** Merged building HP/DEF % from research, heroes, and clan. */
export function mergeBuildingPctBonuses(researchBonuses = {}, heroBonuses = {}, clanBonuses = {}) {
  return {
    building_hp_pct:
      (researchBonuses.building_hp_pct || 0) +
      (heroBonuses.building_hp_pct || 0) +
      (clanBonuses.building_hp_pct || 0),
    building_def_pct:
      (researchBonuses.building_def_pct || 0) +
      (heroBonuses.building_def_pct || 0) +
      (clanBonuses.building_def_pct || 0),
  };
}

/** City HP/DEF totals — same formula for home UI and battle banners. */
export function computeCityTotals(buildings, researchBonuses = {}, heroBonuses = {}, clanBonuses = {}) {
  const bonus = getTownhallBonus(buildings);
  const fortBonus = getFortressBonus(buildings);
  const merged = mergeBuildingPctBonuses(researchBonuses, heroBonuses, clanBonuses);
  const hpMult = 1 + merged.building_hp_pct / 100;
  const defMult = 1 + merged.building_def_pct / 100;
  let totalHp = 0;
  let totalDef = 0;
  for (const b of buildings) {
    const config = BUILDING_CONFIG[b.type];
    if (!config || !config.baseHP) continue;
    const level = b.level || 1;
    const bonusMult = b.type === 'townhall' ? 1 : (1 + bonus / 100);
    totalHp += Math.round(config.baseHP * level * bonusMult * hpMult);
    totalDef += Math.round(config.baseDEF * level * bonusMult * defMult);
  }
  if (fortBonus > 0) {
    totalHp = Math.round(totalHp * (1 + fortBonus / 100));
    totalDef = Math.round(totalDef * (1 + fortBonus / 100));
  }
  return { cityMaxHp: totalHp, cityDefense: totalDef };
}

export function calcCityStats(buildings, researchBonuses = {}, clanBonuses = {}, heroBonuses = {}) {
  return computeCityTotals(buildings, researchBonuses, heroBonuses, clanBonuses);
}

// --- Damage penalty ---

export function getDamagePenalty(buildings, researchBonuses = {}, heroBonuses = {}, clanBonuses = {}) {
  const bonus = getTownhallBonus(buildings);
  const combinedHpPct = (researchBonuses.building_hp_pct || 0) + (heroBonuses.building_hp_pct || 0) + (clanBonuses.building_hp_pct || 0);
  const hpResearchMult = 1 + combinedHpPct / 100;
  let cityMaxHp = 0, cityCurrentHp = 0;
  for (const b of buildings) {
    const cfg = BUILDING_CONFIG[b.type];
    if (!cfg || !cfg.baseHP) continue;
    const level = b.level || 1;
    const bonusMult = b.type === 'townhall' ? 1 : (1 + bonus / 100);
    const maxHp = Math.round(cfg.baseHP * level * bonusMult * hpResearchMult);
    cityMaxHp += maxHp;
    cityCurrentHp += Math.min(b.currentHp ?? maxHp, maxHp);
  }
  if (cityMaxHp <= 0) return 0;
  return Math.round((1 - cityCurrentHp / cityMaxHp) * 50);
}

// --- Repair cost calculation ---

export function calcRepairCost(buildings, researchBonuses = {}, heroBonuses = {}, clanBonuses = {}) {
  const bonus = getTownhallBonus(buildings);
  const combinedHpPct = (researchBonuses.building_hp_pct || 0) + (heroBonuses.building_hp_pct || 0) + (clanBonuses.building_hp_pct || 0);
  const hpResearchMult = 1 + combinedHpPct / 100;
  const cost = { gold: 0, food: 0, wood: 0, ore: 0 };
  let hasDamage = false;
  for (const b of buildings) {
    const cfg = BUILDING_CONFIG[b.type];
    if (!cfg || !cfg.baseHP) continue;
    const level = b.level || 1;
    const bonusMult = b.type === 'townhall' ? 1 : (1 + bonus / 100);
    const maxHp = Math.round(cfg.baseHP * level * bonusMult * hpResearchMult);
    const cur = Math.min(b.currentHp ?? maxHp, maxHp);
    if (cur >= maxHp) continue;
    hasDamage = true;
    const damagePct = (maxHp - cur) / maxHp;
    for (let lvl = 1; lvl <= level; lvl++) {
      const upgCost = getUpgradeCost(b.type, lvl);
      if (!upgCost) continue;
      for (const r of ['gold', 'food', 'wood', 'ore']) {
        cost[r] += Math.ceil((upgCost.resources[r] || 0) * damagePct);
      }
    }
  }
  return hasDamage ? cost : null;
}

// --- Level-aware production ---

// 🏭 Кумулятивный множитель добычи предприятия от его уровня.
// Собирается из productionMultiplier каждого уровня в UPGRADE_CONFIG (уважает
// админ-оверрайды в data/admin-config.json): L1=×1, далее перемножаем
// productionMultiplier за каждый уровень до текущего. По умолчанию ×2/уровень
// → L2=×2, L3=×4, L4=×8, L5=×16. Если конфига апгрейда нет — мягкий фолбэк на
// старую линейную формулу, чтобы ничего не обнулилось.
export function getCumulativeProductionMult(type, level) {
  const lvl = Math.max(1, Number(level) || 1);
  const conf = UPGRADE_CONFIG[type];
  if (!conf || !conf.levels) return 1 + (lvl - 1) * 0.5;
  let mult = 1;
  for (let l = 2; l <= lvl; l++) {
    const lc = conf.levels[l];
    const m = lc && Number(lc.productionMultiplier);
    mult *= (Number.isFinite(m) && m > 0) ? m : 1;
  }
  return mult;
}

// Коэффициент базовой добычи Ратуши: perMin = level² × COEF / 60. L1 = 8/ч каждого
// ресурса, L5 = 200/ч (×25 от уровня × коэф). Ратуша даёт все 4 ресурса сразу.
const TOWNHALL_PROD_COEF = 8;

// 🏭 Глобальное понижение добычи всех зданий в 100 раз (Олег 2026-08-26,
// «всю добычу от этих зданий понизь в 100 раз»). Делится итоговая добыча
// КАЖДОГО здания (включая Ратушу) — цены/апгрейды/навыки героев не трогаем.
// INCOME-1312 (Олег 13.12.2026): было 100 — рабочие не давали заметной прибавки; теперь здания и рабочие ×10.
const GLOBAL_PRODUCTION_DIV = 10;
// Проценты героев/исследований/клана остаются в ПРЕЖНЕМ абсолютном размере (считаются от старой базы, 1/10 новой):
// иначе у прокачанных аккаунтов ×10 умножался на их бонусы (до 2,4 млн еды в сутки). Начисление и показ — через неё.
export const productionBonusMult = (mult) => (mult > 1 ? 1 + (mult - 1) / 10 : mult);

// INCOME-1312b (Олег 13.12.2026, вариант Б): все множители добычи зданий СКЛАДЫВАЮТСЯ (проценты героев/исследований/клана уже смягчены
// через productionBonusMult, плюс буст, постоянный буст, догонялка; скины - отдельно, после потолка, см. SKINCAP-2212) и проходят через ОДИН потолок на суточную добычу ресурса:
// до колена INCOME_CAP_KNEE (еды/сутки, остальное в пропорции 1:4:2:2) без изменений, выше - колено * (Y/колено)^INCOME_CAP_POW.
// Ратуша 1-3: множители по-прежнему перемножаются (доход не уменьшается), потолок их не касается (они ниже колена).
// Начисление (calculatePendingResources) и показ «+X/мин» (routes/game.js) считают через эту одну функцию.
const CAP_RATIO = { food: 1, gold: 0.25, wood: 0.5, ore: 0.5 };
const CAP_KNEE = Number(process.env.INCOME_CAP_KNEE) || 91000;
const CAP_POW = Number(process.env.INCOME_CAP_POW) || 0.5;
export function incomeFactors(merged, boosts, buildings, nowSec, baseByMin) {
  const th = (buildings || []).find((b) => b && b.type === 'townhall');
  const thLvl = th ? th.level || 1 : 1;
  const { productionBoost, permanentProductionBoost, damagePenalty, catchUpMult, skinMult } = boosts || {};
  const pb = productionBoost && productionBoost.multiplier > 1 && productionBoost.expiresAt > nowSec ? productionBoost.multiplier : 1;
  const pm = permanentProductionBoost && permanentProductionBoost.multiplier > 1 ? permanentProductionBoost.multiplier : 1;
  const cu = catchUpMult > 1 ? catchUpMult : 1;
  const sk = skinMult > 1 ? skinMult : 1;
  const dmg = damagePenalty > 0 ? 1 - damagePenalty / 100 : 1;
  const allP = (merged.all_production_pct || 0) / 100;
  const keys = {
    gold: ['gold_production_pct', 'gold_per_worker_pct', 'gold_speed_pct'],
    food: ['food_production_pct', 'food_per_worker_pct', 'food_speed_pct'],
    wood: ['wood_production_pct', 'wood_per_worker_pct', 'wood_speed_pct'],
    ore: ['ore_production_pct', 'ore_per_worker_pct', 'ore_speed_pct'],
  };
  const out = {};
  for (const res of ['gold', 'food', 'wood', 'ore']) {
    let mult = 1 + allP;
    for (const k of keys[res]) if (merged[k]) mult += merged[k] / 100;
    const bd = productionBonusMult(mult);
    const T = thLvl <= 3 ? bd * pb * pm * cu : 1 + (bd - 1) + (pb - 1) + (pm - 1) + (cu - 1);
    const ratio = CAP_RATIO[res];
    const y = ((Number(baseByMin && baseByMin[res]) || 0) * 1440 * T) / ratio;
    const shrink = y > CAP_KNEE ? (Math.pow(y / CAP_KNEE, CAP_POW) * CAP_KNEE) / y : 1;
    // SKINCAP-2212 (Олег 22.12.2026): бонус скинов умножает добычу зданий ПОСЛЕ потолка. Раньше складывался внутри T,
    // и у прокачанных игроков потолок срезал +52% до ~+3%.
    const f = T * shrink * dmg * sk;
    out[res] = { f, bd, disp: f / bd };
  }
  return out;
}

// 🏭 Глобальный множитель добычи всех зданий. Применяется единым коэффициентом к
// итоговой добыче КАЖДОГО здания — и реальный /collect, и превью в BuildPanel
// (enrichBuildings читает ту же getBuildingProduction), поэтому фактические и
// визуальные цифры остаются согласованными и растут одновременно. Цены/апгрейды/
// навыки не трогаем.
//   ×2  — Олег 2026-08-26, «подними и фактическую, и визуальную составляющие в два раза».
//   ×20 — БЫЛО (2026-08-26, «подними ещё в 10 раз» → 2×10). ОТКАЧЕНО 2026-09-02:
//     Олег «Поверх х20 буст добычи? Когда я такое заказывал?» — этот ×10 он не заказывал.
//     При этом дисплей ранее делился на 10 (VISUAL_PROD_DISPLAY_DIV=10), т.е. игроки
//     ФАКТИЧЕСКИ получали ×10 от показанного (raw×0.2), а видели raw×0.02. Сегодня дисплей
//     сделали реальным (÷1), из-за чего цифры прыгнули ×10 и «вылез» этот ×20.
//     Возвращаем множитель к честно заказанному ×2: реальная добыча = raw×0.02 =
//     РОВНО те цифры, что игроки видели до сегодня, и теперь дисплей = реальность.
const GLOBAL_PRODUCTION_MULT = 2;

export function getBuildingProduction(building, townhallBonusPct = 0) {
  const config = BUILDING_CONFIG[building.type];
  if (!config) return { gold: 0, food: 0, ore: 0, wood: 0 };

  if (building.upgradingTo && building.upgradeFinishAt) {
    return { gold: 0, food: 0, ore: 0, wood: 0 };
  }

  const level = building.level || 1;
  const type = building.type;
  let prod;

  // 🏭 Пересчёт добычи (Олег 2026-08-26, «пул убрать, добыча ощутимая, экономика
  // на прокачке зданий + навыках/уровнях героев»). Прокачка предприятия РЕАЛЬНО
  // масштабирует добычу: cumulativeLevelMult берётся из UPGRADE_CONFIG
  // (productionMultiplier=2/уровень → L2=×2, L3=×4, L4=×8, L5=×16), а не слабое
  // линейное +50%/уровень как раньше. Это делает каждый апгрейд заметным.
  const levelMult = getCumulativeProductionMult(type, level);

  // 🌱 Сезонная распутица (Олег 2026-08-26): после того как пул эмиссии убран и
  // добыча стала классической (по зданиям/героям), сезонный штраф переносится на
  // саму добычу. Весна ×0.25, лето ×0.50, осень/норма/зима ×1 (зимой заморозку
  // держит winter.js отдельно). Единый коэффициент к добыче КАЖДОГО здания —
  // применяем и к Ратуше, и к остальным, чтобы «всё, что производит продукцию,
  // весной падало до 25%».
  const seasonMult = seasonProductionMult();

  if (type === 'townhall') {
    // Ратуша — сердце экономики (даёт все 4 ресурса). productionMultiplier у неё
    // =1 на всех уровнях, поэтому масштабируем собственной формулой level²: рост
    // ускоряется к максимуму (L5 = 25× базы), апгрейд ратуши — крупная инвестиция.
    const perMin = (level * level * TOWNHALL_PROD_COEF) / 60 / GLOBAL_PRODUCTION_DIV * GLOBAL_PRODUCTION_MULT * seasonMult;
    prod = { gold: perMin, food: perMin, ore: perMin, wood: perMin };
    return prod;
  }

  const WORKER_RATES = { market: 3, mill: 5, sawmill: 5, mine: 4 };

  if (RESOURCE_BUILDING_MAP[type]) {
    const resource = RESOURCE_BUILDING_MAP[type];
    const workers = building.workers || 0;
    const baseRate = config.production[resource] || 1;
    const workerBonus = workers * (WORKER_RATES[type] || 4);
    // И база, и рабочие масштабируются уровнем предприятия — прокачка увеличивает
    // отдачу каждого работника, а не только фиксированную базу.
    const perMin = ((baseRate + workerBonus) * levelMult) / 60;
    prod = { gold: 0, food: 0, ore: 0, wood: 0, [resource]: perMin };
  } else {
    prod = {};
    for (const res of Object.keys(config.production)) {
      prod[res] = config.production[res] * levelMult / 60;
    }
  }

  if (townhallBonusPct > 0) {
    const mult = 1 + townhallBonusPct / 100;
    for (const res of Object.keys(prod)) {
      prod[res] = prod[res] * mult;
    }
  }

  // Глобальное ×1/100 и ×2 + сезонный множитель для всей добычи здания.
  for (const res of Object.keys(prod)) {
    prod[res] = prod[res] / GLOBAL_PRODUCTION_DIV * GLOBAL_PRODUCTION_MULT * seasonMult;
  }

  return prod;
}

// Кастомные картинки-рендеры ресурсных зданий (задача Олега 2026-08-31: «сделай
// чтобы на титульную ставились те картинки что есть на этих объектах»). Раньше
// Мельница/Лесопилка/Шахта показывались эмодзи 🌾🪵⛏️, а на титульной пине —
// красивыми рендерами; теперь у самих ЗДАНИЙ иконка = тот же рендер, поэтому
// объект и его пин на титульной выглядят одинаково. GameIcon на клиенте умеет
// рисовать пути /assets/… как <img>, эмодзи-фолбэк остаётся для прочих зданий.
const BUILDING_RENDER_IMG = {
  mill: '/assets/buildings/mill_render.png',
  sawmill: '/assets/buildings/sawmill_render.png',
  mine: '/assets/buildings/mine_render.png',
};

// ❄️ Замороженные рендеры Рынка и Ратуши (Олег 2026-09-03): пока событие
// заморозки активно, у не-растопивших игроков вместо эмодзи 🏪/🏛️ показываем
// здание, вмёрзшее в глыбу льда. getBuildingIcon(b, {frozen:true}) отдаёт этот
// путь; enrichBuildings подставляет frozen по economyContext.goldFrozen.
const BUILDING_FROZEN_RENDER_IMG = {
  market: '/assets/buildings/market_frozen.png',
  townhall: '/assets/buildings/townhall_frozen.png',
};

export function getBuildingIcon(building, opts = {}) {
  const baseConfig = BUILDING_CONFIG[building.type];
  if (!baseConfig) return '❓';

  if (opts.frozen && BUILDING_FROZEN_RENDER_IMG[building.type]) return BUILDING_FROZEN_RENDER_IMG[building.type];
  const level = building.level || 1;
  // Рендер = арт 6-го уровня; на 1–5 уровнях — своя картинка уровня (Олег 13.12.2026).
  if (level >= 6 && BUILDING_RENDER_IMG[building.type]) return BUILDING_RENDER_IMG[building.type];

  const upgradeConf = UPGRADE_CONFIG[building.type];
  if (upgradeConf && upgradeConf.levels[level] && upgradeConf.levels[level].icon) {
    return upgradeConf.levels[level].icon;
  }
  return baseConfig.icon;
}

// --- Upgrade cost calculation ---

const MINUTES_PER_DAY = 1440;

const FREE_RESOURCE_MULT = 5;
const FREE_TIME_MULT = { 2: 3, 3: 5, 4: 7, 5: 10, 6: 1 }; // 2026-08-26 (Oleg): L6 mill/sawmill/mine — стройка ровно 48ч и по TON, и по ресурсам (без ×множителя)

// 2026-08-26 (Oleg, задача по скрину «все уровни х2»): ресурсная цена улучшения
// зданий удвоена на ВСЕХ уровнях. Множитель на базовую стоимость → одинаково
// поднимает и «За ресурсы» (freeResources), и ресурсную часть «За TON» (resources).
const UPGRADE_RESOURCE_COST_MULT = 2;

export function getUpgradeCost(buildingType, targetLevel) {
  const upgradeConf = UPGRADE_CONFIG[buildingType];
  if (!upgradeConf || !upgradeConf.levels[targetLevel]) return null;

  const levelConf = upgradeConf.levels[targetLevel];
  const resourceCosts = {};

  for (const res of Object.keys(levelConf.resourceCostDays || {})) {
    const days = levelConf.resourceCostDays[res];
    if (!days || days <= 0) {
      resourceCosts[res] = 0;
      continue;
    }
    const sourceType = RESOURCE_SOURCE[res] || buildingType;
    const sourceConfig = BUILDING_CONFIG[sourceType];
    const basePerHour = sourceConfig ? (sourceConfig.production[res] || 0) : 0;
    resourceCosts[res] = Math.round(basePerHour * 24 * days * UPGRADE_RESOURCE_COST_MULT);
  }

  // 2026-08-26 (Oleg, задача по скрину L6): явные фикс-цены высоких тиров.
  // resourcesOverride — ресурсы вкладки «За TON» (пусто = платишь ТОЛЬКО TON
  // или goldAlt, никаких ресурсов). Заменяет вычисленное из resourceCostDays.
  if (levelConf.resourcesOverride) {
    for (const k of Object.keys(resourceCosts)) delete resourceCosts[k];
    Object.assign(resourceCosts, levelConf.resourcesOverride);
  }

  let dependencies = [...(levelConf.dependencies || [])];

  if (buildingType !== 'townhall' && targetLevel >= 2) {
    const hasTownhallDep = dependencies.some((d) => d.type === 'townhall');
    if (!hasTownhallDep) {
      dependencies.push({ type: 'townhall', minLevel: targetLevel });
    }
  }

  const timeMult = FREE_TIME_MULT[targetLevel] || 3;
  // freeResourcesOverride — фикс-бандл вкладки «За ресурсы» (Oleg 2026-08-26 L6).
  let freeResources = {};
  if (levelConf.freeResourcesOverride) {
    freeResources = { ...levelConf.freeResourcesOverride };
  } else {
    for (const [r, amt] of Object.entries(resourceCosts)) {
      freeResources[r] = Math.round(amt * FREE_RESOURCE_MULT);
    }
  }

  // 2026-08-26 (Oleg): флэт голд-платёж открытия высоких тиров (L6 mill/sawmill/mine) — рычаг ДЕФЛЯЦИИ.
  // Не через resourceCostDays (гольд-юнит всего 384/день, миллионы недостижимы). Добавляется поверх;
  // в варианте «За ресурсы» (freeResources) остаётся ФЛЭТ (не ×5), чтобы f2p тоже дефлировали.
  if (levelConf.goldUnlock && levelConf.goldUnlock > 0 && !levelConf.resourcesOverride) {
    resourceCosts.gold = (resourceCosts.gold || 0) + levelConf.goldUnlock;
    freeResources.gold = (freeResources.gold || 0) + levelConf.goldUnlock;
  }

  return {
    resources: resourceCosts,
    // 2026-08-26 (Oleg L6): фикс-цена голда как альтернатива TON на вкладке «За TON»
    // (3/3.5/4 млн вместо динамического курса goldCostForTon). null → обычный курс.
    goldAlt: (levelConf.goldAlt != null ? levelConf.goldAlt : null),
    // 2026-08-14 (Oleg): TON-цена постройки/улучшения зданий порезана в 100 раз (было 5 TON → 0.05). Не касается исследований/ускорений/героев.
    // 2026-08-16 (Oleg): цены на постройку были слишком низкими — подняты ×10 (делитель 100→10). TownHall lvl5 15→1.5 TON.
    tonCost: +(((levelConf.tonCost || 0)) / 10).toFixed(4),
    upgradeTimeSec: levelConf.upgradeTimeSec || 0,
    productionMultiplier: levelConf.productionMultiplier || 1,
    dependencies,
    icon: levelConf.icon,
    iconLabel: levelConf.iconLabel,
    freeResources,
    freeTimeSec: Math.round((levelConf.upgradeTimeSec || 0) * timeMult),
  };
}

export function getMaxLevel(buildingType) {
  const conf = UPGRADE_CONFIG[buildingType];
  return conf ? (conf.maxLevel || 1) : 1;
}

export function checkDependencies(dependencies, allBuildings) {
  const unmet = [];
  for (const dep of dependencies) {
    const matching = allBuildings.filter((b) => b.type === dep.type);
    const best = matching.reduce((max, b) => Math.max(max, b.level || 1), 0);
    if (best < dep.minLevel) {
      const config = BUILDING_CONFIG[dep.type];
      unmet.push({
        type: dep.type,
        name: config ? config.name : dep.type,
        requiredLevel: dep.minLevel,
        currentLevel: best,
      });
    }
  }
  return unmet;
}

// --- Rebalance config ---

export const REBALANCE_START_TS = Math.floor(new Date('2026-04-03T00:00:00+03:00').getTime() / 1000);
const GRACE_DAYS = 7;
const DESERTION_PCT_PER_HOUR = 0.005;
const DECAY_PCT_PER_HOUR = 0.01;

export function getGraceMult() {
  const elapsed = Math.floor(Date.now() / 1000) - REBALANCE_START_TS;
  if (elapsed < 0) return 0;
  if (elapsed >= GRACE_DAYS * 86400) return 1.0;
  return +(elapsed / (GRACE_DAYS * 86400)).toFixed(4);
}

export function getThPenaltyScale(buildings) {
  const th = buildings.find(b => b.type === 'townhall');
  const level = Math.min(th?.level || 1, 5);
  return TH_PENALTY_SCALE[level] ?? 1.0;
}

const MILITARY_BUILDING_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];

/** True once any troop-training building exists. */
export function hasMilitaryBuildings(buildings) {
  if (!Array.isArray(buildings)) return false;
  return buildings.some((b) => MILITARY_BUILDING_TYPES.includes(b.type) && (b.level || 0) >= 1);
}

export function getGarrisonMult(buildings, troops) {
  // No barracks yet → no −50% garrison penalty (can afford first military building).
  if (!hasMilitaryBuildings(buildings)) return 1;

  const th = buildings.find(b => b.type === 'townhall');
  const thLevel = th?.level || 1;
  const required = thLevel * 20;
  const totalTroops = troops ? Object.values(troops).reduce((s, v) => s + (v || 0), 0) : 0;
  const fill = required > 0 ? Math.min(1, totalTroops / required) : 1;
  return 0.5 + 0.5 * fill;
}

export function getPlayerDeployedTroops(telegramId) {
  const deployed = { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };
  const kingTroops = getPlayerReinforcementTroops(telegramId);
  if (kingTroops) {
    for (const [type, count] of Object.entries(kingTroops)) {
      deployed[type] = (deployed[type] || 0) + (count || 0);
    }
  }
  const siegeTroops = getPlayerSiegePoolTroops(telegramId);
  if (siegeTroops) {
    for (const [type, count] of Object.entries(siegeTroops)) {
      deployed[type] = (deployed[type] || 0) + (count || 0);
    }
  }
  const hasAny = Object.values(deployed).some(v => v > 0);
  return hasAny ? deployed : null;
}

// --- Resource accumulation (level-aware, paused during upgrade) ---

export function calculatePendingResources(buildings, lastCollectedAt, researchBonuses = {}, heroBonuses = {}, clanBonuses = {}, playerBoosts = {}, troops = null, currentResources = null, deployedTroops = null, economyContext = null, decayBase = null) {
  const now = Math.floor(Date.now() / 1000);
  const elapsed = Math.max(0, now - lastCollectedAt);
  const elapsedMinutes = elapsed / 60;
  const elapsedHours = elapsed / 3600;
  const bonus = getTownhallBonus(buildings);

  const merged = { ...researchBonuses };
  for (const src of [heroBonuses, clanBonuses]) {
    for (const [k, v] of Object.entries(src || {})) {
      merged[k] = (merged[k] || 0) + v;
    }
  }

  const allProdBonus = (merged.all_production_pct || 0) / 100;
  const resBonusKeys = {
    gold: ['gold_production_pct', 'gold_per_worker_pct', 'gold_speed_pct'],
    food: ['food_production_pct', 'food_per_worker_pct', 'food_speed_pct'],
    wood: ['wood_production_pct', 'wood_per_worker_pct', 'wood_speed_pct'],
    ore: ['ore_production_pct', 'ore_per_worker_pct', 'ore_speed_pct'],
  };

  let globalMult = 1;
  const { productionBoost, permanentProductionBoost, damagePenalty, catchUpMult } = playerBoosts;
  if (catchUpMult > 1) globalMult *= catchUpMult;   // догонялка молодых аккаунтов (релиз 12.12)
  if (permanentProductionBoost && permanentProductionBoost.multiplier > 1) {
    globalMult *= permanentProductionBoost.multiplier;
  }
  if (productionBoost && productionBoost.multiplier > 1 && productionBoost.expiresAt > now) {
    globalMult *= productionBoost.multiplier;
  }
  if (damagePenalty > 0) {
    globalMult *= (1 - damagePenalty / 100);
  }

  const thScale = getThPenaltyScale(buildings);
  const graceMult = getGraceMult();
  const penaltyMult = thScale * graceMult;

  const garrisonRaw = getGarrisonMult(buildings, troops);
  const garrisonPenaltyPart = 1 - garrisonRaw;
  const effectiveGarrisonMult = 1 - garrisonPenaltyPart * penaltyMult;

  const pending = { gold: 0, food: 0, ore: 0, wood: 0 };
  const useEmissionPool = !!(economyContext && economyContext.enabled);

  const newbieFlat = (!useEmissionPool && economyContext && economyContext.newbieFlat) || null;

  if (useEmissionPool) {
    // Pool rate already includes research/hero/boost weights; garrison and
    // damage penalty still scale actual accrual (same as classic mode).
    for (const res of Object.keys(pending)) {
      const rate = Number(economyContext.ratePerMin?.[res]) || 0;
      pending[res] = +(rate * elapsedMinutes * effectiveGarrisonMult).toFixed(1);
    }
  } else {
    // Classic mode: per-building accumulation × multipliers.
    // ❄️ Заморозка (Олег 2026-09-03): пока событие активно, у не-новичков без
    // «монеты CROWN» золото Рынка и Ратуши = 0 (economyContext.goldFrozen).
    // Остальные ресурсы Ратуши (food/wood/ore) продолжают идти как обычно.
    // Олег 28.09: частичная растопка — золото Рынка/Ратуши × goldThawMult (10% за 1000 CROWN).
    const goldFrozen = !!(economyContext && economyContext.goldFrozen);
    const thawMult = goldFrozen ? 0 : (economyContext && typeof economyContext.goldThawMult === 'number' ? economyContext.goldThawMult : 1);
    const _baseSum = { gold: 0, food: 0, ore: 0, wood: 0 };
    for (const b of buildings) {
      const prod = getBuildingProduction(b, bonus);
      if (b.type === 'market' || b.type === 'townhall') {
        if (goldFrozen) prod.gold = 0;
        else if (thawMult !== 1) prod.gold = (prod.gold || 0) * thawMult;   // <1 частичная растопка, >1 бонус за CROWN сверх 10k
      }
      for (const res of Object.keys(pending)) _baseSum[res] += prod[res] || 0;
    }
    const _inc = incomeFactors(merged, playerBoosts, buildings, now, _baseSum); // INCOME-1312b: одна формула на начисление и показ
    for (const res of Object.keys(pending)) pending[res] = _baseSum[res] * _inc[res].f * elapsedMinutes;
    // INCOME-1312 (Олег 13.12.2026): стартовый доход СКЛАДЫВАЕТСЯ с добычей зданий (раньше заменял её,
    // а на Ратуше 4 пропадал). Бусты на него не действуют, гарнизон — как и раньше.
    for (const res of Object.keys(pending)) {
      const flat = newbieFlat ? (Number(newbieFlat[res]) || 0) * elapsedMinutes : 0;
      pending[res] = +((pending[res] + flat) * effectiveGarrisonMult).toFixed(1); // множители уже внутри incomeFactors
    }
  }

  // Плоский бонус добычи от ресурсных героев 10 уровня (Олег 2026-08-25):
  // каждый ресурсный герой на максималке даёт +1000/ч к своему ресурсу, Grand
  // Steward — ко всем четырём (all_production_flat). Работает В ОБОИХ режимах
  // (пул/классика), это гарантированная прибавка поверх процентов — намеренно
  // вне пула эмиссии. Не масштабируется гарнизоном/уроном, чтобы отображаемая
  // «+X/мин» совпадала с фактическим начислением. Заморозку (зима/Посох)
  // применяют вызывающие маршруты, обнуляя весь `pending`.
  const flatPerHour = {
    gold: (merged.gold_production_flat || 0) + (merged.all_production_flat || 0),
    food: (merged.food_production_flat || 0) + (merged.all_production_flat || 0),
    wood: (merged.wood_production_flat || 0) + (merged.all_production_flat || 0),
    ore:  (merged.ore_production_flat  || 0) + (merged.all_production_flat || 0),
  };
  for (const res of Object.keys(pending)) {
    const add = (flatPerHour[res] || 0) * elapsedHours;
    if (add > 0) pending[res] = +(pending[res] + add).toFixed(1);
  }

  // Бонус скинов города (Олег 13.12.2026, server/skin-production.js): множитель на всю добычу, до содержания армии.
  const skinMult = Number(playerBoosts.skinMult) || 1;
  void skinMult; // скины входят в incomeFactors (INCOME-1312b)

  // Phase 0 / always-on telemetry: when LOG_ONLY (or ENABLED) is set, log
  // the actual amount that just hit the player so we can pick the right
  // pool size before the cap is enforced. Done here, BEFORE upkeep/decay,
  // so we measure raw production output independent of food shortages.
  if (economyContext && (economyContext.enabled || economyContext.logOnly) && elapsedMinutes > 0) {
    try {
      ensureEmissionLogFlusher();
      for (const res of Object.keys(pending)) {
        if (pending[res] > 0) recordEmissionLog(res, pending[res]);
      }
    } catch { /* tolerate logger failure — game continues */ }
  }

  if (troops && penaltyMult > 0 && elapsedHours > 0) {
    const allOwnedTroops = { ...troops };
    if (deployedTroops) {
      for (const [type, count] of Object.entries(deployedTroops)) {
        allOwnedTroops[type] = (allOwnedTroops[type] || 0) + (count || 0);
      }
    }
    const upkeep = getArmyUpkeepPerHour(allOwnedTroops);
    for (const res of Object.keys(pending)) {
      const cost = upkeep[res] * elapsedHours * penaltyMult;
      if (cost > 0) pending[res] = +(pending[res] - cost).toFixed(1);
    }
  }

  let desertedTroops = null;
  if (troops && penaltyMult > 0 && currentResources && elapsedHours > 0) {
    const projectedFood = (currentResources.food || 0) + pending.food;
    if (projectedFood <= 0) {
      const foodDeficitHours = Math.min(elapsedHours, elapsedHours * Math.min(1, Math.abs(pending.food) / (Math.abs(pending.food) + 0.01)));
      const desertPct = DESERTION_PCT_PER_HOUR * foodDeficitHours * penaltyMult;
      if (desertPct > 0) {
        desertedTroops = {};
        for (const type of Object.keys(troops)) {
          desertedTroops[type] = Math.floor((troops[type] || 0) * desertPct);
        }
      }
    }

    const whCap = getWarehouseCapacity(buildings, (clanBonuses.warehouse_capacity_pct || 0));
    for (const res of Object.keys(pending)) {
      // Распад не задним числом (Дрон 2026-10-05): считаем только от баланса, который
      // лежал на складе на момент прошлого сбора (decayBase), а не от поступлений,
      // пришедших позже (продажа на рынке пока игрок офлайн и т.п.). И не больше излишка.
      const held = Math.min(currentResources[res] || 0, Number(decayBase?.[res]) || 0);
      const total = held + pending[res];
      const cap = whCap[res] || 0;
      const decayThreshold = cap * 3;
      if (total > decayThreshold && cap > 0) {
        const excess = total - decayThreshold;
        const decayAmount = Math.min(excess, excess * DECAY_PCT_PER_HOUR * elapsedHours * penaltyMult);
        pending[res] = +(pending[res] - decayAmount).toFixed(1);
      }
    }
  }

  return { pending, desertedTroops };
}

export function getTotalProductionPerMinute(buildings) {
  const total = { gold: 0, food: 0, ore: 0, wood: 0 };
  const bonus = getTownhallBonus(buildings);

  for (const b of buildings) {
    const prod = getBuildingProduction(b, bonus);
    for (const res of Object.keys(total)) {
      total[res] += prod[res] || 0;
    }
  }
  return total;
}

const WAREHOUSE_BASE_CAPACITY = { gold: 5000, food: 20000, wood: 12000, ore: 8000 };

export function getWarehouseCapacity(buildings, bonusPct = 0) {
  const warehouse = buildings.find((b) => b.type === 'warehouse');
  if (!warehouse) return { gold: 0, food: 0, ore: 0, wood: 0 };
  const level = warehouse.level || 1;
  const mult = 1 + (bonusPct || 0) / 100;
  return {
    gold: Math.round(WAREHOUSE_BASE_CAPACITY.gold * level * mult),
    food: Math.round(WAREHOUSE_BASE_CAPACITY.food * level * mult),
    wood: Math.round(WAREHOUSE_BASE_CAPACITY.wood * level * mult),
    ore: Math.round(WAREHOUSE_BASE_CAPACITY.ore * level * mult),
  };
}

// --- Player Power Rating ---

// Донатеры-привилегия: каждый TON, потраченный ВНУТРИ игры на скилы/апгрейды,
// даёт очки силы. Реальные деньги = заметное, но не абсолютное преимущество —
// грайндеры без доната всё равно могут раскачаться до топа.
// Владелец (2026-08-12, голос): «боевую силу от TON тоже пересчитай по 1000
// баллов за 1 TON, а не по 2000» — было 2000, теперь 1000 (как в рейтинге).
// ⛔ УБРАНО (владелец/Дрон 2026-09-03): «доп. сила за донат» отключена как ЛИШНЯЯ.
// После перевода боевых исследований в отдельный множитель (вариант A, troops.js)
// скиллы дают достаточно, а донат-сила давала фантомный перевес игрокам со слабой
// армией (напр. 290k донат-силы против 85k армии). Ставка 0 = механика выключена
// везде сразу: бой (routes/battle.js playerPower), карточки разведки, рейтинг.
// ВЕРНУТЬ = поставить 1000 обратно (ничего больше менять не нужно).
export const DONOR_POWER_PER_TON = 0;

// Ставка для РЕЙТИНГА (breakdown.donor). Теперь совпадает с боевой (1000/TON):
// раньше рейтинг был вдвое ниже боевой, но владелец уравнял боевую с рейтингом.
export const DONOR_POWER_PER_TON_RATING = 0; // см. выше — донат-сила убрана (было 1000)

// Владелец (2026-08-10, по фото): «сила от TON учитывается только за тот TON,
// что потрачен на скилы в игре». То есть НЕ за задепанный/лежащий в кошельке
// или выведенный TON, а только за TON, реально вложенный в развитие внутри игры
// (апгрейды зданий/героев/исследований, тренировка войск, крепость, рынок и т.д.).
// В финстате «Потрачено в игре» (routes/wallet.js) набор шире — здесь он служит
// ТОЛЬКО для «силы от TON», поэтому намеренно расходится в паре пунктов.
//
// Владелец (2026-08-12): кландонаты (clan_donate) НЕ учитываем в личной силе —
// это клановое, а не личное развитие; лидер клана иначе получал бы личную силу
// за то, чем не все могут пользоваться (не все — кланлидеры), плюс есть петля
// «реферал донатит в клан → лидер-реферер раздаёт назад», которой можно было бы
// бесплатно накручивать личный рейтинг. Как трата в финстате донат остаётся.
const IN_GAME_SPEND_TYPES = new Set([
  'building_buy', 'building_upgrade', 'building_boost', 'research_buy', 'research_boost',
  'hero_upgrade', 'hero_boost', 'troop_train', 'market_buy', 'repair', 'repair_boost',
  'name_change', 'avatar_change', 'clan_create', 'fair_rolls', 'fair_roulette',
  'scout', 'research_slot', 'fortress_upgrade',
]);

export function playerInGameTonSpent(player) {
  if (!player || !Array.isArray(player.walletHistory)) return 0;
  return player.walletHistory
    .filter(h => IN_GAME_SPEND_TYPES.has(h.type) && (h.amount || 0) > 0)
    .reduce((sum, h) => sum + (h.amount || 0), 0);
}

// Очки силы, которые даёт донат = потраченный в игре TON × ставка.
// Используется и в рейтинге, и в бою/отчёте (одна формула на «силу от TON»).
export function playerDonorPower(player) {
  return Math.floor(playerInGameTonSpent(player) * DONOR_POWER_PER_TON);
}

// Оставлено для обратной совместимости импортов (рейтинг больше не считает
// вывод — сила от TON завязана только на потраченный в игре TON).
export function playerWithdrawnTon(player) {
  if (!player || !Array.isArray(player.walletHistory)) return 0;
  return player.walletHistory
    .filter(h => h.type === 'withdraw' && (h.status === 'completed' || h.status === 'pending'))
    .reduce((sum, h) => sum + (h.amount || 0), 0);
}

export function calculatePlayerPower({ buildings, troops, research, heroes, resources, tons, armyPower, fortressData, tonSpentInGame, attackBonus }) {
  const breakdown = {};

  // 2026-08-11 (Oleg): развитие (здания/исследования/герои/крепость) давало
  // почти 0% у прокачанных игроков — армия перебивала всё. Подняли веса, чтобы
  // максимальная застройка и исследования читались как заметная доля силы.
  let buildingPower = 0;
  for (const b of buildings) {
    if (!BUILDING_CONFIG[b.type]) continue;
    const lvl = b.level || 1;
    buildingPower += lvl * lvl * 600;
  }
  breakdown.buildings = buildingPower;

  breakdown.army = armyPower || 0;
  // Вариант А (владелец 11.09.2026): боевая добавка крепости/доната из силы атаки входит и в силу королевства,
  // чтобы королевство никогда не было меньше атаки (у Дрона атака 2.63M > королевство 2.2M — выглядело как баг).
  breakdown.attackBonus = attackBonus || 0;

  let researchPower = 0;
  for (const [, st] of Object.entries(research || {})) {
    const lvl = st.level || 0;
    if (lvl > 0) researchPower += lvl * 600;
  }
  breakdown.research = researchPower;

  let heroPower = 0;
  for (const [, st] of Object.entries(heroes || {})) {
    const lvl = st.level || 0;
    if (lvl > 0) heroPower += lvl * 600;
  }
  breakdown.heroes = heroPower;

  let fortPower = 0;
  if (fortressData) {
    fortPower += (fortressData.level || 0) * 500;
    for (const sub of ['moat', 'spikes', 'towers', 'catapult_towers', 'logs']) {
      const sLvl = fortressData[sub]?.level || 0;
      fortPower += sLvl * 250;
    }
  }
  breakdown.fortress = fortPower;

  const r = resources || {};
  const totalRes = (r.gold || 0) + (r.food || 0) + (r.wood || 0) + (r.ore || 0);
  breakdown.economy = Math.floor(totalRes / 1000) + Math.floor((tons || 0) * 5);

  breakdown.donor = Math.floor((tonSpentInGame || 0) * DONOR_POWER_PER_TON_RATING);

  const total = Object.values(breakdown).reduce((s, v) => s + v, 0);
  return { total, breakdown };
}

// ═══════════════════════════════════════════════════
// Rankings / Leaderboards (cached)
// ═══════════════════════════════════════════════════

const RANKINGS_CACHE_TTL = 5 * 60 * 1000;
let _rankingsCache = {};
let _rankingsCacheTime = {};

function maskLeaderboardName(player) {
  const name = player.displayName || player.username || 'Traveler';
  const chars = [...name];
  if (chars.length <= 3) return chars[0] + '**';
  return chars.slice(0, 3).join('') + '**' + chars.slice(-1).join('');
}

// 2026-08-11 (Oleg): «выведи ВЕЗДЕ силу АТАКИ вместо силы защиты — так же, как
// раньше показывал защиту». Единая «сила королевства» теперь = ровно та боевая
// сила, что отчёт боя показывает для АТАКУЮЩЕГО: (полевая армия + сила от TON) ×
// (1 + бонус крепости в атаке). Гарнизон в башнях — чисто оборонительный, в атаку
// не идёт, поэтому в силу атаки НЕ входит; крепость в нападении работает лишь на
// 30% (см. attacker-fortress-offense). Одна формула на все экраны, где есть
// упоминание о силе королевства — рейтинг, профиль, клан.
// opts.troops — переопределение армии (клан складывает пул + подкрепления короля).
const ATTACKER_FORT_SCALE = 1.0; // 2026-08-12 (Oleg): паритет — крепость в атаке = 100% от оборонного бонуса
export function getKingdomCombatPower(player, telegramId, opts = {}) {
  const buildings = db.getPlayerBuildings(telegramId);
  const researchBonuses = getResearchBonuses(player.research || {});
  const heroBonuses = getPlayerHeroBonuses(player, researchBonuses);
  const cBonuses = getClanBonuses(telegramId);
  const troops = opts.troops || player.troops || {};
  const fieldPower = getArmyPower(troops, researchBonuses, heroBonuses, cBonuses);

  const fortData = getFortressData(buildings);
  let fortBonusPct = 0;
  if (fortData) {
    fortBonusPct = estimateFortressDefenseBonus(fortData, researchBonuses) * ATTACKER_FORT_SCALE;
  }

  const donor = playerDonorPower(player);
  const base = fieldPower + donor; // гарнизон в атаку не идёт
  const fortAdd = Math.round(base * fortBonusPct / 100);
  const breakdown = {
    army: fieldPower,
    garrison: 0,
    fortress: fortAdd,
    donor,
  };
  const total = base + fortAdd;
  return { total, breakdown };
}

// 2026-09-10 (Oleg): для РЕЙТИНГОВ и ЛИГ считаем ПОЛНУЮ силу королевства
// (calculatePlayerPower: здания + исследования + герои + крепость + экономика +
// армия + донат), а НЕ силу атаки. Причина: у ~97% реальных игроков полевая армия
// пустая → сила атаки = 0, и развитые игроки «тонули в нуле», рейтинг терял смысл.
// Боевую механику (профиль/разведка/бой) это НЕ трогает — там по-прежнему
// getKingdomCombatPower (сила атаки). opts.troops — переопределение армии (клан
// складывает пул + подкрепления короля).
export function getKingdomFullPower(player, telegramId, opts = {}) {
  // 2026-12-02 perf: здания здесь не нужны (крепость в рейтинг не идёт, см. ниже) —
  // db.getPlayerBuildings перебирал все 46k зданий на КАЖДОГО игрока, пересчёт
  // рейтинга (9k игроков) замораживал сервер на ~20 с раз в 5 минут.
  const researchBonuses = getResearchBonuses(player.research || {});
  const heroBonuses = getPlayerHeroBonuses(player, researchBonuses);
  const cBonuses = getClanBonuses(telegramId);
  const troops = opts.troops || player.troops || {};
  const armyPower = getArmyPower(troops, researchBonuses, heroBonuses, cBonuses);
  // 2026-09-11 (Дрон, владелец «везде силу армии»): рейтинг/лиги/клан = СИЛА АРМИИ, в неё уже входят все
  // бонусы (исследования, герои, клан). Развитие (здания/экономика) и крепость в рейтинг не идут — крепость
  // остаётся боевой добавкой в getKingdomCombatPower. Расшифровка отдаётся клиенту.
  const br = getArmyPowerBreakdown(troops, researchBonuses, heroBonuses, cBonuses) || {};
  return { total: armyPower, breakdown: { army: armyPower, base: br.base || 0, research: br.fromResearch || 0, heroes: br.fromHeroes || 0, clan: br.fromClan || 0, donor: 0 } };
}

function _getFullPlayerPower(player, telegramId) {
  return getKingdomFullPower(player, telegramId);
}

const MM_PLAYER_ID = process.env.MM_PLAYER_ID || '';
const EXCLUDED_IDS = new Set(['SYSTEM', MM_PLAYER_ID].filter(Boolean));

function _getRealPlayers() {
  return db.getAllPlayers().filter(p =>
    p.id && !p.id.startsWith('npc_') && !p.id.startsWith('bot_') && !EXCLUDED_IDS.has(p.id) && !p.banned
  );
}

function _economyTier(total) {
  if (total >= 5000000) return '5M+';
  if (total >= 1000000) return '1M+';
  if (total >= 500000) return '500K+';
  if (total >= 100000) return '100K+';
  if (total >= 50000) return '50K+';
  if (total >= 10000) return '10K+';
  return '<10K';
}

function _getClanName(player) {
  if (!player.clanId) return null;
  const clan = db.getClan(player.clanId);
  return clan ? clan.name : null;
}

function _buildPowerRanking() {
  const _t0 = Date.now();
  try { return _buildPowerRankingInner(); }
  finally { const _ms = Date.now() - _t0; if (_ms > 200) console.log(`[TICKPROF] powerRanking ${_ms}ms`); }
}

function _buildPowerRankingInner() {
  const players = _getRealPlayers();
  const entries = [];
  for (const p of players) {
    const pw = _getFullPlayerPower(p, p.id);
    entries.push({
      id: p.id,
      name: maskLeaderboardName(p),
      realName: p.displayName || p.username || 'Traveler',
      avatarUrl: p.avatarUrl || null,
      clanName: _getClanName(p),
      value: pw.total,
      armyPower: pw.breakdown?.army || 0,
      donorPower: pw.breakdown?.donor || 0,
      armyBreakdown: { base: pw.breakdown?.base || 0, research: pw.breakdown?.research || 0, heroes: pw.breakdown?.heroes || 0, clan: pw.breakdown?.clan || 0 },
    });
  }
  entries.sort((a, b) => b.value - a.value);
  return entries; // full sorted list — buildRankings slices+ranks for display and reads myRank from this cache
}

// 2026-12-02 perf: пересчёт power-рейтинга порциями в фоне. Запросы (лиги, разведка,
// ходоки, рейтинг) сразу получают текущий кэш, даже если он старше TTL, а свежий
// собирается порциями по _PR_CHUNK игроков с setImmediate между ними — главный поток
// не стоит 0,4–0,5 с. Первый расчёт после старта (кэша ещё нет) — синхронный, как раньше.
const _PR_CHUNK = 300;
let _powerRebuildRunning = false;

function _powerEntryFor(p) {
  const pw = _getFullPlayerPower(p, p.id);
  return {
    id: p.id,
    name: maskLeaderboardName(p),
    realName: p.displayName || p.username || 'Traveler',
    avatarUrl: p.avatarUrl || null,
    clanName: _getClanName(p),
    value: pw.total,
    armyPower: pw.breakdown?.army || 0,
    donorPower: pw.breakdown?.donor || 0,
    armyBreakdown: { base: pw.breakdown?.base || 0, research: pw.breakdown?.research || 0, heroes: pw.breakdown?.heroes || 0, clan: pw.breakdown?.clan || 0 },
  };
}

function _rebuildPowerRankingAsync() {
  if (_powerRebuildRunning) return;
  _powerRebuildRunning = true;
  const t0 = Date.now();
  let players;
  try { players = _getRealPlayers(); } catch (e) { _powerRebuildRunning = false; console.error('[powerRanking] async rebuild failed:', e?.message || e); return; }
  const entries = [];
  let i = 0;
  let maxSlice = 0;
  const step = () => {
    const s0 = Date.now();
    try {
      const end = Math.min(i + _PR_CHUNK, players.length);
      for (; i < end; i++) {
        const p = players[i];
        // игрок мог быть удалён/забанен за время пересчёта — пропускаем
        if (!p || !p.id || p.banned) continue;
        entries.push(_powerEntryFor(p));
      }
      maxSlice = Math.max(maxSlice, Date.now() - s0);
      if (i < players.length) { setImmediate(step); return; } // флаг остаётся поднятым до конца
      entries.sort((a, b) => b.value - a.value);
      _rankingsCache.power = entries;
      _rankingsCacheTime.power = Date.now();
      if (maxSlice > 100) console.log(`[TICKPROF] powerRankingAsync total=${Date.now() - t0}ms maxSlice=${maxSlice}ms n=${players.length}`);
    } catch (e) {
      console.error('[powerRanking] async rebuild failed:', e?.message || e);
      _rankingsCacheTime.power = Date.now(); // старый рейтинг остаётся, повтор через TTL, без частых повторов
    }
    _powerRebuildRunning = false; // сюда попадаем только по завершении или при ошибке
  };
  setImmediate(step);
}

// Единая точка доступа к power-кэшу для всех потребителей.
function _getPowerRankingCached() {
  const now = Date.now();
  if (!_rankingsCache.power || !_rankingsCacheTime.power || now - _rankingsCacheTime.power > 3 * RANKINGS_CACHE_TTL) {
    // нет кэша или он старше 15 мин (простой) — синхронно, как раньше: лиги не опираются на сильно старые данные
    _rankingsCache.power = RANKING_BUILDERS.power();
    _rankingsCacheTime.power = now;
  } else if (!_rankingsCacheTime.power || now - _rankingsCacheTime.power > RANKINGS_CACHE_TTL) {
    _rebuildPowerRankingAsync();
  }
  return _rankingsCache.power;
}

// ─── Сезон 1 (релиз 12.12.2026, Олег 09.12): «рейтинги с нуля» ───
// Общая сила не обнуляется (это прогресс игрока); сезонный рейтинг — победы в боях С НАЧАЛА СЕЗОНА.
// В момент старта запоминаем у всех текущее число побед (server/data/season1-base.json), дальше считаем прирост.
// Кто зарегистрировался после старта — база 0. Старт: SEASON1_START (по умолчанию 12.12.2026 12:12 UTC).
const SEASON1_START = Date.parse(process.env.SEASON1_START || '2026-12-12T12:12:00Z');
const SEASON1_FILE = new URL('./data/season1-base.json', import.meta.url);
let _season1Base = null;
function _season1Load() {
  if (_season1Base) return _season1Base;
  try { _season1Base = JSON.parse(fsSeason.readFileSync(SEASON1_FILE, 'utf8')); } catch { _season1Base = null; }
  return _season1Base;
}
export function ensureSeason1Base() {
  if (Date.now() < SEASON1_START || _season1Load()) return;
  const base = { at: new Date().toISOString(), won: {} };
  for (const p of _getRealPlayers()) base.won[p.id] = p.battlesWon || 0;
  try { fsSeason.mkdirSync(new URL('./data/', import.meta.url), { recursive: true }); fsSeason.writeFileSync(SEASON1_FILE, JSON.stringify(base)); } catch (e) { console.error('[season1] save', e.message); }
  _season1Base = base;
  console.log(`[season1] старт сезона: база побед записана для ${Object.keys(base.won).length} игроков`);
}
function _buildSeasonRanking() {
  if (Date.now() < SEASON1_START) return [];
  ensureSeason1Base();
  const won0 = (_season1Base && _season1Base.won) || {};
  const entries = [];
  for (const p of _getRealPlayers()) {
    const v = Math.max(0, (p.battlesWon || 0) - (won0[p.id] || 0));
    if (v <= 0) continue;
    entries.push({ id: p.id, name: maskLeaderboardName(p), realName: p.displayName || p.username || 'Traveler',
      avatarUrl: p.avatarUrl || null, clanName: _getClanName(p), value: v, seasonWins: v });
  }
  entries.sort((a, b) => b.value - a.value);
  return entries;
}

function _buildBattlesRanking() {
  const players = _getRealPlayers().filter(p => (p.battlesTotal || 0) > 0);
  const entries = players.map(p => {
    const won = p.battlesWon || 0;
    const total = p.battlesTotal || 0;
    return {
      id: p.id,
      name: maskLeaderboardName(p),
      realName: p.displayName || p.username || 'Traveler',
      avatarUrl: p.avatarUrl || null,
      clanName: _getClanName(p),
      value: won,
      battlesWon: won,
      battlesTotal: total,
      winRate: total > 0 ? Math.round((won / total) * 100) : 0,
    };
  });
  entries.sort((a, b) => b.value - a.value || b.winRate - a.winRate);
  return entries; // full sorted list — buildRankings slices+ranks for display and reads myRank from this cache
}

// Olegka 2026-08-17: рейтинг «Экономика» (Финансы) оценивается по вкладу в
// финансовые отделы, а не по остатку ресурсов на балансе.
// TON везде весит ×10000, остальные активы (голд/ресурсы) — по номиналу.
// Olegka 2026-08-27: тела AMM-позиций (AMM — отдел банка) считаются как вложенный капитал.
// Olegka 2026-08-31: рейтинг теперь включает ВСЁ, что касается финансов —
//   • Банк-депозиты (bankDeposits)          • AMM-позиции (ammPositions)
//   • Биржа (bourseOrders, тела эскроу)     • Кредит (тела кредитов банка + частных)
//   • Торговля (активные заявки на рынке)   • Донаты (пополнения+паки TON из истории)
//   • Бинарка (пожизненный объём ставок)
// Финансовый счёт = «капитал во всех отделах» + объём Бинарки.
const _ECON_TON_WEIGHT = 10000;

// Карта кредитного участия playerId→голд: тело кредита банка (у заёмщика) +
// тело частной оферты (у кредитора, кто дал) + взятое частное (у заёмщика).
// Один проход по глобальным сеттингам кредитов на всю сборку рейтинга.
function _economyCreditMap() {
  const map = new Map();
  const add = (id, v) => { if (!id || !(v > 0)) return; const k = String(id); map.set(k, (map.get(k) || 0) + v); };
  try {
    const c = db.getSetting('bankCredits');
    if (c && Array.isArray(c.loans)) for (const l of c.loans) add(l.borrowerId, Number(l.principal) || 0);
  } catch (_) { /* нет кредитов — ок */ }
  try {
    const pv = db.getSetting('privateCredits');
    if (pv && Array.isArray(pv.offers)) for (const o of pv.offers) {
      const amt = Number(o.amount) || 0;
      add(o.lenderId, amt);              // капитал, отданный в кредит
      if (o.takenBy) add(o.takenBy, amt); // капитал, взятый в кредит
    }
  } catch (_) { /* нет частных — ок */ }
  return map;
}

// Карта торгового участия playerId→стоимость активных заявок на рынке.
// Sell-заявки: номинал ЗАЛОЧЕННОГО base-актива (то, что реально лежит в эскроу
//   и продаётся) — а НЕ выручка в котировочной валюте. Иначе продажа 5М голда за
//   TON считалась бы как ~млн TON ×10000 → фантомный раздув рейтинга (жалоба Олега
//   01.09: «учитывает TON, а не мои 5 лямов голды»). Base=ton → ×10000, иначе номинал.
// Buy-заявки: реальный эскроу котировочной валюты. TON-эскроу весит ×10000.
// Один проход по всем ордерам на всю сборку.
function _economyTradeMap() {
  const map = new Map();
  const add = (id, v) => { if (!id || !(v > 0)) return; const k = String(id); map.set(k, (map.get(k) || 0) + v); };
  const wt = (cur, v) => (String(cur) === 'ton' || String(cur) === 'tons') ? v * _ECON_TON_WEIGHT : v;
  try {
    for (const o of db.getActiveOrders(null)) {
      const base = String(o.pair || '').split('_')[0]; // залоченный актив = base пары
      add(o.playerId, wt(base, Number(o.amount) || 0));
    }
  } catch (_) { /* нет sell-заявок — ок */ }
  try {
    for (const o of db.getActiveBuyOrders(null)) {
      add(o.playerId, wt(o.escrowCurrency, Number(o.escrow) || 0));
    }
  } catch (_) { /* нет buy-заявок — ок */ }
  return map;
}

function _economyEconomicsFor(player, ctx) {
  // ctx предрасчитывается один раз на всю сборку рейтинга; для одиночного вызова
  // (например «мой счёт») строим лениво.
  const creditMap = ctx?.creditMap || _economyCreditMap();
  const tradeMap = ctx?.tradeMap || _economyTradeMap();

  // Банк-депозиты
  const deps = Array.isArray(player.bankDeposits) ? player.bankDeposits : [];
  let depositValue = 0;
  for (const d of deps) {
    if (d?.locked) continue;   // копилка на землю — не капитал в обороте
    const amt = Number(d?.amount) || 0;
    depositValue += (d?.resource === 'tons') ? amt * _ECON_TON_WEIGHT : amt;
  }
  // AMM-позиции (тела эскроу base+quote). Тип актива — из id пары `<base>_<quote>`.
  let ammValue = 0;
  const positions = Array.isArray(player.ammPositions) ? player.ammPositions : [];
  for (const pos of positions) {
    const [baseAsset, quoteAsset] = String(pos?.pair || '').split('_');
    const baseAmt = Number(pos?.base) || 0;
    const quoteAmt = Number(pos?.quote) || 0;
    ammValue += (baseAsset === 'ton') ? baseAmt * _ECON_TON_WEIGHT : baseAmt;
    ammValue += (quoteAsset === 'ton') ? quoteAmt * _ECON_TON_WEIGHT : quoteAmt;
  }
  // Биржа: тела эскроу активных заявок игрока.
  let bourseValue = 0;
  const bOrders = Array.isArray(player.bourseOrders) ? player.bourseOrders : [];
  for (const o of bOrders) {
    const amt = Number(o?.escrowAmt) || 0;
    bourseValue += (o?.escrowKind === 'ton') ? amt * _ECON_TON_WEIGHT : amt;
  }
  // Донаты: реальные пополнения TON + купленные паки (из истории кошелька), ×10000.
  let donationValue = 0;
  const wh = Array.isArray(player.walletHistory) ? player.walletHistory : [];
  for (const h of wh) {
    if ((h?.type === 'deposit' || h?.type === 'pack_purchase') && h?.status === 'completed') {
      donationValue += (Number(h.amount) || 0) * _ECON_TON_WEIGHT;
    }
  }
  // Кредит и торговля — из предрасчитанных карт (по всем игрокам).
  const creditValue = creditMap.get(String(player.id)) || 0;
  const tradeValue = tradeMap.get(String(player.id)) || 0;
  // Бинарка — пожизненный объём ставок (голд, номинал).
  const binaryVolume = Math.max(0, Number(player.binaryTotalBet) || 0);

  const capital = depositValue + ammValue + bourseValue + donationValue + creditValue + tradeValue;
  return {
    depositCount: deps.length,
    depositValue: Math.round(depositValue),
    ammValue: Math.round(ammValue),
    bourseValue: Math.round(bourseValue),
    donationValue: Math.round(donationValue),
    creditValue: Math.round(creditValue),
    tradeValue: Math.round(tradeValue),
    binaryVolume: Math.round(binaryVolume),
    capital: Math.round(capital),
    score: Math.round(capital + binaryVolume),
  };
}

function _buildEconomyRanking() {
  const players = _getRealPlayers();
  const ctx = { creditMap: _economyCreditMap(), tradeMap: _economyTradeMap() };
  const entries = players.map(p => {
    const eco = _economyEconomicsFor(p, ctx);
    return {
      id: p.id,
      name: maskLeaderboardName(p),
      realName: p.displayName || p.username || 'Traveler',
      avatarUrl: p.avatarUrl || null,
      clanName: _getClanName(p),
      value: eco.score,
      tier: _economyTier(eco.score),
      depositCount: eco.depositCount,
      depositValue: eco.depositValue,
      ammValue: eco.ammValue,
      bourseValue: eco.bourseValue,
      donationValue: eco.donationValue,
      creditValue: eco.creditValue,
      tradeValue: eco.tradeValue,
      binaryVolume: eco.binaryVolume,
      capital: eco.capital,
      tons: +(p.tons || 0).toFixed(2),
    };
  });
  entries.sort((a, b) => b.value - a.value);
  return entries; // full sorted list — buildRankings slices+ranks for display and reads myRank from this cache
}

function _buildReferralsRanking() {
  const players = _getRealPlayers().filter(p => (p.referralCount || 0) > 0);
  const entries = players.map(p => ({
    id: p.id,
    name: maskLeaderboardName(p),
    realName: p.displayName || p.username || 'Traveler',
    avatarUrl: p.avatarUrl || null,
    clanName: _getClanName(p),
    value: p.referralCount || 0,
    referralCount: p.referralCount || 0,
    isAmbassador: !!p.ambassador,
  }));
  entries.sort((a, b) => b.value - a.value);
  return entries; // full sorted list — buildRankings slices+ranks for display and reads myRank from this cache
}

function _buildClansRanking() {
  const clans = db.getAllClans();
  const entries = clans.map(c => {
    let totalPower = 0, totalBattles = 0, totalWins = 0;
    for (const m of c.members) {
      const p = db.getPlayer(m.id);
      if (p) {
        const pw = _getFullPlayerPower(p, m.id);
        totalPower += pw.total;
        totalBattles += p.battlesTotal || 0;
        totalWins += p.battlesWon || 0;
      }
    }
    return {
      id: c.id,
      name: c.name,
      avatarUrl: c.avatarUrl || null,
      memberCount: c.members.length,
      level: c.level || 1,
      value: totalPower,
      totalPower,
      totalWins,
      totalBattles,
    };
  });
  entries.sort((a, b) => b.value - a.value);
  return entries; // full sorted list — buildRankings slices+ranks for display and reads myRank from this cache
}

// «Лайки» королевств (13.12.2026): строки готовит routes/game.js запросом likesTop (server/kingdom.js), порядок уже верный.
let _likesRows = [];
export function setLikesRows(rows) { _likesRows = rows; delete _rankingsCache.likes; }
function _buildLikesRanking() {
  const entries = [];
  for (const { id, n } of _likesRows) {
    const p = db.getPlayer(id);
    if (!p || p.banned || p.isBot || p.systemAccount || EXCLUDED_IDS.has(id) || /^(npc_|bot_|mmk_)/.test(id)) continue;
    entries.push({ id, name: maskLeaderboardName(p), realName: p.displayName || p.username || 'Traveler', avatarUrl: p.avatarUrl || null, clanName: _getClanName(p), value: n, likes: n });
  }
  return entries;
}

const RANKING_BUILDERS = {
  likes: _buildLikesRanking,
  season: _buildSeasonRanking,
  power: _buildPowerRanking,
  battles: _buildBattlesRanking,
  economy: _buildEconomyRanking,
  referrals: _buildReferralsRanking,
  clans: _buildClansRanking,
};

// «Основатели» (Олег 09.12, релиз К1.0 12.12): все, кто играл до релиза, — значок 🛡 в рейтингах.
// Граница — FOUNDER_BEFORE (по умолчанию 12.12.2026 00:00 МСК); вернувшиеся «забытые» аккаунты (rejoinedAt) — тоже основатели.
const FOUNDER_BEFORE = Date.parse(process.env.FOUNDER_BEFORE || '2026-12-12T12:12:00Z')   /* 12.12: основатели — все, кто пришёл до релиза */ / 1000;
export function isFounder(p) {
  if (!p || p.isBot) return false;
  return (!!p.createdAt && p.createdAt < FOUNDER_BEFORE) || !!p.rejoinedAt;
}
const _founderById = (id) => { try { return isFounder(db.getPlayer(String(id))); } catch { return false; } };

export function buildRankings(tab, requesterId) {
  const builder = RANKING_BUILDERS[tab];
  if (!builder) return null;

  const now = Date.now();
  if (tab === 'power') {
    _getPowerRankingCached();
  } else if (!_rankingsCache[tab] || !_rankingsCacheTime[tab] || now - _rankingsCacheTime[tab] > RANKINGS_CACHE_TTL) {
    _rankingsCache[tab] = builder();
    _rankingsCacheTime[tab] = now;
  }

  // Cache now holds the FULL sorted list. Display = top 50 ranked by position;
  // the requester's own row is de-masked. No second full rebuild (that used to
  // recompute power for all ~7669 players on every non-top-50 open = "безумно долго").
  const full = _rankingsCache[tab];
  const entries = full.slice(0, 50).map((entry, i) => {
    const rank = i + 1;
    if (entry.id === requesterId) {
      return { ...entry, rank, name: entry.realName, isMe: true, eliteFrame: _frameKind(entry.id) === 'sword', shieldFrame: _frameKind(entry.id) === 'shield', isFounder: tab !== 'clans' && _founderById(entry.id) };
    }
    const { realName, ...rest } = entry;
    return { ...rest, rank, eliteFrame: _frameKind(entry.id) === 'sword', shieldFrame: _frameKind(entry.id) === 'shield', isFounder: tab !== 'clans' && _founderById(entry.id) };
  });

  // My rank = position in the CACHED full list (O(n) scan, no rebuild).
  let myRank = null;
  if (tab !== 'clans') {
    const idx = full.findIndex(e => e.id === requesterId);
    if (idx >= 0) myRank = idx + 1;
  }

  return { tab, entries, myRank, total: tab === 'clans' ? db.getAllClans().length : tab === 'likes' ? full.length : _getRealPlayers().length };
}

// ─── PvP Leagues (2026-08-19, Oleg) ───
// Игроки бьются «равный с равным»: рейтинг разбит на лиги по силе королевства
// (та же боевая сила, что и вкладка power). В каждой лиге — топ-50. Границы задал
// владелец: 0–1k (Нищая), 1k–10k, 10k–100k, 100k–1M, 1M–5M, 5M+ (высшая).
// Порядок массива = порядок лиг по возрастанию силы (индекс = «уровень» лиги).
// color — цвет лиги по радуге от красного (низшая) к синему (высшая) (Olegka 2026-08-20).
// Используется на вкладке «Лиги» и в карточке разведки PvP.
const LEAGUE_DEFS = [
  { id: 'pauper',   name: 'Нищая лига',      icon: '🥫', color: '#ff4d4d', min: 0,       max: 1000 },
  { id: 'bronze',   name: 'Бронзовая лига',  icon: '🥉', color: '#ff8a2b', min: 1000,    max: 10000 },
  { id: 'silver',   name: 'Серебряная лига', icon: '🥈', color: '#ffd21f', min: 10000,   max: 100000 },
  { id: 'gold',     name: 'Золотая лига',    icon: '🥇', color: '#46d16a', min: 100000,  max: 1000000 },
  { id: 'platinum', name: 'Платиновая лига', icon: '💎', color: '#2fc7e0', min: 1000000, max: 5000000 },
  { id: 'legend',   name: 'Высшая лига',     icon: '👑', color: '#4a7bff', min: 5000000, max: 15000000 },
  // Орден Феникса (Olegka 2026-08-30) — новая элитная лига для силы 15M–25M.
  // За переход даётся сундук, но ПОКА пустой (содержимое зальём позже).
  // Топ-лига ОТКРЫТА сверху (Olegka 2026-09-04): раньше max:25000000 отсекал самых
  // сильных — при силе ≥25М _leagueIndexForPower возвращал -1, и игрок «выпадал из
  // всех лиг» (idx -1). Из-за этого он терял high-league байпас 1ч-передышки в разведке
  // (_atkHighLeague=false) и видел ТОЛЬКО неактивные 0-силы базы Нищей лиги («весь день
  // одни 0 из нищей»). Infinity → 25М+ остаются в Ордене Феникса (idx6=high league).
  { id: 'phoenix',  name: 'Орден Феникса',   icon: '🔥', color: '#ff5e00', min: 15000000, max: Infinity },
];

// PvP-правило лиг (Olegka 2026-08-19): вверх нападать можно на кого угодно (более
// слабый бьёт сильнейших в любой лиге), а вниз — не глубже чем на 2 лиги (высшая
// может ходить к более низким максимум на 2 уровня ниже). Слабых от «фарма» сильными
// это защищает, но не мешает им самим лезть наверх.
const LEAGUE_MAX_DROP = 2;

// «Высокие» лиги — золото и выше (idx 3+). Они малочисленны (gold≈84, platinum≈55,
// legend≈3), поэтому обычная анти-догпайл-передышка защитника (1ч, isPvPCooldown)
// их полностью «схлопывает»: почти все доступные цели постоянно на кулдауне и в
// разведке высшая лига видит 0–3 человек (жалоба Олега 2026-08-20). Для боёв
// ВНУТРИ высоких лиг эту 1ч-передышку в разведке/атаке снимаем — парный кулдаун
// (3ч на пару атакующий→защитник) всё равно не даёт фармить одного и того же.
const HIGH_LEAGUE_MIN_IDX = 3;
export function isHighLeagueIndex(idx) { return typeof idx === 'number' && idx >= HIGH_LEAGUE_MIN_IDX; }

// ВЫСШИЕ лиги (legend idx 5 и выше — теперь и Орден Феникса idx 6) видят/бьют ВСЕХ
// игроков без ограничения по лигам (Olegka 2026-08-20: «кто дошёл до Высшей лиги —
// может видеть всех; Платина как прежде видит только 2 нижние лиги и верхние»).
// Ограничение «вниз не глубже 2 лиг» снимается для этих лиг; платина и ниже играют
// по обычному правилу LEAGUE_MAX_DROP.
const SEE_ALL_LEAGUE_MIN_IDX = 5;
export function canSeeAllLeagues(idx) { return typeof idx === 'number' && idx >= SEE_ALL_LEAGUE_MIN_IDX; }

function _leagueIndexForPower(total) {
  for (let i = 0; i < LEAGUE_DEFS.length; i++) {
    const L = LEAGUE_DEFS[i];
    if (total >= L.min && total < L.max) return i;
  }
  return -1;
}

function _leagueForPower(total) {
  const idx = _leagueIndexForPower(total);
  return idx >= 0 ? LEAGUE_DEFS[idx].id : null;
}

// Мета лиги по индексу (id/название/иконка/цвет по радуге) — для разведки PvP.
export function getLeagueMeta(idx) {
  const L = LEAGUE_DEFS[idx];
  if (!L) return null;
  return { id: L.id, name: L.name, icon: L.icon, color: L.color };
}

// Разрешён ли бой/разведка атакующего (индекс лиги atkIdx) по обороняющемуся (defIdx).
// Правило видимости лиг (Olegka 2026-08-21, новое): каждая лига видит/бьёт СВОЮ лигу и
// все НИЖЕ по силе (вниз без ограничения) — но НЕ выше. Исключение — Нищая лига (idx 0):
// её в разведке видит ТОЛЬКО она сама, а сами нищие видят только свою лигу (наверх не
// лезут, вниз некуда). То есть новичков-нищих никто не фармит, и они сами сидят в своей
// песочнице. Индексы < 0 (бот/без лиги) — без ограничения.
export function canAttackByLeague(atkIdx, defIdx, atkHasSword = false) {
  // Меч NFT Relikt (Olegka 2026-08-31): владелец НАДЕТОГО меча видит/бьёт ВСЕ лиги,
  // включая Нищую — лиговый гейт для мечника снят полностью (как купол/щит он пробивает).
  if (atkHasSword) return true;
  if (atkIdx < 0 || defIdx < 0) return true;
  // Нищую лигу (idx 0) в разведке видит ТОЛЬКО сама Нищая лига.
  if (defIdx === 0) return atkIdx === 0;
  // Нищие (idx 0) выше себя не видят (обрабатывается строкой выше: defIdx>=1 → false).
  // Все прочие: видят свою лигу и все нижние (кроме Нищей) → atkIdx >= defIdx.
  return atkIdx >= defIdx;
}

// Карта playerId → индекс лиги по тому же кэшу power-рейтинга, что и вкладка «Лиги».
// Один пересчёт на запрос; консистентно с отображаемыми лигами.
// 2026-12-03 perf: карта строится ОДИН раз на каждую версию power-кэша (новый рейтинг =
// новый массив). Раньше строилась на каждый вызов: стена клана (walkers.js
// computeClanWallStandings → tributeRequiredFor → getPlayerLeagueIndex) делала это
// для каждого участника клана → 0,4–0,5 с главного потока на каждый опрос /api/walkers/state.
// Вызывающие карту только читают (проверено 03.12) — менять её нельзя.
let _leagueMapSrc = null;
let _leagueMapCached = null;
export function getLeagueIndexMap() {
  const src = _getPowerRankingCached();
  if (_leagueMapCached && _leagueMapSrc === src) return _leagueMapCached;
  const map = new Map();
  for (const entry of src) {
    const idx = _leagueIndexForPower(entry.value);
    if (idx >= 0) map.set(entry.id, idx);
  }
  _leagueMapSrc = src;
  _leagueMapCached = map;
  return map;
}

export function buildLeagues(requesterId) {
  // Переиспользуем тот же кэш полного power-рейтинга, что и вкладка «Сила».
  _getPowerRankingCached();
  const full = _rankingsCache.power; // отсортирован по силе убыв.

  const byId = {};
  const leagues = LEAGUE_DEFS.map(L => {
    const l = { id: L.id, name: L.name, icon: L.icon, color: L.color, min: L.min, max: L.max === Infinity ? null : L.max, count: 0, entries: [] };
    byId[L.id] = l;
    return l;
  });

  let myLeague = null, myRank = null;
  for (const entry of full) {
    const lid = _leagueForPower(entry.value);
    if (!lid) continue;
    const bucket = byId[lid];
    bucket.count += 1;
    const rank = bucket.count; // порядок внутри лиги (список уже отсортирован)
    if (entry.id === requesterId) { myLeague = lid; myRank = rank; }
    if (bucket.entries.length >= 50) continue; // топ-50 на лигу
    if (entry.id === requesterId) {
      bucket.entries.push({ ...entry, rank, name: entry.realName, isMe: true, eliteFrame: _frameKind(entry.id) === 'sword', shieldFrame: _frameKind(entry.id) === 'shield' });
    } else {
      const { realName, ...rest } = entry;
      bucket.entries.push({ ...rest, rank, eliteFrame: _frameKind(entry.id) === 'sword', shieldFrame: _frameKind(entry.id) === 'shield' });
    }
  }

  // Сундук за ПЕРЕХОД в лигу (2026-08-20, Oleg): когда игрок впервые поднимается в
  // лигу выше максимально уже награждённой (player.leagueDropMaxIdx), он получает
  // сундук — золото + доля прочих ресов + шанс бонус-яиц Василиска, по грейду новой
  // лиги. Ежедневного дропа по лиге больше НЕТ (удалён по требованию владельца):
  // ресы/яйца/артефакты капают только за PvP-бои (rollPvpBonusDrops), а этот сундук —
  // разово за подъём из лиги в лигу. Гранты идемпотентны через базовую линию.
  let leagueChest = null;
  const me = db.getPlayer(requesterId);
  if (myLeague && me && !me.isBot) {
    const toIdx = LEAGUE_DEFS.findIndex(L => L.id === myLeague);
    // СУНДУКИ-1312 (слово владельца 13.12.2026): пока открытие сундуков лиг закрыто, НОВЫЕ не выдаём и плашку «открой в Складе» не показываем,
    // чтобы ничего не обещать. Базовую линию не двигаем: когда откроем, сундук за достигнутую лигу выдастся как обычно (один за ступень, лавины нет).
    if (faucetOpen('league_chest') && toIdx > getLeagueDropBaselineIdx(me)) {
      leagueChest = grantLeagueTransitionChest(requesterId, me, toIdx);
    }
  }
  // Нет свежей выдачи — но у игрока может «висеть» ещё не закрытый сундук от прошлого
  // перехода: показываем его снова, чтобы награду точно заметили (закрывается через ack).
  if (!leagueChest && me && me.pendingLeagueChest && faucetOpen('league_chest')) {
    leagueChest = me.pendingLeagueChest;
  }

  return { leagues, myLeague, myRank, leagueChest };
}

// ─── Сундук за переход из лиги в лигу (переписано 2026-08-20, Oleg) ───
// Как только игрок ПОДНИМАЕТСЯ в новую лигу (по силе), ему в Склад → «Драгоценности»
// падает ЗАКРЫТЫЙ сундук — по одному на каждую пройденную ступень (прыгнул через
// две лиги — два сундука). Клик по сундуку зачисляет дроп (золото → баланс, яйца →
// Василиск, артефакты → инвентарь) и показывает окно «🎉 Сундук открыт».
// Награда выдаётся ОДИН раз за каждую новую лигу — откат вниз и повторный подъём
// сундук НЕ дублирует (базовая линия leagueDropMaxIdx только растёт).
//
// Таблица дропа задана владельцем и привязана к ПЕРЕХОДУ (индекс = целевая лига):
//   idx1 Нищая→Бронза : 100 000 голд · 100 обычных арт. · 100 яиц   · деревянный сундук
//   idx2 Бронза→Серебро: 200 000 голд · 100 необычных арт. · 500 яиц · бронзовый сундук
//   idx3 Серебро→Золото: 300 000 голд · 100 редких арт. · 1000 яиц   · серебряный сундук
//   idx4 Золото→Платина: 400 000 голд · 30 эпических арт. · 3000 яиц · золотой сундук
//   idx5 Платина→Высшая: 500 000 голд · 10 легенд. арт. · 5000 яиц   · платиновый сундук
// В Нищую лигу (idx0) перехода нет — сундука за неё не бывает. Это игровая эмиссия
// ресурсов/предметов (не движение TON) — разрешено деплоить.
// Олег 12.12.2026: голда в сундуках лиг срезана в 10 раз (было 100–500 тыс.)
const LEAGUE_CHEST_TABLE = {
  1: { gold: 10000,  eggs: 100,  artRarity: 'common',    artCount: 100, skin: 'wooden'   },
  2: { gold: 20000,  eggs: 500,  artRarity: 'uncommon',  artCount: 100, skin: 'bronze'   },
  3: { gold: 30000,  eggs: 1000, artRarity: 'rare',      artCount: 100, skin: 'silver'   },
  4: { gold: 40000,  eggs: 3000, artRarity: 'epic',      artCount: 30,  skin: 'gold'     },
  5: { gold: 50000,  eggs: 5000, artRarity: 'legendary', artCount: 10,  skin: 'platinum' },
  // idx6 Высшая→Орден Феникса: сундук выдаётся за переход, но ЗАПЕРТ (Olegka
  // 2026-08-30). Просто лежит в Складе → Драгоценности с замком, НЕ открывается —
  // нужен золотой ключик (появится позже). `locked:true` → openLeagueChest откажет.
  6: { gold: 0,      eggs: 0,    artRarity: 'legendary', artCount: 0,   skin: 'phoenix', locked: true },
};

// Максимально уже награждённая дропом лига игрока (базовая линия). Сундук платит
// только за подъём ВЫШЕ неё. Дефолт 0 (Нищая) — новичок получает первый дроп при
// подъёме в Бронзу; существующие игроки застолблены миграцией на текущей лиге.
const LEAGUE_MAX_IDX = LEAGUE_DEFS.length - 1;
function getLeagueDropBaselineIdx(player) {
  const v = Number(player?.leagueDropMaxIdx);
  return Number.isFinite(v) ? Math.max(0, Math.min(v, LEAGUE_MAX_IDX)) : 0;
}

// Собрать дескриптор ЗАКРЫТОГО сундука за переход в лигу idx (по таблице выше).
// Содержимое фиксировано таблицей — конкретные kind артефактов роллим при ОТКРЫТИИ.
function buildLeagueChest(idx) {
  const spec = LEAGUE_CHEST_TABLE[idx];
  if (!spec) return null;
  return {
    id: `lc_${idx}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    leagueIdx: idx,
    leagueName: LEAGUE_DEFS[idx]?.name || null,
    leagueIcon: LEAGUE_DEFS[idx]?.icon || null,
    skin: spec.skin,               // деревянный/бронзовый/серебряный/золотой/платиновый
    gold: spec.gold,
    eggs: spec.eggs,
    artRarity: spec.artRarity,
    artCount: spec.artCount,
    locked: !!spec.locked,         // заперт → лежит с замком, нужен золотой ключик
    opened: false,
    grantedAt: Math.floor(Date.now() / 1000),
  };
}

// Выдать игроку сундуки за подъём в лигу toIdx — ПО ОДНОМУ на каждую пройденную
// ступень (прыгнул через две — два сундука). Сундуки кладутся в Склад → Драгоценности
// НЕ открытыми: содержимое падает на счета только при ОТКРЫТИИ (openLeagueChest).
// Базовую линию поднимаем сразу до toIdx, чтобы эти переходы не выдавались повторно
// (откат вниз + повторный подъём сундук не дублирует). Возврат — ПОСЛЕДНИЙ (высший)
// сундук для «свежей» плашки. Идемпотентно: вызывать когда toIdx > baseline.
function grantLeagueTransitionChest(playerId, player, toIdx) {
  const target = Math.max(0, Math.min(Number(toIdx) || 0, LEAGUE_MAX_IDX));
  const from = getLeagueDropBaselineIdx(player);
  const chests = Array.isArray(player.leagueChests) ? player.leagueChests.slice() : [];
  let last = null;
  for (let idx = from + 1; idx <= target; idx++) {
    const chest = buildLeagueChest(idx);
    if (!chest) continue;      // в Нищую лигу перехода нет / нет строки в таблице
    chests.push(chest);
    last = chest;
    console.log(`[league-chest] ${playerId} → league#${idx} chest PLACED (unopened) ${chest.gold}g/${chest.eggs}🥚/${chest.artCount}×${chest.artRarity} [${chest.skin}]`);
  }
  if (!last) return null;

  db.updatePlayer(playerId, {
    leagueChests: chests,        // закрытые сундуки лежат в Складе → Драгоценности
    leagueDropMaxIdx: target,    // базовая линия поднята — повторно эти лиги не платят
    pendingLeagueChest: last,    // «свежая» плашка на странице Лиг (закрывается ack)
  });
  return last;
}

// Игрок ОТКРЫЛ сундук из Склад → Драгоценности — начисляем содержимое на счета:
// золото → баланс (эмиссия, мимо склада грабежа), яйца → Василиск, артефакты →
// инвентарь артефактов. Убираем сундук из player.leagueChests. Возврат — что именно
// выпало (для окна «🎉 Сундук открыт») или null, если сундука нет. chestId
// необязателен — если не задан, открываем первый.
export function openLeagueChest(playerId, chestId) {
  const p = db.getPlayer(playerId);
  if (!p) return null;
  const chests = Array.isArray(p.leagueChests) ? p.leagueChests.slice() : [];
  if (!chests.length) return null;
  const i = chestId ? chests.findIndex((c) => c && c.id === chestId) : 0;
  if (i < 0) return null;
  const chest = chests[i];

  // Заперт (Орден Феникса) — лежит с замком, не открывается: нужен золотой ключик.
  // Ничего не начисляем и сундук из склада НЕ убираем.
  if (chest.locked) {
    return {
      locked: true,
      skin: chest.skin || null,
      leagueName: chest.leagueName,
      leagueIcon: chest.leagueIcon,
    };
  }

  // Золото на баланс (эмиссия — игровая экономика).
  const gold = Math.max(0, Math.floor(chest.gold || 0));
  const resources = { gold: 0, food: 0, wood: 0, ore: 0, ...(p.resources || {}) };
  if (gold > 0) {
    resources.gold = +((Number(resources.gold) || 0) + gold).toFixed(1);
    recordEmissionLog('gold', gold);
  }

  // Артефакты — создаём реальные instance нужной редкости и количества.
  const inv = Array.isArray(p.artifactInventory) ? p.artifactInventory.slice() : [];
  const artCount = Math.max(0, Math.floor(chest.artCount || 0));
  const artRarity = chest.artRarity || 'common';
  let artGranted = 0;
  for (let k = 0; k < artCount; k++) {
    const kind = pickRandomArtifactKind(artRarity);
    if (!kind) continue;
    const inst = newArtifactInstance(kind, 'league_chest');
    if (!inst) continue;
    inv.push(inst);
    artGranted++;
  }

  chests.splice(i, 1); // сундук открыт — убираем из списка закрытых

  const eggs = Math.max(0, Math.floor(chest.eggs || 0));
  const updates = {
    resources,
    leagueChests: chests,
    _noLootSkim: true,   // содержимое сундука идёт мимо склада грабежа
  };
  if (eggs > 0) updates.basiliskEggs = Math.floor((p.basiliskEggs || 0) + eggs);
  if (artGranted > 0) updates.artifactInventory = inv;
  // Если открыли именно ту плашку, что «висела» на странице Лиг — снимаем её.
  if (p.pendingLeagueChest && p.pendingLeagueChest.id === chest.id) updates.pendingLeagueChest = null;
  db.updatePlayer(playerId, updates);

  console.log(`[league-chest] ${playerId} OPENED chest#${chest.id} +${gold}g +${eggs}🥚 +${artGranted}×${artRarity}art`);
  return {
    gold, eggs,
    artRarity, artCount: artGranted,
    skin: chest.skin || null,
    leagueName: chest.leagueName,
    leagueIcon: chest.leagueIcon,
  };
}

// Игрок закрыл «свежую» плашку сундука на странице Лиг — снимаем её (сундук остаётся
// закрытым в Складе → Сокровища; начисление только при открытии там).
export function ackLeagueChest(playerId) {
  const p = db.getPlayer(playerId);
  if (p && p.pendingLeagueChest) {
    db.updatePlayer(playerId, { pendingLeagueChest: null });
    return true;
  }
  return false;
}

// Одноразовая выдача Zonex21 (790260939) свежего сундука за его лигу «как будто он
// его только получил» (2026-08-20, Oleg). Он поднялся в Платину под старой схемой
// (ресурсы падали сразу, сундук в Складе не появлялся), теперь выдаём ему закрытый
// сундук по грейду его текущей лиги — откроет в Складе → Сокровища. Идемпотентно.
export function migrateZonex21LeagueChestRegrant() {
  if (db.getSetting('zonex21LeagueChestRegrant20260820')) return;
  const tid = '790260939';
  const p = db.getPlayer(tid);
  if (p) {
    const idx = getLeagueDropBaselineIdx(p); // его текущая (макс. награждённая) лига
    grantLeagueTransitionChest(tid, p, idx); // кладёт закрытый сундук + свежую плашку
    console.log(`[migrate] Zonex21 (${tid}) re-granted league#${idx} chest (unopened)`);
  }
  db.setSetting('zonex21LeagueChestRegrant20260820', true);
}

// Одноразовая простановка «базовой» лиги дропа (2026-08-20, Oleg): «дроп только
// тем кто переходит, а не тем кто сейчас в какой-то лиге». Штампуем каждому игроку
// его ТЕКУЩИЙ индекс лиги как уже-награждённый — так сидящие в лиге на момент выката
// дроп НЕ получают, платит только будущий подъём в лигу выше. Достаточно штамповать
// только тех, кто выше Нищей (idx>0): у Нищей базовая линия и так дефолтом = 0.
export function migrateLeagueDropTransitionBaseline() {
  if (db.getSetting('leagueDropTransitionBaseline20260820')) return;
  const map = getLeagueIndexMap(); // playerId → текущий индекс лиги по power-кэшу
  let count = 0;
  for (const [tid, idx] of map.entries()) {
    if (!(idx > 0)) continue; // Нищая лига — дефолт 0, штамповать не нужно
    const p = db.getPlayer(tid);
    if (!p) continue;
    if (typeof p.leagueDropMaxIdx === 'number') continue;
    db.updatePlayer(tid, { leagueDropMaxIdx: idx });
    count++;
  }
  db.setSetting('leagueDropTransitionBaseline20260820', true);
  console.log(`[db] League-drop transition baseline 2026-08-20: stamped ${count} players (idx>0)`);
}

// Возврат «запертого» сундука Ордена Феникса (Olegka 2026-08-30). Ранее сундук за
// переход в idx6 был пустой и открывался (исчезал). Теперь он ЗАПЕРТ (нужен золотой
// ключик) и должен лежать в Складе. Тем, кто уже «открыл» пустой сундук (дошёл до
// idx6, но phoenix-сундука на складе нет), возвращаем закрытый+запертый сундук.
// Идемпотентно (флаг). Не трогает баланс/TON — чистая выдача пустого запертого ящика.
export function migratePhoenixChestLockReturn() {
  if (db.getSetting('phoenixChestLockReturn20260830')) return;
  let count = 0;
  for (const p of db.getAllPlayersRaw()) {
    if (!p) continue;
    if (getLeagueDropBaselineIdx(p) < 6) continue; // не доходил до Ордена Феникса
    const chests = Array.isArray(p.leagueChests) ? p.leagueChests.slice() : [];
    if (chests.some((c) => c && c.skin === 'phoenix')) continue; // сундук уже на складе
    const chest = buildLeagueChest(6); // locked:true — лежит с замком, не открывается
    if (!chest) continue;
    chests.push(chest);
    db.updatePlayer(p.id, { leagueChests: chests });
    count++;
    console.log(`[migrate] Phoenix chest RETURNED (locked) to ${p.id}`);
  }
  db.setSetting('phoenixChestLockReturn20260830', true);
  console.log(`[db] Phoenix locked-chest return 2026-08-30: ${count} players`);
}

// Индекс лиги игрока «на лету» (для начисления дропа). Переиспользует power-кэш.
export function getPlayerLeagueIndex(playerId) {
  const map = getLeagueIndexMap();
  return map.has(playerId) ? map.get(playerId) : 0;
}

function _getMyValue(tab, player, tid) {
  switch (tab) {
    case 'power': return _getFullPlayerPower(player, tid).total;
    case 'battles': return player.battlesWon || 0;
    case 'economy': return _economyEconomicsFor(player).score;
    case 'referrals': return player.referralCount || 0;
    default: return 0;
  }
}

export {
  BUILDING_CONFIG,
  BUILDING_ORDER,
  NAV_ITEMS,
  RESOURCE_TYPES,
  RESOURCE_SOURCE,
  RESOURCE_BUILDING_TYPES,
  RESOURCE_BUILDING_MAP,
  DEFAULT_UPGRADE_CONFIG,
  FORTRESS_SUB_CONFIG,
};
