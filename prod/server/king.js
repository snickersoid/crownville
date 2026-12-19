import db from './db.js';
import { tt } from './_ticktimer.js';
import { getAddressBalance } from './wallet.js';
import { addSpendEntry, setOnSpendCallback } from './wallet-history.js';
import { getArmyPower, getTroopStats } from './troops.js';
import { getResearchBonuses } from './research.js';
import { getHeroBonuses, getPlayerHeroBonuses } from './heroes.js';
import { getClanBonuses } from './clan-research.js';
import { calcCityStats, getFortressData } from './game.js';
import { getKingReinforcementPool, returnAllReinforcements, clearReinforcementPool } from './king-reinforcements.js';
import { getClanForPlayer } from './clan.js';

const KING_TREASURY_ADDRESS = process.env.KING_TREASURY_ADDRESS || '';
const KING_TREASURY_REWARD_PCT = 0.20;
const KING_COMMISSION_PCT = 0.10;
const KING_REIGN_DAYS = 3;
const KING_SHIELD_SEC = 24 * 3600;

const KING_TROOPS_DEFAULT = {
  infantry: 10000,
  archers: 10000,
  cavalry: 10000,
  catapults: 10000,
};
const KING_REINFORCE_BONUS_PCT = 0.30;
const KING_COOLDOWN_DAYS = 4;

const KING_STATS = {
  infantry:  { atk: 8, hp: 40, def: 6 },
  archers:   { atk: 11, hp: 28, def: 4 },
  cavalry:   { atk: 14, hp: 48, def: 8 },
  catapults:  { atk: 24, hp: 32, def: 3 },
};

const KING_CITY = {
  cityMaxHp: 4000,
  cityDefense: 400,
};

const KING_COOLDOWN_SEC = 10 * 60;

const FORCED_ATTACK_DATE = '2026-04-01T20:00:00+03:00';
const FORCED_ATTACK_AT = Math.floor(new Date(FORCED_ATTACK_DATE).getTime() / 1000);

function getKingSettings() {
  return db.getSetting('kingConfig') || null;
}

export function getKingBaseTroops() {
  const cfg = getKingSettings();
  return cfg?.baseTroops || { ...KING_TROOPS_DEFAULT };
}

export function getKingConfig() {
  return {
    name: 'King of Crownville',
    troops: getKingBaseTroops(),
    stats: { ...KING_STATS },
    city: { ...KING_CITY },
    thLevel: 10,
    thIcon: '👑',
  };
}

export function initKingTimer() {
  let cfg = getKingSettings();
  if (!cfg) {
    cfg = { attackAt: FORCED_ATTACK_AT, treasuryAddress: KING_TREASURY_ADDRESS };
    db.setSetting('kingConfig', cfg);
  }
  if (KING_TREASURY_ADDRESS && cfg.treasuryAddress !== KING_TREASURY_ADDRESS) {
    cfg.treasuryAddress = KING_TREASURY_ADDRESS;
    db.setSetting('kingConfig', cfg);
  }

  setOnSpendCallback((amount, spenderTelegramId) => {
    applyKingCommission(amount, spenderTelegramId);
  });

  const reigning = getReigningKingRaw();
  const baseTroops = getKingBaseTroops();
  const attackAt = cfg.attackAt || FORCED_ATTACK_AT;
  console.log(`[king] Attack date → ${new Date(attackAt * 1000).toISOString()}`);
  console.log(`[king] Treasury address: ${cfg.treasuryAddress || '(not set)'}`);
  console.log(`[king] Base troops: inf=${baseTroops.infantry} arc=${baseTroops.archers} cav=${baseTroops.cavalry} cat=${baseTroops.catapults}`);
  if (reigning) {
    const now = Math.floor(Date.now() / 1000);
    const active = reigning.expiresAt && now <= reigning.expiresAt;
    console.log(`[king] Reigning King: ${reigning.playerName} (${reigning.telegramId}) | Active: ${active} | Earned: ${reigning.commissionsEarned || 0} TON`);
  }

  setInterval(() => tt('kingReignCheck', () => {
    const king = getReigningKingRaw();
    if (!king || !king.expiresAt) return;
    const now = Math.floor(Date.now() / 1000);
    if (now > king.expiresAt) {
      handleReignExpired(king);
    }
  }), 60_000);
}

