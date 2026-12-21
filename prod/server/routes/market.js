import { Router } from 'express';
import db from '../db.js';
import { SYSTEM_PLAYER_ID, isSystemPlayer } from '../system-market.js';
import { addSpendEntry } from '../wallet-history.js';
import { getResearchBonuses } from '../research.js';
import { getHeroBonuses, getPlayerHeroBonuses } from '../heroes.js';
import { getClanBonuses } from '../clan-research.js';
import { onMMOrderFilled, getTreasuryBuyoutPublic } from '../mm-engine.js';
import { creditSystem, takePlatformFeeTon } from '../system-treasury.js';
import { applyKingCommission } from '../king.js';
import { notifyPlayer, notifyPlayerMarketSale, notifyPlayerLotSale, notifyPlayerEggSale } from '../notify.js';
import { canReceive as economyCanReceive, isEconomyCapEnabled, isEconomyCapHard, checkEmissionCap } from '../economy-cap.js';
import { assertNotDemo } from '../demo.js';
import { isFrozen as isWinterFrozen } from '../winter.js';
import { getSimFeed, getSimSummary, isSimPair, getBinaryFeed } from '../mm-market-sim.js';
import { priceBandViolation, recordCancel, spoofCooldownLeft, GOLD_TON_HARD_FLOOR } from '../market-guard.js';
import { isMarketTributeBanned } from '../walkers.js';
import { isMarketBanned, MARKET_BAN_ERROR } from '../market-ban.js';

const router = Router();

function getAuthTelegramId(req) {
  return req.telegramId || null;
}

// Оброк Стены (Олег 2026-08-25): кто не заплатил оброк Стене, тот лишён права
// торговать на Рынке весь следующий сезон. Возвращает true и уже отправляет
// ответ, если игроку сейчас нельзя торговать.
function tributeMarketBlocked(telegram_id, res) {
  if (isMarketBanned(telegram_id)) {
    res.status(403).json({ error: MARKET_BAN_ERROR, code: 'market_ban' });
    return true;
  }
  try {
    if (isMarketTributeBanned(telegram_id)) {
      res.status(403).json({
        error: '❄️ Ходоки закрыли тебе Рынок: не уплачен оброк Стене. Торговля вернётся в следующем сезоне.',
        code: 'wall_tribute_market_ban',
      });
      return true;
    }
  } catch { /* fail-open: не мешаем торговле при сбое проверки */ }
  return false;
}

// GET /api/market/treasury-buyout — остаток голда казны на откуп (баннер титульной).
router.get('/treasury-buyout', (req, res) => {
  res.json(getTreasuryBuyoutPublic());
});

// GET /api/market/pricefeed[?pair=wood_gold&tf=5]
// Живой ценовой фид от 100 MM (Olegka 2026-08-20) — питает график Бинарки.
// Без pair → сводка по всем парам (+ chartsReady/mmCount для клиента).
// С pair → свечи по выбранному таймфрейму.
router.get('/pricefeed', (req, res) => {
  const pair = req.query.pair;
  if (pair) {
    if (!isSimPair(pair)) return res.status(400).json({ error: 'Invalid sim pair' });
    // Бинарка (Olegka 2026-09-02): свой «от балды» фид, отвязанный от рынка — просто
    // случайное блуждание в рамках наших цен. ?binary=1 → отдаём его вместо рыночного.
    const wantBinary = req.query.binary === '1' || req.query.binary === 'true';
    const feed = wantBinary ? getBinaryFeed(pair, req.query.tf) : getSimFeed(pair, req.query.tf);
    if (!feed) return res.status(503).json({ error: 'Feed not ready' });
    return res.json(feed);
  }
  res.json(getSimSummary());
});

// ❄️ Зима (Олег 2026-08-17): «холодное» королевство (очаг не оплачен яйцами)
// заморожено — рынок закрыт до подкидывания яиц в очаг. Возвращает true и
// отвечает 403, если торговать сейчас нельзя.
//
// Олег 2026-08-23: зимой рынок открыт ТОЛЬКО для яиц Василиска — «холодное»
// королевство должно иметь возможность купить/продать яйца, чтобы разжечь
// очаг. Все остальные пары по-прежнему закрыты у замороженного королевства.
function winterBlocked(telegramId, res, pair = null) {
  const player = db.getPlayer(telegramId);
  if (!player) return false;
  if (isEggPair(pair)) return false; // зимний рынок яиц всегда открыт
  if (isWinterFrozen(player, db.getPlayerBuildings(telegramId))) {
    res.status(403).json({ error: '❄️ Зима: королевство заморожено, рынок закрыт. Подкинь яйца Василиска в очаг (или воткни Копьё), чтобы открыть рынок. Яйца покупать и продавать можно.', code: 'winter_frozen' });
    return true;
  }
  return false;
}

const VALID_PAIRS = ['food_gold', 'wood_gold', 'ore_gold', 'gold_ton', 'eggs_ton', 'eggs_gold'];
const MIN_LOT = 100;

// Яйца Василиска (Olegka 2026-08-18): P2P-торговля яйцами со Склада за TON и за
// голд с ЖЁСТКИМ флором. Голд-флор опущен Olegka 2026-08-18 с 3500 до 1499
// голд/яйцо. Ниже флора нельзя ни выставить лот на продажу, ни разместить заявку
// на покупку. Баланс яиц лежит в player.basiliskEggs (Склад → «Драгоценности»).
//
// Olegka 2026-08-20: подняли TON-флор 0.00035 → 0.0038 (реализация анализа
// egg-рынка). Olegka 2026-08-21: вернули флор 0.0038 → 0.00035 — на реальном
// рынке яйца торгуются по ~0.00035 TON, а флор 0.0038 не давал выставить лот по
// рыночной цене (UI писал «Флор 0.0038», хотя сделки идут по 0.00035).
const EGG_FLOOR = { eggs_ton: 0.000002, eggs_gold: 1 }; // EGGPRICE-1212, Олег 13.12.2026 (было 0.000175 / 750)
// ПОТОЛОК цены яиц (Olegka 2026-09-21, пересланный скрин «что это за неадекватные
// цены на яйца в Р2Р?»). Яичные пары исключены из анти-манип. бэнд-гарда
// (market-guard: BAND_PAIRS без eggs_*), а верхний ценовой коридор для всех пар
// Олег отпустил 2026-08-29 → у яиц оставался ТОЛЬКО нижний флор, потолка не было.
// Итог: люди выставляли лоты по ~5.5 GRAM/яйцо (≈15 000× флора 0.00035 и ≈3000×
// справедливой ~0.0018 GRAM) — книга яиц засорялась абсурдными «неадекватными»
// ценами. Ставим щедрый потолок ≈×10 справедливой цены: продать заметно дороже
// рынка можно, но не в тысячи раз. Справедливая GRAM-цена ≈ 1499 голд × ~1.2e-6
// GRAM/голд ≈ 0.0018 → потолок 0.02 GRAM/яйцо. Голд-пара: ×10 флора = 14 990.
const EGG_CEIL = { eggs_ton: 0.02, eggs_gold: 14990 };
const EGG_MIN_LOT = 10; // яйца дефицитнее ресурсов — минимальный лот меньше
// Oleg 2026-08-18: торговать яйцами Василиска можно только с Рынком 5 уровня.
const EGG_MIN_MARKET_LEVEL = 5;
function isEggPair(pair) { return pair === 'eggs_ton' || pair === 'eggs_gold'; }
function eggFloorError(pair) {
  const unit = pair === 'eggs_ton' ? 'GRAM' : 'голд';
  return `Флор яиц: минимум ${EGG_FLOOR[pair]} ${unit} за яйцо`;
}
function eggCeilError(pair) {
  const unit = pair === 'eggs_ton' ? 'GRAM' : 'голд';
  return `Потолок цены яиц: максимум ${EGG_CEIL[pair]} ${unit} за яйцо`;
}
const CANCEL_FEE_TON = 0.1;
// Олег 12.12.2026: продажа голды за GRAM (P2P, пара gold_ton) — 1 GRAM РАЗОВО: заплатил один раз,
// дальше лоты выставляются без платы. При снятии лота не возвращается.
const GOLD_LIST_FEE_TON = Number.isFinite(Number(process.env.MARKET_GOLD_LIST_FEE)) && process.env.MARKET_GOLD_LIST_FEE ? Number(process.env.MARKET_GOLD_LIST_FEE) : 1;
// Уже платил: флаг на игроке, а для заплативших до флага — запись market_list_fee в истории.
function goldListFeeDue(player) {
  if (player?.goldListFeePaidAt) return 0;
  if ((player?.walletHistory || []).some((e) => e.type === 'market_list_fee')) return 0;
  return GOLD_LIST_FEE_TON;
}
// Gold-pay alternative for canceling gold_ton orders. 14.05.2026: players
// asked for a way to cancel without spending TON, so we offer a gold-only
// path priced punitively (≈3× the gold-equivalent of 0.1 TON at the
// current ~10K gold/TON market rate). TON path stays attractive for
// monetisation; gold path lets players get out of stuck orders without
// burning paid currency. Goes to system treasury, no king commission
// (king economy is TON-denominated).
const CANCEL_FEE_GOLD = Number(process.env.MARKET_CANCEL_GOLD_FEE) || 3000;

const orderLocks = new Set();
const playerLocks = new Set();
const MAX_ACTIVE_ORDERS = 10;
// Дрон 20.12.2026 (идея Дмитрия👑 @licmen78): бои дают «билеты» на рынок —
// число лотов на продажу зависит от побед ЗА СУТКИ (календарные, МСК), а не за
// всё время: 30 побед за сутки = 1 лот, потолок 10 лотов. Переопределяется через
// MARKET_WINS_PER_LOT / MARKET_MAX_LOTS_BY_WINS. Заявки на покупку (bid) не ограничиваются.
const WINS_PER_LOT = Number(process.env.MARKET_WINS_PER_LOT) || 30;
const MAX_LOTS_BY_WINS = Number(process.env.MARKET_MAX_LOTS_BY_WINS) || 10;
// Ключ суток (YYYY-MM-DD по МСК) — зеркалит mskDayKey в routes/battle.js.
function mskDayKey(tsSec) {
  return new Date((tsSec + 3 * 3600) * 1000).toISOString().slice(0, 10);
}
// Победы текущих суток (по battlesWonDayKey/battlesWonToday из routes/battle.js).
// Если поля ещё нет (старый игрок до первого боя сегодня) — считаем 0.
function getDailyWins(player) {
  if (!player) return 0;
  if (player.battlesWonDayKey !== mskDayKey(Math.floor(Date.now() / 1000))) return 0;
  return Number(player.battlesWonToday || 0);
}
function getMaxSellLots(player) {
  const wins = getDailyWins(player);
  return Math.max(0, Math.min(MAX_LOTS_BY_WINS, Math.floor(wins / WINS_PER_LOT)));
}
const MAX_LOT_AMOUNT = Number(process.env.MARKET_MAX_LOT) || 1_000_000_000; // Oleg 2026-08-16: max lot 1 млрд ресурсов
const MAX_LOT_HARD_CAP = 1_000_000_000; // жёсткий потолок: не больше 1 млрд на ордер даже с бонусом

