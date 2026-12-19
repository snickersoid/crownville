// Clan war — M5 of the beta roadmap.
//
// State machine (persisted in `settings.clanWar`):
//
//   { season: number,
//     startAt: unix,
//     endAt: unix,
//     entries: { [clanId]: { points, lastContributionAt, members: [..ids] } },
//     winners: [ { clanId, rank, rewardBps } ],
//     status: 'idle' | 'running' | 'closed' }
//
// Points are accumulated from:
//   - successful king battles ("contribution" mode, proportional to
//     reinforcements sent), via awardKingBattleContribution()
//   - successful PvP wins (stubbed — can be wired to the battle resolver
//     later)
//
// King battle prize distribution hook:
//   After the king distributes rewards, CALL `distributeKingPrize(totalPrize,
//   contributors)`. This module takes 10% off the top and queues it for
//   the top clans based on their points. The remaining 90% flows to
//   contributors as usual.
//
// Everything is behind CLAN_WAR_ENABLED so prod stays untouched.

import db from './db.js';

const SETTINGS_KEY = 'clanWar';
const SEASON_DURATION_SEC = 7 * 24 * 3600; // 7 days
// Top 3 clans split the 10% king-battle bonus: 50% / 30% / 20%.
const REWARD_BPS = [5000, 3000, 2000];

// ── Flags ────────────────────────────────────────────────────────────────

export function isClanWarEnabled() {
  const v = String(process.env.CLAN_WAR_ENABLED ?? 'false').toLowerCase();
  return v === 'true' || v === '1';
}

export function getKingBonusShareBps() {
  // Default: 10% (1000 bps) of the king prize flows into clan war pool.
  const v = Number(process.env.CLAN_WAR_KING_BONUS_BPS);
  if (!Number.isFinite(v) || v < 0 || v > 5000) return 1000;
  return Math.floor(v);
}

// ── State storage ────────────────────────────────────────────────────────

function emptyState() {
  return {
    season: 1,
    startAt: 0,
    endAt: 0,
    entries: {},
    winners: [],
    status: 'idle',
    pendingKingBonus: 0, // tons accumulated for winner split
  };
}

function loadState() {
  const raw = db.getSetting(SETTINGS_KEY);
  if (!raw) return emptyState();
  const s = typeof raw === 'string' ? JSON.parse(raw) : raw;
  return {
    season: Number(s.season || 1),
    startAt: Number(s.startAt || 0),
    endAt: Number(s.endAt || 0),
    entries: s.entries || {},
    winners: s.winners || [],
    status: s.status || 'idle',
    pendingKingBonus: Number(s.pendingKingBonus || 0),
  };
}

function saveState(s) {
  db.setSetting(SETTINGS_KEY, s);
}

// ── Season control ───────────────────────────────────────────────────────

export function startSeason() {
  const now = Math.floor(Date.now() / 1000);
  const s = loadState();
  const prev = s.season || 1;
  const next = {
    ...emptyState(),
    season: s.status === 'closed' ? prev + 1 : prev,
    startAt: now,
    endAt: now + SEASON_DURATION_SEC,
    status: 'running',
  };
  saveState(next);
  return next;
}

export function closeSeason() {
  const s = loadState();
  if (s.status !== 'running') return s;

  const ranked = Object.entries(s.entries)
    .map(([clanId, e]) => ({ clanId, points: Number(e.points || 0) }))
    .sort((a, b) => b.points - a.points)
    .slice(0, REWARD_BPS.length);

  const winners = ranked.map((r, idx) => ({
    clanId: r.clanId,
    rank: idx + 1,
    points: r.points,
    rewardBps: REWARD_BPS[idx],
  }));

  const pool = Number(s.pendingKingBonus || 0);
  const paid = {};
  for (const w of winners) {
    const share = +(pool * (w.rewardBps / 10000)).toFixed(4);
    if (share <= 0) continue;
    const clan = db.getClan(w.clanId);
    if (!clan) continue;
    clan.treasury = clan.treasury || { tons: 0, food: 0, gold: 0, wood: 0, ore: 0 };
    clan.treasury.tons = +(Number(clan.treasury.tons || 0) + share).toFixed(4);
    clan.warHistory = clan.warHistory || [];
    clan.warHistory.push({
      season: s.season,
      rank: w.rank,
      points: w.points,
      tonReward: share,
      closedAt: Math.floor(Date.now() / 1000),
    });
    db.saveClan(clan);
    paid[w.clanId] = share;
  }

  const next = { ...s, status: 'closed', winners, pendingKingBonus: 0, paid };
  saveState(next);
  return next;
}

