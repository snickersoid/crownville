import { faucetClosed, faucetOpen, chestClosed, chestLockedMsg } from '../faucets.js'; // РАЗДАЧИ-1212, СУНДУКИ-1312
import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import db from '../db.js';
import { rubezhAllowed } from './rubezh.js'; // RUBEZH-2612
import { likesTop } from '../kingdom.js'; // рейтинг «Лайки»
import { listPresaleChests, openPresaleChest as _openPresaleChest, ensurePresaleChests } from '../presale-chests.js';
import { getReferralRate, planReferralRes } from '../referral.js';
import { chargeTonFundFirst } from '../ton-fund.js';
import { getGoldPricingInfo, goldCostForTon } from '../gold-pricing.js';
import { getDomeStatus, canActivateDome, activateDome, activateUnbreakableDome, DOME_DURATION, DOME_COOLDOWN } from '../bots.js';
import { COUNTER_MATRIX } from '../battle.js';
import { getNftReliktUrl, getNftReliktSlots, hasNftRelikt, hasNftReliktShield, reliktEquippedOnHero, isReliktLocked, getReliktRentalGrant, reliktKindsFor, isReliktKindActive, isReliktListedForSale, activeReliktKindOf } from '../nft-relikt.js';
import { syncHydraHoldings, hydraSyncDue } from './hero.js';
import { getSkinboxUrl } from '../skinbox.js';
import { getKingStatus, getKingTreasuryBalance } from '../king.js';
import { getReinforcementsByPlayer } from '../king-reinforcements.js';
import { publicSummary as armyCapSummary, getArmyCapStatus, exchangeUnitsForItem, UNIT_POWER } from '../army-cap.js';
import {
  getEconomyStatus,
  recordEmission,
  buildEconomyContext,
  getPlayerShareInfo,
  getReinvestNextCost,
  getReinvestBatchCost,
  invalidateTotalWeightsCache,
  isEmissionPoolEnabled,
  isEmissionPoolLogOnly,
  getDailyPool,
  getEmissionLogSnapshot,
  flushEmissionLogNow,
} from '../economy-cap.js';
import { isCraftingEnabled, getVisibleRecipes, craft as doCraft } from '../crafting.js';
import { isFairOpen, isFairDisabled, getFairSundayWindow, sendBasiliskEggs } from '../fair.js';
import { isWinter, winterProductionMult, feedWinterEggs, feedUnemployedWinterEggs, feedTroopWinterEggs, getWinterClientState, isFrozen, stickSpearInHearth } from '../winter.js';
import { isWalkerFrozen, accrueLaborRepayment, getDrakarisAmuletForPlayer, getWalkerSpearForPlayer, getLeaderStaffForPlayer, getOrderTorchForPlayer } from '../walkers.js';
import { getSeasonClientState } from '../season.js';
import { getBirthdayStatus, ackBirthday } from '../birthdays.js';
import { getBankStaff, getBankStaffTotal, isBankStaffed, BANK_DEPTS, BANK_STAFF_PER_DEPT } from '../bank.js';
import { getTournamentUiSummary } from '../tournament.js';
import { buyAutoTrain, getAutoTrainStatus, tryAutoTrain, toggleAutoTrainPause, catchUpOfflineAutoTrain, setAutoTrainType, applySpeedupPoolToTraining, autoPauseIfArmyMaxed } from '../auto-train.js';
import {
  BUILDING_CONFIG,
  BUILDING_ORDER,
  NAV_ITEMS,
  RESOURCE_TYPES,
  RESOURCE_BUILDING_MAP,
  getSlotCost,
  getSlotResourceCost,
  calculatePendingResources,
  getTotalProductionPerMinute,
  getBuildingProduction,
  productionBonusMult,
  incomeFactors,
  getBuildingIcon,
  getUpgradeCost,
  getMaxLevel,
  checkDependencies,
  getUpgradeConfig,
  calculateBuildingPopulation,
  getPopulationStats,
  getWorkerCapacity,
  getTownhallBonus,
  getWarehouseCapacity,
  getUiIcons,
  getDamagePenalty,
  calcRepairCost,
  computeCityTotals,
  FORTRESS_SUB_CONFIG,
  getFortressData,
  calculatePlayerPower,
  getKingdomCombatPower,
  getKingdomFullPower,
  playerInGameTonSpent,
  buildRankings,
  setLikesRows,
  buildLeagues,
  ackLeagueChest,
  openLeagueChest,
  REBALANCE_START_TS,
  getGraceMult,
  getThPenaltyScale,
  getGarrisonMult,
  getPlayerDeployedTroops,
} from '../game.js';
import {
  RESEARCH_TREE,
  SLOT_COSTS,
  getResearchBonuses,
  canResearch,
  getResearchCost,
  completeResearches,
} from '../research.js';
import {
  HERO_CONFIG,
  getHeroBonuses,
  getPlayerHeroBonuses,
  getHeroCost,
  completeHeroUpgrades,
} from '../heroes.js';
import {
  TROOP_CONFIG,
  getMaxBatch,
  getUnitCap,
  getTrainCost,
  getTrainTime,
  getTroopStats,
  completeTraining,
  getArmyPower,
  getArmyPowerBreakdown,
  getArmyUpkeepPerHour,
  UPKEEP_RATES,
  getGlobalTroopCap,
  getGlobalTroopStatus,
  getTotalTroops,
} from '../troops.js';


import { ITEM_CONFIG, getItemConfig, addItems, removeItems, removeMultipleItems, calcOptimalBoost, salvageDomeItem } from '../items.js';
import { applyDrop, ITEM_RARITY, RARITY_COLORS, RARITY_NAMES, DROP_CONFIG } from '../loot.js';
import { PACK_CONFIG, getPackPrice, applyPack, getPacksForClient, isEarlyPlayer, deliverPendingSubscriptions } from '../packs.js';
import { notifyPackPurchase } from '../notifications.js';
import { notifyPlayer } from '../notify.js';
import { getAmbassadorLinks } from '../ambassador-links.js';
import { getClanForPlayer, getClanPublicInfo, getClanMemberInfo, getMemberRole, canManageMembers, CLAN_LEVELS, CLAN_ROLES, CLAN_CREATE_COST, addToClanTreasury, repayClanLoan, CLAN_TREASURY_PCT } from '../clan.js';
import { getClanBonuses } from '../clan-research.js';
import { addSpendEntry } from '../wallet-history.js';
import { getVipStatus, claimVipDailyRewards } from '../vip.js';
import { creditSystem } from '../system-treasury.js';
import { recordEmissionLog } from '../emission-log.js';
import { pickRandomArtifactKind, newArtifactInstance, getArtifactByKind, hasHydraNftEquipped } from '../artifacts.js';
import { isDemo, seedDemoPlayer, assertNotDemo } from '../demo.js';
import { listQuests, getQuestProgress, claimQuest } from '../quests.js';

// NFT Relikt — the 12 LightSword winners. Map + helpers now live in
// ../nft-relikt.js so battle.js (scout card sword) and the rankings/own-avatar
// golden-armor frame share one source of truth. See that file for the id map.

// Догонялка (релиз 12.12): ускорение добычи молодым аккаунтам после флэт-старта новичка (см. game.js globalMult).
const CATCHUP_DAYS = Number(process.env.CATCHUP_DAYS || 30);
const CATCHUP_BY_TH = { 4: 2.0, 5: 1.6, 6: 1.3 };
function getCatchUpMult(player, buildings) {
  if (!player || player.isBot || !player.createdAt) return 1;
  if ((Date.now() / 1000 - Math.max(player.createdAt, Number(player.newWorldAt) || 0)) / 86400 >= CATCHUP_DAYS) return 1; // «Новый мир»
  const th = Array.isArray(buildings) ? buildings.find((b) => b && b.type === 'townhall') : null;
  return CATCHUP_BY_TH[th ? th.level || 1 : 1] || 1;
}

import { refreshSkinProduction, skinProductionPct } from '../skin-production.js'; // бонус скинов к добыче 13.12
function getPlayerBoosts(player, buildings, researchBonuses, heroBonuses, clanBonuses) {
  const now = Math.floor(Date.now() / 1000);
  let pb = player.productionBoost || null;
  if (player.vipExpiresAt && player.vipExpiresAt > now && (!pb || !pb.expiresAt || pb.expiresAt <= now)) {
    pb = { multiplier: 2, expiresAt: player.vipExpiresAt };
    player.productionBoost = pb;
    db.updatePlayer(player.telegramId || player.id, { productionBoost: pb });
  }
  return {
    productionBoost: pb,
    permanentProductionBoost: player.permanentProductionBoost || null,
    catchUpMult: getCatchUpMult(player, buildings),
    skinMult: 1 + skinProductionPct(player, (skinProd) => db.updatePlayer(player.telegramId || player.id, { skinProd })) / 100,
    damagePenalty: getDamagePenalty(buildings, researchBonuses, heroBonuses, clanBonuses),
  };
}

const BETA_FOUNDERS = (process.env.BETA_FOUNDERS ?? 'olegkotelegko,alexey_zarya,MuLangB')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

const __dirname_game = path.dirname(fileURLToPath(import.meta.url));
const AVATARS_DIR = path.join(__dirname_game, '..', 'data', 'uploads', 'avatars');
fs.mkdirSync(AVATARS_DIR, { recursive: true });

const avatarStorage = multer.diskStorage({
  destination: AVATARS_DIR,
  filename: (req, _file, cb) => {
    const tid = req.telegramId || req.body?.telegram_id || 'unknown';
    const ext = '.jpg';
    cb(null, `avatar_${tid}${ext}`);
  },
});
const avatarUpload = multer({
  storage: avatarStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(jpeg|png|webp|gif)$/.test(file.mimetype)) cb(null, true);
    else cb(new Error('Images only (jpg, png, webp, gif)'));
  },
});

const botOnlyRouter = Router();

botOnlyRouter.post('/set-referral', (req, res) => {
  const { telegram_id, referred_by, bot_secret } = req.body;
  const allowedTokens = [process.env.BOT_TOKEN, process.env.PUBLIC_BOT_TOKEN].filter(Boolean);
  if (!allowedTokens.length || !allowedTokens.includes(bot_secret)) {
    return res.status(403).json({ error: 'forbidden' });
  }
  if (!telegram_id || !referred_by) {
    return res.status(400).json({ error: 'telegram_id and referred_by required' });
  }
  if (String(telegram_id) === String(referred_by)) {
    return res.status(400).json({ error: 'self_referral' });
  }
  db.setPendingReferral(String(telegram_id), String(referred_by));
  console.log('[ref] Pending referral set:', telegram_id, '<-', referred_by);
  res.json({ ok: true });
});

botOnlyRouter.get('/ambassador-links', (req, res) => {
  const allowedTokens = [process.env.BOT_TOKEN, process.env.PUBLIC_BOT_TOKEN].filter(Boolean);
  const secret = req.query.bot_secret || req.headers['x-bot-secret'];
  if (!allowedTokens.length || !allowedTokens.includes(secret)) {
    return res.status(403).json({ error: 'forbidden' });
  }
  const id = req.query.id;
  if (!id) return res.json({ ok: false });
  const player = db.getPlayer(String(id));
  if (!player || !player.ambassador) return res.json({ ok: false });
  const links = getAmbassadorLinks(String(id));
  if (!links) return res.json({ ok: false });
  res.json({ ok: true, ...links });
});

botOnlyRouter.get('/player-stats', (req, res) => {
  const allowedTokens = [process.env.BOT_TOKEN, process.env.PUBLIC_BOT_TOKEN].filter(Boolean);
  const secret = req.query.bot_secret || req.headers['x-bot-secret'];
  if (!allowedTokens.length || !allowedTokens.includes(secret)) {
    return res.status(403).json({ error: 'forbidden' });
  }
  const id = String(req.query.id || '');
  if (!id) return res.status(400).json({ error: 'id required' });
  const player = db.getPlayer(id);
  if (!player) return res.status(404).json({ error: 'player not found' });

  const wh = player.walletHistory || [];
  const deposits = wh.filter(h => h.type === 'deposit' && h.status === 'completed');
  const packPurchases = wh.filter(h => h.type === 'pack_purchase' && h.status === 'completed');
  const withdrawals = wh.filter(h => h.type === 'withdraw' && (h.status === 'completed' || h.status === 'pending'));
  const referralBonuses = wh.filter(h => h.type === 'referral_bonus');
  const spends = wh.filter(h => !['deposit', 'withdraw', 'pack_purchase', 'referral_bonus'].includes(h.type) && h.status === 'completed');

  const spendByType = {};
  for (const s of spends) { const t = s.type || 'unknown'; spendByType[t] = +(((spendByType[t] || 0) + (s.amount || 0)).toFixed(4)); }

  const resources = player.resources || {};
  const buildings = db.getPlayerBuildings(id);
  const th = buildings.find(b => b.type === 'townhall');
  const fortress = buildings.find(b => b.type === 'fortress');
  const production = getTotalProductionPerMinute(buildings);
  const researchBonuses = getResearchBonuses(player.research || {});
  const heroBonuses = getPlayerHeroBonuses(player, researchBonuses);
  const power = getArmyPower(player.troops || {}, researchBonuses, heroBonuses, {});
  const fortData = getFortressData(buildings);

  const troops = player.troops || {};
  const totalTroops = Object.values(troops).reduce((s, v) => s + (v || 0), 0);

  const heroLevels = {};
  for (const [hid, hdata] of Object.entries(player.heroes || {})) {
    if (hdata && hdata.level > 0) heroLevels[hid] = hdata.level;
  }

  const refFrom = player.referralEarningsFrom || {};
  const topReferrals = Object.entries(refFrom)
    .map(([rid, data]) => {
      const rp = db.getPlayer(rid);
      return { name: rp ? (rp.displayName || rp.username || rid) : rid, tons: data.tons || 0 };
    })
    .filter(r => r.tons > 0)
    .sort((a, b) => b.tons - a.tons)
    .slice(0, 5);

  const createdAt = player.createdAt || 0;
  const daysPlaying = createdAt ? Math.floor((Date.now() / 1000 - createdAt) / 86400) : 0;

  res.json({
    ok: true,
    name: player.displayName || player.username || 'Traveler',
    createdAt, daysPlaying,
    finance: {
      deposited: +deposits.reduce((s, h) => s + (h.amount || 0), 0).toFixed(4),
      depositCount: deposits.length,
      packsOnchain: +packPurchases.reduce((s, h) => s + (h.amount || 0), 0).toFixed(4),
      packCount: packPurchases.length,
      withdrawn: +withdrawals.reduce((s, h) => s + (h.amount || 0), 0).toFixed(4),
      withdrawCount: withdrawals.length,
      spent: +spends.reduce((s, h) => s + (h.amount || 0), 0).toFixed(4),
      referralEarned: +referralBonuses.reduce((s, h) => s + (h.amount || 0), 0).toFixed(4),
      balance: +(player.tons || 0).toFixed(4),
      spendByType,
    },
    resources: { gold: Math.floor(resources.gold || 0), food: Math.floor(resources.food || 0), wood: Math.floor(resources.wood || 0), ore: Math.floor(resources.ore || 0) },
    production: { gold: +production.gold.toFixed(1), food: +production.food.toFixed(1), wood: +production.wood.toFixed(1), ore: +production.ore.toFixed(1) },
    battles: {
      total: player.battlesTotal || 0,
      won: player.battlesWon || 0,
      lost: (player.battlesTotal || 0) - (player.battlesWon || 0),
      winRate: (player.battlesTotal || 0) > 0 ? Math.round(((player.battlesWon || 0) / player.battlesTotal) * 100) : 0,
    },
    army: { troops, totalTroops, power },
    city: {
      thLevel: th?.level || 0,
      fortressLevel: fortress?.level || 0,
      fortressBonus: fortData ? +(Object.values(fortData).reduce((s, v) => typeof v === 'object' && v?.level ? s + v.level : s, 0)).toFixed(0) : 0,
      buildingCount: buildings.length,
    },
    heroes: heroLevels,
    referrals: {
      count: player.referralCount || 0,
      tonEarned: +(player.referralTonEarned || 0).toFixed(4),
      referredBy: player.referredBy || null,
      top: topReferrals,
    },
    packs: Object.keys(player.purchasedPacks || {}),
  });
});

// РЕФЕРАЛКА-1312: начисление ресурсов приглашающему за сбор приглашённого (правила: referral.js planReferralRes).
function giveReferralResources(invitedId, referrerId, pending) {
  try {
    const referrer = db.getPlayer(referrerId);
    if (!referrer || isDemo(referrer)) return;
    const rate = getReferralRate(referrer);
    const bonus = {};
    for (const r of Object.keys(pending)) {
      const b = +(pending[r] * rate).toFixed(1);
      if (b >= 0.1) bonus[r] = b;
    }
    if (!Object.keys(bonus).length) return;
    const now = Math.floor(Date.now() / 1000);
    const refBuildings = db.getPlayerBuildings(referrerId);
    const rb = getResearchBonuses(referrer.research);
    const hb = getPlayerHeroBonuses(referrer);
    const cb = getClanBonuses(referrerId);
    const boosts = getPlayerBoosts(referrer, refBuildings, rb, hb, cb);
    const ec = buildEconomyContext({ player: referrer, buildings: refBuildings, researchBonuses: rb, heroBonuses: hb, clanBonuses: cb, playerBoosts: boosts });
    const hour = calculatePendingResources(refBuildings, now - 3600, rb, hb, cb, boosts, null, null, null, ec, referrer.decayBase);
    const dailyProd = {};
    for (const r of ['gold', 'food', 'wood', 'ore']) dailyProd[r] = Math.max(0, Number(hour?.pending ? hour.pending[r] : hour?.[r]) || 0) * 24;
    const capacity = getWarehouseCapacity(refBuildings, cb.warehouse_capacity_pct || 0);
    const plan = planReferralRes(referrer, bonus, dailyProd, capacity, now);
    if (!plan) return;
    const refRes = { ...referrer.resources };
    for (const [r, v] of Object.entries(plan.grant)) refRes[r] = +((refRes[r] || 0) + v).toFixed(1);
    const earn = referrer.referralEarningsFrom || {};
    const e = earn[invitedId] || { food: 0, wood: 0, ore: 0, gold: 0, tons: 0 };
    for (const [r, v] of Object.entries(plan.grant)) e[r] = +((e[r] || 0) + v).toFixed(1);
    earn[invitedId] = e;
    db.updatePlayer(referrerId, { resources: refRes, referralEarningsFrom: earn, referralResDay: plan.day });
  } catch (err) { console.error('[referral-res] skipped:', err.message); }
}

const router = Router();

const _playerActionLocks = new Set();
function acquirePlayerLock(tid) {
  if (_playerActionLocks.has(tid)) return false;
  _playerActionLocks.add(tid);
  return true;
}
function releasePlayerLock(tid) {
  _playerActionLocks.delete(tid);
}

/** Per-player action cooldowns — anti-clicker / macro spam on hot endpoints. */
const _actionCooldownAt = new Map();
const ACTION_COOLDOWN_MS = {
  collect: 2500,
  train: 1500,
  itemBoost: 1500,
};
function checkActionCooldown(tid, action) {
  const ms = ACTION_COOLDOWN_MS[action];
  if (!ms) return 0;
  const key = `${tid}:${action}`;
  const last = _actionCooldownAt.get(key) || 0;
  const wait = ms - (Date.now() - last);
  if (wait > 0) return Math.ceil(wait / 1000);
  _actionCooldownAt.set(key, Date.now());
  return 0;
}

function getAuthTelegramId(req) {
  return req.telegramId || null;
}

function getGlobalSpeedBoost() {
  const boost = db.getSetting('globalSpeedBoost');
  if (!boost || !boost.expiresAt) return 1;
  const now = Math.floor(Date.now() / 1000);
  if (now >= boost.expiresAt) return 1;
  return boost.multiplier || 1;
}

function getGlobalSpeedBoostInfo() {
  const boost = db.getSetting('globalSpeedBoost');
  if (!boost || !boost.expiresAt) return null;
  const now = Math.floor(Date.now() / 1000);
  if (now >= boost.expiresAt) return null;
  return { multiplier: boost.multiplier, remainingSec: boost.expiresAt - now };
}

// --- Auto-complete upgrades whose timer has expired ---

function completeUpgrades(telegramId) {
  const buildings = db.getPlayerBuildings(telegramId);
  // 2026-05-06 fast-path: skip the bonus calc and HP-aware fields when
  // the player has nothing in flight. /state polls fire constantly and
  // 90%+ of them target idle players. Cuts ~0.5-1ms per call.
  const now = Math.floor(Date.now() / 1000);
  let hasFinishedUpgrade = false;
  for (const b of buildings) {
    if (b.upgradingTo && b.upgradeFinishAt && b.upgradeFinishAt <= now) {
      hasFinishedUpgrade = true;
      break;
    }
  }
  if (!hasFinishedUpgrade) return false;

  let changed = false;

  const bonus = getTownhallBonus(buildings);
  const player = db.getPlayer(telegramId);
  const rBon = player ? getResearchBonuses(player.research) : {};
  const hBon = player ? getPlayerHeroBonuses(player) : {};
  const cBon = getClanBonuses(telegramId);
  const hpMult = 1 + ((rBon.building_hp_pct || 0) + (hBon.building_hp_pct || 0) + (cBon.building_hp_pct || 0)) / 100;

  for (const b of buildings) {
    if (b.upgradingTo && b.upgradeFinishAt && b.upgradeFinishAt <= now) {
      const newLevel = b.upgradingTo;
      const config = BUILDING_CONFIG[b.type];
      const bonusMult = b.type === 'townhall' ? 1 : (1 + bonus / 100);
      const newMaxHp = config?.baseHP ? Math.round(config.baseHP * newLevel * bonusMult * hpMult) : undefined;

      const update = {
        level: newLevel,
        upgradingTo: null,
        upgradeStartedAt: null,
        upgradeFinishAt: null,
      };
      if (newMaxHp !== undefined) {
        update.currentHp = newMaxHp;
      }
      if (b.type === 'hut' || b.type === 'townhall') {
        if (!b.lastPopulationUpdate) update.lastPopulationUpdate = now;
      }
      db.updateBuilding(b.id, update);
      changed = true;
    }
  }
  if (changed) {
    // Building level changed → player's production weight changed → the
    // global pool share denominator is now stale. Drop the cache so the
    // next /game/state recomputes accurately.
    invalidateTotalWeightsCache('completeUpgrades');
  }
  return changed;
}

// --- Update population for all houses ---

function updatePopulations(telegramId) {
  const buildings = db.getPlayerBuildings(telegramId);
  // 2026-05-06 fast-path: huts/townhalls only grow population over time,
  // so if every house has a `lastPopulationUpdate` within the last 60s
  // we can skip the bonus calc + iteration entirely. Saves ~3 lookups +
  // an O(N) scan on every /state poll for established towns.
  const now = Math.floor(Date.now() / 1000);
  let needsUpdate = false;
  for (const b of buildings) {
    if (b.type !== 'hut' && b.type !== 'townhall') continue;
    const lastUpd = b.lastPopulationUpdate || 0;
    if (now - lastUpd >= 60) { needsUpdate = true; break; }
  }
  if (!needsUpdate) return;

  const bonus = getTownhallBonus(buildings);
  const player = db.getOrCreatePlayer(telegramId);
  try { if (hydraSyncDue(telegramId)) syncHydraHoldings(player, telegramId).catch(() => {}); } catch (_) {}
  const rBonuses = getResearchBonuses(player.research);

  for (const b of buildings) {
    if (b.type !== 'hut' && b.type !== 'townhall') continue;
    const popData = calculateBuildingPopulation(b, bonus, rBonuses);
    if (popData && popData.population !== (b.population ?? 1)) {
      db.updateBuilding(b.id, {
        population: popData.population,
        lastPopulationUpdate: now,
      });
    }
  }
}

// --- HP Regeneration (1% of maxHP per hour) ---

function regenHp(telegramId) {
  const buildings = db.getPlayerBuildings(telegramId);
  // 2026-05-06 fast-path: most players never lose HP between /state polls.
  // If no building has a tracked currentHp value we can skip the entire
  // bonus/regen computation. This saves ~5 lookups + iteration on every
  // poll for the 95%+ of players who aren't actively being attacked.
  let anyDamaged = false;
  for (const b of buildings) {
    if (typeof b.currentHp === 'number') { anyDamaged = true; break; }
  }
  if (!anyDamaged) return;
  const now = Math.floor(Date.now() / 1000);
  const bonus = getTownhallBonus(buildings);
  const player = db.getOrCreatePlayer(telegramId);
  const researchBonuses = getResearchBonuses(player.research);
  const heroBonuses = getPlayerHeroBonuses(player);
  const clanBonuses = getClanBonuses(telegramId);
  const combinedHpPct = (researchBonuses.building_hp_pct || 0) + (heroBonuses.building_hp_pct || 0) + (clanBonuses.building_hp_pct || 0);
  const hpMult = 1 + combinedHpPct / 100;
  const hasDomeActive = player.domeExpiresAt && now < player.domeExpiresAt;

  for (const b of buildings) {
    const config = BUILDING_CONFIG[b.type];
    if (!config || !config.baseHP) continue;
    const level = b.level || 1;
    const bonusMult = b.type === 'townhall' ? 1 : (1 + bonus / 100);
    const maxHp = Math.round(config.baseHP * level * bonusMult * hpMult);
    const current = b.currentHp ?? maxHp;
    if (current >= maxHp) continue;

    const lastRegen = b.lastHpRegen || b.createdAt || now;
    const elapsed = Math.max(0, now - lastRegen);
    if (elapsed < 60) continue;

    const regenRate = hasDomeActive ? 0.05 : 0.01;
    const regenPerSec = maxHp * regenRate / 3600;
    const healed = Math.min(maxHp - current, Math.floor(regenPerSec * elapsed));
    if (healed > 0) {
      db.updateBuilding(b.id, { currentHp: current + healed, lastHpRegen: now });
    }
  }
}

// --- Worker stats ---

function getWorkerStats(buildings, researchBonuses = {}, player = null) {
  const bonus = getTownhallBonus(buildings);
  const totalPopulation = buildings
    .filter((b) => b.type === 'hut' || b.type === 'townhall')
    .reduce((sum, b) => {
      const pop = calculateBuildingPopulation(b, bonus, researchBonuses);
      return sum + (pop ? pop.population : (b.population || 0));
    }, 0);

  const usedByBuildings = buildings
    .filter((b) => RESOURCE_BUILDING_MAP[b.type])
    .reduce((sum, b) => sum + (b.workers || 0), 0);

  // Сотрудники банка (Кредитный/Депозитный/Бинарка) тоже «числятся на работе» —
  // они занимают жителей из общего населения (Olegka 2026-08-21).
  const usedByBank = player ? getBankStaffTotal(player) : 0;
  const usedWorkers = usedByBuildings + usedByBank;

  return {
    totalPopulation,
    availableWorkers: Math.max(0, totalPopulation - usedWorkers),
    usedWorkers,
  };
}

// --- Enrich buildings with level-aware data ---