function getMaxLotAmount(player) {
  const pct = player ? (getResearchBonuses(player.research).trade_volume_pct || 0) : 0;
  return Math.min(MAX_LOT_HARD_CAP, Math.floor(MAX_LOT_AMOUNT * (1 + pct / 100)));
}
const MIN_ACCOUNT_AGE_SEC = 3600;
const orderCooldowns = {};
const ORDER_COOLDOWN_SEC = 30;

function getMarketLevel(telegramId) {
  const buildings = db.getPlayerBuildings(telegramId);
  const market = buildings.find((b) => b.type === 'market');
  return market ? (market.level || 1) : 1;
}

// Гейт: торговля яйцами Василиска требует Рынок 5 уровня (Oleg 2026-08-18).
// Возвращает true и отдаёт 400, если пара — яйца, а рынок ниже 5.
function eggMarketLevelBlocked(telegramId, pair, res) {
  if (!isEggPair(pair)) return false;
  if (getMarketLevel(telegramId) < EGG_MIN_MARKET_LEVEL) {
    res.status(400).json({
      error: `Для продажи яиц Василиска нужен Рынок ${EGG_MIN_MARKET_LEVEL} уровня (покупать можно с любым)`,
      code: 'egg_market_level',
    });
    return true;
  }
  return false;
}

function getCommissionRate(telegramId) {
  const marketLevel = getMarketLevel(telegramId);
  const player = db.getPlayer(telegramId);
  const researchBonus = player ? (getResearchBonuses(player.research).market_commission_reduce || 0) / 100 : 0;
  const heroBonus = player ? (getPlayerHeroBonuses(player).market_commission_reduce || 0) / 100 : 0;
  const clanBonus = (getClanBonuses(telegramId).market_commission_reduce || 0) / 100;
  return Math.max(0.01, 0.10 - (marketLevel - 1) * 0.0125 - researchBonus - heroBonus - clanBonus);
}

// Обмен ресурсами анонимный: не раскрываем, кто у кого покупал/продавал.
// Возвращаем обезличенную метку для любого игрока-контрагента.
// Системный рынок ('🏛️ Market') подставляется отдельно на местах вызова.
function maskName(name) {
  return 'Аноним';
}

const PAIR_META = {
  food_gold: { sell: 'food', quote: 'gold', sellIcon: '🍖', quoteIcon: '🪙', sellName: 'Food' },
  wood_gold: { sell: 'wood', quote: 'gold', sellIcon: '🪵', quoteIcon: '🪙', sellName: 'Wood' },
  ore_gold:  { sell: 'ore',  quote: 'gold', sellIcon: '⛏️', quoteIcon: '🪙', sellName: 'Ore' },
  gold_ton:  { sell: 'gold', quote: 'ton',  sellIcon: '🪙', quoteIcon: '💎', sellName: 'Gold' },
  eggs_ton:  { sell: 'eggs', quote: 'ton',  sellIcon: '/assets/basilisk-egg.png', quoteIcon: '💎', sellName: 'Eggs' },
  eggs_gold: { sell: 'eggs', quote: 'gold', sellIcon: '/assets/basilisk-egg.png', quoteIcon: '🪙', sellName: 'Eggs' },
};

// Русские подписи ресурса для уведомлений покупателю (Дрон 2026-09-23).
// У яиц иконка в PAIR_META — путь к картинке, поэтому в тексте бота даём 🥚.
const BID_RES_LABEL = {
  food: '🍖 еды', wood: '🪵 дерева', ore: '⛏️ руды', gold: '🪙 золота', eggs: '🥚 яиц',
};

function getPairInfo(pair) {
  const meta = PAIR_META[pair];
  if (!meta) return null;
  return {
    sellResource: meta.sell,
    buyResource: meta.quote,
    quoteIsTon: meta.quote === 'ton',
    isEggs: meta.sell === 'eggs',
    isGoldTon: pair === 'gold_ton',
  };
}

// Баланс продаваемого ресурса: у яиц он в player.basiliskEggs, у остальных — в
// player.resources[sellResource].
function eggBalance(player) { return Math.floor(safeNum(Number(player?.basiliskEggs))); }

function safeNum(v) { return Number.isFinite(v) ? v : 0; }

// Компенсационные/бонусные ТОН (player.lockedTons — возвращённый пул) НЕ участвуют
// в рынке голды: покупать голд за ТОН можно только «живыми», не-бонусными ТОН
// (Olegka 2026-08-16). Инвариант 0<=lockedTons<=tons держит db.updatePlayer.
// Владелец (Olegka <ADMIN_TG_ID>, 2026-09-15 «60 тон которые начислил — дай тратить
// на покупку голд»): для ЕГО аккаунта бронь считается тратной ТОЛЬКО на покупку
// голда (эта пара gold_ton). Ни у кого больше бронь не разблокируется — общий
// анти-вывод остаётся. Вывод/банк по-прежнему проверяют свою бронь отдельно.
const GOLD_BUY_UNLOCK_OWNER_ID = '<ADMIN_TG_ID>';
function spendableTons(player) {
  const total = safeNum(Number(player?.tons));
  const locked = Math.max(0, safeNum(Number(player?.lockedTons)));
  if (String(player?.telegram_id ?? player?.id) === GOLD_BUY_UNLOCK_OWNER_ID) return Math.max(0, +total.toFixed(4));
  return Math.max(0, +(total - locked).toFixed(4));
}

function computeStats(orders) {
  if (!orders.length) return { totalListed: 0, orderCount: 0, floorPrice: 0, avgPrice10: 0, minPrice: 0, maxPrice: 0, medianPrice: 0, totalValue: 0, uniqueSellers: 0 };
  const sorted = [...orders].sort((a, b) => a.pricePerUnit - b.pricePerUnit);
  const cheapest = sorted.slice(0, 10);
  const avgPrice = cheapest.reduce((s, o) => s + o.pricePerUnit, 0) / cheapest.length;
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0 ? (sorted[mid - 1].pricePerUnit + sorted[mid].pricePerUnit) / 2 : sorted[mid].pricePerUnit;
  const sellers = new Set(orders.map(o => o.playerId));
  return {
    totalListed: orders.reduce((s, o) => s + o.amount, 0),
    orderCount: orders.length,
    floorPrice: +avgPrice.toFixed(7),
    avgPrice10: +avgPrice.toFixed(7),
    minPrice: +sorted[0].pricePerUnit.toFixed(7),
    maxPrice: +sorted[sorted.length - 1].pricePerUnit.toFixed(7),
    medianPrice: +median.toFixed(7),
    totalValue: +orders.reduce((s, o) => s + o.amount * o.pricePerUnit, 0).toFixed(4),
    uniqueSellers: sellers.size,
  };
}

function handleOrdersRequest(req, res) {
  const telegram_id = getAuthTelegramId(req);
  const params = req.method === 'POST' ? (req.body || {}) : req.query;
  const { pair, sort_by, sort_dir, limit, offset } = params;
  if (pair && !VALID_PAIRS.includes(pair)) {
    return res.status(400).json({ error: 'Invalid pair' });
  }

  let allOrders = db.getActiveOrders(pair || null).filter(o => !isSystemPlayer(o.playerId));
  const dir = sort_dir === 'desc' ? -1 : 1;

  switch (sort_by) {
    case 'amount':
      allOrders.sort((a, b) => dir * (a.amount - b.amount));
      break;
    case 'value':
      allOrders.sort((a, b) => dir * ((a.amount * a.pricePerUnit) - (b.amount * b.pricePerUnit)));
      break;
    case 'date':
      // Сортировка по свежести лота (Olegka 2026-08-21): asc = старые→новые,
      // desc = новые→старые.
      allOrders.sort((a, b) => dir * ((a.createdAt || 0) - (b.createdAt || 0)));
      break;
    case 'ppu':
    default:
      allOrders.sort((a, b) => dir * (a.pricePerUnit - b.pricePerUnit));
      break;
  }

  const enriched = allOrders.map((o) => ({
    ...o,
    own: telegram_id ? o.playerId === telegram_id : false,
    system: isSystemPlayer(o.playerId),
    sellerName: isSystemPlayer(o.playerId) ? '🏛️ Market' : maskName(db.getPlayer(o.playerId)?.username),
    totalPrice: +(o.amount * o.pricePerUnit).toFixed(4),
  }));

  const totalCount = enriched.length;
  const lim = Math.min(Math.max(parseInt(limit) || 10, 1), 50);
  const off = Math.max(parseInt(offset) || 0, 0);
  const paged = enriched.slice(off, off + lim);
  const hasMore = off + lim < totalCount;

  const allMyActive = telegram_id
    ? db.getPlayerOrders(telegram_id).filter((o) => o.status === 'active')
    : [];
  const myOrdersTotal = allMyActive.length;
  // 2026-05-24: return ALL my active orders (across all pairs), not just the
  // currently selected pair. Beluga complained that switching to "My orders"
  // on Food tab showed only 1 of her 3 orders (the other 2 were Wood and
  // Ore). The "(N)" badge counts all pairs, so the list should match.
  const myOrders = allMyActive.map((o) => ({
    ...o,
    own: true,
    side: o.side === 'buy' ? 'buy' : 'sell',
    totalPrice: +(o.amount * o.pricePerUnit).toFixed(4),
  }));

  // Buy orders (bids) for the selected pair — separate list so the sell-side
  // book, stats and myOrders count stay unchanged. Best bid (highest price)
  // first; enrichment mirrors the sell orders above.
  const buyOrdersRaw = db.getActiveBuyOrders(pair || null).filter(o => !isSystemPlayer(o.playerId));
  const buyOrders = buyOrdersRaw.map((o) => ({
    ...o,
    side: 'buy',
    own: telegram_id ? o.playerId === telegram_id : false,
    sellerName: maskName(db.getPlayer(o.playerId)?.username),
    totalPrice: +(o.amount * o.pricePerUnit).toFixed(4),
  }));

  const stats = {};
  if (pair) {
    stats[pair] = computeStats(enriched);
  } else {
    for (const p of VALID_PAIRS) {
      stats[p] = computeStats(enriched.filter((o) => o.pair === p));
    }
  }
  // Курс ММ (авторитетная mid-цена + коридор из mm-market-sim) — ЕДИНЫЙ фид, тот
  // же, что читают Биржа и AMM. Показываем «Курс ММ» на Рынке, чтобы игрок видел
  // ту же цену, что на Бирже; лоты — это офферы вокруг курса (продавцы всегда чуть
  // выше mid, живые могут и ниже — оттого «пол цены» ≠ курс). Единый anchor снимает
  // ощущение «цены не совпадают» (вопрос Олега 2026-08-27).
  try {
    const simSum = getSimSummary();
    for (const p of Object.keys(stats)) {
      const sp = simSum?.pairs?.[p];
      if (sp && sp.price > 0) {
        stats[p].mmPrice = sp.price;
        stats[p].mmBandMin = sp.band?.min ?? null;
        stats[p].mmBandMax = sp.band?.max ?? null;
      }
    }
  } catch (_) { /* фид необязателен — рынок работает и без курса */ }

  const marketLevel = telegram_id ? getMarketLevel(telegram_id) : 1;
  const commissionRate = telegram_id ? getCommissionRate(telegram_id) : 0.10;
  const player = telegram_id ? db.getPlayer(telegram_id) : null;
  const tradeVolumePct = player ? (getResearchBonuses(player.research).trade_volume_pct || 0) : 0;

  const goldListFee = goldListFeeDue(player);
  res.json({ orders: paged, buyOrders, myOrders, myOrdersTotal, stats, pairMeta: PAIR_META, totalCount, hasMore, commissionRate, marketLevel, tradeVolumePct, goldListFee });
}

