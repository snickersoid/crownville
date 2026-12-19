import db from './db.js';
import { getClanForPlayer, getMemberRole } from './clan.js';
import { getReigningKing, getPreviousKingClanId } from './king.js';
import { getArmyPower } from './troops.js';
import { getResearchBonuses } from './research.js';
import { getHeroBonuses, getPlayerHeroBonuses } from './heroes.js';
import { getClanBonuses } from './clan-research.js';
import { getPhase, PHASE } from './army-cap.js';

const TROOP_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
const SIEGE_QUEUE_STALE_SEC = 3600;
const CONTRIBUTE_COOLDOWN_SEC = 30;

function poolKey(clanId) { return `siegePool_${clanId}`; }

function getPool(clanId) {
  return db.getSetting(poolKey(clanId)) || {
    clanId,
    contributors: {},
    totalTroops: { infantry: 0, archers: 0, cavalry: 0, catapults: 0 },
    createdAt: Math.floor(Date.now() / 1000),
  };
}

function savePool(clanId, pool) {
  db.setSetting(poolKey(clanId), pool);
}

function requireClan(telegramId) {
  const player = db.getPlayer(telegramId);
  if (!player?.clanId) return { error: 'no_clan' };
  const clan = db.getClan(player.clanId);
  if (!clan) return { error: 'clan_not_found' };
  const role = getMemberRole(clan, telegramId);
  if (!role) return { error: 'not_in_clan' };
  return { clan, role, player };
}

export function getClanSiegePool(clanId) {
  const pool = getPool(clanId);
  const totalTroops = pool.totalTroops || { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };
  const totalCount = TROOP_TYPES.reduce((s, t) => s + (totalTroops[t] || 0), 0);

  const contributors = Object.entries(pool.contributors || {}).map(([id, data]) => ({
    telegramId: id,
    playerName: data.playerName,
    troops: data.troops,
    totalTroops: TROOP_TYPES.reduce((s, t) => s + (data.troops[t] || 0), 0),
    sentAt: data.sentAt,
  })).sort((a, b) => b.totalTroops - a.totalTroops);

  return { clanId, totalTroops, totalCount, contributors, contributorCount: contributors.length };
}

export function getPlayerPoolTroops(clanId, telegramId) {
  const pool = getPool(clanId);
  const contrib = pool.contributors?.[String(telegramId)];
  return contrib?.troops || null;
}

export function contributeToPool(telegramId, troops) {
  // Mirrors the king-reinforcement gate: once the army cap is ENFORCED,
  // siege pool contributions are locked. Withdraws are still allowed so
  // pooled troops can come back home, but no new troops can be parked
  // here.
  if (getPhase() === PHASE.ENFORCED) {
    return { error: 'army_cap_enforced' };
  }

  const ctx = requireClan(telegramId);
  if (ctx.error) return ctx;

  const { clan, player } = ctx;

  const playerTroops = player.troops || {};

  const sending = {};
  let totalSend = 0;
  for (const type of TROOP_TYPES) {
    const count = Math.max(0, Math.floor(Number(troops[type]) || 0));
    if (count > (playerTroops[type] || 0)) {
      return { error: 'not_enough_troops', type };
    }
    sending[type] = count;
    totalSend += count;
  }
  if (totalSend === 0) return { error: 'no_troops_selected' };

  const pool = getPool(clan.id);
  if (!pool.contributors) pool.contributors = {};
  if (!pool.totalTroops) pool.totalTroops = { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };

  const existing = pool.contributors[telegramId];
  if (existing?.sentAt) {
    const now = Math.floor(Date.now() / 1000);
    const elapsed = now - existing.sentAt;
    if (elapsed < CONTRIBUTE_COOLDOWN_SEC) {
      return { error: 'cooldown', remainingSec: CONTRIBUTE_COOLDOWN_SEC - elapsed };
    }
  }
  if (existing) {
    for (const type of TROOP_TYPES) {
      existing.troops[type] = (existing.troops[type] || 0) + sending[type];
      pool.totalTroops[type] = (pool.totalTroops[type] || 0) + sending[type];
    }
    existing.sentAt = Math.floor(Date.now() / 1000);
  } else {
    pool.contributors[telegramId] = {
      playerName: player.displayName || player.username || 'Player',
      troops: { ...sending },
      sentAt: Math.floor(Date.now() / 1000),
    };
    for (const type of TROOP_TYPES) {
      pool.totalTroops[type] = (pool.totalTroops[type] || 0) + sending[type];
    }
  }

  const newTroops = { ...playerTroops };
  for (const type of TROOP_TYPES) {
    newTroops[type] = Math.max(0, (newTroops[type] || 0) - sending[type]);
  }
  db.updatePlayer(telegramId, { troops: newTroops });
  savePool(clan.id, pool);

  return { ok: true, sent: sending, totalSend, pool: getClanSiegePool(clan.id) };
}

