import db from './db.js';
import { addItems, ITEM_CONFIG } from './items.js';
import { activateAccount } from './demo.js';
import { collectCompletedNewbieQuestRewards } from './quests.js';

// Owner/Olegka 2026-08-07: dome & speed-up scrolls no longer live in inventory —
// the Warehouse "Boosts" tab now shows ONLY the two time pools (⚡ speed-up +
// 🛡️ dome). So any dome/boost item a pack or daily reward would grant must be
// folded straight into the pools (dome → domeTimeSec, every acceleration →
// speedupTimeSec) using the item's own `seconds`; otherwise the item lands in
// inventory and is invisible/unusable. Everything else (tickets, materials, …)
// still goes to inventory. Mutates nothing; returns the pool seconds to add plus
// the (possibly updated) inventory. Mirrors shop.js grantOrPool.
function grantPackItem(inv, itemId, qty) {
  const cfg = ITEM_CONFIG[itemId];
  if (cfg && cfg.seconds > 0) {
    if (cfg.type === 'dome') return { speedupSec: 0, domeSec: cfg.seconds * qty, inv };
    if (cfg.type === 'boost') return { speedupSec: cfg.seconds * qty, domeSec: 0, inv };
  }
  return { speedupSec: 0, domeSec: 0, inv: addItems(inv, itemId, qty) };
}