function handleReignExpired(king) {
  const now = Math.floor(Date.now() / 1000);
  console.log(`[king] Reign expired for ${king.playerName} (${king.telegramId}). Processing reset...`);

  const reinforcements = getKingReinforcementPool();
  const currentBase = getKingBaseTroops();

  const newBase = {};
  for (const type of ['infantry', 'archers', 'cavalry', 'catapults']) {
    const totalArmy = (currentBase[type] || 0) + (reinforcements.totalTroops[type] || 0);
    const bonus = Math.floor(totalArmy * KING_REINFORCE_BONUS_PCT);
    newBase[type] = 10000 + bonus;
  }

  returnAllReinforcements();

  db.setSetting('reigningKing', null);

  const defaultAttackAt = now + KING_COOLDOWN_DAYS * 86400;
  const cfg = getKingSettings() || {};
  cfg.attackAt = Math.max(cfg.attackAt || 0, defaultAttackAt);
  cfg.baseTroops = newBase;
  db.setSetting('kingConfig', cfg);

  console.log(`[king] Reset complete. New base troops: ${JSON.stringify(newBase)}`);
  console.log(`[king] Next attack available: ${new Date(cfg.attackAt * 1000).toISOString()} (${KING_COOLDOWN_DAYS} days)`);
}

let cachedBalance = { value: 0, fetchedAt: 0 };

export async function getKingTreasuryBalance() {
  const settings = getKingSettings();
  const addr = settings?.treasuryAddress || KING_TREASURY_ADDRESS;
  if (!addr) return 0;

  const now = Date.now();
  if (cachedBalance.fetchedAt > 0 && now - cachedBalance.fetchedAt < 60000) {
    return cachedBalance.value;
  }

  try {
    const balance = await getAddressBalance(addr);
    cachedBalance = { value: balance, fetchedAt: now };
    return balance;
  } catch (e) {
    console.error('[king] Failed to fetch treasury balance:', e.message);
    return cachedBalance.value;
  }
}

export function getKingStatus() {
  const settings = getKingSettings();
  const now = Math.floor(Date.now() / 1000);
  const attackAt = settings?.attackAt || FORCED_ATTACK_AT;
  const remainingSec = Math.max(0, attackAt - now);
  const canAttack = remainingSec <= 0;

  const reigning = getReigningKingRaw();
  let reigningInfo = null;
  if (reigning) {
    const isActive = reigning.expiresAt && now <= reigning.expiresAt;
    const shieldActive = reigning.shieldUntil && now < reigning.shieldUntil;
    reigningInfo = {
      telegramId: reigning.telegramId,
      playerName: reigning.playerName,
      clanId: reigning.clanId || null,
      crownedAt: reigning.crownedAt,
      expiresAt: reigning.expiresAt,
      active: isActive,
      remainingSec: isActive ? Math.max(0, reigning.expiresAt - now) : 0,
      shieldActive: !!shieldActive,
      shieldRemainingSec: shieldActive ? Math.max(0, reigning.shieldUntil - now) : 0,
      commissionsEarned: reigning.commissionsEarned || 0,
    };
  }

  const reinforcements = getKingReinforcementPool();
  const baseTroops = getKingBaseTroops();
  const effectiveTroops = { ...baseTroops };
  for (const type of ['infantry', 'archers', 'cavalry', 'catapults']) {
    effectiveTroops[type] += (reinforcements.totalTroops[type] || 0);
  }
  const bonuses = getKingPlayerBonuses();
  const armyPower = getArmyPower(effectiveTroops, bonuses.research, bonuses.hero, bonuses.clan);

  const lock = db.getSetting('kingBattleLock');
  const battleInProgress = lock && lock.expiresAt > now;
  const replay = db.getSetting('kingBattleReplay');
  const REPLAY_TTL = 7 * 86400;
  const hasReplay = replay && (now - replay.storedAt < REPLAY_TTL);

  return {
    name: 'King of Crownville',
    troops: effectiveTroops,
    baseTroops,
    totalTroops: Object.values(effectiveTroops).reduce((s, v) => s + v, 0),
    stats: bonuses.stats,
    city: bonuses.city,
    armyPower,
    thLevel: 10,
    thIcon: '👑',
    attackAt,
    remainingSec,
    canAttack,
    treasuryAddress: settings?.treasuryAddress || KING_TREASURY_ADDRESS,
    reigningKing: reigningInfo,
    reinforcements: {
      totalTroops: reinforcements.totalTroops,
      totalCount: reinforcements.totalCount,
      contributorCount: reinforcements.contributorCount,
    },
    battleInProgress: !!battleInProgress,
    battleLockClan: battleInProgress ? lock.clanName : null,
    activeBattle: !!hasReplay,
    attackDisabled: !!db.getSetting('kingAttackDisabled'),
    globalCooldown: (() => {
      const gcd = db.getSetting('kingGlobalCooldown');
      return gcd && now < gcd ? { remainingSec: gcd - now } : null;
    })(),
    previousKingClanId: db.getSetting('previousKingClanId') || null,
    tournamentQualifiers: db.getSetting('kingTournamentQualifiers') || null,
  };
}

