const BOOST_TIERS = [
  { key: '5m',  seconds: 5 * 60,       name: '5 min' },
  { key: '10m', seconds: 10 * 60,      name: '10 min' },
  { key: '15m', seconds: 15 * 60,      name: '15 min' },
  { key: '30m', seconds: 30 * 60,      name: '30 min' },
  { key: '1h',  seconds: 60 * 60,      name: '1 hour' },
  { key: '3h',  seconds: 3 * 3600,     name: '3 hours' },
  { key: '5h',  seconds: 5 * 3600,     name: '5 hours' },
  { key: '8h',  seconds: 8 * 3600,     name: '8 hours' },
  { key: '15h', seconds: 15 * 3600,    name: '15 hours' },
  { key: '24h', seconds: 24 * 3600,    name: '24 hours' },
];

const BOOST_TYPES = [
  { key: 'construction', name: 'Construction', icon: '/uploads/boost_construction.png', color: '#e8a63a' },
  { key: 'research',     name: 'Research',     icon: '/uploads/boost_research.png',     color: '#6aafff' },
  { key: 'training',     name: 'Training',     icon: '/uploads/boost_training.png',     color: '#ff6a6a' },
  { key: 'production',   name: 'Production',   icon: '/uploads/boost_production.png',   color: '#6adf6a' },
  { key: 'all',          name: 'Universal',    icon: '/uploads/boost_all.png',          color: '#d4a0ff' },
];

const DOME_VARIANTS = [
  { key: 'dome_4h',  seconds: 4 * 3600,       name: 'Dome 4h' },
  { key: 'dome_8h',  seconds: 8 * 3600,       name: 'Dome 8h' },
  { key: 'dome_12h', seconds: 12 * 3600,      name: 'Dome 12h' },
  { key: 'dome_24h', seconds: 24 * 3600,      name: 'Dome 24h' },
  { key: 'dome_3d',  seconds: 3 * 24 * 3600,  name: 'Dome 3 days' },
  { key: 'dome_7d',  seconds: 7 * 24 * 3600,  name: 'Dome 7 days' },
];

const ITEM_CONFIG = {};

// 2026-05-28: dome items can be salvaged for rusty parts or army speedups
// (see salvageDomeItem below) — lets farmers liquidate unused shields.
const RUSTY_PART_IDS = ['rusty_sword', 'rusty_bow', 'rusty_shield', 'rusty_armor', 'rusty_catapult'];

/** @type {Record<string, { rustyCount: number, trainingItem: string }>} */
const DOME_SALVAGE_YIELDS = {
  dome_4h:  { rustyCount: 2, trainingItem: 'boost_training_15m' },
  dome_8h:  { rustyCount: 3, trainingItem: 'boost_training_30m' },
  dome_12h: { rustyCount: 4, trainingItem: 'boost_training_1h' },
  dome_24h: { rustyCount: 4, trainingItem: 'boost_training_1h' },
  dome_3d:  { rustyCount: 6, trainingItem: 'boost_training_3h' },
  dome_7d:  { rustyCount: 8, trainingItem: 'boost_training_5h' },
};

export function isDomeSalvageable(itemId) {
  return !!DOME_SALVAGE_YIELDS[itemId];
}

export function salvageDomeItem(inventory, itemId, rewardType) {
  const yields = DOME_SALVAGE_YIELDS[itemId];
  if (!yields) return { ok: false, error: 'not_salvageable' };
  if (!inventory[itemId] || inventory[itemId] < 1) return { ok: false, error: 'not_in_inventory' };
  let inv = removeItems(inventory, itemId, 1);
  if (!inv) return { ok: false, error: 'not_in_inventory' };
  const granted = {};
  if (rewardType === 'training') {
    if (!ITEM_CONFIG[yields.trainingItem]) return { ok: false, error: 'invalid_reward' };
    inv = addItems(inv, yields.trainingItem, 1);
    granted[yields.trainingItem] = 1;
  } else if (rewardType === 'rusty') {
    for (let i = 0; i < yields.rustyCount; i++) {
      const partId = RUSTY_PART_IDS[Math.floor(Math.random() * RUSTY_PART_IDS.length)];
      inv = addItems(inv, partId, 1);
      granted[partId] = (granted[partId] || 0) + 1;
    }
  } else {
    return { ok: false, error: 'invalid_reward' };
  }
  return { ok: true, inventory: inv, granted };
}