router.get('/orders', handleOrdersRequest);
router.post('/orders', handleOrdersRequest);

// POST /api/market/create-order
router.post('/create-order', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const rawAmount = Number(req.body.amount);
  const rawPrice = Number(req.body.pricePerUnit);
  const pair = req.body.pair;

  if (!telegram_id || !pair) {
    return res.status(400).json({ error: 'telegram_id, pair required' });
  }
  if (winterBlocked(telegram_id, res, pair)) return;
  if (tributeMarketBlocked(telegram_id, res)) return;
  if (!Number.isFinite(rawAmount) || !Number.isFinite(rawPrice)) {
    return res.status(400).json({ error: 'amount and pricePerUnit must be numbers' });
  }
  const amount = Math.floor(rawAmount);
  const pricePerUnit = +(rawPrice.toFixed(7)); // owner 2026-08-05: allow min price 0.0000001 (7 decimals)
  if (!VALID_PAIRS.includes(pair)) {
    return res.status(400).json({ error: 'Invalid pair' });
  }
  // Olegka 2026-08-27: бесплатную отдачу голда (price=0) для лотов gold_ton УБРАЛИ —
  // теперь у голда жёсткий фикс-флор (см. ниже). Отмена прежнего allowZeroPrice.
  const allowZeroPrice = false;
  if (pricePerUnit < 0 || pricePerUnit > 1_000_000 || (pricePerUnit <= 0 && !allowZeroPrice)) {
    return res.status(400).json({ error: 'Price must be from 0.0000001 to 1,000,000' });
  }
  // Olegka 2026-08-29 («держишь коридор жёстко по всем парам — отпусти, пусть люди
  // ставят свои цены какие хотят»): ЦЕНОВОЙ КОРИДОР ОТПУЩЕН для ресурсов и верхней
  // границы всех пар — продавец волен выставить лот дороже коридора и дешевле по
  // ресурсам (заполнится, только если покупатель согласится — это его выбор).
  // Olegka 2026-08-30 (voice): «цена золота должна быть справедливой» — голд провалился
  // до 2e-7 (5× ниже справедливой ~1.06e-6), потому что снятый флор дал дамперам лить
  // gold_ton по любой цене вниз. ВОЗВРАЩАЮ нижний флор ТОЛЬКО для gold_ton (только
  // нижняя граница): ниже дна коридора ММ (GOLD_TON_HARD_FLOOR = 9e-7 ≈ 0.9 TON/1млн
  // голд) голд выставить нельзя. Ресурсы и верхняя граница остаются отпущены.
  if (pair === 'gold_ton' && pricePerUnit > 0 && pricePerUnit < GOLD_TON_HARD_FLOOR) {
    return res.status(400).json({
      error: `Цена золота слишком низкая. Минимум ${GOLD_TON_HARD_FLOOR} GRAM за 1 голд (≈0.1 GRAM за 1 000 000 голд).`,
      code: 'gold_floor', floor: GOLD_TON_HARD_FLOOR,
    });
  }
  // Реальный дренаж TON из ММ остаётся ограничен НЕ этим коридором, а суточными капами
  // авто-выкупа (MM_SELL_CAP_TON_PER_DAY + MAX_TON_PER_DAY в mm-engine) — их не трогаем.
  // Анти-спуф (лэйринг отменами) держим — он про поведение, а не про цену.
  // Анти-спуфинг: если игрок массово отменял ордера (layering) — временный стоп.
  const spoofLeft = spoofCooldownLeft(telegram_id);
  if (spoofLeft > 0) {
    return res.status(429).json({ error: `Слишком много отмен подряд — подожди ${spoofLeft}s перед новым ордером`, code: 'spoof_cooldown' });
  }

  if (playerLocks.has(telegram_id)) {
    return res.status(409).json({ error: 'Previous transaction in progress, try again' });
  }

  const player = db.getOrCreatePlayer(telegram_id);
  if (assertNotDemo(player, res)) return;

  if (eggMarketLevelBlocked(telegram_id, pair, res)) return;

  if (isEggPair(pair) && pricePerUnit < EGG_FLOOR[pair]) {
    return res.status(400).json({ error: eggFloorError(pair) });
  }
  if (isEggPair(pair) && pricePerUnit > EGG_CEIL[pair]) {
    return res.status(400).json({ error: eggCeilError(pair) });
  }

  const maxLot = getMaxLotAmount(player);
  const minLot = isEggPair(pair) ? EGG_MIN_LOT : MIN_LOT;
  if (amount < minLot || amount > maxLot) {
    return res.status(400).json({ error: `Lot: from ${minLot} to ${maxLot.toLocaleString('en-US')}` });
  }
  const totalCostCheck = +(amount * pricePerUnit).toFixed(4);
  if (totalCostCheck <= 0 && !allowZeroPrice) {
    return res.status(400).json({ error: 'Total price too small — increase price or amount' });
  }

  const info = getPairInfo(pair);
  if (!info) return res.status(400).json({ error: 'Invalid pair' });

  const now = Math.floor(Date.now() / 1000);

  const accountAge = now - (player.createdAt || 0);
  if (accountAge < MIN_ACCOUNT_AGE_SEC) {
    const wait = Math.ceil((MIN_ACCOUNT_AGE_SEC - accountAge) / 60);
    return res.status(400).json({ error: `Market available in ${wait} min after registration` });
  }

  const lastOrder = orderCooldowns[telegram_id] || 0;
  if (now - lastOrder < ORDER_COOLDOWN_SEC) {
    const wait = ORDER_COOLDOWN_SEC - (now - lastOrder);
    return res.status(429).json({ error: `Wait ${wait}s before the next order` });
  }

  const buildings = db.getPlayerBuildings(telegram_id);
  const hasMarket = buildings.some((b) => b.type === 'market');
  if (!hasMarket) {
    return res.status(400).json({ error: 'Build a Market!' });
  }

  // Лимит считаем только по лотам на продажу: заявки на покупку (bid) не ограничиваются.
  const activeOrders = db.getPlayerOrders(telegram_id).filter(o => o.status === 'active' && o.side !== 'buy');
  // Билеты на рынок (Дрон 20.12): лимит лотов = победы ЗА СУТКИ / 30, потолок 10.
  const maxSellLots = getMaxSellLots(player);
  const winsForLot = getDailyWins(player);
  if (maxSellLots <= 0) {
    return res.status(400).json({
      error: `Чтобы выставлять лоты на продажу, нужны победы в боях за сутки: 30 побед = 1 лот, до 10 лотов. У тебя ${winsForLot} побед за сутки.`,
      code: 'market_ticket', wins: winsForLot, maxLots: 0,
    });
  }
  if (activeOrders.length >= maxSellLots) {
    return res.status(400).json({
      error: `У тебя уже ${activeOrders.length} активных лотов на продаже, а лимит сейчас — ${maxSellLots} (за ${winsForLot} побед за сутки). Сними старый лот во вкладке «Мои заявки» или набери больше побед: 30 побед за сутки = 1 лот, до 10 лотов.`,
      code: 'market_ticket', maxLots: maxSellLots, wins: winsForLot, active: activeOrders.length,
    });
  }

  const actualCost = amount;
  const MIN_RESOURCE_BALANCE = 0; // Oleg 2026-08-14: floor removed — spend to 0 (loot vault covers PvP)

  if (info.isEggs) {
    // Яйца лежат в player.basiliskEggs — эскроуим их из баланса при создании лота.
    const bal = eggBalance(player);
    if (bal < actualCost) return res.status(400).json({ error: 'Недостаточно яиц' });
    db.updatePlayer(telegram_id, { basiliskEggs: Math.max(0, bal - actualCost) });
  } else {
    const sellRes = info.isGoldTon ? 'gold' : info.sellResource;
    if (['gold', 'food', 'wood', 'ore'].includes(sellRes)) {
      const bal = safeNum(player.resources?.[sellRes]);
      if (bal < actualCost) return res.status(400).json({ error: `Not enough ${sellRes}` });
      if ((bal - actualCost) < MIN_RESOURCE_BALANCE) {
        return res.status(400).json({ error: 'min_balance', message: `Нельзя опускать ${sellRes} ниже ${MIN_RESOURCE_BALANCE.toLocaleString('ru-RU')}` });
      }
      const listFee = info.isGoldTon ? goldListFeeDue(player) : 0;
      if (listFee > 0 && spendableTons(player) < listFee) {
        return res.status(400).json({ error: `Разовая плата за продажу золота — ${listFee} GRAM, у тебя ${spendableTons(player).toFixed(2)} / One-time gold selling fee: ${listFee} GRAM`, code: 'gold_list_fee', fee: listFee });
      }
      const newRes = { ...player.resources };
      newRes[sellRes] = +(bal - actualCost).toFixed(1);
      const upd = { resources: newRes };
      if (info.isGoldTon && !player.goldListFeePaidAt && (listFee > 0 || goldListFeeDue(player) === 0)) upd.goldListFeePaidAt = now;
      if (listFee > 0) {
        upd.tons = Math.max(0, +(safeNum(player.tons) - listFee).toFixed(4));
        upd.walletHistory = addSpendEntry(player, { type: 'market_list_fee', amount: listFee, note: 'Gold lot listing fee' });
      }
      db.updatePlayer(telegram_id, upd);
      if (listFee > 0) { creditSystem({ tons: listFee, source: 'market_list_fee' }); applyKingCommission(listFee, telegram_id); }
    } else {
      if (safeNum(player.resources?.[info.sellResource]) < actualCost) {
        return res.status(400).json({ error: `Not enough resource` });
      }
      const newRes = { ...player.resources };
      newRes[info.sellResource] = +(safeNum(newRes[info.sellResource]) - actualCost).toFixed(1);
      db.updatePlayer(telegram_id, { resources: newRes });
    }
  }

  const order = db.createOrder(telegram_id, pair, amount, pricePerUnit, actualCost);
  orderCooldowns[telegram_id] = now;
  console.log(`[market] CREATE #${order.id}: ${player.username || telegram_id} listed ${amount} ${pair} @ ${pricePerUnit} (cost=${actualCost})`);
  res.json({ success: true, order });
});

