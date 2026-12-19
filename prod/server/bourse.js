// ─────────────────────────────────────────────────────────────────────────
// БИРЖА (order-book exchange) — задача Олега (voice 2026-08-24, ПРОД).
//
// «Чтобы по ММ у нас работала биржа, чтобы люди держали ближе к спреду свои
//  средства, и сделать стакан, и вход на биржу тоже сделать 5 тонн».
//
// Отдельный отдел банка рядом с AMM. Вход платный — 5 TON (внутриигровой баланс
// → казна SYSTEM, TON-сток, эмиссии нет). После входа игрок ставит ЛИМИТНЫЕ
// заявки (мейкер-ордера) в СТАКАН наших ММ-пар по выбранной ЦЕНЕ и «держит
// средства у спреда». Чем ближе цена заявки к серединной (mid) цене ММ-коридора —
// тем ВЫШЕ доходность заявки (maker-rebate). Это прямо стимулирует держать
// средства у спреда (задача Олега).
//
// Механика (безопасная для экономики, тот же профиль риска, что у AMM):
//  • Заявка = escrow актива (bid → котировочный, ask → базовый), снятого с
//    баланса игрока. Тело возвращается ЦЕЛИКОМ при снятии заявки (никакого
//    impermanent loss / проскальзывания — это игровой доходный продукт).
//  • Доход («комиссии мейкера») начисляется по времени как % от стоимости заявки
//    в КОТИРОВОЧНОМ активе, УМНОЖЕННЫЙ на близость к спреду:
//        у спреда  → ×MAX_PROX_MULT (богатый rebate),
//        у края    → ×MIN_PROX_MULT (скромный).
//        *_gold пары → доход в ГОЛДЕ (мягкая редистрибуция из казны Дома);
//        *_ton  пары → доход в TON  (из казны SYSTEM, суточный лимит, НЕвыводимый
//                                    lockedTons → это НЕ «движение TON»).
//  • Начисление ленивое (по elapsed) — и при открытой панели (poll), и фоновым
//    тиком для закрытых заявок. Идемпотентно по lastAccrualAt.
//  • В TON-парах доход в TON доступен ТОЛЬКО заявкам, где заэскроен настоящий TON
//    (bid): нельзя фармить TON, не вложив своего TON (как в AMM).
//
// СТАКАН: серверный, вокруг живой цены ММ (getSimPrice) в пределах коридора
// (getSimBand). Показывает синтетическую глубину ММ + СВОИ заявки игрока
// (подсвечены). Цена заявки обязана лежать внутри коридора ММ.
//
// ВАЖНО: все суммы — ИГРОВОЙ голд/ресурсы и внутриигровой TON-баланс. Реального
// движения TON нет: вход-TON → казна, TON-доход невыводимый (locked). Оферта висит.
// ─────────────────────────────────────────────────────────────────────────
import db from './db.js';
import { getSimPrice, getSimBand, getMarketMid } from './mm-market-sim.js';
import { creditSystem } from './system-treasury.js';
import { priceBounds } from './market-guard.js';
import { distributeLiquidityFees, ammRebateEnabled, AMM_REBATE_OFF_MSG } from './amm.js';

export const BOURSE_ENTRY_TON = 5;          // вход в отдел биржи (одноразово, → казна)
export const BOURSE_BASE_YIELD = 0.006;     // базовая доходность ~0.6%/сут (до умножения на близость)
export const BOURSE_MAX_ORDERS = 8;         // до 8 активных заявок на игрока
const BOURSE_TON_YIELD_CAP_PER_DAY = 2;     // суточный лимит TON-дохода ВСЕЙ биржи (из казны)
const MIN_PROX_MULT = 0.5;                  // множитель дохода у КРАЯ коридора
const MAX_PROX_MULT = 2.0;                  // множитель дохода у СПРЕДА (mid)
export const AFERTA = 'Это игровые средства. Всё, что здесь происходит — часть игры Crownville, а не финансовая услуга.';

