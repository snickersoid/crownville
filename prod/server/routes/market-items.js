// ─────────────────────────────────────────────────────────────────────────────
// Item market (рынок предметов) — P2P trading of any game item for TON.
// Players list items/artifacts they own, others buy them; the house keeps a
// flat 10% commission (credited to the system treasury). Built on top of the
// shared order store (db.createItemOrder etc.) with kind === 'item' so it stays
// fully isolated from the resource market.
//
// Escrow model (no on-chain interaction — internal player.tons balance, exactly
// like the gold_ton resource pair):
//   • SELL  → item is removed from the seller's inventory/artifactInventory and
//             frozen inside the order. You cannot list what you don't have.
//   • BUY   → buyer.tons -= price*amount; seller gets 90%, house gets 10% (TON);
//             item is delivered to the buyer.
//   • CANCEL→ item is returned to the seller (no fee).
// ─────────────────────────────────────────────────────────────────────────────

import { Router } from 'express';
import db from '../db.js';
import { getItemConfig, addItems, removeItems } from '../items.js';
import { getArtifactByKind, isProtectedPrizeArtifact, RARITY } from '../artifacts.js';
import { isFrozen as isWinterFrozen } from '../winter.js';
import { creditSystem, takePlatformFeeTon } from '../system-treasury.js';
import { addSpendEntry } from '../wallet-history.js';
import { assertNotDemo } from '../demo.js';
import { notifyPlayer, notifyPlayerMarketSale } from '../notify.js';
import { isMarketBanned, MARKET_BAN_ERROR } from '../market-ban.js';

const router = Router();

const COMMISSION = 0.10;          // flat 10% house commission
const MIN_PRICE_TON = 0.01;
const MAX_PRICE_TON = 100000;
// Oleg 2026-08-09: артефакты НИЖЕ эпических торгуются только за ЗОЛОТО (не TON),
// эпик+ остаются в TON. За любое выставление артефакта на продажу продавец
// платит комиссию 1000 золота (сжигается в казну).
const MIN_PRICE_GOLD = 1;
const MAX_PRICE_GOLD = 100000000;
const ARTIFACT_LISTING_FEE_GOLD = 1000;
const EPIC_ORDER = 4; // RARITY.epic.order — «ниже эпического» = order < 4
const MAX_AMOUNT = 100000;
const MAX_ACTIVE_ORDERS = 15;
const COOLDOWN_SEC = 6; // 24.10.2026 Дрон: пауза выставления 30с → 6с (÷5)
const MIN_ACCOUNT_AGE_SEC = 3600;

const playerLocks = new Set();
const orderLocks = new Set();
const sellCooldowns = {};

function enabled() {
  return String(process.env.ITEM_MARKET_ENABLED || '').toLowerCase() === 'true';
}

function getAuthTelegramId(req) {
  return req.telegramId || null;
}

function safeNum(v) { return Number.isFinite(v) ? v : 0; }

// Map a stackable item id → market category. Returns null for non-tradable
// items (e.g. one-time account-bound tariffs).
function getStackableCategory(itemId) {
  const cfg = getItemConfig(itemId);
  if (!cfg) return null;
  switch (cfg.type) {
    case 'boost': return 'boost';
    case 'dome':
    case 'dome_pack': return 'dome';
    // Билеты (consumable) / Материалы (part) / Сундуки (chest) сняты с рынка
    // по решению Oleg (2026-08-08): «это всё лишнее». Больше не торгуются.
    case 'consumable': return null;
    case 'part': return null;
    case 'chest': return null;
    default: return null; // tariff and anything unknown → not tradable
  }
}

function stackableMeta(itemId) {
  const cfg = getItemConfig(itemId);
  if (!cfg) return null;
  return { name: cfg.name, icon: cfg.icon, type: cfg.type, subtype: cfg.subtype };
}

function artifactMeta(kind) {
  const a = getArtifactByKind(kind);
  if (!a) return null;
  return { kind, name: a.name, icon: a.icon, slot: a.slot, rarity: a.rarity, bonuses: a.bonuses || [], setId: a.setId || null };
}

// Валюта листинга артефакта: ниже эпического → золото, эпик+ → TON.
function artifactCurrency(rarity) {
  const ord = RARITY[rarity]?.order || 0;
  return ord >= EPIC_ORDER ? 'ton' : 'gold';
}