// POST /api/market/create-buy-order  (bid / "Ордер")
// A buyer posts how much of a resource they want and at what price. The full
// payment (quote currency) is escrowed up-front from the buyer; sellers fill
// it via /fill-buy-order. Remaining escrow is refunded on cancel. Owner
// request 2026-08-08 (Oleg).
router.post('/create-buy-order', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const rawAmount = Number(req.body.amount);
  const rawPrice = Number(req.body.pricePerUnit);
  const pair = req.body.pair;

  if (!telegram_id || !pair) {
    return res.status(400).json({ error: 'telegram_id, pair required' });
  }
  if (winterBlocked(telegram_id, res, pair)) return;
  if (tributeMarketBlocked(telegram_id, res)) return;
  if (!Number.isFinite(rawAmount) || !Number.isFinite(rawPrice)) {
    return res.status(400).json({ error: 'amount and pricePerUnit must be numbers' });
  }
  const amount = Math.floor(rawAmount);
  const pricePerUnit = +(rawPrice.toFixed(7));
  if (!VALID_PAIRS.includes(pair)) {
    return res.status(400).json({ error: 'Invalid pair' });
  }
  // Oleg 2026-08-20: разрешаем цену 0 для ордеров на покупку ГОЛДА (gold_ton) —
  // симметрично лотам на продажу (можно попросить голд бесплатно за 0 TON).
  const allowZeroPrice = pair === 'gold_ton';
  if (pricePerUnit > 1_000_000 || pricePerUnit < 0 || (pricePerUnit <= 0 && !allowZeroPrice)) {
    return res.status(400).json({ error: 'Price must be from 0.0000001 to 1,000,000' });
  }

  // Olegka 2026-08-24: заявку на ПОКУПКУ (bid) по любой цене разрешаем — «это их
  // право по большому счёту; просто им никто не будет продавать, потому что ты
  // (MM) покупаешь по другой цене». Деньги под заявку эскроятся у самого
  // покупателя, флор/график ведёт sim-коридор ММ, а не чужие биды — манипуляции
  // тут нет. Бэнд-гард оставляем только на СТОРОНЕ ПРОДАЖИ (create-order). Анти-
  // спуф (лэйринг отменами) держим — он про поведение, а не про цену.
  const spoofLeftBid = spoofCooldownLeft(telegram_id);
  if (spoofLeftBid > 0) {
    return res.status(429).json({ error: `Слишком много отмен подряд — подожди ${spoofLeftBid}s перед новым ордером`, code: 'spoof_cooldown' });
  }

  if (playerLocks.has(telegram_id)) {
    return res.status(409).json({ error: 'Previous transaction in progress, try again' });
  }

  const player = db.getOrCreatePlayer(telegram_id);
  if (assertNotDemo(player, res)) return;

  // Покупка яиц (ордер на покупку) разрешена при любом уровне Рынка (Oleg 2026-08-18) — гейт только на продажу.

  if (isEggPair(pair) && pricePerUnit < EGG_FLOOR[pair]) {
    return res.status(400).json({ error: eggFloorError(pair) });
  }
  if (isEggPair(pair) && pricePerUnit > EGG_CEIL[pair]) {
    return res.status(400).json({ error: eggCeilError(pair) });
  }

  const maxLot = getMaxLotAmount(player);
  const minLot = isEggPair(pair) ? EGG_MIN_LOT : MIN_LOT;
  if (amount < minLot || amount > maxLot) {
    return res.status(400).json({ error: `Lot: from ${minLot} to ${maxLot.toLocaleString('en-US')}` });
  }

  const info = getPairInfo(pair);
  if (!info) return res.status(400).json({ error: 'Invalid pair' });

  const now = Math.floor(Date.now() / 1000);
  const accountAge = now - (player.createdAt || 0);
  if (accountAge < MIN_ACCOUNT_AGE_SEC) {
    const wait = Math.ceil((MIN_ACCOUNT_AGE_SEC - accountAge) / 60);
    return res.status(400).json({ error: `Market available in ${wait} min after registration` });
  }

  const lastOrder = orderCooldowns[telegram_id] || 0;
  if (now - lastOrder < ORDER_COOLDOWN_SEC) {
    const wait = ORDER_COOLDOWN_SEC - (now - lastOrder);
    return res.status(429).json({ error: `Wait ${wait}s before the next order` });
  }

  const buildings = db.getPlayerBuildings(telegram_id);
  if (!buildings.some((b) => b.type === 'market')) {
    return res.status(400).json({ error: 'Build a Market!' });
  }

  const activeOrders = db.getPlayerOrders(telegram_id).filter(o => o.status === 'active');
  if (activeOrders.length >= MAX_ACTIVE_ORDERS) {
    return res.status(400).json({ error: `Maximum ${MAX_ACTIVE_ORDERS} active orders` });
  }

  if (playerLocks.has(telegram_id)) {
    return res.status(409).json({ error: 'Previous transaction in progress, try again' });
  }
  playerLocks.add(telegram_id);
  try {
    // Escrow the full payment (quote currency) from the buyer up-front.
    if (info.quoteIsTon) {
      const total = +(amount * pricePerUnit).toFixed(4);
      if (total <= 0 && !allowZeroPrice) return res.status(400).json({ error: 'Total price too small — increase price or amount' });
      const fresh = db.getPlayer(telegram_id);
      if (spendableTons(fresh) < total) {
        return res.status(400).json({ error: `Not enough GRAM. Need ${total}, you have ${spendableTons(fresh).toFixed(4)} (бонусные GRAM нельзя тратить на рынке)` });
      }
      db.updatePlayer(telegram_id, {
        tons: Math.max(0, +(safeNum(fresh.tons) - total).toFixed(4)),
        walletHistory: addSpendEntry(fresh, { type: 'market_bid_escrow', amount: total, note: `Bid ${amount} ${info.sellResource}` }),
      });
      const order = db.createBuyOrder(telegram_id, pair, amount, pricePerUnit, total, 'ton');
      orderCooldowns[telegram_id] = now;
      console.log(`[market] BID #${order.id}: ${player.username || telegram_id} wants ${amount} ${pair} @ ${pricePerUnit} (escrow=${total} TON)`);
      return res.json({ success: true, order });
    } else {
      const total = Math.ceil(amount * pricePerUnit); // gold escrow — whole units
      if (total <= 0) return res.status(400).json({ error: 'Total price too small — increase price or amount' });
      const fresh = db.getPlayer(telegram_id);
      if (safeNum(fresh.resources?.gold) < total) {
        return res.status(400).json({ error: `Not enough gold. Need ${total}, you have ${Math.floor(safeNum(fresh.resources?.gold))}` });
      }
      const newRes = { ...fresh.resources };
      newRes.gold = +(safeNum(newRes.gold) - total).toFixed(1);
      db.updatePlayer(telegram_id, { resources: newRes });
      const order = db.createBuyOrder(telegram_id, pair, amount, pricePerUnit, total, 'gold');
      orderCooldowns[telegram_id] = now;
      console.log(`[market] BID #${order.id}: ${player.username || telegram_id} wants ${amount} ${pair} @ ${pricePerUnit} (escrow=${total} gold)`);
      return res.json({ success: true, order });
    }
  } finally {
    playerLocks.delete(telegram_id);
  }
});

