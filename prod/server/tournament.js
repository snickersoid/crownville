// Weekly PvP Tournament module.
//
// Key differences from regular PvP (server/routes/battle.js):
// - REJECTED / TIMED-OUT challenges are FREE: no resources and no troops are
//   lost, only the rating delta is applied (technical defeat for the side
//   that didn't respond).
// - ACCEPTED matches DO cost real troops and the winner DOES loot resources
//   like in normal PvP, but at reduced rates:
//       * troop losses  = 30% of normal PvP losses  (-70% reduction)
//       * resource loot = 50% of normal PvP loot    (-50% reduction)
// - NO building damage, NO dome granted, NO daily-attack cooldown.
// - Clanmates cannot be matched in the tournament (same as PvP).
// - Rating delta is always applied for both participants.
// - Matches are accepted/rejected from a queue of "challenges" (auto-generated
//   by the system + optionally added by the player). Max 10 pending per
//   player + extra slots from bonus packs.
// - Prize pool (TON) is credited to player.tons when the tournament ends.
//
// State persistence (db.settings):
//   tournament:current      — { id, startAt, endAt, status, prizes:[100], minArmy, config, createdBy, poolAccumulator }
//   tournament:participants — { [playerId]: { rating, wins, losses, forfeits, lastBattleAt, joinedAt, resourcePacksBought, tonPacksBought, battleCharges, chargesUsed } }
//   tournament:challenges   — { [playerId]: [ { id, fromId, toId, createdAt, expiresAt, auto, status } ] }
//   tournament:history      — [ { id, startedAt, endedAt, winners:[{rank, playerId, name, rating, prize}] } ]
//   tournament:lastAutoGen  — timestamp of last auto-generation pass

import db from './db.js';
import { getResearchBonuses } from './research.js';
import { getHeroBonuses, getPlayerHeroBonuses } from './heroes.js';
import { getClanBonuses } from './clan-research.js';
import { getArmyPower, getTroopStats, TROOP_CONFIG } from './troops.js';
import { simulateBattle, calculateLosses, calculatePvPRewards } from './battle.js';
import {
  getFortressData,
  calcCityStats,
  getWarehouseCapacity,
  BUILDING_CONFIG,
} from './game.js';
import { addSpendEntry } from './wallet-history.js';
import { getClanForPlayer } from './clan.js';

const TROOP_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];

// ─── Config (tweakable from admin panel; these are defaults) ───
export const TOURNAMENT_CONFIG = {
  DURATION_DAYS: 7,
  // 24h window: players can log in once a day and batch-resolve challenges.
  // Auto-gen refills the queue every 5 minutes among opted-in players only.
  AUTO_GEN_INTERVAL_MS: 5 * 60 * 1000,
  AUTO_TARGET: 6,
  CHALLENGE_TIMEOUT_HOURS: 24,
  MAX_PENDING: 10,
  MIN_ARMY: 50,
  RATING_WIN_BASE: 10,
  RATING_WIN_MIN: 2,
  RATING_WIN_MAX: 50,
  RATING_LOSS: -3,
  RATING_FORFEIT: -3,
  // Walkover (timeout/reject): fixed rating — no power-ratio exploit vs AFK whales.
  RATING_WALKOVER_WIN: 2,
  PRIZE_POOL_TOTAL: 100,

  // Consequences for a REAL (accepted) fight.
  BATTLE: {
    LOSS_FACTOR: 0.3,       // troops actually lost = calculateLosses() * 0.3
    LOOT_FACTOR: 0.5,       // resources actually looted = normal PvP loot * 0.5
    ATK_MAX_LOSS_FRAC: 0.5, // cap of attacker's side-loss when they win
    DEF_MAX_LOSS_FRAC: 0.7, // cap of defender's side-loss when attacker wins
  },

  // ─── Bonus packs ───
  // Паки больше не дают постоянный бафф. Каждая покупка добавляет 1 "заряд"
  // (battleCharges). Заряд тратится при атаке (accept/attack-now) и даёт
  // разовый бонус: +50% к атаке армии атакующего, +30% к HP/обороне его
  // города на ЭТУ одну битву. В защите заряды не расходуются.
  // Количество покупок НЕ ограничено, цена растёт нелинейно (экспонента).
  // 50% цены идёт в призовой фонд, 50% — в систему (sink).
  BONUS_PACKS: {
    RESOURCE_BASE_PRICE: { gold: 5000, food: 3000, wood: 2000, ore: 1000 },
    RESOURCE_GROWTH: 1.35,       // exponential: price[n] = base * 1.35^n (1→5k, 5→16.7k, 10→70k)
    TON_BASE: 0.1,
    TON_GROWTH: 1.5,             // exponential: price[n] = 0.1 * 1.5^n (1→0.1, 5→0.506, 10→3.84, 15→29.2)
    // Per-charge buff applied only to the attacker of this one battle:
    ATTACK_MUL: 1.5,             // +50% к атаке армии
    DEFENSE_MUL: 1.3,            // +30% к HP/обороне города
    POOL_SHARE: 0.5,
  },

  // Лимит реальных боёв между одной парой игроков за календарный день (МСК).
  MAX_PAIR_BATTLES_PER_DAY: 3,
  // Лимит тех. побед (reject/timeout) на игрока в сутки (МСK) — anti-twink.
  MAX_WALKOVERS_PER_DAY: Math.max(1, parseInt(process.env.TOURNAMENT_MAX_WALKOVERS_PER_DAY || '15', 10) || 15),

  // Фиксированный power-boost: 1 TON × 3/день (МСК), ×2 сила армии на 1 атаку.
  POWER_BOOST: {
    PRICE_TON: 1,
    MAX_PER_DAY: 3,
    ATTACK_MUL: 2.0,
    DEFENSE_MUL: 1.0,
    POOL_SHARE: 0.5,
  },
};

// Default flat prize curve — sum = 100 TON across 100 places.
export function getDefaultPrizes() {
  const p = new Array(100).fill(0);
  p[0] = 10;
  p[1] = 7;
  p[2] = 5;
  for (let i = 3; i < 10; i++) p[i] = 3;
  for (let i = 10; i < 20; i++) p[i] = 1.5;
  for (let i = 20; i < 50; i++) p[i] = 0.75;
  for (let i = 50; i < 100; i++) p[i] = 0.39;
  return p;
}

// ─── Helpers ───

function now() { return Math.floor(Date.now() / 1000); }
function uuid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }

function getMskDateString() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' });
}

function getPairBattlesMap() {
  return db.getSetting('tournament:pairBattles') || {};
}
function setPairBattlesMap(v) {
  db.setSetting('tournament:pairBattles', v);
}
function pairKey(a, b) {
  return [String(a), String(b)].sort().join('|');
}
function getPairBattlesToday(id1, id2) {
  const date = getMskDateString();
  const map = getPairBattlesMap();
  return (map[date] || {})[pairKey(id1, id2)] || 0;
}
function canPairBattleToday(id1, id2) {
  return getPairBattlesToday(id1, id2) < TOURNAMENT_CONFIG.MAX_PAIR_BATTLES_PER_DAY;
}
function incrementPairBattle(id1, id2) {
  const date = getMskDateString();
  const map = getPairBattlesMap();
  if (!map[date]) map[date] = {};
  const key = pairKey(id1, id2);
  map[date][key] = (map[date][key] || 0) + 1;
  const dates = Object.keys(map).sort();
  while (dates.length > 3) delete map[dates.shift()];
  setPairBattlesMap(map);
}
function clearPairBattles() {
  db.setSetting('tournament:pairBattles', {});
}

function getWalkoversMap() {
  return db.getSetting('tournament:walkoversDaily') || {};
}
function setWalkoversMap(v) {
  db.setSetting('tournament:walkoversDaily', v);
}
function getWalkoversToday(playerId) {
  const date = getMskDateString();
  const map = getWalkoversMap();
  return (map[date] || {})[String(playerId)] || 0;
}
function incrementWalkoverToday(playerId) {
  const date = getMskDateString();
  const map = getWalkoversMap();
  if (!map[date]) map[date] = {};
  const key = String(playerId);
  map[date][key] = (map[date][key] || 0) + 1;
  const dates = Object.keys(map).sort();
  while (dates.length > 3) delete map[dates.shift()];
  setWalkoversMap(map);
}
function canEarnWalkoverToday(playerId) {
  return getWalkoversToday(playerId) < TOURNAMENT_CONFIG.MAX_WALKOVERS_PER_DAY;
}

function computeTopClansFromParticipants(participants) {
  const clanScores = {};
  for (const [playerId, p] of Object.entries(participants)) {
    const pl = db.getPlayer(playerId);
    const clanId = pl?.clanId;
    if (!clanId) continue;
    if (!clanScores[clanId]) {
      const clan = getClanForPlayer(playerId);
      clanScores[clanId] = {
        clanId,
        name: clan?.name || clanId,
        ratingSum: 0,
        members: 0,
      };
    }
    clanScores[clanId].ratingSum += Math.max(0, p.rating || 0);
    clanScores[clanId].members += 1;
  }
  return Object.values(clanScores)
    .sort((a, b) => (b.ratingSum - a.ratingSum) || (b.members - a.members))
    .slice(0, 3);
}

function getState() {
  return db.getSetting('tournament:current') || null;
}
function setState(v) {
  db.setSetting('tournament:current', v);
}
function getParticipants() {
  return db.getSetting('tournament:participants') || {};
}
function setParticipants(v) {
  db.setSetting('tournament:participants', v);
}
function getChallengesMap() {
  return db.getSetting('tournament:challenges') || {};
}
function setChallengesMap(v) {
  db.setSetting('tournament:challenges', v);
}
function getHistory() {
  return db.getSetting('tournament:history') || [];
}
function setHistory(v) {
  db.setSetting('tournament:history', v);
}

function totalTroops(troops) {
  if (!troops) return 0;
  return TROOP_TYPES.reduce((s, t) => s + (troops[t] || 0), 0);
}

// ─── Bonus pack helpers ───

function resourcePackPrice(index) {
  const cfg = TOURNAMENT_CONFIG.BONUS_PACKS;
  // Экспоненциальный рост: 1-й пак по base, каждый следующий ×GROWTH.
  const mult = Math.pow(cfg.RESOURCE_GROWTH, index);
  const base = cfg.RESOURCE_BASE_PRICE;
  return {
    gold: Math.ceil(base.gold * mult),
    food: Math.ceil(base.food * mult),
    wood: Math.ceil(base.wood * mult),
    ore: Math.ceil(base.ore * mult),
  };
}

function tonPackPrice(index) {
  const cfg = TOURNAMENT_CONFIG.BONUS_PACKS;
  const raw = cfg.TON_BASE * Math.pow(cfg.TON_GROWTH, index);
  return Math.round(raw * 100) / 100; // до 2 знаков
}

function getParticipantBuffs(playerId, participants = null) {
  participants = participants || getParticipants();
  const p = participants[playerId];
  if (!p) {
    return {
      resourcePacksBought: 0,
      tonPacksBought: 0,
      battleCharges: 0,
      powerCharges: 0,
      powerBoostsToday: 0,
      powerBoostDay: null,
    };
  }
  const mskDate = getMskDateString();
  const powerBoostsToday = p.powerBoostDay === mskDate ? (p.powerBoostsToday || 0) : 0;
  return {
    resourcePacksBought: p.resourcePacksBought || 0,
    tonPacksBought: p.tonPacksBought || 0,
    battleCharges: Math.max(0, p.battleCharges || 0),
    powerCharges: Math.max(0, p.powerCharges || 0),
    powerBoostsToday,
    powerBoostDay: p.powerBoostDay || null,
  };
}

function getMaxPendingFor(_playerId) {
  // Outgoing cap (manual "find opponent" + auto-gen as sender).
  return TOURNAMENT_CONFIG.MAX_PENDING;
}

