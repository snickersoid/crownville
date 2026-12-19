import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import db from '../db.js';
import {
  CLAN_CREATE_COST,
  CLAN_RENAME_COST,
  CLAN_AVATAR_COST,
  CLAN_LEVELS,
  CLAN_ROLES,
  generateClanId,
  generateInviteCode,
  getClanMaxMembers,
  getClanUpgradeCost,
  checkJoinRequirements,
  createClan,
  getClanForPlayer,
  getClanPublicInfo,
  getClanMemberInfo,
  getMemberRole,
  canManageMembers,
  canChangeSettings,
  canDistributeTreasury,
  getClanTreasury,
  EMPTY_TREASURY,
  CLAN_TREASURY_PCT,
  addClanLoan,
  getClanLoan,
  getLoanRepayPct,
} from '../clan.js';
import {
  CLAN_RESEARCH_TREE,
  CLAN_LEVEL_BONUSES,
  getClanBonuses,
  getClanResearchBonuses,
  canClanResearch,
} from '../clan-research.js';
import { calculatePlayerPower, getKingdomCombatPower, getKingdomFullPower, getFortressData, playerInGameTonSpent } from '../game.js';
import { getResearchBonuses } from '../research.js';
import { getHeroBonuses, getPlayerHeroBonuses } from '../heroes.js';
import { getArmyPower } from '../troops.js';
import { withdrawReinforcements, getPlayerReinforcementTroops } from '../king-reinforcements.js';
import { withdrawFromPool as withdrawSiegePool, getPlayerPoolTroops } from '../siege-pool.js';
import { addSpendEntry } from '../wallet-history.js';
import { creditSystem } from '../system-treasury.js';
import { assertNotDemo } from '../demo.js';
import { getTournamentParticipantRating } from '../tournament.js';

const router = Router();

const MEMBER_LOG_MAX = 200;
function addMemberLog(clan, action, playerId, playerName, extra = {}) {
  if (!clan.memberLog) clan.memberLog = [];
  clan.memberLog.push({
    action,
    playerId,
    playerName,
    ts: Math.floor(Date.now() / 1000),
    ...extra,
  });
  if (clan.memberLog.length > MEMBER_LOG_MAX) {
    clan.memberLog.splice(0, clan.memberLog.length - MEMBER_LOG_MAX);
  }
}

// --- Anti-abuse parameters (env-overridable) -------------------------------
// Закрывают exploit "альт-аккаунт → моментальный R1 → self-distribute всей
// казны". Минимально-необходимые проверки: возраст аккаунта, возраст в клане,
// суточный лимит на получение из казны одним игроком.
// Role-promotion (R1/R2/leader transfer) still needs real tenure so alts
// can't self-promote and self-distribute. This is the primary choke-point.
const ROLE_MIN_ACCOUNT_AGE_DAYS = Number(process.env.CLAN_ROLE_MIN_ACCOUNT_AGE_DAYS ?? 7);
const ROLE_MIN_IN_CLAN_HOURS = Number(process.env.CLAN_ROLE_MIN_IN_CLAN_HOURS ?? 24);

// Receiver-side. Hard-block gates are DISABLED by default (=0) because they
// prevented ~37% of active players from receiving any clan help. Instead,
// we now apply a TIERED daily cap scaled by the recipient's account age
// AND their town hall level — these two signals together make alt farming
// unprofitable (fresh low-TH accounts can only receive a trickle) without
// punishing legit new members.
const DIST_MIN_ACCOUNT_AGE_DAYS = Number(process.env.CLAN_DISTRIBUTE_MIN_ACCOUNT_AGE_DAYS ?? 0);
const DIST_MIN_IN_CLAN_HOURS = Number(process.env.CLAN_DISTRIBUTE_MIN_IN_CLAN_HOURS ?? 0);

// Tier thresholds. Bump via env if the economy shifts.
// Town Hall currently maxes out at level 5 in production — earlier versions
// of these thresholds used TH<7 for tier_full, which meant NO player ever
// graduated out of tier_mid (300k/day). Fixed thresholds are now aligned
// with the real in-game progression: tier_full requires max TH.
//   tier_new:   < 1 day OR TH<2  — effectively "fresh alt" signal
//   tier_early: < 3 days OR TH<3
//   tier_mid:   < 7 days OR TH<5
//   tier_full:  >= 7 days AND TH>=5 (max Town Hall)
// ×2 лимиты получения золота/ресурсов из казны клана (Дрон 2026-10-20). TON-капы не трогали.
const TIER_CAP_NEW = {
  gold: Number(process.env.CLAN_DIST_CAP_NEW_GOLD ?? 40000),
  food: Number(process.env.CLAN_DIST_CAP_NEW_FOOD ?? 40000),
  wood: Number(process.env.CLAN_DIST_CAP_NEW_WOOD ?? 40000),
  ore:  Number(process.env.CLAN_DIST_CAP_NEW_ORE  ?? 40000),
  tons: Number(process.env.CLAN_DIST_CAP_NEW_TONS ?? 0),
};
const TIER_CAP_EARLY = {
  gold: Number(process.env.CLAN_DIST_CAP_EARLY_GOLD ?? 300000),
  food: Number(process.env.CLAN_DIST_CAP_EARLY_FOOD ?? 300000),
  wood: Number(process.env.CLAN_DIST_CAP_EARLY_WOOD ?? 300000),
  ore:  Number(process.env.CLAN_DIST_CAP_EARLY_ORE  ?? 300000),
  tons: Number(process.env.CLAN_DIST_CAP_EARLY_TONS ?? 0.5),
};
const TIER_CAP_MID = {
  gold: Number(process.env.CLAN_DIST_CAP_MID_GOLD ?? 1000000),
  food: Number(process.env.CLAN_DIST_CAP_MID_FOOD ?? 1000000),
  wood: Number(process.env.CLAN_DIST_CAP_MID_WOOD ?? 1000000),
  ore:  Number(process.env.CLAN_DIST_CAP_MID_ORE  ?? 1000000),
  tons: Number(process.env.CLAN_DIST_CAP_MID_TONS ?? 1),
};
const TIER_CAP_FULL = {
  gold: Number(process.env.CLAN_DIST_CAP_FULL_GOLD ?? 4000000),
  food: Number(process.env.CLAN_DIST_CAP_FULL_FOOD ?? 4000000),
  wood: Number(process.env.CLAN_DIST_CAP_FULL_WOOD ?? 4000000),
  ore:  Number(process.env.CLAN_DIST_CAP_FULL_ORE  ?? 4000000),
  tons: Number(process.env.CLAN_DIST_CAP_FULL_TONS ?? 3),
};

// Resolve the daily cap object for a given receiver based on their TH
// level and account age. THIS IS THE CORE OF RECEIVER-SIDE ANTI-ABUSE.
function getReceiverTierCap(targetPlayer) {
  const ageDays = accountAgeSecs(targetPlayer) / 86400;
  let thLevel = 1;
  try {
    const buildings = db.getPlayerBuildings(targetPlayer?.id || targetPlayer?.telegramId);
    const th = (buildings || []).find(b => b.type === 'townhall');
    thLevel = th?.level || 1;
  } catch { /* keep default */ }
  if (ageDays < 1 || thLevel < 2) return { tier: 'new',   cap: TIER_CAP_NEW,   thLevel, ageDays };
  if (ageDays < 3 || thLevel < 3) return { tier: 'early', cap: TIER_CAP_EARLY, thLevel, ageDays };
  if (ageDays < 7 || thLevel < 5) return { tier: 'mid',   cap: TIER_CAP_MID,   thLevel, ageDays };
  return { tier: 'full', cap: TIER_CAP_FULL, thLevel, ageDays };
}

function accountAgeSecs(player) {
  if (!player) return 0;
  const created = Number(player.createdAt) || 0;
  if (!created) return 0;
  return Math.max(0, Math.floor(Date.now() / 1000) - created);
}

function inClanSecs(clan, targetId) {
  const m = (clan?.members || []).find(x => x.id === targetId);
  const joined = Number(m?.joinedAt) || 0;
  if (!joined) return 0;
  return Math.max(0, Math.floor(Date.now() / 1000) - joined);
}