const KING_BONUS_SCALE = 0.50;
const KING_CITY_HP_CAP = 20000;
const KING_CITY_DEF_CAP = 2000;

function scaleBonuses(bonuses, factor) {
  const scaled = {};
  for (const [k, v] of Object.entries(bonuses || {})) {
    scaled[k] = typeof v === 'number' ? Math.round(v * factor) : v;
  }
  return scaled;
}

function getKingPlayerBonuses() {
  const reigning = getReigningKingRaw();
  if (!reigning?.telegramId) return { stats: { ...KING_STATS }, city: { ...KING_CITY }, fortress: null, research: {}, hero: {}, clan: {} };

  const player = db.getPlayer(reigning.telegramId);
  if (!player) return { stats: { ...KING_STATS }, city: { ...KING_CITY }, fortress: null, research: {}, hero: {}, clan: {} };

  const researchFull = getResearchBonuses(player.research);
  const heroFull = getPlayerHeroBonuses(player);
  const clanFull = getClanBonuses(reigning.telegramId);

  const research = scaleBonuses(researchFull, KING_BONUS_SCALE);
  const hero = scaleBonuses(heroFull, KING_BONUS_SCALE);
  const clan = scaleBonuses(clanFull, KING_BONUS_SCALE);

  const TROOP_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
  const stats = {};
  for (const type of TROOP_TYPES) {
    stats[type] = getTroopStats(type, research, hero, clan);
  }

  const buildings = db.getPlayerBuildings(reigning.telegramId);
  let city = buildings ? calcCityStats(buildings, research, clan, hero) : { ...KING_CITY };
  city = {
    cityMaxHp: Math.min(city.cityMaxHp, KING_CITY_HP_CAP),
    cityDefense: Math.min(city.cityDefense, KING_CITY_DEF_CAP),
  };
  const fortress = buildings ? getFortressData(buildings) : null;

  return { stats, city, fortress, research, hero, clan };
}

export function getKingForBattle() {
  const reinforcements = getKingReinforcementPool();
  const baseTroops = getKingBaseTroops();
  const troops = { ...baseTroops };
  for (const type of ['infantry', 'archers', 'cavalry', 'catapults']) {
    troops[type] += (reinforcements.totalTroops[type] || 0);
  }
  const bonuses = getKingPlayerBonuses();
  return {
    username: 'King of Crownville',
    troops,
    baseTroops,
    reinforcementTroops: reinforcements.totalTroops,
    stats: bonuses.stats,
    city: bonuses.city,
    fortress: bonuses.fortress,
    bonuses: { research: bonuses.research, hero: bonuses.hero, clan: bonuses.clan },
    thLevel: 10,
    thIcon: '👑',
    isKing: true,
  };
}