const PACK_CONFIG = {

  // ═══════════════════════════════════════════════════
  // 🏠 Starter Packs (one-time, immediate delivery)
  // ═══════════════════════════════════════════════════

  starter: {
    id: 'starter',
    name: 'Starter',
    icon: '/uploads/pack_starter.png',
    price: 1,
    discountPrice: 1,
    order: 1,
    launchPack: false,   // 11.12.2026: снят с продажи (заменён «Городком» 0.5 TON)
    shopPack: false,
    repeatable: true,
    packType: 'starter',
    category: 'starter',
    buildings: [
      { type: 'townhall', level: 1 },
      { type: 'hut', level: 1 },
      { type: 'market', level: 1 },
      { type: 'herohouse', level: 1 },
    ],
    // 2026-08-14 (noob-onboarding audit): raised so a paying starter (2 TON)
    // can immediately bootstrap wood/ore production — build a Sawmill (2500 wood)
    // and Mine (3500 wood / 2100 ore) via the free resource path. The old seed
    // (1200 wood / 800 ore) left even a PAYING new player unable to build a
    // sawmill, which was a hard retention/refund risk. Values stay strictly
    // above the demo seed so paying remains a clear upgrade.
    resources: { gold: 5000, food: 12000, wood: 6000, ore: 4000 },
    heroes: { hero_food: 1 },
    troops: {},
    items: { dome_4h: 2, boost_all_5m: 3, boost_construction_10m: 2 },
    specialEffects: {},
  },

  village: {
    id: 'village',
    name: 'Village',
    icon: '/uploads/pack_village.png',
    price: 3.5,
    order: 2,
    shopPack: false,   // 11.12.2026: заменён паками «готовый город»
    repeatable: true,
    packType: 'starter',
    category: 'starter',
    buildings: [
      { type: 'townhall', level: 1 },
      { type: 'hut', level: 1 },
      { type: 'market', level: 1 },
      { type: 'herohouse', level: 1 },
      { type: 'mill', level: 1 },
      { type: 'sawmill', level: 1 },
    ],
    resources: { gold: 2000, food: 8000, wood: 5000, ore: 3000 },
    heroes: { hero_food: 1 },
    troops: {},
    items: { dome_8h: 3, boost_all_15m: 3, boost_construction_30m: 3 },
    specialEffects: {},
  },

  kingdom: {
    id: 'kingdom',
    name: 'Kingdom',
    icon: '/uploads/pack_kingdom.png',
    price: 7.5,
    order: 3,
    shopPack: false,   // 11.12.2026: заменён паками «готовый город»
    repeatable: true,
    packType: 'starter',
    category: 'starter',
    buildings: [
      { type: 'townhall', level: 2 },
      { type: 'hut', level: 2 },
      { type: 'market', level: 1 },
      { type: 'herohouse', level: 1 },
      { type: 'mill', level: 1 },
      { type: 'sawmill', level: 1 },
      { type: 'mine', level: 1 },
      { type: 'warehouse', level: 1 },
    ],
    resources: { gold: 8000, food: 25000, wood: 15000, ore: 10000 },
    heroes: { hero_food: 1 },
    troops: { infantry: 50 },
    items: { dome_24h: 2, boost_all_1h: 3, boost_construction_1h: 3 },
    specialEffects: {},
  },

  // Пак «готовый город» (Олег 11.12.2026): один на аккаунт, только за TON (выручка — в ликвидность токена).
  city_town: {
    id: 'city_town',
    name: 'Town',
    icon: '/uploads/pack_village.png',
    price: 0.5,
    order: 2,
    shopPack: true,
    repeatable: false,
    tonOnly: true,
    packType: 'starter',
    category: 'starter',
    buildings: [
      { type: 'townhall', level: 3 },
      { type: 'hut', level: 2 },
      { type: 'market', level: 1 },
      { type: 'herohouse', level: 1 },
      { type: 'mill', level: 1 },
      { type: 'sawmill', level: 1 },
      { type: 'forge', level: 1 },
      { type: 'warehouse', level: 1 },
    ],
    resources: { gold: 10000, food: 20000, wood: 8000, ore: 4000 },
    heroes: { hero_food: 1 },
    troops: {},
    items: { dome_24h: 1, boost_construction_1h: 1 },
    specialEffects: {},
  },

  // Пак «готовый город» (Олег 11.12.2026): один на аккаунт, только за TON (выручка — в ликвидность токена).
  city_fortress: {
    id: 'city_fortress',
    name: 'Fortress',
    icon: '/uploads/pack_kingdom.png',
    price: 1.5,
    order: 3,
    shopPack: true,
    repeatable: false,
    tonOnly: true,
    packType: 'starter',
    category: 'starter',
    buildings: [
      { type: 'townhall', level: 4 },
      { type: 'hut', level: 3 },
      { type: 'market', level: 2 },
      { type: 'herohouse', level: 1 },
      { type: 'mill', level: 2 },
      { type: 'sawmill', level: 2 },
      { type: 'forge', level: 2 },
      { type: 'warehouse', level: 2 },
      { type: 'mine', level: 1 },
      { type: 'infantry', level: 1 },
    ],
    resources: { gold: 30000, food: 60000, wood: 20000, ore: 10000 },
    heroes: { hero_food: 1 },
    troops: {},
    items: { dome_24h: 2, boost_construction_1h: 2 },
    specialEffects: {},
  },

  // Пак «готовый город» (Олег 11.12.2026): один на аккаунт, только за TON (выручка — в ликвидность токена).
  city_realm: {
    id: 'city_realm',
    name: 'Realm',
    icon: '/uploads/pack_empire.png',
    price: 5,
    order: 4,
    shopPack: true,
    repeatable: false,
    tonOnly: true,
    packType: 'starter',
    category: 'starter',
    buildings: [
      { type: 'townhall', level: 5 },
      { type: 'hut', level: 4 },
      { type: 'market', level: 3 },
      { type: 'herohouse', level: 1 },
      { type: 'mill', level: 3 },
      { type: 'sawmill', level: 3 },
      { type: 'forge', level: 3 },
      { type: 'warehouse', level: 3 },
      { type: 'mine', level: 2 },
      { type: 'infantry', level: 2 },
      { type: 'archers', level: 1 },
    ],
    resources: { gold: 80000, food: 150000, wood: 50000, ore: 25000 },
    heroes: { hero_food: 1 },
    troops: {},
    items: { dome_24h: 3, boost_construction_1h: 3, boost_all_1h: 2 },
    specialEffects: {},
  },

  empire: {
    id: 'empire',
    name: 'Empire',
    icon: '/uploads/pack_empire.png',
    price: 15,
    order: 4,
    shopPack: true,
    repeatable: true,
    packType: 'starter',
    category: 'starter',
    buildings: [
      { type: 'townhall', level: 3 },
      { type: 'hut', level: 2, count: 2 },
      { type: 'market', level: 1 },
      { type: 'herohouse', level: 1 },
      { type: 'mill', level: 1 },
      { type: 'sawmill', level: 1 },
      { type: 'mine', level: 1 },
      { type: 'warehouse', level: 1 },
      { type: 'infantry', level: 1 },
      { type: 'archers', level: 1 },
    ],
    resources: { gold: 20000, food: 60000, wood: 35000, ore: 20000 },
    heroes: { hero_food: 1 },
    troops: { infantry: 150, archers: 70 },
    items: { dome_3d: 1, dome_24h: 2, boost_all_3h: 5, boost_construction_3h: 3 },
    specialEffects: {},
  },

  dynasty: {
    id: 'dynasty',
    name: 'Dynasty',
    icon: '/uploads/pack_dynasty.png',
    price: 25,
    order: 5,
    shopPack: true,
    repeatable: true,
    packType: 'starter',
    category: 'starter',
    buildings: [
      { type: 'townhall', level: 4 },
      { type: 'hut', level: 2, count: 3 },
      { type: 'market', level: 1 },
      { type: 'herohouse', level: 1 },
      { type: 'mill', level: 1 },
      { type: 'sawmill', level: 1 },
      { type: 'mine', level: 1 },
      { type: 'warehouse', level: 1 },
      { type: 'infantry', level: 1 },
      { type: 'archers', level: 1 },
      { type: 'laboratory', level: 1 },
      { type: 'fortress', level: 1 },
    ],
    resources: { gold: 50000, food: 150000, wood: 80000, ore: 50000 },
    heroes: { hero_food: 1 },
    troops: { infantry: 300, archers: 150, cavalry: 50 },
    items: { dome_7d: 1, dome_24h: 3, boost_all_5h: 5, boost_construction_3h: 5 },
    specialEffects: {},
  },

  // ═══════════════════════════════════════════════════
  // 🌾 Resource Packs (subscription — daily delivery)
  // ═══════════════════════════════════════════════════

  seed: {
    id: 'seed',
    name: 'Seed',
    icon: '/uploads/pack_seed.png',
    price: 0.5,
    order: 10,
    shopPack: true,
    packType: 'subscription',
    category: 'resource',
    repeatable: true,
    durationDays: 1,
    dailyRewards: {
      resources: { gold: 300, food: 500, wood: 300, ore: 200 },
    },
  },

  sprout: {
    id: 'sprout',
    name: 'Sprout',
    icon: '/uploads/pack_sprout.png',
    price: 2.5,
    order: 11,
    shopPack: true,
    packType: 'subscription',
    category: 'resource',
    repeatable: true,
    durationDays: 5,
    dailyRewards: {
      resources: { gold: 600, food: 1000, wood: 600, ore: 400 },
    },
  },

  harvest: {
    id: 'harvest',
    name: 'Harvest',
    icon: '/uploads/pack_harvest.png',
    price: 6,
    order: 12,
    shopPack: true,
    packType: 'subscription',
    category: 'resource',
    repeatable: true,
    durationDays: 10,
    dailyRewards: {
      resources: { gold: 1000, food: 1600, wood: 1000, ore: 700 },
    },
  },

  bloom: {
    id: 'bloom',
    name: 'Bloom',
    icon: '/uploads/pack_bloom.png',
    price: 12.5,
    order: 13,
    shopPack: true,
    packType: 'subscription',
    category: 'resource',
    repeatable: true,
    durationDays: 20,
    dailyRewards: {
      resources: { gold: 1500, food: 2400, wood: 1500, ore: 1000 },
    },
  },

  cornucopia: {
    id: 'cornucopia',
    name: 'Cornucopia',
    icon: '/uploads/pack_cornucopia.png',
    price: 25,
    order: 14,
    shopPack: true,
    packType: 'subscription',
    category: 'resource',
    repeatable: true,
    durationDays: 30,
    dailyRewards: {
      resources: { gold: 2500, food: 4000, wood: 2500, ore: 1700 },
    },
  },

  // ═══════════════════════════════════════════════════
  // ⚔️ Battle Packs (subscription — daily delivery)
  // ═══════════════════════════════════════════════════

  skirmish: {
    id: 'skirmish',
    name: 'Skirmish',
    icon: '/uploads/pack_skirmish.png',
    price: 0.5,
    order: 20,
    shopPack: true,
    packType: 'subscription',
    category: 'battle',
    repeatable: true,
    durationDays: 1,
    dailyRewards: {
      // Олег 2026-08-22: тикеты/тренировка ×10; купола ×2 и теперь СПЕЦ-купола
      // (dome_hard_*) — активируются на заявленные часы, непробиваемы даже мечом.
      items: { dome_hard_4h: 2, attack_ticket: 20, scout_ticket: 30 },
    },
  },

  raid: {
    id: 'raid',
    name: 'Raid',
    icon: '/uploads/pack_raid.png',
    price: 2.5,
    order: 21,
    shopPack: true,
    packType: 'subscription',
    category: 'battle',
    repeatable: true,
    durationDays: 5,
    dailyRewards: {
      items: { dome_hard_4h: 2, attack_ticket: 30, scout_ticket: 40, boost_training_15m: 10 },
    },
  },

  siege: {
    id: 'siege',
    name: 'Siege',
    icon: '/uploads/pack_siege.png',
    price: 6,
    order: 22,
    shopPack: true,
    packType: 'subscription',
    category: 'battle',
    repeatable: true,
    durationDays: 10,
    dailyRewards: {
      items: { dome_hard_8h: 2, attack_ticket: 30, scout_ticket: 50, boost_training_30m: 10 },
    },
  },

  conquest: {
    id: 'conquest',
    name: 'Conquest',
    icon: '/uploads/pack_conquest.png',
    price: 12.5,
    order: 23,
    shopPack: true,
    packType: 'subscription',
    category: 'battle',
    repeatable: true,
    durationDays: 20,
    dailyRewards: {
      items: { dome_hard_24h: 2, attack_ticket: 40, scout_ticket: 50, boost_training_1h: 10 },
    },
  },

  fortress_pack: {
    id: 'fortress_pack',
    name: 'Fortress',
    icon: '/uploads/pack_fortress.png',
    price: 25,
    order: 24,
    shopPack: true,
    packType: 'subscription',
    category: 'battle',
    repeatable: true,
    durationDays: 30,
    dailyRewards: {
      items: { dome_hard_24h: 2, dome_hard_8h: 2, attack_ticket: 50, scout_ticket: 70, boost_training_3h: 10 },
    },
  },
};