// 2026-05-19: ALL dome items now activate exactly DOME_DURATION regardless of their
// nominal duration (see server/bots.js DOME_DURATION). The variants below
// are kept so legacy inventories (dome_4h / dome_8h) still render in the
// Warehouse, but each use grants 12h of protection followed by the
// mandatory 12h cooldown. Long domes (dome_24h / dome_3d / dome_7d) are
// migrated to multiple dome_12h on startup — they keep showing here only
// so any orphaned references resolve cleanly in the UI.
for (const d of DOME_VARIANTS) {
  ITEM_CONFIG[d.key] = {
    id: d.key,
    type: 'dome',
    subtype: 'dome',
    name: d.name,
    seconds: d.seconds,
    icon: '/uploads/item_dome.png',
    color: '#4ac8ff',
    description: `Protective dome for ${d.name.replace('Dome ', '')}`,
  };
}

// ─── Dome packs (bundles of dome_12h) ───
// Replace the legacy long-duration single-use dome items (dome_24h/3d/7d)
// with bundles that grant N × dome_12h to inventory. Players spend the
// same TON for the same total protection time, just spread across more
// uses thanks to the universal 12h+12h cap+cooldown rule.
const DOME_PACK_VARIANTS = [
  { key: 'dome_pack_2',  count: 2,  name: 'Shield Pack ×2' },
  { key: 'dome_pack_6',  count: 6,  name: 'Shield Pack ×6' },
  { key: 'dome_pack_14', count: 14, name: 'Shield Pack ×14' },
];
for (const p of DOME_PACK_VARIANTS) {
  ITEM_CONFIG[p.key] = {
    id: p.key,
    type: 'dome_pack',
    subtype: 'dome_pack',
    name: p.name,
    seconds: 0,
    icon: '/uploads/item_dome.png',
    color: '#7cc4ff',
    description: `Grants ${p.count}× Dome 6h to your inventory on purchase.`,
    grantCount: p.count,
  };
}

// ─── Спец-купола (Олег 2026-08-22): «неубиваемые» купола ─────────────────
// В отличие от обычных куполов (type:'dome', которые сворачиваются в пул
// времени купола), эти — ОТДЕЛЬНЫЕ предметы инвентаря. Игрок «надевает» такой
// купол и реально сидит под ним ровно заявленное число часов; его НЕ пробивает
// НИКТО — даже реликтовый меч (см. battle.js domeUnbreakableUntil). Тип не
// 'dome'/'boost', поэтому absorbBoostItemsIntoPools/миграции их не сворачивают.
const HARD_DOME_VARIANTS = [
  { key: 'dome_hard_4h',  seconds: 4 * 3600,  name: 'Спец-купол 4ч' },
  { key: 'dome_hard_8h',  seconds: 8 * 3600,  name: 'Спец-купол 8ч' },
  { key: 'dome_hard_12h', seconds: 12 * 3600, name: 'Спец-купол 12ч' },
  { key: 'dome_hard_24h', seconds: 24 * 3600, name: 'Спец-купол 24ч' },
];
for (const d of HARD_DOME_VARIANTS) {
  ITEM_CONFIG[d.key] = {
    id: d.key,
    type: 'dome_hard',
    subtype: 'dome_hard',
    name: d.name,
    seconds: d.seconds,
    unbreakable: true,
    icon: '/uploads/item_dome.png',
    color: '#ffd24a',
    description: `Неубиваемый купол на ${d.name.replace('Спец-купол ', '')}: под ним ровно ${d.name.replace('Спец-купол ', '')}, не пробивает даже реликтовый меч.`,
  };
}

for (const bt of BOOST_TYPES) {
  for (const tier of BOOST_TIERS) {
    const id = `boost_${bt.key}_${tier.key}`;
    const isProduction = bt.key === 'production';
    ITEM_CONFIG[id] = {
      id,
      type: 'boost',
      subtype: bt.key,
      name: `${bt.name} ${tier.name}`,
      seconds: tier.seconds,
      icon: bt.icon,
      color: bt.color,
      description: isProduction
        ? `2× resource production for ${tier.name}`
        : `Speed up: ${bt.name.toLowerCase()} −${tier.name}`,
    };
  }
}