function getMaxIncomingFor(_playerId) {
  return TOURNAMENT_CONFIG.AUTO_TARGET;
}

function countPendingIncoming(playerId, map = null) {
  map = map || getChallengesMap();
  return (map[playerId] || []).filter(c => c.status === 'pending' && c.toId === playerId).length;
}

function countPendingOutgoing(playerId, map = null) {
  map = map || getChallengesMap();
  return (map[playerId] || []).filter(c => c.status === 'pending' && c.fromId === playerId).length;
}

function ensurePoolAccumulator(state) {
  if (!state.poolAccumulator) {
    state.poolAccumulator = {
      tons: 0,
      resources: { gold: 0, food: 0, wood: 0, ore: 0 },
    };
  }
  if (!state.poolAccumulator.resources) {
    state.poolAccumulator.resources = { gold: 0, food: 0, wood: 0, ore: 0 };
  }
  return state;
}

// Pre-computed effective power of a player (army + research + hero + clan bonuses).
export function computePlayerPower(playerId) {
  const p = db.getPlayer(playerId);
  if (!p || !p.troops) return { power: 0, totalUnits: 0 };
  const rb = getResearchBonuses(p.research);
  const hb = getPlayerHeroBonuses(p);
  const cb = getClanBonuses(playerId);
  const power = getArmyPower(p.troops, rb, hb, cb);
  return { power, totalUnits: totalTroops(p.troops) };
}

// ─── Lifecycle ───

export function startTournament(opts = {}) {
  const existing = getState();
  if (existing && existing.status === 'active') {
    return { error: 'already_active', message: 'A tournament is already running. End it first.' };
  }
  const cfg = { ...TOURNAMENT_CONFIG, ...(opts.config || {}) };
  const durationSec = (opts.durationDays || cfg.DURATION_DAYS) * 86400;
  const startAt = now();
  const endAt = startAt + durationSec;
  const prizes = Array.isArray(opts.prizes) && opts.prizes.length === 100
    ? opts.prizes.map(v => +(+v || 0).toFixed(4))
    : getDefaultPrizes();
  const prizeSum = +prizes.reduce((s, v) => s + v, 0).toFixed(4);

  const state = {
    id: `t_${startAt}`,
    startAt,
    endAt,
    status: 'active',
    prizes,
    prizeSum,
    minArmy: cfg.MIN_ARMY,
    config: cfg,
    createdBy: opts.createdBy || null,
    createdAt: startAt,
    poolAccumulator: {
      tons: 0,
      resources: { gold: 0, food: 0, wood: 0, ore: 0 },
      purchases: { resource: 0, ton: 0 },
      grossTons: 0,
      grossResources: { gold: 0, food: 0, wood: 0, ore: 0 },
    },
  };
  setState(state);
  setParticipants({});
  setChallengesMap({});
  clearPairBattles();
  db.setSetting('tournament:walkoversDaily', {});
  db.setSetting('tournament:lastAutoGen', 0);
  // Турнир запущен — убираем предшествующий announcement (если был).
  db.setSetting('tournament:announcement', null);
  console.log(`[tournament] Started id=${state.id}, endAt=${new Date(endAt * 1000).toISOString()}, prizeSum=${prizeSum}`);
  return { ok: true, state };
}

// ─── Announcement (тизер до запуска турнира) ───
// Позволяет показать игрокам плавающую кнопку с обратным отсчётом «скоро»
// без фактического старта турнира. Анонс автоматически очищается при
// запуске реального турнира (startTournament) и игнорируется если турнир
// уже активен.
export function getAnnouncement() {
  const a = db.getSetting('tournament:announcement');
  if (!a || !a.startsAt) return null;
  if (a.startsAt <= now()) return null; // устарел
  return a;
}

export function setAnnouncement({ hoursAhead, startsAt, message, title } = {}) {
  const current = getState();
  if (current && current.status === 'active') {
    return { error: 'already_active', message: 'Турнир уже идёт — анонс не нужен.' };
  }
  const when = startsAt
    ? Math.floor(Number(startsAt))
    : now() + Math.max(1, Math.min(24 * 14, Number(hoursAhead) || 24)) * 3600;
  const data = {
    startsAt: when,
    title: title || 'Скоро турнир',
    message: message || 'Битва всех игроков. Готовьтесь!',
    setAt: now(),
  };
  db.setSetting('tournament:announcement', data);
  console.log(`[tournament] Announcement set: startsAt=${new Date(when * 1000).toISOString()} msg="${data.message}"`);
  return { ok: true, announcement: data };
}

export function clearAnnouncement() {
  db.setSetting('tournament:announcement', null);
  return { ok: true };
}

// Вызывается из tick в index.js. Если есть запланированный анонс и время
// старта наступило — стартуем турнир автоматически и чистим анонс.
export function checkAnnouncementTrigger() {
  const a = db.getSetting('tournament:announcement');
  if (!a || !a.startsAt) return { triggered: false };
  if (a.startsAt > now()) return { triggered: false };
  const current = getState();
  if (current && current.status === 'active') {
    db.setSetting('tournament:announcement', null);
    return { triggered: false, reason: 'already_active' };
  }
  console.log(`[tournament] Announcement time reached — auto-starting tournament`);
  const res = startTournament({ createdBy: 'auto-announcement' });
  if (res?.ok) {
    // моментально раздаём первый пул вызовов
    db.setSetting('tournament:lastAutoGen', 0);
    try { autoGenerateChallenges(); } catch (e) { console.error('[tournament] initial auto-gen failed:', e.message); }
    return { triggered: true, state: res.state };
  }
  return { triggered: false, error: res?.error };
}

export function endTournament(opts = {}) {
  const state = getState();
  if (!state || state.status !== 'active') {
    return { error: 'no_active', message: 'No active tournament to end.' };
  }

  const participants = getParticipants();
  const leaderboard = Object.entries(participants)
    .map(([playerId, p]) => ({ playerId, ...p }))
    .filter(e => e.rating !== undefined)
    .sort((a, b) => {
      if ((b.rating || 0) !== (a.rating || 0)) return (b.rating || 0) - (a.rating || 0);
      if ((b.wins || 0) !== (a.wins || 0)) return (b.wins || 0) - (a.wins || 0);
      return (a.joinedAt || 0) - (b.joinedAt || 0);
    });

  const winners = [];
  const prizes = state.prizes || getDefaultPrizes();
  const ts = now();
  const acc = (state.poolAccumulator || { tons: 0, resources: { gold: 0, food: 0, wood: 0, ore: 0 } });
  const poolTons = +(acc.tons || 0);
  const poolRes = acc.resources || { gold: 0, food: 0, wood: 0, ore: 0 };
  const prizesSum = prizes.reduce((s, v) => s + v, 0) || 1;

  for (let i = 0; i < Math.min(prizes.length, leaderboard.length); i++) {
    const entry = leaderboard[i];
    const prize = +prizes[i];
    const share = prizes[i] / prizesSum;
    const bonusTons = prize > 0 ? +(poolTons * share).toFixed(4) : 0;
    const bonusRes = {
      gold: prize > 0 ? Math.floor((poolRes.gold || 0) * share) : 0,
      food: prize > 0 ? Math.floor((poolRes.food || 0) * share) : 0,
      wood: prize > 0 ? Math.floor((poolRes.wood || 0) * share) : 0,
      ore: prize > 0 ? Math.floor((poolRes.ore || 0) * share) : 0,
    };
    const totalTons = +(prize + bonusTons).toFixed(4);
    const anyRes = bonusRes.gold || bonusRes.food || bonusRes.wood || bonusRes.ore;
    if (!totalTons && !anyRes) continue;

    const player = db.getPlayer(entry.playerId);
    if (!player) continue;
    const patch = {};
    if (totalTons > 0) patch.tons = +((player.tons || 0) + totalTons).toFixed(4);
    if (anyRes) {
      const r = { ...(player.resources || {}) };
      r.gold = (r.gold || 0) + bonusRes.gold;
      r.food = (r.food || 0) + bonusRes.food;
      r.wood = (r.wood || 0) + bonusRes.wood;
      r.ore = (r.ore || 0) + bonusRes.ore;
      patch.resources = r;
    }
    const walletHistory = [...(player.walletHistory || [])];
    if (prize > 0) {
      walletHistory.push({
        type: 'tournament_prize',
        amount: prize,
        note: `Tournament #${state.id} — place ${i + 1}`,
        timestamp: ts,
        status: 'completed',
      });
    }
    if (bonusTons > 0 || anyRes) {
      walletHistory.push({
        type: 'tournament_pool_bonus',
        amount: bonusTons,
        note: `Tournament pool bonus rank ${i + 1}: +${bonusTons} GRAM +${bonusRes.gold}g +${bonusRes.food}f +${bonusRes.wood}w +${bonusRes.ore}ore`,
        timestamp: ts,
        status: 'completed',
      });
    }
    patch.walletHistory = walletHistory;
    db.updatePlayer(entry.playerId, patch);

    winners.push({
      rank: i + 1,
      playerId: entry.playerId,
      name: player.displayName || player.username || 'Player',
      rating: entry.rating || 0,
      wins: entry.wins || 0,
      losses: entry.losses || 0,
      prize,
      poolBonusTons: bonusTons,
      poolBonusResources: bonusRes,
      resourcePacksBought: entry.resourcePacksBought || 0,
      tonPacksBought: entry.tonPacksBought || 0,
      battleCharges: entry.battleCharges || 0,
      chargesUsed: entry.chargesUsed || 0,
    });
    console.log(`[tournament] Prize credited: rank ${i + 1} → ${entry.playerId} (${player.displayName || player.username}) = ${prize}+${bonusTons} TON, +${bonusRes.gold}g +${bonusRes.food}f +${bonusRes.wood}w +${bonusRes.ore}ore`);
  }

  const history = getHistory();
  history.push({
    id: state.id,
    startedAt: state.startAt,
    endedAt: ts,
    prizeSum: state.prizeSum,
    participantCount: countOptedInParticipants(participants),
    winners,
    poolAccumulator: state.poolAccumulator || null,
  });
  if (history.length > 50) history.splice(0, history.length - 50);
  setHistory(history);

  const topClans = computeTopClansFromParticipants(participants);
  if (topClans.length > 0) {
    db.setSetting('kingTournamentQualifiers', {
      clanIds: topClans.map(c => c.clanId),
      clans: topClans,
      tournamentId: state.id,
      setAt: ts,
    });
    console.log(`[tournament] King qualifiers set: ${topClans.map(c => `${c.name}(${c.ratingSum})`).join(', ')}`);
  }

  setState({ ...state, status: 'ended', endedAt: ts, topClans });
  setParticipants({});
  setChallengesMap({});
  clearPairBattles();

  console.log(`[tournament] Ended id=${state.id}, winners=${winners.length}, participants=${Object.keys(participants).length}`);
  return { ok: true, winners, participantCount: Object.keys(participants).length };
}

export function cancelTournament(reason = 'cancelled') {
  const state = getState();
  if (!state || state.status !== 'active') return { error: 'no_active' };
  setState({ ...state, status: 'cancelled', endedAt: now(), cancelReason: reason });
  setParticipants({});
  setChallengesMap({});
  clearPairBattles();
  console.log(`[tournament] Cancelled id=${state.id}, reason=${reason}`);
  return { ok: true };
}

export function updatePrizes(newPrizes) {
  const state = getState();
  if (!state || state.status !== 'active') return { error: 'no_active' };
  if (!Array.isArray(newPrizes) || newPrizes.length !== 100) {
    return { error: 'bad_prizes', message: 'Prizes array must contain exactly 100 values.' };
  }
  const cleaned = newPrizes.map(v => +(+v || 0).toFixed(4));
  const sum = +cleaned.reduce((s, v) => s + v, 0).toFixed(4);
  state.prizes = cleaned;
  state.prizeSum = sum;
  setState(state);
  return { ok: true, prizeSum: sum };
}

// ─── Participant registration ───

