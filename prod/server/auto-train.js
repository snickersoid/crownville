/**
 * Paid auto-training: 0.1 TON / 24h — server queues training when barracks idle.
 * Respects army cap, per-type caps, resources, train-speed boosts.
 */
import db from './db.js';
import { chargeTonFundFirst } from './ton-fund.js';
import { creditSystem } from './system-treasury.js';
import { addSpendEntry } from './wallet-history.js';
import { getResearchBonuses } from './research.js';
import { getPlayerHeroBonuses } from './heroes.js';
import { hasHydraNftEquipped } from './artifacts.js';
import { getClanBonuses } from './clan-research.js';
import { getDamagePenalty } from './game.js';
import { getReinforcementsByPlayer } from './king-reinforcements.js';
import { UNIT_POWER } from './army-cap.js';
import {
  getMaxBatch,
  getUnitCap,
  getTrainCost,
  getTrainTime,
  getGlobalTroopStatus,
  completeTraining,
} from './troops.js';

const MILITARY_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];

// 2026-08-14 (Oleg): «сделай дешевле автопостройку армии, пусть будет 0.05 ТОН
// в сутки». Both tiers dropped to 0.05 TON/24h (was 0.1 online / 0.2 offline).
export const AUTO_TRAIN_PRICE_TON = 0.05;
// 2026-06-08: second tier — same auto-training but it also keeps filling the
// barracks while the player is OFFLINE (catch-up on next load). Requested by
// Раиса/Павел/Lulu ("прирост идёт только пока в игре").
export const AUTO_TRAIN_OFFLINE_PRICE_TON = 0.05;
export const AUTO_TRAIN_DURATION_SEC = 24 * 3600;
// Min gap between auto-queued batches. Oleg 2026-08-11 (photo): «сделай меньше
// времени между постройками, например 30 секунд» — was 30, tightened to 20 so
// fresh batches queue faster. The speed-up pool now also drains every sync (see
// game.js), so builds land quickly instead of once per this tick.
export const AUTO_TRAIN_TICK_SEC = 20;
// Cap how far back a single offline catch-up reaches, so a long-dormant
// account can't dump a giant army in one request (and to bound the loop).
export const AUTO_TRAIN_OFFLINE_MAX_SEC = Number(process.env.AUTO_TRAIN_OFFLINE_MAX_SEC) || 12 * 3600;

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

/**
 * Per-type auto-training selection (Oleg 2026-08-10). Players can enable the
 * paid auto-train for only some troop types (e.g. only catapults). The
 * selection lives in `player.autoTrainTypes` as { infantry:bool, ... }. A
 * missing field / missing key defaults to ENABLED, so existing subscribers
 * keep auto-training every barracks exactly as before.
 */
export function autoTrainTypeEnabled(player, troopType) {
  const sel = player?.autoTrainTypes;
  if (!sel || typeof sel !== 'object') return true;
  return sel[troopType] !== false;
}

export function getAutoTrainStatus(player) {
  const now = nowSec();
  const rawExp = Number(player?.autoTrainExpiresAt) || 0;
  const paused = !!player?.autoTrainPaused;
  const pausedAt = Number(player?.autoTrainPausedAt) || 0;
  // 2026-06-09: pause now also FREEZES the paid timer (player report: "пауза
  // просто останавливает производство, но таймер не ставится на паузу"). While
  // paused we shift the effective expiry forward by the time spent paused, so
  // the remaining countdown stays still. The real expiry is extended on resume.
  const exp = paused && pausedAt ? rawExp + Math.max(0, now - pausedAt) : rawExp;
  const active = exp > now;
  const selRaw = (player?.autoTrainTypes && typeof player.autoTrainTypes === 'object') ? player.autoTrainTypes : null;
  const types = {};
  for (const tt of MILITARY_TYPES) types[tt] = selRaw ? selRaw[tt] !== false : true;
  return {
    active,
    paused,
    offline: active ? !!player?.autoTrainOffline : false,
    expiresAt: active ? exp : null,
    remainingSec: active ? exp - now : 0,
    priceTon: AUTO_TRAIN_PRICE_TON,
    priceTonOffline: AUTO_TRAIN_OFFLINE_PRICE_TON,
    durationHours: 24,
    types,
  };
}