// POST /api/market/fill-buy-order  — a seller delivers the resource into a bid.
// Body: { order_id, amount? }  (amount optional → fill the whole remaining bid)
router.post('/fill-buy-order', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { order_id } = req.body;
  const reqAmount = req.body?.amount != null ? Math.floor(safeNum(Number(req.body.amount))) : null;
  if (!telegram_id || !order_id) {
    return res.status(400).json({ error: 'telegram_id, order_id required' });
  }
  if (assertNotDemo(db.getPlayer(telegram_id), res)) return;
  if (winterBlocked(telegram_id, res, db.getOrder(order_id)?.pair)) return;
  if (tributeMarketBlocked(telegram_id, res)) return;

  const oid = String(order_id);
  if (orderLocks.has(oid)) {
    return res.status(409).json({ error: 'Order is being processed, try again later' });
  }
  if (playerLocks.has(telegram_id)) {
    return res.status(409).json({ error: 'Previous transaction in progress, try again' });
  }
  orderLocks.add(oid);
  playerLocks.add(telegram_id);
  try {
    const order = db.getOrder(order_id);
    if (!order || order.side !== 'buy' || order.status !== 'active') {
      return res.status(400).json({ error: 'This bid is no longer available', code: 'order_taken' });
    }
    if (order.playerId === telegram_id) {
      return res.status(400).json({ error: 'Cannot fill your own bid', code: 'own_order' });
    }
    const buyerId = order.playerId;
    if (isSystemPlayer(buyerId)) return res.status(400).json({ error: 'Invalid bid owner' });

    const info = getPairInfo(order.pair);
    if (!info) return res.status(400).json({ error: 'Invalid pair on order' });
    if (eggMarketLevelBlocked(telegram_id, order.pair, res)) return;

    playerLocks.add(buyerId);
    try {
      const seller = db.getOrCreatePlayer(telegram_id);
      const sellResource = info.sellResource; // 'gold' for gold_ton, 'eggs' for egg pairs, else food/wood/ore

      const fillAmount = reqAmount && reqAmount > 0 ? Math.min(reqAmount, order.amount) : order.amount;
      if (fillAmount < 1 || fillAmount > order.amount) return res.status(400).json({ error: 'invalid_amount' });

      const sellerHas = info.isEggs ? eggBalance(seller) : safeNum(seller.resources?.[sellResource]);
      if (sellerHas < fillAmount) {
        return res.status(400).json({ error: info.isEggs ? 'Недостаточно яиц' : `Not enough ${sellResource}`, code: 'insufficient_resource' });
      }

      // Cost for this fill in quote currency, clamped to remaining escrow.
      let cost = info.quoteIsTon
        ? +(fillAmount * order.pricePerUnit).toFixed(4)
        : Math.ceil(fillAmount * order.pricePerUnit);
      const escrowLeft = safeNum(order.escrow);
      if (cost > escrowLeft) cost = info.quoteIsTon ? +escrowLeft.toFixed(4) : Math.floor(escrowLeft);
      if (cost <= 0) return res.status(400).json({ error: 'Bid escrow exhausted', code: 'order_taken' });

      const buyerCommission = 0; // buyer fee removed (Oleg 2026-08-15) — покупатель получает 100%
      const sellerCommission = getCommissionRate(telegram_id);

      // 2) Deliver resource to buyer (minus buyer commission).
      const resourceForBuyer = Math.floor(fillAmount * (1 - buyerCommission));
      const resCommission = fillAmount - resourceForBuyer;

      if (info.isEggs) {
        // Яйца: списываем яйца у продавца, платим ему в quote (TON/голд),
        // зачисляем яйца покупателю. Флор гарантирован на этапе создания заявки.
        const sellerEggsLeft = Math.max(0, eggBalance(seller) - fillAmount);
        if (info.quoteIsTon) {
          const platformFee = takePlatformFeeTon(cost, `market_bid_fill eggs_ton #${order.id}`);
          const tonForSeller = Math.max(0, +(cost * (1 - sellerCommission) - platformFee).toFixed(4));
          const tonHouseCut = +(cost * sellerCommission).toFixed(4);
          db.updatePlayer(telegram_id, {
            basiliskEggs: sellerEggsLeft,
            tons: +(safeNum(seller.tons) + tonForSeller).toFixed(4),
            marketTonEarned: +((seller.marketTonEarned || 0) + tonForSeller).toFixed(4),
            walletHistory: [
              ...(seller.walletHistory || []),
              { type: 'market_sell', amount: tonForSeller, note: `Sold ${fillAmount} eggs (bid)`, timestamp: Math.floor(Date.now() / 1000), status: 'completed' },
            ],
          });
          const buyerNow = db.getOrCreatePlayer(buyerId);
          db.updatePlayer(buyerId, { basiliskEggs: Math.max(0, eggBalance(buyerNow) + resourceForBuyer) });
          creditSystem({ tons: tonHouseCut, source: `market_bid_fill eggs_ton #${order.id}` });
          if (tonHouseCut > 0) applyKingCommission(tonHouseCut, buyerId);
        } else {
          const goldForSeller = Math.floor(cost * (1 - sellerCommission));
          const goldHouseCut = cost - goldForSeller;
          const sellerRes = { ...seller.resources };
          sellerRes.gold = +(safeNum(sellerRes.gold) + goldForSeller).toFixed(1);
          db.updatePlayer(telegram_id, { basiliskEggs: sellerEggsLeft, resources: sellerRes });
          const buyerNow = db.getOrCreatePlayer(buyerId);
          db.updatePlayer(buyerId, { basiliskEggs: Math.max(0, eggBalance(buyerNow) + resourceForBuyer) });
          creditSystem({ gold: goldHouseCut, source: `market_bid_fill eggs_gold #${order.id}` });
        }
      } else if (info.isGoldTon) {
        // 1) Debit seller's resource.
        const sellerRes = { ...seller.resources };
        sellerRes[sellResource] = +(safeNum(sellerRes[sellResource]) - fillAmount).toFixed(1);
        // Quote currency is TON: seller receives TON, house/king take the fee.
        const platformFee = takePlatformFeeTon(cost, `market_bid_fill gold_ton #${order.id}`);
        const tonForSeller = Math.max(0, +(cost * (1 - sellerCommission) - platformFee).toFixed(4));
        const tonHouseCut = +(cost * sellerCommission).toFixed(4);

        db.updatePlayer(telegram_id, {
          resources: sellerRes,
          tons: +(safeNum(seller.tons) + tonForSeller).toFixed(4),
          marketTonEarned: +((seller.marketTonEarned || 0) + tonForSeller).toFixed(4),
          walletHistory: [
            ...(seller.walletHistory || []),
            { type: 'market_sell', amount: tonForSeller, note: `Sold ${fillAmount} gold (bid)`, timestamp: Math.floor(Date.now() / 1000), status: 'completed' },
          ],
        });

        const buyerNow = db.getOrCreatePlayer(buyerId);
        const buyerRes = { ...buyerNow.resources };
        buyerRes.gold = +(safeNum(buyerRes.gold) + resourceForBuyer).toFixed(1);
        db.updatePlayer(buyerId, { resources: buyerRes });

        creditSystem({ gold: resCommission, tons: tonHouseCut, source: `market_bid_fill gold_ton #${order.id}` });
        if (tonHouseCut > 0) applyKingCommission(tonHouseCut, buyerId);
      } else {
        // 1) Debit seller's resource.
        const sellerRes = { ...seller.resources };
        sellerRes[sellResource] = +(safeNum(sellerRes[sellResource]) - fillAmount).toFixed(1);
        // Quote currency is gold: seller receives gold, house takes the fee.
        const goldForSeller = Math.floor(cost * (1 - sellerCommission));
        const goldHouseCut = cost - goldForSeller;

        sellerRes.gold = +(safeNum(sellerRes.gold) + goldForSeller).toFixed(1);
        db.updatePlayer(telegram_id, { resources: sellerRes });

        const buyerNow = db.getOrCreatePlayer(buyerId);
        const buyerRes = { ...buyerNow.resources };
        buyerRes[info.sellResource] = +(safeNum(buyerRes[info.sellResource]) + resourceForBuyer).toFixed(1);
        db.updatePlayer(buyerId, { resources: buyerRes });

        creditSystem({ gold: goldHouseCut, [info.sellResource]: resCommission, source: `market_bid_fill ${order.pair} #${order.id}` });
      }

      // 3) Update the bid: consume escrow + amount. Refund dust if fully filled.
      const remainingAmount = order.amount - fillAmount;
      const remainingEscrow = +(escrowLeft - cost).toFixed(info.quoteIsTon ? 4 : 1);
      if (remainingAmount <= 0) {
        if (remainingEscrow > 0) {
          const b = db.getOrCreatePlayer(buyerId);
          if (info.quoteIsTon) {
            db.updatePlayer(buyerId, { tons: +(safeNum(b.tons) + remainingEscrow).toFixed(4) });
          } else {
            const br = { ...b.resources };
            br.gold = +(safeNum(br.gold) + remainingEscrow).toFixed(1);
            db.updatePlayer(buyerId, { resources: br });
          }
        }
        db.updateOrder(order.id, {
          status: 'filled', amount: 0, escrow: 0,
          filledAt: Math.floor(Date.now() / 1000), filledBy: telegram_id,
          buyerName: (db.getPlayer(buyerId)?.username) || 'Player',
          sellerName: seller.username || 'Player',
        });
      } else {
        db.updateOrder(order.id, { amount: remainingAmount, escrow: remainingEscrow });
      }

      // Уведомляем покупателя (владельца заявки), что его ордер на покупку
      // исполнен частично или полностью (Дрон 2026-09-23). Продавец анонимен.
      // notifyPlayerLotSale шлёт всегда (минуя глобальный мьют), уважая личный
      // тумблер игрока — это осмысленная сделка, не авто-выкуп потока ресурсов.
      try {
        const buyerLabel = BID_RES_LABEL[info.sellResource] || info.sellResource;
        const fullyFilled = remainingAmount <= 0;
        let msg = fullyFilled
          ? `✅ Твой ордер на покупку исполнен полностью.\nПолучено <b>${resourceForBuyer} ${buyerLabel}</b> на баланс.`
          : `🟡 Твой ордер на покупку частично исполнен.\nПолучено <b>${resourceForBuyer} ${buyerLabel}</b> на баланс.\nОсталось выкупить: <b>${remainingAmount}</b>.`;
        notifyPlayerLotSale(buyerId, msg);
      } catch (_) { /* уведомление необязательно — сделка уже прошла */ }

      console.log(`[market] BID-FILL #${order.id}: ${seller.username || telegram_id} sold ${fillAmount} ${sellResource} into bid (cost=${cost} ${order.escrowCurrency})`);
      return res.json({ success: true, sold: fillAmount, received: cost });
    } finally {
      playerLocks.delete(buyerId);
    }
  } finally {
    orderLocks.delete(oid);
    playerLocks.delete(telegram_id);
  }
});