const BATTLE_LOCK_TTL = 120;

export function canAttackKing(attackerId) {
  const disabled = db.getSetting('kingAttackDisabled');
  if (disabled) return { ok: false, reason: 'king_disabled' };

  const qualifiers = db.getSetting('kingTournamentQualifiers');
  if (qualifiers?.clanIds?.length > 0) {
    const player = db.getPlayer(attackerId);
    const clanId = player?.clanId;
    if (!clanId || !qualifiers.clanIds.includes(clanId)) {
      return {
        ok: false,
        reason: 'not_qualified',
        message: 'Осада Короля доступна только кланам из топ-3 недельного турнира.',
        qualifiers: qualifiers.clans || [],
      };
    }
  }

  const settings = getKingSettings();
  const now = Math.floor(Date.now() / 1000);
  const attackAt = settings?.attackAt || FORCED_ATTACK_AT;
  if (now < attackAt) return { ok: false, reason: 'not_started', remainingSec: attackAt - now };

  const reigning = getReigningKingRaw();
  if (reigning?.shieldUntil && now < reigning.shieldUntil) {
    return { ok: false, reason: 'king_shield', remainingSec: reigning.shieldUntil - now };
  }

  const lock = db.getSetting('kingBattleLock');
  if (lock && lock.expiresAt > now) {
    return { ok: false, reason: 'battle_in_progress', clanName: lock.clanName || '???', remainingSec: lock.expiresAt - now };
  }

  const globalCd = db.getSetting('kingGlobalCooldown');
  if (globalCd && now < globalCd) {
    return { ok: false, reason: 'global_cooldown', remainingSec: globalCd - now };
  }

  const lastAttack = db.getSetting(`kingLastAttack_${attackerId}`);
  if (lastAttack && now - lastAttack < KING_COOLDOWN_SEC) {
    return { ok: false, reason: 'cooldown', remainingSec: KING_COOLDOWN_SEC - (now - lastAttack) };
  }

  return { ok: true };
}

export function setGlobalKingCooldown() {
  const now = Math.floor(Date.now() / 1000);
  db.setSetting('kingGlobalCooldown', now + KING_COOLDOWN_SEC);
}

const DEFENSE_SHIELD_SEC = 4 * 3600;

export function grantDefenseShield() {
  const king = getReigningKingRaw();
  if (!king) return;
  const now = Math.floor(Date.now() / 1000);
  king.shieldUntil = now + DEFENSE_SHIELD_SEC;
  db.setSetting('reigningKing', king);
  console.log(`[king] Defense shield granted: ${DEFENSE_SHIELD_SEC / 3600}h until ${new Date((now + DEFENSE_SHIELD_SEC) * 1000).toISOString()}`);
}

export function getPreviousKingClanId() {
  return db.getSetting('previousKingClanId') || null;
}

export function getPreviousKingClanMembers() {
  return db.getSetting('previousKingClanMembers') || [];
}

export function setKingBattleLock(clanId, clanName) {
  const now = Math.floor(Date.now() / 1000);
  db.setSetting('kingBattleLock', { clanId, clanName, startedAt: now, expiresAt: now + BATTLE_LOCK_TTL });
}

export function clearKingBattleLock() {
  db.setSetting('kingBattleLock', null);
}

export function storeKingBattleReplay(data) {
  db.setSetting('kingBattleReplay', { ...data, storedAt: Math.floor(Date.now() / 1000) });
}

export function getKingBattleReplay() {
  const replay = db.getSetting('kingBattleReplay');
  if (!replay) return null;
  const now = Math.floor(Date.now() / 1000);
  const REPLAY_TTL = 7 * 86400;
  if (now - replay.storedAt > REPLAY_TTL) return null;
  return replay;
}

export function recordKingAttack(attackerId) {
  db.setSetting(`kingLastAttack_${attackerId}`, Math.floor(Date.now() / 1000));
}

export function resetKingSiege() {
  db.setSetting('kingSiege', null);
}

