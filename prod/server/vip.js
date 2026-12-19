import db from './db.js';
import { addItems } from './items.js';
import { addSpendEntry } from './wallet-history.js';
import { creditSystem } from './system-treasury.js';

export const VIP_PLANS = {
  vip_week: {
    id: 'vip_week',
    name: 'VIP Week',
    icon: '⭐',
    price: 8,
    durationSec: 7 * 24 * 3600,
    productionMultiplier: 2,
    battleLootBonus: 20,
    dailyRewards: {
      gold: 500, food: 1000, wood: 700, ore: 500,
      items: { dome_8h: 1 },
    },
    category: 'vip',
  },
  vip_month: {
    id: 'vip_month',
    name: 'VIP Month',
    icon: '👑',
    price: 25,
    durationSec: 30 * 24 * 3600,
    productionMultiplier: 2,
    battleLootBonus: 20,
    dailyRewards: {
      gold: 800, food: 1500, wood: 1000, ore: 700,
      items: { dome_8h: 1, boost_all_30m: 2 },
    },
    category: 'vip',
  },
};

export function getVipStatus(player) {
  const now = Math.floor(Date.now() / 1000);
  if (!player.vipExpiresAt || player.vipExpiresAt <= now) {
    return { active: false, remainingSec: 0, plan: null };
  }
  return {
    active: true,
    remainingSec: player.vipExpiresAt - now,
    plan: player.vipPlan || null,
    expiresAt: player.vipExpiresAt,
  };
}

export function purchaseVip(player, planId) {
  const plan = VIP_PLANS[planId];
  if (!plan) return { error: 'Unknown VIP plan' };

  // Olegka 2026-09-20: компенсационным TON (lockedTons) VIP не купить — только реальным.
  const _locked = Math.max(0, Number(player.lockedTons) || 0);
  const _spend = Math.max(0, +(((player.tons || 0) - _locked)).toFixed(4));
  if (_spend < plan.price) {
    return { error: 'Not enough GRAM', code: 'COMP_TON_NOT_ALLOWED', need: plan.price, have: _spend };
  }

  const now = Math.floor(Date.now() / 1000);
  const currentExpiry = (player.vipExpiresAt && player.vipExpiresAt > now) ? player.vipExpiresAt : now;
  const newExpiry = currentExpiry + plan.durationSec;

  const newTons = Math.max(0, +((player.tons || 0) - plan.price).toFixed(4));

  const currentProdBoost = player.productionBoost;
  let prodBoost;
  if (currentProdBoost && currentProdBoost.expiresAt > now) {
    prodBoost = {
      multiplier: plan.productionMultiplier,
      expiresAt: Math.max(currentProdBoost.expiresAt, newExpiry),
    };
  } else {
    prodBoost = { multiplier: plan.productionMultiplier, expiresAt: newExpiry };
  }

  const walletHistory = addSpendEntry(player, {
    type: 'vip_purchase',
    amount: plan.price,
    note: `${plan.name} (${planId === 'vip_week' ? '7 days' : '30 days'})`,
  });

  const updates = {
    tons: newTons,
    vipExpiresAt: newExpiry,
    vipPlan: planId,
    vipPurchasedAt: now,
    productionBoost: prodBoost,
    walletHistory,
  };

  player.tons = newTons;
  player.vipExpiresAt = newExpiry;
  player.vipPlan = planId;
  player.productionBoost = prodBoost;

  creditSystem({ tons: plan.price, source: `vip_purchase ${planId}` });

  return { success: true, updates, plan };
}

export function claimVipDailyRewards(player) {
  const now = Math.floor(Date.now() / 1000);
  if (!player.vipExpiresAt || player.vipExpiresAt <= now) {
    return null;
  }

  const lastClaim = player.vipLastDailyClaim || 0;
  const today = new Date().toISOString().slice(0, 10);
  const lastClaimDay = lastClaim > 0 ? new Date(lastClaim * 1000).toISOString().slice(0, 10) : '';

  if (lastClaimDay === today) return null;

  const planId = player.vipPlan || 'vip_week';
  const plan = VIP_PLANS[planId] || VIP_PLANS.vip_week;
  const daily = plan.dailyRewards;

  const res = { ...player.resources };
  const claimed = {};
  for (const r of ['gold', 'food', 'wood', 'ore']) {
    if (daily[r]) {
      res[r] = +((res[r] || 0) + daily[r]).toFixed(1);
      claimed[r] = daily[r];
    }
  }

  let inv = { ...(player.inventory || {}) };
  const claimedItems = {};
  if (daily.items) {
    for (const [itemId, qty] of Object.entries(daily.items)) {
      inv = addItems(inv, itemId, qty);
      claimedItems[itemId] = qty;
    }
  }

  const updates = {
    resources: res,
    inventory: inv,
    vipLastDailyClaim: now,
  };

  player.resources = res;
  player.inventory = inv;
  player.vipLastDailyClaim = now;

  return { updates, claimed, claimedItems };
}

export function getVipBattleLootBonus(player) {
  const now = Math.floor(Date.now() / 1000);
  if (!player.vipExpiresAt || player.vipExpiresAt <= now) return 0;
  const planId = player.vipPlan || 'vip_week';
  const plan = VIP_PLANS[planId] || VIP_PLANS.vip_week;
  return plan.battleLootBonus || 0;
}
