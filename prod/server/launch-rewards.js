import db from './db.js';

const LAUNCH_TIME = new Date('2026-03-24T20:00:00+03:00').getTime();
const LAUNCH_TS = Math.floor(LAUNCH_TIME / 1000);

const EARLY_PACKS = ['starter', 'growth', 'empire', 'vip'];
const EMPIRE_PACK_ID = 'empire';
const DOUBLE_BOOST_DURATION = 30 * 24 * 3600; // 30 days

function getEarlyMinters() {
  const all = db.getAllPlayers ? db.getAllPlayers() : [];
  return all.filter(p => {
    if (!p.purchasedPacks) return false;
    return EARLY_PACKS.some(pid => p.purchasedPacks[pid]);
  });
}

function getEmpireBuyers() {
  const all = db.getAllPlayers ? db.getAllPlayers() : [];
  return all.filter(p => p.purchasedPacks && p.purchasedPacks[EMPIRE_PACK_ID]);
}

function applyLaunchRewards() {
  const earlyMinters = getEarlyMinters();
  let heroCount = 0;
  let permBoostCount = 0;
  let doubleBoostCount = 0;

  for (const player of earlyMinters) {
    const tid = player.id || player.telegramId;
    const updates = {};

    // 1. Crown Guardian hero at level 1
    const heroes = { ...(player.heroes || {}) };
    if (!heroes.hero_crown_guardian) {
      heroes.hero_crown_guardian = { level: 1, upgrading: false, finishAt: null, startedAt: null };
      updates.heroes = heroes;
      heroCount++;
    }

    // 2. Permanent ×1.1 production boost
    if (!player.permanentProductionBoost) {
      updates.permanentProductionBoost = { multiplier: 1.1, grantedAt: LAUNCH_TS, reason: 'early_minter' };
      permBoostCount++;
    }

    if (Object.keys(updates).length > 0) {
      db.updatePlayer(tid, updates);
    }
  }

  // 3. Reset/give ×2 production boost for empire (20 TON) buyers
  const empireBuyers = getEmpireBuyers();
  for (const player of empireBuyers) {
    const tid = player.id || player.telegramId;
    db.updatePlayer(tid, {
      productionBoost: {
        multiplier: 2,
        expiresAt: LAUNCH_TS + DOUBLE_BOOST_DURATION,
      },
    });
    doubleBoostCount++;
  }

  console.log(`[launch-rewards] Applied: ${heroCount} Crown Guardians, ${permBoostCount} permanent ×1.1, ${doubleBoostCount} empire ×2 resets`);
  return { heroCount, permBoostCount, doubleBoostCount };
}

let activated = false;
let timer = null;

export function initLaunchRewards() {
  const now = Date.now();

  if (now >= LAUNCH_TIME) {
    if (!isAlreadyActivated()) {
      console.log('[launch-rewards] Launch time already passed — activating now');
      activateAndMark();
    } else {
      console.log('[launch-rewards] Already activated, skipping');
    }
    return;
  }

  const delay = LAUNCH_TIME - now;
  const mins = Math.round(delay / 60000);
  console.log(`[launch-rewards] Scheduled activation in ${mins} minutes (20:00 MSK)`);

  timer = setTimeout(() => {
    console.log('[launch-rewards] 20:00 MSK — Activating launch rewards!');
    activateAndMark();
  }, delay);
}

function isAlreadyActivated() {
  try {
    const cfg = db.getSetting('launchRewards');
    if (cfg?.activated) return true;
    const legacy = db.data?.config?.launchRewards;
    return !!legacy?.activated;
  } catch {
    return false;
  }
}

function activateAndMark() {
  if (activated) return;
  activated = true;

  const result = applyLaunchRewards();

  try {
    if (!db.data.config) db.data.config = {};
    db.data.config.launchRewards = {
      activated: true,
      activatedAt: Math.floor(Date.now() / 1000),
      ...result,
    };
    db.setSetting('launchRewards', db.data.config.launchRewards);
  } catch (e) {
    console.error('[launch-rewards] Error saving activation state:', e.message);
  }
}

export function forceActivateLaunchRewards() {
  activated = false;
  activateAndMark();
}