export function withdrawFromPool(telegramId) {
  const ctx = requireClan(telegramId);
  if (ctx.error) return ctx;

  const { clan, player } = ctx;
  const pool = getPool(clan.id);
  const contrib = pool.contributors?.[telegramId];
  if (!contrib) return { error: 'no_troops_in_pool' };

  const newTroops = { ...(player.troops || {}) };
  for (const type of TROOP_TYPES) {
    newTroops[type] = (newTroops[type] || 0) + (contrib.troops[type] || 0);
    pool.totalTroops[type] = Math.max(0, (pool.totalTroops[type] || 0) - (contrib.troops[type] || 0));
  }
  delete pool.contributors[telegramId];

  db.updatePlayer(telegramId, { troops: newTroops });
  savePool(clan.id, pool);

  return { ok: true, returned: contrib.troops, pool: getClanSiegePool(clan.id) };
}

export function canInitiateSiege(telegramId) {
  const ctx = requireClan(telegramId);
  if (ctx.error) return { ok: false, reason: ctx.error };

  const { role, clan } = ctx;
  if (role !== 'leader' && role !== 'r1') {
    return { ok: false, reason: 'only_leader' };
  }

  const king = getReigningKing();
  if (king && king.clanId === clan.id) {
    return { ok: false, reason: 'own_clan_is_king' };
  }

  // Design requirement: the clan that just lost the crown cannot
  // immediately attack the new King until its shield/cooldown clears.
  // Previously this rule lived only in the UI copy (clan.rallyPrevKingClan)
  // and `previousKingClanId` was written on coronation but never read here.
  const prevKingClanId = getPreviousKingClanId();
  if (prevKingClanId && prevKingClanId === clan.id) {
    return { ok: false, reason: 'previous_king_clan_cooldown' };
  }

  return { ok: true, ...ctx };
}

export function distributeLosses(lossesTotal, poolRaw) {
  const totalCount = TROOP_TYPES.reduce((s, t) => s + (poolRaw.totalTroops?.[t] || 0), 0);
  if (totalCount === 0) return {};

  const perContributor = {};
  for (const [id, data] of Object.entries(poolRaw.contributors || {})) {
    const contribCount = TROOP_TYPES.reduce((s, t) => s + (data.troops[t] || 0), 0);
    const ratio = contribCount / totalCount;
    const losses = {};
    for (const type of TROOP_TYPES) {
      losses[type] = Math.min(data.troops[type] || 0, Math.round((lossesTotal[type] || 0) * ratio));
    }
    perContributor[id] = losses;
  }
  return perContributor;
}

export function applySiegeLosses(lossesPerContributor, clanId, { save = true } = {}) {
  const pool = getPool(clanId);
  for (const [id, losses] of Object.entries(lossesPerContributor)) {
    const contrib = pool.contributors[id];
    if (!contrib) continue;
    for (const type of TROOP_TYPES) {
      const loss = losses[type] || 0;
      contrib.troops[type] = Math.max(0, (contrib.troops[type] || 0) - loss);
      pool.totalTroops[type] = Math.max(0, (pool.totalTroops[type] || 0) - loss);
    }
    const remaining = TROOP_TYPES.reduce((s, t) => s + (contrib.troops[t] || 0), 0);
    if (remaining === 0) delete pool.contributors[id];
  }
  if (save) savePool(clanId, pool);
}