// Валюта ордера: артефакты — по редкости, всё остальное (бусты/купола) — TON.
function orderCurrency(o) {
  if (o.currency) return o.currency;
  if (o.category === 'artifact') return artifactCurrency(o.meta?.rarity);
  return 'ton';
}

// Set of artifact instanceIds currently equipped on any of the player's heroes.
function getEquippedInstanceIds(player) {
  const ids = new Set();
  for (const hero of Object.values(player.heroes || {})) {
    for (const inst of Object.values(hero?.artifacts || {})) {
      if (inst) ids.add(inst);
    }
  }
  return ids;
}

function maskName(name) {
  if (!name || name === 'Player') return 'Player';
  const clean = String(name).replace(/[^\p{L}\p{N}]/gu, '').slice(0, 3);
  return clean ? clean + '***' : 'Player';
}

function enrichOrder(o, viewerId) {
  const seller = db.getPlayer(o.playerId);
  // For artifacts, re-resolve meta from the LIVE catalog by kind so icon / name
  // / bonuses updates apply retroactively to already-listed orders. Older orders
  // captured an emoji icon before the artwork was wired up (/uploads/artifact_*).
  let meta = o.meta;
  if (o.category === 'artifact') {
    const fresh = o.meta?.kind ? artifactMeta(o.meta.kind) : null;
    if (fresh) meta = fresh;
  }
  return {
    id: o.id,
    category: o.category,
    itemId: o.itemId,
    instanceId: o.instanceId,
    meta,
    amount: o.amount,
    pricePerUnit: o.pricePerUnit,
    currency: orderCurrency(o),
    createdAt: o.createdAt,
    mine: o.playerId === viewerId,
    sellerName: maskName(seller?.displayName || seller?.username),
  };
}

function requireEnabled(req, res) {
  if (!enabled()) {
    res.status(404).json({ error: 'item_market_disabled' });
    return false;
  }
  return true;
}

// ── GET /list?category= ───────────────────────────────────────────────────────
router.get('/list', (req, res) => {
  if (!requireEnabled(req, res)) return;
  const telegram_id = getAuthTelegramId(req);
  const category = req.query.category || null;
  const orders = db.getActiveItemOrders(category).map((o) => enrichOrder(o, telegram_id));
  const myOrders = telegram_id
    ? db.getPlayerItemOrders(telegram_id).filter((o) => o.status === 'active').map((o) => enrichOrder(o, telegram_id))
    : [];
  res.json({ orders, myOrders, commission: COMMISSION });
});

// ── GET /sellable — what the player can list right now ───────────────────────
router.get('/sellable', (req, res) => {
  if (!requireEnabled(req, res)) return;
  const telegram_id = getAuthTelegramId(req);
  const player = db.getPlayer(telegram_id);
  if (!player) return res.status(404).json({ error: 'player_not_found' });

  const stackables = [];
  for (const [itemId, count] of Object.entries(player.inventory || {})) {
    if (!count || count <= 0) continue;
    const category = getStackableCategory(itemId);
    if (!category) continue;
    const meta = stackableMeta(itemId);
    if (!meta) continue;
    stackables.push({ itemId, category, count, ...meta });
  }

  const equipped = getEquippedInstanceIds(player);
  const artifacts = [];
  for (const inst of (player.artifactInventory || [])) {
    if (!inst || !inst.instanceId) continue;
    if (equipped.has(inst.instanceId)) continue; // equipped artifacts can't be sold
    const meta = artifactMeta(inst.kind);
    if (!meta) continue;
    if (isProtectedPrizeArtifact(inst.kind)) continue;
    artifacts.push({ instanceId: inst.instanceId, ...meta });
  }

  res.json({ stackables, artifacts, commission: COMMISSION });
});