// ─── Единые почасовые SKU магазина (Oleg 2026-08-07) ───
// Эти позиции НИКОГДА не попадают в инвентарь и не выпадают в дропе — при
// покупке они пополняют пулы времени напрямую (см. server/shop.js poolGrant).
// Конфиг нужен только для имени/иконки в каталоге магазина.
ITEM_CONFIG.speedup_1h = {
  id: 'speedup_1h',
  type: 'boost',
  subtype: 'all',
  name: 'Ускорение — 1 час',
  seconds: 3600,
  icon: '/uploads/boost_all.png',
  color: '#d4a0ff',
  description: 'Ускорение (универсальное) на 1 час. Пополняет пул времени ускорений.',
};

ITEM_CONFIG.dome_1h = {
  id: 'dome_1h',
  type: 'dome',
  subtype: 'dome',
  name: 'Купол — 1 час',
  seconds: 3600,
  icon: '/uploads/item_dome.png',
  color: '#4ac8ff',
  description: 'Купол на 1 час. Пополняет пул времени купола.',
};

ITEM_CONFIG.attack_ticket = {
  id: 'attack_ticket',
  type: 'consumable',
  subtype: 'attack_ticket',
  name: 'Battle Permit',
  seconds: 0,
  icon: '/uploads/item_attack_ticket.png',
  color: '#ff6b35',
  description: '+1 extra attack attempt for the day',
};

ITEM_CONFIG.scout_ticket = {
  id: 'scout_ticket',
  type: 'consumable',
  subtype: 'scout_ticket',
  name: 'Scout Permit',
  seconds: 0,
  icon: '/uploads/item_scout_ticket.png',
  color: '#4ac8ff',
  description: '+1 extra scout attempt for the day',
};

// ─── Tariffs (×2 production for N days, one-time per user) ───
const TARIFF_VARIANTS = [
  { id: 'tariff_30d', days: 30, multiplier: 2 },
  { id: 'tariff_60d', days: 60, multiplier: 2 },
  { id: 'tariff_90d', days: 90, multiplier: 2 },
];
for (const t of TARIFF_VARIANTS) {
  ITEM_CONFIG[t.id] = {
    id: t.id,
    type: 'tariff',
    subtype: 'tariff',
    name: `Tariff ${t.days} days (×${t.multiplier} production)`,
    seconds: t.days * 86400,
    icon: '🎟️',
    color: '#fbbf24',
    description: `×${t.multiplier} resource production for ${t.days} days. One-time purchase per account.`,
  };
}

// Crafting parts — inputs for the Forge/Laboratory panels. These are
// produced by the army-cap exchange and by intermediate craft recipes.
// They have no direct in-game effect on their own; they exist as
// resources for the recipe ladder (rusty → common → rare → epic).
const CRAFTING_PARTS = [
  { id: 'rusty_sword',    name: 'Rusty Sword',    color: '#b0b6bd', desc: 'A broken blade. Can be reforged into a Common Part.' },
  { id: 'rusty_bow',      name: 'Rusty Bow',      color: '#b0b6bd', desc: 'Cracked but serviceable. Used in forge recipes.' },
  { id: 'rusty_shield',   name: 'Rusty Shield',   color: '#b0b6bd', desc: 'Dented. Combine with rusty armor to craft Common Parts.' },
  { id: 'rusty_armor',    name: 'Rusty Armor',    color: '#b0b6bd', desc: 'Worn but repairable. Used in forge recipes.' },
  { id: 'rusty_catapult', name: 'Rusty Catapult', color: '#b0b6bd', desc: 'Scrap from a broken siege weapon. Used in laboratory recipes.' },
  { id: 'common_part',    name: 'Common Part',    color: '#5ad663', desc: 'Refined from rusty items. Can be upgraded into Rare Parts.' },
  { id: 'rare_part',      name: 'Rare Part',      color: '#5aa8ff', desc: 'Advanced crafting material. Used for rare potions and epic parts.' },
  { id: 'epic_part',      name: 'Epic Part',      color: '#c07cff', desc: 'Top-tier crafting material.' },
];
for (const p of CRAFTING_PARTS) {
  ITEM_CONFIG[p.id] = {
    id: p.id,
    type: 'part',
    subtype: 'craft_part',
    name: p.name,
    seconds: 0,
    icon: '/uploads/item_part.png',
    color: p.color,
    description: p.desc,
  };
}