function enrichBuildings(buildings, researchBonuses = {}, heroBonuses = {}, clanBonuses = {}, goldFrozen = false, goldThawMult = 1, noTimeFloor = false) {
  const mergedBonuses = { ...researchBonuses };
  for (const src of [heroBonuses, clanBonuses]) {
    for (const [k, v] of Object.entries(src || {})) {
      mergedBonuses[k] = (mergedBonuses[k] || 0) + v;
    }
  }
  researchBonuses = mergedBonuses;
  const upgradeConfig = getUpgradeConfig();
  const bonus = getTownhallBonus(buildings);
  return buildings.filter((b) => BUILDING_CONFIG[b.type]).map((b) => {
    const config = BUILDING_CONFIG[b.type];
    // ❄️ Заморозка золота Рынка/Ратуши: показываем 0 золота, ставим icy-рендер и
    // флаг frozen, чтобы клиент нарисовал вмёрзшее здание вместо эмодзи.
    const isFrozen = !!goldFrozen && (b.type === 'market' || b.type === 'townhall');
    const production = getBuildingProduction(b, bonus);
    if (isFrozen) production.gold = 0;
    else if ((b.type === 'market' || b.type === 'townhall') && goldThawMult !== 1) production.gold = (production.gold || 0) * goldThawMult; // частичная растопка CROWN
    const icon = getBuildingIcon(b, { frozen: isFrozen });
    const maxLevel = getMaxLevel(b.type);

    // Apply research + hero production bonuses
    const allProdBonus = (researchBonuses.all_production_pct || 0) / 100;
    const resBonusKeys = {
      gold: ['gold_production_pct', 'gold_per_worker_pct', 'gold_speed_pct'],
      food: ['food_production_pct', 'food_per_worker_pct', 'food_speed_pct'],
      wood: ['wood_production_pct', 'wood_per_worker_pct', 'wood_speed_pct'],
      ore: ['ore_production_pct', 'ore_per_worker_pct', 'ore_speed_pct'],
    };
    const applyResBoost = (prodObj) => {
      const out = { ...prodObj };
      for (const res of Object.keys(out)) {
        let mult = 1 + allProdBonus;
        const keys = resBonusKeys[res] || [];
        for (const k of keys) {
          if (researchBonuses[k]) mult += researchBonuses[k] / 100;
        }
        out[res] = +(out[res] * productionBonusMult(mult)).toFixed(4); // та же формула, что в начислении
      }
      return out;
    };
    const boostedProd = applyResBoost(production);
    // 🔢 Реальная добыча/час для превью прокачки: считаем ТОЙ ЖЕ формулой, что и
    // фактическая добыча (getBuildingProduction: levelMult ×2/ур, ставки рабочих,
    // /100), а не показываем «сырой» номер уровня как раньше — иначе цифры на
    // карточке прокачки не совпадали с реальными (жалоба Олега 2026-08-26).
    const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
    const realPHOf = (bld) => applyResBoost(getBuildingProduction(bld, bonus));

    if (isFrozen) boostedProd.gold = 0;

    const enriched = {
      ...b,
      name: config.name,
      icon,
      production: boostedProd,
      maxLevel,
      frozen: isFrozen,
    };

    if (b.type === 'hut' || b.type === 'townhall') {
      const popData = calculateBuildingPopulation(b, bonus, researchBonuses);
      if (popData) {
        enriched.population = popData.population;
        enriched.maxPopulation = popData.maxPopulation;
        enriched.ratePerHour = popData.ratePerHour;
      }
    }

    if (b.type === 'townhall') {
      enriched.townhallBonusPct = bonus;
      // Ратуша даёт все 4 ресурса поровну — берём один.
      enriched.realProdPerHour = round2((boostedProd.gold || 0) * 60);
    }

    if (RESOURCE_BUILDING_MAP[b.type]) {
      const level = b.level || 1;
      enriched.workers = b.workers || 0;
      let maxW = getWorkerCapacity(level, bonus, b.type);
      const workerBonusKey = { market: 'market_max_workers', mill: 'mill_max_workers', sawmill: 'sawmill_max_workers', mine: 'mine_max_workers' }[b.type];
      if (workerBonusKey && researchBonuses[workerBonusKey]) maxW += researchBonuses[workerBonusKey];
      enriched.maxWorkers = maxW;
      enriched.workerProductionPerHour = level;
      enriched.resourceType = RESOURCE_BUILDING_MAP[b.type];
      // Реальные цифры добычи/час (совпадают с верхним блоком карточки).
      const resType = RESOURCE_BUILDING_MAP[b.type];
      const base0 = realPHOf({ ...b, workers: 0 })[resType] * 60;
      const withOne = realPHOf({ ...b, workers: 1 })[resType] * 60;
      enriched.realBaseProdPerHour = round2(base0);
      enriched.realWorkerProdPerHour = round2(withOne - base0);
      enriched.realProdPerHour = round2((boostedProd[resType] || 0) * 60);
    }

    if (b.type === 'townhall') {
      enriched.productionMode = 'hourly';
    }
    if (RESOURCE_BUILDING_MAP[b.type]) {
      enriched.productionMode = 'hourly';
    }

    if (b.upgradingTo && b.upgradeFinishAt) {
      enriched.upgrading = true;
      enriched.upgradeFinishAt = b.upgradeFinishAt;
      enriched.upgradeStartedAt = b.upgradeStartedAt;
      // 2026-08-27 (Oleg): накопленное время из пула, уже вложенное в ускорение L6
      // Мельницы/Рудника/Лесопилки (можно докидывать частями до 5000ч).
      enriched.l6SpeedupContribSec = Math.floor(b.l6SpeedupContribSec || 0);
    }

    if (b.level < maxLevel && !b.upgradingTo) {
      const nextLevel = b.level + 1;
      const cost = getUpgradeCost(b.type, nextLevel);
      if (cost) {
        const costReduction = (researchBonuses.upgrade_cost_reduce_pct || 0) / 100;
        const speedBonus = (researchBonuses.construction_speed_pct || 0) / 100;
        const adjustedResources = {};
        for (const [rr, amt] of Object.entries(cost.resources)) {
          adjustedResources[rr] = Math.round(amt * (1 - costReduction));
        }
        const adjustedFreeResources = {};
        for (const [rr, amt] of Object.entries(cost.freeResources || {})) {
          adjustedFreeResources[rr] = Math.round(amt * (1 - costReduction));
        }
        const boostMultDisplay = getGlobalSpeedBoost();
        // 2026-08-26 (Oleg): ресурсные L6 (mill/sawmill/mine) строятся ФИКС 48ч —
        // бонусы скорости стройки НЕ сокращают их (иначе у прокачанных ~1ч48мин).
        const isResL6Time = (b.type === 'mill' || b.type === 'sawmill' || b.type === 'mine') && nextLevel === 6;
        enriched.nextUpgrade = {
          targetLevel: nextLevel,
          ...cost,
          resources: adjustedResources,
          // TIMEFLOOR-1412: тот же предел 10%, что при запуске стройки (HydraNFT — без предела), иначе при бонусе ≥100% витрина показывала «1с».
          upgradeTimeSec: isResL6Time ? cost.upgradeTimeSec : Math.max(1, Math.round(cost.upgradeTimeSec * Math.max(noTimeFloor ? 0 : 0.1, 1 - speedBonus) / boostMultDisplay)),
          freeResources: adjustedFreeResources,
          freeTimeSec: isResL6Time ? (cost.freeTimeSec || 0) : Math.max(1, Math.round((cost.freeTimeSec || 0) * Math.max(noTimeFloor ? 0 : 0.1, 1 - speedBonus) / boostMultDisplay)),
        };

        // Population preview for hut/townhall
        if (b.type === 'hut' || b.type === 'townhall') {
          const nextBonus = b.type === 'townhall' ? 0 : bonus;
          const nextStats = getPopulationStats(nextLevel, nextBonus);
          enriched.nextUpgrade.nextPopStats = nextStats;
        }

        // Townhall: next bonus percentage
        if (b.type === 'townhall') {
          enriched.nextUpgrade.nextBonusPct = nextLevel * 10;
          enriched.nextUpgrade.nextRealProdPerHour = round2((realPHOf({ ...b, level: nextLevel }).gold || 0) * 60);
        }

        // Resource buildings: next worker capacity & per-worker production
        if (RESOURCE_BUILDING_MAP[b.type]) {
          enriched.nextUpgrade.nextWorkerCapacity = getWorkerCapacity(nextLevel, bonus, b.type);
          enriched.nextUpgrade.nextWorkerProdPerHour = nextLevel;
          enriched.nextUpgrade.nextBaseProduction = nextLevel;
          // Реальная добыча/час после прокачки (та же формула) — для честного превью.
          const resType = RESOURCE_BUILDING_MAP[b.type];
          const nBase0 = realPHOf({ ...b, level: nextLevel, workers: 0 })[resType] * 60;
          const nWithOne = realPHOf({ ...b, level: nextLevel, workers: 1 })[resType] * 60;
          enriched.nextUpgrade.nextRealBaseProdPerHour = round2(nBase0);
          enriched.nextUpgrade.nextRealWorkerProdPerHour = round2(nWithOne - nBase0);
          enriched.nextUpgrade.nextRealProdPerHour = round2((realPHOf({ ...b, level: nextLevel })[resType] || 0) * 60);
        }

        // Market: next commission rate (researchBonuses already merged with hero+clan)
        if (b.type === 'market') {
          const allReduce = (researchBonuses.market_commission_reduce || 0) / 100;
          const currentComm = Math.max(0.01, 0.10 - ((b.level || 1) - 1) * 0.0125 - allReduce);
          const nextComm = Math.max(0.01, 0.10 - (nextLevel - 1) * 0.0125 - allReduce);
          enriched.commissionRate = Math.round(currentComm * 10000) / 100;
          enriched.nextUpgrade.nextCommissionRate = Math.round(nextComm * 10000) / 100;
        }
      }
    }

    // Market: always show current commission (researchBonuses already merged with hero+clan)
    if (b.type === 'market' && !enriched.commissionRate) {
      const allReduce = (researchBonuses.market_commission_reduce || 0) / 100;
      const currentComm = Math.max(0.01, 0.10 - ((b.level || 1) - 1) * 0.0125 - allReduce);
      enriched.commissionRate = Math.round(currentComm * 10000) / 100;
    }

    // Warehouse: protection capacity
    if (b.type === 'warehouse') {
      enriched.warehouseCapacity = getWarehouseCapacity(buildings, clanBonuses.warehouse_capacity_pct || 0);
      enriched.protectionDays = (b.level || 1);
      if (enriched.nextUpgrade) {
        enriched.nextUpgrade.nextProtectionDays = (b.level || 1) + 1;
      }
    }

    // HP & Defense (with research bonuses)
    const level = b.level || 1;
    const baseHP = config.baseHP || 0;
    const baseDEF = config.baseDEF || 0;
    const bonusMult = b.type === 'townhall' ? 1 : (1 + bonus / 100);
    const hpResearchMult = 1 + (researchBonuses.building_hp_pct || 0) / 100;
    const defResearchMult = 1 + (researchBonuses.building_def_pct || 0) / 100;
    enriched.maxHp = Math.round(baseHP * level * bonusMult * hpResearchMult);
    enriched.defense = Math.round(baseDEF * level * bonusMult * defResearchMult);
    enriched.currentHp = Math.min(b.currentHp ?? enriched.maxHp, enriched.maxHp);

    if (enriched.nextUpgrade) {
      const nextLevel = enriched.nextUpgrade.targetLevel;
      const nextBonusMult = b.type === 'townhall' ? 1 : (1 + bonus / 100);
      enriched.nextUpgrade.nextMaxHp = Math.round(baseHP * nextLevel * nextBonusMult * hpResearchMult);
      enriched.nextUpgrade.nextDefense = Math.round(baseDEF * nextLevel * nextBonusMult * defResearchMult);
    }

    // 👁️ ТОЛЬКО ВИЗУАЛЬНО: понижаем ПОКАЗЫВАЕМЫЕ числа добычи зданий (задача Олега
    // 2026-08-26 «уменьши визуально значение добычи на всех зданиях. только визуально»).
    // Реальная экономика (getBuildingProduction / фактический /collect) НЕ трогается —
    // делим лишь display-поля в ответе /state.
    const VISUAL_PROD_DISPLAY_DIV = 1; // 2026-09-02 владелец: показывать РЕАЛЬНУЮ добычу (было /10 визуально по задаче Олега 26.08 — игроки получают x10 от показанного, путаница)
    if (VISUAL_PROD_DISPLAY_DIV !== 1) {
      const vdiv = (n) => (n == null ? n : Math.round(((Number(n) || 0) / VISUAL_PROD_DISPLAY_DIV) * 100) / 100);
      if (enriched.production && typeof enriched.production === 'object') {
        const vp = {};
        for (const [rr, vv] of Object.entries(enriched.production)) vp[rr] = vdiv(vv);
        enriched.production = vp;
      }
      for (const k of ['realProdPerHour', 'realBaseProdPerHour', 'realWorkerProdPerHour', 'workerProductionPerHour']) {
        if (enriched[k] != null) enriched[k] = vdiv(enriched[k]);
      }
      if (enriched.nextUpgrade) {
        for (const k of ['nextRealProdPerHour', 'nextRealBaseProdPerHour', 'nextRealWorkerProdPerHour']) {
          if (enriched.nextUpgrade[k] != null) enriched.nextUpgrade[k] = vdiv(enriched.nextUpgrade[k]);
        }
      }
    }

    return enriched;
  });
}

function groupBuildingsByType(buildings) {
  const grouped = {};
  for (const type of BUILDING_ORDER) {
    grouped[type] = [];
  }
  for (const b of buildings) {
    if (!grouped[b.type]) grouped[b.type] = [];
    grouped[b.type].push(b);
  }
  return grouped;
}

function buildSlotInfo(buildings, enrichedBuildings, resources, tons) {
  const info = {};
  for (const [type, config] of Object.entries(BUILDING_CONFIG)) {
    const owned = buildings.filter((b) => b.type === type);
    const count = owned.length;

    let actionCount = 0;
    const nextTonCost = count < config.maxSlots ? getSlotCost(type, count) : null;
    const nextResCost = count < config.maxSlots ? getSlotResourceCost(type, count) : null;
    if (enrichedBuildings && resources) {
      const enrichedOwned = enrichedBuildings.filter(b => b.type === type);
      for (const b of enrichedOwned) {
        if (b.upgrading) continue;
        const upg = b.nextUpgrade;
        if (!upg) continue;
        const canAfford = Object.entries(upg.resources || {}).every(([r, cost]) => (resources[r] || 0) >= cost);
        if (canAfford) actionCount++;
      }
      if (nextTonCost != null) {
        const canBuyTon = tons >= nextTonCost;
        const canBuyRes = nextResCost && Object.entries(nextResCost).every(([r, cost]) => (resources[r] || 0) >= cost);
        if (canBuyTon || canBuyRes) actionCount++;
      }
    }

    info[type] = {
      count,
      maxSlots: config.maxSlots,
      nextCost: nextTonCost,
      nextResourceCost: nextResCost,
      full: count >= config.maxSlots,
      buildRequirements: config.buildRequirements || null,
      actionCount,
    };
  }
  return info;
}

function maskUsername(name, id) {
  const idTag = id ? ` #${String(id).slice(-4)}` : '';
  if (!name) return `User${idTag}`;
  const chars = [...name];
  const len = chars.length;
  if (len <= 2) return chars[0] + '*' + idTag;
  if (len <= 4) return chars.slice(0, 2).join('') + '*' + chars[len - 1] + idTag;
  if (len <= 7) return chars.slice(0, 3).join('') + '·'.repeat(Math.min(len - 4, 2)) + chars[len - 1] + idTag;
  return chars.slice(0, 4).join('') + '··' + chars.slice(-2).join('') + idTag;
}

// Self-service "change referrer" — players may swap their referrer once per
// week, but only if their current referrer is NOT an Ambassador (we don't want
// influencers to lose the audience they brought in).
const REFERRER_CHANGE_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

function buildReferralInfo(player) {
  const referrals = db.getPlayerReferrals(player.id);
  const earnings = player.referralEarningsFrom || {};
  const details = referrals.map(r => {
    const e = earnings[r.id] || {};
    const tonEarned = +(e.tons || 0);
    const totalRes = (e.food || 0) + (e.wood || 0) + (e.ore || 0) + (e.gold || 0);
    const rp = db.getPlayer(r.id);
    return {
      name: maskUsername(r.username, r.id),
      avatarUrl: rp?.avatarUrl || null,
      date: r.createdAt || 0,
      earned: {
        food: +(e.food || 0),
        wood: +(e.wood || 0),
        ore: +(e.ore || 0),
        gold: +(e.gold || 0),
        tons: tonEarned,
      },
      _sortKey: tonEarned * 1e9 + totalRes,
    };
  });
  details.sort((a, b) => b._sortKey - a._sortKey);
  for (const d of details) delete d._sortKey;
  const actualCount = referrals.length;
  if ((player.referralCount || 0) !== actualCount) {
    player.referralCount = actualCount;
    db.updatePlayer(player.id, { referralCount: actualCount });
  }
  let referrerInfo = null;
  let communityLinks = null;
  if (player.referredBy) {
    const referrer = db.getPlayer(player.referredBy);
    if (referrer) {
      referrerInfo = {
        id: String(referrer.id),
        name: referrer.username || 'User',
        ambassador: !!referrer.ambassador,
      };
      if (referrer.ambassador) {
        const ambLinks = getAmbassadorLinks(referrer.id);
        if (ambLinks) {
          communityLinks = ambLinks;
        }
      }
    }
  }

  const lastChangeAt = +(player.lastReferrerChangeAt || 0);
  const cooldownUntil = lastChangeAt ? lastChangeAt + REFERRER_CHANGE_COOLDOWN_MS : 0;
  const lockedByAmbassador = !!player.ambassadorReferred;
  const onCooldown = cooldownUntil > Date.now();
  const canChangeReferrer = !lockedByAmbassador && !onCooldown;
  if (player.ambassador) {
    const ownLinks = getAmbassadorLinks(player.id);
    if (ownLinks) {
      communityLinks = ownLinks;
    }
  }

  communityLinks = null;   // 05.12 (Олег): личные ссылки амбассадоров на канал/чат отключены — всем общий канал и чат
  return {
    count: actualCount,
    tonEarned: player.referralTonEarned || 0,
    details,
    ambassador: !!player.ambassador,
    ambassadorTotalPaid: player.ambassadorTotalPaid || 0,
    ambassadorPendingPayout: player.ambassadorPendingPayout || 0,
    ambassadorReferred: !!player.ambassadorReferred,
    referrer: referrerInfo,
    communityLinks,
    canChangeReferrer,
    referrerChangeCooldownUntil: cooldownUntil,
    referrerChangeLocked: lockedByAmbassador,
  };
}

const PACKS_ONLY = process.env.PACKS_ONLY_MODE === 'true';
const SHOP_WHITELIST = (process.env.SHOP_WHITELIST || '*').split(',').map(s => s.trim()).filter(Boolean);

function _healAllBuildingsToMax(telegramId, player) {
  const blds = db.getPlayerBuildings(telegramId);
  const rb = getResearchBonuses(player.research);
  const hb = getPlayerHeroBonuses(player);
  const cb = getClanBonuses(telegramId);
  const combinedHpPct = (rb.building_hp_pct || 0) + (hb.building_hp_pct || 0) + (cb.building_hp_pct || 0);
  const hpMult = 1 + combinedHpPct / 100;
  const thBonus = getTownhallBonus(blds);
  for (const b of blds) {
    const cfg = BUILDING_CONFIG[b.type];
    if (!cfg?.baseHP) continue;
    const bm = b.type === 'townhall' ? 1 : (1 + thBonus / 100);
    const maxHp = Math.round(cfg.baseHP * (b.level || 1) * bm * hpMult);
    if ((b.currentHp ?? maxHp) < maxHp) {
      db.updateBuilding(b.id, { currentHp: maxHp });
    }
  }
}

// Olegka 2026-08-18: ЕДИНЫЙ пул. Любые буст-свитки (вкл. «Добычу»/production) и
// купола, попавшие в инвентарь (паки/награды/квесты/сэйлвадж), сразу сворачиваются
// в часы: boost → speedupTimeSec, dome → domeTimeSec, и удаляются из инвентаря.
// Так «часы ускорения»/«часы купола» видны всем в одном месте (жалоба владельца:
// «часы ускорения люди не видят, не отображаются»). Пишет в БД только когда реально
// что-то свернул, поэтому на обычных поллингах состояния записи нет.
function absorbBoostItemsIntoPools(telegramId, player) {
  const inv = player.inventory;
  if (!inv || typeof inv !== 'object') return false;
  let addSpeed = 0, addDome = 0, changed = false;
  const newInv = { ...inv };
  for (const [itemId, count] of Object.entries(inv)) {
    if (!count || count <= 0) continue;
    const cfg = getItemConfig(itemId);
    if (!cfg || !(cfg.seconds > 0)) continue;
    if (cfg.type === 'boost') { addSpeed += cfg.seconds * count; delete newInv[itemId]; changed = true; }
    else if (cfg.type === 'dome') { addDome += cfg.seconds * count; delete newInv[itemId]; changed = true; }
  }
  if (!changed) return false;
  const updates = { inventory: newInv };
  if (addSpeed > 0) updates.speedupTimeSec = Math.floor((player.speedupTimeSec || 0) + addSpeed);
  if (addDome > 0) updates.domeTimeSec = Math.floor((player.domeTimeSec || 0) + addDome);
  player.inventory = newInv;
  if (updates.speedupTimeSec !== undefined) player.speedupTimeSec = updates.speedupTimeSec;
  if (updates.domeTimeSec !== undefined) player.domeTimeSec = updates.domeTimeSec;
  db.updatePlayer(telegramId, updates);
  return true;
}