/**
 * Toggle auto-training for a single troop type. Preference is stored even when
 * no subscription is active, so the player can pre-configure it. Returns the
 * refreshed status.
 */
export function setAutoTrainType(playerId, troopType, enabled) {
  const player = db.getPlayer(playerId);
  if (!player) return { error: 'not_found' };
  if (!MILITARY_TYPES.includes(troopType)) return { error: 'bad_type' };
  const cur = (player.autoTrainTypes && typeof player.autoTrainTypes === 'object')
    ? { ...player.autoTrainTypes } : {};
  cur[troopType] = !!enabled;
  db.updatePlayer(playerId, { autoTrainTypes: cur });
  const updated = db.getPlayer(playerId);
  return { ok: true, autoTrain: getAutoTrainStatus(updated) };
}

/**
 * Pause/resume auto-training without losing paid time. While paused the
 * server stops queuing new batches, so resources stop draining — players
 * can accumulate gold or test units manually, then resume.
 */
export function toggleAutoTrainPause(playerId, paused) {
  const player = db.getPlayer(playerId);
  if (!player) return { error: 'not_found' };
  const now = nowSec();
  const wasPaused = !!player.autoTrainPaused;
  const next = paused == null ? !wasPaused : !!paused;
  const updates = { autoTrainPaused: next };
  if (next && !wasPaused) {
    // Pausing: stamp when the freeze started.
    updates.autoTrainPausedAt = now;
  } else if (!next && wasPaused) {
    // Resuming: give back the frozen time by pushing expiry forward.
    const pausedAt = Number(player.autoTrainPausedAt) || 0;
    if (pausedAt) {
      const frozen = Math.max(0, now - pausedAt);
      updates.autoTrainExpiresAt = (Number(player.autoTrainExpiresAt) || now) + frozen;
    }
    updates.autoTrainPausedAt = null;
    // Restart the offline-accrual clock from resume so the player doesn't get
    // retroactive troops for the time they were paused.
    updates.autoTrainLastAt = now;
  }
  db.updatePlayer(playerId, updates);
  const updated = db.getPlayer(playerId);
  return { ok: true, autoTrain: getAutoTrainStatus(updated) };
}

export function buyAutoTrain(playerId, opts = {}) {
  const offline = !!opts.offline;
  const price = offline ? AUTO_TRAIN_OFFLINE_PRICE_TON : AUTO_TRAIN_PRICE_TON;
  const player = db.getPlayer(playerId);
  if (!player) return { error: 'not_found' };
  // Olegka 2026-09-22: РЕВЕРС ограничения 2026-09-20 — авто-стройку армии МОЖНО
  // оплачивать игровыми/компенсационными граммами (lockedTons). Списываем с полного
  // баланса tons; инвариант lockedTons≤tons ужимает бронь автоматически в db.updatePlayer.
  if ((Number(player.tons) || 0) < price) {
    return { error: 'not_enough_ton', need: price };
  }
  // Olegka 2026-09-21 (жалоба «0.05 списывает, но 24 часа не идут»): не списывай
  // деньги за подписку, которой НЕЧЕГО тренировать. Если армия уже упёрлась в кап
  // (по каждому включённому типу — по числу юнитов или по глобальному лимиту силы),
  // авто-тренировка мгновенно уходила бы в авто-паузу: таймер замирал и войск не
  // прибавлялось — игрок платил 0.05 «в никуда». Отказываем в покупке БЕЗ списания.
  const _buildings = db.getPlayerBuildings(playerId);
  if (isArmyAtAutoTrainMax(playerId, player, _buildings)) {
    return { error: 'army_full', code: 'ARMY_FULL' };
  }
  const now = nowSec();
  const wasActive = (Number(player.autoTrainExpiresAt) || 0) > now;
  const base = Math.max(now, Number(player.autoTrainExpiresAt) || 0);
  const expiresAt = base + AUTO_TRAIN_DURATION_SEC;
  const updates = {
    // Fund-first: сначала компенсационный фонд (lockedTons), затем баланс (Дрон 26.09).
    ...chargeTonFundFirst(player, price, 2),
    autoTrainExpiresAt: expiresAt,
    walletHistory: addSpendEntry(player, {
      type: 'auto_train',
      amount: price,
      note: offline ? '⚔ Auto-train 24h (offline)' : '⚔ Auto-train 24h',
    }),
  };
  // Offline tier always enables offline accrual. Buying the cheap online tier
  // must NOT downgrade an already-active offline subscription; it only resets
  // the flag when the previous subscription had lapsed.
  if (offline) updates.autoTrainOffline = true;
  else if (!wasActive) updates.autoTrainOffline = false;
  // Anchor the offline catch-up clock to "now" so the very first offline
  // window starts from purchase, not from some stale lastCollectedAt.
  updates.autoTrainLastAt = now;
  db.updatePlayer(playerId, updates);
  creditSystem({ tons: price, source: offline ? 'auto_train 24h offline' : 'auto_train 24h' });
  const updated = db.getPlayer(playerId);
  return { ok: true, expiresAt, autoTrain: getAutoTrainStatus(updated) };
}