// Отсекает всех не-реальных игроков: системные/ботовые/NPC аккаунты.
// Турнир — ТОЛЬКО для живых людей.
function isRealPlayerAccount(p) {
  if (!p) return false;
  if (p.isBot || p.isNpc || p.banned) return false;
  const pid = String(p.telegramId || p.id || '');
  if (!pid) return false;
  if (pid === 'SYSTEM') return false;
  if (pid.startsWith('bot_')) return false;
  if (pid.startsWith('npc_')) return false;
  return true;
}

function isOptedIn(playerId) {
  const p = getParticipants()[playerId];
  return !!(p && p.optedIn);
}

function countOptedInParticipants(participants = getParticipants()) {
  return Object.values(participants).filter(p => p.optedIn).length;
}

function defaultParticipantFields() {
  return {
    rating: 0,
    wins: 0,
    walkovers: 0,
    losses: 0,
    forfeits: 0,
    lastBattleAt: 0,
    joinedAt: now(),
    optedIn: false,
    optedInAt: 0,
    resourcePacksBought: 0,
    tonPacksBought: 0,
    battleCharges: 0,
    powerCharges: 0,
    powerBoostDay: null,
    powerBoostsToday: 0,
    chargesUsed: 0,
    powerChargesUsed: 0,
  };
}

function ensureParticipant(playerId, opts = {}) {
  const state = getState();
  if (!state || state.status !== 'active') return null;
  const participants = getParticipants();
  const existing = participants[playerId];
  if (existing && !opts.optedIn && !opts.forceOptIn) return existing;

  const p = db.getPlayer(playerId);
  if (!isRealPlayerAccount(p)) return null;
  if (totalTroops(p.troops) < (state.minArmy || TOURNAMENT_CONFIG.MIN_ARMY)) return null;

  const shouldOptIn = !!(opts.optedIn || opts.forceOptIn);
  participants[playerId] = {
    ...defaultParticipantFields(),
    ...(existing || {}),
    optedIn: shouldOptIn || existing?.optedIn || false,
    optedInAt: shouldOptIn && !existing?.optedIn ? now() : (existing?.optedInAt || 0),
    joinedAt: existing?.joinedAt || now(),
  };
  setParticipants(participants);
  return participants[playerId];
}

/** Explicit opt-in — required before auto-matching and manual find. */
export function optInToTournament(playerId) {
  const state = getState();
  if (!state || state.status !== 'active') return { error: 'no_active' };
  if (!isEligible(playerId)) {
    return { error: 'not_eligible', message: `Нужно минимум ${state.minArmy || TOURNAMENT_CONFIG.MIN_ARMY} юнитов в армии.` };
  }
  ensureParticipant(playerId, { optedIn: true });
  console.log(`[tournament] ${playerId} opted in`);
  return { ok: true, me: getParticipants()[playerId] };
}

function isEligible(playerId) {
  const state = getState();
  if (!state || state.status !== 'active') return false;
  const p = db.getPlayer(playerId);
  if (!isRealPlayerAccount(p)) return false;
  if (totalTroops(p.troops) < (state.minArmy || TOURNAMENT_CONFIG.MIN_ARMY)) return false;
  return true;
}

// ─── Bonus packs: purchases ───

// Найти номер места в итоговом призовом распределении, показать макс призы.
function getTopPrizeSummary() {
  const state = getState();
  const prizes = state?.prizes || [];
  const sorted = [...prizes].sort((a, b) => b - a);
  return {
    first: sorted[0] || 0,
    top10: sorted.slice(0, 10).reduce((s, v) => s + v, 0),
    total: prizes.reduce((s, v) => s + v, 0),
  };
}

export function getBonusPackInfo(playerId) {
  const state = getState();
  const active = !!state && state.status === 'active';
  const cfg = TOURNAMENT_CONFIG.BONUS_PACKS;
  const pcfg = TOURNAMENT_CONFIG.POWER_BOOST;
  const buffs = getParticipantBuffs(playerId);
  const topPrize = getTopPrizeSummary();
  return {
    active,
    buffs,
    resource: {
      owned: buffs.resourcePacksBought,
      nextPrice: resourcePackPrice(buffs.resourcePacksBought),
      nextIndex: buffs.resourcePacksBought + 1,
    },
    ton: {
      owned: buffs.tonPacksBought,
      nextPrice: tonPackPrice(buffs.tonPacksBought),
      nextIndex: buffs.tonPacksBought + 1,
    },
    powerBoost: {
      price: pcfg.PRICE_TON,
      maxPerDay: pcfg.MAX_PER_DAY,
      boughtToday: buffs.powerBoostsToday,
      remainingToday: Math.max(0, pcfg.MAX_PER_DAY - buffs.powerBoostsToday),
      powerCharges: buffs.powerCharges,
      attackMul: pcfg.ATTACK_MUL,
    },
    chargeEffect: {
      attackMul: cfg.ATTACK_MUL,   // 1.5 (+50%)
      defenseMul: cfg.DEFENSE_MUL, // 1.3 (+30%)
    },
    poolShare: cfg.POOL_SHARE,
    poolAccumulator: state?.poolAccumulator || null,
    topPrize,
  };
}

export function buyResourcePack(playerId) {
  const state = getState();
  if (!state || state.status !== 'active') return { error: 'no_active' };
  if (!isEligible(playerId)) return { error: 'not_eligible', message: `Нужно минимум ${state.minArmy} юнитов чтобы участвовать.` };
  ensureParticipant(playerId, { optedIn: true });

  const participants = getParticipants();
  const pInfo = participants[playerId] || {};
  const current = pInfo.resourcePacksBought || 0;
  const cfg = TOURNAMENT_CONFIG.BONUS_PACKS;

  const price = resourcePackPrice(current);
  const player = db.getPlayer(playerId);
  if (!player) return { error: 'no_player' };
  const res = { ...(player.resources || {}) };
  if ((res.gold || 0) < price.gold || (res.food || 0) < price.food ||
      (res.wood || 0) < price.wood || (res.ore || 0) < price.ore) {
    return { error: 'insufficient_resources', message: 'Недостаточно ресурсов.', price };
  }

  res.gold = (res.gold || 0) - price.gold;
  res.food = (res.food || 0) - price.food;
  res.wood = (res.wood || 0) - price.wood;
  res.ore = (res.ore || 0) - price.ore;
  const wh = [...(player.walletHistory || [])];
  wh.push({
    type: 'tournament_pack_resource',
    amount: 0,
    note: `Tournament resource pack #${current + 1}: -${price.gold}g -${price.food}f -${price.wood}w -${price.ore}ore`,
    timestamp: now(),
    status: 'completed',
  });
  db.updatePlayer(playerId, { resources: res, walletHistory: wh });

  const share = cfg.POOL_SHARE;
  const curState = ensurePoolAccumulator(getState() || state);
  const acc = curState.poolAccumulator;
  acc.resources.gold = (acc.resources.gold || 0) + Math.floor(price.gold * share);
  acc.resources.food = (acc.resources.food || 0) + Math.floor(price.food * share);
  acc.resources.wood = (acc.resources.wood || 0) + Math.floor(price.wood * share);
  acc.resources.ore = (acc.resources.ore || 0) + Math.floor(price.ore * share);
  if (!acc.grossResources) acc.grossResources = { gold: 0, food: 0, wood: 0, ore: 0 };
  acc.grossResources.gold += price.gold;
  acc.grossResources.food += price.food;
  acc.grossResources.wood += price.wood;
  acc.grossResources.ore += price.ore;
  if (!acc.purchases) acc.purchases = { resource: 0, ton: 0 };
  acc.purchases.resource = (acc.purchases.resource || 0) + 1;
  setState({ ...curState });

  const freshParticipants = getParticipants();
  freshParticipants[playerId] = {
    rating: 0, wins: 0, walkovers: 0, losses: 0, forfeits: 0, lastBattleAt: 0, joinedAt: now(),
    resourcePacksBought: 0, tonPacksBought: 0, battleCharges: 0, chargesUsed: 0,
    ...(freshParticipants[playerId] || {}),
    resourcePacksBought: current + 1,
    battleCharges: ((freshParticipants[playerId] || {}).battleCharges || 0) + 1,
  };
  setParticipants(freshParticipants);

  const buffs = getParticipantBuffs(playerId, freshParticipants);
  console.log(`[tournament] Resource pack #${current + 1} purchased by ${playerId} → charges=${buffs.battleCharges}`);
  return { ok: true, packNumber: current + 1, price, buffs };
}

export function buyTonPack(playerId) {
  const state = getState();
  if (!state || state.status !== 'active') return { error: 'no_active' };
  if (!isEligible(playerId)) return { error: 'not_eligible', message: `Нужно минимум ${state.minArmy} юнитов чтобы участвовать.` };
  ensureParticipant(playerId, { optedIn: true });

  const participants = getParticipants();
  const pInfo = participants[playerId] || {};
  const current = pInfo.tonPacksBought || 0;
  const cfg = TOURNAMENT_CONFIG.BONUS_PACKS;

  const price = tonPackPrice(current);
  const player = db.getPlayer(playerId);
  if (!player) return { error: 'no_player' };
  if ((player.tons || 0) + 1e-9 < price) return { error: 'insufficient_tons', message: 'Недостаточно GRAM.', price };
  // TOURREAL-1212: часть цены идёт в призовой фонд (выводимый), поэтому только реальные GRAM.
  const realTons = Math.max(0, +((player.tons || 0) - Math.max(0, Number(player.lockedTons) || 0)).toFixed(4));
  if (realTons + 1e-9 < price) {
    return { error: 'Not enough GRAM', code: 'COMP_TON_NOT_ALLOWED', message: 'Турнирные паки и буст силы — только за реальные GRAM, бонусный баланс не подходит.', price, need: price, have: realTons };
  }

  const newTons = +((player.tons || 0) - price).toFixed(4);
  const wh = addSpendEntry(player, {
    type: 'tournament_pack_ton',
    amount: price,
    note: `Tournament GRAM pack #${current + 1}`,
  });
  db.updatePlayer(playerId, { tons: newTons, walletHistory: wh });

  const share = cfg.POOL_SHARE;
  const curState = ensurePoolAccumulator(getState() || state);
  const acc = curState.poolAccumulator;
  acc.tons = +((acc.tons || 0) + price * share).toFixed(4);
  acc.grossTons = +((acc.grossTons || 0) + price).toFixed(4);
  if (!acc.purchases) acc.purchases = { resource: 0, ton: 0 };
  acc.purchases.ton = (acc.purchases.ton || 0) + 1;
  setState({ ...curState });

  const freshParticipants = getParticipants();
  freshParticipants[playerId] = {
    rating: 0, wins: 0, walkovers: 0, losses: 0, forfeits: 0, lastBattleAt: 0, joinedAt: now(),
    resourcePacksBought: 0, tonPacksBought: 0, battleCharges: 0, chargesUsed: 0,
    ...(freshParticipants[playerId] || {}),
    tonPacksBought: current + 1,
    battleCharges: ((freshParticipants[playerId] || {}).battleCharges || 0) + 1,
  };
  setParticipants(freshParticipants);

  const buffs = getParticipantBuffs(playerId, freshParticipants);
  console.log(`[tournament] TON pack #${current + 1} (${price} TON) purchased by ${playerId} → charges=${buffs.battleCharges}`);
  return { ok: true, packNumber: current + 1, price, buffs };
}