function buildFullResponse(telegramId, { isStageBot = false } = {}) {
  const showPacks = isStageBot || PACKS_ONLY;
  const shopEnabled = isStageBot || SHOP_WHITELIST.includes('*') || SHOP_WHITELIST.includes(String(telegramId));
  completeUpgrades(telegramId);
  updatePopulations(telegramId);
  regenHp(telegramId);
  completeRepair(telegramId);
  accrueLaborRepayment(telegramId); // погашение займа за стройку Стены (no-op без долга)

  const player = db.getOrCreatePlayer(telegramId);

  // Olegka 2026-09-23 (photo, Anastasiya): «универсальный ускоритель не даёт
  // применить — пишет ошибку в сундуке, а в стройке/исследованиях/тренировках его
  // нет, только заработанные в атаках». Причина: новые буст-свитки (паки/награды/
  // квесты/сэйлвадж) оседали КАРТОЧКАМИ в инвентаре, а кнопка «Использовать» звала
  // отключённый /inventory/use-auto (410 auto_boost_disabled). Комментарий в db.js
  // обещал, что absorbBoostItemsIntoPools свернёт их в часы прямо в buildFullResponse,
  // но вызов так и не был подключён (функция висела мёртвой). Подключаем: любой
  // буст-свиток на первом же синке сворачивается в speedupTimeSec (купол — в
  // domeTimeSec) и исчезает из инвентаря → он сразу виден в пуле «Время ускорения»
  // и применяется через панель стройки/исследований/тренировок (use-optimal).
  absorbBoostItemsIntoPools(telegramId, player);

  // Auto-complete finished researches
  const researchResult = completeResearches(player.research);
  if (researchResult.changed) {
    db.updatePlayer(telegramId, { research: player.research });

    if (researchResult.completedEffects.includes('building_hp_pct')) {
      _healAllBuildingsToMax(telegramId, player);
    }
  }

  // Auto-complete hero upgrades
  const _oldHeroBonuses = getPlayerHeroBonuses(player);
  if (completeHeroUpgrades(player.heroes)) {
    db.updatePlayer(telegramId, { heroes: player.heroes });
    const _newHeroBonuses = getPlayerHeroBonuses(player);
    if ((_newHeroBonuses.building_hp_pct || 0) > (_oldHeroBonuses.building_hp_pct || 0)) {
      _healAllBuildingsToMax(telegramId, player);
    }
  }

  // Auto-complete troop training
  if (completeTraining(player)) {
    db.updatePlayer(telegramId, { troops: player.troops, training: player.training });
  }

  const buildingsForAutoTrain = db.getPlayerBuildings(telegramId);
  // Offline auto-train (0.2 TON tier): if the player was away long enough we
  // defer to the catch-up pass below (it must run AFTER offline production
  // resources are credited, so the simulation has them to spend). The cheap
  // online-only tier (and short gaps) keeps the normal per-request tick here.
  const _atStatus = getAutoTrainStatus(player);
  // Anchor the offline window to the later of last resource collection and last
  // auto-train tick — the latter is reset on resume so paused time isn't paid out.
  const _offlineFrom = Math.max(Number(player.lastCollectedAt) || 0, Number(player.autoTrainLastAt) || 0);
  const _offlineGap = _offlineFrom ? (Math.floor(Date.now() / 1000) - _offlineFrom) : 0;
  const _doOfflineCatchup = _atStatus.active && !_atStatus.paused && _atStatus.offline && _offlineGap > 120;
  if (!_doOfflineCatchup && tryAutoTrain(telegramId, player, buildingsForAutoTrain)) {
    // completeTraining below picks up any batch the speed-up pool domotal to the end.
    db.updatePlayer(telegramId, {
      troops: player.troops,
      training: player.training,
      resources: player.resources,
      autoTrainLastAt: player.autoTrainLastAt,
      speedupTimeSec: player.speedupTimeSec,
    });
  }
  // Oleg 2026-08-11 (photo): «много часов ускорения, автостройка вкл, но не
  // всегда срабатывает». Раньше пул ускорения домётывал тренировку только внутри
  // 30-сек тика авто-стройки, поэтому идущая партия могла висеть неускоренной до
  // целого тика. Теперь, пока подписка активна и не на паузе, пул сливается в
  // любую идущую тренировку на КАЖДОЙ синхронизации (каждые ~6с) — накопленные
  // часы всегда мгновенно достраивают партию, а войска сразу выдаются.
  if (!_doOfflineCatchup && _atStatus.active && !_atStatus.paused) {
    const _usedPool = applySpeedupPoolToTraining(player);
    if (_usedPool > 0) {
      completeTraining(player);
      db.updatePlayer(telegramId, {
        troops: player.troops,
        training: player.training,
        speedupTimeSec: player.speedupTimeSec,
      });
    }
  }

  // Deliver pending subscription rewards (resource/battle daily packs)
  const subDelivery = deliverPendingSubscriptions(player);

  const buildings = db.getPlayerBuildings(telegramId);
  const researchBonuses = getResearchBonuses(player.research);
  const heroBonuses = getPlayerHeroBonuses(player);
  const clanBonuses = getClanBonuses(telegramId);
  const pBoosts = getPlayerBoosts(player, buildings, researchBonuses, heroBonuses, clanBonuses);
  const deployed = getPlayerDeployedTroops(telegramId);
  const _ec_state = buildEconomyContext({ player, buildings, researchBonuses, heroBonuses, clanBonuses, playerBoosts: pBoosts });
  // ❄️ Заморозка золота Рынка/Ратуши: enrich рисует icy-рендер и 0 золота.
  const enriched = enrichBuildings(buildings, researchBonuses, heroBonuses, clanBonuses, _ec_state?.goldFrozen, typeof _ec_state?.goldThawMult === 'number' ? _ec_state.goldThawMult : 1, hasHydraNftEquipped(player));
  const { pending: pendingResources, desertedTroops: _deserted } = calculatePendingResources(buildings, player.lastCollectedAt, researchBonuses, heroBonuses, clanBonuses, pBoosts, player.troops, player.resources, deployed, _ec_state, player.decayBase);

  // ❄️ Зима (Олег 2026-08-17): пока королевство «холодное» (очаг не оплачен
  // яйцами) — добыча из пула ПОЛНОСТЬЮ выключена. Пул не растёт до тех пор, пока
  // игрок не подкинет яйца в очаг. Раньше замораживали лишь долю окна, но
  // до-зимний «хвост» окна размывал заморозку до ~0% → пул продолжал капать
  // (жалоба владельца). Теперь — жёсткий ноль.
  // ❄️ Заморозка Посохом Предводителя (оброк, 2026-08-25) действует как зимняя:
  // пока чужой Посох морозит замок — добыча из пула на нуле.
  const _winterFrozen = isFrozen(player, buildings) || isWalkerFrozen(player);
  if (_winterFrozen) {
    for (const r of Object.keys(pendingResources)) pendingResources[r] = 0;
  }

  // Дезертирство армии из-за нехватки еды. ВАЖНО: применяем только если
  // королевство НЕ заморожено зимой — у «холодного» замка производство на паузе
  // (пул обнулён выше), значит и содержание/дезертирство армии тоже стоит; иначе
  // армия таяла бы за мороз, который игрок гасит яйцами (жалоба Олега 2026-08-23).
  let _desertionApplied = false;
  if (_deserted && !_winterFrozen) {
    for (const type of Object.keys(_deserted)) {
      if (_deserted[type] > 0 && player.troops?.[type]) {
        player.troops[type] = Math.max(0, player.troops[type] - _deserted[type]);
        _desertionApplied = true;
      }
    }
    if (_desertionApplied) db.updatePlayer(telegramId, { troops: player.troops });
  }

  // Auto-collect pending resources
  const now = Math.floor(Date.now() / 1000);
  const lastCollected = Number(player.lastCollectedAt);
  if (!Number.isFinite(lastCollected) || lastCollected <= 0) {
    db.updatePlayer(telegramId, { lastCollectedAt: now });
    player.lastCollectedAt = now;
  }
  const hasAnyPending = Object.values(pendingResources).some((v) => v >= 0.1);
  let lootDrops = [];
  if (hasAnyPending) {
    // «Склад грабежа» (Olegka 2026-08-15): из ПУЛА ДОБЫЧИ / производства уводим
    // 20% в player.lootVault, остальные 80% зачисляем на основной баланс. Делаем
    // это здесь явно (а не через дельту в db.updatePlayer), т.к. пул кредитуется
    // мутацией player.resources на месте — дельта была бы нулевой. Ниже ставим
    // _noLootSkim, чтобы db не сняла второй раз. Купол новичка/боты исключены.
    const prodSkim = db.lootVaultSkimEligible(telegramId, player);
    // Olegka 2026-08-19: пул добычи/производства снова скимится штатно 20% ВСЕМ (в
    // т.ч. щитоносцам NFT Relikt) — «сидение под щитом» больше не увеличивает ским
    // из пула ресурсов. Повышенный ским 80% для щитоносцев перенесён на их доход
    // от ПОБЕД в обороне PvP (см. routes/battle.js, nftShieldReflected).
    const prodSkimRate = 0.20;
    const lootVaultProd = { gold: 0, food: 0, wood: 0, ore: 0, ...(player.lootVault || {}) };
    let prodVaultChanged = false;
    for (const r of Object.keys(pendingResources)) {
      let gain = pendingResources[r];
      if (prodSkim && gain > 0) {
        const cut = Math.floor(gain * prodSkimRate * 10) / 10; // 20% / 80% (щит) пула добычи → склад грабежа
        if (cut > 0) {
          lootVaultProd[r] = +((lootVaultProd[r] || 0) + cut).toFixed(1);
          gain = +(gain - cut).toFixed(1);
          prodVaultChanged = true;
        }
      }
      player.resources[r] = +Math.max(0, player.resources[r] + gain).toFixed(1);
    }
    if (prodVaultChanged) player.lootVault = lootVaultProd;

    // Item drop from production (cooldown-based, ~1 per hour)
    const lastDrop = player.lastDropCheckAt || 0;
    const dropCooldown = DROP_CONFIG.production.cooldownSec;
    const updates = { resources: player.resources, lastCollectedAt: now, _noLootSkim: true };
    if (prodVaultChanged) updates.lootVault = lootVaultProd;
    // CV#1 auto-reinvest: opt-in per resource, spends only large surplus. Guarded.
    const _autoRe = runAutoReinvest(player, buildings);
    if (_autoRe) {
      updates.resources = _autoRe.resources;
      updates.boughtPoints = _autoRe.boughtPoints;
      if (_autoRe.walletHistory) updates.walletHistory = _autoRe.walletHistory;
      try { invalidateTotalWeightsCache(`autoReinvest:${telegramId}`); } catch (_) {}
    }
    if (now - lastDrop >= dropCooldown) {
      const resourceBuildingCount = buildings.filter(b => ['market', 'mill', 'sawmill', 'mine'].includes(b.type) && (b.level || 0) > 0).length;
      for (let i = 0; i < resourceBuildingCount; i++) {
        const drops = applyDrop(player, 'production', clanBonuses.drop_chance_bonus || 0);
        lootDrops.push(...drops);
      }
      const ticketDrops = applyDrop(player, 'productionTicket', clanBonuses.drop_chance_bonus || 0);
      lootDrops.push(...ticketDrops);
      updates.lastDropCheckAt = now;
      if (lootDrops.length > 0) {
        updates.inventory = player.inventory;
        updates.artifactInventory = player.artifactInventory;
        console.log(`[DROP] ${telegramId} got ${lootDrops.length} drop(s): ${lootDrops.map(d => d.itemId || d.kind).join(', ')}`);
      }
    }

    // VIP daily rewards (auto-claim on sync)
    const vipDailyClaim = claimVipDailyRewards(player);
    if (vipDailyClaim) {
      Object.assign(updates, vipDailyClaim.updates);
      lootDrops.push({ type: 'vip_daily', claimed: vipDailyClaim.claimed, claimedItems: vipDailyClaim.claimedItems });
    }

    db.updatePlayer(telegramId, updates);

    addToClanTreasury(telegramId, pendingResources, 'collect');
    const _loanPaidS = repayClanLoan(telegramId, pendingResources); // КАЗНАЧЕЙ-1812: возврат займа из казны % с добычи
    if (_loanPaidS) {
      const _fr = db.getPlayer(telegramId)?.resources;
      if (_fr) player.resources = { ...player.resources, ..._fr };
    }

    if (player.referredBy && !isDemo(player)) {
      giveReferralResources(telegramId, player.referredBy, pendingResources); // РЕФЕРАЛКА-1312
    }
  } else {
    // 2026-06-15: when emission-pool share is tiny, pending can stay below
    // 0.1 forever and lastCollectedAt never advances — UI looks frozen for
    // weeks even though the player logs in daily (Natalia #5455952375).
    // ...либо когда мы только что применили дезертирство: без сдвига часов окно
    // «с последнего сбора» не закрывается и дезертирство пересчитывается заново на
    // КАЖДЫЙ опрос /state — армия таяла бы при каждом рефреше (баг «постоянно
    // пересчитывает», жалоба Олега 2026-08-23).
    const elapsed = now - (Number(player.lastCollectedAt) || now);
    if (elapsed > 3600 || _desertionApplied) {
      db.updatePlayer(telegramId, { lastCollectedAt: now });
      player.lastCollectedAt = now;
    }
  }

  // Offline auto-train catch-up (0.2 TON tier): simulate the barracks training
  // across the time the player was away. Runs after offline production resources
  // were credited above so the simulation has resources to spend.
  if (_doOfflineCatchup) {
    const _bAToff = db.getPlayerBuildings(telegramId);
    if (catchUpOfflineAutoTrain(telegramId, player, _bAToff, _offlineGap)) {
      db.updatePlayer(telegramId, {
        troops: player.troops,
        training: player.training,
        resources: player.resources,
        autoTrainLastAt: player.autoTrainLastAt,
      });
    }
    // Offline fill may have maxed the army — auto-pause so the paid timer stops.
    autoPauseIfArmyMaxed(telegramId, player, _bAToff);
  }

  const productionPerMinute = { gold: 0, food: 0, ore: 0, wood: 0 };
  const productionBreakdown = { gold: [], food: [], ore: [], wood: [] };
  for (const b of enriched) {
    const isUpg = !!(b.upgradingTo && b.upgradeFinishAt);
    const resType = RESOURCE_BUILDING_MAP[b.type];
    for (const res of Object.keys(productionPerMinute)) {
      const val = b.production?.[res] || 0;
      if (val > 0 || (isUpg && resType === res)) {
        productionPerMinute[res] += val;
        productionBreakdown[res].push({
          buildingType: b.type,
          buildingName: BUILDING_CONFIG[b.type]?.name || b.type,
          level: b.level || 1,
          perMinute: +val.toFixed(4),
          workers: b.workers || 0,
          icon: b.icon || BUILDING_CONFIG[b.type]?.icon || '',
          upgrading: isUpg || undefined,
        });
      }
    }
  }

  const workerDetails = [];
  for (const b of enriched) {
    if (RESOURCE_BUILDING_MAP[b.type] && (b.workers || 0) > 0) {
      const cap = b.maxWorkers || 0;
      workerDetails.push({
        buildingType: b.type,
        buildingName: BUILDING_CONFIG[b.type]?.name || b.type,
        level: b.level || 1,
        workers: b.workers,
        capacity: cap,
        resource: RESOURCE_BUILDING_MAP[b.type],
        productionPerMin: +(b.production?.[RESOURCE_BUILDING_MAP[b.type]] || 0).toFixed(4),
        icon: b.icon || BUILDING_CONFIG[b.type]?.icon || '',
      });
    }
  }
  const hasTownHall = buildings.some((b) => b.type === 'townhall');

  const workerStats = getWorkerStats(buildings, researchBonuses, player);

  const maxPopulation = enriched
    .filter((b) => b.type === 'hut' || b.type === 'townhall')
    .reduce((sum, b) => sum + (b.maxPopulation || 0), 0);

  const townhallBonusPct = getTownhallBonus(buildings);
  const warehouseCapacity = getWarehouseCapacity(buildings, clanBonuses.warehouse_capacity_pct || 0);

  const rawCityMaxHp = enriched.reduce((s, b) => s + (b.maxHp || 0), 0);
  const rawCityCurrentHp = enriched.reduce((s, b) => s + (b.currentHp || 0), 0);
  const cityTotals = computeCityTotals(buildings, researchBonuses, heroBonuses, clanBonuses);
  const cityMaxHp = cityTotals.cityMaxHp;
  const cityDefense = cityTotals.cityDefense;
  const cityCurrentHp = rawCityMaxHp > 0
    ? Math.min(cityMaxHp, Math.round(rawCityCurrentHp * (cityMaxHp / rawCityMaxHp)))
    : rawCityCurrentHp;
  const DEF_CONSTANT = 500;
  const damageReduction = cityDefense > 0 ? Math.round(cityDefense / (cityDefense + DEF_CONSTANT) * 100) : 0;

  const damagePenalty = getDamagePenalty(buildings, researchBonuses, heroBonuses, clanBonuses);

  // INCOME-1312b: множители добычи (штраф урона, догонялка, бусты, скины) и потолок считает одна функция game.js incomeFactors -
  // та же, что в начислении (calculatePendingResources). Здесь остаётся только гарнизон.
  let globalProdMult = 1;

  let permanentBoostInfo = null;
  if (player.permanentProductionBoost && player.permanentProductionBoost.multiplier > 1) {
    const permMult = player.permanentProductionBoost.multiplier;
    permanentBoostInfo = { multiplier: permMult };
  }

  let productionBoostInfo = null;
  if (player.productionBoost && player.productionBoost.expiresAt > now) {
    const pbMult = player.productionBoost.multiplier || 2;
    productionBoostInfo = { multiplier: pbMult, remainingSec: player.productionBoost.expiresAt - now };
  }

  // Начисление (game.js) масштабирует добычу зданий на гарнизонный штраф; дисплей
  // раньше его НЕ применял → «+X/мин» завышался у игроков с неполным гарнизоном
  // (Дрон/владелец 2026-09-02 «показывает не то, что реально капает»). Складываем тот
  // же множитель, что и фактическое начисление. Флэт-бонус героев (добавляется ниже)
  // им не масштабируется — как и в game.js.
  const _garrisonRawD = getGarrisonMult(buildings, player.troops);
  const _effGarrisonD = 1 - (1 - _garrisonRawD) * (getThPenaltyScale(buildings) * getGraceMult());
  if (_effGarrisonD > 0 && _effGarrisonD < 1) globalProdMult *= _effGarrisonD;

  // INCOME-1312b: productionPerMinute уже содержит проценты героев/исследований (х bd); достраиваем до итогового множителя варианта Б.
  {
    const _mrgInc = { ...researchBonuses };
    for (const src of [heroBonuses, clanBonuses]) for (const [k, v] of Object.entries(src || {})) _mrgInc[k] = (_mrgInc[k] || 0) + v;
    const _bd = (res) => {
      let m = 1 + (_mrgInc.all_production_pct || 0) / 100;
      const ks = { gold: ['gold_production_pct', 'gold_per_worker_pct', 'gold_speed_pct'], food: ['food_production_pct', 'food_per_worker_pct', 'food_speed_pct'], wood: ['wood_production_pct', 'wood_per_worker_pct', 'wood_speed_pct'], ore: ['ore_production_pct', 'ore_per_worker_pct', 'ore_speed_pct'] }[res];
      for (const k of ks) if (_mrgInc[k]) m += _mrgInc[k] / 100;
      return productionBonusMult(m);
    };
    const _baseD = {};
    for (const res of Object.keys(productionPerMinute)) _baseD[res] = productionPerMinute[res] / _bd(res);
    const _inc = incomeFactors(_mrgInc, { ...pBoosts, damagePenalty }, buildings, now, _baseD);
    for (const res of Object.keys(productionPerMinute)) {
      const d = _inc[res].disp;
      productionPerMinute[res] = +(productionPerMinute[res] * d).toFixed(4);
      for (const entry of productionBreakdown[res]) if (entry.perMinute > 0) entry.perMinute = +(entry.perMinute * d).toFixed(4);
    }
    for (const w of workerDetails) {
      const d = _inc[w.resource] ? _inc[w.resource].disp : 1;
      if (w.productionPerMin > 0) w.productionPerMin = +(w.productionPerMin * d).toFixed(4);
    }
  }

  if (globalProdMult !== 1) {
    for (const res of Object.keys(productionPerMinute)) {
      productionPerMinute[res] = +(productionPerMinute[res] * globalProdMult).toFixed(4);
      for (const entry of productionBreakdown[res]) {
        if (entry.perMinute > 0) entry.perMinute = +(entry.perMinute * globalProdMult).toFixed(4);
      }
    }
    for (const w of workerDetails) {
      if (w.productionPerMin > 0) w.productionPerMin = +(w.productionPerMin * globalProdMult).toFixed(4);
    }
  }

  // 2026-05-16: When the emission pool is ENFORCED, the actual rate the
  // player receives is `economyContext.ratePerMin` — share-of-pool with
  // all research/hero/clan/reinvest bonuses already baked into the
  // weight calc (see server/game.js calculatePendingResources). The
  // raw "sum of building output" we computed above does NOT match what
  // the player actually gets, so the +X/min badges in ResourceBar were
  // showing wrong (inflated) numbers and reinvest bonuses were invisible.
  // Replace the displayed total with the real rate, and rescale the
  // per-building breakdown proportionally so the tooltip still sums to
  // the displayed total. workerDetails uses the same scale.
  if (_ec_state && _ec_state.enabled && _ec_state.ratePerMin) {
    for (const res of Object.keys(productionPerMinute)) {
      const realRate = +(Number(_ec_state.ratePerMin[res]) || 0).toFixed(4);
      const rawTotal = productionPerMinute[res];
      productionPerMinute[res] = realRate;
      // Scale breakdown entries proportionally so the per-building
      // tooltip rows add up to the new (pool-driven) total. If the raw
      // total was zero (no buildings) we leave the breakdown alone.
      const scale = rawTotal > 0 ? realRate / rawTotal : 0;
      for (const entry of productionBreakdown[res]) {
        if (entry.perMinute > 0) entry.perMinute = +(entry.perMinute * scale).toFixed(4);
      }
      for (const w of workerDetails) {
        if (w.resource === res && w.productionPerMin > 0) {
          w.productionPerMin = +(w.productionPerMin * scale).toFixed(4);
        }
      }
    }
  } else if (_ec_state && _ec_state.newbieFlat) {
    // INCOME-1312 (Олег 13.12.2026): стартовый доход складывается с добычей зданий (game.js newbieFlat) —
    // добавляем его отдельной строкой с той же ставкой, что в начислении (вкл. гарнизон).
    const _garr = _effGarrisonD > 0 && _effGarrisonD < 1 ? _effGarrisonD : 1;
    for (const res of Object.keys(productionPerMinute)) {
      const _flat = +((Number(_ec_state.newbieFlat[res]) || 0) * _garr).toFixed(4);
      if (!(_flat > 0)) continue;
      productionPerMinute[res] = +((productionPerMinute[res] || 0) + _flat).toFixed(4);
      productionBreakdown[res].push({
        buildingType: 'starter_income', buildingName: 'Starter income', level: 0,
        perMinute: _flat, workers: 0, icon: '🎁', starter: true,
      });
    }
  }

  // ❄️ Зима: у «замороженного» королевства добыча = 0, поэтому и отображаемая
  // скорость производства в ресурс-баре/карточках зданий должна быть 0 (иначе
  // «+X/мин» тикает, будто пул работает — визуальный обман, жалоба владельца).
  if (_winterFrozen) {
    for (const res of Object.keys(productionPerMinute)) {
      productionPerMinute[res] = 0;
      for (const entry of productionBreakdown[res]) entry.perMinute = 0;
    }
    for (const w of workerDetails) w.productionPerMin = 0;
  }

  const mergedForDisplay = { ...researchBonuses };
  for (const src of [heroBonuses, clanBonuses]) {
    for (const [k, v] of Object.entries(src || {})) {
      mergedForDisplay[k] = (mergedForDisplay[k] || 0) + v;
    }
  }

  // Плоский бонус добычи героев 10 уровня (Олег 2026-08-25): отражаем +1000/ч в
  // отображаемой скорости «+X/мин», чтобы ресурс-бар совпадал с фактическим
  // начислением (см. game.js:calculatePendingResources). Не показываем «холодному»
  // (зима/Посох) королевству — там добыча = 0.
  if (!_winterFrozen) {
    const _flatH = {
      gold: (mergedForDisplay.gold_production_flat || 0) + (mergedForDisplay.all_production_flat || 0),
      food: (mergedForDisplay.food_production_flat || 0) + (mergedForDisplay.all_production_flat || 0),
      wood: (mergedForDisplay.wood_production_flat || 0) + (mergedForDisplay.all_production_flat || 0),
      ore:  (mergedForDisplay.ore_production_flat  || 0) + (mergedForDisplay.all_production_flat || 0),
    };
    for (const res of Object.keys(productionPerMinute)) {
      if (_flatH[res] > 0) {
        productionPerMinute[res] = +(productionPerMinute[res] + _flatH[res] / 60).toFixed(4);
        productionBreakdown[res].push({
          buildingType: 'hero_flat', buildingName: 'Heroes', level: 0,
          perMinute: +(_flatH[res] / 60).toFixed(4), workers: 0, icon: '🦸',
        });
      }
    }
  }



  // Бонус скинов: «+X/мин» совпадает с начислением (game.js skinMult).
  const _skinMult = pBoosts.skinMult || 1;
  if (false && _skinMult > 1) { // INCOME-1312b: скины входят в incomeFactors
    for (const res of Object.keys(productionPerMinute)) {
      productionPerMinute[res] = +(productionPerMinute[res] * _skinMult).toFixed(4);
      for (const entry of productionBreakdown[res]) if (entry.perMinute > 0) entry.perMinute = +(entry.perMinute * _skinMult).toFixed(4);
    }
    for (const w of workerDetails) if (w.productionPerMin > 0) w.productionPerMin = +(w.productionPerMin * _skinMult).toFixed(4);
  }

  // Разбивка hero-бонуса на БАЗУ (уровни) и АРТЕФАКТЫ (владелец 2026-09-02: показывать пирог отдельно).
  const _heroBaseBonuses = getPlayerHeroBonuses({ ...player, artifactInventory: [] }) || {};
  const _artifactBonuses = {};
  for (const _k of new Set([...Object.keys(heroBonuses || {}), ...Object.keys(_heroBaseBonuses || {})])) _artifactBonuses[_k] = (Number(heroBonuses[_k]) || 0) - (Number(_heroBaseBonuses[_k]) || 0);
  const _rbk = {
    gold: ['gold_production_pct', 'gold_per_worker_pct', 'gold_speed_pct'],
    food: ['food_production_pct', 'food_per_worker_pct', 'food_speed_pct'],
    wood: ['wood_production_pct', 'wood_per_worker_pct', 'wood_speed_pct'],
    ore: ['ore_production_pct', 'ore_per_worker_pct', 'ore_speed_pct'],
  };
  const productionBonusPct = {};
  const productionBonusBreakdown = {};
  for (const res of ['gold', 'food', 'wood', 'ore']) {
    let pct = (mergedForDisplay.all_production_pct || 0);
    for (const k of _rbk[res]) pct += (mergedForDisplay[k] || 0);
    productionBonusPct[res] = Math.round(pct);

    const sources = [];
    for (const [label, src] of [['research', researchBonuses], ['hero', _heroBaseBonuses], ['artifacts', _artifactBonuses], ['clan', clanBonuses]]) {
      let sp = (src.all_production_pct || 0);
      for (const k of _rbk[res]) sp += (src[k] || 0);
      if (sp > 0) sources.push({ source: label, pct: Math.round(sp) });
    }
    productionBonusBreakdown[res] = sources;
  }

  const repairCost = calcRepairCost(buildings, researchBonuses, heroBonuses, clanBonuses);

  // Count active researches per building for slot info
  const activeResearch = { laboratory: 0, forge: 0 };
  for (const [, st] of Object.entries(player.research)) {
    if (st.researching && st.finishAt) {
      const tech = RESEARCH_TREE[Object.keys(player.research).find((k) => player.research[k] === st)];
      if (tech) activeResearch[tech.building] = (activeResearch[tech.building] || 0) + 1;
    }
  }
  // Recount properly
  const activeResearchByBuilding = { laboratory: 0, forge: 0 };
  for (const [resId, st] of Object.entries(player.research)) {
    if (st.researching) {
      const tech = RESEARCH_TREE[resId];
      if (tech) activeResearchByBuilding[tech.building]++;
    }
  }

  const fortressDataObj = getFortressData(buildings);
  const armyPowerVal = getArmyPower(player.troops, researchBonuses, heroBonuses, clanBonuses);
  const armyPowerBreakdownVal = getArmyPowerBreakdown(player.troops, researchBonuses, heroBonuses, clanBonuses);
  // Единая «сила королевства» = боевая сила из отчёта боя (Oleg 2026-08-11):
  // (полевая армия + гарнизон + сила от TON) × (1 + бонус крепости). Та же
  // формула в общем рейтинге, разведке и клане — цифры больше не расходятся.
  // 2026-09-11 (Дрон: «у нас есть сила армии, откуда 66 млн»): в профиле главная цифра = СИЛА АРМИИ,
  // как в рейтинге и шапке. Крепость воюет только дома — показываем её отдельной строкой, в сумму не входит.
  const playerPower = (() => {
    const full = getKingdomFullPower(player, telegramId);
    const combat = getKingdomCombatPower(player, telegramId);
    return { total: full.total, breakdown: { army: full.total, fortress: Math.max(0, (combat.breakdown && combat.breakdown.fortress) || 0) }, combatTotal: combat.total };
  })();

  return {
    player: {
      id: player.id,
      telegramId: player.telegramId,
      username: player.username,
      displayName: player.displayName || '',
      avatarUrl: player.avatarUrl || '',
      nameChanges: player.nameChanges || 0,
      tons: player.tons,
      resources: player.resources,
    },
    isDemo: false, // 2026-08-17 (Олег): ДЕМО отключено везде — игра открыта для всех

    playerPower,
    buildings: enriched,
    buildingsByType: groupBuildingsByType(enriched),
    slotInfo: buildSlotInfo(buildings, enriched, player.resources, player.tons || 0),
    pendingResources: { gold: 0, food: 0, ore: 0, wood: 0 },
    productionPerMinute,
    productionBreakdown,
    workerDetails,
    hasTownHall,
    totalPopulation: workerStats.totalPopulation,
    maxPopulation,
    availableWorkers: workerStats.availableWorkers,
    usedWorkers: workerStats.usedWorkers,
    bankStaff: getBankStaff(player),
    bankStaffPerDept: BANK_STAFF_PER_DEPT,
    bankOpen: isBankStaffed(player),
    townhallBonusPct,
    warehouseCapacity,
    cityMaxHp,
    cityCurrentHp,
    cityDefense,
    damageReduction,
    damagePenalty,
    repairCost,
    buildingTypes: BUILDING_CONFIG,
    buildingOrder: BUILDING_ORDER,
    navItems: NAV_ITEMS,
    resourceTypes: RESOURCE_TYPES,
    upgradeConfig: getUpgradeConfig(),
    uiIcons: getUiIcons(),
    researchTree: process.env.ARTIFACTS_ENABLED === 'true'
      ? RESEARCH_TREE
      : Object.fromEntries(Object.entries(RESEARCH_TREE).filter(([, t]) => t.branch !== 'heroic')),
    featureFlags: {
      tasks: process.env.TASKS_ENABLED === 'true',
      artifacts: process.env.ARTIFACTS_ENABLED === 'true',
      itemMarket: process.env.ITEM_MARKET_ENABLED === 'true',
      rubezh: rubezhAllowed(db, player.telegramId || player.id), // RUBEZH-2612: показывать ли кнопку «Рубеж»
    },
    research: player.research || {},
    researchSlots: player.researchSlots || { laboratory: 1, forge: 1 },
    researchBonuses,
    activeResearch: activeResearchByBuilding,
    slotCosts: SLOT_COSTS,
    heroConfig: HERO_CONFIG,
    heroes: player.heroes || {},
    heroBonuses,
    referralInfo: buildReferralInfo(player),
    troops: player.troops || { infantry: 0, archers: 0, cavalry: 0, catapults: 0 },
    training: player.training || {},
    repairing: player.repairing || null,
    troopConfig: buildTroopConfig(buildings, researchBonuses, heroBonuses, clanBonuses),
    troopExchange: buildTroopExchangeInfo(player),
    counterMatrix: COUNTER_MATRIX,
    armyPower: armyPowerVal,
    armyPowerBreakdown: armyPowerBreakdownVal,
    globalSpeedBoost: getGlobalSpeedBoostInfo(),
    fortressSubConfig: (() => {
      const cSpd = (researchBonuses.construction_speed_pct || 0) + (heroBonuses.construction_speed_pct || 0) + (clanBonuses.construction_speed_pct || 0);
      const sMul = Math.max(0.1, 1 - cSpd / 100);
      const bMul = getGlobalSpeedBoost();
      if (sMul >= 1 && bMul <= 1) return FORTRESS_SUB_CONFIG;
      const adjusted = {};
      for (const [key, sub] of Object.entries(FORTRESS_SUB_CONFIG)) {
        const levels = {};
        for (const [lv, cfg] of Object.entries(sub.levels)) {
          levels[lv] = { ...cfg, timeSec: Math.max(1, Math.round(cfg.timeSec * sMul / bMul)) };
        }
        adjusted[key] = { ...sub, levels };
      }
      return adjusted;
    })(),
    fortressData: fortressDataObj,
    inventory: player.inventory || {},
    // Заложенный в кредит / сданный в аренду реликт исчезает из склада NFTart и слота
    // героя у ВЛАДЕЛЬЦА (кроме случая, когда он же арендует реликт ВХОДЯЩЕ). Задача Олега 2026-08-21.
    // Тип-специфично (2026-09-03): при сдаче/залоге ОДНОГО типа показываем оставшийся
    // активный (getNftReliktUrl уже тип-aware по аренде). Прячем целиком только при
    // залоге в кредит / выставлении на продажу (кроме входящей аренды).
    nftReliktUrl: ((player.reliktPledged || isReliktListedForSale(player.telegramId || player.id)) && !getReliktRentalGrant(telegramId, [player.username, player.basiliskLinkUsername]))
      ? null : getNftReliktUrl(telegramId, [player.username, player.basiliskLinkUsername]),
    // Склад NFT Relikt: несколько слотов ХРАНЕНИЯ — все реликты игрока (меч+щит и
    // купленные), каждый в своём слоте (Олег 2026-09-14). Надеть на героя всё равно
    // можно лишь один меч ЛИБО щит. Гейт тот же, что у nftReliktUrl.
    nftReliktSlots: ((player.reliktPledged || isReliktListedForSale(player.telegramId || player.id)) && !getReliktRentalGrant(telegramId, [player.username, player.basiliskLinkUsername]))
      ? [] : getNftReliktSlots(telegramId, [player.username, player.basiliskLinkUsername]),
    reliktEquippedHero: (isReliktKindActive(player, 'sword', [player.username, player.basiliskLinkUsername]) || isReliktKindActive(player, 'shield', [player.username, player.basiliskLinkUsername]))
      ? (player.reliktEquippedHero || player.reliktEquippedHeroPrev || null) : null, // на каком герое надет активный NFT Relikt
    reliktActiveKind: player.reliktActiveKind || null,
    reliktKinds: reliktKindsFor(player, [player.username, player.basiliskLinkUsername]),
    // Скинбокс (Olegka 2026-08-27): косметический скин рядом с NFT Relikt — только картинка.
    skinboxUrl: getSkinboxUrl(player, telegramId),
    // Рамки по АКТИВНОМУ реликту (2026-09-03): владелец обоих показывается тем, что
    // реально активно в бою, а не сразу и мечником, и щитоносцем.
    eliteFrame: activeReliktKindOf(player, [player.username, player.basiliskLinkUsername]) === 'sword',
    shieldFrame: activeReliktKindOf(player, [player.username, player.basiliskLinkUsername]) === 'shield',
    basiliskEggs: Math.floor(player.basiliskEggs || 0), // яйца Basilisk в Складе (раздел «Драгоценности»)
    // Амулет Дракариса как предмет в Складе → «Драгоценности» (Olegka 2026-09-16, порт
    // со стейджа): виден ТОЛЬКО держателю (топ-1 донору после закрытия сбора), в осаду —
    // с меткой «использовать» (призвать Василиска). null для всех остальных.
    drakarisAmulet: getDrakarisAmuletForPlayer(telegramId, Date.now()),
    // Именные награды оброка как предметы «Драгоценностей» (Olegka 2026-09-18):
    // Копьё Ходока — всем, кто выполнил квоту; Посох — 2-е место; Факел — 3-е.
    walkerSpearItem: getWalkerSpearForPlayer(telegramId, Date.now()),
    leaderStaffItem: getLeaderStaffForPlayer(telegramId, Date.now()),
    orderTorchItem: getOrderTorchForPlayer(telegramId, Date.now()),
    // Юниты Basilisk Lega1 на складе «Драгоценности» (overflow из занятого слота
    // Кузни HydraNFT). Задача Олега 2026-08-25.
    basiliskUnits: Array.isArray(player.basiliskUnits)
      ? player.basiliskUnits.map((u) => ({ kind: u.kind, name: u.name, rarity: u.rarity, at: u.at }))
      : [],
    hydraNftCount: (player.artifactInventory || []).filter((a) => a && a.hydraNft).length, // выкованные HydraNFT (коллекция 0/12 в Складе → Артефакты)
    hydraNfts: (player.artifactInventory || []).filter((a) => a && a.hydraNft).map((a) => ({ gradation: a.gradation || null, index: (a.onchain && a.onchain.index != null) ? a.onchain.index : null })),
    lootVault: { // «Склад грабежа»: 1% всех поступлений; отсюда грабят при проигрыше в PvP (Olegka 2026-08-15, было 20%)
      gold: Math.floor(player.lootVault?.gold || 0),
      food: Math.floor(player.lootVault?.food || 0),
      wood: Math.floor(player.lootVault?.wood || 0),
      ore: Math.floor(player.lootVault?.ore || 0),
      tons: +((player.lootVault?.tons || 0).toFixed(6)), // TON за победы в обороне (высшие лиги), переливается на баланс раз в неделю
    },
    lootVaultNextTransferAt: player.lootVaultNextTransferAt || 0, // когда склад перельётся на баланс (мс)
    // Закрытые сундуки за переход в лигу (Склад → Сокровища). Содержимое падает на
    // счета только при открытии (POST /leagues/chest/open).
    leagueChests: Array.isArray(player.leagueChests) ? player.leagueChests.filter((c) => c && !c.opened) : [],
    leagueChestsCanOpen: faucetOpen('league_chest'), // СУНДУКИ-1312
    speedupTimeSec: player.speedupTimeSec || 0,
    domeTimeSec: player.domeTimeSec || 0,
    domePoolPaused: !!player.domePoolPaused,
    // Неснимаемый компенсационный TON-пул (Olegka 2026-08-16): часть баланса,
    // которой можно платить в игре, но нельзя выводить на кошелёк. Уже включён
    // в player.tons; здесь — только для отображения карточки в Складе → Бусты.
    compensationTons: Math.max(0, +((Number(player.lockedTons) || 0)).toFixed(2)),
    productionBoost: productionBoostInfo,
    permanentProductionBoost: permanentBoostInfo,
    skinBonusPct: Math.round((_skinMult - 1) * 100),
    productionBonusPct,
    productionBonusBreakdown,
    itemConfig: ITEM_CONFIG,
    lootDrops,
    rarityColors: RARITY_COLORS,
    rarityNames: RARITY_NAMES,
    vipStatus: getVipStatus(player),
    shopEnabled,
    botUsername: process.env.BOT_USERNAME || '',
    // Owner easter-egg: show a photo on mini-app load for this specific player.
    ...(String(telegramId) === '7220299344' ? { loadPhoto: '/uploads/dron_win.jpg' } : {}),
    ...(showPacks ? { packs: getPacksForClient(player) } : {}),
    ...(isStageBot ? { isStageBot: true } : {}),
    fairEnabled: isFairOpen(telegramId),
    // Ярмарка выключена (Olegka 2026-09-21): не отдаём fairReopensAt, чтобы
    // поплавковая кнопка входа на ярмарку тоже скрылась (без «закрыто/войти за яйца»).
    ...((!isFairOpen(telegramId) && !isFairDisabled()) ? { fairReopensAt: getFairSundayWindow().nextStart } : {}),
    winter: getWinterClientState(player, buildings),
    season: getSeasonClientState(),
    // ❄️ Событие «Заморозка добычи золота» (Олег 2026-09-03): лазутчики просочились
    // сквозь недостроенную стену и заморозили Рынок и Ратушу — золото от них не
    // капает. Растопить может только держатель «горячих монет CROWN». Клиент
    // показывает баннер/подсказку по этому флагу.
    goldFreeze: _ec_state?.goldFrozen ? {
      active: true,
      buildings: ['market', 'townhall'],
      canThaw: true,   // Олег 28.09: 10% за каждую 1000 CROWN на кошельке, 10 000 = 100%
    } : null,
    goldThawPct: typeof _ec_state?.goldThawMult === 'number' ? _ec_state.goldThawMult : 1,
    gamesEnabled: process.env.GAMES_ENABLED === 'true',
    subscriptionDelivery: subDelivery || null,
    autoTrain: getAutoTrainStatus(player),
    emissionPool: _ec_state?.enabled ? {
      isNewbie: _ec_state.isNewbie,
      poolContext: _ec_state.poolContext,
      // ❄️ Зима: заморожено → скорость из пула эмиссии = 0 (см. выше).
      ratePerMin: _winterFrozen ? { gold: 0, food: 0, wood: 0, ore: 0 } : _ec_state.ratePerMin,
    } : null,
    rebalance: (() => {
      const thScale = getThPenaltyScale(buildings);
      const graceMult = getGraceMult();
      const garrison = getGarrisonMult(buildings, player.troops);
      const th = buildings.find(b => b.type === 'townhall');
      const thLevel = th?.level || 1;
      const requiredGarrison = thLevel * 20;
      const totalTroops = player.troops ? Object.values(player.troops).reduce((s, v) => s + (v || 0), 0) : 0;
      const allOwnedTroops = { ...(player.troops || {}) };
      if (deployed) {
        for (const [type, count] of Object.entries(deployed)) {
          allOwnedTroops[type] = (allOwnedTroops[type] || 0) + (count || 0);
        }
      }
      const rawUpkeep = getArmyUpkeepPerHour(allOwnedTroops);
      const penaltyMult = thScale * graceMult;
      const effectiveUpkeep = {};
      for (const r of ['gold', 'food', 'wood', 'ore']) effectiveUpkeep[r] = +(rawUpkeep[r] * penaltyMult).toFixed(2);
      const whCap = getWarehouseCapacity(buildings, clanBonuses.warehouse_capacity_pct || 0);
      const decayPerRes = {};
      for (const r of ['gold', 'food', 'wood', 'ore']) decayPerRes[r] = (player.resources?.[r] || 0) > (whCap[r] || 0) * 3;
      const decayActive = Object.values(decayPerRes).some(Boolean);
      // Фактический РАСПАД/час (излишек свыше 3× склада × 1%, тот же penaltyMult, что в тике game.js)
      // — чтобы клиент показывал чистую добычу С УЧЁТОМ этого минуса, а не только апкипа.
      const decayPerHour = {};
      for (const r of ['gold', 'food', 'wood', 'ore']) {
        const excess = Math.max(0, (player.resources?.[r] || 0) - (whCap[r] || 0) * 3);
        decayPerHour[r] = (whCap[r] > 0 && excess > 0) ? +(excess * 0.01 * penaltyMult).toFixed(2) : 0;
      }
      const projFood = (player.resources?.food || 0) - effectiveUpkeep.food;
      const graceEndsAt = REBALANCE_START_TS + 7 * 86400;
      const deployedCount = deployed ? Object.values(deployed).reduce((s, v) => s + (v || 0), 0) : 0;
      const rawUpkeepRounded = {};
      for (const r of ['gold', 'food', 'wood', 'ore']) rawUpkeepRounded[r] = +rawUpkeep[r].toFixed(2);
      return {
        upkeepPerHour: effectiveUpkeep,
        rawUpkeepPerHour: rawUpkeepRounded,
        garrisonInfo: {
          required: requiredGarrison,
          current: totalTroops,
          multiplier: +garrison.toFixed(3),
          effectiveMultiplier: +(1 - (1 - garrison) * penaltyMult).toFixed(3),
        },
        deployedTroops: deployed || null,
        deployedCount,
        decayActive,
        decayPerRes,
        decayPerHour,
        desertionActive: projFood <= 0 && totalTroops > 0 && penaltyMult > 0,
        personalTroopCap: player.personalTroopCap || null,
        battleDeployCap: (() => {
          const raw = Number(process.env.BATTLE_DEPLOY_CAP);
          if (raw === 0) return 0;
          if (Number.isFinite(raw) && raw > 0) return Math.floor(raw);
          return 0;
        })(),
        armyCap: (() => {
          const kingReinfPool = getReinforcementsByPlayer();
          const status = getGlobalTroopStatus(
            player, thLevel, researchBonuses, heroBonuses, clanBonuses,
            { buildings, kingReinfPool }
          );
          const base = {
            total: status.total,
            cap: status.cap,
            overcap: status.overcap,
            freezeTraining: status.freezeTraining,
            excess: status.excess,
            remaining: status.remaining,
            mode: status.mode,
          };
          if (status.mode === 'power' || status.mode === 'weighted') {
            return {
              ...base,
              // 2026-05-23: client needs unitPower to compute "remaining
              // headroom in units for type X" = floor(remaining / unitPower[X]).
              unitPower: UNIT_POWER,
              phase: status.phase,
              activationAt: status.activationAt,
              transitionEndAt: status.transitionEndAt,
              secondsUntilActivation: status.secondsUntilActivation,
              secondsUntilTransitionEnd: status.secondsUntilTransitionEnd,
              units: status.units,
              breakdown: status.breakdown,
            };
          }
          return base;
        })(),
        graceMultiplier: graceMult,
        graceEndsAt,
        thPenaltyScale: thScale,
        penaltyMultiplier: penaltyMult,
        newbieShieldEndsAt: player.createdAt ? player.createdAt + 30 * 24 * 3600 : null,
        upkeepRates: UPKEEP_RATES,
      };
    })(),
    dome: (() => {
      const d = getDomeStatus(telegramId);
      if (d) {
        const history = player.battleHistory || [];
        const lastDef = [...history].reverse().find(h => h.role === 'defender' && !h.defended);
        if (lastDef) d.lastAttacker = lastDef.opponent || null;
      }
      return d;
    })(),
    kingStatus: { ...getKingStatus(), kingEnabled: isStageBot || !!db.getSetting('kingEnabled') },
    clanInfo: (() => {
      const clan = getClanForPlayer(telegramId);
      if (!clan) return { clan: null, myRole: null, members: [], clanLevels: CLAN_LEVELS, clanRoles: CLAN_ROLES, clanCreateCost: CLAN_CREATE_COST, treasuryPcts: CLAN_TREASURY_PCT, clanBonuses: {} };
      const myRole = getMemberRole(clan, telegramId);
      const pendingRequests = canManageMembers(myRole) ? (clan.joinRequests || []).length : 0;
      return {
        clan: {
          ...getClanPublicInfo(clan),
          joinMode: clan.joinMode || 'open',
          pendingRequests,
        },
        myRole,
        members: getClanMemberInfo(clan).map(m => {
          const mp = db.getPlayer(m.id);
          // Lightweight army-only estimate — full calculatePlayerPower per
          // member was blocking the event loop on every /state cache miss.
          const power = mp ? getArmyPower(mp.troops || {}, {}, {}, {}) : 0;
          return { ...m, power };
        }),
        clanLevels: CLAN_LEVELS,
        clanRoles: CLAN_ROLES,
        clanCreateCost: CLAN_CREATE_COST,
        treasuryPcts: CLAN_TREASURY_PCT,
        clanBonuses,
      };
    })(),
    attackInfo: (() => {
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' });
      // 2026-08-17 (Oleg): attack_ticket СНОВА даёт доп. PvP-атаку сверх лимита —
      // показываем клиенту реальное кол-во билетов из инвентаря (кнопка «+🎫»).
      const tickets = player.inventory?.attack_ticket || 0;
      if (process.env.DAILY_ATTACK_UNLIMITED !== 'false') {
        return { used: 0, limit: null, unlimited: true, tickets, today };
      }
      const clan = getClanForPlayer(telegramId);
      const base = Number(process.env.DAILY_ATTACK_BASE) || 10;
      const clanLim = Number(process.env.DAILY_ATTACK_CLAN) || 15;
      const baseLimit = clan ? clanLim : base;
      // Promo window (см. server/routes/battle.js для полного описания ENV).
      const promoUntil = Number(process.env.DAILY_ATTACK_PROMO_UNTIL_TS) || 0;
      const nowSec = Math.floor(Date.now() / 1000);
      const promoActive = promoUntil > 0 && nowSec < promoUntil;
      const promoBase = Number(process.env.DAILY_ATTACK_PROMO_BASE) || base * 2;
      const promoClan = Number(process.env.DAILY_ATTACK_PROMO_CLAN) || clanLim * 2;
      const limit = promoActive ? (clan ? promoClan : promoBase) : baseLimit;
      const used = player.dailyAttackDate === today ? (player.dailyAttacks || 0) : 0;
      const out = { used, limit, tickets };
      if (promoActive) {
        out.promo = {
          active: true,
          until: promoUntil,
          name: process.env.DAILY_ATTACK_PROMO_NAME || undefined,
          baseLimit,
        };
      }
      return out;
    })(),
    tournamentUi: getTournamentUiSummary(),
    // Dynamic gold price for TON-gated upgrades (heroes/research/buildings).
    // Client computes gold cost = ceil(tonCost * goldPerTon). Tracks the gold
    // market rate; cheaper when it holds flat ≥10 min. TON price unchanged.
    // Rate climbs +growthPerSec gold per TON every second (anchor at anchorMs);
    // the client re-derives it locally each second so the price visibly ticks up.
    goldPerTon: (() => { const gp = getGoldPricingInfo(); return { rate: gp.goldPerTon, stable: gp.stable, base: gp.base, anchorMs: gp.anchorMs, growthPerSec: gp.growthPerSec, cap: gp.cap, growthPerDay: gp.growthPerDay, springAnchorMs: gp.springAnchorMs, springDaysElapsed: gp.springDaysElapsed }; })(),
    // 💀 Game Over (Олег 2026-08-25): королевство разбили «в щепки» новички по
    // ивенту Руин — ратуша снесена до основания (ruinRazed). При входе клиент
    // показывает арт разрушенного замка + реф-ссылку владельца «начать заново».
    // Аккаунт фактически выведен из игры до перерегистрации по ссылке.
    gameOver: player.ruinRazed
      ? { active: true, reason: 'ruins_razed', referralUrl: 'https://t.me/Crownvillebot?start=ref_393596785' }
      : null,
    // 🎂 День рождения (Олег 2026-09-04): именинник при входе видит
    // полноэкранный баннер «С Днём Рождения!» + фанфары, показ один раз в год
    // (клиент шлёт /birthday/ack на закрытие → birthdayAckYear).
    birthday: getBirthdayStatus(telegramId, player),
    serverTime: Math.floor(Date.now() / 1000),
  };
}

