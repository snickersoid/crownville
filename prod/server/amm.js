// ─────────────────────────────────────────────────────────────────────────
// AMM — автоматический маркет-мейкер (задача Олега, voice 2026-08-24, ПРОД).
//
// Отдельный раздел в банке. Вход платный — 5 TON (внутриигровой баланс → казна
// SYSTEM, TON-сток, эмиссии нет). После входа игрок берёт ЛЮБУЮ нашу пару
// (gold_ton / eggs_ton / eggs_gold / wood_gold / food_gold / ore_gold), кладёт
// туда ликвидность по текущей рыночной цене (±параллельно рынку) и «подключает»
// свой автоматический маркет-мейкер. Он не видит, КАК тот работает — просто видит,
// как его баланс потихоньку прибавляется («либо голда чуть-чуть, либо тонн чуть-чуть»).
//
// Механика (безопасная для экономики):
//  • Позиция = escrow двух активов пары (base + quote), снятых с баланса игрока.
//    Тело позиции возвращается ЦЕЛИКОМ при выводе (никакого impermanent loss —
//    это игровой доходный продукт «как у Олега», а не биржевой риск).
//  • Доходность («комиссии ММ») начисляется по времени как небольшой % от
//    стоимости позиции в КОТИРОВОЧНОМ активе пары (quote):
//        *_gold пары → доход в ГОЛДЕ  (мягкая эмиссия голда; голд в избытке,
//                                       ~компенсирует демередж — см. bank.js);
//        *_ton  пары → доход в TON    (берётся из казны SYSTEM, НЕ эмитим;
//                                       жёсткий суточный лимит; TON-доход
//                                       НЕвыводимый — идёт в lockedTons, только
//                                       для игры, значит это НЕ «движение TON»).
//  • ДОХОД КОПИТСЯ В САМОМ ММ (задача Олега, скрин 2026-08-24): начисленное НЕ
//    капает в руки, а держится в позиции (heldQuote) и снимается ВМЕСТЕ с телом
//    при закрытии позиции. Из казны доход всё равно «реализуется» по времени
//    (чтобы суточный TON-лимит считался честно и не было провала на выводе), но
//    лежит в ММ до закрытия — игрок видит, как копится, и забирает всё разом.
//  • Начисление ленивое (по elapsed) — идёт и при открытой панели (poll), и
//    фоновым тиком для закрытых позиций. Идемпотентно по lastAccrualAt.
//
// ВАЖНО: все суммы — ИГРОВОЙ голд и внутриигровой TON-баланс. Реального движения
// TON тут нет: вход-TON уходит в казну, TON-доход невыводимый (locked). Везде
// висит оферта, что это часть игры.
// ─────────────────────────────────────────────────────────────────────────
import db from './db.js';
import { getSimPrice, getMarketMid } from './mm-market-sim.js';
import { creditSystem, debitSystem } from './system-treasury.js';

export const AMM_ENTRY_TON = 5;             // вход в отдел ММ (одноразово, → казна)
export const AMM_MAX_POSITIONS = 6;         // до 6 активных позиций на игрока
const AMM_TON_YIELD_CAP_PER_DAY = 12;       // суточный лимит TON-дохода ВСЕХ ММ (из казны); override: setting ammTonYieldCapPerDay
// Реальные торговые TON-комиссии копятся в пуле gold_ton/eggs_ton быстрее, чем
// раздаются при капе 3/сут → пул рос (13+ TON), а LP флагманской пары gold_ton
// видели «0 добычи полдня» (Olegka 2026-08-30). Подняли кап до 12/сут — это
// ПРОХОД уже собранной комиссии к LP, не новая эмиссия TON; казна с запасом.
function ammTonYieldCap() {
  const v = safeNum(db.getSetting('ammTonYieldCapPerDay'));
  return v > 0 ? v : AMM_TON_YIELD_CAP_PER_DAY;
}

// ── Доход ЛП = доля РЕАЛЬНОЙ торговой комиссии пары (Oleg 2026-08-25) ──────────
// Владелец: «почему АММ платит из бюджета Дома? он должен участвовать в реальных
// торгах и распределять прибыль ПО МЕРЕ ТОРГОВ, а не от балды». Поэтому доход ЛП
// больше НЕ флэт %/сутки из казны. Каждая реальная сделка по паре (рынок/биржа/ММ)
// платит комиссию в казну; её quote-доля × AMM_LP_FEE_SHARE откладывается в пул
// пары ammFeePool (наполняет system-treasury.js — единая точка сбора комиссий),
// а мы распределяем накопленное между ЛП пропорционально их ликвидности в паре.
// Нет сделок → нет комиссии → нет дохода (в отличие от прежней эмиссии «от балды»).
export const AMM_LP_FEE_SHARE = 0.5;        // (справочно; фактический сбор — в system-treasury.js)
const AMM_DISTRIBUTE_THROTTLE_MS = 15_000;  // не чаще раза в 15с из поллинга панели

// ── «Заработок ближе к спреду» — концентрированная ликвидность (Olegka 2026-08-28) ──
// Задача Олега: «сделай, чтобы платили тем больше, чем ближе цена позиции к текущему
// курсу — как в Uniswap v3 (liquidity mining / maker-rebates)». Реализуем весом
// БЛИЗОСТИ: доля ЛП в раздаче комиссий = стоимость позиции × вес близости её цены
// входа к текущему рыночному курсу пары. Ликвидность у самого спреда получает полный
// вес, а «уехавшая» от курса — почти ничего (пол CLOSENESS_FLOOR). Это стимулирует
// держать ликвидность там, где реально идут сделки (пере-центрировать позицию).
const CLOSENESS_HALF = 0.08;   // на 8% в сторону от курса вес падает вдвое
const CLOSENESS_FLOOR = 0.05;  // «далеко от цены — почти не платят», но не в ноль