// ── POST /sell ───────────────────────────────────────────────────────────────
router.post('/sell', (req, res) => {
  if (!requireEnabled(req, res)) return;
  const telegram_id = getAuthTelegramId(req);
  const player = db.getPlayer(telegram_id);
  if (!player) return res.status(404).json({ error: 'player_not_found' });
  if (assertNotDemo(player, res)) return;
  if (isMarketBanned(telegram_id)) return res.status(403).json({ error: 'market_ban', message: MARKET_BAN_ERROR });
  // ❄️ Зима: «холодное» королевство заморожено — рынок закрыт до подкидывания яиц.
  if (isWinterFrozen(player, db.getPlayerBuildings(telegram_id))) {
    return res.status(403).json({ error: 'winter_frozen', message: '❄️ Королевство заморожено. Подкинь яйца Василиска в очаг, чтобы открыть рынок.' });
  }

  if ((Math.floor(Date.now() / 1000) - (player.createdAt || 0)) < MIN_ACCOUNT_AGE_SEC) {
    return res.status(400).json({ error: 'account_too_new' });
  }
  if (playerLocks.has(telegram_id)) return res.status(409).json({ error: 'busy' });
  const lastSell = sellCooldowns[telegram_id] || 0;
  if (Date.now() - lastSell < COOLDOWN_SEC * 1000) {
    return res.status(429).json({ error: 'cooldown', retryAfter: Math.ceil((COOLDOWN_SEC * 1000 - (Date.now() - lastSell)) / 1000) });
  }

  const activeCount = db.getPlayerItemOrders(telegram_id).filter((o) => o.status === 'active').length;
  if (activeCount >= MAX_ACTIVE_ORDERS) return res.status(400).json({ error: 'too_many_orders', max: MAX_ACTIVE_ORDERS });

  const rawPrice = safeNum(Number(req.body?.pricePerUnit));
  const instanceId = req.body?.instanceId || null;

  playerLocks.add(telegram_id);
  try {
    if (instanceId) {
      // ── Artifact listing (unique instance) ──
      const inv = player.artifactInventory || [];
      const idx = inv.findIndex((i) => i && i.instanceId === instanceId);
      if (idx === -1) return res.status(400).json({ error: 'artifact_not_owned' });
      const equipped = getEquippedInstanceIds(player);
      if (equipped.has(instanceId)) return res.status(400).json({ error: 'artifact_equipped' });
      const inst = inv[idx];
      const meta = artifactMeta(inst.kind);
      if (!meta) return res.status(400).json({ error: 'artifact_unknown' });
      if (isProtectedPrizeArtifact(inst.kind)) return res.status(400).json({ error: 'artifact_not_tradable' });

      // Валюта листинга: ниже эпического — золото, эпик+ — TON (Oleg 2026-08-09).
      const currency = artifactCurrency(meta.rarity);
      let pricePerUnit;
      if (currency === 'gold') {
        pricePerUnit = Math.floor(rawPrice);
        if (!(pricePerUnit >= MIN_PRICE_GOLD) || pricePerUnit > MAX_PRICE_GOLD) {
          return res.status(400).json({ error: 'invalid_price_gold', min: MIN_PRICE_GOLD, max: MAX_PRICE_GOLD });
        }
      } else {
        pricePerUnit = +rawPrice.toFixed(4);
        if (!(pricePerUnit >= MIN_PRICE_TON) || pricePerUnit > MAX_PRICE_TON) {
          return res.status(400).json({ error: 'invalid_price', min: MIN_PRICE_TON, max: MAX_PRICE_TON });
        }
      }

      // Комиссия за выставление ЛЮБОГО артефакта — 1000 золота (сжигается в казну).
      const curGold = safeNum(Number(player.resources?.gold));
      if (curGold < ARTIFACT_LISTING_FEE_GOLD) {
        return res.status(400).json({ error: 'not_enough_gold_fee', need: ARTIFACT_LISTING_FEE_GOLD, have: Math.floor(curGold) });
      }
      const newRes = { ...(player.resources || {}) };
      newRes.gold = +(curGold - ARTIFACT_LISTING_FEE_GOLD).toFixed(1);

      const newInv = inv.filter((_, i) => i !== idx); // escrow: remove from owner
      db.updatePlayer(telegram_id, { artifactInventory: newInv, resources: newRes });
      creditSystem({ gold: ARTIFACT_LISTING_FEE_GOLD, source: 'item_market_list_fee' });
      const order = db.createItemOrder({ playerId: telegram_id, category: 'artifact', instanceId, meta, amount: 1, pricePerUnit, currency });
      sellCooldowns[telegram_id] = Date.now();
      return res.json({ ok: true, order: enrichOrder(order, telegram_id), feePaid: ARTIFACT_LISTING_FEE_GOLD });
    }

    // ── Stackable listing (TON) ──
    const pricePerUnit = +rawPrice.toFixed(4);
    if (!(pricePerUnit >= MIN_PRICE_TON) || pricePerUnit > MAX_PRICE_TON) {
      return res.status(400).json({ error: 'invalid_price', min: MIN_PRICE_TON, max: MAX_PRICE_TON });
    }
    const itemId = String(req.body?.itemId || '');
    const amount = Math.floor(safeNum(Number(req.body?.amount)));
    if (!itemId || !(amount >= 1) || amount > MAX_AMOUNT) return res.status(400).json({ error: 'invalid_amount', max: MAX_AMOUNT });
    const category = getStackableCategory(itemId);
    if (!category) return res.status(400).json({ error: 'item_not_tradable' });
    const have = safeNum(player.inventory?.[itemId]);
    if (have < amount) return res.status(400).json({ error: 'not_enough_items', have });
    const meta = stackableMeta(itemId);

    const newInventory = removeItems(player.inventory || {}, itemId, amount); // escrow
    if (!newInventory) return res.status(400).json({ error: 'not_enough_items' });
    db.updatePlayer(telegram_id, { inventory: newInventory });
    const order = db.createItemOrder({ playerId: telegram_id, category, itemId, meta, amount, pricePerUnit, currency: 'ton' });
    sellCooldowns[telegram_id] = Date.now();
    return res.json({ ok: true, order: enrichOrder(order, telegram_id) });
  } finally {
    playerLocks.delete(telegram_id);
  }
});