function buildTroopConfig(buildings, researchBonuses, heroBonuses, clanBonuses = {}) {
  const cfg = {};
  for (const [type, base] of Object.entries(TROOP_CONFIG)) {
    const building = buildings.find((b) => b.type === type);
    const level = building?.level || 0;
    const stats = getTroopStats(type, researchBonuses, heroBonuses, clanBonuses);
    cfg[type] = {
      ...base,
      stats,
      maxBatch: level > 0 ? getMaxBatch(type, level) : 0,
      unitCap: level > 0 ? getUnitCap(type, level) : 0,
      buildingLevel: level,
      hasBuilding: level > 0,
    };
  }
  return cfg;
}

// GET /api/game/state
// 2026-05-06: per-player /state response cache. The Fair v2 launch
// brought 3000+ concurrent users in via Telegram broadcast, and the
// existing client polled /state every 3s while training troops. That
// pushed the Node event loop to 100% CPU and req latency to 5-10s.
// /state is read-only from the client's perspective (completions are
// auto-applied server-side at the start of each call), so a short-lived
// per-player cache lets repeat polls within a 2s window return the same
// response without re-doing ~10 DB lookups + bonus calcs. Mutating
// endpoints (collect/upgrade/spin/etc.) call invalidateStateCache() so
// players never see stale data after their own action.
const _stateCache = new Map(); // telegramId -> { at, payload }
// 15s TTL: prod was melting under tournament load (hit_rate ~15%, /state
// latency 40s+). Stale window is acceptable — mutating endpoints still
// invalidate per-player cache immediately.
const STATE_CACHE_TTL_MS = 20000;
const _stateCacheStats = { hits: 0, misses: 0, since: Date.now() };
// UPGFIX-1212: кэш не должен отдавать «ещё строится» после конца таймера.
function stateCacheUntil(payload) {
  const times = [];
  for (const b of payload.buildings || []) if (b.upgrading && b.upgradeFinishAt) times.push(b.upgradeFinishAt);
  for (const r of Object.values(payload.research || {})) if (r.researching && r.finishAt) times.push(r.finishAt);
  for (const h of Object.values(payload.heroes || {})) if (h.upgrading && h.finishAt) times.push(h.finishAt);
  if (payload.repairing?.finishAt) times.push(payload.repairing.finishAt);
  return times.length ? Math.min(...times) * 1000 : 0;
}
function invalidateStateCache(telegramId) {
  if (telegramId) _stateCache.delete(String(telegramId));
}
// Periodic GC so the map doesn't grow unbounded under churn. Also
// emits a heartbeat log every 60s with hit/miss counts so we can
// confirm the cache is doing real work in production.
setInterval(() => {
  const cutoff = Date.now() - STATE_CACHE_TTL_MS * 5;
  for (const [k, v] of _stateCache) {
    if (!v || v.at < cutoff) _stateCache.delete(k);
  }
  const total = _stateCacheStats.hits + _stateCacheStats.misses;
  if (total > 0) {
    const hitPct = ((_stateCacheStats.hits / total) * 100).toFixed(1);
    console.log(`[state-cache] hits=${_stateCacheStats.hits} misses=${_stateCacheStats.misses} hit_rate=${hitPct}% size=${_stateCache.size}`);
    _stateCacheStats.hits = 0;
    _stateCacheStats.misses = 0;
    _stateCacheStats.since = Date.now();
  }
}, 60_000).unref();

// Invalidate the per-player /state cache on any mutating request from
// the same player. Express runs this before route handlers, so a POST
// to /collect → next /state poll always re-renders the truth.
router.use((req, res, next) => {
  if (req.method !== 'GET') {
    const tid = getAuthTelegramId(req);
    if (tid) invalidateStateCache(tid);
  }
  next();
});

// Владение скинами (с учётом NFT) обновляется до расчёта добычи; кэш 60 с.
router.use((req, res, next) => {
  refreshSkinProduction(getAuthTelegramId(req)).then(() => next(), () => next());
});

router.get('/state', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { username, ref } = req.query;
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });

  // Cache lookup — only for return players (we still run the slow path
  // on first sight to handle ref tracking, beta gate, demo seeding).
  const cached = _stateCache.get(String(telegram_id));
  if (cached && (Date.now() - cached.at) < STATE_CACHE_TTL_MS && !(cached.until && Date.now() >= cached.until) && db.getPlayer(telegram_id)) {
    _stateCacheStats.hits++;
    // UPGFIX-1212: время сервера — текущее, иначе клиент сбивает таймеры на возраст кэша.
    return res.json({ ...cached.payload, serverTime: Math.floor(Date.now() / 1000) });
  }
  _stateCacheStats.misses++;

  let referredBy = null;
  // 1) From query param (client-side)
  if (ref && ref.startsWith('ref_')) {
    const refId = ref.slice(4);
    if (refId && refId !== telegram_id) referredBy = refId;
  }
  // 2) From bot pre-registration (server-side, persisted in DB)
  const pendingRef = db.getPendingReferral(telegram_id);
  if (!referredBy && pendingRef) {
    if (pendingRef !== telegram_id) referredBy = pendingRef;
  }

  const existingPlayer = db.getPlayer(telegram_id);
  if (!existingPlayer && BETA_FOUNDERS.length > 0) {
    const tgUsername = (req.telegramUser?.username || username || '').toLowerCase();
    const isFounder = BETA_FOUNDERS.includes(tgUsername);
    const hasValidRef = !!referredBy && !!db.getPlayer(referredBy);
    if (!isFounder && !hasValidRef) {
      return res.status(403).json({ error: 'beta_access_denied' });
    }
  }

  if (referredBy && pendingRef) {
    db.deletePendingReferral(telegram_id);
  }

  const _player = db.getOrCreatePlayer(telegram_id, username, referredBy);
  // 2026-08-14 (Oleg): «Демо больше нет — сразу человек начинает играть».
  // Every new player gets the one-time starter seed (buildings + resources) on
  // their first sync, regardless of any demo flag. The seed no longer arms demo.
  if (!_player.demoSeeded) {
    try { seedDemoPlayer(telegram_id); } catch (e) { console.error('[starter-seed] failed', telegram_id, e); }
  }
  // Safety net: un-lock any legacy account still carrying demo=true so nobody is
  // gated (market, clan, trade, withdrawals, PvP, TON all open from the start).
  if (_player.demo === true) {
    try { db.updatePlayer(telegram_id, { demo: false }); } catch (e) { console.error('[free-entry] unlock failed', telegram_id, e); }
  }
  const payload = buildFullResponse(telegram_id, { isStageBot: !!req.isStageBot });
  _stateCache.set(String(telegram_id), { at: Date.now(), payload, until: stateCacheUntil(payload) });
  res.json(payload);
});

// POST /api/game/restart — «Начать заново с чистого листа» (ЗАДАЧА ОЛЕГА
// 2026-08-28): игрок с экраном Game Over (королевство разбито в щепки, флаг
// ruinRazed) не мог перезарегистрироваться — жал «Начать заново», но грузился
// тот же razed-аккаунт. Теперь кнопка бьёт сюда: сбрасываем игровой прогресс к
// новичку (город/армия/герои/исследования/инвентарь), заново навешиваем
// стартовый сид, и игрок снова в игре. Реальные деньги/кошелёк/рефералка/NFT
// сохраняются. Гейт: только для тех, у кого реально стоит флаг конца игры.
router.post('/restart', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(telegram_id);
  if (!player) return res.status(400).json({ error: 'player_not_found' });
  // Только для игроков с активным Game Over (разбитое королевство) — чтобы
  // здоровый аккаунт нельзя было случайно обнулить этим эндпоинтом.
  if (!player.ruinRazed) {
    return res.status(409).json({ error: 'not_game_over' });
  }
  if (!acquirePlayerLock(telegram_id)) {
    return res.status(409).json({ error: 'Previous action in progress, try again' });
  }
  try {
    db.restartRazedPlayer(telegram_id);
    // Заново навесить стартовый сид (ратуша/хижина/рынок/дом героя + ресурсы).
    try { seedDemoPlayer(telegram_id); } catch (e) { console.error('[restart] seed failed', telegram_id, e); }
    invalidateStateCache(telegram_id);
    const payload = buildFullResponse(telegram_id, { isStageBot: !!req.isStageBot });
    _stateCache.set(String(telegram_id), { at: Date.now(), payload, until: stateCacheUntil(payload) });
    return res.json({ ok: true, ...payload });
  } finally {
    releasePlayerLock(telegram_id);
  }
});

// POST /api/game/collect
router.post('/collect', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const cd = checkActionCooldown(telegram_id, 'collect');
  if (cd > 0) return res.status(429).json({ error: `Wait ${cd}s`, retryAfterSec: cd });
  if (!acquirePlayerLock(telegram_id)) {
    return res.status(409).json({ error: 'Previous action in progress, try again' });
  }
  try {

  completeUpgrades(telegram_id);

  const player = db.getOrCreatePlayer(telegram_id);
  const buildings = db.getPlayerBuildings(telegram_id);
  const rBonuses = getResearchBonuses(player.research);
  const hBonuses = getPlayerHeroBonuses(player);
  const cBonuses = getClanBonuses(telegram_id);
  const pBoosts = getPlayerBoosts(player, buildings, rBonuses, hBonuses, cBonuses);
  const _ec_collect = buildEconomyContext({ player, buildings, researchBonuses: rBonuses, heroBonuses: hBonuses, clanBonuses: cBonuses, playerBoosts: pBoosts });
  const { pending, desertedTroops: collectDeserted } = calculatePendingResources(buildings, player.lastCollectedAt, rBonuses, hBonuses, cBonuses, pBoosts, player.troops, player.resources, getPlayerDeployedTroops(telegram_id), _ec_collect, player.decayBase);

  // ❄️ Зима + Посох Предводителя: замораживаем добычу «холодным»/замороженным замкам.
  const _collectFrozen = isFrozen(player, buildings) || isWalkerFrozen(player);
  if (_collectFrozen) for (const r of Object.keys(pending)) pending[r] = 0;

  // Дезертирство не трогает замороженные зимой замки — их экономика на паузе
  // (симметрично /state, жалоба Олега 2026-08-23).
  const _doDesert = !!collectDeserted && !_collectFrozen;
  if (_doDesert) {
    for (const type of Object.keys(collectDeserted)) {
      if (collectDeserted[type] > 0 && player.troops?.[type]) {
        player.troops[type] = Math.max(0, player.troops[type] - collectDeserted[type]);
      }
    }
  }

  const hasAnything = Object.values(pending).some((v) => v >= 0.1);
  if (!hasAnything && !_doDesert) {
    return res.json({ collected: pending, resources: player.resources });
  }

  const now = Math.floor(Date.now() / 1000);
  const newResources = { ...player.resources };
  for (const r of Object.keys(pending)) {
    newResources[r] = +Math.max(0, newResources[r] + pending[r]).toFixed(1);
  }

  const collectUpdates = { resources: newResources, lastCollectedAt: now };
  if (_doDesert) collectUpdates.troops = player.troops;
  db.updatePlayer(telegram_id, collectUpdates);

  // Economy emission tracker: we record only the "net" resource that
  // actually entered the warehouse this collect (clamped at cap later by
  // the natural decay-over-3x rule). Record after the update so recorded
  // numbers match the actual deltas.
  for (const r of Object.keys(pending)) {
    if (pending[r] > 0) recordEmission(r, pending[r]);
  }

  addToClanTreasury(telegram_id, pending, 'collect');
  const _loanPaid = repayClanLoan(telegram_id, pending); // КАЗНАЧЕЙ-1812
  if (_loanPaid) for (const [r, v] of Object.entries(_loanPaid)) newResources[r] = +Math.max(0, (newResources[r] || 0) - v).toFixed(1);

  if (player.referredBy && !isDemo(player)) {
    giveReferralResources(telegram_id, player.referredBy, pending); // РЕФЕРАЛКА-1312
  }

  res.json({ collected: pending, resources: newResources });
  } finally { releasePlayerLock(telegram_id); }
});

// POST /api/game/buy
router.post('/buy', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { type, freeMode } = req.body;
  if (!telegram_id || !type) return res.status(400).json({ error: 'telegram_id and type required' });

  completeUpgrades(telegram_id);

  const config = BUILDING_CONFIG[type];
  if (!config) return res.status(400).json({ error: 'Unknown building type' });

  const player = db.getOrCreatePlayer(telegram_id);
  const buildings = db.getPlayerBuildings(telegram_id);

  if (type !== 'townhall') {
    const hasTownHall = buildings.some((b) => b.type === 'townhall');
    if (!hasTownHall) {
      return res.status(400).json({ error: 'Build a Town Hall first!' });
    }
  }

  if (config.buildRequirements) {
    const unmet = checkDependencies(config.buildRequirements, buildings);
    if (unmet.length > 0) {
      const msgs = unmet.map((d) => `${d.name} lv.${d.requiredLevel} (current: ${d.currentLevel || 'none'})`);
      return res.status(400).json({ error: `Requires: ${msgs.join(', ')}`, unmetDeps: unmet });
    }
  }

  const owned = buildings.filter((b) => b.type === type);
  if (owned.length >= config.maxSlots) {
    return res.status(400).json({ error: `Maximum ${config.name}: ${config.maxSlots}!` });
  }

  const tonCost = getSlotCost(type, owned.length);
  const resourceCost = getSlotResourceCost(type, owned.length);
  const isFree = !!freeMode;

  const _rB = getResearchBonuses(player.research), _hB = getPlayerHeroBonuses(player), _cB = getClanBonuses(telegram_id);
  const _pB = getPlayerBoosts(player, buildings, _rB, _hB, _cB);
  const _ec1 = buildEconomyContext({ player, buildings, researchBonuses: _rB, heroBonuses: _hB, clanBonuses: _cB, playerBoosts: _pB });
  const { pending } = calculatePendingResources(buildings, player.lastCollectedAt, _rB, _hB, _cB, _pB, player.troops, player.resources, getPlayerDeployedTroops(telegram_id), _ec1, player.decayBase);
  const newResources = { ...player.resources };
  for (const r of Object.keys(pending)) {
    newResources[r] = +Math.max(0, newResources[r] + pending[r]).toFixed(1);
  }

  let newTons = player.tons;

  if (isFree) {
    if (!resourceCost) return res.status(400).json({ error: 'Resource payment unavailable' });
    for (const [r, amount] of Object.entries(resourceCost)) {
      if (amount > 0 && (newResources[r] || 0) < amount) {
        return res.status(400).json({ error: 'Not enough resources!', need: resourceCost, have: newResources });
      }
    }
    for (const [r, amount] of Object.entries(resourceCost)) {
      if (amount > 0) newResources[r] = +(newResources[r] - amount).toFixed(1);
    }
  } else {
    if (player.tons < tonCost) {
      return res.status(400).json({ error: 'Not enough GRAM!', need: tonCost, have: player.tons });
    }
    newTons = Math.max(0, +(player.tons - tonCost).toFixed(2));
  }

  const now = Math.floor(Date.now() / 1000);

  const usedPositions = new Set(buildings.map((b) => b.position));
  let position = 0;
  while (usedPositions.has(position)) position++;

  const buyUpdates = { tons: newTons, resources: newResources, lastCollectedAt: now };
  if (!isFree && tonCost > 0) {
    // Fund-first: сначала компенсационный фонд, потом баланс (Дрон 26.09).
    buyUpdates.lockedTons = chargeTonFundFirst(player, tonCost, 2).lockedTons;
    buyUpdates.walletHistory = addSpendEntry(player, { type: 'building_buy', amount: tonCost, note: config.name });
  }
  db.updatePlayer(telegram_id, buyUpdates);
  db.addBuilding(telegram_id, type, position);

  if (isFree && resourceCost) {
    creditSystem({ ...resourceCost, source: `building_buy ${type}` });
  } else if (tonCost > 0) {
    creditSystem({ tons: tonCost, source: `building_buy ${type}` });
  }

  const resp = buildFullResponse(telegram_id);
  res.json({ success: true, ...resp });
});