// POST /api/market/buy-order
router.post('/buy-order', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { order_id } = req.body;
  if (!telegram_id || !order_id) {
    return res.status(400).json({ error: 'telegram_id, order_id required' });
  }
  if (assertNotDemo(db.getPlayer(telegram_id), res)) return;
  if (winterBlocked(telegram_id, res, db.getOrder(order_id)?.pair)) return;
  if (tributeMarketBlocked(telegram_id, res)) return;

  const oid = String(order_id);
  if (orderLocks.has(oid)) {
    return res.status(409).json({ error: 'Order is being processed, try again later' });
  }
  if (playerLocks.has(telegram_id)) {
    return res.status(409).json({ error: 'Previous transaction in progress, try again' });
  }
  orderLocks.add(oid);
  playerLocks.add(telegram_id);

  try {
    const order = db.getOrder(order_id);
    // SECURITY: /buy-order исполняет только ЛОТЫ НА ПРОДАЖУ. Ордер на покупку (side==='buy', эскроу
    // у владельца) и предметный ордер (kind==='item') здесь недопустимы: иначе покупатель получал
    // ресурс из воздуха по цене чужого бида (в т.ч. 0 TON для gold_ton) и сжигал эскроу владельца.
    if (order && (order.side === 'buy' || order.kind === 'item')) {
      return res.status(400).json({ error: 'This is not a sell lot', code: 'not_sell_lot' });
    }
    if (!order || order.status !== 'active') {
      console.log(`[market] BUY-FAIL #${order_id}: buyer=${telegram_id} reason=order_already_taken (status=${order?.status || 'missing'})`);
      return res.status(400).json({ error: 'This lot was already bought by someone else', code: 'order_taken' });
    }
    if (order.playerId === telegram_id) {
      return res.status(400).json({ error: 'Cannot buy your own order', code: 'own_order' });
    }

    const sellerId = order.playerId;
    const isSystem = isSystemPlayer(sellerId);

    if (!isSystem) playerLocks.add(sellerId);

    try {
      const buyer = db.getOrCreatePlayer(telegram_id);
      const seller = db.getOrCreatePlayer(sellerId);
      const info = getPairInfo(order.pair);
      if (!info) return res.status(400).json({ error: 'Invalid pair on order' });
      // Покупка яиц из ордера разрешена при любом уровне Рынка (Oleg 2026-08-18) — гейт только на продажу.
      const totalCost = +(order.amount * order.pricePerUnit).toFixed(4);

      const buyerCommission = 0; // buyer fee removed (Oleg 2026-08-15) — покупатель получает 100%
      const sellerCommission = isSystem ? 0 : getCommissionRate(sellerId);

      // Economy hold cap: the buyer is about to receive either `gold` (in a
      // *_ton pair) or a raw resource. If their warehouse is already full,
      // block in hard mode, warn in soft mode. This also has the nice
      // side-effect of stopping the "market bypass" where players would
      // stash resources in orders to escape decay.
      if (isEconomyCapEnabled() && !info.isEggs) {
        const buyerBuildings = db.getPlayerBuildings(telegram_id);
        const buyerClanB = getClanBonuses(telegram_id);
        const whBonusPct = buyerClanB.warehouse_capacity_pct || 0;
        const incomingRes = info.isGoldTon ? 'gold' : info.sellResource;
        const incomingAmount = Math.floor(order.amount * (1 - buyerCommission));
        const r = economyCanReceive({
          player: buyer,
          buildings: buyerBuildings,
          resource: incomingRes,
          amount: incomingAmount,
          clanWarehousePctBonus: whBonusPct,
        });
        if (!r.ok && r.hard) {
          console.log(`[market] BUY-FAIL #${order_id}: buyer=${telegram_id} reason=warehouse_full (${incomingRes} cap=${r.cap} cur=${r.current})`);
          return res.status(400).json({
            error: `Warehouse is full for ${incomingRes}: ${r.current}/${r.cap}. Upgrade warehouse or use the resource first.`,
            code: 'HOLD_CAP_EXCEEDED',
            resource: incomingRes,
            cap: r.cap,
            current: r.current,
            available: r.available,
            incomingAmount,
          });
        }
      }

      if (info.isEggs) {
        // Покупка лота яиц: покупатель платит quote (TON/голд), получает яйца в
        // Склад; продавцу — quote за вычетом комиссии, комиссия в казну.
        const eggsForBuyer = Math.floor(order.amount * (1 - buyerCommission));
        if (info.quoteIsTon) {
          if (spendableTons(buyer) < totalCost) {
            console.log(`[market] BUY-FAIL #${order_id}: buyer=${telegram_id} reason=insufficient_tons (spendable=${spendableTons(buyer)} need=${totalCost})`);
            return res.status(400).json({ error: `Not enough GRAM. Need ${totalCost}, you have ${spendableTons(buyer).toFixed(4)} (бонусные GRAM нельзя тратить на рынке)`, code: 'insufficient_tons', need: totalCost, have: +spendableTons(buyer).toFixed(4) });
          }
          const platformFee = isSystem ? 0 : takePlatformFeeTon(totalCost, `market_fill_eggs_ton #${order_id}`);
          const tonForSeller = Math.max(0, +(totalCost * (1 - sellerCommission) - platformFee).toFixed(4));
          const systemTonCut = isSystem ? 0 : +(totalCost * sellerCommission).toFixed(4);
          db.updatePlayer(telegram_id, {
            tons: Math.max(0, +(safeNum(buyer.tons) - totalCost).toFixed(4)),
            basiliskEggs: Math.max(0, eggBalance(buyer) + eggsForBuyer),
            walletHistory: addSpendEntry(buyer, { type: 'market_buy', amount: totalCost, note: `${eggsForBuyer} eggs` }),
          });
          if (isSystem) {
            const sysCur = db.getOrCreatePlayer(SYSTEM_PLAYER_ID);
            db.updatePlayer(SYSTEM_PLAYER_ID, { tons: +(safeNum(sysCur.tons) + totalCost).toFixed(4) });
          } else {
            const sellerNow = db.getOrCreatePlayer(sellerId);
            db.updatePlayer(sellerId, {
              tons: +(safeNum(sellerNow.tons) + tonForSeller).toFixed(4),
              marketTonEarned: +((sellerNow.marketTonEarned || 0) + tonForSeller).toFixed(4),
              walletHistory: [
                ...(sellerNow.walletHistory || []),
                { type: 'market_sell', amount: tonForSeller, note: `Sold ${order.amount} eggs`, timestamp: Math.floor(Date.now() / 1000), status: 'completed' },
              ],
            });
            notifyPlayerEggSale(sellerId, `💰 Твой лот яиц продан за ${totalCost} GRAM.\nЗачислено <b>${tonForSeller} GRAM</b> на баланс.`);
          }
          creditSystem({ tons: isSystem ? 0 : systemTonCut, source: `market_fill_eggs_ton #${order_id}` });
          if (!isSystem && systemTonCut > 0) applyKingCommission(systemTonCut, telegram_id);
        } else {
          if (safeNum(buyer.resources?.gold) < totalCost) {
            console.log(`[market] BUY-FAIL #${order_id}: buyer=${telegram_id} reason=insufficient_gold (have=${safeNum(buyer.resources?.gold)} need=${totalCost})`);
            return res.status(400).json({ error: `Not enough gold. Need ${Math.ceil(totalCost)}, you have ${Math.floor(safeNum(buyer.resources?.gold))}`, code: 'insufficient_gold', need: totalCost, have: Math.floor(safeNum(buyer.resources?.gold)) });
          }
          const goldForSeller = isSystem ? Math.floor(totalCost) : Math.floor(totalCost * (1 - sellerCommission));
          const buyerRes = { ...buyer.resources };
          buyerRes.gold = +(safeNum(buyerRes.gold) - totalCost).toFixed(1);
          db.updatePlayer(telegram_id, {
            resources: buyerRes,
            basiliskEggs: Math.max(0, eggBalance(buyer) + eggsForBuyer),
          });
          if (isSystem) {
            const sysCur = db.getOrCreatePlayer(SYSTEM_PLAYER_ID);
            const sysRes = { ...(sysCur.resources || {}) };
            sysRes.gold = +(safeNum(sysRes.gold) + totalCost).toFixed(1);
            db.updatePlayer(SYSTEM_PLAYER_ID, { resources: sysRes });
          } else {
            const sellerNow = db.getOrCreatePlayer(sellerId);
            const sellerRes = { ...(sellerNow.resources || {}) };
            sellerRes.gold = +(safeNum(sellerRes.gold) + goldForSeller).toFixed(1);
            db.updatePlayer(sellerId, { resources: sellerRes });
            notifyPlayerEggSale(sellerId, `💰 Твой лот яиц продан.\nЗачислено <b>${goldForSeller} 🪙 золота</b> на баланс.`);
          }
          const goldSellerCommission = isSystem ? 0 : Math.floor(totalCost) - goldForSeller;
          creditSystem({ gold: goldSellerCommission, source: `market_fill_eggs_gold #${order_id}` });
        }
      } else if (info.isGoldTon) {
        if (spendableTons(buyer) < totalCost) {
          console.log(`[market] BUY-FAIL #${order_id}: buyer=${telegram_id} reason=insufficient_tons (spendable=${spendableTons(buyer)} need=${totalCost})`);
          return res.status(400).json({ error: `Not enough GRAM. Need ${totalCost}, you have ${spendableTons(buyer).toFixed(4)} (бонусные GRAM нельзя тратить на рынке)`, code: 'insufficient_tons', need: totalCost, have: +spendableTons(buyer).toFixed(4) });
        }
        const goldForBuyer = Math.floor(order.amount * (1 - buyerCommission));
        const platformFee = isSystem ? 0 : takePlatformFeeTon(totalCost, `market_fill_gold_ton #${order_id}`);
        const tonForSeller = Math.max(0, +(totalCost * (1 - sellerCommission) - platformFee).toFixed(4));
        const systemTonCut = isSystem ? 0 : +(totalCost * sellerCommission).toFixed(4);

        const buyerRes = { ...buyer.resources };
        buyerRes.gold = +(safeNum(buyerRes.gold) + goldForBuyer).toFixed(1);
        db.updatePlayer(telegram_id, {
          tons: Math.max(0, +(safeNum(buyer.tons) - totalCost).toFixed(4)),
          resources: buyerRes,
          walletHistory: addSpendEntry(buyer, { type: 'market_buy', amount: totalCost, note: `${order.amount} gold` }),
        });

        if (isSystem) {
          const sysCur = db.getOrCreatePlayer(SYSTEM_PLAYER_ID);
          db.updatePlayer(SYSTEM_PLAYER_ID, { tons: +(safeNum(sysCur.tons) + totalCost).toFixed(4) });
        } else {
          const sellerNow = db.getOrCreatePlayer(sellerId);
          const sellerWh = [
            ...(sellerNow.walletHistory || []),
            { type: 'market_sell', amount: tonForSeller, note: `Sold ${order.amount} gold`, timestamp: Math.floor(Date.now() / 1000), status: 'completed' },
          ];
          db.updatePlayer(sellerId, {
            tons: +(safeNum(sellerNow.tons) + tonForSeller).toFixed(4),
            marketTonEarned: +((sellerNow.marketTonEarned || 0) + tonForSeller).toFixed(4),
            walletHistory: sellerWh,
          });
          notifyPlayerLotSale(sellerId, `💰 Твой лот на рынке продан: <b>${order.amount} ${BID_RES_LABEL.gold}</b> за ${totalCost} GRAM.\nЗачислено <b>${tonForSeller} GRAM</b> на баланс.`);
        }

        const goldCommission = order.amount - goldForBuyer;
        creditSystem({ gold: goldCommission, tons: isSystem ? 0 : systemTonCut, source: `market_fill_gold_ton #${order_id}` });
        const buyerTonFee = +(totalCost * buyerCommission).toFixed(4);
        const totalMarketFee = buyerTonFee + (isSystem ? 0 : systemTonCut);
        if (totalMarketFee > 0) applyKingCommission(totalMarketFee, telegram_id);
      } else {
        if (safeNum(buyer.resources?.gold) < totalCost) {
          console.log(`[market] BUY-FAIL #${order_id}: buyer=${telegram_id} reason=insufficient_gold (have=${safeNum(buyer.resources?.gold)} need=${totalCost})`);
          return res.status(400).json({ error: `Not enough gold. Need ${Math.ceil(totalCost)}, you have ${Math.floor(safeNum(buyer.resources?.gold))}`, code: 'insufficient_gold', need: totalCost, have: Math.floor(safeNum(buyer.resources?.gold)) });
        }
        const resourceForBuyer = Math.floor(order.amount * (1 - buyerCommission));
        const goldForSeller = isSystem ? Math.floor(totalCost) : Math.floor(totalCost * (1 - sellerCommission));

        const buyerRes = { ...buyer.resources };
        buyerRes.gold = +(safeNum(buyerRes.gold) - totalCost).toFixed(1);
        buyerRes[info.sellResource] = +(safeNum(buyerRes[info.sellResource]) + resourceForBuyer).toFixed(1);
        db.updatePlayer(telegram_id, { resources: buyerRes });

        if (isSystem) {
          const sysCur = db.getOrCreatePlayer(SYSTEM_PLAYER_ID);
          const sysRes = { ...(sysCur.resources || {}) };
          sysRes.gold = +(safeNum(sysRes.gold) + totalCost).toFixed(1);
          db.updatePlayer(SYSTEM_PLAYER_ID, { resources: sysRes });
        } else {
          const sellerNow = db.getOrCreatePlayer(sellerId);
          const sellerRes = { ...(sellerNow.resources || {}) };
          sellerRes.gold = +(safeNum(sellerRes.gold) + goldForSeller).toFixed(1);
          db.updatePlayer(sellerId, { resources: sellerRes });
          notifyPlayerLotSale(sellerId, `💰 Твой лот на рынке продан: <b>${order.amount} ${BID_RES_LABEL[info.sellResource] || info.sellResource}</b>.\nЗачислено <b>${goldForSeller} 🪙 золота</b> на баланс.`);
        }

        const resCommission = order.amount - resourceForBuyer;
        const goldSellerCommission = isSystem ? 0 : Math.floor(totalCost) - goldForSeller;
        creditSystem({ [info.sellResource]: resCommission, gold: goldSellerCommission, source: `market_fill_${order.pair} #${order_id}` });
      }

      const buyerName = buyer.username || 'Player';
      const sellerName = isSystem ? '🏛️ Market' : (seller.username || 'Player');
      const buyerCommissionAmt = info.isGoldTon
        ? Math.floor(order.amount * buyerCommission)
        : Math.floor(order.amount * buyerCommission);
      const sellerCommissionAmt = isSystem ? 0
        : (info.isGoldTon ? +(totalCost * sellerCommission).toFixed(4) : Math.floor(totalCost * sellerCommission));

      db.updateOrder(order_id, {
        status: 'filled',
        filledAt: Math.floor(Date.now() / 1000),
        filledBy: telegram_id,
        buyerName,
        sellerName,
        buyerCommission: buyerCommissionAmt,
        sellerCommission: sellerCommissionAmt,
        totalCost,
      });
      console.log(`[market] FILL #${order_id}: ${buyerName} bought ${order.amount} ${order.pair} @ ${order.pricePerUnit} = ${totalCost} | buyer fee=${buyerCommissionAmt} seller fee=${sellerCommissionAmt}`);
      onMMOrderFilled(order, totalCost, sellerCommissionAmt);
      res.json({ success: true });
    } finally {
      if (!isSystem) playerLocks.delete(sellerId);
    }
  } finally {
    orderLocks.delete(oid);
    playerLocks.delete(telegram_id);
  }
});