// ═══════════════════════════════════════════════════
// Reigning King system
// ═══════════════════════════════════════════════════

function getReigningKingRaw() {
  return db.getSetting('reigningKing') || null;
}

export function getReigningKing() {
  const king = getReigningKingRaw();
  if (!king) return null;
  const now = Math.floor(Date.now() / 1000);
  if (king.expiresAt && now > king.expiresAt) {
    db.setSetting('previousKingClanId', null);
    db.setSetting('previousKingClanMembers', []);
    db.setSetting('reigningKing', null);
    console.log('[king] Reign expired, cleared previousKingClan block');
    return null;
  }
  return king;
}

export function crownNewKing(telegramId, playerName, treasuryRewardTon, clanId) {
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + KING_REIGN_DAYS * 86400;
  const shieldUntil = now + KING_SHIELD_SEC;

  const prevKing = getReigningKingRaw();
  if (prevKing?.clanId) {
    db.setSetting('previousKingClanId', prevKing.clanId);
    const prevClan = db.getClan(prevKing.clanId);
    if (prevClan?.members) {
      db.setSetting('previousKingClanMembers', prevClan.members.map(m => String(m.id)));
    }
    console.log(`[king] Stored previous king clan: ${prevKing.clanId} (${prevClan?.name || '?'}) with ${prevClan?.members?.length || 0} members`);
  }

  returnAllReinforcements();
  clearReinforcementPool();

  const reign = {
    telegramId: String(telegramId),
    playerName,
    clanId: clanId || null,
    crownedAt: now,
    expiresAt,
    shieldUntil,
    treasuryReward: treasuryRewardTon,
    commissionsEarned: 0,
  };
  db.setSetting('reigningKing', reign);

  console.log(`[king] Crowned ${telegramId} (${playerName}): treasury ${treasuryRewardTon} TON → clan ${clanId || 'n/a'}, shield 24h, reign until ${new Date(expiresAt * 1000).toISOString()}`);

  return reign;
}

export function applyKingCommission(spentTon, spenderTelegramId) {
  const king = getReigningKing();
  if (!king || spentTon <= 0) return 0;
  if (String(spenderTelegramId) === king.telegramId) return 0;

  const commission = +(spentTon * KING_COMMISSION_PCT).toFixed(4);
  if (commission < 0.0001) return 0;

  if (king.clanId) {
    const clan = db.getClan(king.clanId);
    if (clan) {
      const treasury = clan.treasury || { gold: 0, food: 0, wood: 0, ore: 0, tons: 0 };
      treasury.tons = +((treasury.tons || 0) + commission).toFixed(4);
      clan.treasury = treasury;

      const log = clan.treasuryLog || [];
      log.push({
        type: 'income',
        source: 'king_commission',
        from: spenderTelegramId,
        amounts: { tons: commission },
        ts: Math.floor(Date.now() / 1000),
      });
      if (log.length > 500) log.splice(0, log.length - 500);
      clan.treasuryLog = log;
      db.saveClan(clan);
    }
  }

  king.commissionsEarned = +((king.commissionsEarned || 0) + commission).toFixed(4);
  db.setSetting('reigningKing', king);

  return commission;
}

export function getReigningKingStatus() {
  const king = getReigningKing();
  if (!king) return null;
  const now = Math.floor(Date.now() / 1000);
  return {
    telegramId: king.telegramId,
    playerName: king.playerName,
    crownedAt: king.crownedAt,
    expiresAt: king.expiresAt,
    remainingSec: Math.max(0, king.expiresAt - now),
    treasuryReward: king.treasuryReward,
    commissionsEarned: king.commissionsEarned || 0,
    commissionPct: KING_COMMISSION_PCT * 100,
  };
}

export {
  KING_TROOPS_DEFAULT, KING_STATS, KING_CITY, KING_COOLDOWN_SEC,
  KING_TREASURY_REWARD_PCT, KING_COMMISSION_PCT, KING_REIGN_DAYS, KING_SHIELD_SEC,
  BATTLE_LOCK_TTL,
};

export { getReigningKingRaw };