// POST /api/game/upgrade
router.post('/upgrade', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { building_id, freeMode, payWith } = req.body;
  console.log(`[upgrade] Request: player=${telegram_id}, building=${building_id}, freeMode=${freeMode}`);
  if (!telegram_id || !building_id) {
    return res.status(400).json({ error: 'telegram_id and building_id required' });
  }
  if (!acquirePlayerLock(telegram_id)) {
    return res.status(409).json({ error: 'Previous action in progress, try again' });
  }
  try {

  completeUpgrades(telegram_id);

  const player = db.getOrCreatePlayer(telegram_id);
  const building = db.getBuilding(building_id);

  if (!building || building.playerId !== telegram_id) {
    return res.status(400).json({ error: 'Building not found' });
  }

  if (building.upgradingTo) {
    return res.status(400).json({ error: 'Building is already upgrading!' });
  }

  const maxLevel = getMaxLevel(building.type);
  if (building.level >= maxLevel) {
    return res.status(400).json({ error: 'Maximum level!' });
  }

  const targetLevel = building.level + 1;
  const cost = getUpgradeCost(building.type, targetLevel);
  if (!cost) {
    return res.status(400).json({ error: 'Upgrade unavailable' });
  }

  const allBuildings = db.getPlayerBuildings(telegram_id);

  const unmetDeps = checkDependencies(cost.dependencies, allBuildings);
  if (unmetDeps.length > 0) {
    const msgs = unmetDeps.map((d) => `${d.name} lv.${d.requiredLevel} (current: ${d.currentLevel || 'none'})`);
    return res.status(400).json({ error: `Requires: ${msgs.join(', ')}`, unmetDeps });
  }

  const isFree = !!freeMode;
  // 2026-08-27 (баг L6, жалоба Олега «Not enough resources» при достаточных ресурсах):
  // enrichBuildings показывает цену УЖЕ со скидкой исследования upgrade_cost_reduce_pct,
  // а списание тут раньше брало ПОЛНУЮ цену → игрок видит 2.5M, имеет 2.6M, но сервер
  // требует 3M. Применяем ту же скидку, что и на витрине, чтобы цифры совпадали.
  const _upgCostReduction = (getResearchBonuses(player.research).upgrade_cost_reduce_pct || 0) / 100;
  const _rawEffectiveResources = isFree ? cost.freeResources : cost.resources;
  const effectiveResources = {};
  for (const [_rr, _amt] of Object.entries(_rawEffectiveResources || {})) {
    effectiveResources[_rr] = Math.round(_amt * (1 - _upgCostReduction));
  }
  const effectiveTonCost = isFree ? 0 : cost.tonCost;
  const effectiveTimeSec = isFree ? cost.freeTimeSec : cost.upgradeTimeSec;
  // 2026-12-12 (Oleg): оплата апгрейда зданий золотом убрана — стройка только за GRAM или ресурсы.
  const payGold = false;
  const goldTonCost = 0;

  const _rB2 = getResearchBonuses(player.research), _hB2 = getPlayerHeroBonuses(player), _cB2 = getClanBonuses(telegram_id);
  const _pB2 = getPlayerBoosts(player, allBuildings, _rB2, _hB2, _cB2);
  const _ec2 = buildEconomyContext({ player, buildings: allBuildings, researchBonuses: _rB2, heroBonuses: _hB2, clanBonuses: _cB2, playerBoosts: _pB2 });
  const { pending } = calculatePendingResources(allBuildings, player.lastCollectedAt, _rB2, _hB2, _cB2, _pB2, player.troops, player.resources, getPlayerDeployedTroops(telegram_id), _ec2, player.decayBase);
  const newResources = { ...player.resources };
  for (const r of Object.keys(pending)) {
    newResources[r] = +Math.max(0, newResources[r] + pending[r]).toFixed(1);
  }

  for (const [rKey, amount] of Object.entries(effectiveResources)) {
    if (amount > 0 && (newResources[rKey] || 0) < amount) {
      return res.status(400).json({
        error: 'Not enough resources!',
        need: effectiveResources,
        have: newResources,
      });
    }
  }

  if (payGold) {
    if ((newResources.gold || 0) < (effectiveResources.gold || 0) + goldTonCost) {
      return res.status(400).json({ error: 'Not enough gold!', need: goldTonCost, have: newResources.gold });
    }
  } else if (effectiveTonCost > 0 && player.tons < effectiveTonCost) {
    return res.status(400).json({ error: 'Not enough GRAM!', need: effectiveTonCost, have: player.tons });
  }

  for (const [r, amount] of Object.entries(effectiveResources)) {
    if (amount > 0) {
      newResources[r] = +(newResources[r] - amount).toFixed(1);
    }
  }
  if (payGold) newResources.gold = +(newResources.gold - goldTonCost).toFixed(1);
  const tonSpent = payGold ? 0 : effectiveTonCost;
  const newTons = tonSpent > 0 ? Math.max(0, +(player.tons - tonSpent).toFixed(2)) : player.tons;

  const now = Math.floor(Date.now() / 1000);

  const upgradeUpdates = { tons: newTons, resources: newResources, lastCollectedAt: now };
  if (tonSpent > 0) {
    // Fund-first: сначала компенсационный фонд, потом баланс (Дрон 26.09).
    upgradeUpdates.lockedTons = chargeTonFundFirst(player, tonSpent, 2).lockedTons;
    const bConfig = BUILDING_CONFIG[building.type];
    upgradeUpdates.walletHistory = addSpendEntry(player, { type: 'building_upgrade', amount: tonSpent, note: `${bConfig?.name || building.type} → lv${targetLevel}` });
  }
  db.updatePlayer(telegram_id, upgradeUpdates);

  const upgradeCredit = { ...effectiveResources };
  if (payGold) upgradeCredit.gold = (upgradeCredit.gold || 0) + goldTonCost;
  creditSystem({ ...upgradeCredit, tons: tonSpent > 0 ? tonSpent : 0, source: `upgrade ${building.type} → lv${targetLevel}${payGold ? ' (gold)' : ''}` });

  const constructionSpeedPct = (_rB2.construction_speed_pct || 0) + (_hB2.construction_speed_pct || 0) + (_cB2.construction_speed_pct || 0);
  const speedMult = 1 - constructionSpeedPct / 100;
  const boostMult = getGlobalSpeedBoost();
  // 2026-08-26 (Oleg): ресурсные L6 (mill/sawmill/mine) строятся ФИКС 48ч —
  // бонусы скорости стройки и глобальный буст их НЕ сокращают.
  const isResL6Time = (building.type === 'mill' || building.type === 'sawmill' || building.type === 'mine') && targetLevel === 6;
  const actualTime = isResL6Time
    ? effectiveTimeSec
    : Math.max(1, Math.round(effectiveTimeSec * Math.max(hasHydraNftEquipped(player) ? 0 : 0.1, speedMult) / boostMult));   // HydraNFT: без предела 10%

  db.updateBuilding(building_id, {
    upgradingTo: targetLevel,
    upgradeStartedAt: now,
    upgradeFinishAt: now + actualTime,
  });

  const resp = buildFullResponse(telegram_id);
  res.json({ success: true, ...resp });
  } finally { releasePlayerLock(telegram_id); }
});

// POST /api/game/cancel-upgrade — cancel in-progress upgrade (resources NOT refunded)
router.post('/cancel-upgrade', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { building_id } = req.body;
  if (!telegram_id || !building_id) return res.status(400).json({ error: 'telegram_id, building_id required' });

  const building = db.getBuilding(building_id);
  if (!building || String(building.playerId) !== String(telegram_id)) return res.status(404).json({ error: 'Building not found' });
  if (!building.upgradingTo || !building.upgradeFinishAt) return res.status(400).json({ error: 'No upgrade in progress' });

  console.log(`[cancel-upgrade] Player ${telegram_id} cancelled ${building.type} lv${building.level}→${building.upgradingTo}`);

  db.updateBuilding(building_id, {
    upgradingTo: null,
    upgradeStartedAt: null,
    upgradeFinishAt: null,
  });

  const resp = buildFullResponse(telegram_id);
  res.json({ success: true, ...resp });
});

// POST /api/game/boost-upgrade — instant complete for TON
router.post('/boost-upgrade', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { building_id } = req.body;
  if (!telegram_id || !building_id) return res.status(400).json({ error: 'telegram_id, building_id required' });

  const player = db.getOrCreatePlayer(telegram_id);
  // 2026-08-14 (Oleg «платят, тон снимается, а ускорение не происходит»): сначала
  // домётываем всё, что уже созрело по времени. Если апгрейд к моменту клика уже
  // закончился (клиент ещё показывал таймер и кнопку «Ускорить»), он свернётся
  // здесь — и мы НЕ спишем TON за пустышку. Это и есть источник жалоб: игрок жал
  // ускорение на почти-готовой стройке, платил, а «ускорять» уже было нечего.
  completeUpgrades(telegram_id);
  const building = db.getBuilding(building_id);
  if (!building || String(building.playerId) !== String(telegram_id)) return res.status(404).json({ error: 'Building not found' });
  if (!building.upgradingTo || !building.upgradeFinishAt) {
    // Уже достроено (свернулось выше) — TON не берём, отдаём актуальное состояние.
    console.log(`[boost-upgrade] ${telegram_id} building ${building_id} already finished — no TON charged`);
    return res.json({ success: true, tonSpent: 0, alreadyDone: true, ...buildFullResponse(telegram_id) });
  }

  const now = Math.floor(Date.now() / 1000);
  const remaining = Math.max(0, building.upgradeFinishAt - now);
  if (remaining <= 0) {
    // Таймер уже в прошлом — просто завершаем бесплатно, без списания TON.
    db.updateBuilding(building_id, { upgradeFinishAt: now - 1 });
    console.log(`[boost-upgrade] ${telegram_id} building ${building_id} (${building.type}) timer already elapsed — completed free`);
    return res.json({ success: true, tonSpent: 0, alreadyDone: true, ...buildFullResponse(telegram_id) });
  }
  // 2026-08-26 (Oleg): ускорение стройки L6 Мельницы/Рудника/Лесопилки — ФИКС 2 TON
  // (альтернатива 5000ч из пула или ожиданию 48ч). Прочие — обычная формула.
  const isResL6Boost = ['mill', 'sawmill', 'mine'].includes(building.type) && (building.upgradingTo || 0) >= 6;
  const tonCost = isResL6Boost ? 2 : +(Math.max(1, Math.ceil(remaining / 3600)) / 100).toFixed(2); // 2026-08-14 (Oleg): TON-ускорения (кроме героев) порезаны ещё в 10 раз (итого /100)

  if ((player.tons || 0) < tonCost) return res.status(400).json({ error: `Not enough GRAM (need ${tonCost})` });

  const bldg = BUILDING_CONFIG[building.type];
  db.updatePlayer(telegram_id, {
    ...chargeTonFundFirst(player, tonCost, 2), // fund-first (Дрон 26.09)
    walletHistory: addSpendEntry(player, { type: 'boost_upgrade', amount: tonCost, note: `⚡ ${bldg?.name || building.type}` }),
  });
  db.updateBuilding(building_id, { upgradeFinishAt: now - 1 });
  creditSystem({ tons: tonCost, source: `boost_upgrade ${building.type}` });
  console.log(`[boost-upgrade] ${telegram_id} sped up ${building.type} lv→${building.upgradingTo} for ${tonCost} TON (remaining was ${remaining}s)`);

  const resp = buildFullResponse(telegram_id);
  res.json({ success: true, tonSpent: tonCost, ...resp });
});

// POST /api/game/assign-workers
router.post('/assign-workers', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { building_id, workers } = req.body;
  if (!telegram_id || !building_id || workers == null) {
    return res.status(400).json({ error: 'telegram_id, building_id, workers required' });
  }

  const building = db.getBuilding(building_id);
  if (!building || building.playerId !== telegram_id) {
    return res.status(400).json({ error: 'Building not found' });
  }

  if (!RESOURCE_BUILDING_MAP[building.type]) {
    return res.status(400).json({ error: 'Building does not accept workers' });
  }

  const requestedWorkers = Math.max(0, Math.floor(workers));
  const allBuildingsForBonus = db.getPlayerBuildings(telegram_id);
  const bonusPct = getTownhallBonus(allBuildingsForBonus);
  let maxCapacity = getWorkerCapacity(building.level || 1, bonusPct, building.type);
  const player0 = db.getOrCreatePlayer(telegram_id);
  const rBonuses = getResearchBonuses(player0.research);
  const workerBonusKey = { market: 'market_max_workers', mill: 'mill_max_workers', sawmill: 'sawmill_max_workers', mine: 'mine_max_workers' }[building.type];
  if (workerBonusKey && rBonuses[workerBonusKey]) maxCapacity += rBonuses[workerBonusKey];

  if (requestedWorkers > maxCapacity) {
    return res.status(400).json({ error: `Maximum workers: ${maxCapacity}` });
  }

  const player = db.getOrCreatePlayer(telegram_id);
  const allBuildings = db.getPlayerBuildings(telegram_id);
  const _rB3 = getResearchBonuses(player.research), _hB3 = getPlayerHeroBonuses(player), _cB3 = getClanBonuses(telegram_id);
  const _pB3 = getPlayerBoosts(player, allBuildings, _rB3, _hB3, _cB3);
  const _ec3 = buildEconomyContext({ player, buildings: allBuildings, researchBonuses: _rB3, heroBonuses: _hB3, clanBonuses: _cB3, playerBoosts: _pB3 });
  const { pending } = calculatePendingResources(allBuildings, player.lastCollectedAt, _rB3, _hB3, _cB3, _pB3, player.troops, player.resources, getPlayerDeployedTroops(telegram_id), _ec3, player.decayBase);
  const newResources = { ...player.resources };
  for (const r of Object.keys(pending)) {
    newResources[r] = +Math.max(0, newResources[r] + pending[r]).toFixed(1);
  }
  const now = Math.floor(Date.now() / 1000);
  db.updatePlayer(telegram_id, { resources: newResources, lastCollectedAt: now });

  // Check total worker budget
  const workerStats = getWorkerStats(allBuildings, getResearchBonuses(player.research), player);
  const currentBuildingWorkers = building.workers || 0;
  const otherUsed = workerStats.usedWorkers - currentBuildingWorkers;
  const maxAvailable = workerStats.totalPopulation - otherUsed;

  if (requestedWorkers > maxAvailable) {
    return res.status(400).json({
      error: `Not enough workers! Available: ${maxAvailable}`,
    });
  }

  db.updateBuilding(building_id, { workers: requestedWorkers });

  const resp = buildFullResponse(telegram_id);
  res.json({ success: true, ...resp });
});

// POST /api/game/assign-bank-staff — назначить свободных жителей в отдел банка.
// Банк работает только когда в каждом из трёх отделов (deposit/credit/binary)
// назначено ≥ 30 жителей (Olegka 2026-08-21). Жители берутся из свободного
// населения (idle), тот же общий бюджет, что и у ресурсных зданий.
router.post('/assign-bank-staff', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { dept, workers } = req.body || {};
  if (!telegram_id || !dept || workers == null) {
    return res.status(400).json({ error: 'telegram_id, dept, workers required' });
  }
  if (!BANK_DEPTS.includes(dept)) {
    return res.status(400).json({ error: 'Unknown department' });
  }

  const player = db.getOrCreatePlayer(telegram_id);
  const allBuildings = db.getPlayerBuildings(telegram_id);
  const researchBonuses = getResearchBonuses(player.research);

  // Кламп: отдел нельзя укомплектовать больше, чем на 30 (больше не нужно).
  let requested = Math.max(0, Math.min(BANK_STAFF_PER_DEPT, Math.floor(workers)));

  const staff = getBankStaff(player);
  const currentDept = staff[dept] || 0;
  const workerStats = getWorkerStats(allBuildings, researchBonuses, player);
  const otherUsed = workerStats.usedWorkers - currentDept; // всё занятое, кроме этого отдела
  const maxAvailable = Math.max(0, workerStats.totalPopulation - otherUsed);
  if (requested > maxAvailable) requested = maxAvailable;

  const newStaff = { ...staff, [dept]: requested };
  db.updatePlayer(telegram_id, { bankStaff: newStaff });

  const resp = buildFullResponse(telegram_id);
  res.json({ success: true, ...resp });
});

// --- Repair helpers ---

function completeRepair(telegram_id) {
  const player = db.getOrCreatePlayer(telegram_id);
  if (!player.repairing || !player.repairing.finishAt) return false;
  const now = Math.floor(Date.now() / 1000);
  if (now < player.repairing.finishAt) return false;

  const buildings = db.getPlayerBuildings(telegram_id);
  const bonus = getTownhallBonus(buildings);
  const researchBonuses = getResearchBonuses(player.research);
  const heroBonuses = getPlayerHeroBonuses(player);
  const clanBonuses = getClanBonuses(telegram_id);
  const combinedHpPct = (researchBonuses.building_hp_pct || 0) + (heroBonuses.building_hp_pct || 0) + (clanBonuses.building_hp_pct || 0);
  const hpMult = 1 + combinedHpPct / 100;
  for (const b of buildings) {
    const config = BUILDING_CONFIG[b.type];
    if (!config || !config.baseHP) continue;
    const level = b.level || 1;
    const bonusMult = b.type === 'townhall' ? 1 : (1 + bonus / 100);
    const maxHp = Math.round(config.baseHP * level * bonusMult * hpMult);
    if ((b.currentHp ?? maxHp) < maxHp) {
      db.updateBuilding(b.id, { currentHp: maxHp });
    }
  }
  db.updatePlayer(telegram_id, { repairing: null });
  return true;
}

// POST /api/game/repair — start timed repair
router.post('/repair', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) {
    return res.status(400).json({ error: 'telegram_id required' });
  }

  completeUpgrades(telegram_id);
  regenHp(telegram_id);
  completeRepair(telegram_id);

  const player = db.getOrCreatePlayer(telegram_id);

  if (player.repairing && player.repairing.finishAt) {
    return res.status(400).json({ error: 'Repair already in progress' });
  }

  const buildings = db.getPlayerBuildings(telegram_id);
  const rBonuses = getResearchBonuses(player.research);
  const hBonuses = getPlayerHeroBonuses(player);
  const cBonusesRepair = getClanBonuses(telegram_id);
  const cost = calcRepairCost(buildings, rBonuses, hBonuses, cBonusesRepair);
  if (!cost) {
    return res.status(400).json({ error: 'All buildings are fully healthy' });
  }

  for (const r of ['gold', 'food', 'wood', 'ore']) {
    if ((player.resources[r] || 0) < cost[r]) {
      return res.status(400).json({ error: 'Not enough resources' });
    }
  }
  const penalty = getDamagePenalty(buildings, rBonuses, hBonuses, cBonusesRepair);
  const repairTimeSec = Math.max(60, Math.round(penalty * 30));
  const now = Math.floor(Date.now() / 1000);

  const newResources = { ...player.resources };
  for (const r of ['gold', 'food', 'wood', 'ore']) {
    newResources[r] = +(newResources[r] - cost[r]).toFixed(1);
  }
  db.updatePlayer(telegram_id, {
    resources: newResources,
    repairing: { startedAt: now, finishAt: now + repairTimeSec },
  });
  creditSystem({ gold: cost.gold || 0, food: cost.food || 0, wood: cost.wood || 0, ore: cost.ore || 0, source: 'repair' });

  const resp = buildFullResponse(telegram_id);
  res.json({ success: true, ...resp });
});

// POST /api/game/repair/boost — instant complete for TON
router.post('/repair/boost', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  if (!acquirePlayerLock(telegram_id)) return res.status(409).json({ error: 'Previous action in progress, try again' });
  try {

  const player = db.getOrCreatePlayer(telegram_id);
  if (!player.repairing || !player.repairing.finishAt) return res.status(400).json({ error: 'Repair not in progress' });

  const now = Math.floor(Date.now() / 1000);
  const remaining = Math.max(0, player.repairing.finishAt - now);
  const tonCost = +(Math.max(1, Math.ceil(remaining / 3600)) / 100).toFixed(2); // 2026-08-14 (Oleg): TON-ускорения (кроме героев) порезаны ещё в 10 раз (итого /100)

  if ((player.tons || 0) < tonCost) return res.status(400).json({ error: `Not enough GRAM (need ${tonCost})` });

  db.updatePlayer(telegram_id, {
    ...chargeTonFundFirst(player, tonCost, 2), // fund-first (Дрон 26.09)
    repairing: { ...player.repairing, finishAt: now - 1 },
    walletHistory: addSpendEntry(player, { type: 'boost_repair', amount: tonCost, note: '⚡ Repair' }),
  });
  creditSystem({ tons: tonCost, source: 'boost_repair' });

  const resp = buildFullResponse(telegram_id);
  res.json({ success: true, tonSpent: tonCost, ...resp });
  } finally { releasePlayerLock(telegram_id); }
});

// POST /api/game/change-name
router.post('/change-name', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });

  const { name } = req.body;
  if (!name || typeof name !== 'string') return res.status(400).json({ error: 'Name not specified' });

  const trimmed = name.trim();
  if (trimmed.length < 2 || trimmed.length > 12) {
    return res.status(400).json({ error: 'Name must be 2 to 12 characters' });
  }
  if (/[<>{}\\\/]/.test(trimmed)) {
    return res.status(400).json({ error: 'Name contains invalid characters' });
  }

  const player = db.getOrCreatePlayer(telegram_id);
  const changes = player.nameChanges || 0;

  if (changes > 0) {
    const tonCost = 1;
    // Olegka 2026-09-20: компенсационный TON (lockedTons) — только на прокачки/ускорения; смена имени — реальным TON.
    const _locked = Math.max(0, Number(player.lockedTons) || 0);
    const _spend = Math.max(0, +(((player.tons || 0) - _locked)).toFixed(4));
    if (_spend < tonCost) {
      return res.status(400).json({ error: `Name change costs ${tonCost} GRAM (компенсационным GRAM нельзя). Not enough funds.`, code: 'COMP_TON_NOT_ALLOWED' });
    }
    db.updatePlayer(telegram_id, {
      displayName: trimmed,
      nameChanges: changes + 1,
      tons: Math.max(0, +(player.tons - tonCost).toFixed(2)),
      walletHistory: addSpendEntry(player, { type: 'name_change', amount: tonCost, note: trimmed }),
    });
    creditSystem({ tons: tonCost, source: 'name_change' });
  } else {
    db.updatePlayer(telegram_id, {
      displayName: trimmed,
      nameChanges: 1,
    });
  }

  const resp = buildFullResponse(telegram_id);
  res.json({ success: true, tonSpent: changes > 0 ? 1 : 0, ...resp });
});

// Extract a Telegram referrer ID from a referral link or shorthand.
// Accepts e.g.:
//   https://t.me/Crownvillebot?start=ref_1317239556
//   t.me/Crownvillebot?start=ref_1317239556
//   tg://resolve?domain=Crownvillebot&start=ref_1317239556
//   ref_1317239556
// Returns string id or null.
function parseReferralLink(input) {
  if (!input) return null;
  const s = String(input).trim();
  if (!s) return null;
  const m = s.match(/(?:^|[?&\s]|\?start=|^ref_)ref_([0-9]{4,15})\b/i)
    || s.match(/[?&]start=ref_([0-9]{4,15})\b/i)
    || s.match(/^ref_([0-9]{4,15})$/i);
  return m ? m[1] : null;
}

// POST /api/game/referrer/change
// Self-service: change the user who referred you. Rules:
//   - Cannot change if your current referrer is an Ambassador (locked)
//   - Cannot change yourself, cannot point to a non-existent user
//   - Cannot create a referral cycle (target's chain leading back to caller)
//   - One change per 7 days
//
// Body: `{ targetLink }` — must be the referral link from the new referrer's
// "Invite a friend" panel (e.g. `https://t.me/Crownvillebot?start=ref_<id>`).
// We require a link instead of just a username to remove ambiguity (display
// names overlap, players misspell handles, and the link is what every
// referrer can copy from their own profile in one click).
router.post('/referrer/change', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });

  const raw = req.body && (req.body.targetLink || req.body.link || req.body.targetUsername);
  if (!raw || typeof raw !== 'string') {
    console.warn(`[ref-change] reject ${telegram_id}: link_required (no body)`);
    return res.status(400).json({ error: 'link_required', message: 'Paste the referral link of your new referrer.' });
  }

  const rawTrimmed = String(raw).trim();
  const targetId = parseReferralLink(rawTrimmed);
  if (!targetId) {
    console.warn(`[ref-change] reject ${telegram_id}: invalid_link raw="${rawTrimmed.slice(0, 200)}"`);
    return res.status(400).json({
      error: 'invalid_link',
      message: 'That does not look like a referral link. Ask your new referrer to copy their link from the "Invite a friend" panel.',
    });
  }

  const player = db.getOrCreatePlayer(telegram_id);
  if (isDemo(player)) {
    console.warn(`[ref-change] reject ${telegram_id}: demo_locked`);
    return res.status(403).json({ error: 'demo_locked' });
  }

  if (player.ambassadorReferred) {
    console.warn(`[ref-change] reject ${telegram_id}: locked_by_ambassador (current=${player.referredBy})`);
    return res.status(403).json({
      error: 'locked_by_ambassador',
      message: 'Your current referrer is an Ambassador, so referrer cannot be changed.',
    });
  }

  const now = Date.now();
  const lastChangeAt = +(player.lastReferrerChangeAt || 0);
  if (lastChangeAt && now - lastChangeAt < REFERRER_CHANGE_COOLDOWN_MS) {
    const nextAvailableAt = lastChangeAt + REFERRER_CHANGE_COOLDOWN_MS;
    const hoursLeft = Math.ceil((nextAvailableAt - now) / 3600000);
    console.warn(`[ref-change] reject ${telegram_id}: cooldown (next=${nextAvailableAt})`);
    return res.status(429).json({
      error: 'cooldown',
      nextAvailableAt,
      message: `You can change your referrer again in ~${hoursLeft} hour(s).`,
    });
  }

  const target = db.getPlayer(String(targetId));
  if (!target) {
    console.warn(`[ref-change] reject ${telegram_id}: user_not_found target=${targetId}`);
    return res.status(404).json({ error: 'user_not_found', message: 'No player found for that referral link. They may not have launched the game yet.' });
  }
  if (String(target.id) === String(telegram_id)) {
    console.warn(`[ref-change] reject ${telegram_id}: self_referral`);
    return res.status(400).json({ error: 'self_referral', message: 'You cannot refer yourself.' });
  }
  if (player.referredBy && String(player.referredBy) === String(target.id)) {
    console.warn(`[ref-change] reject ${telegram_id}: same_referrer target=${targetId}`);
    return res.status(400).json({ error: 'same_referrer', message: 'This user is already your referrer.' });
  }

  // Cycle protection: walk target's referredBy chain — if it leads back to us,
  // setting our referrer to target would create a loop. The 50-step bound also
  // protects us from any pre-existing chain corruption (e.g. A↔B circular pair
  // we found in prod after the migration tool was used in both directions).
  let cur = target;
  for (let i = 0; i < 50 && cur; i++) {
    if (cur.referredBy && String(cur.referredBy) === String(telegram_id)) {
      console.warn(`[ref-change] reject ${telegram_id}: cycle target=${targetId} (${target.username || ''}) — target's chain leads back to caller via ${cur.id}`);
      return res.status(400).json({
        error: 'cycle',
        message: 'You cannot pick someone who is already your referral (or a referral of your referral) — that would create a referral loop.',
      });
    }
    cur = cur.referredBy ? db.getPlayer(cur.referredBy) : null;
  }

  const oldRefId = player.referredBy ? String(player.referredBy) : null;
  const newRefId = String(target.id);

  player.referredBy = newRefId;
  player.ambassadorReferred = !!target.ambassador;
  player.lastReferrerChangeAt = now;

  if (oldRefId) {
    const oldRef = db.getPlayer(oldRefId);
    if (oldRef) {
      oldRef.referralCount = Math.max(0, (oldRef.referralCount || 0) - 1);
      db._writePlayer(oldRefId);
    }
  }
  target.referralCount = (target.referralCount || 0) + 1;
  db._writePlayer(newRefId);
  db._writePlayer(telegram_id);

  console.log(`[ref] Player ${telegram_id} (${player.username || ''}) changed referrer: ${oldRefId || '—'} -> ${newRefId} (${target.username || ''})`);

  const resp = buildFullResponse(telegram_id);
  return res.json({
    ...resp,
    ok: true,
    referrer: {
      id: newRefId,
      name: target.username || 'User',
      ambassador: !!target.ambassador,
    },
    nextChangeAt: now + REFERRER_CHANGE_COOLDOWN_MS,
  });
});