/**
 * Auto-apply the player's speed-up TIME POOL (player.speedupTimeSec) to any
 * in-progress training batches, soonest-finishing first. Oleg 2026-08-10:
 * «покупает автостройку армии → запускается и ускорение, если оно есть» —
 * когда игрок берёт авто-тренировку, накопленное ускорение сразу пускается в
 * ход, чтобы свежие войска доехали быстрее (и мгновенно, если пула хватает).
 * Мутирует player.training / player.speedupTimeSec на месте; возвращает
 * количество списанных секунд пула (0, если пула нет или нет активной тренировки).
 */
export function applySpeedupPoolToTraining(player) {
  let pool = Math.floor(player?.speedupTimeSec || 0);
  if (pool <= 0) return 0;
  const training = player?.training;
  if (!training || typeof training !== 'object') return 0;

  const now = nowSec();
  const active = MILITARY_TYPES
    .map((tt) => training[tt])
    .filter((t) => t && t.count > 0 && t.finishAt > now)
    .sort((a, b) => a.finishAt - b.finishAt);
  if (!active.length) return 0;

  let used = 0;
  for (const t of active) {
    if (pool <= 0) break;
    const remaining = Math.max(0, t.finishAt - now);
    const cut = Math.min(pool, remaining);
    if (cut <= 0) continue;
    t.finishAt = Math.max(now - 1, t.finishAt - cut);
    pool -= cut;
    used += cut;
  }
  if (used > 0) player.speedupTimeSec = Math.floor((player.speedupTimeSec || 0) - used);
  return used;
}

function getGlobalSpeedBoost() {
  const boost = db.getSetting('globalSpeedBoost');
  if (!boost || !boost.expiresAt) return 1;
  const now = nowSec();
  if (now >= boost.expiresAt) return 1;
  return boost.multiplier || 1;
}

