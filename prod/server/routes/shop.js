import { Router } from 'express';
import db from '../db.js';
import { getShopCatalog, buyShopItem } from '../shop.js';
import { VIP_PLANS, getVipStatus, purchaseVip, claimVipDailyRewards } from '../vip.js';
import { PACK_CONFIG, applyPack, getPacksForClient } from '../packs.js';
import { addSpendEntry } from '../wallet-history.js';
import { creditSystem } from '../system-treasury.js';
import { assertNotDemo } from '../demo.js';
import { goldCostForTon } from '../gold-pricing.js';

const router = Router();

function getAuthTelegramId(req) {
  return req.telegramId || null;
}

router.get('/', (req, res) => {
  const tid = getAuthTelegramId(req);
  const player = tid ? db.getOrCreatePlayer(tid) : null;
  const vip = player ? getVipStatus(player) : { active: false };
  const packs = player ? getPacksForClient(player) : { shopPacks: [] };
  res.json({
    catalog: getShopCatalog(player),
    vipPlans: Object.values(VIP_PLANS).map(p => ({
      id: p.id, name: p.name, icon: p.icon, price: p.price,
      durationDays: Math.round(p.durationSec / 86400),
      dailyRewards: p.dailyRewards,
      productionMultiplier: p.productionMultiplier,
      battleLootBonus: p.battleLootBonus,
    })),
    vipStatus: vip,
    shopPacks: packs.shopPacks || [],
  });
});

router.post('/buy', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const { itemId, quantity, payWith } = req.body;
  if (!itemId) return res.status(400).json({ error: 'itemId required' });

  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  const result = buyShopItem(player, itemId, quantity || 1, payWith);

  if (result.error) {
    return res.status(400).json(result);
  }

  db.updatePlayer(tid, result.updates);
  console.log(`[shop] ${tid} bought ${quantity || 1}x ${itemId} for`, result.totalPrice);

  res.json({
    success: true,
    itemId,
    quantity: quantity || 1,
    resources: player.resources,
    tons: player.tons,
    inventory: player.inventory,
  });
});

router.post('/vip', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const { planId } = req.body;
  if (!planId) return res.status(400).json({ error: 'planId required' });

  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  const result = purchaseVip(player, planId);

  if (result.error) return res.status(400).json(result);

  db.updatePlayer(tid, result.updates);
  console.log(`[shop] ${tid} purchased VIP: ${planId} for ${result.plan.price} TON`);

  res.json({
    success: true,
    vipStatus: getVipStatus(player),
    tons: player.tons,
  });
});

router.post('/vip/claim', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const player = db.getOrCreatePlayer(tid);
  const result = claimVipDailyRewards(player);

  if (!result) {
    return res.json({ success: false, reason: 'no_rewards' });
  }

  db.updatePlayer(tid, result.updates);

  res.json({
    success: true,
    claimed: result.claimed,
    claimedItems: result.claimedItems,
    resources: player.resources,
    inventory: player.inventory,
  });
});

router.post('/pack', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const { packId, payWith } = req.body;
  if (!packId) return res.status(400).json({ error: 'packId required' });

  const pack = PACK_CONFIG[packId];
  if (!pack || !pack.shopPack) return res.status(400).json({ error: 'Pack not available in shop' });

  const player = db.getOrCreatePlayer(tid);
  // Demo accounts can only buy 'starter' (which activates them), and only via
  // direct TON deposit handled in deposit.js. The in-game shop /pack route
  // burns the player's in-game TON balance, which demo players never have,
  // so this is purely a fail-fast.
  if (assertNotDemo(player, res)) return;

  if (!pack.repeatable && player.purchasedPacks?.[packId]) {
    return res.status(400).json({ error: 'Pack already purchased' });
  }

  if (pack.cooldownSec && player.purchasedPacks?.[packId]) {
    const lastBuy = player.purchasedPacks[packId];
    const now = Math.floor(Date.now() / 1000);
    if (now - lastBuy < pack.cooldownSec) {
      const wait = pack.cooldownSec - (now - lastBuy);
      return res.status(400).json({ error: 'Pack on cooldown', cooldownRemaining: wait });
    }
  }

  // Оплата ГОЛДОМ вместо TON (Olegka 2026-08-22): пак можно оплатить золотом по
  // текущему курсу (gold-pricing.js). TON-ценник пака не меняется.
  const payGold = payWith === 'gold';
  if (payGold && pack.tonOnly) return res.status(400).json({ error: 'This pack is GRAM only' }); // 11.12: паки «готовый город»
  const goldCost = payGold ? goldCostForTon(pack.price) : 0;

  if (payGold) {
    if ((player.resources?.gold || 0) < goldCost) {
      return res.status(400).json({ error: 'Not enough gold', need: goldCost, have: player.resources?.gold || 0 });
    }
  } else if ((player.tons || 0) < pack.price) {
    return res.status(400).json({ error: 'Not enough GRAM', need: pack.price, have: player.tons || 0 });
  }

  if (payGold) {
    const newGold = Math.max(0, +((player.resources?.gold || 0) - goldCost).toFixed(1));
    const newRes = { ...(player.resources || {}), gold: newGold };
    player.resources = newRes;
    db.updatePlayer(tid, { resources: newRes });
    creditSystem({ gold: goldCost, source: `shop_pack ${packId} (gold)` });
  } else {
    const newTons = Math.max(0, +((player.tons || 0) - pack.price).toFixed(4));
    const walletHistory = addSpendEntry(player, {
      type: 'shop_pack',
      amount: pack.price,
      note: pack.name,
    });
    player.tons = newTons;
    db.updatePlayer(tid, { tons: newTons, walletHistory });
    creditSystem({ tons: pack.price, source: `shop_pack ${packId}` });
  }

  const updates = applyPack(player, packId);
  console.log(`[shop] ${tid} purchased pack: ${packId} for ${pack.price} TON`);

  res.json({
    success: true,
    packId,
    resources: player.resources,
    tons: player.tons,
    inventory: player.inventory,
  });
});

export default router;