// POST /api/game/change-avatar
router.post('/change-avatar', (req, res) => {
  avatarUpload.single('avatar')(req, res, (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? 'File too large (max 5 MB)' : err.message || 'Upload error';
      return res.status(400).json({ error: msg });
    }
    const telegram_id = getAuthTelegramId(req);
    if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
    if (!req.file) return res.status(400).json({ error: 'File not uploaded' });

    const avatarUrl = `/uploads/avatars/${req.file.filename}?t=${Date.now()}`;
    db.updatePlayer(telegram_id, { avatarUrl });

    const resp = buildFullResponse(telegram_id);
    res.json({ success: true, avatarUrl, ...resp });
  });
});

// POST /api/game/research/start
router.post('/research/start', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { research_id, payWith } = req.body;
  if (!telegram_id || !research_id) {
    return res.status(400).json({ error: 'telegram_id and research_id required' });
  }
  if (!acquirePlayerLock(telegram_id)) {
    return res.status(409).json({ error: 'Previous action in progress, try again' });
  }
  try {

  const player = db.getOrCreatePlayer(telegram_id);
  completeResearches(player.research);

  const buildings = db.getPlayerBuildings(telegram_id);
  const tech = RESEARCH_TREE[research_id];
  if (!tech) return res.status(400).json({ error: 'Research not found' });
  if (tech.branch === 'heroic' && process.env.ARTIFACTS_ENABLED !== 'true') {
    return res.status(400).json({ error: 'Research not found' });
  }
  // Demo accounts may pursue ordinary (resource-paid) research, but the
  // heroic branch and any TON-priced research are off-limits — both pull
  // from the live economy.
  const _peekCost = getResearchCost(research_id, (player.research[research_id]?.level || 0) + 1) || {};
  if (player.demo && (tech.branch === 'heroic' || (_peekCost.ton || 0) > 0)) {
    if (assertNotDemo(player, res)) return;
  }

  const activeCount = Object.entries(player.research)
    .filter(([rid, st]) => st.researching && RESEARCH_TREE[rid]?.building === tech.building)
    .length;

  const check = canResearch(research_id, player.research, buildings, player.researchSlots, activeCount);
  if (!check.ok) return res.status(400).json({ error: check.reason });

  const currentLevel = player.research[research_id]?.level || 0;
  const targetLevel = currentLevel + 1;
  const cost = getResearchCost(research_id, targetLevel);
  if (!cost) return res.status(400).json({ error: 'Cost not found' });

  const _rB4 = getResearchBonuses(player.research), _hB4 = getPlayerHeroBonuses(player), _cB4 = getClanBonuses(telegram_id);
  const _pB4 = getPlayerBoosts(player, buildings, _rB4, _hB4, _cB4);
  const _ec4 = buildEconomyContext({ player, buildings, researchBonuses: _rB4, heroBonuses: _hB4, clanBonuses: _cB4, playerBoosts: _pB4 });
  const { pending } = calculatePendingResources(buildings, player.lastCollectedAt, _rB4, _hB4, _cB4, _pB4, player.troops, player.resources, getPlayerDeployedTroops(telegram_id), _ec4, player.decayBase);
  const newResources = { ...player.resources };
  for (const r of Object.keys(pending)) {
    newResources[r] = +Math.max(0, newResources[r] + pending[r]).toFixed(1);
  }

  // TON-priced research may be paid with GOLD instead (dynamic market rate).
  const tonCost = cost.ton || 0;
  const payGold = tonCost > 0 && payWith === 'gold';
  const goldTonCost = payGold ? goldCostForTon(tonCost) : 0;

  for (const [r, amount] of Object.entries(cost)) {
    if (r === 'time' || r === 'ton') continue;
    if (amount > 0 && (newResources[r] || 0) < amount) {
      return res.status(400).json({ error: 'Not enough resources', need: cost, have: newResources });
    }
  }
  if (payGold) {
    if ((newResources.gold || 0) < (cost.gold || 0) + goldTonCost) {
      return res.status(400).json({ error: 'Not enough gold', need: goldTonCost, have: newResources.gold });
    }
  } else if (tonCost > 0 && player.tons < tonCost) {
    return res.status(400).json({ error: 'Not enough GRAM', need: tonCost, have: player.tons });
  }

  for (const [r, amount] of Object.entries(cost)) {
    if (r === 'time' || r === 'ton') continue;
    if (amount > 0) newResources[r] = +(newResources[r] - amount).toFixed(1);
  }
  if (payGold) newResources.gold = +(newResources.gold - goldTonCost).toFixed(1);
  const tonSpent = payGold ? 0 : tonCost;
  const newTons = tonSpent > 0 ? Math.max(0, +(player.tons - tonSpent).toFixed(2)) : player.tons;

  const bonuses = getResearchBonuses(player.research);
  const cBonusesRes = getClanBonuses(telegram_id);
  const speedBonus = ((bonuses.research_speed_pct || 0) + (cBonusesRes.research_speed_pct || 0)) / 100;
  const boostMult = getGlobalSpeedBoost();
  const researchTime = Math.max(1, Math.round(cost.time * (1 - speedBonus) / boostMult));

  const now = Math.floor(Date.now() / 1000);
  const newResearch = { ...player.research };
  if (!newResearch[research_id]) newResearch[research_id] = { level: 0 };
  newResearch[research_id].researching = true;
  newResearch[research_id].startedAt = now;
  newResearch[research_id].finishAt = now + researchTime;

  const researchUpdates = { resources: newResources, tons: newTons, lastCollectedAt: now, research: newResearch };
  if (tonSpent > 0) {
    // Fund-first: сначала компенсационный фонд, потом баланс (Дрон 26.09).
    researchUpdates.lockedTons = chargeTonFundFirst(player, tonSpent, 2).lockedTons;
    researchUpdates.walletHistory = addSpendEntry(player, { type: 'research_start', amount: tonSpent, note: `${tech.name || research_id} → lv${targetLevel}` });
  }
  db.updatePlayer(telegram_id, researchUpdates);

  const resCost = {};
  for (const [r, amount] of Object.entries(cost)) {
    if (r !== 'time' && r !== 'ton' && amount > 0) resCost[r] = amount;
  }
  if (payGold) resCost.gold = (resCost.gold || 0) + goldTonCost;
  creditSystem({ ...resCost, tons: tonSpent > 0 ? tonSpent : 0, source: `research ${research_id} → lv${targetLevel}${payGold ? ' (gold)' : ''}` });

  res.json({ success: true, ...buildFullResponse(telegram_id) });
  } finally { releasePlayerLock(telegram_id); }
});

// POST /api/game/research/boost — instant complete for TON
router.post('/research/boost', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { research_id } = req.body;
  if (!telegram_id || !research_id) return res.status(400).json({ error: 'telegram_id, research_id required' });

  const player = db.getOrCreatePlayer(telegram_id);
  if (assertNotDemo(player, res)) return;
  const rState = player.research?.[research_id];
  if (!rState || !rState.researching || !rState.finishAt) return res.status(400).json({ error: 'Research not in progress' });

  const now = Math.floor(Date.now() / 1000);
  const remaining = Math.max(0, rState.finishAt - now);
  const tonCost = +(Math.max(1, Math.ceil(remaining / 3600)) / 100).toFixed(2); // 2026-08-14 (Oleg): TON-ускорения (кроме героев) порезаны ещё в 10 раз (итого /100)

  if ((player.tons || 0) < tonCost) return res.status(400).json({ error: `Not enough GRAM (need ${tonCost})` });

  const newResearch = { ...player.research };
  newResearch[research_id] = { ...rState, finishAt: now - 1 };

  db.updatePlayer(telegram_id, {
    ...chargeTonFundFirst(player, tonCost, 2), // fund-first (Дрон 26.09)
    research: newResearch,
    walletHistory: addSpendEntry(player, { type: 'boost_research', amount: tonCost, note: `⚡ ${research_id}` }),
  });
  creditSystem({ tons: tonCost, source: `boost_research ${research_id}` });

  const resp = buildFullResponse(telegram_id);
  res.json({ success: true, tonSpent: tonCost, ...resp });
});

// POST /api/game/research/buy-slot
router.post('/research/buy-slot', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { building, payWith } = req.body;
  if (!telegram_id || !building) {
    return res.status(400).json({ error: 'telegram_id and building required' });
  }
  if (building !== 'laboratory' && building !== 'forge') {
    return res.status(400).json({ error: 'building must be laboratory or forge' });
  }

  const player = db.getOrCreatePlayer(telegram_id);
  if (assertNotDemo(player, res)) return;
  const currentSlots = player.researchSlots?.[building] || 1;
  if (currentSlots >= 3) {
    return res.status(400).json({ error: 'Maximum 3 slots' });
  }

  const nextSlot = currentSlots + 1;
  const cost = SLOT_COSTS[nextSlot];
  if (!cost) return res.status(400).json({ error: 'Cost not found' });

  const tonCost = cost.ton || 0;
  // 2026-08-19 (Oleg): цену за слот можно оплатить TON ИЛИ золотом по курсу
  // (gold-pricing.js). Золотая цена = TON × курс, TON-цена сама не меняется.
  const payGold = tonCost > 0 && payWith === 'gold';
  const goldTonCost = payGold ? goldCostForTon(tonCost) : 0;

  if (!payGold && player.tons < tonCost) {
    return res.status(400).json({ error: 'Not enough GRAM' });
  }
  const goldNeeded = (cost.gold || 0) + goldTonCost;
  if ((player.resources.gold || 0) < goldNeeded || (player.resources.food || 0) < (cost.food || 0)) {
    return res.status(400).json({ error: payGold ? 'Not enough gold' : 'Not enough resources' });
  }

  const newResources = { ...player.resources };
  if (goldNeeded) newResources.gold = +(newResources.gold - goldNeeded).toFixed(1);
  if (cost.food) newResources.food = +(newResources.food - cost.food).toFixed(1);
  const tonSpent = payGold ? 0 : tonCost;
  const newTons = Math.max(0, +(player.tons - tonSpent).toFixed(2));

  const newSlots = { ...player.researchSlots, [building]: nextSlot };

  const slotUpdates = { resources: newResources, tons: newTons, researchSlots: newSlots };
  if (tonSpent > 0) {
    // Fund-first: сначала компенсационный фонд, потом баланс (Дрон 26.09).
    slotUpdates.lockedTons = chargeTonFundFirst(player, tonSpent, 2).lockedTons;
    slotUpdates.walletHistory = addSpendEntry(player, { type: 'research_slot', amount: tonSpent, note: `${building} slot ${nextSlot}` });
  }
  db.updatePlayer(telegram_id, slotUpdates);
  creditSystem({ gold: goldNeeded, food: cost.food || 0, tons: tonSpent, source: `research_slot ${building}${payGold ? ' (gold)' : ''}` });
  res.json({ success: true, ...buildFullResponse(telegram_id) });
});

// --- Hero endpoints ---

router.post('/hero/upgrade', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { heroId, payWith } = req.body;
  if (!telegram_id || !heroId) return res.status(400).json({ error: 'telegram_id and heroId required' });

  const player = db.getOrCreatePlayer(telegram_id);
  completeHeroUpgrades(player.heroes);

  const heroConf = HERO_CONFIG[heroId];
  if (!heroConf) return res.status(400).json({ error: 'unknown hero' });

  const buildings = db.getPlayerBuildings(telegram_id);
  const herohouse = buildings.find(b => b.type === 'herohouse');
  const herohouseLevel = herohouse?.level || 0;
  if (herohouseLevel < heroConf.requiredBuildingLevel) {
    return res.status(400).json({ error: `Hero house level ${heroConf.requiredBuildingLevel} required` });
  }

  const state = player.heroes[heroId] || { level: 0, upgrading: false, finishAt: null, startedAt: null };
  if (state.upgrading) return res.status(400).json({ error: 'already upgrading' });
  if (state.level >= heroConf.maxLevel) return res.status(400).json({ error: 'max level reached' });

  const nextLevel = (state.level || 0) + 1;
  const cost = getHeroCost(heroId, nextLevel);
  if (!cost) return res.status(400).json({ error: 'invalid level' });

  const r = { ...player.resources };
  const tonCost = cost.ton || 0;
  // Player may choose to pay a TON-gated hero level with GOLD instead. Gold
  // price tracks the live market rate (see gold-pricing.js); TON price fixed.
  const payGold = tonCost > 0 && payWith === 'gold';
  const goldTonCost = payGold ? goldCostForTon(tonCost) : 0;
  if (payGold) {
    if ((r.gold || 0) < goldTonCost) return res.status(400).json({ error: 'not enough gold' });
    r.gold -= goldTonCost;
  } else if (tonCost > 0 && (player.tons || 0) < tonCost) {
    return res.status(400).json({ error: 'not enough ton' });
  }
  for (const [k, v] of Object.entries(cost)) {
    if (k === 'time' || k === 'ton') continue;
    if ((r[k] || 0) < v) return res.status(400).json({ error: `not enough ${k}` });
    r[k] -= v;
  }

  const now = Math.floor(Date.now() / 1000);
  state.upgrading = true;
  state.startedAt = now;
  state.finishAt = now + (cost.time || 60);

  const tonSpent = payGold ? 0 : tonCost;
  const freshPlayer = db.getPlayer(telegram_id) || player;
  const freshTons = Number(freshPlayer.tons) || 0;
  const heroes = { ...player.heroes, [heroId]: state };
  const heroUpdates = { resources: r, tons: Math.max(0, +(freshTons - tonSpent).toFixed(2)), heroes };
  if (tonSpent > 0) {
    // Fund-first: сначала компенсационный фонд, потом баланс (Дрон 26.09).
    heroUpdates.lockedTons = chargeTonFundFirst(freshPlayer, tonSpent, 2).lockedTons;
    heroUpdates.walletHistory = addSpendEntry(player, { type: 'hero_upgrade', amount: tonSpent, note: `${heroConf.name || heroId} → lv${nextLevel}` });
  }
  db.updatePlayer(telegram_id, heroUpdates);

  const heroCostCredit = {};
  for (const [k, v] of Object.entries(cost)) {
    if (k !== 'time' && k !== 'ton' && v > 0) heroCostCredit[k] = v;
  }
  if (payGold) heroCostCredit.gold = (heroCostCredit.gold || 0) + goldTonCost;
  creditSystem({ ...heroCostCredit, tons: tonSpent > 0 ? tonSpent : 0, source: `hero_upgrade ${heroId} → lv${nextLevel}${payGold ? ' (gold)' : ''}` });

  res.json({ success: true, ...buildFullResponse(telegram_id) });
});

// POST /api/game/hero/boost — instant complete for TON
router.post('/hero/boost', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { heroId } = req.body;
  if (!telegram_id || !heroId) return res.status(400).json({ error: 'telegram_id, heroId required' });
  if (!acquirePlayerLock(telegram_id)) return res.status(409).json({ error: 'Previous action in progress, try again' });
  try {

  const player = db.getOrCreatePlayer(telegram_id);
  const hState = player.heroes?.[heroId];
  if (!hState || !hState.upgrading || !hState.finishAt) return res.status(400).json({ error: 'Hero upgrade not in progress' });

  const now = Math.floor(Date.now() / 1000);
  const remaining = Math.max(0, hState.finishAt - now);
  const tonCost = +(Math.max(1, Math.ceil(remaining / 3600)) / 10).toFixed(2); // 2026-08-11 (Oleg): все TON-ускорения (кроме постройки армии) порезаны в 10 раз

  if ((player.tons || 0) < tonCost) return res.status(400).json({ error: `Not enough GRAM (need ${tonCost})` });

  const heroes = { ...player.heroes };
  heroes[heroId] = { ...hState, finishAt: now - 1 };

  db.updatePlayer(telegram_id, {
    ...chargeTonFundFirst(player, tonCost, 2), // fund-first (Дрон 26.09)
    heroes,
    walletHistory: addSpendEntry(player, { type: 'boost_hero', amount: tonCost, note: `⚡ ${heroId}` }),
  });
  creditSystem({ tons: tonCost, source: `boost_hero ${heroId}` });

  const resp = buildFullResponse(telegram_id);
  res.json({ success: true, tonSpent: tonCost, ...resp });
  } finally { releasePlayerLock(telegram_id); }
});

// --- Troop validation ---

function validateTroopCounts(telegramId) {
  const player = db.getOrCreatePlayer(telegramId);
  const buildings = db.getPlayerBuildings(telegramId);
  const troops = player.troops || {};
  let capped = false;
  const maxPerType = {};
  for (const type of ['infantry', 'archers', 'cavalry', 'catapults']) {
    const building = buildings.find(b => b.type === type);
    const level = building?.level || 0;
    const cap = level > 0 ? getUnitCap(type, level) : 500;
    maxPerType[type] = cap;
    if ((troops[type] || 0) > cap) {
      console.warn(`[CHEAT] Player ${telegramId} has ${troops[type]} ${type}, cap is ${cap}. Capping.`);
      troops[type] = cap;
      capped = true;
    }
  }
  if (capped) {
    db.updatePlayer(telegramId, { troops });
  }
  return capped;
}

// --- Troop training ---

const MILITARY_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];

router.post('/train', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { troopType, count } = req.body;
  if (!telegram_id || !troopType || !count) {
    return res.status(400).json({ error: 'telegram_id, troopType, count required' });
  }
  if (!MILITARY_TYPES.includes(troopType)) {
    return res.status(400).json({ error: 'Unknown troop type' });
  }
  const cd = checkActionCooldown(telegram_id, 'train');
  if (cd > 0) return res.status(429).json({ error: `Wait ${cd}s`, retryAfterSec: cd });
  // Army → Artifacts transition: do NOT block all training. Players below
  // the army cap must still be able to train up to 10 000 points. The cap
  // gate below (getGlobalTroopStatus → freezeTraining when points >= cap)
  // handles over-cap enforcement correctly on its own.
  if (!acquirePlayerLock(telegram_id)) {
    return res.status(409).json({ error: 'Previous action in progress, try again' });
  }
  try {

  completeUpgrades(telegram_id);
  const player = db.getOrCreatePlayer(telegram_id);
  completeTraining(player);

  const buildings = db.getPlayerBuildings(telegram_id);
  const building = buildings.find((b) => b.type === troopType);
  if (!building) {
    return res.status(400).json({ error: 'Build a building for this troop type' });
  }

  const existing = player.training?.[troopType];
  if (existing && existing.count > 0 && existing.finishAt) {
    return res.status(400).json({ error: 'Training already in progress' });
  }

  const currentTroopCount = player.troops?.[troopType] || 0;
  const personalCap = player.personalTroopCap?.[troopType];
  const barracksCap = getUnitCap(troopType, building.level);
  const effectiveCap = personalCap != null ? Math.max(barracksCap, personalCap) : barracksCap;
  if (currentTroopCount >= effectiveCap) {
    return res.status(400).json({ error: 'Army cap reached for this troop type', cap: effectiveCap, current: currentTroopCount });
  }

  // Global army-size cap. In legacy headcount mode, the cap is a raw
  // sum across troop types; in beta's weighted mode the cap is in
  // "army points" (infantry×1 + archers×2 + cavalry×3 + catapults×4),
  // so we convert remaining points back into a per-unit count using
  // the weight of the troop being trained.
  let globalRoomLeft = Infinity;
  {
    const th = buildings.find((b) => b.type === 'townhall');
    const thLevel = th?.level || 1;
    const researchB = getResearchBonuses(player.research);
    const heroB = getPlayerHeroBonuses(player);
    const clanB = getClanBonuses(telegram_id);
    const kingReinfPool = getReinforcementsByPlayer();
    const status = getGlobalTroopStatus(
      player, thLevel, researchB, heroB, clanB,
      { buildings, kingReinfPool }
    );
    if (status.freezeTraining) {
      return res.status(400).json({
        error: 'Army size cap reached',
        code: 'ARMY_OVERCAP',
        cap: status.cap,
        total: status.total,
        excess: status.excess,
        mode: status.mode,
        phase: status.phase,
      });
    }
    if (status.mode === 'power' || status.mode === 'weighted') {
      // power mode: status.remaining is in army-power units, divide by
      // the unit's base power (ATK+HP+DEF) to get headroom in units.
      // 'weighted' is the legacy alias kept for any stale env that
      // still reports the old mode label — same math now.
      const w = UNIT_POWER[troopType] || 1;
      globalRoomLeft = Math.floor(status.remaining / w);
    } else {
      globalRoomLeft = status.remaining;
    }
  }

  const maxBatch = getMaxBatch(troopType, building.level);
  const roomLeft = Math.max(0, effectiveCap - currentTroopCount);
  const trainCount = Math.min(Math.max(1, Math.floor(count)), maxBatch, roomLeft, globalRoomLeft);

  const cost = getTrainCost(troopType, trainCount);
  const newResources = { ...player.resources };
  for (const [r, amount] of Object.entries(cost)) {
    if ((newResources[r] || 0) < amount) {
      return res.status(400).json({ error: 'Not enough resources' });
    }
  }
  for (const [r, amount] of Object.entries(cost)) {
    newResources[r] = +(newResources[r] - amount).toFixed(1);
  }

  const researchBonuses = getResearchBonuses(player.research);
  const heroBonusesTrain = getPlayerHeroBonuses(player);
  const cBonusesTrain = getClanBonuses(telegram_id);
  // 2026-05-24: heroBonusesTrain includes artifact bonuses (e.g. Boots of
  // Haste +12% train_speed_pct). Previously they were calculated but never
  // merged into the formula — so artifacts that promised "+X% recruit speed"
  // did nothing to actual train time. Now all three sources (research, clan,
  // hero+artifacts) are summed before the formula is applied.
  const mergedTrainBonuses = { ...researchBonuses };
  for (const [k, v] of Object.entries(cBonusesTrain)) mergedTrainBonuses[k] = (mergedTrainBonuses[k] || 0) + v;
  for (const [k, v] of Object.entries(heroBonusesTrain)) mergedTrainBonuses[k] = (mergedTrainBonuses[k] || 0) + v;
  let totalTime = getTrainTime(troopType, trainCount, building.level, mergedTrainBonuses, { noFloor: hasHydraNftEquipped(player) });   // HydraNFT: без нижнего предела
  const penalty = getDamagePenalty(buildings, researchBonuses, heroBonusesTrain, cBonusesTrain);
  if (penalty > 0) {
    totalTime = Math.round(totalTime / Math.max(0.5, 1 - penalty / 100));
  }
  const trainBoost = getGlobalSpeedBoost();
  if (trainBoost > 1) totalTime = Math.max(1, Math.round(totalTime / trainBoost));
  const now = Math.floor(Date.now() / 1000);

  const training = { ...player.training };
  training[troopType] = { count: trainCount, totalCount: trainCount, startedAt: now, finishAt: now + totalTime };

  db.updatePlayer(telegram_id, { resources: newResources, training });
  creditSystem({ ...cost, source: `train ${trainCount}x ${troopType}` });
  res.json({ success: true, ...buildFullResponse(telegram_id) });
  } finally { releasePlayerLock(telegram_id); }
});

// POST /api/game/auto-train/buy — 0.1 TON / 24h auto-training on idle barracks
router.post('/auto-train/buy', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  if (!acquirePlayerLock(telegram_id)) {
    return res.status(409).json({ error: 'Previous action in progress, try again' });
  }
  try {
    const r = buyAutoTrain(telegram_id, { offline: !!req.body?.offline });
    if (r.error) {
      const code = (r.error === 'not_enough_ton' || r.error === 'army_full') ? 400 : 404;
      return res.status(code).json({ error: r.error, code: r.code, need: r.need });
    }
    completeUpgrades(telegram_id);
    const player = db.getOrCreatePlayer(telegram_id);
    completeTraining(player);
    const buildings = db.getPlayerBuildings(telegram_id);
    const trained = tryAutoTrain(telegram_id, player, buildings);
    // Oleg 2026-08-10: покупка автостройки армии сразу пускает в ход накопленное
    // ускорение (пул speedupTimeSec) — свежая тренировка доезжает быстрее/мгновенно.
    const usedSpeedup = applySpeedupPoolToTraining(player);
    if (usedSpeedup > 0) completeTraining(player); // выдать войска, которые пул домотал до конца
    if (trained || usedSpeedup > 0) {
      db.updatePlayer(telegram_id, {
        troops: player.troops,
        training: player.training,
        resources: player.resources,
        autoTrainLastAt: player.autoTrainLastAt,
        speedupTimeSec: player.speedupTimeSec,
      });
    }
    res.json({ success: true, autoTrain: r.autoTrain, ...buildFullResponse(telegram_id) });
  } finally {
    releasePlayerLock(telegram_id);
  }
});

// POST /api/game/auto-train/toggle — pause/resume auto-training (paid time kept)
router.post('/auto-train/toggle', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  if (!acquirePlayerLock(telegram_id)) {
    return res.status(409).json({ error: 'Previous action in progress, try again' });
  }
  try {
    const r = toggleAutoTrainPause(telegram_id, req.body?.paused);
    if (r.error) return res.status(404).json({ error: r.error });
    res.json({ success: true, autoTrain: r.autoTrain, ...buildFullResponse(telegram_id) });
  } finally {
    releasePlayerLock(telegram_id);
  }
});

// POST /api/game/auto-train/type — enable/disable auto-training per troop type
router.post('/auto-train/type', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  if (!acquirePlayerLock(telegram_id)) {
    return res.status(409).json({ error: 'Previous action in progress, try again' });
  }
  try {
    const r = setAutoTrainType(telegram_id, req.body?.troopType, req.body?.enabled);
    if (r.error) {
      const code = r.error === 'bad_type' ? 400 : 404;
      return res.status(code).json({ error: r.error });
    }
    // Kick a tick so newly-enabled types start training immediately.
    completeUpgrades(telegram_id);
    const player = db.getOrCreatePlayer(telegram_id);
    completeTraining(player);
    const buildings = db.getPlayerBuildings(telegram_id);
    if (tryAutoTrain(telegram_id, player, buildings)) {
      completeTraining(player); // выдать войска, которые пул ускорения домотал до конца
      db.updatePlayer(telegram_id, {
        troops: player.troops,
        training: player.training,
        resources: player.resources,
        autoTrainLastAt: player.autoTrainLastAt,
        speedupTimeSec: player.speedupTimeSec,
      });
    }
    res.json({ success: true, autoTrain: r.autoTrain, ...buildFullResponse(telegram_id) });
  } finally {
    releasePlayerLock(telegram_id);
  }
});

// POST /api/game/train/boost — instant complete for TON
router.post('/train/boost', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { troopType } = req.body;
  if (!telegram_id || !troopType) return res.status(400).json({ error: 'telegram_id, troopType required' });

  const player = db.getOrCreatePlayer(telegram_id);
  const tState = player.training?.[troopType];
  if (!tState || !tState.count || !tState.finishAt) return res.status(400).json({ error: 'Training not in progress' });

  const now = Math.floor(Date.now() / 1000);
  const remaining = Math.max(0, tState.finishAt - now);
  // 2026-08-08 (Oleg): flat 0.01 TON to instantly finish troop training, all troop types
  const tonCost = 0.01;

  if ((player.tons || 0) < tonCost) return res.status(400).json({ error: `Not enough GRAM (need ${tonCost})` });

  const training = { ...player.training };
  training[troopType] = { ...tState, finishAt: now - 1 };

  db.updatePlayer(telegram_id, {
    ...chargeTonFundFirst(player, tonCost, 2), // fund-first (Дрон 26.09)
    training,
    walletHistory: addSpendEntry(player, { type: 'boost_training', amount: tonCost, note: `⚡ ${troopType}` }),
  });
  creditSystem({ tons: tonCost, source: `boost_training ${troopType}` });

  const resp = buildFullResponse(telegram_id);
  res.json({ success: true, tonSpent: tonCost, ...resp });
});