// Возвращает объект {gold, food, wood, ore, tons} с суммой по distribute-entries
// клана, полученной targetId за последние 24ч.
function receivedLast24h(clan, targetId) {
  const cutoff = Math.floor(Date.now() / 1000) - 86400;
  const sums = { gold: 0, food: 0, wood: 0, ore: 0, tons: 0 };
  for (const e of (clan?.treasuryLog || [])) {
    if (e?.type !== 'distribute') continue;
    if (e.to !== targetId) continue;
    if (Number(e.ts) < cutoff) continue;
    const a = e.amounts || {};
    for (const k of Object.keys(sums)) {
      const v = Number(a[k]) || 0;
      if (v > 0) sums[k] += v;
    }
  }
  return sums;
}

const __dirname_clan = path.dirname(fileURLToPath(import.meta.url));
const CLAN_AVATARS_DIR = path.join(__dirname_clan, '..', 'data', 'uploads', 'clan-avatars');
fs.mkdirSync(CLAN_AVATARS_DIR, { recursive: true });

const clanAvatarStorage = multer.diskStorage({
  destination: CLAN_AVATARS_DIR,
  filename: (req, _file, cb) => {
    const clanId = req.params.clanId || 'unknown';
    cb(null, `clan_${clanId}.jpg`);
  },
});
const clanAvatarUpload = multer({
  storage: clanAvatarStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(jpeg|png|webp|gif)$/.test(file.mimetype)) cb(null, true);
    else cb(new Error('Images only (jpg, png, webp, gif)'));
  },
});

function getAuthTelegramId(req) {
  return req.telegramId || null;
}

function enrichMemberTroops(members, clanId) {
  return members.map(m => {
    let extra = 0;
    const poolTroops = getPlayerPoolTroops(clanId, m.id);
    if (poolTroops) extra += Object.values(poolTroops).reduce((s, v) => s + (v || 0), 0);
    const kingTroops = getPlayerReinforcementTroops(m.id);
    if (kingTroops) extra += Object.values(kingTroops).reduce((s, v) => s + (v || 0), 0);
    return extra > 0 ? { ...m, totalTroops: m.totalTroops + extra } : m;
  });
}

function getPlayerPower(telegramId) {
  const player = db.getPlayer(telegramId);
  if (!player) return 0;
  const buildings = db.getPlayerBuildings(telegramId);
  const researchBonuses = getResearchBonuses(player.research || {});
  const heroBonuses = getPlayerHeroBonuses(player);
  const cBonuses = getClanBonuses(telegramId);

  const troops = { ...(player.troops || {}) };
  if (player.clanId) {
    const poolTroops = getPlayerPoolTroops(player.clanId, telegramId);
    if (poolTroops) {
      for (const [type, count] of Object.entries(poolTroops)) {
        troops[type] = (troops[type] || 0) + (count || 0);
      }
    }
  }
  const kingTroops = getPlayerReinforcementTroops(telegramId);
  if (kingTroops) {
    for (const [type, count] of Object.entries(kingTroops)) {
      troops[type] = (troops[type] || 0) + (count || 0);
    }
  }

  // 2026-09-10 (Oleg): клан-рейтинг «по силе» = ПОЛНАЯ сила королевства
  // (здания + исследования + герои + крепость + экономика + армия + донат), а не
  // сила атаки — иначе развитые игроки с пустой полевой армией «тонули в нуле».
  // Армия дополнена клановым пулом и подкреплениями короля (troops выше). Боевую
  // механику это не трогает (там getKingdomCombatPower). Отменяет решение 2026-08-11
  // «показывать везде силу атаки» именно для рейтингов.
  const result = getKingdomFullPower(player, telegramId, { troops });
  return result?.total || 0;
}

function enrichClanMembers(members, clanId) {
  const withPower = enrichMemberTroops(members, clanId).map(m => ({
    ...m,
    power: getPlayerPower(m.id),
    tournamentRating: getTournamentParticipantRating(m.id),
  }));
  const byPower = [...withPower].sort(
    (a, b) => (b.power || 0) - (a.power || 0)
      || (b.battlesWon || 0) - (a.battlesWon || 0)
      || (a.id || '').localeCompare(b.id || ''),
  );
  const rankMap = new Map(byPower.map((m, i) => [m.id, i + 1]));
  return withPower.map(m => ({ ...m, powerRank: rankMap.get(m.id) || 0 }));
}

// --- GET /api/clan/my ---
router.get('/my', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.json({ clan: null });

  const myRole = getMemberRole(clan, tid);
  const stats = getClanStats(clan);
  const pendingRequests = canManageMembers(myRole) ? (clan.joinRequests || []).length : 0;

  const members = enrichClanMembers(getClanMemberInfo(clan), clan.id);

  res.json({
    clan: { ...getClanPublicInfo(clan), stats, joinMode: clan.joinMode || 'open', pendingRequests, csTournamentRoster: clan.csTournamentRoster || null },
    members,
    myRole,
  });
});

// --- POST /api/clan/cs-tournament ---
// Clan leader nominates up to 5 members to represent the clan in the CS
// (Crownville Survival) tournament. Selection is by member ids + a submit press.
// Pure roster metadata (no TON/economy movement) — safe to run autonomously.
const CS_TOURNAMENT_MAX = 5;
router.post('/cs-tournament', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });

  const myRole = getMemberRole(clan, tid);
  if (myRole !== 'leader') return res.status(403).json({ error: 'Only the leader can send the roster to the tournament' });

  let { memberIds } = req.body || {};
  if (!Array.isArray(memberIds)) return res.status(400).json({ error: 'memberIds must be an array' });
  // Normalize, dedupe, keep only real clan members, cap at 5.
  const memberSet = new Set(clan.members.map(m => String(m.id)));
  const seen = new Set();
  const roster = [];
  for (const raw of memberIds) {
    const id = String(raw);
    if (!memberSet.has(id) || seen.has(id)) continue;
    seen.add(id);
    roster.push(id);
  }
  if (roster.length === 0) return res.status(400).json({ error: 'Select at least one member' });
  if (roster.length > CS_TOURNAMENT_MAX) return res.status(400).json({ error: `Maximum ${CS_TOURNAMENT_MAX} members` });

  clan.csTournamentRoster = {
    memberIds: roster,
    submittedBy: tid,
    submittedAt: Math.floor(Date.now() / 1000),
  };
  db.saveClan(clan);

  console.log(`[clan] Leader ${tid} sent CS tournament roster (${roster.length}) for "${clan.name}": ${roster.join(',')}`);
  res.json({ success: true, csTournamentRoster: clan.csTournamentRoster });
});

function getClanStats(clan) {
  let totalPower = 0;
  let totalBattles = 0;
  let totalWins = 0;
  for (const m of clan.members) {
    totalPower += getPlayerPower(m.id);
    const p = db.getPlayer(m.id);
    if (p) {
      totalBattles += p.battlesTotal || 0;
      totalWins += p.battlesWon || 0;
    }
  }
  return { totalPower, totalBattles, totalWins, memberCount: clan.members.length };
}

// --- GET /api/clan/list ---
router.get('/list', (req, res) => {
  const clans = db.getAllClans();
  const list = clans.map(c => {
    const info = getClanPublicInfo(c);
    const stats = getClanStats(c);
    return { ...info, stats };
  }).sort((a, b) => b.stats.totalPower - a.stats.totalPower);
  res.json({ clans: list });
});

// --- GET /api/clan/info/:clanId ---
router.get('/info/:clanId', (req, res) => {
  const tid = getAuthTelegramId(req);
  const clan = db.getClan(req.params.clanId);
  if (!clan) return res.status(404).json({ error: 'Clan not found' });

  const power = tid ? getPlayerPower(tid) : 0;
  const errors = tid ? checkJoinRequirements(clan, tid, power) : [];
  const stats = getClanStats(clan);

  const members = enrichClanMembers(getClanMemberInfo(clan), clan.id);
  res.json({
    clan: { ...getClanPublicInfo(clan), stats, joinMode: clan.joinMode || 'open', pendingRequests: (clan.joinRequests || []).length },
    members,
    canJoin: errors.length === 0,
    joinErrors: errors,
  });
});

// --- GET /api/clan/by-invite/:code ---
router.get('/by-invite/:code', (req, res) => {
  const tid = getAuthTelegramId(req);
  const clans = db.getAllClans();
  const clan = clans.find(c => c.inviteCode === req.params.code);
  if (!clan) return res.status(404).json({ error: 'Clan not found by invite link' });

  const player = tid ? db.getPlayer(tid) : null;
  const power = tid ? getPlayerPower(tid) : 0;
  const errors = tid ? checkJoinRequirements(clan, tid, power) : [];
  const alreadyInClan = !!(player?.clanId);
  if (alreadyInClan) errors.push('already_in_clan');
  const stats = getClanStats(clan);

  const members = enrichClanMembers(getClanMemberInfo(clan), clan.id);
  res.json({
    clan: { ...getClanPublicInfo(clan), stats, joinMode: clan.joinMode || 'open', pendingRequests: (clan.joinRequests || []).length },
    members,
    canJoin: errors.length === 0 && !alreadyInClan,
    joinErrors: errors,
    alreadyInClan,
  });
});