export function buyPowerBoost(playerId) {
  const state = getState();
  if (!state || state.status !== 'active') return { error: 'no_active' };
  if (!isEligible(playerId)) return { error: 'not_eligible', message: `Нужно минимум ${state.minArmy} юнитов чтобы участвовать.` };
  ensureParticipant(playerId, { optedIn: true });

  const participants = getParticipants();
  const pInfo = participants[playerId] || {};
  const cfg = TOURNAMENT_CONFIG.POWER_BOOST;
  const mskDate = getMskDateString();
  const boughtToday = pInfo.powerBoostDay === mskDate ? (pInfo.powerBoostsToday || 0) : 0;
  if (boughtToday >= cfg.MAX_PER_DAY) {
    return {
      error: 'daily_limit',
      message: `Лимит power-boost: ${cfg.MAX_PER_DAY} покупки в день (МСК).`,
      limit: cfg.MAX_PER_DAY,
      boughtToday,
    };
  }

  const price = cfg.PRICE_TON;
  const player = db.getPlayer(playerId);
  if (!player) return { error: 'no_player' };
  if ((player.tons || 0) + 1e-9 < price) return { error: 'insufficient_tons', message: 'Недостаточно GRAM.', price };
  // TOURREAL-1212: часть цены идёт в призовой фонд (выводимый), поэтому только реальные GRAM.
  const realTons = Math.max(0, +((player.tons || 0) - Math.max(0, Number(player.lockedTons) || 0)).toFixed(4));
  if (realTons + 1e-9 < price) {
    return { error: 'Not enough GRAM', code: 'COMP_TON_NOT_ALLOWED', message: 'Турнирные паки и буст силы — только за реальные GRAM, бонусный баланс не подходит.', price, need: price, have: realTons };
  }

  const newTons = +((player.tons || 0) - price).toFixed(4);
  const wh = addSpendEntry(player, {
    type: 'tournament_power_boost',
    amount: price,
    note: `Tournament power boost (${boughtToday + 1}/${cfg.MAX_PER_DAY} today)`,
  });
  db.updatePlayer(playerId, { tons: newTons, walletHistory: wh });

  const share = cfg.POOL_SHARE;
  const curState = ensurePoolAccumulator(getState() || state);
  const acc = curState.poolAccumulator;
  acc.tons = +((acc.tons || 0) + price * share).toFixed(4);
  acc.grossTons = +((acc.grossTons || 0) + price).toFixed(4);
  if (!acc.purchases) acc.purchases = { resource: 0, ton: 0, power: 0 };
  acc.purchases.power = (acc.purchases.power || 0) + 1;
  setState({ ...curState });

  const freshParticipants = getParticipants();
  freshParticipants[playerId] = {
    rating: 0, wins: 0, walkovers: 0, losses: 0, forfeits: 0, lastBattleAt: 0, joinedAt: now(),
    resourcePacksBought: 0, tonPacksBought: 0, battleCharges: 0, powerCharges: 0,
    powerBoostDay: null, powerBoostsToday: 0, chargesUsed: 0, powerChargesUsed: 0,
    ...(freshParticipants[playerId] || {}),
    powerBoostDay: mskDate,
    powerBoostsToday: boughtToday + 1,
    powerCharges: ((freshParticipants[playerId] || {}).powerCharges || 0) + 1,
  };
  setParticipants(freshParticipants);

  const buffs = getParticipantBuffs(playerId, freshParticipants);
  console.log(`[tournament] Power boost (${price} TON) purchased by ${playerId} → powerCharges=${buffs.powerCharges}, today=${buffs.powerBoostsToday}`);
  return { ok: true, price, buffs, boughtToday: buffs.powerBoostsToday, remainingToday: cfg.MAX_PER_DAY - buffs.powerBoostsToday };
}

// ─── Challenges ───

function getPlayerChallenges(playerId, map) {
  map = map || getChallengesMap();
  return map[playerId] || [];
}

function pendingChallengesFor(playerId, direction = 'incoming', map = null) {
  map = map || getChallengesMap();
  const all = map[playerId] || [];
  return all.filter(c => {
    if (c.status !== 'pending') return false;
    if (direction === 'incoming') return c.toId === playerId;
    if (direction === 'outgoing') return c.fromId === playerId;
    return true;
  });
}

function storeChallenge(ch) {
  const map = getChallengesMap();
  for (const sideId of [ch.fromId, ch.toId]) {
    if (!map[sideId]) map[sideId] = [];
    map[sideId].push({ ...ch });
    if (map[sideId].length > 50) map[sideId].splice(0, map[sideId].length - 50);
  }
  setChallengesMap(map);
}

function updateChallenge(challengeId, patch) {
  const map = getChallengesMap();
  let changed = false;
  for (const sideId of Object.keys(map)) {
    const list = map[sideId];
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === challengeId) {
        list[i] = { ...list[i], ...patch };
        changed = true;
      }
    }
  }
  if (changed) setChallengesMap(map);
  return changed;
}

function findChallenge(challengeId, playerId = null) {
  const map = getChallengesMap();
  const list = playerId ? (map[playerId] || []) : Object.values(map).flat();
  return list.find(c => c.id === challengeId) || null;
}

function countPendingForPair(fromId, toId, map = null) {
  map = map || getChallengesMap();
  const list = map[fromId] || [];
  return list.filter(c => c.status === 'pending' && ((c.fromId === fromId && c.toId === toId) || (c.fromId === toId && c.toId === fromId))).length;
}

function sameClan(id1, id2) {
  if (!id1 || !id2 || id1 === id2) return false;
  const a = db.getPlayer(id1);
  const b = db.getPlayer(id2);
  const c1 = a?.clanId;
  const c2 = b?.clanId;
  return !!(c1 && c2 && c1 === c2);
}

function cancelChallenge(ch, reason) {
  updateChallenge(ch.id, {
    status: 'cancelled',
    resolvedAt: now(),
    reason: reason || 'cancelled',
  });
}

function recountFromHistory(playerId, startAt) {
  const history = (db.getPlayer(playerId)?.tournamentHistory || [])
    .filter(h => (h.timestamp || 0) >= startAt);
  let rating = 0;
  let wins = 0;
  let walkovers = 0;
  let losses = 0;
  let forfeits = 0;
  for (const h of history) {
    if (h.forfeit) {
      if (h.winner === 'me') walkovers++;
      else {
        losses++;
        if (h.forfeitedBy === playerId) forfeits++;
      }
    } else {
      rating += h.ratingDelta || 0;
      if (h.winner === 'me') wins++;
      else losses++;
    }
  }
  return { rating, wins, walkovers, losses, forfeits };
}

function purgePendingChallengesForRemoved(validIds) {
  const map = getChallengesMap();
  const seen = new Set();
  let purged = 0;
  for (const list of Object.values(map)) {
    for (const c of list) {
      if (c.status !== 'pending' || seen.has(c.id)) continue;
      seen.add(c.id);
      if (!validIds.has(c.fromId) || !validIds.has(c.toId) || !isOptedIn(c.fromId) || !isOptedIn(c.toId)) {
        cancelChallenge(c, 'purge_non_participant');
        purged++;
      }
    }
  }
  return purged;
}

/** Recalc ratings from real battles only; drop auto-registered twinks with no real fights. */
export function recalculateTournamentRatings() {
  const state = getState();
  if (!state || state.status !== 'active') return { error: 'no_active' };
  const startAt = state.startAt;
  const participants = getParticipants();
  const stats = { updated: 0, removed: 0, grandfathered: 0, ratingBefore: 0, ratingAfter: 0 };

  for (const [playerId, p] of Object.entries({ ...participants })) {
    stats.ratingBefore += p.rating || 0;
    const rec = recountFromHistory(playerId, startAt);
    const grandfatherOptIn = rec.wins > 0;
    const keep = p.optedIn || grandfatherOptIn;

    if (!keep) {
      delete participants[playerId];
      stats.removed++;
      continue;
    }

    participants[playerId] = {
      ...p,
      ...rec,
      optedIn: !!(p.optedIn || grandfatherOptIn),
      optedInAt: p.optedInAt || (grandfatherOptIn ? p.joinedAt || now() : 0),
    };
    if (grandfatherOptIn && !p.optedIn) stats.grandfathered++;
    stats.ratingAfter += rec.rating;
    stats.updated++;
  }

  setParticipants(participants);
  const purgedChallenges = purgePendingChallengesForRemoved(new Set(Object.keys(participants)));
  console.log(`[tournament] recalc: updated=${stats.updated} removed=${stats.removed} grandfather=${stats.grandfathered} purged=${purgedChallenges} rating ${stats.ratingBefore}→${stats.ratingAfter}`);
  return { ok: true, ...stats, purgedChallenges };
}

function createChallenge(fromId, toId, opts = {}) {
  if (!fromId || !toId || fromId === toId) return null;
  if (sameClan(fromId, toId)) return null;
  const state = getState();
  if (!state || state.status !== 'active') return null;
  if (!isEligible(fromId) || !isEligible(toId)) return null;
  if (!isOptedIn(fromId)) return null;
  if (opts.auto && !isOptedIn(toId)) return null;
  ensureParticipant(fromId);
  if (isOptedIn(toId)) ensureParticipant(toId);

  const map = getChallengesMap();
  const fromOutgoing = countPendingOutgoing(fromId, map);
  const toIncoming = countPendingIncoming(toId, map);
  if (fromOutgoing >= getMaxPendingFor(fromId)) return null;
  if (toIncoming >= getMaxIncomingFor(toId)) return null;
  if (countPendingForPair(fromId, toId, map) > 0) return null;
  if (!canPairBattleToday(fromId, toId)) return null;

  const ch = {
    id: uuid(),
    fromId,
    toId,
    createdAt: now(),
    expiresAt: now() + TOURNAMENT_CONFIG.CHALLENGE_TIMEOUT_HOURS * 3600,
    auto: !!opts.auto,
    status: 'pending',
  };
  storeChallenge(ch);
  return ch;
}

export function findOpponentForPlayer(playerId) {
  const state = getState();
  if (!state || state.status !== 'active') return { error: 'no_active' };
  if (!isEligible(playerId)) return { error: 'not_eligible', message: `Need at least ${state.minArmy} troops to participate.` };
  if (!isOptedIn(playerId)) {
    return { error: 'not_opted_in', message: 'Сначала нажми «Участвовать в турнире» — без этого вызовы не отправляются.' };
  }

  const map = getChallengesMap();
  const existingPairs = new Set();
  for (const c of (map[playerId] || [])) {
    if (c.status === 'pending') {
      existingPairs.add(c.fromId === playerId ? c.toId : c.fromId);
    }
  }
  const myCap = getMaxPendingFor(playerId);
  const outgoing = countPendingOutgoing(playerId, map);
  if (outgoing >= myCap) return { error: 'max_pending', message: `У тебя уже ${outgoing} исходящих вызовов (лимит ${myCap}).` };

  const participants = getParticipants();
  const candidates = [];
  for (const pid of Object.keys(participants)) {
    if (pid === playerId || existingPairs.has(pid)) continue;
    if (!isEligible(pid)) continue;
    if (!isOptedIn(pid)) continue;
    if (!canPairBattleToday(playerId, pid)) continue;
    if (sameClan(playerId, pid)) continue;
    if (countPendingIncoming(pid, map) >= getMaxIncomingFor(pid)) continue;
    candidates.push(pid);
  }
  if (candidates.length === 0) {
    return { error: 'no_targets', message: 'Нет доступных соперников. Возможно, с оставшимися уже сыграно 3 боя сегодня (МСК).' };
  }

  const opponentId = candidates[Math.floor(Math.random() * candidates.length)];
  const ch = createChallenge(playerId, opponentId, { auto: false });
  if (!ch) return { error: 'create_failed', message: 'Не удалось создать вызов (лимит боёв с этим игроком или слоты).' };
  return { ok: true, challenge: sanitizeChallenge(ch) };
}