// --- Troop Exchange (Обмен войск) — Olegka 2026-08-20 ------------------------
// Раздел «Обмен войск» в здании «Военные». Разовый вход 0.1 TON (или голдой по
// фикс-курсу). Дальше игрок меняет один тип войск на другой «по курсу» стоимости
// их обучения, но с амортизацией (наценкой дома): новое-на-новое дало бы полный
// эквивалент, а игрок получает TROOP_EXCHANGE_AMORT (75%) от него. Разница —
// сток экономики (нельзя бесконечно перекраивать состав армии даром).
//
// Ценность юнита = стоимость обучения, приведённая к «золоту». Веса ресурсов
// обратны их изобилию (соотношение добычи gold:food:wood:ore = 1:4:2:2), т.е.
// золото — самый дорогой ресурс. Пример: катапульта=37.5, конница=33.75 → за
// 10 катапульт новое-на-новое ~11 коней, с амортизацией floor(11.1×0.75)=8.
const TROOP_EXCH_RES_GOLD_VALUE = { gold: 1, food: 0.25, wood: 0.5, ore: 0.5 };
const TROOP_EXCHANGE_AMORT = 0.75; // 25% амортизация (пример Олега: было бы 20 → станет 15)
const TROOP_EXCHANGE_ENTRY_TON = 0.1;

function troopUnitGoldValue(type) {
  const cfg = TROOP_CONFIG[type];
  if (!cfg) return 0;
  let v = 0;
  for (const [r, amount] of Object.entries(cfg.costPerUnit || {})) {
    v += (amount || 0) * (TROOP_EXCH_RES_GOLD_VALUE[r] || 0);
  }
  return v;
}

// Сколько toType получаешь за 1 fromType (с учётом амортизации).
function troopExchangeRate(fromType, toType) {
  const fv = troopUnitGoldValue(fromType);
  const tv = troopUnitGoldValue(toType);
  if (!(fv > 0) || !(tv > 0)) return 0;
  return (fv / tv) * TROOP_EXCHANGE_AMORT;
}

function buildTroopExchangeInfo(player) {
  const unitValues = {};
  const rates = {};
  for (const from of MILITARY_TYPES) {
    unitValues[from] = troopUnitGoldValue(from);
    rates[from] = {};
    for (const to of MILITARY_TYPES) {
      if (from === to) continue;
      rates[from][to] = +troopExchangeRate(from, to).toFixed(4);
    }
  }
  return {
    unlocked: !!player.troopExchangeUnlocked,
    entryTon: TROOP_EXCHANGE_ENTRY_TON,
    entryGold: goldCostForTon(TROOP_EXCHANGE_ENTRY_TON),
    amort: TROOP_EXCHANGE_AMORT,
    unitValues,
    rates,
  };
}

// GET /api/game/troop-exchange/state — конфиг обменника + флаг разблокировки
router.get('/troop-exchange/state', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(telegram_id);
  res.json({ success: true, troopExchange: buildTroopExchangeInfo(player) });
});

// POST /api/game/troop-exchange/unlock — разовый вход 0.1 TON или голдой
router.post('/troop-exchange/unlock', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const { payWith } = req.body || {};
  if (!acquirePlayerLock(telegram_id)) {
    return res.status(409).json({ error: 'Previous action in progress, try again' });
  }
  try {
    const player = db.getOrCreatePlayer(telegram_id);
    if (player.troopExchangeUnlocked) {
      return res.json({ success: true, alreadyUnlocked: true, ...buildFullResponse(telegram_id) });
    }
    const entryTon = TROOP_EXCHANGE_ENTRY_TON;
    if (payWith === 'gold') {
      const goldCost = goldCostForTon(entryTon);
      const gold = player.resources?.gold || 0;
      if (gold < goldCost) return res.status(400).json({ error: 'Not enough gold', need: goldCost, have: gold });
      const newResources = { ...player.resources, gold: +(gold - goldCost).toFixed(1) };
      db.updatePlayer(telegram_id, { resources: newResources, troopExchangeUnlocked: true });
      creditSystem({ gold: goldCost, source: 'troop_exchange_unlock (gold)' });
    } else {
      // Olegka 2026-09-20: компенсационным TON (lockedTons) разблокировку купить нельзя — только реальным.
      const _locked = Math.max(0, Number(player.lockedTons) || 0);
      const _spend = Math.max(0, +(((player.tons || 0) - _locked)).toFixed(4));
      if (_spend < entryTon) {
        return res.status(400).json({ error: 'Not enough GRAM', code: 'COMP_TON_NOT_ALLOWED', need: entryTon, have: _spend });
      }
      db.updatePlayer(telegram_id, {
        tons: Math.max(0, +(player.tons - entryTon).toFixed(2)),
        troopExchangeUnlocked: true,
        walletHistory: addSpendEntry(player, { type: 'troop_exchange_unlock', amount: entryTon, note: 'Обмен войск' }),
      });
      creditSystem({ tons: entryTon, source: 'troop_exchange_unlock' });
    }
    res.json({ success: true, ...buildFullResponse(telegram_id) });
  } finally { releasePlayerLock(telegram_id); }
});

// POST /api/game/troop-exchange/exchange — обмен fromType → toType по курсу
router.post('/troop-exchange/exchange', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const { fromType, toType, count } = req.body || {};
  if (!MILITARY_TYPES.includes(fromType) || !MILITARY_TYPES.includes(toType)) {
    return res.status(400).json({ error: 'Unknown troop type' });
  }
  if (fromType === toType) return res.status(400).json({ error: 'Choose two different troop types' });
  const n = Math.floor(Number(count));
  if (!(n > 0)) return res.status(400).json({ error: 'count must be positive' });
  if (!acquirePlayerLock(telegram_id)) {
    return res.status(409).json({ error: 'Previous action in progress, try again' });
  }
  try {
    const player = db.getOrCreatePlayer(telegram_id);
    if (!player.troopExchangeUnlocked) {
      return res.status(400).json({ error: 'Раздел «Обмен войск» не открыт', code: 'EXCHANGE_LOCKED' });
    }
    completeTraining(player);
    const have = player.troops?.[fromType] || 0;
    if (have < n) return res.status(400).json({ error: 'Not enough troops', need: n, have });

    const outCount = Math.floor(n * troopExchangeRate(fromType, toType));
    if (outCount < 1) {
      return res.status(400).json({ error: 'Слишком мало для обмена — увеличьте количество', code: 'EXCHANGE_TOO_SMALL' });
    }

    // Не даём переполнить кэп целевого типа: под него нужно здание и место.
    const buildings = db.getPlayerBuildings(telegram_id);
    const toBuilding = buildings.find((b) => b.type === toType);
    if (!toBuilding) {
      return res.status(400).json({ error: 'Постройте здание под этот тип войск', code: 'NO_TARGET_BUILDING' });
    }
    const curTo = player.troops?.[toType] || 0;
    const personalCap = player.personalTroopCap?.[toType];
    const barracksCap = getUnitCap(toType, toBuilding.level);
    const effectiveCap = personalCap != null ? Math.max(barracksCap, personalCap) : barracksCap;
    if (curTo + outCount > effectiveCap) {
      return res.status(400).json({ error: 'Кэп по целевому типу войск достигнут', code: 'TARGET_CAP', cap: effectiveCap, current: curTo, would: curTo + outCount });
    }

    const troops = { ...player.troops };
    troops[fromType] = have - n;
    troops[toType] = curTo + outCount;
    db.updatePlayer(telegram_id, { troops, training: player.training });
    res.json({ success: true, exchanged: { fromType, toType, spent: n, received: outCount }, ...buildFullResponse(telegram_id) });
  } finally { releasePlayerLock(telegram_id); }
});

// --- Fortress sub-system upgrade ---

function completeFortressSub(building) {
  const fd = building.fortressData;
  if (!fd || !fd.subUpgrading) return;
  const now = Math.floor(Date.now() / 1000);
  if (now >= fd.subUpgrading.finishAt) {
    fd[fd.subUpgrading.type] = fd.subUpgrading.targetLevel;
    fd.subUpgrading = null;
  }
}

router.post('/fortress/upgrade-sub', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { subsystem } = req.body;
  if (!telegram_id || !subsystem) return res.status(400).json({ error: 'telegram_id, subsystem required' });
  const cfg = FORTRESS_SUB_CONFIG[subsystem];
  if (!cfg) return res.status(400).json({ error: 'Unknown subsystem' });

  const player = db.getOrCreatePlayer(telegram_id);
  const buildings = db.getPlayerBuildings(telegram_id);
  const fort = buildings.find(b => b.type === 'fortress');
  if (!fort) return res.status(400).json({ error: 'No fortress' });

  if (!fort.fortressData) fort.fortressData = { moat: 0, spikes: 0, towers: 0, catapult_towers: 0, logs: 0, garrisonedArchers: 0, garrisonedCatapults: 0, subUpgrading: null };
  completeFortressSub(fort);

  if (fort.fortressData.subUpgrading) return res.status(400).json({ error: 'Subsystem upgrade already in progress' });

  const fortLevel = fort.level || 1;
  if (fortLevel < cfg.unlockFortressLevel) return res.status(400).json({ error: `Requires fortress lv. ${cfg.unlockFortressLevel}` });

  const currentLvl = fort.fortressData[subsystem] || 0;
  const targetLvl = currentLvl + 1;
  if (targetLvl > cfg.maxLevel) return res.status(400).json({ error: 'Maximum level' });
  if (targetLvl > fortLevel) return res.status(400).json({ error: `Subsystem level cannot exceed fortress level (${fortLevel})` });

  const lvlCfg = cfg.levels[targetLvl];
  if (!lvlCfg) return res.status(400).json({ error: 'No level configuration' });

  for (const r of ['gold', 'food', 'wood', 'ore']) {
    if ((player.resources[r] || 0) < (lvlCfg.cost[r] || 0)) {
      return res.status(400).json({ error: 'Not enough resources' });
    }
  }
  const newRes = { ...player.resources };
  for (const r of ['gold', 'food', 'wood', 'ore']) {
    newRes[r] = +((newRes[r] || 0) - (lvlCfg.cost[r] || 0)).toFixed(1);
  }
  db.updatePlayer(telegram_id, { resources: newRes });
  creditSystem({ gold: lvlCfg.cost.gold || 0, food: lvlCfg.cost.food || 0, wood: lvlCfg.cost.wood || 0, ore: lvlCfg.cost.ore || 0, source: `fortress_sub ${subsystem} → lv${targetLvl}` });

  const now = Math.floor(Date.now() / 1000);
  const _rBF = getResearchBonuses(player.research), _hBF = getPlayerHeroBonuses(player), _cBF = getClanBonuses(telegram_id);
  const fortSpeedPct = (_rBF.construction_speed_pct || 0) + (_hBF.construction_speed_pct || 0) + (_cBF.construction_speed_pct || 0);
  const fortSpeedMult = Math.max(hasHydraNftEquipped(player) ? 0 : 0.1, 1 - fortSpeedPct / 100);   // HydraNFT: без предела 10%
  const fortBoostMult = getGlobalSpeedBoost();
  const actualSubTime = Math.max(1, Math.round(lvlCfg.timeSec * fortSpeedMult / fortBoostMult));
  fort.fortressData.subUpgrading = { type: subsystem, targetLevel: targetLvl, startedAt: now, finishAt: now + actualSubTime };
  db.updateBuilding(fort.id, { fortressData: fort.fortressData });
  res.json({ success: true, ...buildFullResponse(telegram_id) });
});

router.post('/fortress/complete-sub', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });

  const buildings = db.getPlayerBuildings(telegram_id);
  const fort = buildings.find(b => b.type === 'fortress');
  if (!fort || !fort.fortressData) return res.json({ success: true, ...buildFullResponse(telegram_id) });

  completeFortressSub(fort);
  db.updateBuilding(fort.id, { fortressData: fort.fortressData });
  res.json({ success: true, ...buildFullResponse(telegram_id) });
});

router.post('/fortress/garrison', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { count } = req.body;
  if (!telegram_id || count == null) return res.status(400).json({ error: 'telegram_id, count required' });

  const player = db.getOrCreatePlayer(telegram_id);
  const buildings = db.getPlayerBuildings(telegram_id);
  const fort = buildings.find(b => b.type === 'fortress');
  if (!fort) return res.status(400).json({ error: 'No fortress' });

  if (!fort.fortressData) fort.fortressData = { moat: 0, spikes: 0, towers: 0, catapult_towers: 0, logs: 0, garrisonedArchers: 0, garrisonedCatapults: 0, subUpgrading: null };
  completeFortressSub(fort);

  const towersLvl = fort.fortressData.towers || 0;
  if (towersLvl <= 0) return res.status(400).json({ error: 'Towers not built' });
  const towerCfg = FORTRESS_SUB_CONFIG.towers.levels[towersLvl];
  const maxCapacity = (towerCfg?.towerCount || 1) * (towerCfg?.capacityPerTower || towerCfg?.capacity || 0);
  const currentGarrison = fort.fortressData.garrisonedArchers || 0;
  const newCount = Math.max(0, Math.min(maxCapacity, Math.floor(Number(count))));
  const diff = newCount - currentGarrison;

  const availableArchers = (player.troops?.archers || 0);
  if (diff > 0 && diff > availableArchers) return res.status(400).json({ error: 'Not enough archers' });

  if (!player.troops) player.troops = { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };
  player.troops.archers = (player.troops.archers || 0) - diff;
  fort.fortressData.garrisonedArchers = newCount;

  db.updatePlayer(telegram_id, { troops: player.troops });
  db.updateBuilding(fort.id, { fortressData: fort.fortressData });
  res.json({ success: true, ...buildFullResponse(telegram_id) });
});

router.post('/fortress/garrison-catapults', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { count } = req.body;
  if (!telegram_id || count == null) return res.status(400).json({ error: 'telegram_id, count required' });

  const player = db.getOrCreatePlayer(telegram_id);
  const buildings = db.getPlayerBuildings(telegram_id);
  const fort = buildings.find(b => b.type === 'fortress');
  if (!fort) return res.status(400).json({ error: 'No fortress' });

  if (!fort.fortressData) fort.fortressData = { moat: 0, spikes: 0, towers: 0, catapult_towers: 0, logs: 0, garrisonedArchers: 0, garrisonedCatapults: 0, subUpgrading: null };
  completeFortressSub(fort);

  const catLvl = fort.fortressData.catapult_towers || 0;
  if (catLvl <= 0) return res.status(400).json({ error: 'Catapult towers not built' });
  const catCfg = FORTRESS_SUB_CONFIG.catapult_towers.levels[catLvl];
  const maxCapacity = (catCfg?.towerCount || 1) * (catCfg?.capacityPerTower || 0);
  const currentGarrison = fort.fortressData.garrisonedCatapults || 0;
  const newCount = Math.max(0, Math.min(maxCapacity, Math.floor(Number(count))));
  const diff = newCount - currentGarrison;

  const available = (player.troops?.catapults || 0);
  if (diff > 0 && diff > available) return res.status(400).json({ error: 'Not enough catapults' });

  if (!player.troops) player.troops = { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };
  player.troops.catapults = (player.troops.catapults || 0) - diff;
  fort.fortressData.garrisonedCatapults = newCount;

  db.updatePlayer(telegram_id, { troops: player.troops });
  db.updateBuilding(fort.id, { fortressData: fort.fortressData });
  res.json({ success: true, ...buildFullResponse(telegram_id) });
});

// POST /api/game/fortress/boost-sub — instant complete for TON
router.post('/fortress/boost-sub', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });

  const player = db.getOrCreatePlayer(telegram_id);
  const buildings = db.getPlayerBuildings(telegram_id);
  const fort = buildings.find(b => b.type === 'fortress');
  if (!fort || !fort.fortressData?.subUpgrading) return res.status(400).json({ error: 'No active fortress upgrade' });

  const now = Math.floor(Date.now() / 1000);
  const remaining = Math.max(0, fort.fortressData.subUpgrading.finishAt - now);
  const tonCost = +(Math.max(1, Math.ceil(remaining / 3600)) / 100).toFixed(2); // 2026-08-14 (Oleg): TON-ускорения (кроме героев) порезаны ещё в 10 раз (итого /100)

  if ((player.tons || 0) < tonCost) return res.status(400).json({ error: `Not enough GRAM (need ${tonCost})` });

  db.updatePlayer(telegram_id, {
    ...chargeTonFundFirst(player, tonCost, 2), // fund-first (Дрон 26.09)
    walletHistory: addSpendEntry(player, { type: 'boost_fortress', amount: tonCost, note: `⚡ Fortress` }),
  });
  creditSystem({ tons: tonCost, source: 'boost_fortress' });
  fort.fortressData.subUpgrading.finishAt = now - 1;
  db.updateBuilding(fort.id, { fortressData: fort.fortressData });

  const resp = buildFullResponse(telegram_id);
  res.json({ success: true, tonSpent: tonCost, ...resp });
});

// POST /api/game/inventory/salvage-dome — exchange unused dome for parts or training boost
router.post('/inventory/salvage-dome', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const { itemId, reward } = req.body;
  if (!itemId) return res.status(400).json({ error: 'itemId required' });
  const rewardType = reward === 'training' ? 'training' : 'rusty';

  const player = db.getOrCreatePlayer(telegram_id);
  const result = salvageDomeItem(player.inventory || {}, itemId, rewardType);
  if (!result.ok) {
    const msg = result.error === 'not_salvageable' ? 'This item cannot be exchanged'
      : result.error === 'not_in_inventory' ? 'Item not in inventory'
      : 'Exchange failed';
    return res.status(400).json({ error: result.error, message: msg });
  }
  db.updatePlayer(telegram_id, { inventory: result.inventory });
  res.json({ success: true, granted: result.granted, ...buildFullResponse(telegram_id) });
});

// POST /api/game/inventory/use — use a single item (dome or production boost)
router.post('/inventory/use', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const { itemId } = req.body;
  if (!itemId) return res.status(400).json({ error: 'itemId required' });

  const cfg = getItemConfig(itemId);
  if (!cfg) return res.status(400).json({ error: 'Unknown item' });

  const player = db.getOrCreatePlayer(telegram_id);
  const inv = player.inventory || {};
  if (!inv[itemId] || inv[itemId] <= 0) return res.status(400).json({ error: 'Item not in inventory' });

  const newInv = removeItems(inv, itemId, 1);
  if (!newInv) return res.status(400).json({ error: 'Failed to use item' });

  const now = Math.floor(Date.now() / 1000);
  const updates = { inventory: newInv };

  if (cfg.type === 'dome_hard') {
    // Спец-купол (Олег 2026-08-22): активируется ровно на cfg.seconds, без
    // пост-кулдауна, но НЕ поверх уже активного щита. Неубиваем даже мечом.
    const r = activateUnbreakableDome(telegram_id, cfg.seconds || 0, `manual:${itemId}`);
    if (!r.ok) {
      const refundInv = { ...newInv, [itemId]: (newInv[itemId] || 0) + 1 };
      db.updatePlayer(telegram_id, { inventory: refundInv });
      return res.status(409).json({
        error: 'dome_already_active',
        message: 'A shield is already active',
        remainingSec: r.remainingSec || 0,
      });
    }
    db.updatePlayer(telegram_id, { inventory: newInv });
    return res.json({ success: true, ...buildFullResponse(telegram_id) });
  } else if (cfg.type === 'dome') {
    // 2026-05-19 universal dome rule: any dome item activates EXACTLY
    // DOME_DURATION (6h) regardless of its nominal `cfg.seconds`, and
    // is blocked entirely during the post-dome cooldown window. We
    // intentionally don't refund "wasted" minutes from a long-duration
    // legacy item — the migration already converted long items into
    // multiple dome_12h units, so anything left here is a small dome
    // (dome_4h / dome_8h / dome_12h) the player chose to spend.
    const check = canActivateDome(telegram_id);
    if (!check.ok) {
      const refundInv = { ...newInv, [itemId]: (newInv[itemId] || 0) + 1 };
      db.updatePlayer(telegram_id, { inventory: refundInv });
      if (check.reason === 'already_active') {
        return res.status(409).json({
          error: 'dome_already_active',
          message: 'A dome is already active',
          remainingSec: check.remainingSec,
          expiresAt: check.expiresAt,
        });
      }
      return res.status(409).json({
        error: 'dome_cooldown',
        message: 'Dome is on cooldown',
        cooldownRemainingSec: check.cooldownRemainingSec,
        cooldownUntil: check.cooldownUntil,
      });
    }
    // Item is already removed from `newInv`; commit it before calling
    // activateDome so the player blob update doesn't clobber the new
    // domeExpiresAt / domeCooldownUntil fields the helper just wrote.
    db.updatePlayer(telegram_id, { inventory: newInv });
    activateDome(telegram_id, `manual:${itemId}`);
    return res.json({ success: true, ...buildFullResponse(telegram_id) });
  } else if (cfg.type === 'boost' && cfg.subtype === 'production') {
    // Resource/production ("Добыча") boost is a DIFFERENT mechanic from the
    // ordinary timer speed-ups: it grants ×2 resource production for its
    // duration — it must NOT be dumped into the universal speed-up pool.
    // Owner/Olegka 2026-08-07: "ресурсные ускоры опять в обыкновенных" — using a
    // resource speed-up was landing in the ordinary pool instead of applying the
    // ×2. Extend/stack player.productionBoost like a tariff (see shop.js).
    const mult = 2;
    const durationSec = cfg.seconds || 0;
    const current = player.productionBoost;
    updates.productionBoost = (current && current.expiresAt > now)
      ? { multiplier: Math.max(current.multiplier || 1, mult), expiresAt: current.expiresAt + durationSec }
      : { multiplier: mult, expiresAt: now + durationSec };
  } else if (cfg.type === 'boost') {
    // Ordinary timer speed-up scroll (construction/research/training/all) → top
    // up the single universal speed-up TIME POOL (owner 2026-08-05). Scrolls are
    // still sold in shop/packs; the game speeds timers from the pool.
    updates.speedupTimeSec = Math.floor((player.speedupTimeSec || 0) + (cfg.seconds || 0));
  } else {
    return res.status(400).json({ error: 'This item cannot be used directly. Use it from the building/research panel.' });
  }

  db.updatePlayer(telegram_id, updates);
  res.json({ success: true, ...buildFullResponse(telegram_id) });
});

// POST /api/game/inventory/use-auto — DISABLED: use building/research panel + use-optimal
router.post('/inventory/use-auto', (req, res) => {
  return res.status(410).json({
    error: 'auto_boost_disabled',
    message: 'Auto-apply is disabled. Open the building/research/training panel and apply boosts manually.',
  });
});

// POST /api/game/inventory/use-optimal — apply multiple speedup items to a target
router.post('/inventory/use-optimal', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const cd = checkActionCooldown(telegram_id, 'itemBoost');
  if (cd > 0) return res.status(429).json({ error: `Wait ${cd}s`, retryAfterSec: cd });
  if (!acquirePlayerLock(telegram_id)) return res.status(409).json({ error: 'Previous action in progress, try again' });
  try {
  // 2026-08-05 (Oleg spec): speed-up now spends the player's speed-up TIME POOL
  // (player.speedupTimeSec) instead of scroll items. `items` is ignored (kept for
  // backward-compat with old clients). Reduces the target timer by up to the pool.
  const { targetType, targetId } = req.body;
  if (!targetType) return res.status(400).json({ error: 'targetType required' });

  completeUpgrades(telegram_id);
  const player = db.getOrCreatePlayer(telegram_id);
  const now = Math.floor(Date.now() / 1000);
  const pool = Math.floor(player.speedupTimeSec || 0);
  if (pool <= 0) return res.status(400).json({ error: 'no_speedup_time', speedupTimeSec: 0 });

  const updates = {};
  let used = 0;
  const reduce = (finishAt) => {
    used = Math.min(pool, Math.max(0, finishAt - now));
    return Math.max(now - 1, finishAt - used);
  };

  if (targetType === 'construction') {
    const buildings = db.getPlayerBuildings(telegram_id);
    const b = buildings.find(bl => bl.id === targetId);
    if (!b || !b.upgradeFinishAt) return res.status(400).json({ error: 'Building is not upgrading' });
    // 2026-08-26 (Oleg): ускорение стройки L6 Мельницы/Рудника/Лесопилки временем —
    // ФИКС 5000 часов пула за всю 48-часовую стройку (альтернатива 2 TON).
    // 2026-08-27 (Oleg, новая формула): вклад ПРОПОРЦИОНАЛЕН. 5000ч пула снимают все
    // 48ч стройки; каждый час пула снимает 48/5000 часа стройки. Докинул 2000ч —
    // с 48ч снялось 2000*48/5000 = 19.2ч. Полные 5000ч завершают стройку.
    if (['mill', 'sawmill', 'mine'].includes(b.type) && (b.upgradingTo || 0) >= 6) {
      const NEED = 5000 * 3600;          // пул-секунд за всю стройку
      const CONSTRUCTION = 48 * 3600;    // секунд стройки за полный пул
      const RATIO = CONSTRUCTION / NEED; // сек стройки на 1 сек пула (=0.0096)
      const remainingTimer = Math.max(0, b.upgradeFinishAt - now);
      if (remainingTimer <= 0) {
        used = 0;
        db.updateBuilding(b.id, { upgradeFinishAt: now - 1 });
      } else {
        // Сколько пула нужно, чтобы добить остаток стройки (обратная пропорция).
        const maxContribute = Math.ceil(remainingTimer / RATIO);
        const contribute = Math.min(pool, maxContribute);
        if (contribute <= 0) return res.status(400).json({ error: 'no_speedup_time', speedupTimeSec: pool });
        used = contribute;
        const reductionSec = Math.floor(contribute * RATIO);
        const newFinish = Math.max(now - 1, b.upgradeFinishAt - reductionSec);
        db.updateBuilding(b.id, {
          upgradeFinishAt: newFinish,
          l6SpeedupContribSec: Math.floor((b.l6SpeedupContribSec || 0) + contribute),
        });
      }
    } else {
      const nf = reduce(b.upgradeFinishAt);
      if (used <= 0) return res.status(400).json({ error: 'already_complete' });
      db.updateBuilding(b.id, { upgradeFinishAt: nf });
    }
  } else if (targetType === 'research') {
    const research = player.research || {};
    const r = research[targetId];
    if (!r || !r.researching || !r.finishAt) return res.status(400).json({ error: 'Research not in progress' });
    r.finishAt = reduce(r.finishAt);
    if (used <= 0) return res.status(400).json({ error: 'already_complete' });
    updates.research = research;
  } else if (targetType === 'training') {
    const training = player.training || {};
    const t = training[targetId];
    if (!t || !t.finishAt) return res.status(400).json({ error: 'Training not in progress' });
    t.finishAt = reduce(t.finishAt);
    if (used <= 0) return res.status(400).json({ error: 'already_complete' });
    updates.training = training;
  } else if (targetType === 'repair') {
    const repairing = player.repairing;
    if (!repairing || !repairing.finishAt) return res.status(400).json({ error: 'Repair not in progress' });
    repairing.finishAt = reduce(repairing.finishAt);
    if (used <= 0) return res.status(400).json({ error: 'already_complete' });
    updates.repairing = repairing;
  } else if (targetType === 'hero') {
    const heroes = player.heroes || {};
    const h = heroes[targetId];
    if (!h || !h.upgrading || !h.finishAt) return res.status(400).json({ error: 'Hero is not upgrading' });
    h.finishAt = reduce(h.finishAt);
    if (used <= 0) return res.status(400).json({ error: 'already_complete' });
    updates.heroes = heroes;
  } else if (targetType === 'fortress') {
    const buildings = db.getPlayerBuildings(telegram_id);
    const fort = buildings.find(bl => bl.type === 'fortress');
    if (!fort?.fortressData?.subUpgrading) return res.status(400).json({ error: 'No active fortress upgrade' });
    const nf = reduce(fort.fortressData.subUpgrading.finishAt);
    if (used <= 0) return res.status(400).json({ error: 'already_complete' });
    fort.fortressData.subUpgrading.finishAt = nf;
    db.updateBuilding(fort.id, { fortressData: fort.fortressData });
  } else {
    return res.status(400).json({ error: 'Unknown targetType' });
  }

  updates.speedupTimeSec = pool - used;
  db.updatePlayer(telegram_id, updates);
  console.log(`[speedup-time] ${telegram_id} used ${used}s on ${targetType}/${targetId} (pool ${pool}→${pool - used})`);
  res.json({ success: true, reducedSec: used, speedupTimeSec: pool - used, ...buildFullResponse(telegram_id) });
  } finally { releasePlayerLock(telegram_id); }
});

// POST /api/game/dome/activate — raise a shield from the dome TIME POOL (2026-08-05).
// Spends up to DOME_DURATION (6h) from player.domeTimeSec; shield lasts that long.
router.post('/dome/activate', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(telegram_id);
  const pool = Math.floor(player.domeTimeSec || 0);
  if (pool <= 0) return res.status(400).json({ error: 'no_dome_time', domeTimeSec: 0 });
  const check = canActivateDome(telegram_id);
  if (!check.ok) {
    if (check.reason === 'already_active') {
      return res.status(409).json({ error: 'dome_already_active', remainingSec: check.remainingSec, expiresAt: check.expiresAt });
    }
    return res.status(409).json({ error: 'dome_cooldown', cooldownRemainingSec: check.cooldownRemainingSec, cooldownUntil: check.cooldownUntil });
  }
  const dur = Math.min(pool, DOME_DURATION);
  db.updatePlayer(telegram_id, { domeTimeSec: pool - dur });
  activateDome(telegram_id, 'pool', dur);
  console.log(`[dome-time] ${telegram_id} raised shield ${(dur / 3600).toFixed(1)}h (pool ${pool}→${pool - dur})`);
  res.json({ success: true, activatedSec: dur, domeTimeSec: pool - dur, ...buildFullResponse(telegram_id) });
});