// Пары биржи = ММ-пары, у которых есть коридор (getSimBand). base — торгуемый
// актив, quote — котировочный (доход и цена в нём). bookLot — номинал уровня
// стакана в единицах base. sides — какие стороны разрешены игроку.
//  • TON-пары: только 'bid' (escrow настоящего TON) — иначе фарм TON без TON.
//  • Голд-пары: обе стороны.
const PAIRS = {
  gold_ton:  { base: 'gold', quote: 'ton',  baseIcon: '🪙', quoteIcon: '💎', baseName: 'Голд', quoteName: 'GRAM',  label: 'Голд / GRAM',   bookLot: 200000, sides: ['bid'] },
  wood_gold: { base: 'wood', quote: 'gold', baseIcon: '🪵', quoteIcon: '🪙', baseName: 'Дерево', quoteName: 'Голд', label: 'Дерево / Голд', bookLot: 800,   sides: ['bid', 'ask'] },
  food_gold: { base: 'food', quote: 'gold', baseIcon: '🍖', quoteIcon: '🪙', baseName: 'Еда',    quoteName: 'Голд', label: 'Еда / Голд',    bookLot: 800,   sides: ['bid', 'ask'] },
  ore_gold:  { base: 'ore',  quote: 'gold', baseIcon: '⛏️', quoteIcon: '🪙', baseName: 'Руда',   quoteName: 'Голд', label: 'Руда / Голд',   bookLot: 800,   sides: ['bid', 'ask'] },
  eggs_gold: { base: 'eggs', quote: 'gold', baseIcon: '🥚', quoteIcon: '🪙', baseName: 'Яйца',   quoteName: 'Голд', label: 'Яйца / Голд',   bookLot: 40,    sides: ['bid', 'ask'] },
};
export const BOURSE_PAIR_IDS = Object.keys(PAIRS);
const DEFAULT_PAIR = 'gold_ton';

// Мин/макс СТОИМОСТИ заявки в единицах quote.
const MIN_VALUE = { gold: 1000, ton: 0.01 };
const MAX_VALUE = { gold: 20_000_000, ton: 100 };
const MIN_FLUSH = { gold: 1, ton: 0.0001 };

function safeNum(v) { return Number.isFinite(v) ? v : 0; }
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function isPair(pair) { return Object.prototype.hasOwnProperty.call(PAIRS, pair); }
function priceDecimals(pair) { return pair === 'gold_ton' ? 10 : 4; }

// ЖИВОЙ курс пары = рыночная середина по реальным ордерам (та же, что у AMM и рынка) —
// единый курс во всех трёх отделах (Olegka 2026-08-30). Больше не «стоит колом».
function getPairPrice(pair) { return getMarketMid(pair); }

// Границы, в которых можно ставить заявку = ровно те же, что и на живом рынке
// (market-guard). Так Биржа и рынок торгуют в ОДНОМ диапазоне. Пары без коридора
// (eggs_gold) — падаем на sim-band.
function pairBounds(pair) {
  const b = priceBounds(pair);
  if (b) return { lo: b.lo, hi: b.hi };
  const band = getSimBand(pair);
  return band ? { lo: band.min, hi: band.max } : null;
}

// Вес близости цены заявки к текущему курсу ∈ [0.05..1] (та же кривая, что в AMM):
// у самого курса = 1, дальше — меньше. Это доля заявки в раздаче реальных комиссий
// («держи ближе к спреду — больше доход»). Отдаётся клиенту как spread-weight %.
const CLOSENESS_HALF = 0.08;
const CLOSENESS_FLOOR = 0.05;
function spreadWeight(pair, price) {
  const mid = getPairPrice(pair);
  if (!(mid > 0) || !(price > 0)) return 1;
  const rel = Math.abs(price - mid) / mid;
  const w = 1 / (1 + Math.pow(rel / CLOSENESS_HALF, 2));
  return clamp(+w.toFixed(4), CLOSENESS_FLOOR, 1);
}

// Владелец (Olegka <ADMIN_TG_ID>, 2026-09-15): его компенсационная бронь тратится на
// покупку голда и на Бирже (парная к рынку правка). У остальных бронь заперта.
const GOLD_BUY_UNLOCK_OWNER_ID = '<ADMIN_TG_ID>';
function spendableTons(player) {
  const total = safeNum(Number(player?.tons));
  const locked = Math.max(0, safeNum(Number(player?.lockedTons)));
  if (String(player?.telegram_id ?? player?.id) === GOLD_BUY_UNLOCK_OWNER_ID) return Math.max(0, +total.toFixed(4));
  return Math.max(0, +(total - locked).toFixed(4));
}

function assetBalance(player, kind) {
  if (kind === 'ton') return spendableTons(player);
  if (kind === 'eggs') return Math.floor(safeNum(Number(player?.basiliskEggs)));
  return Math.floor(safeNum(Number(player?.resources?.[kind])));
}