export function autoGenerateChallenges() {
  const state = getState();
  if (!state || state.status !== 'active') return { created: 0 };
  const last = db.getSetting('tournament:lastAutoGen') || 0;
  const nowMs = Date.now();
  if (nowMs - last * 1000 < TOURNAMENT_CONFIG.AUTO_GEN_INTERVAL_MS) return { created: 0, skipped: true };
  db.setSetting('tournament:lastAutoGen', now());

  const participants = getParticipants();
  const target = TOURNAMENT_CONFIG.AUTO_TARGET;
  const pids = Object.keys(participants).filter(pid => isOptedIn(pid));
  let created = 0;

  // Fill INCOMING queues — old logic counted total pending, so 6 outgoing
  // blocked all incoming and players stopped receiving challenges.
  const shuffled = [...pids];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  for (const toId of shuffled) {
    if (!isEligible(toId)) continue;
    const map = getChallengesMap();
    const incoming = countPendingIncoming(toId, map);
    const deficit = target - incoming;
    if (deficit <= 0) continue;

    const existingAttackers = new Set();
    for (const c of (map[toId] || [])) {
      if (c.status === 'pending' && c.toId === toId) existingAttackers.add(c.fromId);
    }

    const pool = pids.filter(fromId =>
      fromId !== toId &&
      !existingAttackers.has(fromId) &&
      isEligible(fromId) &&
      isOptedIn(fromId) &&
      canPairBattleToday(fromId, toId) &&
      !sameClan(fromId, toId) &&
      countPendingOutgoing(fromId, map) < getMaxPendingFor(fromId)
    );
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    for (let i = 0; i < Math.min(deficit, pool.length); i++) {
      const ch = createChallenge(pool[i], toId, { auto: true });
      if (ch) created++;
    }
  }

  console.log(`[tournament] auto-gen: created ${created} incoming challenges for ${pids.length} opted-in`);
  return { created };
}

export function expireOldChallenges() {
  const state = getState();
  if (!state || state.status !== 'active') return { expired: 0 };
  const map = getChallengesMap();
  const tnow = now();
  const expiredIds = new Set();
  for (const sideId of Object.keys(map)) {
    for (const c of (map[sideId] || [])) {
      if (c.status === 'pending' && c.expiresAt <= tnow && !expiredIds.has(c.id)) {
        expiredIds.add(c.id);
      }
    }
  }
  let applied = 0;
  let cancelled = 0;
  const MAX_PER_SWEEP = 40;
  for (const id of expiredIds) {
    if (applied + cancelled >= MAX_PER_SWEEP) break;
    const ch = findChallenge(id);
    if (!ch || ch.status !== 'pending') continue;
    if (!isOptedIn(ch.fromId) || !isOptedIn(ch.toId)) {
      cancelChallenge(ch, 'not_opted_in');
      cancelled++;
      continue;
    }
    applyForfeit(ch, ch.toId, { reason: 'timeout' });
    applied++;
  }
  if (applied > 0 || cancelled > 0) {
    console.log(`[tournament] expired ${applied} challenges, cancelled ${cancelled} (non-opted-in)`);
  }
  return { expired: applied, cancelled };
}

let _lastExpireSweepAt = 0;
/** Throttled expiry — background interval only; not on hot /state polls. */
export function maybeExpireOldChallenges() {
  const t = Date.now();
  if (t - _lastExpireSweepAt < 30_000) return { expired: 0, skipped: true };
  _lastExpireSweepAt = t;
  return expireOldChallenges();
}

export function forceAutoGenerate() {
  // Reset throttle and distribute challenges immediately.
  db.setSetting('tournament:lastAutoGen', 0);
  return autoGenerateChallenges();
}

export function checkTournamentEnd() {
  const state = getState();
  if (!state || state.status !== 'active') return { ended: false };
  if (now() >= state.endAt) {
    const r = endTournament();
    return { ended: true, ...r };
  }
  return { ended: false, remainingSec: state.endAt - now() };
}

// ─── Resolving a match ───

function getPvpSafeguardRatios() {
  const atk = Number(process.env.BATTLE_SAFEGUARD_RATIO_PVP);
  const def = Number(process.env.BATTLE_SAFEGUARD_RATIO_PVP_DEFENDER);
  return {
    attacker: Number.isFinite(atk) && atk >= 1 ? atk : 1.5,
    defender: Number.isFinite(def) && def >= 1 ? def : 1.2,
  };
}

function ratingDeltaForWin(ownPower, enemyPower) {
  const ratio = ownPower > 0 ? enemyPower / ownPower : 1;
  const delta = TOURNAMENT_CONFIG.RATING_WIN_BASE * ratio;
  return Math.round(clamp(delta, TOURNAMENT_CONFIG.RATING_WIN_MIN, TOURNAMENT_CONFIG.RATING_WIN_MAX));
}

function applyRatings(winnerId, loserId, winnerPower, loserPower, extras = {}) {
  const participants = getParticipants();
  if (!participants[winnerId]) participants[winnerId] = { rating: 0, wins: 0, walkovers: 0, losses: 0, forfeits: 0, lastBattleAt: 0, joinedAt: now() };
  if (!participants[loserId]) participants[loserId] = { rating: 0, wins: 0, walkovers: 0, losses: 0, forfeits: 0, lastBattleAt: 0, joinedAt: now() };
  const walkoverCapped = extras.forfeit && extras.skipWalkoverCredit;
  const winDelta = extras.forfeit
    ? (walkoverCapped ? 0 : TOURNAMENT_CONFIG.RATING_WALKOVER_WIN)
    : ratingDeltaForWin(winnerPower, loserPower);
  const lossDelta = extras.forfeit ? TOURNAMENT_CONFIG.RATING_FORFEIT : TOURNAMENT_CONFIG.RATING_LOSS;
  participants[winnerId].rating = (participants[winnerId].rating || 0) + winDelta;
  if (extras.forfeit) {
    // Walkover: opponent rejected / timed out — not a real battle.
    // Credit rating and a separate walkover counter, but DO NOT inflate wins.
    if (!walkoverCapped) {
      participants[winnerId].walkovers = (participants[winnerId].walkovers || 0) + 1;
    }
  } else {
    participants[winnerId].wins = (participants[winnerId].wins || 0) + 1;
  }
  participants[winnerId].lastBattleAt = now();
  participants[loserId].rating = (participants[loserId].rating || 0) + lossDelta;
  participants[loserId].losses = (participants[loserId].losses || 0) + 1;
  if (extras.forfeit && extras.forfeitedBy === loserId) {
    participants[loserId].forfeits = (participants[loserId].forfeits || 0) + 1;
  }
  participants[loserId].lastBattleAt = now();
  setParticipants(participants);
  return { winDelta, lossDelta };
}

function getTournamentRulesSummary() {
  const B = TOURNAMENT_CONFIG.BATTLE;
  return {
    lossFactor: B.LOSS_FACTOR,
    lootFactor: B.LOOT_FACTOR,
    lossReductionPct: Math.round((1 - B.LOSS_FACTOR) * 100),
    lootReductionPct: Math.round((1 - B.LOOT_FACTOR) * 100),
    ratingWinBase: TOURNAMENT_CONFIG.RATING_WIN_BASE,
    ratingWinMin: TOURNAMENT_CONFIG.RATING_WIN_MIN,
    ratingWinMax: TOURNAMENT_CONFIG.RATING_WIN_MAX,
    ratingLoss: TOURNAMENT_CONFIG.RATING_LOSS,
    ratingForfeit: TOURNAMENT_CONFIG.RATING_FORFEIT,
    ratingWalkoverWin: TOURNAMENT_CONFIG.RATING_WALKOVER_WIN,
    maxWalkoversPerDay: TOURNAMENT_CONFIG.MAX_WALKOVERS_PER_DAY,
    maxPairBattlesPerDay: TOURNAMENT_CONFIG.MAX_PAIR_BATTLES_PER_DAY,
    challengeTimeoutHours: TOURNAMENT_CONFIG.CHALLENGE_TIMEOUT_HOURS,
  };
}

function explainWinRatingDelta(winDelta, winnerPower, loserPower) {
  const ratio = winnerPower > 0 ? loserPower / winnerPower : 1;
  const raw = TOURNAMENT_CONFIG.RATING_WIN_BASE * ratio;
  return `+${winDelta}: формула 10 × (сила соперника ÷ твоя) = 10 × (${Math.round(loserPower)} ÷ ${Math.round(winnerPower)}) ≈ ${raw.toFixed(1)} → итог ${winDelta} (лимит 2–50)`;
}

function forfeitReasonLabel(reason) {
  if (reason === 'timeout') return 'таймаут (соперник не ответил за 1 ч)';
  if (reason === 'reject') return 'отказ от боя';
  return 'техническое завершение';
}

function buildForfeitReport(playerId, ctx) {
  const { ch, winnerId, loserId, wPower, lPower, winDelta, lossDelta, reason } = ctx;
  const won = playerId === winnerId;
  const opponentId = won ? loserId : winnerId;
  const pl = db.getPlayer(opponentId);
  const opponent = pl?.displayName || pl?.username || 'Player';
  const role = playerId === ch.fromId ? 'attacker' : 'defender';
  const delta = won ? winDelta : lossDelta;
  const reasonRu = forfeitReasonLabel(reason);
  const rules = getTournamentRulesSummary();
  const ratingExplain = won
    ? (winDelta === 0
      ? `0 рейтинг: лимит тех. побед на сегодня (${TOURNAMENT_CONFIG.MAX_WALKOVERS_PER_DAY}/сутки МСК). Войска и ресурсы не теряются.`
      : `+${winDelta} рейтинг: тех. победа (${reasonRu}). Фиксировано ${TOURNAMENT_CONFIG.RATING_WALKOVER_WIN} очка — без бонуса за силу соперника. Войска и ресурсы не теряются.`)
    : `${delta} рейтинг: тех. поражение (${reasonRu}). Войска и ресурсы не теряются.`;

  return {
    kind: 'forfeit',
    won,
    opponent,
    opponentId,
    role,
    ratingDelta: delta,
    ratingExplain,
    ownPower: won ? wPower : lPower,
    enemyPower: won ? lPower : wPower,
    myPower: won ? wPower : lPower,
    enemyPowerBattle: won ? lPower : wPower,
    timestamp: now(),
    forfeitReason: reason || 'reject',
    forfeitReasonLabel: reasonRu,
    rules,
    losses: null,
    enemyLosses: null,
    loot: null,
    resourceLost: null,
    usedCharge: false,
    usedPowerCharge: false,
  };
}