// ── Боты на каждой AMM-позиции: «деньги реально работают на курс» (Olegka 2026-08-28) ──
// Задача Олега: «поставь на каждую AMM-позицию несколько ботов, чтобы они торговали
// этими деньгами и создавали ценность золоту». На каждую позицию сажаем AMM_BOTS_PER_POSITION
// ботов: по реальному времени они «прокручивают» ликвидность позиции на её паре
// (внутренняя торговля — тела эскроу НЕ тратятся, реального движения TON нет), и с
// прокрученного объёма капает комиссия в пул пары ammFeePool. Чем больше ликвидности и
// чем ближе она к спреду — тем больше объём ботов → больше комиссий (которые тут же
// раздаются ЛП с тем же весом близости). Так деньги в AMM «работают»: создают оборот
// и спрос на голд, а не лежат мёртвым грузом.
const AMM_BOTS_PER_POSITION = 3;
const AMM_BOT_TURNOVER_PER_DAY = 3;     // сколько раз в сутки боты прокручивают тело позиции
const AMM_BOT_FEE_RATE = 0.002;         // комиссия с прокрученного объёма → в пул ЛП
// Итог: ≈ 3·3·0.002 = 1.8% стоимости позиции в сутки в комиссиях У САМОГО СПРЕДА
// (падает с весом близости к полу CLOSENESS_FLOOR·1.8%). Голд-выплата — редистрибуция
// из казны (флорится балансом казны), TON — под общим суточным TON-капом раздачи.
const AMM_BOTS_MIN_INTERVAL_MS = 20_000; // не гоняем ботов чаще раза в 20с (батчим начисление)
const AMM_BOT_MAX_ELAPSED_MS = 3_600_000; // не начисляем больше чем за 1ч простоя (анти-скачок)
const AMM_FEE_POOL_CAP = { gold: 50_000_000, ton: 100 }; // потолок пула (на случай паузы без ЛП)
export const AFERTA = 'Это игровые средства. Всё, что здесь происходит — часть игры Crownville, а не финансовая услуга.';

// Пары и их активы. base = продаваемый актив, quote = котировочный (доход в нём).
// price = сколько QUOTE за 1 BASE (совпадает с определением цен в mm-market-sim).
const PAIRS = {
  gold_ton:  { base: 'gold', quote: 'ton',  baseIcon: '🪙', quoteIcon: '💎', baseName: 'Голд', quoteName: 'GRAM',  label: 'Голд / GRAM' },
  eggs_ton:  { base: 'eggs', quote: 'ton',  baseIcon: '🥚', quoteIcon: '💎', baseName: 'Яйца', quoteName: 'GRAM',  label: 'Яйца / GRAM' },
  eggs_gold: { base: 'eggs', quote: 'gold', baseIcon: '🥚', quoteIcon: '🪙', baseName: 'Яйца', quoteName: 'Голд', label: 'Яйца / Голд' },
  wood_gold: { base: 'wood', quote: 'gold', baseIcon: '🪵', quoteIcon: '🪙', baseName: 'Дерево', quoteName: 'Голд', label: 'Дерево / Голд' },
  food_gold: { base: 'food', quote: 'gold', baseIcon: '🍖', quoteIcon: '🪙', baseName: 'Еда', quoteName: 'Голд', label: 'Еда / Голд' },
  ore_gold:  { base: 'ore',  quote: 'gold', baseIcon: '⛏️', quoteIcon: '🪙', baseName: 'Руда', quoteName: 'Голд', label: 'Руда / Голд' },
};
export const AMM_PAIR_IDS = Object.keys(PAIRS);

// Мин/макс СТОИМОСТИ позиции в единицах quote (бережём от копеечных и от гигантских).
// Голд-потолок высокий: доход по голд-парам платит казна Дома (redistribution, не
// свежая эмиссия), голд в избытке. Живой авто-баланс подставляет вторую сторону
// равной по стоимости, поэтому суммарная стоимость двусторонней позиции = ~2× от
// стороны — при потолке 20M кит не мог открыть даже среднюю позицию (жалоба Дрона).
// 2026-08-25: Дрон уточнил — речь про биржу ресурсов, хочет «выкупить долю на 400млн
// голд». Потолок 200M блокировал такую долю (а с двусторонним 2× — и подавно). Подняли
// до 1B: тело в эскроу возвращается целиком, доход = доля бонусного пула реальных
// комиссий пары (не свежая эмиссия), TON-доход капается и невыводимый → безопасно.
const MIN_VALUE = { gold: 1000, ton: 0.01 };
const MAX_VALUE = { gold: 1_000_000_000, ton: 100 };
// Порог выплаты дохода (не крошим до нулей округлением, не спамим БД).
const MIN_FLUSH = { gold: 1, ton: 0.0001 };

function safeNum(v) { return Number.isFinite(v) ? v : 0; }
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function isPair(pair) { return Object.prototype.hasOwnProperty.call(PAIRS, pair); }