// ── Auto-season: if current season is expired, close and start a new one.
// Cheap to call; the server route hits this on every state read.

export function tickSeasonIfDue() {
  if (!isClanWarEnabled()) return null;
  const now = Math.floor(Date.now() / 1000);
  let s = loadState();
  if (s.status === 'idle') {
    s = startSeason();
    return s;
  }
  if (s.status === 'running' && now >= s.endAt) {
    closeSeason();
    return startSeason();
  }
  return s;
}

// ── Points ───────────────────────────────────────────────────────────────

function getPlayerClanId(telegramId) {
  const p = db.getPlayer(telegramId);
  return p?.clanId || null;
}

export function addClanPoints(clanId, points, meta = {}) {
  if (!isClanWarEnabled()) return null;
  if (!clanId || !points) return null;
  const s = loadState();
  if (s.status !== 'running') return null;

  const entry = s.entries[clanId] || { points: 0, lastContributionAt: 0, members: [] };
  entry.points = Number(entry.points || 0) + Math.max(0, Math.floor(points));
  entry.lastContributionAt = Math.floor(Date.now() / 1000);
  if (meta.memberId && !entry.members.includes(meta.memberId)) entry.members.push(meta.memberId);
  s.entries[clanId] = entry;
  saveState(s);
  return entry;
}

/**
 * Called by king.js after a king-battle distribution. `contributors` is
 * a map { playerId -> pointsContributed } (e.g. weighted army points the
 * player committed). This function:
 *   - Credits each player's clan with points proportional to their
 *     contribution.
 *   - Accumulates 10% of the TON prize into the pending pool for the
 *     winning clans at season end.
 *
 * @param {object} args
 * @param {number} args.totalTonPrize  TON prize the king distributed.
 * @param {Record<string, number>} args.contributorPoints  playerId → army points.
 */
export function onKingBattleResolved({ totalTonPrize = 0, contributorPoints = {} }) {
  if (!isClanWarEnabled()) return null;
  const s = loadState();
  if (s.status !== 'running') return null;

  // Points to clans — proportional to points each member committed.
  for (const [pid, pts] of Object.entries(contributorPoints)) {
    const clanId = getPlayerClanId(pid);
    if (!clanId) continue;
    addClanPoints(clanId, pts, { memberId: pid });
  }

  // Accumulate bonus pool.
  const bonusBps = getKingBonusShareBps();
  const bonusTon = +(Number(totalTonPrize || 0) * (bonusBps / 10000)).toFixed(4);
  if (bonusTon > 0) {
    const cur = loadState();
    cur.pendingKingBonus = +(Number(cur.pendingKingBonus || 0) + bonusTon).toFixed(4);
    saveState(cur);
  }

  return { creditedClans: Object.keys(contributorPoints).length, bonusTon };
}

// ── Public views ─────────────────────────────────────────────────────────

export function getLeaderboard(limit = 25) {
  const s = tickSeasonIfDue() || loadState();
  const list = Object.entries(s.entries)
    .map(([clanId, e]) => {
      const clan = db.getClan(clanId);
      return {
        clanId,
        name: clan?.name || '???',
        tag: clan?.tag || '',
        points: Math.floor(e.points || 0),
        lastContributionAt: e.lastContributionAt || 0,
      };
    })
    .sort((a, b) => b.points - a.points)
    .slice(0, limit);
  return {
    season: s.season,
    startAt: s.startAt,
    endAt: s.endAt,
    status: s.status,
    pendingKingBonus: s.pendingKingBonus,
    leaderboard: list,
    winners: s.winners || [],
  };
}

export function getMyClanWarStatus(telegramId) {
  const s = tickSeasonIfDue() || loadState();
  const clanId = getPlayerClanId(telegramId);
  if (!clanId) return { clanId: null, entry: null, season: s.season };
  return {
    clanId,
    season: s.season,
    startAt: s.startAt,
    endAt: s.endAt,
    status: s.status,
    entry: s.entries[clanId] || { points: 0, lastContributionAt: 0 },
  };
}