// ═══════════════════════════════════════════════════
// Helper functions
// ═══════════════════════════════════════════════════

function isEarlyPlayer(player) {
  return !!player.earlyPlayer;
}

function hasStarterDiscount(player) {
  return isEarlyPlayer(player) || !!player.ambassadorReferred;
}

function getPackPrice(packId, player) {
  const pack = PACK_CONFIG[packId];
  if (!pack) return null;
  if (packId === 'starter' && pack.discountPrice != null) {
    return pack.discountPrice;
  }
  return pack.price;
}

// ═══════════════════════════════════════════════════
// Starter pack application (immediate delivery)
// ═══════════════════════════════════════════════════

function applyPack(player, packId) {
  const pack = PACK_CONFIG[packId];
  if (!pack) throw new Error('Unknown pack');

  if (pack.packType === 'subscription') {
    return purchaseSubscription(player, packId);
  }

  const telegramId = player.id || player.telegramId;
  const buildings = db.getPlayerBuildings(telegramId);
  const now = Math.floor(Date.now() / 1000);

  // Auto-apply starter buildings + hero if player has no townhall yet
  if (packId !== 'starter') {
    const hasTownhall = buildings.some(b => b.type === 'townhall');
    if (!hasTownhall) {
      const starter = PACK_CONFIG.starter;
      for (const bDef of starter.buildings) {
        const cnt = bDef.count || 1;
        const existing = db.getPlayerBuildings(telegramId).filter(b => b.type === bDef.type);
        for (let i = 0; i < cnt; i++) {
          if (!existing[i]) {
            const usedPos = new Set(db.getPlayerBuildings(telegramId).map(b => b.position));
            let pos = 0;
            while (usedPos.has(pos)) pos++;
            const ov = {};
            if (bDef.level > 1) ov.level = bDef.level;
            db.addBuilding(telegramId, bDef.type, pos, ov);
          }
        }
      }
      if (starter.heroes) {
        const heroes = { ...(player.heroes || {}) };
        for (const [heroId, level] of Object.entries(starter.heroes)) {
          if (!heroes[heroId]) {
            heroes[heroId] = { level, upgrading: false, finishAt: null, startedAt: null };
          }
        }
        player.heroes = heroes;
      }
    }
  }

  // 1. Apply buildings with compensation for existing ones
  const COMPENSATION_RATES = { gold: 288, food: 360, wood: 240, ore: 192 };
  const compensation = { gold: 0, food: 0, wood: 0, ore: 0 };
  const freshBuildings = db.getPlayerBuildings(telegramId);
  for (const bDef of (pack.buildings || [])) {
    const count = bDef.count || 1;
    const existing = freshBuildings.filter(b => b.type === bDef.type);

    for (let i = 0; i < count; i++) {
      const target = existing[i];
      if (target) {
        if ((target.level || 1) < bDef.level) {
          db.updateBuilding(target.id, {
            level: bDef.level,
            upgradingTo: null,
            upgradeStartedAt: null,
            upgradeFinishAt: null,
          });
        } else if (pack.shopPack && (target.level || 1) >= bDef.level) {
          const lvl = bDef.level;
          const compDays = [0, 0, 1, 3, 7, 14][Math.min(lvl, 5)];
          for (const r of Object.keys(compensation)) {
            compensation[r] += Math.round(COMPENSATION_RATES[r] * compDays * 0.5);
          }
        }
      } else {
        const usedPositions = new Set(
          db.getPlayerBuildings(telegramId).map(b => b.position)
        );
        let position = 0;
        while (usedPositions.has(position)) position++;
        const overrides = {};
        if (bDef.level > 1) overrides.level = bDef.level;
        db.addBuilding(telegramId, bDef.type, position, overrides);
      }
    }
  }

  // 2. Apply resources + building compensation
  const newResources = { ...player.resources };
  for (const [res, amount] of Object.entries(pack.resources || {})) {
    newResources[res] = +((newResources[res] || 0) + amount).toFixed(1);
  }
  for (const [res, amount] of Object.entries(compensation)) {
    if (amount > 0) newResources[res] = +((newResources[res] || 0) + amount).toFixed(1);
  }

  // 3. Apply inventory items (dome/boost scrolls fold into the time pools)
  let inv = { ...(player.inventory || {}) };
  let packSpeedupSec = 0, packDomeSec = 0;
  for (const [itemId, qty] of Object.entries(pack.items || {})) {
    const g = grantPackItem(inv, itemId, qty);
    inv = g.inv; packSpeedupSec += g.speedupSec; packDomeSec += g.domeSec;
  }

  // 4. Apply troops
  if (pack.troops && Object.keys(pack.troops).length > 0) {
    const troops = { ...(player.troops || { infantry: 0, archers: 0, cavalry: 0, catapults: 0 }) };
    for (const [type, count] of Object.entries(pack.troops)) {
      troops[type] = (troops[type] || 0) + count;
    }
    player.troops = troops;
  }

  // 5. Apply heroes
  if (pack.heroes && Object.keys(pack.heroes).length > 0) {
    const heroes = { ...(player.heroes || {}) };
    for (const [heroId, level] of Object.entries(pack.heroes)) {
      if (!heroes[heroId]) {
        heroes[heroId] = { level, upgrading: false, finishAt: null, startedAt: null };
      } else if ((heroes[heroId].level || 0) < level) {
        heroes[heroId].level = level;
      }
    }
    player.heroes = heroes;
  }

  // 6. Apply special effects
  const updates = {
    resources: newResources,
    inventory: inv,
    ...(packSpeedupSec > 0 ? { speedupTimeSec: Math.floor((player.speedupTimeSec || 0) + packSpeedupSec) } : {}),
    ...(packDomeSec > 0 ? { domeTimeSec: Math.floor((player.domeTimeSec || 0) + packDomeSec) } : {}),
    ...(pack.troops && Object.keys(pack.troops).length > 0 ? { troops: player.troops } : {}),
    ...(pack.heroes && Object.keys(pack.heroes).length > 0 ? { heroes: player.heroes } : {}),
  };

  if (pack.specialEffects?.productionBoost) {
    const { multiplier, durationSec } = pack.specialEffects.productionBoost;
    const current = player.productionBoost;
    if (current && current.expiresAt > now) {
      updates.productionBoost = {
        multiplier: current.multiplier || multiplier,
        expiresAt: current.expiresAt + durationSec,
      };
    } else {
      updates.productionBoost = { multiplier, expiresAt: now + durationSec };
    }
  }

  const purchased = { ...(player.purchasedPacks || {}) };
  purchased[packId] = now;
  updates.purchasedPacks = purchased;

  // Demo activation: any starter-tier purchase converts a demo account into
  // a regular account. Clears the gating flag so subsequent server guards
  // stop denying market/clan/withdraw/etc actions for this player.
  if (player.demo) {
    updates.demo = false;
    activateAccount(player);
  }

  // Пак мог поднять Ратушу ≥4 и вывести игрока из newbie-окна — награды
  // выполненных, но ещё не забранных квестов новичка иначе «зависнут» как
  // выполненные, но не eligible. Выдаём их сразу, в ту же запись (Олег 13.12.2026).
  const questBuildings = db.getPlayerBuildings(telegramId);
  const questGrant = collectCompletedNewbieQuestRewards(
    player,
    questBuildings,
    updates.resources,
    player.questsClaimed,
  );
  if (questGrant.granted.length) {
    updates.resources = questGrant.resources;
    updates.questsClaimed = questGrant.claimed;
  }

  db.updatePlayer(telegramId, updates);
  return updates;
}

