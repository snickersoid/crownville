import { ITEM_CONFIG, addItems } from './items.js';
import { addSpendEntry } from './wallet-history.js';
import { creditSystem } from './system-treasury.js';
import { goldCostForTon } from './gold-pricing.js';

const SHOP_CATALOG = {
  // ─── Ускорения (speed-up) — единый почасовой SKU ───
  // Owner 2026-08-07 (Oleg): в магазине оставлено ТОЛЬКО одно почасовое
  // ускорение. Owner 2026-08-18 (Olegka): «оставим только цену за час — купол
  // 1000 голды/час хоть 100 часов, и то же самое с ускорениями». Т.е. ускорение
  // теперь ПОЛНОСТЬЮ как купол: 1000 голды = 1 час. Owner 2026-08-21 (Olegka):
  // «убрать лимит на покупку ускорителей» — недельный лимит 100 ч снят
  // (unlimited: true), можно брать сколько угодно часов. Пополняет
  // универсальный пул времени ускорений (speedupTimeSec) напрямую.
  speedup_1h: { price: { gold: 500 }, category: 'boosts', poolGrant: { speedupTimeSec: 3600 }, unlimited: true },

  // ─── Купола (dome) — единый почасовой SKU ───
  // Owner 2026-08-07 (Oleg): в магазине оставлен ТОЛЬКО один почасовой купол.
  // 1000 голды = 1 час, можно купить хоть 100 часов за раз. Пополняет пул
  // времени купола (domeTimeSec). Правило активации (12ч макс + 12ч кулдаун,
  // см. server/bots.js) не меняется — это лишь запас времени в пуле.
  dome_1h: { price: { gold: 500 }, category: 'domes', poolGrant: { domeTimeSec: 3600 } },

  // ─── Resource bundles (calibrated to market: 1 TON ≈ 100 gold, +30% shop bonus) ───
  // Owner (Olegka) 2026-08-22: «опусти цены в магазине на всё в 2 раза» — все
  // TON-ценники поделены пополам.
  bundle_small:  { price: { tons: 1.5 },  category: 'resources', grant: { gold: 500, food: 4000, wood: 3000, ore: 2000 } },
  bundle_medium: { price: { tons: 5 },    category: 'resources', grant: { gold: 2000, food: 15000, wood: 10000, ore: 7000 } },
  bundle_large:  { price: { tons: 12.5 }, category: 'resources', grant: { gold: 6000, food: 40000, wood: 28000, ore: 18000 } },
  bundle_xl:     { price: { tons: 25 },   category: 'resources', grant: { gold: 15000, food: 100000, wood: 65000, ore: 45000 } },
  bundle_gold:   { price: { tons: 1.5 },   category: 'resources', grant: { gold: 500 } },
  bundle_food:   { price: { tons: 1 },   category: 'resources', grant: { food: 3000 } },
  bundle_wood:   { price: { tons: 1 },   category: 'resources', grant: { wood: 3000 } },
  bundle_ore:    { price: { tons: 1.25 }, category: 'resources', grant: { ore: 2500 } },

  // ─── Тарифы (×2 production) ───
  // Owner (Olegka) 2026-08-22: цены ×½ + повторная покупка разрешена (repeatable),
  // тариф стэкается/продлевается; «один раз на аккаунт» снято.
  tariff_30d: { price: { tons: 2.5 }, category: 'tariffs', tariff: { days: 30, multiplier: 2 }, repeatable: true },
  tariff_60d: { price: { tons: 4.5 }, category: 'tariffs', tariff: { days: 60, multiplier: 2 }, repeatable: true },
  tariff_90d: { price: { tons: 6 },   category: 'tariffs', tariff: { days: 90, multiplier: 2 }, repeatable: true },
};

// ─── Недельный лимит на почасовые купола / ускорения (Oleg 2026-08-07) ───
// Игрок сам выставляет количество часов, но суммарно не больше 100 часов
// в неделю на КАЖДЫЙ почасовой SKU (dome_1h / speedup_1h). Окно скользящее:
// отсчёт 7 дней идёт от первой покупки в новом окне и затем сбрасывается.
const WEEKLY_HOUR_CAP = 100;
const WEEK_SEC = 7 * 86400;