function debitAsset(tid, kind, amt) {
  const p = db.getOrCreatePlayer(tid);
  if (kind === 'ton') { db.updatePlayer(tid, { tons: +(safeNum(Number(p.tons)) - amt).toFixed(4) }); return; }
  if (kind === 'eggs') { db.updatePlayer(tid, { basiliskEggs: Math.max(0, Math.floor(safeNum(Number(p.basiliskEggs)) - amt)) }); return; }
  const res = { ...(p.resources || {}) };
  res[kind] = Math.max(0, +(safeNum(Number(res[kind])) - amt).toFixed(1));
  db.updatePlayer(tid, { resources: res, _noLootSkim: true });
}

function creditPrincipal(tid, kind, amt) {
  if (!(amt > 0)) return;
  const p = db.getOrCreatePlayer(tid);
  if (kind === 'ton') { db.updatePlayer(tid, { tons: +(safeNum(Number(p.tons)) + amt).toFixed(4) }); return; }
  if (kind === 'eggs') { db.updatePlayer(tid, { basiliskEggs: Math.floor(safeNum(Number(p.basiliskEggs)) + amt) }); return; }
  const res = { ...(p.resources || {}) };
  res[kind] = +(safeNum(Number(res[kind])) + amt).toFixed(1);
  db.updatePlayer(tid, { resources: res, _noLootSkim: true });
}

// ── Начисление дохода = раздача РЕАЛЬНЫХ торговых комиссий (Olegka 2026-08-30) ──
// Больше НИКАКОГО дохода «от балды» по времени. Заявки Биржи — такие же поставщики
// ликвидности, как AMM-позиции: единый распределитель (amm.distributeLiquidityFees)
// раздаёт накопленные РЕАЛЬНЫЕ комиссии пары (пул ammFeePool, наполняется только
// сделками рынка/Биржи/ММ) всем поставщикам пропорционально стоимости их ликвидности
// × близости к спреду, и начисляет долю Биржи прямо на баланс игрока (earnedQuote).
// Нет сделок → нет дохода. Здесь просто запускаем раздачу и отдаём свежие заявки.
function accruePlayer(tid) {
  try { distributeLiquidityFees(false); } catch (e) { console.error('[bourse] distribute', e.message); }
  const p = db.getPlayer(tid);
  return Array.isArray(p?.bourseOrders) ? p.bourseOrders : [];
}

function activeIds() {
  const arr = db.getSetting('bourseActivePlayerIds');
  return Array.isArray(arr) ? arr.map(String) : [];
}
function addActiveId(tid) {
  const s = new Set(activeIds()); s.add(String(tid));
  db.setSetting('bourseActivePlayerIds', [...s]);
}
function pruneActiveId(tid) {
  const s = new Set(activeIds()); s.delete(String(tid));
  db.setSetting('bourseActivePlayerIds', [...s]);
}

// ── Стакан (order book): НАСТОЯЩИЙ — из живых ордеров рынка + свои заявки ──────
// Olegka 2026-08-30: «сделай стакан как настоящую банковскую систему». Раньше книга
// была синтетической (6 выдуманных уровней вокруг замороженного sim-курса) и стояла
// колом. Теперь строим её из РЕАЛЬНЫХ активных ордеров рынка той же пары (те же лоты,
// что видят игроки в отделе «Рынок»): продажи → asks, покупки (bid) → bids. Свои
// заявки Биржи подсвечиваем (mine). Пары без реального рынка (eggs_gold — chart-only)
// падают на синтетическую глубину вокруг курса, чтобы книга не была пустой.
function aggLevels(rows, dec, gold) {
  const map = new Map();
  for (const o of rows || []) {
    const px = +safeNum(o.pricePerUnit).toFixed(dec);
    if (!(px > 0)) continue;
    map.set(px, safeNum(map.get(px)) + safeNum(o.amount));
  }
  return [...map.entries()].map(([price, size]) => ({ price, size: +size.toFixed(gold ? 0 : 1), mine: false }));
}
function synthDepth(pair, level, total) {
  const cfg = PAIRS[pair];
  const f = 1 - 0.6 * ((level - 1) / Math.max(1, total - 1));
  return Math.max(1, Math.round(cfg.bookLot * f));
}