// ═══════════════════════════════════════════════════
// Subscription pack purchase + daily delivery
// ═══════════════════════════════════════════════════

function purchaseSubscription(player, packId) {
  const pack = PACK_CONFIG[packId];
  if (!pack || pack.packType !== 'subscription') throw new Error('Not a subscription pack');

  const telegramId = player.id || player.telegramId;
  const now = Math.floor(Date.now() / 1000);

  const subs = [...(player.activeSubscriptions || [])];
  subs.push({
    packId,
    startedAt: now,
    durationDays: pack.durationDays,
    deliveredDays: 0,
  });

  const purchased = { ...(player.purchasedPacks || {}) };
  purchased[packId] = now;

  db.updatePlayer(telegramId, {
    activeSubscriptions: subs,
    purchasedPacks: purchased,
  });
  player.activeSubscriptions = subs;
  player.purchasedPacks = purchased;

  // Immediately deliver first day
  return deliverPendingSubscriptions(player);
}

function deliverPendingSubscriptions(player) {
  const subs = player.activeSubscriptions || [];
  if (!subs.length) return null;

  const now = Math.floor(Date.now() / 1000);
  const delivered = [];
  const totalResources = {};
  const totalItems = {};

  for (const sub of subs) {
    const pack = PACK_CONFIG[sub.packId];
    if (!pack?.dailyRewards) continue;

    const daysSinceStart = Math.floor((now - sub.startedAt) / 86400) + 1;
    const totalDays = Math.min(daysSinceStart, sub.durationDays);
    const pending = totalDays - (sub.deliveredDays || 0);

    if (pending <= 0) continue;

    const rewards = pack.dailyRewards;
    if (rewards.resources) {
      for (const [r, v] of Object.entries(rewards.resources)) {
        totalResources[r] = (totalResources[r] || 0) + v * pending;
      }
    }
    if (rewards.items) {
      for (const [id, qty] of Object.entries(rewards.items)) {
        totalItems[id] = (totalItems[id] || 0) + qty * pending;
      }
    }

    sub.deliveredDays = totalDays;
    delivered.push({ packId: sub.packId, days: pending, icon: pack.icon, name: pack.name });
  }

  if (delivered.length === 0) return null;

  // Clean up fully-delivered expired subs
  const activeSubs = subs.filter(s => {
    const elapsed = Math.floor((now - s.startedAt) / 86400) + 1;
    return elapsed <= s.durationDays || s.deliveredDays < s.durationDays;
  });

  const telegramId = player.id || player.telegramId;
  const newResources = { ...player.resources };
  for (const [r, v] of Object.entries(totalResources)) {
    newResources[r] = +((newResources[r] || 0) + v).toFixed(1);
  }

  let inv = { ...(player.inventory || {}) };
  let dailySpeedupSec = 0, dailyDomeSec = 0;
  for (const [id, qty] of Object.entries(totalItems)) {
    const g = grantPackItem(inv, id, qty);
    inv = g.inv; dailySpeedupSec += g.speedupSec; dailyDomeSec += g.domeSec;
  }

  const updates = {
    resources: newResources,
    inventory: inv,
    activeSubscriptions: activeSubs,
    ...(dailySpeedupSec > 0 ? { speedupTimeSec: Math.floor((player.speedupTimeSec || 0) + dailySpeedupSec) } : {}),
    ...(dailyDomeSec > 0 ? { domeTimeSec: Math.floor((player.domeTimeSec || 0) + dailyDomeSec) } : {}),
  };

  db.updatePlayer(telegramId, updates);
  player.resources = newResources;
  player.inventory = inv;
  player.activeSubscriptions = activeSubs;
  if (updates.speedupTimeSec != null) player.speedupTimeSec = updates.speedupTimeSec;
  if (updates.domeTimeSec != null) player.domeTimeSec = updates.domeTimeSec;

  return { delivered, resources: totalResources, items: totalItems };
}

