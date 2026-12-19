import { ITEM_CONFIG, addItems } from './items.js';
import { pickRandomArtifactKind, newArtifactInstance, ARTIFACT_CONFIG } from './artifacts.js';

// ─── Item rarity ───
// rarity: common | uncommon | rare | epic | legendary
// weight — relative weight for rolls (higher = more frequent)

const ITEM_RARITY = {
  // Boosts 5m
  boost_construction_5m: { rarity: 'common',    weight: 100 },
  boost_research_5m:     { rarity: 'common',    weight: 100 },
  boost_training_5m:     { rarity: 'common',    weight: 100 },
  boost_production_5m:   { rarity: 'common',    weight: 80 },
  boost_all_5m:          { rarity: 'uncommon',  weight: 40 },

  // 10m
  boost_construction_10m: { rarity: 'common',   weight: 80 },
  boost_research_10m:     { rarity: 'common',   weight: 80 },
  boost_training_10m:     { rarity: 'common',   weight: 80 },
  boost_production_10m:   { rarity: 'common',   weight: 60 },
  boost_all_10m:          { rarity: 'uncommon',  weight: 30 },

  // 15m
  boost_construction_15m: { rarity: 'uncommon', weight: 50 },
  boost_research_15m:     { rarity: 'uncommon', weight: 50 },
  boost_training_15m:     { rarity: 'uncommon', weight: 50 },
  boost_production_15m:   { rarity: 'uncommon', weight: 40 },
  boost_all_15m:          { rarity: 'rare',     weight: 15 },

  // 30m
  boost_construction_30m: { rarity: 'uncommon', weight: 35 },
  boost_research_30m:     { rarity: 'uncommon', weight: 35 },
  boost_training_30m:     { rarity: 'uncommon', weight: 35 },
  boost_production_30m:   { rarity: 'uncommon', weight: 25 },
  boost_all_30m:          { rarity: 'rare',     weight: 10 },

  // 1h
  boost_construction_1h:  { rarity: 'rare',     weight: 20 },
  boost_research_1h:      { rarity: 'rare',     weight: 20 },
  boost_training_1h:      { rarity: 'rare',     weight: 20 },
  boost_production_1h:    { rarity: 'rare',     weight: 15 },
  boost_all_1h:           { rarity: 'epic',     weight: 5 },

  // 3h
  boost_construction_3h:  { rarity: 'rare',     weight: 10 },
  boost_research_3h:      { rarity: 'rare',     weight: 10 },
  boost_training_3h:      { rarity: 'rare',     weight: 10 },
  boost_production_3h:    { rarity: 'rare',     weight: 8 },
  boost_all_3h:           { rarity: 'epic',     weight: 3 },

  // 5h
  boost_construction_5h:  { rarity: 'epic',     weight: 5 },
  boost_research_5h:      { rarity: 'epic',     weight: 5 },
  boost_training_5h:      { rarity: 'epic',     weight: 5 },
  boost_production_5h:    { rarity: 'epic',     weight: 4 },
  boost_all_5h:           { rarity: 'epic',     weight: 2 },

  // 8h
  boost_construction_8h:  { rarity: 'epic',     weight: 3 },
  boost_research_8h:      { rarity: 'epic',     weight: 3 },
  boost_training_8h:      { rarity: 'epic',     weight: 3 },
  boost_production_8h:    { rarity: 'epic',     weight: 2 },
  boost_all_8h:           { rarity: 'legendary', weight: 1 },

  // 15h
  boost_construction_15h: { rarity: 'legendary', weight: 1.5 },
  boost_research_15h:     { rarity: 'legendary', weight: 1.5 },
  boost_training_15h:     { rarity: 'legendary', weight: 1.5 },
  boost_production_15h:   { rarity: 'legendary', weight: 1 },
  boost_all_15h:          { rarity: 'legendary', weight: 0.5 },

  // 24h
  boost_construction_24h: { rarity: 'legendary', weight: 0.8 },
  boost_research_24h:     { rarity: 'legendary', weight: 0.8 },
  boost_training_24h:     { rarity: 'legendary', weight: 0.8 },
  boost_production_24h:   { rarity: 'legendary', weight: 0.5 },
  boost_all_24h:          { rarity: 'legendary', weight: 0.2 },

  // Domes
  dome_4h:  { rarity: 'uncommon',  weight: 25 },
  dome_8h:  { rarity: 'rare',      weight: 12 },
  dome_12h: { rarity: 'rare',      weight: 8 },
  dome_24h: { rarity: 'epic',      weight: 4 },
  dome_3d:  { rarity: 'legendary', weight: 1 },
  dome_7d:  { rarity: 'legendary', weight: 0.3 },

  // Battle Permits
  attack_ticket: { rarity: 'uncommon', weight: 40 },
};