function buildBook(pair, orders) {
  const cfg = PAIRS[pair];
  const mid = getPairPrice(pair);
  if (!cfg || !(mid > 0)) return null;
  const dec = priceDecimals(pair);
  const gold = cfg.base === 'gold';
  const DEPTH = 8;

  let asks = [], bids = [];
  try { asks = aggLevels(db.getActiveOrders(pair), dec, gold); } catch (_) { /* ignore */ }
  try { bids = aggLevels(db.getActiveBuyOrders(pair), dec, gold); } catch (_) { /* ignore */ }
  // Оставляем ближайшие к курсу уровни: лучшие asks (снизу вверх), лучшие bids (сверху вниз).
  asks = asks.filter((l) => l.price > 0).sort((a, b) => a.price - b.price).slice(0, DEPTH);
  bids = bids.filter((l) => l.price > 0).sort((a, b) => b.price - a.price).slice(0, DEPTH);

  // Нет живого рынка по паре (chart-only) — синтетическая глубина вокруг курса в коридоре.
  if (!asks.length && !bids.length) {
    const band = getSimBand(pair);
    if (band) {
      for (let i = 1; i <= 6; i++) {
        const f = i / 6.5;
        asks.push({ price: +(mid + (band.max - mid) * f).toFixed(dec), size: synthDepth(pair, i, 6), mine: false });
        bids.push({ price: +(mid - (mid - band.min) * f).toFixed(dec), size: synthDepth(pair, i, 6), mine: false });
      }
    }
  }

  // Наложить свои заявки Биржи на ближайший уровень нужной стороны (или добавить свой).
  for (const o of orders) {
    if (o.pair !== pair) continue;
    const arr = o.side === 'ask' ? asks : bids;
    const opx = +safeNum(o.price).toFixed(dec);
    let lvl = arr.find((x) => Math.abs(x.price - opx) < Math.pow(10, -dec) * 5);
    if (!lvl) { lvl = { price: opx, size: 0, mine: false }; arr.push(lvl); }
    lvl.size = +(lvl.size + safeNum(o.baseSize)).toFixed(gold ? 0 : 1);
    lvl.mine = true;
  }

  const bestAsk = asks.length ? Math.min(...asks.map((a) => a.price)) : null;
  const bestBid = bids.length ? Math.max(...bids.map((b) => b.price)) : null;
  // Отображение: asks по убыванию (лучшая=низ, у спреда), bids по убыванию (лучшая=верх).
  asks.sort((a, b) => b.price - a.price);
  bids.sort((a, b) => b.price - a.price);
  const spreadPct = (bestAsk > 0 && bestBid > 0)
    ? +(((bestAsk - bestBid) / mid) * 100).toFixed(2)
    : (bestAsk > 0 ? +(((bestAsk - mid) / mid) * 200).toFixed(2) : 0);
  return { pair, mid: +mid.toFixed(dec), spreadPct: Math.max(0, spreadPct), asks, bids };
}

// ── Публичное API ──

function orderView(o) {
  const cfg = PAIRS[o.pair];
  // «yieldPct» теперь = ВЕС БЛИЗОСТИ к спреду в % (доля заявки в раздаче реальных
  // комиссий пары): 100% у самого курса → меньше по мере ухода. Не фикс-%/сутки.
  const weightPct = +(spreadWeight(o.pair, safeNum(o.price)) * 100).toFixed(0);
  return {
    id: o.id,
    pair: o.pair,
    label: cfg.label,
    side: o.side,
    price: +safeNum(o.price).toFixed(priceDecimals(o.pair)),
    baseSize: +safeNum(o.baseSize).toFixed(cfg.base === 'gold' ? 0 : 1),
    valueQuote: +(safeNum(o.baseSize) * safeNum(o.price)).toFixed(cfg.quote === 'ton' ? 4 : 1),
    baseIcon: cfg.baseIcon, quoteIcon: cfg.quoteIcon,
    baseName: cfg.baseName, quoteName: cfg.quoteName,
    earnedQuote: +safeNum(o.earnedQuote).toFixed(cfg.quote === 'ton' ? 4 : 1),
    yieldPct: weightPct,          // ← спред-вес %, не «%/сутки»
    spreadWeightPct: weightPct,
    createdAt: o.createdAt,
  };
}