// ── POST /buy ────────────────────────────────────────────────────────────────
router.post('/buy', (req, res) => {
  if (!requireEnabled(req, res)) return;
  const telegram_id = getAuthTelegramId(req);
  const buyer = db.getPlayer(telegram_id);
  if (!buyer) return res.status(404).json({ error: 'player_not_found' });
  if (assertNotDemo(buyer, res)) return;
  if (isMarketBanned(telegram_id)) return res.status(403).json({ error: 'market_ban', message: MARKET_BAN_ERROR });
  // ❄️ Зима: «холодное» королевство заморожено — рынок закрыт до подкидывания яиц.
  if (isWinterFrozen(buyer, db.getPlayerBuildings(telegram_id))) {
    return res.status(403).json({ error: 'winter_frozen', message: '❄️ Королевство заморожено. Подкинь яйца Василиска в очаг, чтобы открыть рынок.' });
  }

  const orderId = Number(req.body?.orderId);
  const reqAmount = req.body?.amount != null ? Math.floor(safeNum(Number(req.body.amount))) : null;
  if (!Number.isFinite(orderId)) return res.status(400).json({ error: 'invalid_order' });

  if (orderLocks.has(orderId)) return res.status(409).json({ error: 'order_busy' });
  orderLocks.add(orderId);
  try {
    const order = db.getOrder(orderId);
    if (!order || order.kind !== 'item' || order.status !== 'active') return res.status(404).json({ error: 'order_unavailable' });
    if (order.playerId === telegram_id) return res.status(400).json({ error: 'cannot_buy_own' });

    const amount = order.category === 'artifact' ? 1 : (reqAmount && reqAmount > 0 ? Math.min(reqAmount, order.amount) : order.amount);
    if (amount < 1 || amount > order.amount) return res.status(400).json({ error: 'invalid_amount' });

    const currency = orderCurrency(order);

    // ── Gold-denominated purchase (артефакты ниже эпического, Oleg 2026-08-09) ──
    if (currency === 'gold') {
      const totalCost = Math.round(order.pricePerUnit * amount);
      const buyerGold = safeNum(Number(buyer.resources?.gold));
      if (buyerGold < totalCost) {
        return res.status(400).json({ error: 'insufficient_gold', need: totalCost, have: Math.floor(buyerGold) });
      }
      // Минимум 1 золота продавцу: при цене 1 голд floor(0.9)=0, продавец получал 0 (баг 13.12).
      const goldForSeller = Math.max(1, Math.floor(totalCost * (1 - COMMISSION)));
      const houseCut = totalCost - goldForSeller;

      // 1) Debit buyer gold + deliver artifact
      const buyerRes = { ...(buyer.resources || {}) };
      buyerRes.gold = +(buyerGold - totalCost).toFixed(1);
      const inst = { instanceId: order.instanceId, kind: order.meta?.kind, acquiredAt: Math.floor(Date.now() / 1000), source: 'market' };
      db.updatePlayer(telegram_id, {
        resources: buyerRes,
        artifactInventory: [...(buyer.artifactInventory || []), inst],
      });

      // 2) Credit seller gold (90%)
      const seller = db.getOrCreatePlayer(order.playerId);
      const sellerRes = { ...(seller.resources || {}) };
      sellerRes.gold = +(safeNum(Number(sellerRes.gold)) + goldForSeller).toFixed(1);
      db.updatePlayer(order.playerId, { resources: sellerRes });
      notifyPlayerMarketSale(order.playerId, `💰 Твой артефакт на рынке продан: <b>${order.meta?.name || 'артефакт'}</b>.\nЗачислено <b>${goldForSeller} 🪙 золота</b> на баланс.`);

      // 3) House commission → system treasury (gold sink)
      if (houseCut > 0) creditSystem({ gold: houseCut, source: `item_market_fill_gold #${orderId}` });

      // 4) Close order (single-unit artifact)
      db.updateOrder(orderId, { status: 'filled', amount: 0, filledAt: Math.floor(Date.now() / 1000) });
      return res.json({ ok: true, bought: amount, totalCost, currency: 'gold', goldForSeller, commission: houseCut });
    }

    const totalCost = +(order.pricePerUnit * amount).toFixed(4);
    // Olegka 2026-09-20: компенсационный (игровой) TON — buyer.lockedTons — НЕЛЬЗЯ
    // тратить на выкуп артефактов/предметов на рынке. Разрешено только на прокачки
    // героев, ускорения зданий и улучшения прокачек. Оплата рынка — ТОЛЬКО реальным
    // (не компенсационным) TON = tons - lockedTons.
    const lockedTon = Math.max(0, safeNum(Number(buyer.lockedTons)));
    const spendableTon = Math.max(0, +(safeNum(buyer.tons) - lockedTon).toFixed(4));
    if (spendableTon < totalCost) {
      return res.status(400).json({ error: 'insufficient_tons', code: 'COMP_TON_NOT_ALLOWED', need: totalCost, have: spendableTon });
    }

    // 1%-сбор площадки в казну игры сверх комиссии (Oleg 2026-08-24) — с выручки продавца.
    const platformFee = takePlatformFeeTon(totalCost, `item_market_fill #${orderId}`);
    const tonForSeller = Math.max(0, +(totalCost * (1 - COMMISSION) - platformFee).toFixed(4));
    const houseCut = +(totalCost * COMMISSION).toFixed(4);

    // 1) Debit buyer + deliver item
    const buyerUpdates = {
      tons: Math.max(0, +(safeNum(buyer.tons) - totalCost).toFixed(4)),
      walletHistory: addSpendEntry(buyer, { type: 'item_market_buy', amount: totalCost, note: order.category === 'artifact' ? (order.meta?.name || 'artifact') : `${amount}× ${order.meta?.name || order.itemId}` }),
    };
    if (order.category === 'artifact') {
      const inst = { instanceId: order.instanceId, kind: order.meta?.kind, acquiredAt: Math.floor(Date.now() / 1000), source: 'market' };
      buyerUpdates.artifactInventory = [...(buyer.artifactInventory || []), inst];
    } else {
      // Owner/Olegka 2026-08-10: свитки ускорения/купола больше НЕ живут в
      // инвентаре — они складываются в пулы (⚡ speedupTimeSec / 🛡️ domeTimeSec),
      // как в packs.js/shop.js. Старые лоты, выставленные ДО перехода на пулы,
      // при покупке оседали в инвентаре и были невидимы/неприменимы. Теперь
      // купленный буст/купол сразу идёт в соответствующий пул. Прочее (если
      // вдруг появится) — обычным стеком в инвентарь.
      const cfg = getItemConfig(order.itemId);
      const poolSec = (cfg && cfg.seconds > 0) ? cfg.seconds * amount : 0;
      if (poolSec > 0 && cfg.type === 'boost') {
        buyerUpdates.speedupTimeSec = Math.floor(safeNum(buyer.speedupTimeSec) + poolSec);
      } else if (poolSec > 0 && cfg.type === 'dome') {
        buyerUpdates.domeTimeSec = Math.floor(safeNum(buyer.domeTimeSec) + poolSec);
      } else {
        buyerUpdates.inventory = addItems(buyer.inventory || {}, order.itemId, amount);
      }
    }
    db.updatePlayer(telegram_id, buyerUpdates);

    // 2) Credit seller (90%)
    const seller = db.getOrCreatePlayer(order.playerId);
    const sellerWh = [
      ...(seller.walletHistory || []),
      { type: 'item_market_sell', amount: tonForSeller, note: order.category === 'artifact' ? `Sold ${order.meta?.name || 'artifact'}` : `Sold ${amount}× ${order.meta?.name || order.itemId}`, timestamp: Math.floor(Date.now() / 1000), status: 'completed' },
    ];
    db.updatePlayer(order.playerId, {
      tons: +(safeNum(seller.tons) + tonForSeller).toFixed(4),
      marketTonEarned: +((seller.marketTonEarned || 0) + tonForSeller).toFixed(4),
      walletHistory: sellerWh,
    });
    const soldLabel = order.category === 'artifact'
      ? (order.meta?.name || 'артефакт')
      : `${amount}× ${order.meta?.name || order.itemId}`;
    notifyPlayerMarketSale(order.playerId, `💰 Твой предмет на рынке продан: <b>${soldLabel}</b>.\nЗачислено <b>${tonForSeller} GRAM</b> на баланс.`);

    // 3) House commission → system treasury (TON)
    if (houseCut > 0) creditSystem({ tons: houseCut, source: `item_market_fill #${orderId}` });

    // 4) Update / close order.
    // Артефакт — уникальный экземпляр (один instanceId). Даже если ордер по какой-то
    // причине пришёл с раздутым amount (form-draft мусор/манипуляция — см. дюп-лот
    // #215819 22.09.2026), продать его можно РОВНО ОДИН раз: иначе один и тот же
    // instanceId выдаётся тысячи раз = бесконечный дюп легендарного артефакта.
    // Поэтому артефакт-ордер закрываем безусловно после первой покупки.
    const remaining = order.category === 'artifact' ? 0 : (order.amount - amount);
    if (remaining <= 0) {
      db.updateOrder(orderId, { status: 'filled', amount: 0, filledAt: Math.floor(Date.now() / 1000) });
    } else {
      db.updateOrder(orderId, { amount: remaining });
    }

    return res.json({ ok: true, bought: amount, totalCost, tonForSeller, commission: houseCut });
  } finally {
    orderLocks.delete(orderId);
  }
});