/** Try to queue one training batch for `troopType`. Mutates `player` in place. */
function tryStartOneTraining(telegramId, player, buildings, troopType) {
  const building = buildings.find((b) => b.type === troopType);
  if (!building) return false;

  const existing = player.training?.[troopType];
  if (existing?.count > 0 && existing?.finishAt) return false;

  const currentTroopCount = player.troops?.[troopType] || 0;
  const personalCap = player.personalTroopCap?.[troopType];
  const barracksCap = getUnitCap(troopType, building.level);
  const effectiveCap = personalCap != null ? Math.max(barracksCap, personalCap) : barracksCap;
  if (currentTroopCount >= effectiveCap) return false;

  const th = buildings.find((b) => b.type === 'townhall');
  const thLevel = th?.level || 1;
  const researchB = getResearchBonuses(player.research);
  const heroB = getPlayerHeroBonuses(player);
  const clanB = getClanBonuses(telegramId);
  const kingReinfPool = getReinforcementsByPlayer();
  const status = getGlobalTroopStatus(
    player, thLevel, researchB, heroB, clanB,
    { buildings, kingReinfPool },
  );
  if (status.freezeTraining) return false;

  let globalRoomLeft = Infinity;
  if (status.mode === 'power' || status.mode === 'weighted') {
    const w = UNIT_POWER[troopType] || 1;
    globalRoomLeft = Math.floor(status.remaining / w);
  } else {
    globalRoomLeft = status.remaining;
  }
  if (globalRoomLeft <= 0) return false;

  const maxBatch = getMaxBatch(troopType, building.level);
  const roomLeft = Math.max(0, effectiveCap - currentTroopCount);
  let trainCount = Math.min(maxBatch, roomLeft, globalRoomLeft);
  if (trainCount <= 0) return false;

  // Shrink batch until affordable (max batch if possible).
  while (trainCount > 0) {
    const cost = getTrainCost(troopType, trainCount);
    const ok = Object.entries(cost).every(([r, amount]) => (player.resources?.[r] || 0) >= amount);
    if (ok) break;
    trainCount -= 1;
  }
  if (trainCount <= 0) return false;

  const cost = getTrainCost(troopType, trainCount);
  const newResources = { ...player.resources };
  for (const [r, amount] of Object.entries(cost)) {
    newResources[r] = +(newResources[r] - amount).toFixed(1);
  }

  const mergedTrainBonuses = { ...researchB };
  for (const [k, v] of Object.entries(clanB)) mergedTrainBonuses[k] = (mergedTrainBonuses[k] || 0) + v;
  for (const [k, v] of Object.entries(heroB)) mergedTrainBonuses[k] = (mergedTrainBonuses[k] || 0) + v;

  let totalTime = getTrainTime(troopType, trainCount, building.level, mergedTrainBonuses, { noFloor: hasHydraNftEquipped(player) });
  const penalty = getDamagePenalty(buildings, researchB, heroB, clanB);
  if (penalty > 0) {
    totalTime = Math.round(totalTime / Math.max(0.5, 1 - penalty / 100));
  }
  const trainBoost = getGlobalSpeedBoost();
  if (trainBoost > 1) totalTime = Math.max(1, Math.round(totalTime / trainBoost));

  const now = nowSec();
  if (!player.training) player.training = {};
  player.training[troopType] = {
    count: trainCount,
    totalCount: trainCount,
    startedAt: now,
    finishAt: now + totalTime,
  };
  player.resources = newResources;
  creditSystem({ ...cost, source: `auto_train ${trainCount}x ${troopType}` });
  return true;
}

/**
 * Is the army maxed out for auto-training purposes? True only when EVERY
 * auto-train–enabled troop type can no longer grow — each is at its
 * (per-barracks or personal) headcount cap, or the global army-power cap is
 * saturated — AND none has an in-progress batch still adding troops. Types the
 * player has no barracks for are ignored (they can never grow anyway).
 *
 * Running out of resources does NOT count as "maxed" — that's just idle, the
 * army could still grow once gold/food comes back. So we only look at caps, not
 * affordability. Used to auto-pause the paid subscription (Oleg 2026-08-10:
 * «по достижении максимума армии автоматически пусть ставится пауза») so the
 * paid timer doesn't burn while there's nothing left to train.
 */
export function isArmyAtAutoTrainMax(telegramId, player, buildings) {
  const enabled = MILITARY_TYPES.filter((tt) => autoTrainTypeEnabled(player, tt));
  if (!enabled.length) return false; // nothing selected → idle, not "maxed"

  // A batch still running means troops are still incoming → not maxed yet.
  for (const tt of enabled) {
    const ex = player.training?.[tt];
    if (ex?.count > 0 && ex?.finishAt) return false;
  }

  const th = buildings.find((b) => b.type === 'townhall');
  const thLevel = th?.level || 1;
  const researchB = getResearchBonuses(player.research);
  const heroB = getPlayerHeroBonuses(player);
  const clanB = getClanBonuses(telegramId);
  const kingReinfPool = getReinforcementsByPlayer();
  const status = getGlobalTroopStatus(
    player, thLevel, researchB, heroB, clanB,
    { buildings, kingReinfPool },
  );

  let sawGrowable = false; // at least one enabled type with a barracks
  for (const tt of enabled) {
    const building = buildings.find((b) => b.type === tt);
    if (!building) continue; // no barracks for this type → can't grow it anyway
    sawGrowable = true;
    const currentTroopCount = player.troops?.[tt] || 0;
    const personalCap = player.personalTroopCap?.[tt];
    const barracksCap = getUnitCap(tt, building.level);
    const effectiveCap = personalCap != null ? Math.max(barracksCap, personalCap) : barracksCap;
    let globalRoomLeft;
    if (status.freezeTraining) {
      globalRoomLeft = 0;
    } else if (status.mode === 'power' || status.mode === 'weighted') {
      const w = UNIT_POWER[tt] || 1;
      globalRoomLeft = Math.floor(status.remaining / w);
    } else {
      globalRoomLeft = status.remaining;
    }
    // This type still has room to grow → army is not maxed.
    if (currentTroopCount < effectiveCap && globalRoomLeft > 0) return false;
  }
  return sawGrowable;
}