const RARITY_COLORS = {
  common:    '#b0b0b0',
  uncommon:  '#4caf50',
  rare:      '#2196f3',
  epic:      '#9c27b0',
  legendary: '#ff9800',
};

const RARITY_NAMES = {
  common:    'Common',
  uncommon:  'Uncommon',
  rare:      'Rare',
  epic:      'Epic',
  legendary: 'Legendary',
};

// ─── Drop configuration ───

const DROP_CONFIG = {
  // Resource production: checked once per ~hour (3600 sec)
  production: {
    cooldownSec: 3600,
    dropChance: 0.035,      // 3.5% chance to get an item per check
    maxItems: 1,
    pool: 'production',
  },
  // Battle win
  battleWin: {
    dropChance: 0.06,       // 6% drop chance on win
    maxItems: 2,
    pool: 'battle',
  },
  // Battle loss
  battleLoss: {
    dropChance: 0.015,      // 1.5% consolation drop
    maxItems: 1,
    pool: 'battleLoss',
  },
  productionTicket: {
    cooldownSec: 3600,
    dropChance: 0.02,       // 2% chance per hour — ~3 tickets/week
    maxItems: 1,
    pool: 'ticket',
  },
};

// Pools define which items can drop in which context
// and weight multiplier for each pool
const POOL_FILTERS = {
  production: (itemId) => {
    if (itemId === 'attack_ticket') return false;
    const cfg = ITEM_CONFIG[itemId];
    if (!cfg) return false;
    return cfg.seconds <= 3 * 3600;
  },
  battle: (itemId) => {
    return true;
  },
  battleLoss: (itemId) => {
    if (itemId === 'attack_ticket') return false;
    const cfg = ITEM_CONFIG[itemId];
    if (!cfg) return false;
    return cfg.seconds <= 3600;
  },
  ticket: (itemId) => itemId === 'attack_ticket',
};

function buildDropTable(poolName) {
  const filter = POOL_FILTERS[poolName] || (() => true);
  const entries = [];
  let totalWeight = 0;
  for (const [itemId, info] of Object.entries(ITEM_RARITY)) {
    if (!ITEM_CONFIG[itemId]) continue;
    // Oleg 2026-08-10 ("надо добавлять всё в пул"): speed-ups ("ускорения")
    // drop again, but NEVER as scroll items — a boost drop is folded straight
    // into the universal speed-up TIME POOL (see applyDrop), just like domes
    // credit the dome pool. Production ("Добыча") boosts are a different ×2
    // mechanic and stay OUT of the drop table. Common artifacts still drop too.
    if (itemId.startsWith('boost_') && ITEM_CONFIG[itemId]?.subtype === 'production') continue;
    if (!filter(itemId)) continue;
    entries.push({ itemId, weight: info.weight, rarity: info.rarity });
    totalWeight += info.weight;
  }
  return { entries, totalWeight };
}

const DROP_TABLES = {
  production: buildDropTable('production'),
  battle: buildDropTable('battle'),
  battleLoss: buildDropTable('battleLoss'),
  ticket: buildDropTable('ticket'),
};

function rollItem(poolName) {
  const table = DROP_TABLES[poolName];
  if (!table || table.entries.length === 0) return null;
  let roll = Math.random() * table.totalWeight;
  for (const entry of table.entries) {
    roll -= entry.weight;
    if (roll <= 0) return entry.itemId;
  }
  return table.entries[table.entries.length - 1].itemId;
}

/**
 * Roll item drops.
 * @param {'production'|'battleWin'|'battleLoss'} source — drop context
 * @returns {{ itemId: string, rarity: string }[]} — dropped items
 */
function rollDrop(source, dropChanceBonusPct = 0) {
  const cfg = DROP_CONFIG[source];
  if (!cfg) return [];

  const bonusMult = 1 + (dropChanceBonusPct || 0) / 100;
  const effectiveChance = Math.min(0.5, cfg.dropChance * bonusMult);

  const drops = [];
  for (let i = 0; i < cfg.maxItems; i++) {
    if (Math.random() > effectiveChance) continue;
    const itemId = rollItem(cfg.pool);
    if (itemId) {
      drops.push({ itemId, rarity: ITEM_RARITY[itemId]?.rarity || 'common' });
    }
  }
  return drops;
}

/**
 * Apply drop: add items to player inventory and return the list.
 * @param {object} player — player object (mutated)
 * @param {'production'|'battleWin'|'battleLoss'} source
 * @returns {{ itemId: string, rarity: string, name: string, icon: string }[]}
 */