// ── KILL-SWITCH: AMM + Ребейт временно ВЫКЛЮЧЕНЫ (Olegka 2026-08-31 «Ребейт и АММ
// пока отключи»). Пока флаг ammRebateEnabled != true — НЕ раздаём доход (rebate/
// yield) ни AMM-позициям, ни заявкам Биржи и НЕ открываем новые позиции/заявки/входы.
// ТЕЛА эскроу игроков не трогаем: закрытие позиции (ammWithdraw) и снятие заявки
// (bourseCancel) возвращают вложенное ЦЕЛИКОМ. Включить обратно (когда рынок готов
// к чистому свопу Голд↔TON): db.setSetting('ammRebateEnabled', true).
export function ammRebateEnabled() {
  return db.getSetting('ammRebateEnabled') === true;
}
export const AMM_REBATE_OFF_MSG = 'Отдел временно на техобслуживании. Открытые позиции/заявки можно закрыть — тело вернётся целиком.';

// Цена пары: quote за 1 base. Берём ЖИВУЮ рыночную середину (getMarketMid) — ту же,
// что и Биржа, и рынок → единый курс во всех трёх отделах (Olegka 2026-08-30). eggs_ton
// выводим как (голд за яйцо) × (TON за голд). null — если фид ещё не готов.
function getPairPrice(pair) {
  if (pair === 'eggs_ton') {
    const eg = getMarketMid('eggs_gold');
    const gt = getMarketMid('gold_ton');
    return (eg && gt) ? eg * gt : null;
  }
  return getMarketMid(pair);
}

// Цена входа позиции (quote за 1 base). Новые позиции хранят entryPrice (курс на
// момент открытия). Легаси/односторонние — выводим из соотношения тел, иначе 0 (=неизвестна).
function positionPrice(pos) {
  const ep = safeNum(pos.entryPrice);
  if (ep > 0) return ep;
  const b = safeNum(pos.base), q = safeNum(pos.quote);
  return (b > 0 && q > 0) ? q / b : 0;
}

// Вес БЛИЗОСТИ цены entry к текущему курсу cur ∈ [CLOSENESS_FLOOR..1]: у курса = 1,
// на CLOSENESS_HALF в сторону — 0.5, далеко — к полу. Общий для AMM-позиций и
// заявок Биржи (единое правило «ближе к спреду — больше доля комиссий»).
function closenessForPrice(entry, cur) {
  if (!(cur > 0) || !(entry > 0)) return 1;
  const rel = Math.abs(entry - cur) / cur;
  const w = 1 / (1 + Math.pow(rel / CLOSENESS_HALF, 2));
  return clamp(+w.toFixed(4), CLOSENESS_FLOOR, 1);
}
// Вес близости AMM-позиции: неизвестна цена входа → полный вес.
function closenessWeight(pair, pos, priceArg) {
  const cur = priceArg != null ? priceArg : getPairPrice(pair);
  const pp = positionPrice(pos);
  if (!(pp > 0)) return 1;
  return closenessForPrice(pp, cur);
}

// Взвешенная (по близости) стоимость позиции в quote — база и раздачи комиссий, и
// объёма ботов. Ликвидность у спреда «весит» больше, уехавшая — почти ничего.
function weightedValue(pair, pos, price) {
  const val = safeNum(pos.base) * price + safeNum(pos.quote);
  if (!(val > 0)) return 0;
  return val * closenessWeight(pair, pos, price);
}

// Неснимаемый (бонусный) TON не участвует как «живой» — вход/депозит берём только
// со спендебельного остатка (tons - lockedTons), как на рынке.
function spendableTons(player) {
  const total = safeNum(Number(player?.tons));
  const locked = Math.max(0, safeNum(Number(player?.lockedTons)));
  return Math.max(0, +(total - locked).toFixed(4));
}

function assetBalance(player, kind) {
  if (kind === 'ton') return spendableTons(player);
  if (kind === 'eggs') return Math.floor(safeNum(Number(player?.basiliskEggs)));
  return Math.floor(safeNum(Number(player?.resources?.[kind])));
}

// Списать актив с игрока (депозит/эскроу). amt>0.
function debitAsset(tid, kind, amt) {
  const p = db.getOrCreatePlayer(tid);
  if (kind === 'ton') { db.updatePlayer(tid, { tons: +(safeNum(Number(p.tons)) - amt).toFixed(4) }); return; }
  if (kind === 'eggs') { db.updatePlayer(tid, { basiliskEggs: Math.max(0, Math.floor(safeNum(Number(p.basiliskEggs)) - amt)) }); return; }
  const res = { ...(p.resources || {}) };
  res[kind] = Math.max(0, +(safeNum(Number(res[kind])) - amt).toFixed(1));
  db.updatePlayer(tid, { resources: res, _noLootSkim: true });
}

// Вернуть эскроу-тело на баланс (вывод позиции). _noLootSkim — это собственное
// тело игрока, скимить его в «склад грабежа» нельзя.
function creditPrincipal(tid, kind, amt) {
  if (!(amt > 0)) return;
  const p = db.getOrCreatePlayer(tid);
  if (kind === 'ton') { db.updatePlayer(tid, { tons: +(safeNum(Number(p.tons)) + amt).toFixed(4) }); return; }
  if (kind === 'eggs') { db.updatePlayer(tid, { basiliskEggs: Math.floor(safeNum(Number(p.basiliskEggs)) + amt) }); return; }
  const res = { ...(p.resources || {}) };
  res[kind] = +(safeNum(Number(res[kind])) + amt).toFixed(1);
  db.updatePlayer(tid, { resources: res, _noLootSkim: true });
}