// --- POST /api/clan/create ---
router.post('/create', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const player = db.getPlayer(tid);
  if (!player) return res.status(400).json({ error: 'Player not found' });
  if (assertNotDemo(player, res)) return;
  if (player.clanId) return res.status(400).json({ error: 'You are already in a clan' });

  const { name } = req.body;
  if (!name || name.trim().length < 2) return res.status(400).json({ error: 'Clan name: minimum 2 characters' });
  if (name.trim().length > 30) return res.status(400).json({ error: 'Clan name: maximum 30 characters' });

  // Olegka 2026-09-20: компенсационным TON (lockedTons) клан не создать — только реальным.
  const _clanCreateSpend = Math.max(0, +(((player.tons || 0) - Math.max(0, Number(player.lockedTons) || 0))).toFixed(4));
  if (_clanCreateSpend < CLAN_CREATE_COST) {
    return res.status(400).json({ error: `Not enough GRAM. Need ${CLAN_CREATE_COST} GRAM (компенсационным нельзя)`, code: 'COMP_TON_NOT_ALLOWED' });
  }

  db.updatePlayer(tid, {
    tons: Math.max(0, Math.round((player.tons - CLAN_CREATE_COST) * 1000) / 1000),
    walletHistory: addSpendEntry(player, { type: 'clan_create', amount: CLAN_CREATE_COST, note: name.trim() }),
  });
  creditSystem({ tons: CLAN_CREATE_COST, source: 'clan_create' });
  const clan = createClan(tid, name);

  console.log(`[clan] ${player.username || tid} created clan "${clan.name}" (${clan.id}) for ${CLAN_CREATE_COST} TON`);

  res.json({
    success: true,
    clan: getClanPublicInfo(clan),
    members: getClanMemberInfo(clan),
    myRole: 'leader',
  });
});

// --- POST /api/clan/join ---
router.post('/join', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const player = db.getPlayer(tid);
  if (!player) return res.status(400).json({ error: 'Player not found' });
  if (assertNotDemo(player, res)) return;
  if (player.clanId) return res.status(400).json({ error: 'You are already in a clan' });

  const { clanId, inviteCode } = req.body;
  let clan;
  if (inviteCode) {
    const clans = db.getAllClans();
    clan = clans.find(c => c.inviteCode === inviteCode);
  } else if (clanId) {
    clan = db.getClan(clanId);
  }
  if (!clan) return res.status(404).json({ error: 'Clan not found' });

  if (clan.members.length >= getClanMaxMembers(clan.level)) {
    return res.status(400).json({ error: 'Clan is full' });
  }

  const power = getPlayerPower(tid);
  const errors = checkJoinRequirements(clan, tid, power);
  if (errors.length > 0) {
    return res.status(400).json({ error: 'Join requirements not met', details: errors });
  }

  if (clan.joinMode === 'request' && !inviteCode) {
    if (!clan.joinRequests) clan.joinRequests = [];
    if (clan.joinRequests.some(r => r.id === tid)) {
      return res.status(400).json({ error: 'Request already sent' });
    }
    const buildings = db.getPlayerBuildings(tid);
    const townhall = buildings.find(b => b.type === 'townhall');
    clan.joinRequests.push({
      id: tid,
      username: player.displayName || player.username || 'Player',
      displayName: player.displayName || '',
      power,
      thLevel: townhall?.level || 1,
      requestedAt: Math.floor(Date.now() / 1000),
    });
    db.saveClan(clan);
    console.log(`[clan] ${player.username || tid} requested to join "${clan.name}" (${clan.id})`);
    return res.json({ success: true, pending: true, message: 'Join request sent' });
  }

  clan.members.push({ id: tid, role: 'member', joinedAt: Math.floor(Date.now() / 1000) });
  if (clan.joinRequests) clan.joinRequests = clan.joinRequests.filter(r => r.id !== tid);
  addMemberLog(clan, 'join', tid, player.username || player.displayName || tid);
  db.saveClan(clan);
  db.updatePlayer(tid, { clanId: clan.id });

  console.log(`[clan] ${player.username || tid} joined clan "${clan.name}" (${clan.id})`);

  res.json({
    success: true,
    clan: getClanPublicInfo(clan),
    members: getClanMemberInfo(clan),
    myRole: 'member',
  });
});

// --- GET /api/clan/requests ---
router.get('/requests', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });

  const myRole = getMemberRole(clan, tid);
  if (!canManageMembers(myRole)) return res.status(403).json({ error: 'No permission' });

  const requests = (clan.joinRequests || []).map(r => ({
    ...r,
    power: typeof r.power === 'object' ? (r.power?.total || 0) : (r.power || 0),
  }));
  res.json({ requests });
});

// --- POST /api/clan/approve-request ---
router.post('/approve-request', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });

  const myRole = getMemberRole(clan, tid);
  if (!canManageMembers(myRole)) return res.status(403).json({ error: 'No permission' });

  const { targetId } = req.body;
  if (!clan.joinRequests) clan.joinRequests = [];
  const reqIdx = clan.joinRequests.findIndex(r => r.id === targetId);
  if (reqIdx === -1) return res.status(400).json({ error: 'Request not found' });

  if (clan.members.length >= getClanMaxMembers(clan.level)) {
    console.log(`[clan] APPROVE FAILED: clan "${clan.name}" is full (${clan.members.length}/${getClanMaxMembers(clan.level)}), target=${targetId}, by=${tid}`);
    return res.status(400).json({ error: 'Clan is full' });
  }

  const target = db.getPlayer(targetId);
  if (!target) {
    console.log(`[clan] APPROVE FAILED: player ${targetId} not found, clan="${clan.name}", by=${tid}`);
    return res.status(400).json({ error: 'Player not found' });
  }
  if (target.clanId) {
    clan.joinRequests.splice(reqIdx, 1);
    db.saveClan(clan);
    console.log(`[clan] APPROVE FAILED: ${target.username || targetId} already in clan ${target.clanId}, removed request from "${clan.name}", by=${tid}`);
    return res.status(400).json({ error: 'Player already in a clan' });
  }

  clan.joinRequests.splice(reqIdx, 1);
  clan.members.push({ id: targetId, role: 'member', joinedAt: Math.floor(Date.now() / 1000) });
  const targetPlayer = db.getPlayer(targetId);
  addMemberLog(clan, 'join', targetId, targetPlayer?.username || targetPlayer?.displayName || targetId, { approvedBy: tid });
  db.saveClan(clan);
  db.updatePlayer(targetId, { clanId: clan.id });

  console.log(`[clan] ${tid} approved ${targetId} (${targetPlayer?.username || '?'}) to join "${clan.name}" (${clan.members.length}/${getClanMaxMembers(clan.level)})`);
  res.json({ success: true, members: getClanMemberInfo(clan), requests: clan.joinRequests });
});

// --- POST /api/clan/reject-request ---
router.post('/reject-request', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });

  const myRole = getMemberRole(clan, tid);
  if (!canManageMembers(myRole)) return res.status(403).json({ error: 'No permission' });

  const { targetId } = req.body;
  if (!clan.joinRequests) clan.joinRequests = [];
  const reqIdx = clan.joinRequests.findIndex(r => r.id === targetId);
  if (reqIdx === -1) return res.status(400).json({ error: 'Request not found' });

  const rejected = clan.joinRequests[reqIdx];
  clan.joinRequests.splice(reqIdx, 1);
  db.saveClan(clan);

  console.log(`[clan] ${tid} rejected ${targetId} (${rejected?.username || rejected?.displayName || '?'}) from "${clan.name}"`);
  res.json({ success: true, requests: clan.joinRequests });
});

// --- POST /api/clan/join-mode ---
router.post('/join-mode', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });

  const myRole = getMemberRole(clan, tid);
  if (!canChangeSettings(myRole)) return res.status(403).json({ error: 'No permission' });

  const { mode } = req.body;
  if (mode !== 'open' && mode !== 'request') return res.status(400).json({ error: 'Invalid mode (open/request)' });

  clan.joinMode = mode;
  if (!clan.joinRequests) clan.joinRequests = [];
  db.saveClan(clan);

  res.json({ success: true, joinMode: clan.joinMode });
});