export function bourseState(player, tid, selPair) {
  accruePlayer(tid);
  const fresh = db.getPlayer(tid) || player;
  const orders = Array.isArray(fresh.bourseOrders) ? fresh.bourseOrders : [];
  const pair = isPair(selPair) ? selPair : DEFAULT_PAIR;
  const pairs = BOURSE_PAIR_IDS.map((pid) => {
    const cfg = PAIRS[pid];
    const price = getPairPrice(pid);
    // Границы заявок = тот же торговый диапазон, что и на живом рынке (единый коридор).
    const b = pairBounds(pid);
    return {
      pair: pid, label: cfg.label,
      base: cfg.base, quote: cfg.quote,
      baseIcon: cfg.baseIcon, quoteIcon: cfg.quoteIcon,
      baseName: cfg.baseName, quoteName: cfg.quoteName,
      sides: cfg.sides,
      price: price ? +price.toFixed(priceDecimals(pid)) : null,
      bandMin: b ? +b.lo.toFixed(priceDecimals(pid)) : null,
      bandMax: b ? +b.hi.toFixed(priceDecimals(pid)) : null,
      minValue: MIN_VALUE[cfg.quote], maxValue: MAX_VALUE[cfg.quote],
      balBase: assetBalance(fresh, cfg.base),
      balQuote: cfg.quote === 'ton' ? +spendableTons(fresh).toFixed(4) : assetBalance(fresh, cfg.quote),
    };
  });
  return {
    entryTon: BOURSE_ENTRY_TON,
    entryPaid: !!fresh.bourseEntryPaid,
    feeSharePct: 50,             // доля реальных торговых комиссий, что делится поставщикам ликвидности
    baseYieldPct: +(BOURSE_BASE_YIELD * 100).toFixed(2),
    minProxMult: MIN_PROX_MULT, maxProxMult: MAX_PROX_MULT,
    maxOrders: BOURSE_MAX_ORDERS,
    tons: +spendableTons(fresh).toFixed(4),
    pairs,
    book: buildBook(pair, orders),
    orders: orders.map(orderView),
    aferta: AFERTA,
  };
}

// Оплатить вход в отдел биржи (5 TON, одноразово). Идемпотентно.
export function payBourseEntry(player, tid) {
  if (!ammRebateEnabled()) return { error: AMM_REBATE_OFF_MSG };
  const p = db.getOrCreatePlayer(tid);
  if (p.bourseEntryPaid) return { ok: true, alreadyPaid: true, tons: +spendableTons(p).toFixed(4) };
  const tons = spendableTons(p);
  if (tons < BOURSE_ENTRY_TON) {
    return { error: `Не хватает GRAM: нужно ${BOURSE_ENTRY_TON} GRAM для входа на биржу`, need: BOURSE_ENTRY_TON, have: +tons.toFixed(4) };
  }
  const next = +(safeNum(Number(p.tons)) - BOURSE_ENTRY_TON).toFixed(4);
  db.updatePlayer(tid, { tons: next, bourseEntryPaid: true });
  if (player) { player.tons = next; player.bourseEntryPaid = true; }
  try { creditSystem({ tons: BOURSE_ENTRY_TON, source: 'bourse_entry' }); } catch (_) { /* некритично */ }
  return { ok: true, tons: +spendableTons(db.getPlayer(tid)).toFixed(4) };
}