// ── Суточный лимит TON-дохода (казна не должна осушаться) ──
function _mskDate() { return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' }); }
function _tonYieldToday() {
  const rec = db.getSetting('ammTonYieldDay');
  return (rec && rec.date === _mskDate()) ? safeNum(rec.spent) : 0;
}
function _addTonYieldToday(amt) {
  const today = _mskDate();
  const rec = db.getSetting('ammTonYieldDay');
  const base = (rec && rec.date === today) ? safeNum(rec.spent) : 0;
  db.setSetting('ammTonYieldDay', { date: today, spent: +(base + safeNum(amt)).toFixed(4) });
}

// «Реализовать» доход из казны в quote-активе. Возвращает СКОЛЬКО реально снято
// из казны (в quote). ВАЖНО: игроку в руки НЕ кладём — доход копится в позиции
// (heldQuote) и выдаётся только при закрытии (см. creditHeldYield / ammWithdraw).
//  • gold → мягкая эмиссия голда из казны Дома (голд в избытке);
//  • ton  → из казны SYSTEM, в пределах суточного лимита.
function realizeYield(kind, amt) {
  if (!(amt >= MIN_FLUSH[kind])) return 0;
  if (kind === 'ton') {
    const room = ammTonYieldCap() - _tonYieldToday();
    const sys = safeNum(Number(db.getPlayer('SYSTEM')?.tons));
    const pay = +Math.min(amt, room, sys).toFixed(4);
    if (!(pay >= MIN_FLUSH.ton)) return 0; // нет лимита/казны — оставим в pending
    debitSystem({ tons: pay, source: 'amm_yield' });
    _addTonYieldToday(pay);
    return pay;
  }
  // gold — платит казна Дома (redistribution, не свежая эмиссия): у казны голда с
  // избытком, а входные 5 TON + эскроу тел позиций дают буфер. debitSystem флорит 0.
  const pay = +amt.toFixed(1);
  debitSystem({ gold: pay, source: 'amm_yield' });
  return pay;
}

// Выдать накопленный в позиции доход игроку при ЗАКРЫТИИ (тело уже реализовано из
// казны в realizeYield). ton — ВЫВОДИМЫЙ обычный TON (Olegka 2026-08-28: доход с
// AMM/Биржи идёт в обычный баланс, а не в невыводимую бронь lockedTons); gold — в руки.
function creditHeldYield(tid, kind, amt) {
  if (!(amt > 0)) return;
  const p = db.getOrCreatePlayer(tid);
  if (kind === 'ton') {
    db.updatePlayer(tid, {
      tons: +(safeNum(Number(p.tons)) + amt).toFixed(4),
    });
    return;
  }
  const res = { ...(p.resources || {}) };
  res.gold = +(safeNum(Number(res.gold)) + amt).toFixed(1);
  db.updatePlayer(tid, { resources: res, _noLootSkim: true });
}

// ── Распределение накопленных ТОРГОВЫХ комиссий пары между ВСЕМИ поставщиками ───
//    ликвидности (AMM-позиции + заявки Биржи) — Olegka 2026-08-30.
// Пул ammFeePool[pair] (в quote-единицах пары) наполняется ТОЛЬКО реальными сделками
// рынка/Биржи/ММ — см. system-treasury.js recordAmmFeeFromCredit(). Никакой
// «выдумки от балды»: нет сделок → нет комиссии → нет дохода. Накопленное раздаём
// пропорционально стоимости ликвидности каждого участника (в quote) × вес близости
// его цены к текущему курсу (ближе к спреду — больше доля). Участвуют СРАЗУ:
//   • AMM-позиции игрока (доход копится в позиции heldQuote, снимается при закрытии);
//   • лимитные заявки Биржи игрока (доход капает на баланс сразу, earnedQuote растёт).
// Так реальная торговая комиссия «распространяется поставщикам ликвидности» обоих
// отделов честно и по мере торгов. Выплата реализуется из казны (realizeYield: голд —
// редистрибуция, TON — в пределах общего суточного лимита). Идемпотентно и глобально.
function bourseOrderWeighted(pair, o, price) {
  const val = safeNum(o.baseSize) * safeNum(o.price); // стоимость заявки в quote (по лимит-цене)
  if (!(val > 0)) return 0;
  return val * closenessForPrice(safeNum(o.price), price);
}

// ── Базовая «добыча ликвидности» gold-пар (Olegka 2026-08-30 «добыча 0 за целый
// день»). После удаления ботов доход ЛП идёт ТОЛЬКО с реальных сделок, а в тонких
// gold-парах (food/wood/ore_gold) их мало → пул почти не капает и LP видят 0.
// Поэтому казна Дома (золота ИЗБЫТОК — редистрибуция, не эмиссия) начисляет в пул
// gold-пар мягкий доход, ПРОПОРЦИОНАЛЬНЫЙ вложенной У СПРЕДА ликвидности каждого
// (closeness-вес весит уехавшую/пустую ликвидность почти в ноль → это НЕ «от
// балды», а награда за реально стоящую у курса ликвидность). TON-пары НЕ трогаем
// (защита казны TON) — они живут на реальной комиссии + суточном капе.
const AMM_BASELINE_GOLD_RATE_PER_DAY = 0.005; // 0.5%/сут от взвешенной gold-ликвидности → пул
const AMM_BASELINE_MIN_INTERVAL_MS = 20_000;
const AMM_BASELINE_MAX_ELAPSED_MS = 3_600_000; // анти-скачок: не начисляем больше чем за 1ч
const GOLD_QUOTE_PAIRS = AMM_PAIR_IDS.filter((p) => PAIRS[p].quote === 'gold');

function baselineGoldRate() {
  const v = db.getSetting('ammBaselineGoldRatePerDay');
  if (v === 0) return 0;                       // явный ноль в настройке = выключено
  return safeNum(v) > 0 ? safeNum(v) : AMM_BASELINE_GOLD_RATE_PER_DAY;
}

function accrueBaselineGoldFees() {
  const rate = baselineGoldRate();
  if (!(rate > 0)) return;
  const now = Date.now();
  const last = safeNum(db.getSetting('ammBaselineAt'));
  if (last > 0 && now - last < AMM_BASELINE_MIN_INTERVAL_MS) return; // батчим начисление
  const elapsed = last > 0 ? Math.min(now - last, AMM_BASELINE_MAX_ELAPSED_MS) : 0;
  db.setSetting('ammBaselineAt', now);
  if (!(elapsed > 0)) return;
  const frac = elapsed / 86_400_000;
  const ids = new Set(activeIds());
  const bourseIds = db.getSetting('bourseActivePlayerIds');
  if (Array.isArray(bourseIds)) for (const id of bourseIds) ids.add(String(id));
  if (!ids.size) return;
  // Взвешенная (по близости к курсу) gold-ликвидность по каждой gold-паре: AMM+Биржа.
  const liq = {};
  const priceCache = {};
  const priceOf = (pair) => (priceCache[pair] !== undefined ? priceCache[pair] : (priceCache[pair] = getPairPrice(pair)));
  for (const tid of ids) {
    const p = db.getPlayer(tid);
    if (!p) continue;
    for (const pos of (Array.isArray(p.ammPositions) ? p.ammPositions : [])) {
      if (!GOLD_QUOTE_PAIRS.includes(pos.pair)) continue;
      const price = priceOf(pos.pair);
      if (!(price > 0)) continue;
      const w = weightedValue(pos.pair, pos, price);
      if (w > 0) liq[pos.pair] = safeNum(liq[pos.pair]) + w;
    }
    for (const o of (Array.isArray(p.bourseOrders) ? p.bourseOrders : [])) {
      if (!GOLD_QUOTE_PAIRS.includes(o.pair)) continue;
      const price = priceOf(o.pair);
      if (!(price > 0)) continue;
      const w = bourseOrderWeighted(o.pair, o, price);
      if (w > 0) liq[o.pair] = safeNum(liq[o.pair]) + w;
    }
  }
  const pool = db.getSetting('ammFeePool') || {};
  let changed = false;
  for (const pair of GOLD_QUOTE_PAIRS) {
    const base = safeNum(liq[pair]);
    if (!(base > 0)) continue;
    const add = base * rate * frac;
    if (!(add > 0)) continue;
    pool[pair] = +Math.min(AMM_FEE_POOL_CAP.gold, safeNum(pool[pair]) + add).toFixed(8);
    changed = true;
  }
  if (changed) db.setSetting('ammFeePool', pool);
}

export function distributeLiquidityFees(force = false) {
  if (!ammRebateEnabled()) return;   // Ребейт/доход выключен (Olegka 2026-08-31) — эмиссии нет
  try { accrueBaselineGoldFees(); } catch (e) { console.error('[amm] baseline', e.message); }
  const pool = db.getSetting('ammFeePool') || {};
  const now = Date.now();
  if (!force) {
    const last = safeNum(db.getSetting('ammLastDistributeAt'));
    if (now - last < AMM_DISTRIBUTE_THROTTLE_MS) return;
  }
  const pairsWithPool = AMM_PAIR_IDS.filter((pair) => safeNum(pool[pair]) >= MIN_FLUSH[PAIRS[pair].quote]);
  if (!pairsWithPool.length) return;

  // Все поставщики ликвидности = игроки AMM ∪ игроки Биржи.
  const ids = new Set(activeIds());
  const bourseIds = db.getSetting('bourseActivePlayerIds');
  if (Array.isArray(bourseIds)) for (const id of bourseIds) ids.add(String(id));
  if (!ids.size) return;

  // Собираем провайдеров и суммарную взвешенную ликвидность по каждой паре.
  const providers = []; // { tid, pair, type:'amm'|'bourse', ref, w }
  const totalValue = {};
  const priceCache = {};
  const priceOf = (pair) => (priceCache[pair] !== undefined ? priceCache[pair] : (priceCache[pair] = getPairPrice(pair)));
  for (const tid of ids) {
    const p = db.getPlayer(tid);
    if (!p) continue;
    const positions = Array.isArray(p.ammPositions) ? p.ammPositions : [];
    for (const pos of positions) {
      if (!pairsWithPool.includes(pos.pair)) continue;
      const price = priceOf(pos.pair);
      if (!(price > 0)) continue;
      const w = weightedValue(pos.pair, pos, price);
      if (!(w > 0)) continue;
      totalValue[pos.pair] = safeNum(totalValue[pos.pair]) + w;
      providers.push({ tid, pair: pos.pair, type: 'amm', ref: pos, w });
    }
    const orders = Array.isArray(p.bourseOrders) ? p.bourseOrders : [];
    for (const o of orders) {
      if (!pairsWithPool.includes(o.pair)) continue;
      const price = priceOf(o.pair);
      if (!(price > 0)) continue;
      const w = bourseOrderWeighted(o.pair, o, price);
      if (!(w > 0)) continue;
      totalValue[o.pair] = safeNum(totalValue[o.pair]) + w;
      providers.push({ tid, pair: o.pair, type: 'bourse', ref: o, w });
    }
  }
  if (!providers.length) return;

  // Раздаём пул каждой паре пропорционально доле участника; копим изменения по игроку.
  const distributed = {};
  const dirty = {}; // tid -> { amm:bool, bourse:bool, gold:0, ton:0 }
  const markGain = (tid, kind, amt) => {
    const d = dirty[tid] || (dirty[tid] = { amm: false, bourse: false, gold: 0, ton: 0 });
    if (kind === 'ton') d.ton += amt; else d.gold += amt;
    return d;
  };
  for (const prov of providers) {
    const cfg = PAIRS[prov.pair];
    const total = safeNum(totalValue[prov.pair]);
    if (!(total > 0)) continue;
    const poolAmt = safeNum(pool[prov.pair]);
    const realized = realizeYield(cfg.quote, poolAmt * (prov.w / total));
    if (!(realized > 0)) continue;
    distributed[prov.pair] = safeNum(distributed[prov.pair]) + realized;
    if (prov.type === 'amm') {
      prov.ref.heldQuote = +(safeNum(prov.ref.heldQuote) + realized).toFixed(cfg.quote === 'ton' ? 4 : 1);
      (dirty[prov.tid] || (dirty[prov.tid] = { amm: false, bourse: false, gold: 0, ton: 0 })).amm = true;
    } else {
      // Биржа: доход капает на баланс сразу (как и было), earnedQuote — накопитель.
      prov.ref.earnedQuote = +(safeNum(prov.ref.earnedQuote) + realized).toFixed(cfg.quote === 'ton' ? 4 : 1);
      markGain(prov.tid, cfg.quote, realized).bourse = true;
    }
  }

  // Один db-write на игрока: массивы позиций/заявок + начисленный на баланс доход Биржи.
  for (const tid of Object.keys(dirty)) {
    const d = dirty[tid];
    const p = db.getPlayer(tid);
    if (!p) continue;
    const upd = {};
    if (d.amm) upd.ammPositions = p.ammPositions;
    if (d.bourse) upd.bourseOrders = p.bourseOrders;
    if (d.gold > 0) {
      const res = { ...(p.resources || {}) };
      res.gold = +(safeNum(Number(res.gold)) + d.gold).toFixed(1);
      upd.resources = res; upd._noLootSkim = true;
    }
    if (d.ton > 0) upd.tons = +(safeNum(Number(p.tons)) + d.ton).toFixed(4);
    if (Object.keys(upd).length) db.updatePlayer(tid, upd);
  }

  const newPool = { ...pool };
  for (const pair of pairsWithPool) {
    newPool[pair] = +Math.max(0, safeNum(pool[pair]) - safeNum(distributed[pair])).toFixed(8);
  }
  db.setSetting('ammFeePool', newPool);
  db.setSetting('ammLastDistributeAt', now);
}

// ── Боты AMM УБРАНЫ (Olegka 2026-08-30) ───────────────────────────────────────
// Раньше «боты» на каждой позиции фабриковали оборот и капали ~1.8%/сут «комиссий»
// в пул независимо от реальных сделок — это и был доход «от балды», на который
// жаловался владелец («ты от балды раскидываешь проценты, а должно быть от
// процентов в торговле»). Убрано: пул ammFeePool наполняется ТОЛЬКО реальными
// торговыми комиссиями (system-treasury.recordAmmFeeFromCredit), а
// distributeLiquidityFees раздаёт их поставщикам ликвидности AMM+Биржи. Нет сделок
// → нет дохода. Константы AMM_BOTS_* больше не используются (оставлены как история).

// Раздать реальные комиссии и вернуть свежие позиции игрока (для показа/пруна).
function accruePlayer(tid, force = false) {
  distributeLiquidityFees(force);
  const p = db.getPlayer(tid);
  return Array.isArray(p?.ammPositions) ? p.ammPositions : [];
}

// Реестр игроков с активными позициями — по нему бежит фоновый тик (без обхода всей БД).
function activeIds() {
  const arr = db.getSetting('ammActivePlayerIds');
  return Array.isArray(arr) ? arr.map(String) : [];
}
function addActiveId(tid) {
  const s = new Set(activeIds()); s.add(String(tid));
  db.setSetting('ammActivePlayerIds', [...s]);
}
function pruneActiveId(tid) {
  const s = new Set(activeIds()); s.delete(String(tid));
  db.setSetting('ammActivePlayerIds', [...s]);
}

// ── Публичное API ──

function positionView(pos) {
  const cfg = PAIRS[pos.pair];
  const price = getPairPrice(pos.pair);
  const valueQuote = price ? +(safeNum(pos.base) * price + safeNum(pos.quote)).toFixed(cfg.quote === 'ton' ? 4 : 1) : null;
  // Накопленный в ММ доход = реализованное (heldQuote) + ещё нереализованный pending.
  const accrued = +(safeNum(pos.heldQuote) + safeNum(pos.pendingQuote)).toFixed(cfg.quote === 'ton' ? 4 : 1);
  return {
    id: pos.id,
    pair: pos.pair,
    label: cfg.label,
    base: +safeNum(pos.base).toFixed(cfg.base === 'ton' ? 4 : 1),
    quote: +safeNum(pos.quote).toFixed(cfg.quote === 'ton' ? 4 : 1),
    baseIcon: cfg.baseIcon, quoteIcon: cfg.quoteIcon,
    baseName: cfg.baseName, quoteName: cfg.quoteName,
    earnedQuote: accrued,
    valueQuote,
    // «Заработок ближе к спреду»: насколько близко цена входа позиции к текущему курсу
    // (100% = у самого спреда → полная доля реальных торговых комиссий пары).
    spreadWeightPct: +(closenessWeight(pos.pair, pos, price) * 100).toFixed(0),
    // боты убраны (bots-поле не отдаём) — доход = доля реальной торговой комиссии
    createdAt: pos.createdAt,
  };
}

export function ammState(player, tid) {
  // Начисляем перед показом — игрок «видит, как растёт».
  accruePlayer(tid);
  const fresh = db.getPlayer(tid) || player;
  const positions = Array.isArray(fresh.ammPositions) ? fresh.ammPositions : [];
  const pairs = AMM_PAIR_IDS.map((pair) => {
    const cfg = PAIRS[pair];
    const price = getPairPrice(pair);
    return {
      pair, label: cfg.label,
      base: cfg.base, quote: cfg.quote,
      baseIcon: cfg.baseIcon, quoteIcon: cfg.quoteIcon,
      baseName: cfg.baseName, quoteName: cfg.quoteName,
      price: price ? +price.toFixed(pair === 'eggs_ton' || pair === 'gold_ton' ? 10 : 6) : null,
      minValue: MIN_VALUE[cfg.quote], maxValue: MAX_VALUE[cfg.quote],
      balBase: assetBalance(fresh, cfg.base),
      balQuote: cfg.quote === 'ton' ? +spendableTons(fresh).toFixed(4) : assetBalance(fresh, cfg.quote),
    };
  });
  return {
    entryTon: AMM_ENTRY_TON,
    entryPaid: !!fresh.ammEntryPaid,
    feeSharePct: +(AMM_LP_FEE_SHARE * 100).toFixed(0),
    maxPositions: AMM_MAX_POSITIONS,
    tons: +spendableTons(fresh).toFixed(4),
    pairs,
    positions: positions.map(positionView),
    aferta: AFERTA,
  };
}

// Оплатить вход в отдел ММ (5 TON, одноразово). Идемпотентно.
export function payAmmEntry(player, tid) {
  if (!ammRebateEnabled()) return { error: AMM_REBATE_OFF_MSG };
  const p = db.getOrCreatePlayer(tid);
  if (p.ammEntryPaid) return { ok: true, alreadyPaid: true, tons: +spendableTons(p).toFixed(4) };
  const tons = spendableTons(p);
  if (tons < AMM_ENTRY_TON) {
    return { error: `Не хватает GRAM: нужно ${AMM_ENTRY_TON} GRAM для входа в отдел маркет-мейкера`, need: AMM_ENTRY_TON, have: +tons.toFixed(4) };
  }
  const next = +(safeNum(Number(p.tons)) - AMM_ENTRY_TON).toFixed(4);
  db.updatePlayer(tid, { tons: next, ammEntryPaid: true });
  if (player) { player.tons = next; player.ammEntryPaid = true; }
  try { creditSystem({ tons: AMM_ENTRY_TON, source: 'amm_entry' }); } catch (_) { /* некритично */ }
  return { ok: true, tons: +spendableTons(db.getPlayer(tid)).toFixed(4) };
}

// Открыть позицию: положить base+quote ликвидности в пару.
export function ammDeposit(player, tid, pair, baseAmtRaw, quoteAmtRaw) {
  if (!ammRebateEnabled()) return { error: AMM_REBATE_OFF_MSG };
  const p = db.getOrCreatePlayer(tid);
  if (!p.ammEntryPaid) return { error: `Сначала оплати вход в отдел маркет-мейкера (${AMM_ENTRY_TON} GRAM)` };
  if (!isPair(pair)) return { error: 'Неизвестная пара' };
  const cfg = PAIRS[pair];
  const positions = Array.isArray(p.ammPositions) ? p.ammPositions : [];
  if (positions.length >= AMM_MAX_POSITIONS) return { error: `Максимум ${AMM_MAX_POSITIONS} позиций. Закрой одну, чтобы открыть новую.` };

  const price = getPairPrice(pair);
  if (!(price > 0)) return { error: 'Рыночный курс пары ещё не готов, попробуй позже' };

  let baseAmt = cfg.base === 'ton' ? +safeNum(Number(baseAmtRaw)).toFixed(4) : Math.floor(safeNum(Number(baseAmtRaw)));
  let quoteAmt = cfg.quote === 'ton' ? +safeNum(Number(quoteAmtRaw)).toFixed(4) : Math.floor(safeNum(Number(quoteAmtRaw)));
  baseAmt = Math.max(0, baseAmt); quoteAmt = Math.max(0, quoteAmt);
  if (baseAmt <= 0 && quoteAmt <= 0) return { error: 'Укажи сумму хотя бы по одной стороне пары' };

  // Ликвидность в парах с TON создаётся ТОЛЬКО настоящими (спендебельными) TON игрока —
  // теми, что он реально завёл в игру. Нельзя открыть TON-пару на одном базовом активе
  // (голд/яйца) с нулём TON и фармить TON-доход, не вложив своего TON. Требуем реальный
  // TON на стороне quote (задача Олега, voice 2026-08-24: «ликвидность создавать тоже
  // своими настоящими тоннами, которые он вводит в игру»).
  if (cfg.quote === 'ton' && !(quoteAmt >= MIN_VALUE.ton)) {
    return { error: `В парах с GRAM ликвидность создаётся своими настоящими GRAM: вложи минимум ${MIN_VALUE.ton} GRAM на сторону GRAM` };
  }

  // Хватает ли балансов.
  if (baseAmt > assetBalance(p, cfg.base)) return { error: `Не хватает ${cfg.baseName}` };
  if (quoteAmt > (cfg.quote === 'ton' ? spendableTons(p) : assetBalance(p, cfg.quote))) return { error: `Не хватает ${cfg.quoteName}` };

  const valueQuote = baseAmt * price + quoteAmt;
  if (valueQuote < MIN_VALUE[cfg.quote]) {
    return { error: `Минимальный вклад — ${MIN_VALUE[cfg.quote]} ${cfg.quoteName} по стоимости` };
  }
  if (valueQuote > MAX_VALUE[cfg.quote]) {
    return { error: `Максимальный вклад — ${MAX_VALUE[cfg.quote].toLocaleString('ru-RU')} ${cfg.quoteName} по стоимости` };
  }

  // Эскроу: снимаем оба актива с игрока.
  if (baseAmt > 0) debitAsset(tid, cfg.base, baseAmt);
  if (quoteAmt > 0) debitAsset(tid, cfg.quote, quoteAmt);

  const fresh = db.getPlayer(tid);
  const seq = Math.floor(safeNum(fresh.ammSeq)) + 1;
  const pos = {
    id: `amm_${seq}`,
    pair, base: baseAmt, quote: quoteAmt,
    entryPrice: +price.toFixed(12), // курс входа — база веса «близости к спреду»
    createdAt: Math.floor(Date.now() / 1000),
    lastAccrualAt: Math.floor(Date.now() / 1000),
    pendingQuote: 0, heldQuote: 0,
  };
  const list = Array.isArray(fresh.ammPositions) ? fresh.ammPositions.slice() : [];
  list.push(pos);
  db.updatePlayer(tid, { ammPositions: list, ammSeq: seq });
  addActiveId(tid);
  return { ok: true, position: positionView(pos), tons: +spendableTons(db.getPlayer(tid)).toFixed(4) };
}

// Закрыть позицию: начислить остаток дохода и вернуть тело на баланс.
export function ammWithdraw(player, tid, positionId) {
  accruePlayer(tid, true); // раздать накопленные комиссии до момента вывода
  const p = db.getPlayer(tid);
  const list = Array.isArray(p?.ammPositions) ? p.ammPositions : [];
  const idx = list.findIndex((x) => String(x.id) === String(positionId));
  if (idx < 0) return { error: 'Позиция не найдена' };
  const pos = list[idx];
  const cfg = PAIRS[pos.pair];

  // Весь заработанный доход уже реализован в heldQuote при распределении комиссий.
  // Легаси: у старых позиций мог остаться нереализованный pendingQuote (флэт-доход
  // прежней модели, который игрок уже видел в панели) — дореализуем его один раз,
  // чтобы миграция никого не обделила.
  let held = safeNum(pos.heldQuote);
  if (safeNum(pos.pendingQuote) >= MIN_FLUSH[cfg.quote]) {
    const realized = realizeYield(cfg.quote, pos.pendingQuote);
    if (realized > 0) held = +(held + realized).toFixed(cfg.quote === 'ton' ? 4 : 1);
  }

  // Вернуть тело (base+quote) владельцу...
  if (safeNum(pos.base) > 0) creditPrincipal(tid, cfg.base, safeNum(pos.base));
  if (safeNum(pos.quote) > 0) creditPrincipal(tid, cfg.quote, safeNum(pos.quote));
  // ...и выдать накопленный в ММ доход (снимается ВМЕСТЕ с позицией).
  if (held > 0) creditHeldYield(tid, cfg.quote, held);

  const fresh = db.getPlayer(tid);
  const newList = (Array.isArray(fresh.ammPositions) ? fresh.ammPositions : []).filter((x) => String(x.id) !== String(positionId));
  db.updatePlayer(tid, { ammPositions: newList });
  if (!newList.length) pruneActiveId(tid);

  return {
    ok: true,
    returnedBase: +safeNum(pos.base).toFixed(cfg.base === 'ton' ? 4 : 1),
    returnedQuote: +safeNum(pos.quote).toFixed(cfg.quote === 'ton' ? 4 : 1),
    earnedQuote: +safeNum(held).toFixed(cfg.quote === 'ton' ? 4 : 1),
    baseName: cfg.baseName, quoteName: cfg.quoteName,
    tons: +spendableTons(db.getPlayer(tid)).toFixed(4),
  };
}

// Фоновый тик: раздаём накопленные торговые комиссии всем ЛП (даже с закрытой
// панелью) и чистим реестр от игроков без позиций.
export function tickAmm() {
  const ids = activeIds();
  // Раздаём даже если у самих AMM-игроков пусто: в пуле могут ждать комиссии для
  // поставщиков ликвидности Биржи. distributeLiquidityFees сам возьмёт union игроков.
  try { distributeLiquidityFees(true); } catch (e) { console.error('[amm] distribute', e.message); }
  if (!ids.length) return;
  for (const tid of ids) {
    try {
      const p = db.getPlayer(tid);
      if (!p || !Array.isArray(p.ammPositions) || !p.ammPositions.length) pruneActiveId(tid);
    } catch (e) { console.error('[amm] prune', tid, e.message); }
  }
}