// --- POST /api/clan/leave ---
router.post('/leave', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const player = db.getPlayer(tid);
  if (assertNotDemo(player, res)) return;
  if (!player?.clanId) return res.status(400).json({ error: 'You are not in a clan' });

  const clan = db.getClan(player.clanId);
  if (!clan) {
    db.updatePlayer(tid, { clanId: null });
    return res.json({ success: true });
  }

  if (clan.leaderId === tid) {
    if (clan.members.length > 1) {
      return res.status(400).json({ error: 'Leader cannot leave the clan while there are other members. Transfer leadership or dissolve the clan.' });
    }
    const siegeR = withdrawSiegePool(tid);
    if (siegeR?.ok) console.log(`[clan] Returned siege pool troops to leader ${tid} on dissolve:`, siegeR.returned);
    db.deleteClan(clan.id);
    db.updatePlayer(tid, { clanId: null });
    console.log(`[clan] ${player.username || tid} dissolved clan "${clan.name}" (${clan.id})`);
    return res.json({ success: true, dissolved: true });
  }

  const reinTroops = getPlayerReinforcementTroops(tid);
  if (reinTroops) {
    withdrawReinforcements(tid);
    console.log(`[clan] Returned king reinforcement troops to departing player ${tid}`);
  }

  const siegeResult = withdrawSiegePool(tid);
  if (siegeResult?.ok) {
    console.log(`[clan] Returned siege pool troops to departing player ${tid}:`, siegeResult.returned);
  }

  clan.members = clan.members.filter(m => m.id !== tid);
  addMemberLog(clan, 'leave', tid, player.username || player.displayName || tid);
  db.saveClan(clan);
  db.updatePlayer(tid, { clanId: null });

  console.log(`[clan] ${player.username || tid} left clan "${clan.name}" (${clan.id})`);
  res.json({ success: true });
});

// --- POST /api/clan/kick ---
router.post('/kick', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (assertNotDemo(db.getPlayer(tid), res)) return;

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });

  const myRole = getMemberRole(clan, tid);
  if (!canManageMembers(myRole)) return res.status(403).json({ error: 'No permission to kick members' });

  const { targetId } = req.body;
  if (!targetId || targetId === tid) return res.status(400).json({ error: 'Invalid player' });
  if (targetId === clan.leaderId) return res.status(400).json({ error: 'Cannot kick the leader' });

  const targetRole = getMemberRole(clan, targetId);
  if (!targetRole) return res.status(400).json({ error: 'Player not in clan' });

  const myPriority = CLAN_ROLES[myRole]?.priority ?? 99;
  const targetPriority = CLAN_ROLES[targetRole]?.priority ?? 99;
  if (myPriority >= targetPriority) return res.status(403).json({ error: 'Cannot kick a member with equal or higher rank' });

  const reinTroops = getPlayerReinforcementTroops(targetId);
  if (reinTroops) {
    withdrawReinforcements(targetId);
    console.log(`[clan] Returned king reinforcement troops to kicked player ${targetId}`);
  }

  const siegeResult = withdrawSiegePool(targetId);
  if (siegeResult?.ok) {
    console.log(`[clan] Returned siege pool troops to kicked player ${targetId}:`, siegeResult.returned);
  }

  const kickedPlayer = db.getPlayer(targetId);
  clan.members = clan.members.filter(m => m.id !== targetId);
  addMemberLog(clan, 'kick', targetId, kickedPlayer?.username || kickedPlayer?.displayName || targetId, { kickedBy: tid });
  db.saveClan(clan);
  db.updatePlayer(targetId, { clanId: null });

  console.log(`[clan] ${tid} kicked ${targetId} from "${clan.name}"`);
  res.json({ success: true, members: getClanMemberInfo(clan) });
});

// --- POST /api/clan/set-role ---
router.post('/set-role', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });

  const myRole = getMemberRole(clan, tid);
  if (myRole !== 'leader') return res.status(403).json({ error: 'Only the leader can assign roles' });

  const { targetId, role } = req.body;
  if (!targetId || targetId === tid) return res.status(400).json({ error: 'Invalid player' });
  if (!CLAN_ROLES[role] || role === 'leader') return res.status(400).json({ error: 'Invalid role' });

  const member = clan.members.find(m => m.id === targetId);
  if (!member) return res.status(400).json({ error: 'Player not in clan' });

  if (role === 'r1' || role === 'r2' || role === 'treasurer') {
    const targetPlayer = db.getPlayer(targetId);
    const ageSec = accountAgeSecs(targetPlayer);
    const inClanSec = inClanSecs(clan, targetId);
    if (ageSec < ROLE_MIN_ACCOUNT_AGE_DAYS * 86400) {
      const needDays = ROLE_MIN_ACCOUNT_AGE_DAYS;
      console.log(`[clan-antiabuse] blocked promote ${tid}->${targetId} to ${role}: account age ${Math.floor(ageSec/86400)}d < ${needDays}d`);
      return res.status(403).json({
        error: `Cannot promote to ${role}: recipient account is too new (minimum ${needDays} days required).`,
        code: 'ACCOUNT_TOO_NEW',
      });
    }
    if (inClanSec < ROLE_MIN_IN_CLAN_HOURS * 3600) {
      const needH = ROLE_MIN_IN_CLAN_HOURS;
      console.log(`[clan-antiabuse] blocked promote ${tid}->${targetId} to ${role}: in-clan ${Math.floor(inClanSec/3600)}h < ${needH}h`);
      return res.status(403).json({
        error: `Cannot promote to ${role}: recipient has been in clan for less than ${needH} hours.`,
        code: 'IN_CLAN_TOO_SHORT',
      });
    }
  }

  member.role = role;
  db.saveClan(clan);

  console.log(`[clan] Leader ${tid} set ${targetId} role to ${role} in "${clan.name}"`);
  res.json({ success: true, members: getClanMemberInfo(clan) });
});

// --- POST /api/clan/transfer-leader ---
router.post('/transfer-leader', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });
  if (clan.leaderId !== tid) return res.status(403).json({ error: 'Only the leader can transfer leadership' });

  const { targetId } = req.body;
  if (!targetId || targetId === tid) return res.status(400).json({ error: 'Invalid player' });

  const target = clan.members.find(m => m.id === targetId);
  if (!target) return res.status(400).json({ error: 'Player not in clan' });

  const targetPlayer = db.getPlayer(targetId);
  const ageSec = accountAgeSecs(targetPlayer);
  const inClanSec = inClanSecs(clan, targetId);
  if (ageSec < ROLE_MIN_ACCOUNT_AGE_DAYS * 86400) {
    console.log(`[clan-antiabuse] blocked transfer-leader ${tid}->${targetId}: account age ${Math.floor(ageSec/86400)}d < ${ROLE_MIN_ACCOUNT_AGE_DAYS}d`);
    return res.status(403).json({
      error: `Cannot transfer leadership: recipient account is too new (minimum ${ROLE_MIN_ACCOUNT_AGE_DAYS} days required).`,
      code: 'ACCOUNT_TOO_NEW',
    });
  }
  if (inClanSec < ROLE_MIN_IN_CLAN_HOURS * 3600) {
    console.log(`[clan-antiabuse] blocked transfer-leader ${tid}->${targetId}: in-clan ${Math.floor(inClanSec/3600)}h < ${ROLE_MIN_IN_CLAN_HOURS}h`);
    return res.status(403).json({
      error: `Cannot transfer leadership: recipient has been in clan for less than ${ROLE_MIN_IN_CLAN_HOURS} hours.`,
      code: 'IN_CLAN_TOO_SHORT',
    });
  }

  const me = clan.members.find(m => m.id === tid);
  me.role = 'r1';
  target.role = 'leader';
  clan.leaderId = targetId;
  const newLeader = db.getPlayer(targetId);
  addMemberLog(clan, 'transfer_leader', targetId, newLeader?.username || newLeader?.displayName || targetId, { fromLeader: tid });
  db.saveClan(clan);

  console.log(`[clan] Leadership transferred from ${tid} to ${targetId} in "${clan.name}"`);
  res.json({ success: true, members: getClanMemberInfo(clan), myRole: 'r1' });
});