function buildBattleReport(playerId, ctx) {
  const {
    sim, attackerId, defenderId, winnerId, winDelta, lossDelta, initiatorId, chargesAfter,
  } = ctx;
  const won = playerId === winnerId;
  const isAttacker = playerId === attackerId;
  const opponentId = isAttacker ? defenderId : attackerId;
  const pl = db.getPlayer(opponentId);
  const opponent = pl?.displayName || pl?.username || 'Player';
  const myPower = isAttacker ? sim.atkPower : sim.defPower;
  const enemyPower = isAttacker ? sim.defPower : sim.atkPower;
  const myBasePower = isAttacker ? sim.atkBasePower : sim.defBasePower;
  const enemyBasePower = isAttacker ? sim.defBasePower : sim.atkBasePower;
  const powerMul = isAttacker ? sim.atkMulApplied : sim.defMulApplied;
  const enemyPowerMul = isAttacker ? sim.defMulApplied : sim.atkMulApplied;
  const myUsedCharge = isAttacker ? sim.usedAttackerCharge : sim.usedDefenderCharge;
  const myUsedPowerCharge = isAttacker ? sim.usedAttackerPowerCharge : sim.usedDefenderPowerCharge;
  const enemyUsedCharge = isAttacker ? sim.usedDefenderCharge : sim.usedAttackerCharge;
  const enemyUsedPowerCharge = isAttacker ? sim.usedDefenderPowerCharge : sim.usedAttackerPowerCharge;
  const myLosses = isAttacker ? sim.atkLosses : sim.defLosses;
  const enemyLosses = isAttacker ? sim.defLosses : sim.atkLosses;
  const myLoot = sim.lootTo === playerId ? sim.loot : null;
  const myResourceLost = sim.lootFrom === playerId ? sim.loot : null;
  const delta = won ? winDelta : lossDelta;
  const winnerPower = won ? myPower : enemyPower;
  const loserPower = won ? enemyPower : myPower;
  const rules = getTournamentRulesSummary();

  let ratingExplain;
  if (won) {
    ratingExplain = explainWinRatingDelta(winDelta, winnerPower, loserPower);
  } else {
    ratingExplain = `${lossDelta} рейтинг: поражение в турнирном бою (фиксированный штраф ${TOURNAMENT_CONFIG.RATING_LOSS})`;
  }

  let chargeExplain = null;
  if (myUsedCharge) {
    const kind = myUsedPowerCharge ? 'power-boost (×2)' : 'пак (+50% атака, +30% защита города)';
    chargeExplain = playerId === initiatorId
      ? `Использован 1 заряд (${kind}). Сила ${Math.round(myBasePower)} → ${Math.round(myPower)} (×${powerMul}).`
      : `Ты начал бой со зарядом (${kind}).`;
  }

  let enemyChargeExplain = null;
  if (enemyUsedCharge) {
    const kind = enemyUsedPowerCharge ? 'power-boost (×2)' : 'пак (+50% атака, +30% защита)';
    enemyChargeExplain = `Соперник сражался с зарядом (${kind}): ${Math.round(enemyBasePower)} → ${Math.round(enemyPower)} (×${enemyPowerMul}).`;
  }

  let outcomeExplain = null;
  if (sim.overpowerRule === 'attacker' && sim.attackerWon) {
    outcomeExplain = `Победа атакующего: сила атакующего ≥${sim.safeguardAttacker || 1.5}× силы защитника (как в PvP).`;
  } else if (sim.overpowerRule === 'defender' && !sim.attackerWon) {
    outcomeExplain = `Победа защитника: сила защитника ≥${sim.safeguardDefender || 1.2}× силы атакующего (как в PvP).`;
  } else if (!won && myPower > enemyPower) {
    const ratio = (myPower / Math.max(enemyPower, 1)).toFixed(2);
    const defTh = sim.safeguardDefender || 1.2;
    const atkTh = sim.safeguardAttacker || 1.5;
    const roleHint = isAttacker
      ? `для гарантии нужно ≥${atkTh}×`
      : `защитнику хватает ≥${defTh}×`;
    outcomeExplain = `Исход определён симуляцией боя: при ${ratio}× в твою пользу победа не гарантирована — ${roleHint}. На результат влияют состав армий, счётчики юнитов, крепость и HP/защита города.${enemyUsedCharge ? ' Соперник использовал заряд — см. ниже.' : ''}`;
  } else {
    outcomeExplain = 'Исход определён симуляцией боя (как в PvP, с турнирными коэффициентами потерь/лута).';
  }

  return {
    kind: 'battle',
    won,
    opponent,
    opponentId,
    role: isAttacker ? 'attacker' : 'defender',
    ratingDelta: delta,
    ratingExplain,
    chargeExplain,
    enemyChargeExplain,
    outcomeExplain,
    myPower,
    enemyPower,
    myBasePower,
    enemyBasePower,
    powerMul: myUsedCharge ? powerMul : 1,
    enemyPowerMul: enemyUsedCharge ? enemyPowerMul : 1,
    enemyUsedCharge: !!enemyUsedCharge,
    enemyUsedPowerCharge: !!enemyUsedPowerCharge,
    atkPower: sim.atkPower,
    defPower: sim.defPower,
    ownPower: myPower,
    enemyPowerBattle: enemyPower,
    timestamp: now(),
    losses: myLosses,
    enemyLosses,
    loot: myLoot,
    resourceLost: myResourceLost,
    usedCharge: !!myUsedCharge,
    usedPowerCharge: !!myUsedPowerCharge,
    chargeKind: myUsedPowerCharge ? 'power' : (myUsedCharge ? 'pack' : null),
    chargesAfter: playerId === initiatorId ? chargesAfter : undefined,
    overpowerRule: sim.overpowerRule || null,
    safeguardAttacker: sim.safeguardAttacker,
    safeguardDefender: sim.safeguardDefender,
    rules,
  };
}

function pushTournamentBattleHistory(playerId, entry) {
  const p = db.getPlayer(playerId);
  if (!p) return;
  const list = [...(p.tournamentHistory || [])];
  list.push(entry);
  if (list.length > 50) list.splice(0, list.length - 50);
  db.updatePlayer(playerId, { tournamentHistory: list });
}

// Runs the battle simulation and computes (but does NOT persist) troop losses
// and resource loot reduced by TOURNAMENT_CONFIG.BATTLE.{LOSS_FACTOR,LOOT_FACTOR}.
// Persistence happens in acceptChallenge() / attackNowChallenge().
// Charge of whoever starts the fight (attacker on outgoing accept, defender on
// incoming accept) boosts their army + city for that battle.
function simulateMatch(attackerId, defenderId, opts = {}) {
  const attackerUsesCharge = !!opts.attackerUsesCharge;
  const defenderUsesCharge = !!opts.defenderUsesCharge;
  const atk = db.getPlayer(attackerId);
  const def = db.getPlayer(defenderId);
  if (!atk || !def) return null;

  const cfg = TOURNAMENT_CONFIG.BONUS_PACKS;
  const pcfg = TOURNAMENT_CONFIG.POWER_BOOST;
  const atkBuffs = getParticipantBuffs(attackerId);
  const defBuffs = getParticipantBuffs(defenderId);

  const useAtkPowerCharge = attackerUsesCharge && atkBuffs.powerCharges > 0;
  const useAtkBattleCharge = attackerUsesCharge && !useAtkPowerCharge && atkBuffs.battleCharges > 0;
  const useDefPowerCharge = defenderUsesCharge && defBuffs.powerCharges > 0;
  const useDefBattleCharge = defenderUsesCharge && !useDefPowerCharge && defBuffs.battleCharges > 0;

  const atkMul = useAtkPowerCharge ? pcfg.ATTACK_MUL : (useAtkBattleCharge ? cfg.ATTACK_MUL : 1);
  const atkCityMul = useAtkPowerCharge ? pcfg.DEFENSE_MUL : (useAtkBattleCharge ? cfg.DEFENSE_MUL : 1);
  const defMul = useDefPowerCharge ? pcfg.ATTACK_MUL : (useDefBattleCharge ? cfg.ATTACK_MUL : 1);
  const defCityMul = useDefPowerCharge ? pcfg.DEFENSE_MUL : (useDefBattleCharge ? cfg.DEFENSE_MUL : 1);

  const aRB = getResearchBonuses(atk.research);
  const aHB = getPlayerHeroBonuses(atk);
  const aCB = getClanBonuses(attackerId);
  const dRB = getResearchBonuses(def.research);
  const dHB = getPlayerHeroBonuses(def);
  const dCB = getClanBonuses(defenderId);

  const atkStats = {};
  const defStats = {};
  for (const type of TROOP_TYPES) {
    const as = getTroopStats(type, aRB, aHB, aCB);
    const ds = getTroopStats(type, dRB, dHB, dCB);
    atkStats[type] = { ...as, attack: (as.attack || 0) * atkMul, hp: (as.hp || 0) * atkMul };
    defStats[type] = { ...ds, attack: (ds.attack || 0) * defMul, hp: (ds.hp || 0) * defMul };
  }
  const atkTroops = { ...(atk.troops || {}) };
  const defTroops = { ...(def.troops || {}) };

  const atkPower = getArmyPower(atkTroops, aRB, aHB, aCB) * atkMul;
  const defPower = getArmyPower(defTroops, dRB, dHB, dCB) * defMul;
  const atkBasePower = getArmyPower(atkTroops, aRB, aHB, aCB);
  const defBasePower = getArmyPower(defTroops, dRB, dHB, dCB);

  const atkBuildings = db.getPlayerBuildings(attackerId);
  const defBuildings = db.getPlayerBuildings(defenderId);
  const atkCityRaw = calcCityStats(atkBuildings, aRB, aCB, aHB);
  const atkCity = {
    ...atkCityRaw,
    cityMaxHp: Math.round((atkCityRaw.cityMaxHp || 0) * atkCityMul),
    cityDefense: Math.round((atkCityRaw.cityDefense || 0) * atkCityMul),
  };
  const defCityRaw = calcCityStats(defBuildings, dRB, dCB, dHB);
  const defCity = {
    ...defCityRaw,
    cityMaxHp: Math.round((defCityRaw.cityMaxHp || 0) * defCityMul),
    cityDefense: Math.round((defCityRaw.cityDefense || 0) * defCityMul),
  };

  const defFort = getFortressData(defBuildings);
  if (defFort) {
    defFort.researchBonuses = {
      towerDmgPct: dRB.fortress_tower_dmg_pct || 0,
      moatSlowPct: dRB.fortress_moat_slow_pct || 0,
      spikeDpsPct: dRB.fortress_spike_dps_pct || 0,
      logDmgPct: dRB.fortress_log_dmg_pct || 0,
      armorPct: dRB.fortress_armor_pct || 0,
    };
  }
  // 2026-08-10 (Oleg, повторно): крепость снова помогает в атаке (турнирный бой),
  // но лишь на 30% — игрок в походе оставляет её дома (раньше было 50%).
  const atkFort = getFortressData(atkBuildings);
  let atkFortInPvP = null;
  if (atkFort) {
    atkFortInPvP = JSON.parse(JSON.stringify(atkFort));
    atkFortInPvP.dmgScale = 0.3;
    atkFortInPvP.researchBonuses = {
      towerDmgPct: aRB.fortress_tower_dmg_pct || 0,
      moatSlowPct: aRB.fortress_moat_slow_pct || 0,
      spikeDpsPct: aRB.fortress_spike_dps_pct || 0,
      logDmgPct: aRB.fortress_log_dmg_pct || 0,
      armorPct: aRB.fortress_armor_pct || 0,
    };
  }

  const swappedBase = {
    player: { hp: defCity.cityMaxHp, def: defCity.cityDefense },
    enemy: { hp: atkCity.cityMaxHp, def: atkCity.cityDefense },
  };
  const result = simulateBattle(defTroops, defStats, atkTroops, atkStats, swappedBase, defFort, atkFortInPvP);
  const simAttackerWon = result.winner === 'enemy';

  let finalAttackerWon = simAttackerWon;
  let overpowerRule = null;
  const safeguard = getPvpSafeguardRatios();
  if (atkPower > defPower * safeguard.attacker && !simAttackerWon) {
    finalAttackerWon = true;
    overpowerRule = 'attacker';
  } else if (defPower > atkPower * safeguard.defender && simAttackerWon) {
    finalAttackerWon = false;
    overpowerRule = 'defender';
  }

  // ── Losses (reduced by LOSS_FACTOR) ──
  const BCFG = TOURNAMENT_CONFIG.BATTLE;
  const powerRatio = defPower > 0 ? atkPower / defPower : 1;
  const atkTotalSent = totalTroops(atkTroops);
  const defTotalSent = totalTroops(defTroops);

  const atkWinnerSym = finalAttackerWon ? 'player' : 'enemy';
  const defWinnerSym = finalAttackerWon ? 'enemy' : 'player';

  const atkRawLosses = calculateLosses(atkTroops, atkWinnerSym, powerRatio, {
    enemyTroopTotal: defTotalSent,
    lossReductionPct: (aCB.loss_reduction_pct || 0),
  });
  const defMaxCap = Math.ceil(atkTotalSent * (finalAttackerWon ? BCFG.ATK_MAX_LOSS_FRAC : BCFG.DEF_MAX_LOSS_FRAC));
  const defRawLosses = calculateLosses(defTroops, defWinnerSym, powerRatio, {
    enemyTroopTotal: atkTotalSent,
    maxTotalLoss: defMaxCap,
    lossReductionPct: (dCB.loss_reduction_pct || 0),
  });

  const atkLosses = {};
  const defLosses = {};
  for (const type of TROOP_TYPES) {
    atkLosses[type] = Math.min(atkTroops[type] || 0, Math.max(0, Math.floor((atkRawLosses[type] || 0) * BCFG.LOSS_FACTOR)));
    defLosses[type] = Math.min(defTroops[type] || 0, Math.max(0, Math.floor((defRawLosses[type] || 0) * BCFG.LOSS_FACTOR)));
  }

  // ── Resource loot (reduced by LOOT_FACTOR) ──
  // The winner loots the loser's vulnerable resources. Uses the same
  // calculatePvPRewards formula as normal PvP, then halved.
  let loot = { gold: 0, food: 0, wood: 0, ore: 0 };
  let lootFrom = null;
  let lootTo = null;
  if (finalAttackerWon) {
    const defWCap = getWarehouseCapacity(defBuildings, dCB.warehouse_capacity_pct || 0);
    const raw = calculatePvPRewards('player', def.resources || {}, defWCap, def.troops || {});
    for (const r of ['gold', 'food', 'wood', 'ore']) {
      const avail = Math.max(0, (def.resources || {})[r] || 0);
      loot[r] = Math.min(avail, Math.max(0, Math.floor((raw[r] || 0) * BCFG.LOOT_FACTOR)));
    }
    lootFrom = defenderId;
    lootTo = attackerId;
  } else {
    const atkWCap = getWarehouseCapacity(atkBuildings, aCB.warehouse_capacity_pct || 0);
    const raw = calculatePvPRewards('player', atk.resources || {}, atkWCap, atk.troops || {});
    for (const r of ['gold', 'food', 'wood', 'ore']) {
      const avail = Math.max(0, (atk.resources || {})[r] || 0);
      loot[r] = Math.min(avail, Math.max(0, Math.floor((raw[r] || 0) * BCFG.LOOT_FACTOR)));
    }
    lootFrom = attackerId;
    lootTo = defenderId;
  }

  const usedAttackerCharge = useAtkPowerCharge || useAtkBattleCharge;
  const usedDefenderCharge = useDefPowerCharge || useDefBattleCharge;
  return {
    attackerWon: finalAttackerWon,
    simAttackerWon,
    overpowerRule,
    safeguardAttacker: safeguard.attacker,
    safeguardDefender: safeguard.defender,
    atkPower, defPower,
    atkBasePower, defBasePower,
    atkMulApplied: atkMul,
    defMulApplied: defMul,
    atkLosses, defLosses,
    loot, lootFrom, lootTo,
    usedCharge: usedAttackerCharge || usedDefenderCharge,
    usedAttackerCharge,
    usedDefenderCharge,
    usedPowerCharge: useAtkPowerCharge || useDefPowerCharge,
    usedAttackerPowerCharge: useAtkPowerCharge,
    usedDefenderPowerCharge: useDefPowerCharge,
  };
}