function applyDrop(player, source, dropChanceBonusPct = 0) {
  // Olegka 2026-08-16 («Отключи все эти рандомные выпадания всем»): глобально
  // выключены ВСЕ рандомные выпадания предметов/артефактов (добыча/простой,
  // билеты, победа/поражение в бою, common-артефакты). Ничего не капает никому.
  return [];
  // eslint-disable-next-line no-unreachable
  const result = [];

  // ── Item drops (domes / attack tickets — boosts excluded from the pools) ──
  const drops = rollDrop(source, dropChanceBonusPct);
  if (drops.length > 0) {
    let inv = player.inventory || {};
    for (const drop of drops) {
      const cfg = ITEM_CONFIG[drop.itemId];
      // Owner 2026-08-06: domes are TIME now, not scroll items — a dome drop
      // credits 6h to the dome time pool instead of dropping a dome scroll.
      if (cfg?.type === 'dome') {
        player.domeTimeSec = Math.floor((player.domeTimeSec || 0) + 6 * 3600);
        result.push({ isDomeTime: true, sec: 6 * 3600, rarity: drop.rarity, type: 'dome_time', name: 'Время купола +6ч', icon: '🛡️', color: RARITY_COLORS[drop.rarity] || '#4ac8ff', rarityName: RARITY_NAMES[drop.rarity] || 'Common' });
        continue;
      }
      // Owner 2026-08-10 ("надо добавлять всё в пул"): ordinary speed-up drops
      // credit the universal speed-up TIME POOL by their own `seconds` instead
      // of landing as an inventory scroll. Production boosts never reach here
      // (excluded from the drop table).
      if (cfg?.type === 'boost' && cfg.subtype !== 'production') {
        const sec = cfg.seconds || 0;
        player.speedupTimeSec = Math.floor((player.speedupTimeSec || 0) + sec);
        const label = sec >= 3600 ? `+${+(sec / 3600).toFixed(1)}ч` : `+${Math.round(sec / 60)}м`;
        result.push({ isSpeedupTime: true, sec, rarity: drop.rarity, type: 'speedup_time', name: `Время ускорения ${label}`, icon: '⚡', color: RARITY_COLORS[drop.rarity] || '#d4a0ff', rarityName: RARITY_NAMES[drop.rarity] || 'Common' });
        continue;
      }
      inv = addItems(inv, drop.itemId, 1);
      result.push({
        itemId: drop.itemId,
        rarity: drop.rarity,
        type: cfg?.type || 'consumable',
        name: cfg?.name || drop.itemId,
        icon: cfg?.icon || '❓',
        color: RARITY_COLORS[drop.rarity] || '#b0b0b0',
        rarityName: RARITY_NAMES[drop.rarity] || 'Common',
      });
    }
    player.inventory = inv;
  }

  // ── Common-artifact drops (replace the old speed-up drops) — Oleg 2026-08-04 ──
  // Oleg 2026-08-08: browsing/production drops felt too frequent — cut the
  // artifact drop rate 3× and guarantee ONLY common artifacts ever drop here.
  if (source === 'battleWin' || source === 'battleLoss' || source === 'production') {
    const cfg = DROP_CONFIG[source];
    if (cfg) {
      const bonusMult = 1 + (dropChanceBonusPct || 0) / 100;
      const chance = Math.min(0.5, cfg.dropChance * bonusMult) / 3;
      for (let i = 0; i < (cfg.maxItems || 1); i++) {
        if (Math.random() > chance) continue;
        const art = grantCommonArtifact(player); // common-only by design
        if (art) result.push(art);
      }
    }
  }

  return result;
}

/** Grant one random COMMON artifact to the player's artifactInventory. */
function grantCommonArtifact(player) {
  const kind = pickRandomArtifactKind('common');
  if (!kind) return null;
  const inst = newArtifactInstance(kind, 'battle_drop');
  if (!inst) return null;
  if (!Array.isArray(player.artifactInventory)) player.artifactInventory = [];
  player.artifactInventory.push(inst);
  const cfg = ARTIFACT_CONFIG[kind];
  return {
    isArtifact: true,
    kind,
    instanceId: inst.instanceId,
    rarity: 'common',
    type: 'artifact',
    name: cfg?.name || kind,
    icon: cfg?.icon || '🗡️',
    color: RARITY_COLORS.common,
    rarityName: RARITY_NAMES.common,
  };
}

export {
  ITEM_RARITY,
  RARITY_COLORS,
  RARITY_NAMES,
  DROP_CONFIG,
  rollDrop,
  applyDrop,
};