// --- POST /api/clan/upgrade ---
router.post('/upgrade', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });
  if (clan.leaderId !== tid) return res.status(403).json({ error: 'Only the leader can upgrade the clan' });

  const nextLevel = clan.level + 1;
  const cost = getClanUpgradeCost(nextLevel);
  if (cost === null) return res.status(400).json({ error: 'Clan is already at maximum level' });

  const player = db.getPlayer(tid);
  // Olegka 2026-09-20: компенсационным TON (lockedTons) клан не улучшить — только реальным.
  const _clanUpSpend = Math.max(0, +(((player.tons || 0) - Math.max(0, Number(player.lockedTons) || 0))).toFixed(4));
  if (_clanUpSpend < cost) {
    return res.status(400).json({ error: `Not enough GRAM. Need ${cost} GRAM (компенсационным нельзя)`, code: 'COMP_TON_NOT_ALLOWED' });
  }

  db.updatePlayer(tid, {
    tons: Math.max(0, Math.round((player.tons - cost) * 1000) / 1000),
    walletHistory: addSpendEntry(player, { type: 'clan_upgrade', amount: cost, note: `${clan.name} → lv${nextLevel}` }),
  });
  creditSystem({ tons: cost, source: `clan_upgrade lv${nextLevel}` });
  clan.level = nextLevel;
  db.saveClan(clan);

  console.log(`[clan] "${clan.name}" upgraded to level ${nextLevel} by ${tid} for ${cost} TON`);
  res.json({ success: true, clan: getClanPublicInfo(clan) });
});

// --- POST /api/clan/rename ---
router.post('/rename', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });
  if (!canChangeSettings(getMemberRole(clan, tid))) return res.status(403).json({ error: 'No permission' });

  const { name } = req.body;
  if (!name || name.trim().length < 2) return res.status(400).json({ error: 'Min. 2 characters' });
  if (name.trim().length > 30) return res.status(400).json({ error: 'Max. 30 characters' });

  const player = db.getPlayer(tid);
  // Olegka 2026-09-20: компенсационным TON (lockedTons) клан не переименовать — только реальным.
  const _clanRenameSpend = Math.max(0, +(((player.tons || 0) - Math.max(0, Number(player.lockedTons) || 0))).toFixed(4));
  if (_clanRenameSpend < CLAN_RENAME_COST) {
    return res.status(400).json({ error: `Need ${CLAN_RENAME_COST} GRAM to rename (компенсационным нельзя)`, code: 'COMP_TON_NOT_ALLOWED' });
  }

  db.updatePlayer(tid, {
    tons: Math.max(0, Math.round((player.tons - CLAN_RENAME_COST) * 1000) / 1000),
    walletHistory: addSpendEntry(player, { type: 'clan_rename', amount: CLAN_RENAME_COST, note: name.trim().slice(0, 30) }),
  });
  creditSystem({ tons: CLAN_RENAME_COST, source: 'clan_rename' });
  clan.name = name.trim().slice(0, 30);
  db.saveClan(clan);

  console.log(`[clan] "${clan.name}" renamed by ${tid}`);
  res.json({ success: true, clan: getClanPublicInfo(clan) });
});

// --- POST /api/clan/avatar/:clanId ---
router.post('/avatar/:clanId', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = db.getClan(req.params.clanId);
  if (!clan) return res.status(404).json({ error: 'Clan not found' });
  if (!canChangeSettings(getMemberRole(clan, tid))) return res.status(403).json({ error: 'No permission' });

  clanAvatarUpload.single('avatar')(req, res, (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Max 5 MB' : err.message || 'Upload error';
      return res.status(400).json({ error: msg });
    }
    if (!req.file) return res.status(400).json({ error: 'File not uploaded' });

    const isFirstAvatar = !clan.avatarUrl;
    if (!isFirstAvatar) {
      const player = db.getPlayer(tid);
      // Olegka 2026-09-20: компенсационным TON (lockedTons) аватар не сменить — только реальным.
      const _clanAvaSpend = Math.max(0, +(((player.tons || 0) - Math.max(0, Number(player.lockedTons) || 0))).toFixed(4));
      if (_clanAvaSpend < CLAN_AVATAR_COST) {
        fs.unlinkSync(req.file.path);
        return res.status(400).json({ error: `Need ${CLAN_AVATAR_COST} GRAM to change avatar (компенсационным нельзя)`, code: 'COMP_TON_NOT_ALLOWED' });
      }
      db.updatePlayer(tid, {
        tons: Math.max(0, Math.round((player.tons - CLAN_AVATAR_COST) * 1000) / 1000),
        walletHistory: addSpendEntry(player, { type: 'clan_avatar', amount: CLAN_AVATAR_COST, note: clan.name }),
      });
      creditSystem({ tons: CLAN_AVATAR_COST, source: 'clan_avatar' });
    }

    clan.avatarUrl = `/uploads/clan-avatars/${req.file.filename}?t=${Date.now()}`;
    db.saveClan(clan);

    console.log(`[clan] Avatar updated for "${clan.name}" by ${tid}`);
    res.json({ success: true, clan: getClanPublicInfo(clan) });
  });
});

// --- POST /api/clan/requirements ---
router.post('/requirements', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });
  if (!canChangeSettings(getMemberRole(clan, tid))) return res.status(403).json({ error: 'No permission' });

  const { minPower, minTownhall, minTroops, minResources } = req.body;
  const reqs = {};
  if (minPower > 0) reqs.minPower = Math.floor(minPower);
  if (minTownhall > 0) reqs.minTownhall = Math.min(5, Math.max(1, Math.floor(minTownhall)));
  if (minTroops > 0) reqs.minTroops = Math.floor(minTroops);
  if (minResources > 0) reqs.minResources = Math.floor(minResources);

  clan.requirements = reqs;
  db.saveClan(clan);

  console.log(`[clan] Requirements updated for "${clan.name}" by ${tid}:`, reqs);
  res.json({ success: true, clan: getClanPublicInfo(clan) });
});

// --- POST /api/clan/description ---
router.post('/description', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });
  if (!canChangeSettings(getMemberRole(clan, tid))) return res.status(403).json({ error: 'No permission' });

  const { description } = req.body;
  clan.description = (description || '').slice(0, 200);
  db.saveClan(clan);

  res.json({ success: true, clan: getClanPublicInfo(clan) });
});

// --- GET /api/clan/contributions ---
router.get('/contributions', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });

  const mc = clan.memberContributions || {};
  const dc = clan.dailyContributions || {};

  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const dayAgo = new Date(now - 86400000).toISOString().slice(0, 10);
  const weekAgo = new Date(now - 7 * 86400000).toISOString().slice(0, 10);
  const monthAgo = new Date(now - 30 * 86400000).toISOString().slice(0, 10);

  const memberMap = {};
  for (const m of clan.members) {
    const p = db.getPlayer(m.id);
    const allTime = mc[m.id] || {};
    const dayData = { gold: 0, food: 0, wood: 0, ore: 0, tons: 0 };
    const weekData = { gold: 0, food: 0, wood: 0, ore: 0, tons: 0 };
    const monthData = { gold: 0, food: 0, wood: 0, ore: 0, tons: 0 };

    const memberDaily = dc[m.id] || {};
    for (const [date, amounts] of Object.entries(memberDaily)) {
      if (date >= dayAgo) {
        for (const [r, v] of Object.entries(amounts)) { dayData[r] = (dayData[r] || 0) + v; }
      }
      if (date >= weekAgo) {
        for (const [r, v] of Object.entries(amounts)) { weekData[r] = (weekData[r] || 0) + v; }
      }
      if (date >= monthAgo) {
        for (const [r, v] of Object.entries(amounts)) { monthData[r] = (monthData[r] || 0) + v; }
      }
    }

    memberMap[m.id] = {
      id: m.id,
      username: p?.displayName || p?.username || m.id,
      displayName: p?.displayName || '',
      role: m.role,
      day: dayData,
      week: weekData,
      month: monthData,
      all: { gold: allTime.gold || 0, food: allTime.food || 0, wood: allTime.wood || 0, ore: allTime.ore || 0, tons: allTime.tons || 0 },
    };
  }

  const contributions = Object.values(memberMap).sort((a, b) => {
    const totalA = Object.values(a.all).reduce((s, v) => s + v, 0);
    const totalB = Object.values(b.all).reduce((s, v) => s + v, 0);
    return totalB - totalA;
  });

  res.json({ contributions });
});