// Читает недельную статистику без мутации (для каталога/GET). Если окно
// истекло — считаем лимит полностью свободным.
function getWeeklyHourInfo(player, itemId) {
  const now = Math.floor(Date.now() / 1000);
  const rec = player?.weeklyHourlyBuys?.[itemId];
  let weekStart = rec?.weekStart || 0;
  let used = rec?.hours || 0;
  if (!weekStart || now - weekStart >= WEEK_SEC) {
    weekStart = 0;
    used = 0;
  }
  return { cap: WEEKLY_HOUR_CAP, used, remaining: Math.max(0, WEEKLY_HOUR_CAP - used), weekStart };
}

export function getShopCatalog(player = null) {
  const catalog = [];
  const purchasedTariffs = player?.purchasedTariffs || {};
  for (const [itemId, shop] of Object.entries(SHOP_CATALOG)) {
    const cfg = ITEM_CONFIG[itemId];
    // Безлим-SKU (ускорения) недельного лимита не имеют — weekly = null,
    // чтобы клиент не рисовал строку «Осталось на неделю».
    const weekly = (shop.poolGrant && !shop.unlimited) ? getWeeklyHourInfo(player, itemId) : null;
    catalog.push({
      itemId,
      name: cfg?.name || shop.grant ? getResourceBundleName(itemId) : itemId,
      icon: cfg?.icon || (shop.tariff ? '🎟️' : '📦'),
      description: cfg?.description || getResourceBundleDesc(shop),
      category: shop.category,
      price: shop.price,
      grant: shop.grant || null,
      grantItems: shop.grantItems || null,
      tariff: shop.tariff || null,
      poolGrant: shop.poolGrant || null,
      unlimited: !!shop.unlimited,
      weeklyCap: weekly ? weekly.cap : null,
      weeklyUsed: weekly ? weekly.used : null,
      weeklyRemaining: weekly ? weekly.remaining : null,
      oneTimePerUser: !!shop.oneTimePerUser,
      repeatable: !!shop.repeatable,
      purchased: shop.oneTimePerUser ? !!purchasedTariffs[itemId] : false,
      purchasedAt: purchasedTariffs[itemId] || null,
    });
  }
  return catalog;
}

function getResourceBundleName(id) {
  const names = {
    bundle_small: 'Small Resource Bundle',
    bundle_medium: 'Medium Resource Bundle',
    bundle_large: 'Large Resource Bundle',
    bundle_gold: 'Gold Pack',
    bundle_food: 'Food Pack',
    bundle_wood: 'Wood Pack',
    bundle_ore: 'Ore Pack',
  };
  return names[id] || id;
}

function getResourceBundleDesc(shop) {
  if (!shop.grant) return '';
  return Object.entries(shop.grant)
    .map(([r, v]) => `${r}: ${v}`)
    .join(', ');
}

// Owner 2026-08-05 (#5): speed-up & dome scrolls are no longer given as items —
// buying them credits the player's TIME POOLS directly. Everything else (parts,
// tickets, production boosts) still goes to the inventory as before.
const DOME_ACTIVATION_SEC = 6 * 3600; // one dome scroll == one 6h activation
function grantOrPool(updates, player, itemId, count) {
  const cfg = ITEM_CONFIG[itemId];
  if (cfg && cfg.type === 'boost' && cfg.subtype !== 'production' && cfg.seconds > 0) {
    const next = Math.floor((updates.speedupTimeSec ?? player.speedupTimeSec ?? 0) + cfg.seconds * count);
    updates.speedupTimeSec = next; player.speedupTimeSec = next;
    return;
  }
  if (cfg && cfg.type === 'dome') {
    const next = Math.floor((updates.domeTimeSec ?? player.domeTimeSec ?? 0) + DOME_ACTIVATION_SEC * count);
    updates.domeTimeSec = next; player.domeTimeSec = next;
    return;
  }
  const inv = updates.inventory || { ...(player.inventory || {}) };
  updates.inventory = addItems(inv, itemId, count);
  player.inventory = updates.inventory;
}