// Consume 1 charge (power boost first, then regular pack charge).
function consumeAttackerCharge(attackerId) {
  const participants = getParticipants();
  const cur = participants[attackerId];
  if (!cur) return;
  if ((cur.powerCharges || 0) > 0) {
    cur.powerCharges -= 1;
    cur.powerChargesUsed = (cur.powerChargesUsed || 0) + 1;
  } else if ((cur.battleCharges || 0) > 0) {
    cur.battleCharges -= 1;
    cur.chargesUsed = (cur.chargesUsed || 0) + 1;
  } else {
    return;
  }
  setParticipants(participants);
}

function applyForfeit(ch, forfeitingId, opts = {}) {
  const winnerId = ch.fromId === forfeitingId ? ch.toId : ch.fromId;
  const loserId = forfeitingId;

  // No rating / walkover economy unless both sides explicitly opted in.
  if (!isOptedIn(winnerId) || !isOptedIn(loserId)) {
    cancelChallenge(ch, 'not_opted_in');
    return { cancelled: true, reason: 'not_opted_in' };
  }

  const { power: wPower } = computePlayerPower(winnerId);
  const { power: lPower } = computePlayerPower(loserId);
  const walkoverCapped = !canEarnWalkoverToday(winnerId);
  const { winDelta, lossDelta } = applyRatings(winnerId, loserId, wPower, lPower, {
    forfeit: true,
    forfeitedBy: loserId,
    skipWalkoverCredit: walkoverCapped,
  });
  if (!walkoverCapped) incrementWalkoverToday(winnerId);

  updateChallenge(ch.id, { status: 'forfeited', resolvedAt: now(), forfeitedBy: loserId, reason: opts.reason || 'reject' });

  const forfeitCtx = { ch, winnerId, loserId, wPower, lPower, winDelta, lossDelta, reason: opts.reason || 'reject' };
  const reportWinner = buildForfeitReport(winnerId, forfeitCtx);
  const reportLoser = buildForfeitReport(loserId, forfeitCtx);

  const tsEntry = {
    id: ch.id,
    timestamp: now(),
    opponent: winnerId === ch.fromId ? (db.getPlayer(loserId)?.displayName || 'Player') : (db.getPlayer(winnerId)?.displayName || 'Player'),
    opponentId: winnerId === ch.fromId ? loserId : winnerId,
    winner: null,
    forfeit: true,
    forfeitedBy: loserId,
    reason: opts.reason || 'reject',
    ratingDelta: 0,
  };
  pushTournamentBattleHistory(winnerId, {
    ...tsEntry,
    opponent: db.getPlayer(loserId)?.displayName || 'Player',
    opponentId: loserId,
    winner: 'me',
    ratingDelta: winDelta,
    ownPower: wPower,
    enemyPower: lPower,
    report: reportWinner,
  });
  pushTournamentBattleHistory(loserId, {
    ...tsEntry,
    opponent: db.getPlayer(winnerId)?.displayName || 'Player',
    opponentId: winnerId,
    winner: 'opponent',
    ratingDelta: lossDelta,
    ownPower: lPower,
    enemyPower: wPower,
    report: reportLoser,
  });
  return { winnerId, loserId, winDelta, lossDelta, report: reportLoser, reportWinner };
}

// Persists troop losses + resource loot from a simulated match. Called from
// acceptChallenge() only. Forfeits never go through here.
function persistBattleConsequences(sim, attackerId, defenderId) {
  const atk = db.getPlayer(attackerId);
  const def = db.getPlayer(defenderId);
  if (!atk || !def) return;

  const atkTroops = { ...(atk.troops || { infantry: 0, archers: 0, cavalry: 0, catapults: 0 }) };
  const defTroops = { ...(def.troops || { infantry: 0, archers: 0, cavalry: 0, catapults: 0 }) };
  for (const type of TROOP_TYPES) {
    atkTroops[type] = Math.max(0, (atkTroops[type] || 0) - (sim.atkLosses[type] || 0));
    defTroops[type] = Math.max(0, (defTroops[type] || 0) - (sim.defLosses[type] || 0));
  }

  const atkRes = { ...(atk.resources || { gold: 0, food: 0, wood: 0, ore: 0 }) };
  const defRes = { ...(def.resources || { gold: 0, food: 0, wood: 0, ore: 0 }) };
  const loot = sim.loot || { gold: 0, food: 0, wood: 0, ore: 0 };
  if (sim.lootFrom === defenderId && sim.lootTo === attackerId) {
    for (const r of ['gold', 'food', 'wood', 'ore']) {
      const amount = Math.min(loot[r] || 0, defRes[r] || 0);
      if (amount > 0) {
        defRes[r] = +((defRes[r] || 0) - amount).toFixed(1);
        atkRes[r] = +((atkRes[r] || 0) + amount).toFixed(1);
      }
    }
  } else if (sim.lootFrom === attackerId && sim.lootTo === defenderId) {
    for (const r of ['gold', 'food', 'wood', 'ore']) {
      const amount = Math.min(loot[r] || 0, atkRes[r] || 0);
      if (amount > 0) {
        atkRes[r] = +((atkRes[r] || 0) - amount).toFixed(1);
        defRes[r] = +((defRes[r] || 0) + amount).toFixed(1);
      }
    }
  }

  db.updatePlayer(attackerId, { troops: atkTroops, resources: atkRes });
  db.updatePlayer(defenderId, { troops: defTroops, resources: defRes });
}

// Общее исполнение битвы по вызову. Атакующий всегда fromId, защитник toId.
// Инициатор (initiatorId) — тот, кто нажал кнопку; его заряд тратится (если есть).
function executeBattleOnChallenge(ch, initiatorId) {
  const attackerId = ch.fromId;
  const defenderId = ch.toId;

  ensureParticipant(attackerId, { forceOptIn: true });
  ensureParticipant(defenderId, { forceOptIn: true });

  if (!canPairBattleToday(attackerId, defenderId)) {
    const cap = TOURNAMENT_CONFIG.MAX_PAIR_BATTLES_PER_DAY;
    return {
      error: 'pair_daily_limit',
      message: `С этим игроком сегодня уже сыграно ${cap} боя (МСК). Завтра снова можно.`,
      battlesToday: getPairBattlesToday(attackerId, defenderId),
      limit: cap,
    };
  }

  const initiatorBuffs = getParticipantBuffs(initiatorId);
  const chargeBefore = initiatorBuffs.battleCharges + initiatorBuffs.powerCharges;
  const attackerUsesCharge = initiatorId === attackerId;
  const defenderUsesCharge = initiatorId === defenderId;

  const sim = simulateMatch(attackerId, defenderId, { attackerUsesCharge, defenderUsesCharge });
  if (!sim) return { error: 'simulate_failed' };

  if (sim.usedAttackerCharge) consumeAttackerCharge(attackerId);
  if (sim.usedDefenderCharge) consumeAttackerCharge(defenderId);
  incrementPairBattle(attackerId, defenderId);

  // Apply reduced troop losses + halved resource loot to both sides.
  persistBattleConsequences(sim, attackerId, defenderId);

  const winnerId = sim.attackerWon ? attackerId : defenderId;
  const loserId = sim.attackerWon ? defenderId : attackerId;
  const winnerPower = sim.attackerWon ? sim.atkPower : sim.defPower;
  const loserPower = sim.attackerWon ? sim.defPower : sim.atkPower;
  const { winDelta, lossDelta } = applyRatings(winnerId, loserId, winnerPower, loserPower);

  updateChallenge(ch.id, {
    status: 'resolved',
    resolvedAt: now(),
    winnerId,
    atkPower: sim.atkPower,
    defPower: sim.defPower,
    initiatedBy: initiatorId,
    usedCharge: !!sim.usedCharge,
    usedPowerCharge: !!sim.usedPowerCharge,
  });

  const winnerName = db.getPlayer(winnerId)?.displayName || db.getPlayer(winnerId)?.username || 'Player';
  const loserName = db.getPlayer(loserId)?.displayName || db.getPlayer(loserId)?.username || 'Player';

  const atkLosses = sim.atkLosses || {};
  const defLosses = sim.defLosses || {};
  const myIsAttacker = (who) => who === attackerId;
  const lootFromOther = (who) => (sim.lootTo === who) ? sim.loot : null;
  const lootToOther = (who) => (sim.lootFrom === who) ? sim.loot : null;
  const usedChargeFor = (pid) => (pid === attackerId ? !!sim.usedAttackerCharge : !!sim.usedDefenderCharge);
  const usedPowerFor = (pid) => (pid === attackerId ? !!sim.usedAttackerPowerCharge : !!sim.usedDefenderPowerCharge);

  const chargesAfter = (() => {
    const b = getParticipantBuffs(initiatorId);
    return b.battleCharges + b.powerCharges;
  })();

  const battleCtx = {
    sim, attackerId, defenderId, winnerId, winDelta, lossDelta, initiatorId, chargesAfter,
  };
  const reportInitiator = buildBattleReport(initiatorId, battleCtx);
  const reportWinner = buildBattleReport(winnerId, battleCtx);
  const reportLoser = buildBattleReport(loserId, battleCtx);

  pushTournamentBattleHistory(winnerId, {
    id: ch.id,
    timestamp: now(),
    opponent: loserName,
    opponentId: loserId,
    winner: 'me',
    role: myIsAttacker(winnerId) ? 'attacker' : 'defender',
    atkPower: sim.atkPower,
    defPower: sim.defPower,
    ownPower: winnerPower,
    enemyPower: loserPower,
    losses: myIsAttacker(winnerId) ? atkLosses : defLosses,
    enemyLosses: myIsAttacker(winnerId) ? defLosses : atkLosses,
    loot: lootFromOther(winnerId),
    resourceLost: lootToOther(winnerId),
    ratingDelta: winDelta,
    usedCharge: usedChargeFor(winnerId),
    usedPowerCharge: usedPowerFor(winnerId),
    report: reportWinner,
  });
  pushTournamentBattleHistory(loserId, {
    id: ch.id,
    timestamp: now(),
    opponent: winnerName,
    opponentId: winnerId,
    winner: 'opponent',
    role: myIsAttacker(loserId) ? 'attacker' : 'defender',
    atkPower: sim.atkPower,
    defPower: sim.defPower,
    ownPower: loserPower,
    enemyPower: winnerPower,
    losses: myIsAttacker(loserId) ? atkLosses : defLosses,
    enemyLosses: myIsAttacker(loserId) ? defLosses : atkLosses,
    loot: lootFromOther(loserId),
    resourceLost: lootToOther(loserId),
    ratingDelta: lossDelta,
    usedCharge: usedChargeFor(loserId),
    usedPowerCharge: usedPowerFor(loserId),
    report: reportLoser,
  });

  const myLosses = myIsAttacker(initiatorId) ? atkLosses : defLosses;
  const myLoot = lootFromOther(initiatorId);
  const myLost = lootToOther(initiatorId);

  return {
    ok: true,
    winnerId,
    loserId,
    attackerId,
    defenderId,
    atkPower: sim.atkPower,
    defPower: sim.defPower,
    myDelta: initiatorId === winnerId ? winDelta : lossDelta,
    myResult: initiatorId === winnerId ? 'win' : 'loss',
    myLosses,
    myLoot,
    myResourceLost: myLost,
    usedCharge: initiatorId === attackerId ? !!sim.usedAttackerCharge : !!sim.usedDefenderCharge,
    usedPowerCharge: initiatorId === attackerId ? !!sim.usedAttackerPowerCharge : !!sim.usedDefenderPowerCharge,
    chargesBefore: chargeBefore,
    chargesAfter,
    report: reportInitiator,
  };
}