// --- GET /api/clan/member-log ---
router.get('/member-log', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });

  const log = (clan.memberLog || []).slice(-100).reverse();
  const enriched = log.map(entry => {
    const p = db.getPlayer(entry.playerId);
    const byPlayer = entry.kickedBy ? db.getPlayer(entry.kickedBy) : entry.approvedBy ? db.getPlayer(entry.approvedBy) : entry.fromLeader ? db.getPlayer(entry.fromLeader) : null;
    return {
      ...entry,
      playerName: p?.displayName || p?.username || entry.playerName,
      byName: byPlayer ? (byPlayer.displayName || byPlayer.username || null) : null,
    };
  });

  res.json({ log: enriched });
});

// --- GET /api/clan/treasury-log ---
router.get('/treasury-log', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });

  const { type, sort } = req.query;
  let raw = (clan.treasuryLog || []).filter(e => e.source !== 'king_commission');

  if (type && type !== 'all') {
    raw = raw.filter(e => e.type === type);
  }

  // 2026-04-28 ROOT-CAUSE FIX: this merge used to mutate the underlying
  // `clan.treasuryLog[i].amounts` object. Because `getClan()` returns a live
  // in-memory reference and `merged.push({ ...e })` is a shallow clone (so
  // `prev.amounts === log[i].amounts`), every GET on `/treasury-log` was
  // adding amounts of nearby (≤300s) sibling entries into the newest of the
  // group. After many views the values inflated to absurd numbers (Vladimir
  // saw 12M food / 6M gold rows in "Золотой клон" for a tiny donation).
  // We now clone both the entry and its `amounts` before any mutation, so
  // reads are pure and never touch persisted data.
  const MERGE_WINDOW = 300;
  const merged = [];
  const sorted = [...raw].sort((a, b) => (b.ts || 0) - (a.ts || 0));
  for (const e of sorted) {
    const prev = merged[merged.length - 1];
    if (prev && prev.from === e.from && prev.type === e.type && prev.source === e.source && prev.to === e.to && !!prev.loan === !!e.loan && Math.abs(prev.ts - e.ts) < MERGE_WINDOW) {
      const a = { ...(prev.amounts || {}) };
      for (const [k, v] of Object.entries(e.amounts || {})) a[k] = (a[k] || 0) + v;
      prev.amounts = a;
    } else {
      merged.push({ ...e, amounts: { ...(e.amounts || {}) } });
    }
  }

  if (sort === 'name') {
    merged.sort((a, b) => {
      const nameA = (db.getPlayer(a.from)?.username || a.from || '').toLowerCase();
      const nameB = (db.getPlayer(b.from)?.username || b.from || '').toLowerCase();
      return nameA.localeCompare(nameB);
    });
  }

  const enriched = merged.slice(0, 100).map(entry => {
    const fromPlayer = entry.from ? db.getPlayer(entry.from) : null;
    const toPlayer = entry.to ? db.getPlayer(entry.to) : null;
    return {
      ...entry,
      username: fromPlayer?.username || entry.from || '?',
      toUsername: toPlayer?.username || entry.to || '?',
    };
  });

  res.json({ log: enriched, total: merged.length });
});

// --- POST /api/clan/dissolve ---
router.post('/dissolve', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });
  if (clan.leaderId !== tid) return res.status(403).json({ error: 'Only the leader can dissolve the clan' });

  for (const m of clan.members) {
    db.updatePlayer(m.id, { clanId: null });
  }
  db.deleteClan(clan.id);

  console.log(`[clan] "${clan.name}" dissolved by ${tid}`);
  res.json({ success: true });
});

// --- GET /api/clan/treasury ---
router.get('/treasury', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });

  const treasury = getClanTreasury(clan);
  const raw = (clan.treasuryLog || [])
    .filter(e => e.source !== 'king_commission');

  // 2026-04-28 ROOT-CAUSE FIX: see /treasury-log handler above. Same shallow-
  // clone bug allowed reads to mutate persisted log entries. Clone before
  // every write so reads stay pure.
  const MERGE_WINDOW = 300;
  const merged = [];
  for (let i = raw.length - 1; i >= 0; i--) {
    const e = raw[i];
    const prev = merged[merged.length - 1];
    if (prev && prev.from === e.from && prev.type === e.type && prev.source === e.source && prev.to === e.to && !!prev.loan === !!e.loan && Math.abs(prev.ts - e.ts) < MERGE_WINDOW) {
      const a = { ...(prev.amounts || {}) };
      for (const [k, v] of Object.entries(e.amounts || {})) a[k] = (a[k] || 0) + v;
      prev.amounts = a;
      if (e.ts > prev.ts) prev.ts = e.ts;
    } else {
      merged.push({ ...e, amounts: { ...(e.amounts || {}) } });
    }
  }

  const log = merged.slice(0, 50);

  const enrichedLog = log.map(entry => {
    const fromPlayer = entry.from ? db.getPlayer(entry.from) : null;
    const toPlayer = entry.to ? db.getPlayer(entry.to) : null;
    return {
      ...entry,
      username: fromPlayer?.username || entry.from || '?',
      toUsername: toPlayer?.username || entry.to || '?',
    };
  });

  const loans = Object.keys(clan.loans || {})
    .map(id => ({ id, username: db.getPlayer(id)?.username || id, debt: getClanLoan(clan, id), inClan: clan.members.some(m => m.id === id) }))
    .filter(x => x.debt);
  res.json({ treasury, log: enrichedLog, pcts: CLAN_TREASURY_PCT, loans, loanRepayPct: getLoanRepayPct() });
});