// POST /api/game/dome/pool-pause — pause/resume dome-pool spending on auto-shields.
// Owner/Olegka 2026-08-07: when paused, a post-PvP-loss auto-shield uses the free
// 3h system dome instead of draining the player's pooled 6h domes. Toggles when
// `paused` is omitted; otherwise sets to the requested boolean. Manual "Поднять"
// from the pool still works regardless of this flag.
router.post('/dome/pool-pause', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(telegram_id);
  const paused = req.body?.paused === undefined ? !player.domePoolPaused : !!req.body.paused;
  db.updatePlayer(telegram_id, { domePoolPaused: paused });
  console.log(`[dome-pool] ${telegram_id} pool spending ${paused ? 'PAUSED (auto-shield → free 3h)' : 'resumed'}`);
  res.json({ success: true, domePoolPaused: paused, ...buildFullResponse(telegram_id) });
});

// POST /api/game/pool/exchange — sell dome/speed-up pool HOURS back to the game
// for gold. Owner 2026-08-06: 100 gold per 1 hour, for both pools. Body:
// { type: 'dome'|'speedup', hours: N }. The game "buys back" the time.
const POOL_GOLD_PER_HOUR = 100;
router.post('/pool/exchange', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  if (faucetClosed(res, 'pool_exchange', db.getPlayer(telegram_id))) return;
  const type = req.body?.type === 'dome' ? 'dome' : (req.body?.type === 'speedup' ? 'speedup' : null);
  if (!type) return res.status(400).json({ error: 'bad_type' });
  const hours = Math.floor(Number(req.body?.hours) || 0);
  if (hours <= 0) return res.status(400).json({ error: 'bad_hours' });
  const player = db.getOrCreatePlayer(telegram_id);
  const field = type === 'dome' ? 'domeTimeSec' : 'speedupTimeSec';
  const pool = Math.floor(player[field] || 0);
  const needSec = hours * 3600;
  if (pool < needSec) return res.status(400).json({ error: 'not_enough_time', haveSec: pool, needSec });
  const gold = hours * POOL_GOLD_PER_HOUR;
  const resources = { ...(player.resources || {}) };
  resources.gold = +((resources.gold || 0) + gold).toFixed(1);
  db.updatePlayer(telegram_id, { [field]: pool - needSec, resources });
  console.log(`[pool-exchange] ${telegram_id} ${type} ${hours}h → ${gold} gold (pool ${pool}→${pool - needSec})`);
  res.json({ success: true, exchangedHours: hours, gold, [field]: pool - needSec, ...buildFullResponse(telegram_id) });
});

// POST /api/game/loot/withdraw — снять излишки со «склада грабежа» на основной
// баланс. Неснижаемый порог 50000 на ресурс (остаётся в накоплениях). Body:
// { res } — один ресурс, или без — снять со всех сразу. В склад ничего не
// скимится обратно (_noLootSkim).
const LOOT_WITHDRAW_FLOOR = 50000;
router.post('/loot/withdraw', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(telegram_id);
  if (assertNotDemo(player, res)) return;
  const ALL = ['gold', 'food', 'wood', 'ore'];
  const one = ALL.includes(req.body?.res) ? [req.body.res] : ALL;
  const vault = { gold: 0, food: 0, wood: 0, ore: 0, ...(player.lootVault || {}) };
  const resources = { ...(player.resources || {}) };
  const moved = { gold: 0, food: 0, wood: 0, ore: 0 };
  let any = false;
  for (const r of one) {
    const surplus = Math.floor((vault[r] || 0) - LOOT_WITHDRAW_FLOOR);
    if (surplus > 0) {
      vault[r] = +((vault[r] || 0) - surplus).toFixed(1);
      resources[r] = +((resources[r] || 0) + surplus).toFixed(1);
      moved[r] = surplus;
      any = true;
    }
  }
  if (!any) return res.status(400).json({ error: 'nothing_to_withdraw', floor: LOOT_WITHDRAW_FLOOR });
  db.updatePlayer(telegram_id, { lootVault: vault, resources, _noLootSkim: true });
  console.log(`[loot-withdraw] ${telegram_id} moved ${JSON.stringify(moved)} vault→resources (floor ${LOOT_WITHDRAW_FLOOR})`);
  res.json({ success: true, moved, floor: LOOT_WITHDRAW_FLOOR, ...buildFullResponse(telegram_id) });
});

// POST /api/game/basilisk-eggs/send — отправить накопленные в Складе яйца обратно
// в Basilisk. 10% остаётся в игре (сток), 90% уходит игроку в Basilisk через мост.
// Body: { amount }. (Oleg 2026-08-08.)
router.post('/basilisk-eggs/send', async (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const amount = Math.floor(Number(req.body?.amount) || 0);
  const result = await sendBasiliskEggs(telegram_id, amount);
  if (result.error === 'basilisk_unavailable') {
    // Доставка не удалась — баланс НЕ списан, яйца остались у игрока.
    return res.status(503).json({ ...result, message: 'Basilisk временно недоступен — яйца остались в Складе, попробуй позже.' });
  }
  if (result.error) return res.status(400).json(result);
  console.log(`[basilisk-eggs-out] ${telegram_id} sent ${result.sent} (cut ${result.gameCut}) → balance ${result.balance}`);
  // Уведомление игроку в бот о переводе яиц в Basilisk (Oleg 2026-08-08).
  notifyPlayer(telegram_id, `🥚 Яйца отправлены в <b>Basilisk</b>: <b>${result.sent} 🥚</b> зачислено на твой счёт яиц.\n(10% остаётся в игре: ${result.gameCut} 🥚)\nОстаток в Складе: <b>${result.balance} 🥚</b>.`);
  res.json({ success: true, ...result, ...buildFullResponse(telegram_id) });
});

// POST /api/game/winter/feed — подкинуть яйца Василиска в очаг (Склад → тепло).
// Body: { amount }. Покупает тепло по цене «работающих жителей» (см. winter.js).
router.post('/winter/feed', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const amount = Math.floor(Number(req.body?.amount) || 0);
  const result = feedWinterEggs(telegram_id, amount);
  if (result.error) return res.status(400).json(result);
  res.json({ success: true, ...result, ...buildFullResponse(telegram_id) });
});

// POST /api/game/winter/feed-unemployed — накормить и обогреть БЕЗРАБОТНЫХ
// (Склад → тепло для незанятого населения). Body: { amount }. Цена по числу
// безработных жителей (население минус занятые), см. winter.js. Кто не грел их
// до конца зимы — теряет безработных, кто ни разу не топил очаг — всех (Олег 2026-08-21).
router.post('/winter/feed-unemployed', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const amount = Math.floor(Number(req.body?.amount) || 0);
  const result = feedUnemployedWinterEggs(telegram_id, amount);
  if (result.error) return res.status(400).json(result);
  res.json({ success: true, ...result, ...buildFullResponse(telegram_id) });
});

// POST /api/game/winter/stick-spear — 🔱 воткнуть Копьё Ходока в очаг (Olegka
// 2026-09-18). Доступно тем, у кого есть Копьё (значит, выполнена квота Стены).
// После этого очаг синеет и не требует яиц до конца этой зимы и всю следующую.
router.post('/winter/stick-spear', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const result = stickSpearInHearth(telegram_id);
  if (result.error) return res.status(400).json(result);
  res.json({ success: true, ...result, ...buildFullResponse(telegram_id) });
});

// POST /api/game/winter/feed-troops — паёк войскам (Олег 2026-08-22). Body: { amount }.
// Бунт войск зимой: пока не оплачен паёк (1/10 яйца на бойца в сутки) — войска
// в PvP не идут. Покупает часы «сытости» войск (winterTroopWarmUntil).
router.post('/winter/feed-troops', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const amount = Math.floor(Number(req.body?.amount) || 0);
  const result = feedTroopWinterEggs(telegram_id, amount);
  if (result.error) return res.status(400).json(result);
  res.json({ success: true, ...result, ...buildFullResponse(telegram_id) });
});

// ─── Packs ───

router.post('/pack/buy', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { packId } = req.body;
  if (!telegram_id || !packId) return res.status(400).json({ error: 'telegram_id and packId required' });

  const pack = PACK_CONFIG[packId];
  if (!pack) return res.status(400).json({ error: 'Unknown pack' });

  if (!pack.launchPack && !pack.shopPack) {
    return res.status(403).json({ error: 'Packs are temporarily unavailable' });
  }

  completeUpgrades(telegram_id);
  const player = db.getOrCreatePlayer(telegram_id);
  if (assertNotDemo(player, res)) return;

  if (player.purchasedPacks?.[packId] && !pack.repeatable) {
    return res.status(400).json({ error: 'This pack is already purchased' });
  }

  if (pack.cooldownSec && player.purchasedPacks?.[packId]) {
    const lastBuy = player.purchasedPacks[packId];
    const now = Math.floor(Date.now() / 1000);
    if (now - lastBuy < pack.cooldownSec) {
      const wait = pack.cooldownSec - (now - lastBuy);
      return res.status(400).json({ error: 'Pack on cooldown', cooldownRemaining: wait });
    }
  }

  const price = getPackPrice(packId, player);
  // Olegka 2026-09-20: компенсационным TON (lockedTons) наборы покупать нельзя — только реальным.
  const _lockedP = Math.max(0, Number(player.lockedTons) || 0);
  const _spendP = Math.max(0, +(((player.tons || 0) - _lockedP)).toFixed(4));
  if (_spendP < price) {
    return res.status(400).json({ error: 'Not enough GRAM', code: 'COMP_TON_NOT_ALLOWED', need: price, have: _spendP });
  }

  db.updatePlayer(telegram_id, {
    tons: Math.max(0, +(player.tons - price).toFixed(4)),
    walletHistory: addSpendEntry(player, { type: 'pack_buy_ingame', amount: price, note: packId }),
  });
  creditSystem({ tons: price, source: `pack_buy_ingame ${packId}` });

  applyPack(player, packId);

  notifyPackPurchase({
    username: player.username || player.displayName,
    packId,
    price,
    isEarly: packId === 'starter' && isEarlyPlayer(player),
  });

  res.json({ success: true, packId, ...buildFullResponse(telegram_id, { isStageBot: !!req.isStageBot }) });
});

// ─── King's Treasury ───

router.get('/king/treasury', async (req, res) => {
  try {
    const balance = await getKingTreasuryBalance();
    res.json({ balance });
  } catch (e) {
    res.json({ balance: 0, error: e.message });
  }
});

// ─── Rankings ───

// Лайки меняются чаще остального: свежий запрос не чаще раза в секунду на всех; при сбое базы — прошлый список.
let likesAt = 0, likesJob = null;
function refreshLikes() {
  if (Date.now() - likesAt < 1000) return likesJob;
  likesAt = Date.now();
  likesJob = likesTop(db.pool).then(setLikesRows).catch((e) => console.error('[rankings] likes:', e.message));
  return likesJob;
}

router.get('/rankings', async (req, res) => {
  const tid = req.telegramId;
  const tab = req.query.tab || 'power';
  const validTabs = ['season', 'power', 'battles', 'economy', 'referrals', 'clans', 'likes']; // season — Сезон 1 (12.12)
  if (!validTabs.includes(tab)) {
    return res.status(400).json({ error: 'Invalid tab. Use: ' + validTabs.join(', ') });
  }
  try {
    if (tab === 'likes') await refreshLikes();
    const result = buildRankings(tab, tid);
    res.json(result);
  } catch (e) {
    console.error('[rankings] Error:', e.message);
    res.status(500).json({ error: 'Rankings unavailable' });
  }
});

// PvP Leagues (2026-08-19, Oleg) — топ-50 по силе в каждой лиге.
router.get('/leagues', (req, res) => {
  const tid = req.telegramId;
  try {
    const result = buildLeagues(tid);
    res.json(result);
  } catch (e) {
    console.error('[leagues] Error:', e.message);
    res.status(500).json({ error: 'Leagues unavailable' });
  }
});

// Игрок закрыл поздравление о сундуке за переход в лигу — снимаем «висящую» награду.
router.post('/leagues/chest/ack', (req, res) => {
  const tid = req.telegramId;
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  try {
    const cleared = ackLeagueChest(tid);
    res.json({ ok: true, cleared });
  } catch (e) {
    console.error('[leagues/chest/ack] Error:', e.message);
    res.status(500).json({ error: 'ack failed' });
  }
});

// 🎂 Именинник закрыл поздравительный баннер — помечаем показ за этот год,
// чтобы больше в его ДР не показывать (см. server/birthdays.js).
router.post('/birthday/ack', (req, res) => {
  const tid = req.telegramId || getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  try {
    const acked = ackBirthday(db, tid);
    invalidateStateCache(tid);
    res.json({ ok: true, acked });
  } catch (e) {
    console.error('[birthday/ack] Error:', e.message);
    res.status(500).json({ error: 'ack failed' });
  }
});

// Игрок открыл сундук из Склад → Сокровища — начисляем содержимое на счета.
router.post('/leagues/chest/open', (req, res) => {
  const tid = req.telegramId;
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (chestClosed(res, 'league_chest', db.getPlayer(tid))) return; // СУНДУКИ-1312
  try {
    const chestId = req.body?.chestId || null;
    const opened = openLeagueChest(tid, chestId);
    if (!opened) return res.status(404).json({ error: 'chest_not_found' });
    res.json({ ok: true, opened });
  } catch (e) {
    console.error('[leagues/chest/open] Error:', e.message);
    res.status(500).json({ error: 'open failed' });
  }
});

// ─── Army cap (beta) ───
// These endpoints expose the weighted-point army cap introduced in
// TEST_ROADMAP.md. They work even when the feature flag is off — in that
// case `status.enabled` is false and UIs can hide the banner.

router.get('/crafting/recipes', (req, res) => {
  const tid = req.telegramId;
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  try {
    const recipes = getVisibleRecipes(tid);
    res.json({ enabled: isCraftingEnabled(), recipes });
  } catch (e) {
    res.status(500).json({ error: 'crafting_recipes_failed', message: e.message });
  }
});

router.post('/crafting/craft', (req, res) => {
  const tid = req.telegramId;
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const { recipeId } = req.body || {};
  if (!recipeId) return res.status(400).json({ error: 'recipeId required' });
  try {
    const result = doCraft(tid, recipeId);
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: 'craft_failed', message: e.message });
  }
});

router.get('/economy-cap/status', (req, res) => {
  const telegramId = req.telegramId;
  if (!telegramId) return res.status(400).json({ error: 'telegram_id required' });
  try {
    const player = db.getOrCreatePlayer(telegramId);
    const buildings = db.getPlayerBuildings(telegramId);
    const clanB = getClanBonuses(telegramId);
    const status = getEconomyStatus(player, buildings, clanB.warehouse_capacity_pct || 0);
    res.json(status);
  } catch (e) {
    res.status(500).json({ error: 'economy_cap_status_failed', message: e.message });
  }
});

// ── Emission pool: share + reinvest ───────────────────────────────────
//
// Returns the player's current pool share, weight, rate, and the cost
// of the next 1/5/25 reinvestment points so the UI can render the
// Reinvestment Yard panel without further round-trips.
router.get('/emission-pool/status', (req, res) => {
  const tid = req.telegramId;
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  // 2026-05-06 hot-path: when the pool isn't enforced (Phase 0), the
  // client-side EmissionShareBadge polls this endpoint every 60s for
  // every active player even though the badge itself is hidden. With
  // 3000+ concurrent users that turned into ~50 RPS of needless full
  // weight/share/bonus computation. Short-circuit here so the poll
  // costs ~0ms instead of 5-20ms; the client also stops re-polling
  // once it sees `enabled:false`.
  const enabled = isEmissionPoolEnabled();
  if (!enabled) {
    return res.json({
      enabled: false,
      logOnly: isEmissionPoolLogOnly(),
      yardBuilt: false,
      share: null,
      reinvest: null,
    });
  }
  try {
    const player = db.getOrCreatePlayer(tid);
    const buildings = db.getPlayerBuildings(tid);
    const rB = getResearchBonuses(player.research);
    const hB = getPlayerHeroBonuses(player);
    const cB = getClanBonuses(tid);
    const pB = getPlayerBoosts(player, buildings, rB, hB, cB);
    const share = getPlayerShareInfo({ player, buildings, researchBonuses: rB, heroBonuses: hB, clanBonuses: cB, playerBoosts: pB });

    const bought = player.boughtPoints || {};
    const yard = buildings.find(b => b.type === 'reinvest_yard');
    const yardBuilt = !!yard;

    const reinvest = {};
    for (const r of ['gold', 'food', 'wood', 'ore']) {
      const pts = Math.max(0, Number(bought[r] || 0));
      reinvest[r] = {
        bought: pts,
        nextCost: getReinvestNextCost(r, pts),
        cost5:    getReinvestBatchCost(r, pts, 5),
        cost25:   getReinvestBatchCost(r, pts, 25),
      };
    }

    // 🏭 Пул добычи убран (Олег 2026-08-26): всегда enabled:false, чтобы
    // клиент (значок доли пула в ResourceBar) больше НЕ показывал пул.
    res.json({
      enabled: isEmissionPoolEnabled(),
      logOnly: isEmissionPoolLogOnly(),
      yardBuilt,
      share,
      reinvest,
      autoReinvest: (player.autoReinvest && typeof player.autoReinvest === 'object') ? player.autoReinvest : {},
    });
  } catch (e) {
    res.status(500).json({ error: 'emission_pool_status_failed', message: e.message });
  }
});

router.post('/emission-pool/reinvest', (req, res) => {
  const tid = req.telegramId;
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  // 🏭 Пул ресурсов убран (Олег 2026-08-26): очки реинвеста больше ни на что не
  // влияют — не даём игрокам жечь ресурсы впустую.
  if (!isEmissionPoolEnabled()) {
    return res.status(410).json({ error: 'pool_removed', code: 'POOL_REMOVED' });
  }
  const { resource, count } = req.body || {};
  if (!['gold', 'food', 'wood', 'ore'].includes(resource)) {
    return res.status(400).json({ error: 'bad_resource' });
  }
  const c = Math.max(1, Math.min(50, Math.floor(Number(count) || 1)));

  if (!acquirePlayerLock(tid)) {
    return res.status(409).json({ error: 'Previous action in progress, try again' });
  }
  try {
    const player = db.getOrCreatePlayer(tid);
    const buildings = db.getPlayerBuildings(tid);
    const yard = buildings.find(b => b.type === 'reinvest_yard');
    if (!yard) return res.status(400).json({ error: 'reinvest_yard_required', code: 'REINVEST_YARD_REQUIRED' });

    const bought = player.boughtPoints || {};
    const haveBought = Math.max(0, Number(bought[resource] || 0));
    const cost = getReinvestBatchCost(resource, haveBought, c);
    const have = Number(player.resources?.[resource] || 0);
    if (have < cost) {
      return res.status(400).json({ error: 'insufficient_resources', code: 'INSUFFICIENT_RESOURCES', needed: cost, have });
    }

    const newRes = { ...player.resources };
    newRes[resource] = +(have - cost).toFixed(1);
    const newBought = { ...bought, [resource]: haveBought + c };

    // Wallet history audit (resource burn; not TON, but kept in the same
    // history array for unified per-player ledger). `note` records the
    // resource and the running total of bought points for audit drift.
    let newHistory = player.walletHistory;
    try {
      newHistory = addSpendEntry(player, {
        type: 'reinvest_burn',
        amount: cost,
        note: `${resource}+${c}pt -> totalBought=${newBought[resource]}`,
      });
    } catch { /* non-fatal */ }

    db.updatePlayer(tid, {
      resources: newRes,
      boughtPoints: newBought,
      walletHistory: newHistory,
    });
    invalidateTotalWeightsCache(`reinvest:${tid}:${resource}+${c}`);

    const player2 = db.getPlayer(tid);
    const rB = getResearchBonuses(player2.research);
    const hB = getPlayerHeroBonuses(player2);
    const cBon = getClanBonuses(tid);
    const pB = getPlayerBoosts(player2, buildings, rB, hB, cBon);
    const share = getPlayerShareInfo({ player: player2, buildings, researchBonuses: rB, heroBonuses: hB, clanBonuses: cBon, playerBoosts: pB });

    res.json({
      ok: true,
      resource,
      countBought: c,
      paid: cost,
      newBought: newBought[resource],
      newResources: newRes,
      share,
      nextCost: getReinvestNextCost(resource, newBought[resource]),
    });
  } catch (e) {
    res.status(500).json({ error: 'reinvest_failed', message: e.message });
  } finally {
    releasePlayerLock(tid);
  }
});

// CV#1: toggle per-resource auto-reinvest. Opt-in, default OFF.
router.post('/emission-pool/auto', (req, res) => {
  const tid = req.telegramId;
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const { resource, enabled } = req.body || {};
  if (!['gold', 'food', 'wood', 'ore'].includes(resource)) return res.status(400).json({ error: 'bad_resource' });
  const player = db.getOrCreatePlayer(tid);
  const flags = (player.autoReinvest && typeof player.autoReinvest === 'object') ? { ...player.autoReinvest } : {};
  flags[resource] = !!enabled;
  db.updatePlayer(tid, { autoReinvest: flags });
  res.json({ ok: true, autoReinvest: flags });
});

// CV#1 auto-reinvest: for resources with the toggle ON, buy reinvest points from
// SURPLUS only (keeps a 3× safety buffer), capped per collect. Conservative + fully
// guarded — must never disrupt the hot /state collect path. Mutates `player` and
// returns fields to fold into the collect save; null if nothing was bought.
function runAutoReinvest(player, buildings) {
  // Owner (Oleg) 2026-08-10: auto-reinvest removed from the mining pool.
  // Disabled entirely — no player's surplus resources are auto-burned anymore.
  return null;
  try { // eslint-disable-line no-unreachable
    const flags = player.autoReinvest;
    if (!flags || typeof flags !== 'object') return null;
    if (!['gold', 'food', 'wood', 'ore'].some(r => flags[r])) return null;
    if (!buildings.find(b => b.type === 'reinvest_yard')) return null;
    const KEEP_MULT = 3, MAX_PER_COLLECT = 5;
    const res = { ...player.resources };
    const bought = { ...(player.boughtPoints || {}) };
    let spentTotal = 0; const notes = [];
    for (const r of ['gold', 'food', 'wood', 'ore']) {
      if (!flags[r]) continue;
      let n = 0;
      while (n < MAX_PER_COLLECT) {
        const pts = Math.max(0, Number(bought[r] || 0));
        const cost = getReinvestNextCost(r, pts);
        if (!(cost > 0) || Number(res[r] || 0) < cost * KEEP_MULT) break;
        res[r] = +((res[r] || 0) - cost).toFixed(1);
        bought[r] = pts + 1; spentTotal += cost; n++;
      }
      if (n > 0) notes.push(`${r}+${n}`);
    }
    if (!notes.length) return null;
    player.resources = res;
    player.boughtPoints = bought;
    let history = player.walletHistory;
    try { history = addSpendEntry(player, { type: 'reinvest_burn', amount: spentTotal, note: `auto ${notes.join(',')}` }); } catch { /* non-fatal */ }
    return { resources: res, boughtPoints: bought, walletHistory: history };
  } catch (_) { return null; }
}

// Admin: read accumulated emission log (Phase 0 measurement readout).
router.get('/emission-pool/log', (req, res) => {
  try {
    const snap = getEmissionLogSnapshot();
    res.json({
      enabled: isEmissionPoolEnabled(),
      logOnly: isEmissionPoolLogOnly(),
      pool: getDailyPool(),
      ...snap,
    });
  } catch (e) {
    res.status(500).json({ error: 'emission_log_failed', message: e.message });
  }
});

// Admin: force-flush in-memory emission counters (synchronous).
router.post('/emission-pool/log/flush', (req, res) => {
  try {
    flushEmissionLogNow();
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'emission_flush_failed', message: e.message });
  }
});

// ── Newbie quests ─────────────────────────────────────────────────────
router.get('/quests', (req, res) => {
  const tid = req.telegramId;
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  try {
    const player = db.getOrCreatePlayer(tid);
    const buildings = db.getPlayerBuildings(tid);
    const quests = getQuestProgress(player, buildings);
    res.json({ quests });
  } catch (e) {
    res.status(500).json({ error: 'quests_failed', message: e.message });
  }
});

router.post('/quests/:id/claim', (req, res) => {
  const tid = req.telegramId;
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (faucetClosed(res, 'quests', db.getPlayer(tid))) return;
  const id = req.params.id;
  if (!id) return res.status(400).json({ error: 'quest id required' });
  if (!acquirePlayerLock(tid)) {
    return res.status(409).json({ error: 'Previous action in progress, try again' });
  }
  try {
    const result = claimQuest(tid, id);
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: 'quest_claim_failed', message: e.message });
  } finally {
    releasePlayerLock(tid);
  }
});

router.get('/army-cap/status', (req, res) => {
  const telegramId = req.telegramId;
  if (!telegramId) return res.status(400).json({ error: 'telegram_id required' });
  try {
    const player = db.getOrCreatePlayer(telegramId);
    const buildings = db.getPlayerBuildings(telegramId);
    const kingReinfPool = getReinforcementsByPlayer();
    const status = getArmyCapStatus(player, buildings, { kingReinfPool });
    res.json(armyCapSummary(status));
  } catch (e) {
    res.status(500).json({ error: 'army_cap_status_failed', message: e.message });
  }
});

router.post('/army-cap/exchange', (req, res) => {
  // 2026-04-27: army exchange disabled at the route level.
  // Player-facing UI was removed; we keep this endpoint live but gated so
  // any stray client (cached bundle, scripted call) gets a clean rejection
  // instead of mutating the player's troops/inventory.
  // Set ARMY_EXCHANGE_ENABLED=true in env to re-enable without redeploy.
  if (String(process.env.ARMY_EXCHANGE_ENABLED || '').toLowerCase() !== 'true') {
    return res.status(410).json({
      error: 'army_exchange_disabled',
      message: 'Army exchange is currently disabled.',
    });
  }

  const telegramId = req.telegramId;
  if (!telegramId) return res.status(400).json({ error: 'telegram_id required' });
  const { unitType, unitCount, itemKey } = req.body || {};

  if (!acquirePlayerLock(telegramId)) {
    return res.status(409).json({ error: 'Previous action in progress, try again' });
  }
  try {
    const player = db.getOrCreatePlayer(telegramId);

    const result = exchangeUnitsForItem({
      unitType, unitCount: Math.floor(Number(unitCount) || 0), itemKey, player,
    });
    if (!result.ok) return res.status(400).json({ error: result.reason, ...result });

    // Atomic: deduct troops + add items.
    const newTroops = { ...(player.troops || { infantry: 0, archers: 0, cavalry: 0, catapults: 0 }) };
    newTroops[unitType] = Math.max(0, (newTroops[unitType] || 0) - result.unitsBurned);
    // addItems(inventory, itemId, count) → returns a NEW inventory object.
    const newInventory = addItems(player.inventory || {}, itemKey, result.itemCount);
    db.updatePlayer(telegramId, { troops: newTroops, inventory: newInventory });

    return res.json({
      ok: true,
      unitType,
      unitsBurned: result.unitsBurned,
      itemKey,
      itemCount: result.itemCount,
      pointsBurned: result.pointsBurned,
      newTroops,
    });
  } catch (e) {
    return res.status(500).json({ error: 'exchange_failed', message: e.message });
  } finally {
    releasePlayerLock(telegramId);
  }
});

export { botOnlyRouter, invalidateStateCache };
// ── Survivors presale founder chests (Склад → Драгоценности) ──
router.get('/presale/chests', async (req, res) => {
  const tid = req.telegramId;
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  try { await ensurePresaleChests(tid); res.json({ ok: true, chests: listPresaleChests(tid), canOpen: faucetOpen('founder_chest'), lockedNote: faucetOpen('founder_chest') ? null : chestLockedMsg(db.getPlayer(tid)?.languageCode) }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
router.post('/presale/chest/open', async (req, res) => {
  const tid = req.telegramId;
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (chestClosed(res, 'founder_chest', db.getPlayer(tid))) return; // СУНДУКИ-1312
  try {
    const opened = await _openPresaleChest(tid, req.body?.chestId || null);
    if (!opened) return res.status(404).json({ error: 'chest_not_found' });
    res.json({ ok: true, opened });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

export default router;
