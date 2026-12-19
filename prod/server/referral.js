import db from './db.js';
import { sendTon, getWalletBalance } from './wallet.js';
import { isDemo } from './demo.js';
import { notifyPlayer } from './notify.js';

export const REFERRAL_PCT = 0.05;
export const AMBASSADOR_PCT = 0.10;
const AMBASSADOR_PAYOUT_THRESHOLD = parseFloat(process.env.AMBASSADOR_PAYOUT_THRESHOLD || '3');

export function getReferralRate(referrer) {
  return referrer?.ambassador ? AMBASSADOR_PCT : REFERRAL_PCT;
}

export function giveReferralTonBonus(playerId, tonSpent) {
  if (!tonSpent || tonSpent <= 0) return;
  const player = db.getPlayer(playerId);
  if (!player?.referredBy) return;
  const referrer = db.getPlayer(player.referredBy);
  if (!referrer) return;
  // Demo mode: no referral payout if either side is in the demo sandbox.
  // Demo spenders can't actually spend real TON; demo referrers shouldn't
  // earn while their account is still in trial state.
  if (isDemo(player) || isDemo(referrer)) return;

  const rate = getReferralRate(referrer);
  const bonus = +(tonSpent * rate).toFixed(4);
  if (bonus <= 0) return;

  const earn = referrer.referralEarningsFrom || {};
  const e = earn[playerId] || { food: 0, wood: 0, ore: 0, gold: 0, tons: 0 };
  e.tons = +((e.tons || 0) + bonus).toFixed(4);
  earn[playerId] = e;
  const newTotal = +((referrer.referralTonEarned || 0) + bonus).toFixed(4);
  const newTons = +((referrer.tons || 0) + bonus).toFixed(4);
  const pendingPayout = +((referrer.ambassadorPendingPayout || 0) + bonus).toFixed(4);

  const updates = {
    tons: newTons,
    referralTonEarned: newTotal,
    referralEarningsFrom: earn,
  };

  if (referrer.ambassador) {
    updates.ambassadorPendingPayout = pendingPayout;
  }

  updates.walletHistory = [
    ...(referrer.walletHistory || []),
    { type: 'referral_bonus', amount: bonus, note: `${(rate * 100).toFixed(0)}% from ${player.username || playerId}`, timestamp: Math.floor(Date.now() / 1000), status: 'completed' },
  ];

  db.updatePlayer(player.referredBy, updates);
  notifyPlayer(player.referredBy, `🎁 +${bonus} GRAM реферальная награда от ${player.username || playerId}.`);

  const rateLabel = referrer.ambassador ? `${rate * 100}% AMB` : `${rate * 100}%`;
  console.log(`[ref] Bonus: ${referrer.username || player.referredBy} earned ${bonus} TON (${rateLabel}) from ${player.username || playerId} (${tonSpent} TON spent, total ref earned: ${newTotal})`);

}

async function processAmbassadorPayout(ambassadorId, referrer, amount) {
  const wallet = referrer.walletAddress;
  if (!wallet || wallet === 'null') {
    console.log(`[amb] ${referrer.username || ambassadorId}: payout pending (${amount} TON) — no wallet connected`);
    return;
  }

  const gameBalance = await getWalletBalance();
  if (gameBalance < amount + 0.5) {
    console.log(`[amb] ${referrer.username || ambassadorId}: payout deferred — game wallet balance too low (${gameBalance.toFixed(2)} TON)`);
    return;
  }

  try {
    const result = await sendTon(wallet, amount, `Crownville Ambassador Reward`);
    const totalPaid = +((referrer.ambassadorTotalPaid || 0) + amount).toFixed(4);
    db.updatePlayer(ambassadorId, {
      ambassadorPendingPayout: 0,
      ambassadorTotalPaid: totalPaid,
      ambassadorLastPayout: Date.now(),
    });
    console.log(`[amb] Payout: ${referrer.username || ambassadorId} received ${amount} TON to ${wallet.slice(0, 8)}... (total paid: ${totalPaid} TON, seqno: ${result.seqno})`);
  } catch (e) {
    console.error(`[amb] Payout failed for ${referrer.username || ambassadorId}:`, e.message);
  }
}

// РЕФЕРАЛКА-1312 (слово владельца 13.12.2026): ресурсы за сборы приглашённого получает ТОЛЬКО приглашающий, который заходил за последние 24 часа,
// не больше суточного предела (REF_RES_DAILY_SHARE от его собственной суточной добычи по каждому ресурсу), и только в свободное место склада.
// GRAM-часть рефералки (giveReferralTonBonus) этим не затронута. Уже полученное не списывается.
export const REF_RES_ACTIVE_SEC = 24 * 3600;
export const REF_RES_DAILY_SHARE = 0.25;
// bonus {res: сколько положено}, dailyProd {res: добыча за сутки}, capacity {res: ёмкость склада}, current {res: сколько уже лежит}.
// Возвращает { grant: {res: сколько начислить}, day: обновлённый счётчик суток } или null, если начислять нечего.
export function planReferralRes(referrer, bonus, dailyProd, capacity, now) {
  if (!referrer) return null;
  const last = Number(referrer.lastActiveAt) || 0;
  if (!last || now - last > REF_RES_ACTIVE_SEC) return null;
  const dayIdx = Math.floor(now / 86400);
  const prev = referrer.referralResDay && referrer.referralResDay.d === dayIdx ? referrer.referralResDay : { d: dayIdx };
  const day = { d: dayIdx };
  const grant = {};
  let any = false;
  for (const r of Object.keys(bonus || {})) {
    const used = Number(prev[r]) || 0;
    const cap = Math.max(0, (Number(dailyProd?.[r]) || 0) * REF_RES_DAILY_SHARE);
    const room = Math.max(0, (Number(capacity?.[r]) || 0) - (Number(referrer.resources?.[r]) || 0));
    const g = +Math.max(0, Math.min(Number(bonus[r]) || 0, cap - used, room)).toFixed(1);
    day[r] = used + (g > 0 ? g : 0);
    if (g >= 0.1) { grant[r] = g; any = true; }
  }
  for (const r of ['gold', 'food', 'wood', 'ore']) if (day[r] === undefined && prev[r] !== undefined) day[r] = prev[r];
  return any ? { grant, day } : null;
}