// --- POST /api/clan/distribute ---
router.post('/distribute', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (assertNotDemo(db.getPlayer(tid), res)) return;

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });

  const myRole = getMemberRole(clan, tid);
  if (!canDistributeTreasury(myRole)) {
    return res.status(403).json({ error: 'Only Leader, R1 and Treasurer can distribute resources' });
  }

  const { targetId, amounts } = req.body;
  // 18.12.2026: казначей выдаёт только ресурсы и только в долг; глава/R1 — по выбору (loan:true).
  const isLoan = myRole === 'treasurer' || req.body.loan === true;
  if (isLoan && amounts && Number(amounts.tons) > 0) {
    return res.status(403).json({ code: 'LOAN_NO_GRAM', error: 'В долг выдаются только ресурсы, без GRAM. / Loans are resources only, no GRAM.' });
  }
  if (!targetId || !amounts) return res.status(400).json({ error: 'targetId and amounts required' });
  // 12.12.2026: накопления казны до «Нового мира» списаны (abuse-1212), раздача открыта. Стоп-кран: CLAN_RES_DISTRIBUTE=off.
  if (process.env.CLAN_RES_DISTRIBUTE === 'off' && ['gold', 'food', 'wood', 'ore'].some((k) => Number(amounts[k]) > 0)) {
    return res.status(403).json({ code: 'TREASURY_FROZEN', error: 'Раздача ресурсов из казны временно закрыта. / Treasury resource distribution is temporarily closed.' });
  }

  const target = clan.members.find(m => m.id === targetId);
  if (!target) return res.status(400).json({ error: 'Player not in clan' });

  const treasury = clan.treasury || { ...EMPTY_TREASURY };
  const targetPlayer = db.getPlayer(targetId);
  if (!targetPlayer) return res.status(400).json({ error: 'Player not found' });

  // 2026-05-15 incident: phantom-TON laundering via clan treasury. Block
  // distributions of TON to wallet-frozen accounts so a flagged leader can't
  // self-pay through the clan, and so debt-bearing accounts can't be cleared
  // via leader handout. Resources remain distributable to keep the clan playable.
  if (targetPlayer.withdrawBlocked || (targetPlayer.tons || 0) < 0) {
    if (amounts && +amounts.tons > 0) {
      return res.status(403).json({
        error: 'Recipient has a frozen wallet or outstanding GRAM debt. GRAM distribution is blocked. Resources can still be distributed.',
        code: 'WALLET_FROZEN',
      });
    }
  }

  // Optional legacy hard-gates. Off by default (=0); kept env-toggleable so
  // we can bring them back fast if a new abuse pattern appears.
  const ageSec = accountAgeSecs(targetPlayer);
  const inClanSec = inClanSecs(clan, targetId);
  if (DIST_MIN_ACCOUNT_AGE_DAYS > 0 && ageSec < DIST_MIN_ACCOUNT_AGE_DAYS * 86400) {
    console.log(`[clan-antiabuse] blocked distribute ${tid}->${targetId} in "${clan.name}": account age ${Math.floor(ageSec/86400)}d < ${DIST_MIN_ACCOUNT_AGE_DAYS}d`);
    return res.status(403).json({
      error: `Recipient account is too new (minimum ${DIST_MIN_ACCOUNT_AGE_DAYS} days required to receive clan distributions).`,
      code: 'ACCOUNT_TOO_NEW',
    });
  }
  if (DIST_MIN_IN_CLAN_HOURS > 0 && inClanSec < DIST_MIN_IN_CLAN_HOURS * 3600) {
    console.log(`[clan-antiabuse] blocked distribute ${tid}->${targetId} in "${clan.name}": in-clan ${Math.floor(inClanSec/3600)}h < ${DIST_MIN_IN_CLAN_HOURS}h`);
    return res.status(403).json({
      error: `Recipient must be in clan for at least ${DIST_MIN_IN_CLAN_HOURS} hours before receiving distributions.`,
      code: 'IN_CLAN_TOO_SHORT',
    });
  }

  // Tiered daily cap based on receiver TH + account age.
  // EXCEPTIONS:
  //   - Leader (role 0): owns the treasury, shouldn't be cap-limited at all.
  //     Alt-farming via leader seat is already blocked by the 7-day account
  //     age / 24h in-clan gate on role promotion.
  //   - R1 (role 1): gets 3x tier cap — lieutenants are vetted by the leader
  //     and usually the guild's actual active core.
  // Leader is stored two ways depending on code path: role='leader' on the
  // member record, and clan.leaderId === target.id. Check both to be safe.
  const targetRole = target.role;
  const isLeader = targetRole === 'leader' || clan.leaderId === targetId;
  let tier, dailyCaps, thLevel, ageDays;
  if (isLeader) {
    // 2026-12-19 (Дрон): лидер — хозяин своего клана и ограничений не имеет,
    // в том числе по TON. Прежний потолок 3 TON/сутки (CLAN_DIST_CAP_LEADER_TONS)
    // снят. (Ранее, 2026-09-08, его вводили против обналички казны: безлимит
    // по TON давал лидеру канал вывода — за полчаса проходило 88 TON. Если
    // снова увидим злоупотребление, вернуть env CLAN_DIST_CAP_LEADER_TONS=3.)
    tier = 'leader';
    dailyCaps = {
      gold: Infinity, food: Infinity, wood: Infinity, ore: Infinity,
      tons: Infinity,
    };
    thLevel = null; ageDays = null;
  } else {
    ({ tier, cap: dailyCaps, thLevel, ageDays } = getReceiverTierCap(targetPlayer));
    if (targetRole === 'r1') {
      // R1 multiplier — keep tons cap modest but 3x resources.
      dailyCaps = {
        gold: dailyCaps.gold * 3,
        food: dailyCaps.food * 3,
        wood: dailyCaps.wood * 3,
        ore:  dailyCaps.ore  * 3,
        tons: dailyCaps.tons * 2,
      };
      tier = `${tier}_r1`;
    }
  }
  const receivedToday = receivedLast24h(clan, targetId);

  const actual = {};
  const capped = {};
  for (const [r, v] of Object.entries(amounts)) {
    const amount = +v;
    if (!amount || amount <= 0 || !(r in treasury)) continue;
    const available = treasury[r] || 0;
    let give = Math.min(amount, available);
    const dailyCap = Number.isFinite(dailyCaps[r]) ? dailyCaps[r] : Infinity;
    const alreadyGot = receivedToday[r] || 0;
    const remainingCap = Math.max(0, dailyCap - alreadyGot);
    if (give > remainingCap) {
      capped[r] = { requested: amount, sent: remainingCap, available, dailyCap, alreadyGot, tier };
      give = remainingCap;
    } else if (amount > available) {
      capped[r] = { requested: amount, sent: give, available };
    }
    if (give > 0) actual[r] = +give.toFixed(3);
  }
  if (Object.keys(capped).length > 0) {
    console.log(`[clan-treasury] CAPPED distribute in "${clan.name}" to ${targetId}:`, JSON.stringify(capped));
  }

  if (Object.keys(actual).length === 0) {
    // 2026-05-17: surface the actual blocking reason instead of the
    // generic "treasury empty" — leaders were getting confused when the
    // treasury was clearly funded but the receiver's tier cap was 0
    // (e.g. TH=1 hits the `new` tier with 0 TON/day). Build a human
    // hint from `capped` so the client can show why nothing was sent.
    const reasons = [];
    let blockedByTreasury = false;
    let blockedByCap = false;
    for (const [r, info] of Object.entries(capped)) {
      const isCap = info.dailyCap !== undefined;
      if (isCap) {
        blockedByCap = true;
        const remaining = Math.max(0, (info.dailyCap || 0) - (info.alreadyGot || 0));
        reasons.push(
          `${r}: cap ${info.dailyCap} (received ${info.alreadyGot} today, ${remaining} left, tier ${info.tier})`,
        );
      } else if ((info.available || 0) <= 0) {
        blockedByTreasury = true;
        reasons.push(`${r}: treasury empty (have ${info.available || 0})`);
      } else {
        reasons.push(`${r}: requested ${info.requested}, available ${info.available}`);
      }
    }
    let code = 'NOTHING_TO_DISTRIBUTE';
    let message = 'Nothing to distribute';
    if (blockedByCap && !blockedByTreasury) {
      code = 'RECEIVER_DAILY_CAP';
      // 2026-11-14 (eduard через Олега): у ТХ5 текст «прокачай ратушу» вводил в
      // заблуждение — это уже макс. тир. Пишем лимит, сколько получено и когда сброс.
      const fmtN = (n) => Math.floor(Number(n) || 0).toLocaleString('ru-RU');
      const capParts = Object.entries(capped)
        .filter(([, i]) => i.dailyCap !== undefined)
        .map(([r, i]) => `${r}: ${fmtN(i.alreadyGot)} / ${fmtN(i.dailyCap)}`);
      const cutoff = Math.floor(Date.now() / 1000) - 86400;
      const firstTs = (clan.treasuryLog || [])
        .filter(e => e?.type === 'distribute' && e.to === targetId && Number(e.ts) >= cutoff)
        .reduce((m, e) => Math.min(m, Number(e.ts)), Infinity);
      const waitSec = Number.isFinite(firstTs) ? Math.max(0, firstTs + 86400 - Math.floor(Date.now() / 1000)) : 0;
      const waitTxt = waitSec > 0 ? ` Лимит начнёт освобождаться через ~${Math.floor(waitSec / 3600)}ч ${Math.floor((waitSec % 3600) / 60)}м.` : '';
      const isMaxTier = String(tier).startsWith('full');
      message =
        `Получатель исчерпал суточный лимит получения из казны (${capParts.join(', ')} за 24ч).` +
        waitTxt +
        (isMaxTier
          ? ' Это максимальный уровень лимита (Ратуша 5).'
          : ` Лимит выше при Ратуше 5 и аккаунте старше 7 дней (сейчас: Ратуша ${thLevel || '?'}, ${Math.floor(accountAgeSecs(targetPlayer)/86400)} дн.).`);
    } else if (blockedByTreasury) {
      code = 'TREASURY_INSUFFICIENT';
      message = 'Clan treasury does not have enough of the requested resources.';
    }
    return res.status(400).json({
      error: message,
      code,
      hint: reasons.join('; ') || 'no positive amounts after caps',
      capped,
      receiver: {
        tier,
        thLevel,
        ageDays: ageDays != null ? +ageDays.toFixed(2) : null,
        dailyCaps,
        receivedToday,
      },
    });
  }

  for (const [r, v] of Object.entries(actual)) {
    treasury[r] = +((treasury[r] || 0) - v).toFixed(r === 'tons' ? 3 : 1); // 2026-11-10: TON не округлять до 0.1 (донат 0.051 давал +0.1 в казну)
  }

  const targetRes = { ...targetPlayer.resources };
  const targetTons = targetPlayer.tons || 0;
  for (const [r, v] of Object.entries(actual)) {
    if (r === 'tons') {
      const updTons = +(targetTons + v).toFixed(3);
      const wh = [
        ...(targetPlayer.walletHistory || []),
        { type: 'clan_receive', amount: v, note: `From ${clan.name} treasury`, timestamp: Math.floor(Date.now() / 1000), status: 'completed' },
      ];
      db.updatePlayer(targetId, { tons: updTons, walletHistory: wh });
    } else {
      targetRes[r] = +((targetRes[r] || 0) + v).toFixed(1);
    }
  }
  if (actual.gold || actual.food || actual.wood || actual.ore) {
    db.updatePlayer(targetId, { resources: targetRes });
  }

  if (isLoan) addClanLoan(clan, targetId, actual);

  const log = clan.treasuryLog || [];
  log.push({
    type: 'distribute',
    from: tid,
    to: targetId,
    amounts: { ...actual },
    ...(isLoan ? { loan: true } : {}),
    ts: Math.floor(Date.now() / 1000),
  });
  if (log.length > 2000) log.splice(0, log.length - 2000);

  clan.treasury = treasury;
  clan.treasuryLog = log;
  db.saveClan(clan);

  const tName = targetPlayer.username || targetId;
  // 2026-09-08: помечаем TON, пришедший игроку ИЗ КАЗНЫ, отдельным счётчиком.
  // Это не его заработок и не его депозит, а перевод от других игроков, поэтому
  // авто-вывод такой суммы должен упираться в ручную проверку — ровно так же,
  // как выигрыш у казино (gameTonWon).
  if ((actual.tons || 0) > 0) {
    const fresh = db.getPlayer(targetId);
    const prev = Number(fresh?.clanTonIn || 0);
    db.updatePlayer(targetId, { clanTonIn: +(prev + actual.tons).toFixed(4) });
    console.log(`[clan-antiabuse] clanTonIn ${targetId}: ${prev} -> ${(prev + actual.tons).toFixed(4)} (+${actual.tons})`);
  }
  console.log(`[clan-treasury] ${tid} ${isLoan ? 'LOANED' : 'distributed'} to ${tName} in "${clan.name}":`, actual);
  res.json({ success: true, treasury, distributed: actual, loan: isLoan, loanDebt: isLoan ? getClanLoan(clan, targetId) : undefined });
});