/**
 * Auto-pause the paid auto-training when the army is maxed out. Mirrors the
 * manual pause (toggleAutoTrainPause): stamps autoTrainPausedAt so the paid
 * timer freezes and no subscription time is wasted while there's nothing to
 * train. Persists immediately and mutates `player` in place. No-op if the
 * subscription is inactive, already paused, or the army still has room.
 * Returns true if it paused.
 */
export function autoPauseIfArmyMaxed(telegramId, player, buildings) {
  const st = getAutoTrainStatus(player);
  if (!st.active || st.paused) return false;
  if (!isArmyAtAutoTrainMax(telegramId, player, buildings)) return false;
  const now = nowSec();
  player.autoTrainPaused = true;
  player.autoTrainPausedAt = now;
  db.updatePlayer(telegramId, { autoTrainPaused: true, autoTrainPausedAt: now });
  return true;
}

/**
 * Queue training on all idle barracks (if subscription active).
 * Returns whether player object was mutated.
 */
export function tryAutoTrain(telegramId, player, buildings) {
  const st = getAutoTrainStatus(player);
  if (!st.active) return false;
  if (player.autoTrainPaused) return false;

  const now = nowSec();
  if ((player.autoTrainLastAt || 0) + AUTO_TRAIN_TICK_SEC > now) return false;

  let changed = false;
  // Free any barracks whose batch already finished before we try to re-queue,
  // so an idle-but-uncollected slot doesn't block a fresh batch this tick.
  if (completeTraining(player)) changed = true;
  for (const troopType of MILITARY_TYPES) {
    if (!autoTrainTypeEnabled(player, troopType)) continue;
    if (tryStartOneTraining(telegramId, player, buildings, troopType)) changed = true;
  }
  player.autoTrainLastAt = now;
  // Oleg 2026-08-10 (photo): «если у человека куплена автостройка армии и есть
  // часы ускорения — они должны срабатывать автоматически при стройке». Пока
  // подписка активна, накопленный пул speedupTimeSec сам домётывает идущие
  // тренировки — не только в момент покупки, а на каждом тике постройки.
  if (applySpeedupPoolToTraining(player) > 0) changed = true;
  // Deliver the troops the pool just fast-finished in THIS same response and
  // free the barracks, so the next tick can immediately queue again instead of
  // wasting a whole poll waiting for the caller's completeTraining. Oleg
  // 2026-08-11: «автостройка не всегда срабатывает».
  if (completeTraining(player)) changed = true;
  // Army fully maxed and nothing new queued → auto-pause so the paid timer
  // stops burning (Oleg 2026-08-10). Persists on its own inside.
  if (!changed) autoPauseIfArmyMaxed(telegramId, player, buildings);
  return changed;
}

/**
 * Offline catch-up for the 0.2 TON tier: simulate the barracks training
 * continuously across the time the player was away. Mutates `player` in place
 * (troops, resources, training). Resources are assumed already credited for the
 * offline window by the caller (production catch-up runs first).
 *
 * `windowSec` is the elapsed offline time (caller passes now - lastCollectedAt).
 * Returns true if anything was trained.
 */