// Поставить лимитную заявку в стакан.
export function boursePlace(player, tid, pair, side, priceRaw, baseSizeRaw) {
  if (!ammRebateEnabled()) return { error: AMM_REBATE_OFF_MSG };
  const p = db.getOrCreatePlayer(tid);
  if (!p.bourseEntryPaid) return { error: `Сначала оплати вход на биржу (${BOURSE_ENTRY_TON} GRAM)` };
  if (!isPair(pair)) return { error: 'Неизвестная пара' };
  const cfg = PAIRS[pair];
  if (!cfg.sides.includes(side)) return { error: 'Эта сторона недоступна для пары' };
  const orders = Array.isArray(p.bourseOrders) ? p.bourseOrders : [];
  if (orders.length >= BOURSE_MAX_ORDERS) return { error: `Максимум ${BOURSE_MAX_ORDERS} заявок. Сними одну, чтобы поставить новую.` };

  const mid = getPairPrice(pair);
  const b = pairBounds(pair);
  if (!(mid > 0) || !b) return { error: 'Рыночный курс пары ещё не готов, попробуй позже' };

  const price = +safeNum(Number(priceRaw)).toFixed(priceDecimals(pair));
  if (!(price > 0)) return { error: 'Укажи цену заявки' };
  if (price < b.lo || price > b.hi) {
    return { error: `Цена вне торгового коридора: держи в пределах ${b.lo.toFixed(priceDecimals(pair))}…${b.hi.toFixed(priceDecimals(pair))}` };
  }

  const baseSize = cfg.base === 'gold' ? Math.floor(safeNum(Number(baseSizeRaw))) : +safeNum(Number(baseSizeRaw)).toFixed(1);
  if (!(baseSize > 0)) return { error: `Укажи объём в ${cfg.baseName}` };

  const valueQuote = baseSize * price;
  if (valueQuote < MIN_VALUE[cfg.quote]) return { error: `Минимальная заявка — ${MIN_VALUE[cfg.quote]} ${cfg.quoteName} по стоимости` };
  if (valueQuote > MAX_VALUE[cfg.quote]) return { error: `Максимальная заявка — ${MAX_VALUE[cfg.quote].toLocaleString('ru-RU')} ${cfg.quoteName} по стоимости` };

  // Что эскроим: bid → котировочный (quote = value), ask → базовый (base = baseSize).
  const escrowKind = side === 'bid' ? cfg.quote : cfg.base;
  const escrowAmt = side === 'bid' ? (cfg.quote === 'ton' ? +valueQuote.toFixed(4) : Math.floor(valueQuote)) : baseSize;
  const haveEscrow = escrowKind === 'ton' ? spendableTons(p) : assetBalance(p, escrowKind);
  if (escrowAmt > haveEscrow) return { error: `Не хватает ${side === 'bid' ? cfg.quoteName : cfg.baseName} для заявки (нужно ${escrowAmt})` };

  debitAsset(tid, escrowKind, escrowAmt);

  const fresh = db.getPlayer(tid);
  const seq = Math.floor(safeNum(fresh.bourseSeq)) + 1;
  const o = {
    id: `bx_${seq}`,
    pair, side, price, baseSize,
    escrowKind, escrowAmt,
    createdAt: Math.floor(Date.now() / 1000),
    lastAccrualAt: Math.floor(Date.now() / 1000),
    pendingQuote: 0, earnedQuote: 0,
  };
  const list = Array.isArray(fresh.bourseOrders) ? fresh.bourseOrders.slice() : [];
  list.push(o);
  db.updatePlayer(tid, { bourseOrders: list, bourseSeq: seq });
  addActiveId(tid);
  return { ok: true, order: orderView(o), tons: +spendableTons(db.getPlayer(tid)).toFixed(4) };
}

// Снять заявку: добить доход и вернуть эскроу-тело на баланс.
export function bourseCancel(player, tid, orderId) {
  accruePlayer(tid);
  const p = db.getPlayer(tid);
  const list = Array.isArray(p?.bourseOrders) ? p.bourseOrders : [];
  const idx = list.findIndex((x) => String(x.id) === String(orderId));
  if (idx < 0) return { error: 'Заявка не найдена' };
  const o = list[idx];
  const cfg = PAIRS[o.pair];

  if (safeNum(o.escrowAmt) > 0) creditPrincipal(tid, o.escrowKind, safeNum(o.escrowAmt));

  const fresh = db.getPlayer(tid);
  const newList = (Array.isArray(fresh.bourseOrders) ? fresh.bourseOrders : []).filter((x) => String(x.id) !== String(orderId));
  db.updatePlayer(tid, { bourseOrders: newList });
  if (!newList.length) pruneActiveId(tid);

  return {
    ok: true,
    returnedKind: o.escrowKind === 'ton' ? 'GRAM' : (o.escrowKind === 'gold' ? 'Голд' : cfg.baseName),
    returnedAmt: +safeNum(o.escrowAmt).toFixed(o.escrowKind === 'ton' ? 4 : (o.escrowKind === 'gold' ? 0 : 1)),
    earnedQuote: +safeNum(o.earnedQuote).toFixed(cfg.quote === 'ton' ? 4 : 1),
    quoteName: cfg.quoteName,
    tons: +spendableTons(db.getPlayer(tid)).toFixed(4),
  };
}

// Фоновый тик: раздать накопленные РЕАЛЬНЫЕ комиссии поставщикам ликвидности
// (единый распределитель AMM+Биржа) и почистить реестр от игроков без заявок.
export function tickBourse() {
  try { distributeLiquidityFees(true); } catch (e) { console.error('[bourse] distribute', e.message); }
  const ids = activeIds();
  if (!ids.length) return;
  for (const tid of ids) {
    try {
      const p = db.getPlayer(tid);
      if (!p || !Array.isArray(p.bourseOrders) || !p.bourseOrders.length) pruneActiveId(tid);
    } catch (e) { console.error('[bourse] prune', tid, e.message); }
  }
}