// --- POST /api/clan/donate ---
router.post('/donate', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });

  const player = db.getPlayer(tid);
  if (!player) return res.status(400).json({ error: 'Player not found' });
  if (assertNotDemo(player, res)) return;

  const { amounts } = req.body;
  if (!amounts) return res.status(400).json({ error: 'amounts required' });

  const treasury = clan.treasury || { ...EMPTY_TREASURY };
  const playerRes = { ...player.resources };
  let playerTons = player.tons || 0;
  const actual = {};

  for (const [r, v] of Object.entries(amounts)) {
    const amount = +v;
    if (!amount || amount <= 0 || !(r in treasury)) continue;
    if (r === 'tons') {
      // Olegka 2026-08-16: компенсационную бронь (player.lockedTons) НЕЛЬЗЯ донатить
      // в клан-казну — иначе она отмывается в выводимый TON через /distribute
      // (казна хранит просто число, «бронь» теряется). Разрешаем донат только
      // не-бронированных TON (как рынок/xfer/банк).
      const lockedT = Math.max(0, Number(player.lockedTons) || 0);
      const spendable = Math.max(0, +(playerTons - lockedT).toFixed(6));
      const give = Math.min(amount, spendable);
      if (give > 0) { actual.tons = +give.toFixed(3); playerTons = +(playerTons - give).toFixed(3); }
    } else {
      // Owner 2026-08-06: keep a non-spendable floor of 50k on gold/food/wood/ore.
      const FLOOR = ['gold', 'food', 'wood', 'ore'].includes(r) ? 50000 : 0;
      const spendable = Math.max(0, (playerRes[r] || 0) - FLOOR);
      const give = Math.min(amount, spendable);
      if (give > 0) { actual[r] = +give.toFixed(1); playerRes[r] = +((playerRes[r] || 0) - give).toFixed(1); }
    }
  }

  if (Object.keys(actual).length === 0) {
    return res.status(400).json({ error: 'Nothing to send — not enough resources' });
  }

  for (const [r, v] of Object.entries(actual)) {
    treasury[r] = +((treasury[r] || 0) + v).toFixed(r === 'tons' ? 3 : 1); // 2026-11-10: TON не округлять до 0.1 (донат 0.051 давал +0.1 в казну)
  }

  const donateUpdates = { resources: playerRes, tons: playerTons };
  if (actual.tons && actual.tons > 0) {
    donateUpdates.walletHistory = addSpendEntry(player, { type: 'clan_donate', amount: actual.tons, note: `→ ${clan.name}` });
  }
  db.updatePlayer(tid, donateUpdates);

  const now = Math.floor(Date.now() / 1000);
  const log = clan.treasuryLog || [];
  // 2026-04-28: store a SNAPSHOT (shallow clone) of `actual`, not a live
  // reference. Reporter 1288721249 (clan "Золотой клон") observed log rows
  // that did not match what `actual` was at log time (server-side console
  // showed `{food:4000, gold:2000, ...}` while persisted log entry held
  // `{food:12_004_000, gold:6_002_000, tons:7.5, ...}`). Treasury totals,
  // memberContributions and dailyContributions stayed correct (those iterate
  // values, not refs), but the visible "Последние операции" got polluted.
  // Cloning here makes the entry an immutable snapshot regardless of any
  // upstream code that may mutate `actual` afterwards.
  log.push({
    type: 'donate',
    from: tid,
    amounts: { ...actual },
    ts: now,
  });
  if (log.length > 2000) log.splice(0, log.length - 2000);

  const mc = clan.memberContributions || {};
  if (!mc[tid]) mc[tid] = {};
  for (const [r, v] of Object.entries(actual)) {
    mc[tid][r] = +((mc[tid][r] || 0) + v).toFixed(1);
  }
  clan.memberContributions = mc;

  const today = new Date().toISOString().slice(0, 10);
  const dc = clan.dailyContributions || {};
  if (!dc[tid]) dc[tid] = {};
  if (!dc[tid][today]) dc[tid][today] = {};
  for (const [r, v] of Object.entries(actual)) {
    dc[tid][today][r] = +((dc[tid][today][r] || 0) + v).toFixed(1);
  }
  clan.dailyContributions = dc;

  clan.treasury = treasury;
  clan.treasuryLog = log;
  db.saveClan(clan);

  console.log(`[clan-treasury] ${player.username || tid} donated to "${clan.name}":`, actual);
  res.json({ success: true, treasury, donated: actual });
});

// --- GET /api/clan/research ---
router.get('/research', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });

  const research = clan.research || {};
  const tree = {};
  for (const [id, tech] of Object.entries(CLAN_RESEARCH_TREE)) {
    const current = research[id] || 0;
    const check = canClanResearch(id, clan);
    tree[id] = {
      ...tech,
      currentLevel: current,
      nextCost: current < tech.maxLevel ? tech.costs[current] : null,
      canResearch: check.ok,
      reason: check.reason || null,
    };
  }

  const bonuses = getClanBonuses(tid);
  const levelBonuses = CLAN_LEVEL_BONUSES[clan.level] || {};

  res.json({ tree, research, bonuses, levelBonuses, clanLevel: clan.level });
});

// --- POST /api/clan/research ---
router.post('/research', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const clan = getClanForPlayer(tid);
  if (!clan) return res.status(400).json({ error: 'You are not in a clan' });

  const myRole = getMemberRole(clan, tid);
  if (!canChangeSettings(myRole)) {
    return res.status(403).json({ error: 'Only Leader and R1 can research' });
  }

  const { researchId } = req.body;
  if (!researchId) return res.status(400).json({ error: 'researchId required' });

  const check = canClanResearch(researchId, clan);
  if (!check.ok) return res.status(400).json({ error: check.reason });

  const tech = CLAN_RESEARCH_TREE[researchId];
  const treasury = clan.treasury || { ...EMPTY_TREASURY };
  for (const [r, amount] of Object.entries(check.cost)) {
    treasury[r] = +((treasury[r] || 0) - amount).toFixed(1);
  }

  const research = clan.research || {};
  research[researchId] = (research[researchId] || 0) + 1;

  const log = clan.treasuryLog || [];
  log.push({
    type: 'research',
    from: tid,
    amounts: { ...check.cost },
    techName: tech.name,
    newLevel: research[researchId],
    ts: Math.floor(Date.now() / 1000),
  });
  if (log.length > 2000) log.splice(0, log.length - 2000);

  clan.treasury = treasury;
  clan.research = research;
  clan.treasuryLog = log;
  db.saveClan(clan);

  console.log(`[clan-research] "${clan.name}": ${tech.name} -> lv${research[researchId]} by ${tid}`);
  res.json({ success: true, research, treasury });
});

export default router;