// ─── Partner-task chests (Tasks system) ───
// Earned by completing tasks in partner games (e.g. Crazy Crazy Fishing).
// Each tier has its own loot table (see server/tasks.js -> getChestLootTable).
//
// 2026-05-16: tiers are now data-driven (admin UI editable), so we no
// longer pre-register them in ITEM_CONFIG. Instead `getItemConfig` falls
// through to a dynamic lookup against settings.chest_tiers when it sees
// an unrecognized `task_chest_*` id. Default tiers (wooden/iron/silver)
// are still registered below so legacy code paths and inventory rendering
// keep working when settings are empty.
import dbModule from './db.js';

const DEFAULT_TASK_CHESTS = [
  { id: 'task_chest_wooden', name: 'Wooden Chest', color: '#a87a4a', desc: 'Awarded for free partner tasks. Contains resources and crafting parts.' },
  { id: 'task_chest_iron',   name: 'Iron Chest',   color: '#c0c4cc', desc: 'Awarded for mid-tier partner tasks. Better drops, small artifact chance.' },
  { id: 'task_chest_silver', name: 'Silver Chest', color: '#e8d76a', desc: 'Awarded for premium partner tasks. Best drops, includes guaranteed parts and rare artifact chance.' },
];
for (const c of DEFAULT_TASK_CHESTS) {
  ITEM_CONFIG[c.id] = {
    id: c.id,
    type: 'chest',
    subtype: 'task_chest',
    name: c.name,
    seconds: 0,
    icon: '/uploads/item_chest.png',
    color: c.color,
    description: c.desc,
  };
}

function getItemConfig(itemId) {
  if (ITEM_CONFIG[itemId]) return ITEM_CONFIG[itemId];
  // Dynamic chest tier lookup — admin can add custom tiers via the
  // admin panel, e.g. `task_chest_premium_xl`, and we synthesize an
  // ITEM_CONFIG entry on the fly so inventory & UI keep working.
  if (typeof itemId === 'string' && itemId.startsWith('task_chest_')) {
    const tierId = itemId.slice('task_chest_'.length);
    const stored = dbModule.getSetting('chest_tiers');
    const tiers = (stored && Array.isArray(stored.tiers)) ? stored.tiers : [];
    const tier = tiers.find(t => t && t.id === tierId);
    if (tier) {
      return {
        id: itemId,
        type: 'chest',
        subtype: 'task_chest',
        name: tier.name || itemId,
        seconds: 0,
        icon: tier.icon || '/uploads/item_chest.png',
        color: tier.color || '#888888',
        description: tier.description || '',
      };
    }
  }
  return null;
}

function addItems(inventory, itemId, count) {
  if (!ITEM_CONFIG[itemId] || count <= 0) return inventory;
  const inv = { ...inventory };
  inv[itemId] = (inv[itemId] || 0) + count;
  return inv;
}

function removeItems(inventory, itemId, count) {
  if (!inventory[itemId] || inventory[itemId] < count || count <= 0) return null;
  const inv = { ...inventory };
  inv[itemId] -= count;
  if (inv[itemId] <= 0) delete inv[itemId];
  return inv;
}

function removeMultipleItems(inventory, items) {
  const inv = { ...inventory };
  for (const { id, count } of items) {
    if (!inv[id] || inv[id] < count || count <= 0) return null;
    inv[id] -= count;
    if (inv[id] <= 0) delete inv[id];
  }
  return inv;
}

function calcOptimalBoost(inventory, targetType, remainingSec) {
  const eligible = [];
  for (const [itemId, count] of Object.entries(inventory)) {
    if (count <= 0) continue;
    const cfg = ITEM_CONFIG[itemId];
    if (!cfg || cfg.type !== 'boost') continue;
    if (cfg.subtype === 'production') continue;
    if (cfg.subtype !== targetType && cfg.subtype !== 'all') continue;
    eligible.push({ id: itemId, seconds: cfg.seconds, available: count });
  }
  eligible.sort((a, b) => b.seconds - a.seconds);

  const result = [];
  let remaining = remainingSec;
  for (const item of eligible) {
    if (remaining <= 0) break;
    const needed = Math.ceil(remaining / item.seconds);
    const use = Math.min(needed, item.available);
    if (use > 0) {
      result.push({ id: item.id, count: use });
      remaining -= use * item.seconds;
    }
  }

  const totalSec = remainingSec - remaining;
  return { items: result, totalSec: Math.min(totalSec, remainingSec) };
}

export {
  ITEM_CONFIG,
  BOOST_TIERS,
  BOOST_TYPES,
  DOME_VARIANTS,
  getItemConfig,
  addItems,
  removeItems,
  removeMultipleItems,
  calcOptimalBoost,
};
