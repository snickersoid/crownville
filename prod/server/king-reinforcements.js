import db from './db.js';
import { getReigningKing, canAttackKing } from './king.js';
import { getClanForPlayer } from './clan.js';
import { getPhase, PHASE } from './army-cap.js';

const TROOP_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
const SETTINGS_KEY = 'kingReinforcements';
const CONTRIBUTE_COOLDOWN_SEC = 30;

function getPool() {
  return db.getSetting(SETTINGS_KEY) || {
    clanId: null,
    contributors: {},
    totalTroops: { infantry: 0, archers: 0, cavalry: 0, catapults: 0 },
  };
}

function savePool(pool) {
  db.setSetting(SETTINGS_KEY, pool);
}

// Flat map { playerId -> {infantry, archers, cavalry, catapults} } for
// quick lookups (e.g. army-cap point accounting, without walking the
// whole pool in every request). Returns {} when no pool exists.
export function getReinforcementsByPlayer() {
  const pool = getPool();
  const out = {};
  for (const [pid, entry] of Object.entries(pool.contributors || {})) {
    const t = entry?.troops || {};
    out[String(pid)] = {
      infantry:  Math.max(0, Number(t.infantry  || 0)),
      archers:   Math.max(0, Number(t.archers   || 0)),
      cavalry:   Math.max(0, Number(t.cavalry   || 0)),
      catapults: Math.max(0, Number(t.catapults || 0)),
    };
  }
  return out;
}

export function getKingReinforcementPool() {
  const pool = getPool();
  const totalTroops = pool.totalTroops || { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };
  const totalCount = TROOP_TYPES.reduce((s, t) => s + (totalTroops[t] || 0), 0);

  const contributors = Object.entries(pool.contributors || {}).map(([id, data]) => ({
    telegramId: id,
    playerName: data.playerName,
    troops: data.troops,
    totalTroops: TROOP_TYPES.reduce((s, t) => s + (data.troops[t] || 0), 0),
    contributedAt: data.contributedAt,
  })).sort((a, b) => b.totalTroops - a.totalTroops);

  return { clanId: pool.clanId, totalTroops, totalCount, contributors, contributorCount: contributors.length };
}

export function contributeReinforcements(telegramId, troops) {
  // Once the army cap transition is over, troop locations are locked.
  // Allow withdraws (so players can pull pooled troops back), but no new
  // contributions — the entire war/king mechanic is frozen behind the
  // cap until we redesign post-cap progression. Returns an explicit error
  // code the client can localize.
  if (getPhase() === PHASE.ENFORCED) {
    return { error: 'army_cap_enforced' };
  }

  const king = getReigningKing();
  if (!king) return { error: 'no_king' };

  const attackCheck = canAttackKing('__system__');
  if (attackCheck.reason === 'not_started' || attackCheck.reason === 'king_disabled') {
    return { error: 'king_unavailable' };
  }

  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };

  const clan = getClanForPlayer(telegramId);
  if (!clan || clan.id !== king.clanId) return { error: 'not_king_clan' };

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

  const pool = getPool();
  pool.clanId = king.clanId;
  if (!pool.contributors) pool.contributors = {};
  if (!pool.totalTroops) pool.totalTroops = { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };

  const existing = pool.contributors[telegramId];
  if (existing?.contributedAt) {
    const now = Math.floor(Date.now() / 1000);
    const elapsed = now - existing.contributedAt;
    if (elapsed < CONTRIBUTE_COOLDOWN_SEC) {
      return { error: 'cooldown', remainingSec: CONTRIBUTE_COOLDOWN_SEC - elapsed };
    }
  }
  if (existing) {
    for (const type of TROOP_TYPES) {
      existing.troops[type] = (existing.troops[type] || 0) + sending[type];
      pool.totalTroops[type] = (pool.totalTroops[type] || 0) + sending[type];
    }
    existing.contributedAt = Math.floor(Date.now() / 1000);
  } else {
    pool.contributors[telegramId] = {
      playerName: player.displayName || player.username || 'Player',
      troops: { ...sending },
      contributedAt: Math.floor(Date.now() / 1000),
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
  savePool(pool);

  return { ok: true, sent: sending, totalSend, pool: getKingReinforcementPool() };
}

export function withdrawReinforcements(telegramId) {
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };

  const pool = getPool();
  const contrib = pool.contributors?.[telegramId];
  if (!contrib) return { error: 'no_troops_in_pool' };

  const newTroops = { ...(player.troops || {}) };
  for (const type of TROOP_TYPES) {
    newTroops[type] = (newTroops[type] || 0) + (contrib.troops[type] || 0);
    pool.totalTroops[type] = Math.max(0, (pool.totalTroops[type] || 0) - (contrib.troops[type] || 0));
  }
  delete pool.contributors[telegramId];

  db.updatePlayer(telegramId, { troops: newTroops });
  savePool(pool);

  return { ok: true, returned: contrib.troops, pool: getKingReinforcementPool() };
}

export function distributeDefenseLosses(lossesTotal) {
  const pool = getPool();
  const totalCount = TROOP_TYPES.reduce((s, t) => s + (pool.totalTroops?.[t] || 0), 0);
  if (totalCount === 0) return;

  for (const [id, data] of Object.entries(pool.contributors || {})) {
    const contribCount = TROOP_TYPES.reduce((s, t) => s + (data.troops[t] || 0), 0);
    const ratio = contribCount / totalCount;
    for (const type of TROOP_TYPES) {
      const loss = Math.min(data.troops[type] || 0, Math.round((lossesTotal[type] || 0) * ratio));
      data.troops[type] = Math.max(0, (data.troops[type] || 0) - loss);
      pool.totalTroops[type] = Math.max(0, (pool.totalTroops[type] || 0) - loss);
    }
    const remaining = TROOP_TYPES.reduce((s, t) => s + (data.troops[t] || 0), 0);
    if (remaining === 0) delete pool.contributors[id];
  }
  savePool(pool);
}

export function returnAllReinforcements() {
  const pool = getPool();
  let returned = 0;
  for (const [id, data] of Object.entries(pool.contributors || {})) {
    const player = db.getPlayer(id);
    if (!player) continue;
    const newTroops = { ...(player.troops || {}) };
    for (const type of TROOP_TYPES) {
      newTroops[type] = (newTroops[type] || 0) + (data.troops[type] || 0);
    }
    db.updatePlayer(id, { troops: newTroops });
    returned++;
  }
  clearReinforcementPool();
  console.log(`[king-reinforce] Returned troops to ${returned} contributors`);
  return returned;
}

export function clearReinforcementPool() {
  savePool({
    clanId: null,
    contributors: {},
    totalTroops: { infantry: 0, archers: 0, cavalry: 0, catapults: 0 },
  });
}

export function getPlayerReinforcementTroops(telegramId) {
  const pool = getPool();
  const contrib = pool.contributors?.[telegramId];
  if (!contrib) return null;
  return contrib.troops || null;
}