export function catchUpOfflineAutoTrain(telegramId, player, buildings, windowSec) {
  const st = getAutoTrainStatus(player);
  if (!st.active || st.paused || !st.offline) return false;

  const budget0 = Math.min(Math.max(0, Number(windowSec) || 0), AUTO_TRAIN_OFFLINE_MAX_SEC);
  if (budget0 < 60) return false; // not worth simulating tiny gaps

  const now = nowSec();
  const th = buildings.find((b) => b.type === 'townhall');
  const thLevel = th?.level || 1;
  const researchB = getResearchBonuses(player.research);
  const heroB = getPlayerHeroBonuses(player);
  const clanB = getClanBonuses(telegramId);
  const kingReinfPool = getReinforcementsByPlayer();
  const penalty = getDamagePenalty(buildings, researchB, heroB, clanB);
  const trainBoost = getGlobalSpeedBoost();
  const mergedTrainBonuses = { ...researchB };
  for (const [k, v] of Object.entries(clanB)) mergedTrainBonuses[k] = (mergedTrainBonuses[k] || 0) + v;
  for (const [k, v] of Object.entries(heroB)) mergedTrainBonuses[k] = (mergedTrainBonuses[k] || 0) + v;

  if (!player.troops) player.troops = { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };
  if (!player.training) player.training = {};

  let changed = false;
  const MAX_ITERS = 250; // safety bound per barracks

  for (const troopType of MILITARY_TYPES) {
    if (!autoTrainTypeEnabled(player, troopType)) continue;
    const building = buildings.find((b) => b.type === troopType);
    if (!building) continue;
    // If a real batch is still in progress, the barracks is already producing —
    // don't double-fill it (completeTraining handles that one online).
    const existing = player.training?.[troopType];
    if (existing?.count > 0 && existing?.finishAt) continue;

    let remaining = budget0;
    let iters = 0;
    while (remaining > 0 && iters < MAX_ITERS) {
      iters++;
      const currentTroopCount = player.troops?.[troopType] || 0;
      const personalCap = player.personalTroopCap?.[troopType];
      const barracksCap = getUnitCap(troopType, building.level);
      const effectiveCap = personalCap != null ? Math.max(barracksCap, personalCap) : barracksCap;
      if (currentTroopCount >= effectiveCap) break;

      const status = getGlobalTroopStatus(
        player, thLevel, researchB, heroB, clanB,
        { buildings, kingReinfPool },
      );
      if (status.freezeTraining) break;
      let globalRoomLeft;
      if (status.mode === 'power' || status.mode === 'weighted') {
        const w = UNIT_POWER[troopType] || 1;
        globalRoomLeft = Math.floor(status.remaining / w);
      } else {
        globalRoomLeft = status.remaining;
      }
      if (globalRoomLeft <= 0) break;

      const maxBatch = getMaxBatch(troopType, building.level);
      const roomLeft = Math.max(0, effectiveCap - currentTroopCount);
      let trainCount = Math.min(maxBatch, roomLeft, globalRoomLeft);
      if (trainCount <= 0) break;
      while (trainCount > 0) {
        const cost = getTrainCost(troopType, trainCount);
        const ok = Object.entries(cost).every(([r, a]) => (player.resources?.[r] || 0) >= a);
        if (ok) break;
        trainCount -= 1;
      }
      if (trainCount <= 0) break;

      const cost = getTrainCost(troopType, trainCount);
      let totalTime = getTrainTime(troopType, trainCount, building.level, mergedTrainBonuses, { noFloor: hasHydraNftEquipped(player) });
      if (penalty > 0) totalTime = Math.round(totalTime / Math.max(0.5, 1 - penalty / 100));
      if (trainBoost > 1) totalTime = Math.max(1, Math.round(totalTime / trainBoost));
      totalTime = Math.max(1, totalTime);

      // Pay the whole batch upfront (same as live training).
      const newResources = { ...player.resources };
      for (const [r, a] of Object.entries(cost)) newResources[r] = +(newResources[r] - a).toFixed(1);
      player.resources = newResources;
      creditSystem({ ...cost, source: `auto_train_offline ${trainCount}x ${troopType}` });

      if (totalTime <= remaining) {
        player.troops[troopType] = (player.troops[troopType] || 0) + trainCount;
        remaining -= totalTime;
        changed = true;
      } else {
        // Last batch only partially finished within the offline window: grant the
        // completed units and leave the remainder as a live in-progress batch.
        const startedAt = now - remaining;
        const timePerUnit = totalTime / trainCount;
        const done = Math.floor(remaining / timePerUnit);
        if (done > 0) player.troops[troopType] = (player.troops[troopType] || 0) + done;
        player.training[troopType] = {
          count: trainCount - done,
          totalCount: trainCount,
          startedAt: startedAt + done * timePerUnit,
          finishAt: startedAt + totalTime,
        };
        changed = true;
        remaining = 0;
      }
    }
  }

  if (changed) player.autoTrainLastAt = now;
  return changed;
}