export function buyShopItem(player, itemId, quantity = 1, payWith = 'ton') {
  const shop = SHOP_CATALOG[itemId];
  if (!shop) return { error: 'Item not found' };
  // Безлим-SKU (ускорения) — можно брать хоть тысячи часов за раз; остальным
  // прежний потолок 100 за одну покупку.
  const maxPerBuy = shop.unlimited ? 1000000 : 100;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > maxPerBuy) return { error: 'Invalid quantity' };

  // Недельный лимит для почасовых куполов/ускорений (Oleg 2026-08-07):
  // не более 100 часов в неделю на каждый SKU. quantity == часы.
  // Безлим-SKU (ускорения, Oleg 2026-08-10) этот лимит не касается.
  let weeklyRecordUpdate = null;
  if (shop.poolGrant && !shop.unlimited) {
    const info = getWeeklyHourInfo(player, itemId);
    if (info.used + quantity > WEEKLY_HOUR_CAP) {
      return {
        error: 'Weekly limit reached',
        weeklyCap: WEEKLY_HOUR_CAP,
        weeklyUsed: info.used,
        weeklyRemaining: info.remaining,
      };
    }
    const now = Math.floor(Date.now() / 1000);
    weeklyRecordUpdate = {
      weekStart: info.weekStart || now,
      hours: info.used + quantity,
    };
  }

  // Тарифы — строго по 1 шт за раз. Повторная покупка разрешена, если у SKU
  // стоит repeatable (Olegka 2026-08-22); тариф продлевается/стэкается ниже.
  if (shop.tariff || shop.oneTimePerUser) {
    if (quantity !== 1) return { error: 'Tariff can only be bought once at a time' };
    if (!shop.repeatable && player.purchasedTariffs?.[itemId]) {
      return { error: 'Tariff already purchased', alreadyPurchased: true };
    }
  }

  const totalPrice = {};
  for (const [currency, amount] of Object.entries(shop.price)) {
    totalPrice[currency] = +(amount * quantity).toFixed(2);
  }

  // Оплата ГОЛДОМ вместо TON (Olegka 2026-08-22): любой TON-ценник можно оплатить
  // золотом по текущему курсу (gold-pricing.js). Сам TON-ценник не меняется.
  const payGold = payWith === 'gold' && totalPrice.tons > 0;
  const tonGoldCost = payGold ? goldCostForTon(totalPrice.tons) : 0;

  const RES_KEYS = ['gold', 'food', 'wood', 'ore'];
  for (const rk of RES_KEYS) {
    if (totalPrice[rk] && (player.resources?.[rk] || 0) < totalPrice[rk]) {
      return { error: `Not enough ${rk}`, need: totalPrice[rk], have: player.resources?.[rk] || 0 };
    }
  }
  if (payGold) {
    const goldNeeded = (totalPrice.gold || 0) + tonGoldCost;
    if ((player.resources?.gold || 0) < goldNeeded) {
      return { error: 'Not enough gold', need: goldNeeded, have: player.resources?.gold || 0 };
    }
  } else if (totalPrice.tons) {
    // Olegka 2026-09-20: компенсационным TON (lockedTons) магазин не оплатить — только реальным
    // (иначе куплённый предмет можно перепродать на рынке за выводимый TON). Разрешено
    // тратить бронь лишь на прокачки героев, ускорения зданий, улучшения прокачек.
    const _locked = Math.max(0, Number(player.lockedTons) || 0);
    const _spend = Math.max(0, +(((player.tons || 0) - _locked)).toFixed(4));
    if (_spend < totalPrice.tons) {
      return { error: 'Not enough GRAM', code: 'COMP_TON_NOT_ALLOWED', need: totalPrice.tons, have: _spend };
    }
  }

  const updates = {};
  const hasResourceCost = RES_KEYS.some(rk => totalPrice[rk]) || (payGold && tonGoldCost > 0);
  if (hasResourceCost) {
    const newRes = { ...player.resources };
    for (const rk of RES_KEYS) {
      if (totalPrice[rk]) {
        newRes[rk] = +((newRes[rk] || 0) - totalPrice[rk]).toFixed(1);
      }
    }
    if (payGold) newRes.gold = +((newRes.gold || 0) - tonGoldCost).toFixed(1);
    updates.resources = newRes;
    player.resources = newRes;
  }
  if (totalPrice.tons && !payGold) {
    updates.tons = Math.max(0, +((player.tons || 0) - totalPrice.tons).toFixed(2));
    player.tons = updates.tons;
    const cfg = ITEM_CONFIG[itemId];
    updates.walletHistory = addSpendEntry(player, { type: 'shop_buy', amount: totalPrice.tons, note: `${quantity > 1 ? quantity + 'x ' : ''}${cfg?.name || itemId}` });
  }

  if (shop.tariff) {
    // Тариф: продлеваем productionBoost на N дней (стэкается с активным),
    // отмечаем покупку как уже совершённую, чтобы заблокировать повторную.
    const now = Math.floor(Date.now() / 1000);
    const durationSec = shop.tariff.days * 86400;
    const mult = shop.tariff.multiplier || 2;
    const current = player.productionBoost;
    let newBoost;
    if (current && current.expiresAt > now) {
      newBoost = {
        multiplier: Math.max(current.multiplier || 1, mult),
        expiresAt: current.expiresAt + durationSec,
      };
    } else {
      newBoost = { multiplier: mult, expiresAt: now + durationSec };
    }
    updates.productionBoost = newBoost;
    player.productionBoost = newBoost;

    const purchasedTariffs = { ...(player.purchasedTariffs || {}) };
    purchasedTariffs[itemId] = now;
    updates.purchasedTariffs = purchasedTariffs;
    player.purchasedTariffs = purchasedTariffs;
  } else if (shop.grant) {
    const res = updates.resources || { ...player.resources };
    for (const [r, v] of Object.entries(shop.grant)) {
      res[r] = +((res[r] || 0) + v * quantity).toFixed(1);
    }
    updates.resources = res;
    player.resources = res;
  } else if (shop.grantItems) {
    // dome packs (dome_pack_2 → 2× dome_12h) and any bundle: speed-up/dome
    // scrolls are credited to the time pools; other items go to inventory.
    for (const [childId, count] of Object.entries(shop.grantItems)) {
      grantOrPool(updates, player, childId, count * quantity);
    }
  } else if (shop.poolGrant) {
    // Per-hour speed-up / dome SKUs (Oleg 2026-08-07): credit N seconds ×
    // quantity straight into the given time pool (speedupTimeSec / domeTimeSec).
    for (const [pool, secPerUnit] of Object.entries(shop.poolGrant)) {
      const next = Math.floor((updates[pool] ?? player[pool] ?? 0) + secPerUnit * quantity);
      updates[pool] = next;
      player[pool] = next;
    }
    if (weeklyRecordUpdate) {
      const weeklyHourlyBuys = { ...(player.weeklyHourlyBuys || {}) };
      weeklyHourlyBuys[itemId] = weeklyRecordUpdate;
      updates.weeklyHourlyBuys = weeklyHourlyBuys;
      player.weeklyHourlyBuys = weeklyHourlyBuys;
    }
  } else {
    grantOrPool(updates, player, itemId, quantity);
  }

  const shopCredit = {};
  const RES_KEYS_CREDIT = ['gold', 'food', 'wood', 'ore'];
  for (const rk of RES_KEYS_CREDIT) {
    if (totalPrice[rk]) shopCredit[rk] = totalPrice[rk];
  }
  if (payGold) shopCredit.gold = (shopCredit.gold || 0) + tonGoldCost;
  if (totalPrice.tons && !payGold) shopCredit.tons = totalPrice.tons;
  creditSystem({ ...shopCredit, source: `shop_buy ${quantity > 1 ? quantity + 'x ' : ''}${itemId}${payGold ? ' (gold)' : ''}` });

  return { success: true, updates, totalPrice, goldPaid: payGold ? tonGoldCost : 0 };
}

export { SHOP_CATALOG };