// Защитник принимает вызов (ch.toId === playerId).
export function acceptChallenge(playerId, challengeId) {
  const state = getState();
  if (!state || state.status !== 'active') return { error: 'no_active' };
  const ch = findChallenge(challengeId);
  if (!ch) return { error: 'not_found' };
  if (ch.status !== 'pending') return { error: 'bad_status', status: ch.status };
  if (ch.toId !== playerId) return { error: 'not_receiver', message: 'Only the receiver can accept this challenge.' };
  if (!isEligible(ch.fromId) || !isEligible(ch.toId)) return { error: 'not_eligible' };

  return executeBattleOnChallenge(ch, playerId);
}

// Атакующий начинает бой немедленно по своему исходящему вызову (ch.fromId === playerId).
export function attackNowChallenge(playerId, challengeId) {
  const state = getState();
  if (!state || state.status !== 'active') return { error: 'no_active' };
  const ch = findChallenge(challengeId);
  if (!ch) return { error: 'not_found' };
  if (ch.status !== 'pending') return { error: 'bad_status', status: ch.status };
  if (ch.fromId !== playerId) return { error: 'not_sender', message: 'Only the challenge sender can attack now.' };
  if (!isEligible(ch.fromId) || !isEligible(ch.toId)) return { error: 'not_eligible' };

  return executeBattleOnChallenge(ch, playerId);
}

export function rejectChallenge(playerId, challengeId) {
  const state = getState();
  if (!state || state.status !== 'active') return { error: 'no_active' };
  const ch = findChallenge(challengeId);
  if (!ch) return { error: 'not_found' };
  if (ch.status !== 'pending') return { error: 'bad_status', status: ch.status };
  if (ch.toId !== playerId && ch.fromId !== playerId) return { error: 'not_participant' };

  // If the *sender* (attacker) wants to withdraw their own outgoing challenge —
  // treat it as a silent cancellation: no rating change, no forfeit, no walkover.
  // Only when the *receiver* (defender) rejects we apply forfeit logic.
  if (ch.fromId === playerId) {
    updateChallenge(ch.id, {
      status: 'cancelled',
      resolvedAt: now(),
      cancelledBy: playerId,
      reason: 'sender_cancel',
    });
    return { ok: true, cancelled: true };
  }

  if (!isOptedIn(ch.fromId) || !isOptedIn(playerId)) {
    cancelChallenge(ch, 'not_opted_in');
    return { ok: true, cancelled: true, reason: 'not_opted_in' };
  }

  const r = applyForfeit(ch, playerId, { reason: 'reject' });
  return { ok: true, ...r };
}

// ─── Read API ───

function sanitizeChallenge(ch, forPlayerId = null) {
  if (!ch) return null;
  const out = { ...ch };
  if (ch.status === 'pending' && ch.expiresAt <= now()) {
    out.timedOut = true;
  }
  if (forPlayerId) {
    out.role = ch.toId === forPlayerId ? 'incoming' : 'outgoing';
    const oppId = ch.toId === forPlayerId ? ch.fromId : ch.toId;
    const opp = db.getPlayer(oppId);
    out.opponentId = oppId;
    out.opponentName = opp?.displayName || opp?.username || 'Player';
    out.opponentPower = opp ? computePlayerPower(oppId).power : 0;
    out.opponentTotalUnits = opp ? totalTroops(opp.troops) : 0;
  }
  return out;
}

export function getPlayerTournamentState(playerId) {
  const state = getState();
  const announcement = getAnnouncement();
  if (!state) return { active: false, announcement };
  if (state.status !== 'active') {
    return {
      active: false,
      announcement,
      lastEnded: state.status === 'ended' ? { endedAt: state.endedAt, id: state.id } : null,
    };
  }

  const participants = getParticipants();
  const map = getChallengesMap();
  const pStat = participants[playerId] || null;
  const eligible = isEligible(playerId);

  const list = (map[playerId] || []);
  const incoming = list.filter(c => c.status === 'pending' && c.toId === playerId).map(c => sanitizeChallenge(c, playerId));
  const outgoing = list.filter(c => c.status === 'pending' && c.fromId === playerId).map(c => sanitizeChallenge(c, playerId));

  const leaderboard = Object.entries(participants)
    .filter(([, p]) => p.optedIn)
    .map(([pid, p]) => ({ pid, rating: p.rating || 0, wins: p.wins || 0 }))
    .sort((a, b) => (b.rating - a.rating) || (b.wins - a.wins));
  const myRank = pStat?.optedIn ? leaderboard.findIndex(e => e.pid === playerId) : -1;

  const p = db.getPlayer(playerId);
  const myPower = p ? computePlayerPower(playerId) : { power: 0, totalUnits: 0 };
  const buffs = getParticipantBuffs(playerId, participants);
  const packInfo = getBonusPackInfo(playerId);
  const cfg = TOURNAMENT_CONFIG.BONUS_PACKS;
  const pcfg = TOURNAMENT_CONFIG.POWER_BOOST;
  const attackMul = buffs.powerCharges > 0 ? pcfg.ATTACK_MUL : (buffs.battleCharges > 0 ? cfg.ATTACK_MUL : 1);
  const chargedPower = attackMul > 1 ? Math.round(myPower.power * attackMul) : myPower.power;

  return {
    active: true,
    id: state.id,
    startAt: state.startAt,
    endAt: state.endAt,
    minArmy: state.minArmy,
    prizeSum: state.prizeSum,
    participantCount: countOptedInParticipants(participants),
    eligible,
    me: {
      registered: !!pStat,
      optedIn: !!(pStat?.optedIn),
      rating: pStat?.rating || 0,
      wins: pStat?.wins || 0,
      walkovers: pStat?.walkovers || 0,
      losses: pStat?.losses || 0,
      forfeits: pStat?.forfeits || 0,
      rank: myRank >= 0 ? myRank + 1 : null,
      power: myPower.power,
      chargedPower,                // сила при использовании 1 заряда
      totalUnits: myPower.totalUnits,
      battleCharges: buffs.battleCharges,
      powerCharges: buffs.powerCharges,
      powerBoostsToday: buffs.powerBoostsToday,
      resourcePacksBought: buffs.resourcePacksBought,
      tonPacksBought: buffs.tonPacksBought,
      chargesUsed: pStat?.chargesUsed || 0,
      powerChargesUsed: pStat?.powerChargesUsed || 0,
      walkoversToday: getWalkoversToday(playerId),
      walkoversCap: TOURNAMENT_CONFIG.MAX_WALKOVERS_PER_DAY,
    },
    incoming,
    outgoing,
    config: {
      maxPending: TOURNAMENT_CONFIG.MAX_PENDING,
      maxPendingForMe: getMaxPendingFor(playerId),
      timeoutHours: TOURNAMENT_CONFIG.CHALLENGE_TIMEOUT_HOURS,
      maxWalkoversPerDay: TOURNAMENT_CONFIG.MAX_WALKOVERS_PER_DAY,
      battle: {
        lossFactor: TOURNAMENT_CONFIG.BATTLE.LOSS_FACTOR,
        lootFactor: TOURNAMENT_CONFIG.BATTLE.LOOT_FACTOR,
        maxPairBattlesPerDay: TOURNAMENT_CONFIG.MAX_PAIR_BATTLES_PER_DAY,
      },
    },
    packs: packInfo,
    poolAccumulator: state.poolAccumulator || null,
  };
}

export function getTournamentParticipantRating(playerId) {
  const state = getState();
  if (!state || state.status !== 'active') return null;
  const p = getParticipants()[playerId];
  if (!p) return null;
  return p.rating || 0;
}

export function getLeaderboard(limit = 100) {
  const state = getState();
  const participants = state?.status === 'active' ? getParticipants() : {};
  const arr = Object.entries(participants)
    .filter(([, p]) => p.optedIn)
    .map(([pid, p]) => {
    const pl = db.getPlayer(pid);
    return {
      playerId: pid,
      name: pl?.displayName || pl?.username || 'Player',
      rating: p.rating || 0,
      wins: p.wins || 0,
      walkovers: p.walkovers || 0,
      losses: p.losses || 0,
      forfeits: p.forfeits || 0,
      power: pl ? computePlayerPower(pid).power : 0,
      thLevel: (db.getPlayerBuildings(pid) || []).find(b => b.type === 'townhall')?.level || 1,
      clanId: pl?.clanId || null,
      clanName: null,
    };
  }).sort((a, b) => (b.rating - a.rating) || (b.wins - a.wins) || (b.power - a.power));
  const prizes = state?.prizes || getDefaultPrizes();
  for (let i = 0; i < arr.length && i < limit; i++) {
    arr[i].prize = prizes[i] || 0;
    arr[i].rank = i + 1;
  }
  return arr.slice(0, limit);
}

export function getPlayerTournamentHistory(playerId) {
  const p = db.getPlayer(playerId);
  return (p?.tournamentHistory || []).slice().reverse().slice(0, 30);
}

export function getTournamentHistory() {
  return getHistory().slice().reverse();
}

/** Lightweight summary for /api/game/state — keeps the 🏆 FAB visible without a separate /tournament/state round-trip. */
export function getTournamentUiSummary() {
  const state = getState();
  const announcement = getAnnouncement();
  const active = !!(state && state.status === 'active');
  const announced = !!announcement;
  return {
    visible: active || announced,
    active,
    endAt: active ? state.endAt : null,
    startsAt: !active && announced ? announcement.startsAt : null,
    announced,
  };
}