export function returnAllTroopsForClan(clanId) {
  const pool = getPool(clanId);
  for (const [id, data] of Object.entries(pool.contributors || {})) {
    const player = db.getPlayer(id);
    if (!player) continue;
    const newTroops = { ...(player.troops || {}) };
    for (const type of TROOP_TYPES) {
      newTroops[type] = (newTroops[type] || 0) + (data.troops[type] || 0);
    }
    db.updatePlayer(id, { troops: newTroops });
  }
  savePool(clanId, {
    clanId,
    contributors: {},
    totalTroops: { infantry: 0, archers: 0, cavalry: 0, catapults: 0 },
    createdAt: Math.floor(Date.now() / 1000),
  });
}

export function getPlayerSiegePoolTroops(telegramId) {
  const clan = getClanForPlayer(telegramId);
  if (!clan) return null;
  const pool = getPool(clan.id);
  const contrib = pool.contributors?.[telegramId];
  if (!contrib) return null;
  return contrib.troops || null;
}

function getClanPoolPower(clanId) {
  const pool = getPool(clanId);
  const troops = pool.totalTroops || {};
  const contributors = Object.entries(pool.contributors || {});
  if (contributors.length === 0) return 0;

  const avgResearch = {};
  const avgHero = {};
  let totalWeight = 0;
  for (const [cid, contrib] of contributors) {
    const cp = db.getPlayer(cid);
    if (!cp) continue;
    const ct = contrib.troops || {};
    const w = TROOP_TYPES.reduce((s, t) => s + (ct[t] || 0), 0) || 1;
    totalWeight += w;
    const cr = getResearchBonuses(cp.research);
    const ch = getPlayerHeroBonuses(cp);
    for (const [k, v] of Object.entries(cr)) avgResearch[k] = (avgResearch[k] || 0) + v * w;
    for (const [k, v] of Object.entries(ch)) avgHero[k] = (avgHero[k] || 0) + v * w;
  }
  if (totalWeight > 0) {
    for (const k of Object.keys(avgResearch)) avgResearch[k] = Math.round(avgResearch[k] / totalWeight);
    for (const k of Object.keys(avgHero)) avgHero[k] = Math.round(avgHero[k] / totalWeight);
  }
  const leaderId = contributors[0]?.[0];
  const clanBonuses = leaderId ? getClanBonuses(leaderId) : {};
  return getArmyPower(troops, avgResearch, avgHero, clanBonuses);
}

export function getSiegeQueue() {
  const queue = db.getSetting('siegeQueue') || [];
  const now = Math.floor(Date.now() / 1000);
  return queue.filter(e => now - e.registeredAt < SIEGE_QUEUE_STALE_SEC);
}

export function registerSiegeQueue(clanId, clanName) {
  const queue = getSiegeQueue();
  const existing = queue.find(e => e.clanId === clanId);
  const power = getClanPoolPower(clanId);
  const now = Math.floor(Date.now() / 1000);

  if (existing) {
    existing.power = power;
    existing.registeredAt = now;
  } else {
    queue.push({ clanId, clanName, power, registeredAt: now });
  }

  queue.sort((a, b) => b.power - a.power);
  db.setSetting('siegeQueue', queue);
  const position = queue.findIndex(e => e.clanId === clanId) + 1;
  return { position, queue: queue.map(e => ({ clanName: e.clanName, power: e.power, position: queue.indexOf(e) + 1 })) };
}

export function removeSiegeQueue(clanId) {
  const queue = getSiegeQueue().filter(e => e.clanId !== clanId);
  db.setSetting('siegeQueue', queue);
}