// ═══════════════════════════════════════════════════
// Client data
// ═══════════════════════════════════════════════════

function getPacksForClient(player) {
  const purchased = player.purchasedPacks || {};
  const discount = hasStarterDiscount(player);
  const subs = player.activeSubscriptions || [];
  const now = Math.floor(Date.now() / 1000);

  const telegramId = player.id || player.telegramId;
  const playerBuildings = db.getPlayerBuildings(telegramId);

  const mapPack = (pack) => {
    const activeSub = subs.find(s => {
      if (s.packId !== pack.id) return false;
      const elapsed = Math.floor((now - s.startedAt) / 86400) + 1;
      return elapsed <= s.durationDays;
    });

    let starterOverlap = null;
    if (pack.packType === 'starter' && pack.buildings?.length && playerBuildings.length > 0) {
      const totalPackBuildings = (pack.buildings || []).reduce((s, b) => s + (b.count || 1), 0);
      let owned = 0;
      for (const bDef of pack.buildings) {
        const cnt = bDef.count || 1;
        const matching = playerBuildings.filter(b => b.type === bDef.type && (b.level || 1) >= bDef.level);
        owned += Math.min(matching.length, cnt);
      }
      if (owned > 0) {
        starterOverlap = { owned, total: totalPackBuildings, allOwned: owned >= totalPackBuildings };
      }
    }

    return {
      id: pack.id,
      name: pack.name,
      icon: pack.icon,
      price: pack.price,
      discountPrice: pack.id === 'starter' && discount ? pack.discountPrice : null,
      buildings: pack.buildings || [],
      resources: pack.resources || {},
      troops: pack.troops || {},
      items: pack.items || {},
      specialEffects: pack.specialEffects || {},
      dailyRewards: pack.dailyRewards || null,
      durationDays: pack.durationDays || 0,
      purchased: !!purchased[pack.id],
      purchasedAt: purchased[pack.id] || null,
      repeatable: !!pack.repeatable,
      launchPack: !!pack.launchPack,
      tonOnly: !!pack.tonOnly,   // 11.12: только за TON
      packType: pack.packType || 'starter',
      category: pack.category || 'other',
      starterOverlap,
      activeSub: activeSub ? {
        startedAt: activeSub.startedAt,
        durationDays: activeSub.durationDays,
        deliveredDays: activeSub.deliveredDays,
        daysLeft: Math.max(0, activeSub.durationDays - Math.floor((now - activeSub.startedAt) / 86400) - 1),
      } : null,
      earlyPlayer: discount,
      ambassadorReferred: !!player.ambassadorReferred,
    };
  };

  const earlyPacks = [];

  const launchPacks = Object.values(PACK_CONFIG)
    .filter(p => p.launchPack)
    .sort((a, b) => a.order - b.order)
    .map(mapPack);

  const shopPacks = Object.values(PACK_CONFIG)
    .filter(p => p.shopPack)
    .sort((a, b) => a.order - b.order)
    .map(mapPack);

  return { earlyPacks, launchPacks, shopPacks };
}

export {
  PACK_CONFIG,
  getPackPrice,
  applyPack,
  purchaseSubscription,
  deliverPendingSubscriptions,
  getPacksForClient,
  isEarlyPlayer,
};