// Programmatic helper: fill the cheapest gold_ton orders for a given buyer up
// to a TON budget. Used by the admin route /api/admin/market-buy-cheapest-as
// for one-off ops ("buy X TON worth of gold from the cheapest sellers").
// Mirrors the gold_ton branch of /buy-order but skips per-buyer locks/demo
// gates because admin-initiated buys happen in a single synchronous loop.
export function adminBulkBuyGoldTon(buyerId, tonBudget, opts = {}) {
  const { skipEconomyCap = false } = opts;
  const summary = {
    filled: 0,
    skipped: 0,
    spent: 0,
    goldReceived: 0,
    fills: [],
    stoppedReason: null,
  };

  const buyer = db.getPlayer(buyerId);
  if (!buyer) { summary.stoppedReason = 'buyer_not_found'; return summary; }

  let remaining = +tonBudget;
  const buyerCommission = 0; // buyer fee removed (Oleg 2026-08-15) — покупатель получает 100%

  // Snapshot ordering up-front. We re-fetch each order before mutating so we
  // never act on a stale copy if something else fills it mid-loop.
  const candidates = db.getActiveOrders('gold_ton');
  for (const head of candidates) {
    if (remaining <= 0) { summary.stoppedReason = 'budget_exhausted'; break; }

    const order = db.getOrder(head.id);
    if (!order || order.status !== 'active') { summary.skipped++; continue; }
    if (order.playerId === buyerId) { summary.skipped++; continue; }

    const totalCost = +(order.amount * order.pricePerUnit).toFixed(4);
    if (totalCost > remaining) { summary.skipped++; continue; }

    const sellerId = order.playerId;
    const isSystem = isSystemPlayer(sellerId);

    const buyerSnap = db.getOrCreatePlayer(buyerId);
    const sellerSnap = db.getOrCreatePlayer(sellerId);
    const sellerCommission = isSystem ? 0 : getCommissionRate(sellerId);

    if (safeNum(buyerSnap.tons) < totalCost) {
      summary.stoppedReason = 'insufficient_tons';
      break;
    }

    if (!skipEconomyCap && isEconomyCapEnabled()) {
      const buyerBuildings = db.getPlayerBuildings(buyerId);
      const buyerClanB = getClanBonuses(buyerId);
      const whBonusPct = buyerClanB.warehouse_capacity_pct || 0;
      const incomingAmount = Math.floor(order.amount * (1 - buyerCommission));
      const r = economyCanReceive({
        player: buyerSnap,
        buildings: buyerBuildings,
        resource: 'gold',
        amount: incomingAmount,
        clanWarehousePctBonus: whBonusPct,
      });
      if (!r.ok && r.hard) {
        summary.stoppedReason = `warehouse_full (cap=${r.cap}, current=${r.current})`;
        break;
      }
    }

    const goldForBuyer = Math.floor(order.amount * (1 - buyerCommission));
    const tonForSeller = +(totalCost * (1 - sellerCommission)).toFixed(4);
    const systemTonCut = isSystem ? 0 : +(totalCost * sellerCommission).toFixed(4);

    const buyerRes = { ...buyerSnap.resources };
    buyerRes.gold = +(safeNum(buyerRes.gold) + goldForBuyer).toFixed(1);
    db.updatePlayer(buyerId, {
      tons: Math.max(0, +(safeNum(buyerSnap.tons) - totalCost).toFixed(4)),
      resources: buyerRes,
      walletHistory: addSpendEntry(buyerSnap, {
        type: 'market_buy', amount: totalCost, note: `${order.amount} gold (admin-bulk)`,
      }),
    });

    if (isSystem) {
      const sysCur = db.getOrCreatePlayer(SYSTEM_PLAYER_ID);
      db.updatePlayer(SYSTEM_PLAYER_ID, { tons: +(safeNum(sysCur.tons) + totalCost).toFixed(4) });
    } else {
      const sellerNow = db.getOrCreatePlayer(sellerId);
      const sellerWh = [
        ...(sellerNow.walletHistory || []),
        { type: 'market_sell', amount: tonForSeller, note: `Sold ${order.amount} gold`, timestamp: Math.floor(Date.now() / 1000), status: 'completed' },
      ];
      db.updatePlayer(sellerId, {
        tons: +(safeNum(sellerNow.tons) + tonForSeller).toFixed(4),
        marketTonEarned: +((sellerNow.marketTonEarned || 0) + tonForSeller).toFixed(4),
        walletHistory: sellerWh,
      });
      notifyPlayerLotSale(sellerId, `💰 Твой лот на рынке продан: <b>${order.amount} ${BID_RES_LABEL.gold}</b> за ${totalCost} GRAM.\nЗачислено <b>${tonForSeller} GRAM</b> на баланс.`);
    }

    const goldCommission = order.amount - goldForBuyer;
    creditSystem({ gold: goldCommission, tons: isSystem ? 0 : systemTonCut, source: `admin_bulk_buy gold_ton #${order.id}` });
    const buyerTonFee = +(totalCost * buyerCommission).toFixed(4);
    const totalMarketFee = buyerTonFee + (isSystem ? 0 : systemTonCut);
    if (totalMarketFee > 0) applyKingCommission(totalMarketFee, buyerId);

    const buyerName = buyerSnap.username || 'Player';
    const sellerName = isSystem ? '🏛️ Market' : (sellerSnap.username || 'Player');
    const buyerCommissionAmt = Math.floor(order.amount * buyerCommission);
    const sellerCommissionAmt = isSystem ? 0 : +(totalCost * sellerCommission).toFixed(4);

    db.updateOrder(order.id, {
      status: 'filled',
      filledAt: Math.floor(Date.now() / 1000),
      filledBy: buyerId,
      buyerName,
      sellerName,
      buyerCommission: buyerCommissionAmt,
      sellerCommission: sellerCommissionAmt,
      totalCost,
    });
    console.log(`[market] ADMIN-BULK FILL #${order.id}: ${buyerName} bought ${order.amount} gold @ ${order.pricePerUnit} = ${totalCost} TON`);
    onMMOrderFilled(order, totalCost, sellerCommissionAmt);

    remaining = +(remaining - totalCost).toFixed(4);
    summary.filled++;
    summary.spent = +(summary.spent + totalCost).toFixed(4);
    summary.goldReceived += goldForBuyer;
    summary.fills.push({
      orderId: order.id,
      seller: sellerName,
      amount: order.amount,
      pricePerUnit: order.pricePerUnit,
      totalCost,
      goldForBuyer,
    });
  }

  if (!summary.stoppedReason) summary.stoppedReason = 'no_more_orders';
  return summary;
}

// POST /api/market/cancel-order
// Body: { order_id, pay_currency?: 'ton' | 'gold' }
//   - pay_currency only matters for gold_ton orders (other pairs are free).
//   - Defaults to 'ton' to preserve old client behaviour. New clients send
//     'gold' explicitly when the player picks the gold option in the UI.
router.post('/cancel-order', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { order_id, pay_currency: rawPayCurrency } = req.body;
  if (!telegram_id || !order_id) {
    return res.status(400).json({ error: 'telegram_id, order_id required' });
  }
  if (assertNotDemo(db.getPlayer(telegram_id), res)) return;
  const payCurrency = (rawPayCurrency === 'gold' || rawPayCurrency === 'ton') ? rawPayCurrency : 'ton';

  const oid = String(order_id);
  if (orderLocks.has(oid)) {
    return res.status(409).json({ error: 'Order is being processed, try again later' });
  }
  if (playerLocks.has(telegram_id)) {
    return res.status(409).json({ error: 'Previous transaction in progress, try again' });
  }
  orderLocks.add(oid);
  playerLocks.add(telegram_id);

  try {
    const order = db.getOrder(order_id);
    if (!order || order.status !== 'active') {
      return res.status(400).json({ error: 'Order not found or already filled' });
    }
    if (order.playerId !== telegram_id || isSystemPlayer(order.playerId)) {
      return res.status(400).json({ error: 'This is not your order' });
    }

    const player = db.getOrCreatePlayer(telegram_id);
    const info = getPairInfo(order.pair);
    if (!info) return res.status(400).json({ error: 'Invalid pair on order' });

    // Buy order (bid): refund the remaining escrowed quote currency (free).
    if (order.side === 'buy') {
      const escrow = safeNum(order.escrow);
      if (order.escrowCurrency === 'ton') {
        db.updatePlayer(telegram_id, { tons: +(safeNum(player.tons) + escrow).toFixed(4) });
      } else {
        const playerRes = { ...player.resources };
        playerRes.gold = +(safeNum(playerRes.gold) + escrow).toFixed(1);
        db.updatePlayer(telegram_id, { resources: playerRes });
      }
      db.updateOrder(order_id, { status: 'cancelled', escrow: 0, cancelledAt: Math.floor(Date.now() / 1000) });
      recordCancel(telegram_id); // спуф-трекер (layering)
      console.log(`[market] BID-CANCEL #${order_id}: ${telegram_id} refunded ${escrow} ${order.escrowCurrency}`);
      return res.json({ success: true });
    }

    const returnAmount = order.originalAmount || order.amount;

    if (info.isEggs) {
      // Отмена лота яиц — бесплатно, яйца возвращаются в Склад.
      const updated = db.updatePlayer(telegram_id, { basiliskEggs: Math.max(0, eggBalance(player) + returnAmount) });
      if (!updated) return res.status(500).json({ error: 'Failed to update player' });
    } else if (info.isGoldTon) {
      const skipFee = telegram_id === '<ADMIN_TG_ID>';
      // Gold-pay alternative: charge gold instead of TON. The returned
      // gold (`returnAmount`) is added before the fee is debited so a
      // player can self-fund cancellation from the order itself.
      if (payCurrency === 'gold' && !skipFee) {
        const fee = CANCEL_FEE_GOLD;
        const playerRes = { ...player.resources };
        const goldAfterReturn = safeNum(playerRes.gold) + returnAmount;
        if (goldAfterReturn < fee) {
          return res.status(400).json({ error: `Cancellation costs ${fee} gold (you have ${Math.floor(goldAfterReturn)} after return)` });
        }
        playerRes.gold = +(goldAfterReturn - fee).toFixed(1);
        const updated = db.updatePlayer(telegram_id, { resources: playerRes });
        if (!updated) return res.status(500).json({ error: 'Failed to update player' });
        creditSystem({ gold: fee, source: 'market_cancel_fee_gold' });
      } else {
        const fee = skipFee ? 0 : CANCEL_FEE_TON;
        if (!skipFee && safeNum(player.tons) < CANCEL_FEE_TON) {
          return res.status(400).json({ error: `Cancellation costs ${CANCEL_FEE_TON} GRAM or ${CANCEL_FEE_GOLD} gold` });
        }
        const playerRes = { ...player.resources };
        playerRes.gold = +(safeNum(playerRes.gold) + returnAmount).toFixed(1);
        const upd = { resources: playerRes };
        if (fee > 0) {
          upd.tons = Math.max(0, +(safeNum(player.tons) - fee).toFixed(4));
          upd.walletHistory = addSpendEntry(player, { type: 'market_cancel_fee', amount: fee, note: `Cancel order` });
        }
        const updated = db.updatePlayer(telegram_id, upd);
        if (!updated) return res.status(500).json({ error: 'Failed to update player' });
        if (fee > 0) {
          creditSystem({ tons: fee, source: 'market_cancel_fee' });
          applyKingCommission(fee, telegram_id);
        }
      }
    } else {
      const playerRes = { ...player.resources };
      playerRes[info.sellResource] = +(safeNum(playerRes[info.sellResource]) + returnAmount).toFixed(1);
      const updated = db.updatePlayer(telegram_id, { resources: playerRes });
      if (!updated) return res.status(500).json({ error: 'Failed to update player' });
    }

    db.updateOrder(order_id, { status: 'cancelled', cancelledAt: Math.floor(Date.now() / 1000) });
    recordCancel(telegram_id); // спуф-трекер (layering)
    const payTag = info.isGoldTon ? ` paid:${payCurrency === 'gold' ? `${CANCEL_FEE_GOLD}g` : `${CANCEL_FEE_TON}TON`}` : '';
    console.log(`[market] CANCEL #${order_id}: ${telegram_id} got back ${returnAmount}${returnAmount !== order.amount ? ` (listed ${order.amount})` : ''} ${order.pair}${payTag}`);
    res.json({ success: true });
  } finally {
    orderLocks.delete(oid);
    playerLocks.delete(telegram_id);
  }
});