export function isSiegeQueueTop(clanId) {
  const queue = getSiegeQueue();
  if (queue.length === 0) return true;
  return queue[0].clanId === clanId;
}

function getMarketPrices() {
  const VALID_PAIRS = ['food_gold', 'wood_gold', 'ore_gold', 'gold_ton'];
  const prices = { food: 0, wood: 0, ore: 0, gold: 0 };

  let goldTonPrice = 0;
  for (const pair of VALID_PAIRS) {
    const orders = db.getActiveOrders(pair);
    if (!orders.length) continue;
    const sorted = [...orders].sort((a, b) => a.pricePerUnit - b.pricePerUnit);
    const cheapest = sorted.slice(0, 10);
    const avgPrice = cheapest.reduce((s, o) => s + o.pricePerUnit, 0) / cheapest.length;

    if (pair === 'gold_ton') {
      goldTonPrice = avgPrice;
    } else {
      const resource = pair.split('_')[0];
      prices[resource] = avgPrice;
    }
  }

  if (goldTonPrice > 0) {
    prices.food = prices.food * goldTonPrice;
    prices.wood = prices.wood * goldTonPrice;
    prices.ore = prices.ore * goldTonPrice;
    prices.gold = goldTonPrice;
  }

  return prices;
}

export function calculateROI(troops, treasuryBalance, clanId) {
  const RESOURCE_COSTS = {
    infantry:  { food: 20, wood: 10, ore: 5, gold: 5 },
    archers:   { food: 15, wood: 20, ore: 5, gold: 5 },
    cavalry:   { food: 25, wood: 5, ore: 10, gold: 20 },
    catapults:  { food: 10, wood: 25, ore: 25, gold: 10 },
  };

  const marketPrices = getMarketPrices();

  let totalTroops = 0;
  let resourceCost = { food: 0, wood: 0, ore: 0, gold: 0 };
  let totalTonCost = 0;
  for (const type of TROOP_TYPES) {
    const count = troops[type] || 0;
    totalTroops += count;
    if (RESOURCE_COSTS[type]) {
      for (const r of ['food', 'wood', 'ore', 'gold']) {
        resourceCost[r] += RESOURCE_COSTS[type][r] * count;
        totalTonCost += RESOURCE_COSTS[type][r] * count * (marketPrices[r] || 0);
      }
    }
  }

  const pool = getClanSiegePool(clanId);
  const poolTotal = pool.totalCount + totalTroops;
  const treasuryReward = treasuryBalance * 0.20;

  const estimatedLossPct = poolTotal >= 100000 ? 0.03 : poolTotal >= 70000 ? 0.05 : poolTotal >= 50000 ? 0.10 : 0.20;
  const estimatedLostTroops = Math.round(totalTroops * estimatedLossPct);
  let lostResourceCost = { food: 0, wood: 0, ore: 0, gold: 0 };
  let lostTonCost = 0;
  for (const type of TROOP_TYPES) {
    const lost = Math.round((troops[type] || 0) * estimatedLossPct);
    if (RESOURCE_COSTS[type]) {
      for (const r of ['food', 'wood', 'ore', 'gold']) {
        lostResourceCost[r] += RESOURCE_COSTS[type][r] * lost;
        lostTonCost += RESOURCE_COSTS[type][r] * lost * (marketPrices[r] || 0);
      }
    }
  }

  const winChance = poolTotal >= 100000 ? 90 : poolTotal >= 70000 ? 60 : poolTotal >= 50000 ? 30 : 5;

  return {
    totalTroops,
    poolTotal,
    treasuryReward: +treasuryReward.toFixed(2),
    clanReward: +treasuryReward.toFixed(2),
    resourceCost,
    totalTonCost: +totalTonCost.toFixed(2),
    estimatedLossPct: +(estimatedLossPct * 100).toFixed(1),
    estimatedLostTroops,
    lostResourceCost,
    lostTonCost: +lostTonCost.toFixed(2),
    winChance,
    marketPrices,
    profitable: treasuryReward > lostTonCost,
  };
}