// ── POST /cancel ─────────────────────────────────────────────────────────────
router.post('/cancel', (req, res) => {
  if (!requireEnabled(req, res)) return;
  const telegram_id = getAuthTelegramId(req);
  const player = db.getPlayer(telegram_id);
  if (!player) return res.status(404).json({ error: 'player_not_found' });

  const orderId = Number(req.body?.orderId);
  if (!Number.isFinite(orderId)) return res.status(400).json({ error: 'invalid_order' });

  if (orderLocks.has(orderId)) return res.status(409).json({ error: 'order_busy' });
  orderLocks.add(orderId);
  try {
    const order = db.getOrder(orderId);
    if (!order || order.kind !== 'item' || order.status !== 'active') return res.status(404).json({ error: 'order_unavailable' });
    if (order.playerId !== telegram_id) return res.status(403).json({ error: 'not_owner' });

    // Refund the escrowed item back to the seller.
    const fresh = db.getPlayer(telegram_id);
    if (order.category === 'artifact') {
      const inst = { instanceId: order.instanceId, kind: order.meta?.kind, acquiredAt: Math.floor(Date.now() / 1000), source: 'market_return' };
      db.updatePlayer(telegram_id, { artifactInventory: [...(fresh.artifactInventory || []), inst] });
    } else {
      db.updatePlayer(telegram_id, { inventory: addItems(fresh.inventory || {}, order.itemId, order.amount) });
    }
    db.updateOrder(orderId, { status: 'cancelled', cancelledAt: Math.floor(Date.now() / 1000), cancelReason: 'manual' });
    return res.json({ ok: true });
  } finally {
    orderLocks.delete(orderId);
  }
});

export default router;