// GET /api/market/history
router.get('/history', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });

  const { pair } = req.query;
  const allOrders = Object.values(db.data?.orders || {});

  const myTrades = allOrders.filter(o => {
    if (o.kind === 'item') return false;
    if (o.status !== 'filled' && o.status !== 'cancelled') return false;
    if (o.playerId !== telegram_id && o.filledBy !== telegram_id) return false;
    if (pair && o.pair !== pair) return false;
    return true;
  }).sort((a, b) => {
    const aTime = a.filledAt || a.cancelledAt || a.createdAt;
    const bTime = b.filledAt || b.cancelledAt || b.createdAt;
    return bTime - aTime;
  }).slice(0, 50);

  const history = myTrades.map(o => {
    const meta = PAIR_META[o.pair] || {};
    const isSeller = o.playerId === telegram_id;
    const isBuyer = o.filledBy === telegram_id;
    const filledAmount = o.originalAmount || o.amount || 0;
    const totalCost = o.totalCost || +(filledAmount * o.pricePerUnit).toFixed(4);

    return {
      id: o.id,
      pair: o.pair,
      pairMeta: meta,
      status: o.status,
      amount: filledAmount,
      pricePerUnit: o.pricePerUnit,
      totalCost,
      role: o.status === 'cancelled' ? 'seller' : (isSeller ? 'seller' : 'buyer'),
      counterparty: isSeller ? maskName(o.buyerName) : (isSystemPlayer(o.playerId) ? '🏛️ Market' : maskName(o.sellerName || db.getPlayer(o.playerId)?.username)),
      commission: isSeller ? (o.sellerCommission || 0) : (o.buyerCommission || 0),
      createdAt: o.createdAt,
      completedAt: o.filledAt || o.cancelledAt || o.createdAt,
    };
  });

  const totals = { sold: 0, bought: 0, totalSpent: { gold: 0, ton: 0 }, totalEarned: { gold: 0, ton: 0 }, totalCommission: { gold: 0, ton: 0 } };
  for (const t of history) {
    if (t.status !== 'filled') continue;
    const quoteCurrency = (t.pair === 'gold_ton' || t.pair === 'eggs_ton') ? 'ton' : 'gold';
    if (t.role === 'seller') {
      totals.sold++;
      totals.totalEarned[quoteCurrency] += t.totalCost - (t.commission || 0);
      totals.totalCommission[quoteCurrency] += t.commission || 0;
    } else {
      totals.bought++;
      totals.totalSpent[quoteCurrency] += t.totalCost;
      totals.totalCommission.gold += t.commission || 0;
    }
  }

  res.json({ history, totals, pairMeta: PAIR_META });
});

// GET /api/market/stats
router.get('/stats', (req, res) => {
  const activeOrders = db.getActiveOrders(null).filter(o => !isSystemPlayer(o.playerId));
  const allOrders = Object.values(db.data?.orders || {});
  const now = Math.floor(Date.now() / 1000);
  const day = 86400;

  const pairStats = {};
  const globalTotals = { activeOrders: 0, totalVolume: 0, totalValueGold: 0, totalValueTon: 0, uniqueSellers: 0, filledTotal: 0, filledToday: 0, volume24h: 0, value24hGold: 0, value24hTon: 0 };
  const allSellers = new Set();

  for (const p of VALID_PAIRS) {
    const active = activeOrders.filter(o => o.pair === p);
    const filled = allOrders.filter(o => o.pair === p && o.status === 'filled' && !isSystemPlayer(o.playerId));
    const filled24h = filled.filter(o => (o.filledAt || 0) >= now - day);
    const sellers = new Set(active.map(o => o.playerId));
    sellers.forEach(s => allSellers.add(s));

    const stats = computeStats(active);
    pairStats[p] = {
      ...stats,
      filledTotal: filled.length,
      filledToday: filled24h.length,
      volume24h: filled24h.reduce((s, o) => s + o.amount, 0),
      value24h: +filled24h.reduce((s, o) => s + (o.totalCost || o.amount * o.pricePerUnit), 0).toFixed(4),
    };

    const isTon = p === 'gold_ton' || p === 'eggs_ton';
    globalTotals.activeOrders += stats.orderCount;
    globalTotals.totalVolume += stats.totalListed;
    if (isTon) { globalTotals.totalValueTon += stats.totalValue; } else { globalTotals.totalValueGold += stats.totalValue; }
    globalTotals.filledTotal += filled.length;
    globalTotals.filledToday += filled24h.length;
    globalTotals.volume24h += pairStats[p].volume24h;
    if (isTon) { globalTotals.value24hTon += pairStats[p].value24h; } else { globalTotals.value24hGold += pairStats[p].value24h; }
  }
  globalTotals.uniqueSellers = allSellers.size;
  globalTotals.totalValueGold = +globalTotals.totalValueGold.toFixed(1);
  globalTotals.totalValueTon = +globalTotals.totalValueTon.toFixed(4);
  globalTotals.value24hGold = +globalTotals.value24hGold.toFixed(1);
  globalTotals.value24hTon = +globalTotals.value24hTon.toFixed(4);

  res.json({ pairs: pairStats, global: globalTotals, pairMeta: PAIR_META });
});

// GET /api/market/chart?pair=food_gold&period=10m
router.get('/chart', (req, res) => {
  const { pair, period } = req.query;

  const allOrders = Object.values(db.data?.orders || {});
  const now = Math.floor(Date.now() / 1000);

  let bucketSec, maxAge;
  switch (period) {
    case '10m': bucketSec = 60; maxAge = 600; break;
    case '1h':  bucketSec = 300; maxAge = 3600; break;
    case '24h': default: bucketSec = 1800; maxAge = 86400; break;
  }
  const cutoff = now - maxAge;

  if (pair && VALID_PAIRS.includes(pair)) {
    const filled = allOrders
      .filter(o => o.pair === pair && o.status === 'filled' && !isSystemPlayer(o.playerId) && o.filledAt && o.filledAt >= cutoff)
      .sort((a, b) => a.filledAt - b.filledAt);

    const points = buildPricePoints(filled, bucketSec);
    const trades = filled.slice(-10).map(o => ({
      time: o.filledAt,
      price: o.pricePerUnit,
      amount: o.amount,
      total: o.totalCost || +(o.amount * o.pricePerUnit).toFixed(4),
      buyer: maskName(o.buyerName),
    }));

    return res.json({ points, trades });
  }

  const allPoints = {};
  for (const p of VALID_PAIRS) {
    const filled = allOrders
      .filter(o => o.pair === p && o.status === 'filled' && !isSystemPlayer(o.playerId) && o.filledAt && o.filledAt >= cutoff)
      .sort((a, b) => a.filledAt - b.filledAt);
    allPoints[p] = buildPricePoints(filled, bucketSec);
  }
  res.json({ allPoints, pairMeta: PAIR_META });
});

function filterOutliers(prices) {
  if (prices.length < 4) return prices;
  const sorted = [...prices].sort((a, b) => a - b);
  const q1 = sorted[Math.floor(sorted.length * 0.25)];
  const q3 = sorted[Math.floor(sorted.length * 0.75)];
  const iqr = q3 - q1;
  if (iqr <= 0) return prices;
  const lo = q1 - iqr * 3;
  const hi = q3 + iqr * 3;
  return prices.filter(p => p >= lo && p <= hi);
}

function buildPricePoints(filled, bucketSec) {
  if (!filled.length) return [];

  const allPrices = filled.map(o => o.pricePerUnit);
  const cleaned = filterOutliers(allPrices);
  const lo = cleaned.length ? Math.min(...cleaned) * 0.5 : 0;
  const hi = cleaned.length ? Math.max(...cleaned) * 2 : Infinity;

  const buckets = {};
  for (const o of filled) {
    if (o.pricePerUnit < lo || o.pricePerUnit > hi) continue;
    const bk = Math.floor(o.filledAt / bucketSec) * bucketSec;
    if (!buckets[bk]) buckets[bk] = [];
    buckets[bk].push(o.pricePerUnit);
  }
  return Object.entries(buckets)
    .sort(([a], [b]) => a - b)
    .map(([time, prices]) => ({
      t: +time,
      avg: +(prices.reduce((s, p) => s + p, 0) / prices.length).toFixed(6),
      min: +Math.min(...prices).toFixed(6),
      max: +Math.max(...prices).toFixed(6),
    }));
}

export default router;
