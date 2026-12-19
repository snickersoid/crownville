import db from './db.js';
import { PACK_CONFIG, applyPack } from './packs.js';
import { REFERRAL_PCT, AMBASSADOR_PCT } from './referral.js';

const RESET_FLAG = 'launchResetDone';

function isRealPlayer(id) {
  const s = String(id);
  return !s.startsWith('npc_') && !s.startsWith('bot_') && s !== 'SYSTEM';
}

export async function runLaunchReset() {
  if (db.getSetting(RESET_FLAG)) {
    console.log('[launch-reset] Already done, skipping');
    return;
  }

  console.log('[launch-reset] === Starting production launch reset ===');

  // ── Phase 1: Snapshot all real players + deposits before wipe ──

  const snapshots = [];
  for (const p of db.getAllPlayers()) {
    const id = p.id || p.telegramId;
    if (!isRealPlayer(id)) continue;
    snapshots.push({
      telegramId: id,
      username: p.username || '',
      walletAddress: p.walletAddress || null,
      referredBy: p.referredBy || null,
      ambassador: !!p.ambassador,
      ambassadorReferred: !!p.ambassadorReferred,
      ambassadorSince: p.ambassadorSince || null,
      ambassadorTotalPaid: p.ambassadorTotalPaid || 0,
      earlyPlayer: !!p.earlyPlayer,
      purchasedPacks: { ...(p.purchasedPacks || {}) },
      createdAt: p.createdAt || Math.floor(Date.now() / 1000),
      displayName: p.displayName || null,
      avatarUrl: p.avatarUrl || null,
    });
  }

  const savedDeposits = { ...db.getProcessedDeposits() };
  console.log(`[launch-reset] Snapshot: ${snapshots.length} players, ${Object.keys(savedDeposits).length} deposits`);

  // ── Phase 2: Full wipe (keep bots/NPCs) ──

  await db.resetData(true);
  console.log('[launch-reset] Wipe complete (bots preserved)');

  // ── Phase 3: Re-create players with zero balances ──

  for (const snap of snapshots) {
    db.createPlayer(snap.telegramId, snap.username, null);
  }
  console.log(`[launch-reset] Re-created ${snapshots.length} players`);

  // ── Phase 4: Restore metadata + referral links ──

  // Pass 1: set ambassador / earlyPlayer / profile fields first
  for (const snap of snapshots) {
    const updates = {
      walletAddress: snap.walletAddress,
      createdAt: snap.createdAt,
    };
    if (snap.earlyPlayer) updates.earlyPlayer = true;
    if (snap.ambassador) {
      updates.ambassador = true;
      updates.ambassadorSince = snap.ambassadorSince;
      updates.ambassadorTotalPaid = snap.ambassadorTotalPaid;
      updates.ambassadorPendingPayout = 0;
    }
    if (snap.displayName) updates.displayName = snap.displayName;
    if (snap.avatarUrl) updates.avatarUrl = snap.avatarUrl;
    db.updatePlayer(snap.telegramId, updates);
  }

  // Pass 2: link referredBy + apply ambassador welcome bonuses
  let refCount = 0;
  let ambBonusCount = 0;
  for (const snap of snapshots) {
    if (!snap.referredBy) continue;
    const referrer = db.getPlayer(snap.referredBy);
    if (!referrer) continue;

    const player = db.getPlayer(snap.telegramId);
    if (!player) continue;

    player.referredBy = snap.referredBy;
    referrer.referralCount = (referrer.referralCount || 0) + 1;
    db._writePlayer(snap.telegramId);
    db._writePlayer(snap.referredBy);
    refCount++;

    if (referrer.ambassador && snap.ambassadorReferred) {
      db._applyAmbassadorBonuses(player, snap.telegramId, referrer);
      db._writePlayer(snap.telegramId);
      ambBonusCount++;
    }
  }
  console.log(`[launch-reset] Refs: ${refCount} linked, ${ambBonusCount} ambassador bonuses`);

  // ── Phase 5: Re-apply every purchased pack ──

  let packCount = 0;
  for (const snap of snapshots) {
    const packs = snap.purchasedPacks;
    if (!packs || Object.keys(packs).length === 0) continue;

    const sorted = Object.entries(packs)
      .filter(([pid]) => PACK_CONFIG[pid])
      .sort((a, b) => (a[1] || 0) - (b[1] || 0));

    for (const [packId] of sorted) {
      const player = db.getPlayer(snap.telegramId);
      if (!player) break;
      try {
        applyPack(player, packId);
        packCount++;
      } catch (e) {
        console.error(`[launch-reset] Pack error: ${packId} -> ${snap.telegramId}: ${e.message}`);
      }
    }

    // Preserve original purchase timestamps
    const player = db.getPlayer(snap.telegramId);
    if (player?.purchasedPacks) {
      for (const [packId, ts] of Object.entries(packs)) {
        if (player.purchasedPacks[packId]) player.purchasedPacks[packId] = ts;
      }
      db._writePlayer(snap.telegramId);
    }
  }
  console.log(`[launch-reset] Re-applied ${packCount} packs`);

  // ── Phase 6: Recalculate referral TON from real blockchain transactions ──

  let refTonTotal = 0;
  let refTxCount = 0;
  for (const [, dep] of Object.entries(savedDeposits)) {
    if (!dep.telegramId || !dep.amount) continue;
    if (dep.type !== 'pack' && dep.type !== 'deposit') continue;

    const player = db.getPlayer(dep.telegramId);
    if (!player?.referredBy) continue;
    const referrer = db.getPlayer(player.referredBy);
    if (!referrer) continue;

    const rate = referrer.ambassador ? AMBASSADOR_PCT : REFERRAL_PCT;
    const bonus = +(dep.amount * rate).toFixed(4);
    if (bonus <= 0) continue;

    const earn = referrer.referralEarningsFrom || {};
    const e = earn[dep.telegramId] || { food: 0, wood: 0, ore: 0, gold: 0, tons: 0 };
    e.tons = +((e.tons || 0) + bonus).toFixed(4);
    earn[dep.telegramId] = e;

    db.updatePlayer(player.referredBy, {
      tons: +((referrer.tons || 0) + bonus).toFixed(4),
      referralTonEarned: +((referrer.referralTonEarned || 0) + bonus).toFixed(4),
      referralEarningsFrom: earn,
    });

    refTonTotal += bonus;
    refTxCount++;
  }

  // Correct ambassador pending payouts: earned minus already paid out
  for (const snap of snapshots) {
    if (!snap.ambassador) continue;
    const player = db.getPlayer(snap.telegramId);
    if (!player) continue;
    const earned = player.referralTonEarned || 0;
    const paid = snap.ambassadorTotalPaid || 0;
    db.updatePlayer(snap.telegramId, {
      ambassadorPendingPayout: Math.max(0, +(earned - paid).toFixed(4)),
    });
  }
  console.log(`[launch-reset] Referral TON: ${refTxCount} txs, ${refTonTotal.toFixed(4)} TON`);

  // ── Phase 7: Restore processed deposits (prevent deposit poller re-processing) ──

  for (const [txHash, dep] of Object.entries(savedDeposits)) {
    db.markDepositProcessed(txHash, dep);
  }
  console.log(`[launch-reset] Restored ${Object.keys(savedDeposits).length} processed deposits`);

  // ── Phase 8: Disable withdrawals, mark done ──

  db.saveWithdrawalSettings({ enabled: false });
  console.log('[launch-reset] Withdrawals disabled');

  db.setSetting(RESET_FLAG, true);

  const withPacks = snapshots.filter(s => Object.keys(s.purchasedPacks || {}).length > 0).length;
  const ambs = snapshots.filter(s => s.ambassador).length;
  console.log(`[launch-reset] === DONE: ${snapshots.length} players (${withPacks} with packs, ${ambs} ambassadors), ${refTxCount} ref bonuses (${refTonTotal.toFixed(4)} TON) ===`);
}
