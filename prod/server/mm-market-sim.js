// ─────────────────────────────────────────────────────────────────────────
// MM Market Sim — 100 маркет-мейкеров, которые «торгуют сами с собой» и держат
// цену ресурсов в заданных коридорах (Olegka, 2026-08-20, ПРОД).
//
// Что делает:
//  1. Держит ЖИВУЮ цену каждой ресурс-пары как результат сделок MM друг с
//     другом — процесс возврата к среднему (OU) внутри коридора.
//     (Ценовой диапазон поднят ×2 — Olegka 2026-08-20.)
//        wood_gold: 3.4–4.6 голд / 1 дерево  (центр 4.0)
//        food_gold: 3.0–4.0 голд / 1 еда      (центр 3.5)
//        ore_gold:  3.8–6.8 голд / 1 руда     (центр 5.3)
//        eggs_gold: 60–110 голд / 1 яйцо      (центр 80)  ← только график Бинарки
//  2. Строит свечные ряды по каждому таймфрейму — их читает график Бинарки.
//  3. Держит на РЕАЛЬНОМ рынке пул ask-ордеров MM в коридоре (кроме eggs_gold),
//     чтобы цена ресурсов в игровом рынке визуально держалась в тех же рамках.
//
// ПОСТЕПЕННЫЙ ВВОД (Olegka 2026-08-20): «на все пары уже пусть работают 10 ММ
// и каждые 5 часов добавляй по 10». Число активных MM растёт автоматически от
// момента первого старта (persist в settings.mmRolloutStartMs):
//   10 → +10 каждые 5 часов → 100 (полный ввод ≈ через 45 ч).
//
// GOLD/TON (Olegka 2026-08-20): «тоже 4 ММ на тон/голд, продать им нельзя от
// сторонних продавцов — только купить у ММ; покупают ММ только у самих себя,
// т.е. тоны крутятся в системе, а не уходят чайкам. Цену держи 0.0000006–
// 0.0000008 TON за 1 голд». Реализовано так же, как ресурс-пары: ММ держат на
// рынке пул ASK-ордеров (продают голд за TON) в этом коридоре. ММ НЕ ставят
// bid-ордера и НЕ выкупают чужие лоты → сторонний продать им не может, только
// игрок может КУПИТЬ голд у ММ (заплатив TON, TON остаётся у ММ = в системе).
// Пока НЕ введены все 100 — графики Бинарки для ресурс-пар СКРЫТЫ (chartsReady=false).
// Как только активны все 100 — chartsReady=true → на Бинарке появляются графики
// «соответствующие нашим ММ».
//
// eggs_gold — chart-only: даёт ценовой фид/свечи для Бинарки, но НЕ выставляет
// реальные ордера (яйца — чувствительный ресурс, не минтим их на рынок).
// НИКАКОГО движения TON: все пары чисто голд/ресурс.
// Всё в памяти + якорь цены персистится в settings, чтобы переживать рестарт.
// ─────────────────────────────────────────────────────────────────────────

import db from './db.js';
import { isSystemPlayer } from './system-market.js';
import { notifyPlayer, notifyPlayerMarketSale } from './notify.js';
import { creditSystem, debitSystem } from './system-treasury.js';

// Kill-switch «вольное плавание» (Olegka 2026-09-02): «убери ММ, всё останавливай,
// всё в вольное плавание». ММ-боты больше НЕ выставляют ask-ордера, НЕ выкупают чужие
// лоты и НЕ кроссят gold_ton — рынок отпущен: цену двигают только реальные сделки
// игроков. Ценовой ФИД (OU-симуляция + свечи для графиков Бинарки, mid для AMM/биржи)
// продолжает жить, чтобы графики не замерли. Реверс — убрать env MM_FREE_FLOAT.
const MM_FREE_FLOAT = process.env.MM_FREE_FLOAT === 'true' || process.env.MM_FREE_FLOAT === '1';

// «Только сами с собой» (Olegka 2026-09-02): ММ активны и ставят свои ask-ордера
// (reconcileMarketOrders — торгуют друг с другом, держат фид/свечи), НО НЕ выкупают
// лоты у игроков — reconcileBuyback (ресурс sub-флор) и reconcileGoldTonCross (аски
// Олега) отключены. Реверс — убрать env MM_NO_BUYOUT.
const MM_NO_BUYOUT = process.env.MM_NO_BUYOUT === 'true' || process.env.MM_NO_BUYOUT === '1';

// «ММ торгуют сами с собой» поверх вольного плавания (Olegka 2026-10-04: «запусти ММ
// на скупку ресов… но пусть ММ торгуют ещё и сами с собой»). При MM_FREE_FLOAT=true
// этот флаг возвращает ТОЛЬКО книгу ask-ордеров сим-ММ (mmk_*) по ресурс-парам
// (wood/food/ore — reconcileMarketOrders, цена ходит за OU-фидом). gold_ton/eggs
// остаются chart-only (marketOrders:false), выкуп/кросс/пуш золота — выключены, как
// были. Скупку у игроков ведёт отдельный buy-only ММ казны (mm-engine.js). Реверс —
// убрать env MM_SELF_TRADE.
const MM_SELF_TRADE = process.env.MM_SELF_TRADE === 'true' || process.env.MM_SELF_TRADE === '1';

const MM_TOTAL = 240;                     // «маркет-мейкеров» — ещё больше ботов на рынке (Olegka 2026-08-27: «добавь ещё больше торговых ботов», 180→240)
const MM_STEP = 10;                        // сколько MM добавляется за шаг (Olegka 2026-08-20: по 10)
const MM_STEP_HOURS = 5;                   // как часто добавляем очередные MM
const TICK_MS = 2000;                      // шаг симуляции
const RESEED_EVERY_TICKS = 15;             // ~ каждые 30с пере-центрируем ордера рынка
const ASKS_PER_PAIR = 34;                  // ask-ордеров MM на рынке при полном вводе (Olegka 2026-08-27: ещё глубже книга, держим коридор плотнее, 26→34)
const MAX_CANDLES = 60;                    // глубина свечного ряда на каждый ТФ
const TFS = [5, 15, 30, 60, 180, 900, 1800, 3600]; // таймфреймы свечей (сек)

// Коридоры цен. vol — амплитуда шага (доля ширины коридора).
// marketOrders:false → пара только для графика Бинарки (реальные ордера не ставим).
// decimals — знаков после запятой в цене (gold_ton нужны 7: цены ~5e-7).
// amtMin/amtMax — размер лота ММ (ед. продаваемого ресурса); дефолт 400..4000.
// buyback:true → ММ ещё и ВЫКУПАЕТ у живых игроков лоты дешевле нижней границы
// коридора (держим флор голдом; Olegka 2026-08-20). Только ресурс/голд пары.
const SIM_PAIRS = {
  // +2%, +4%, +4%, +2%, затем ЕЩЁ +7% ко всем РЕСУРСНЫМ коридорам — Olegka 2026-08-22
  // («поднимай ценовой коридор на ММ по ресурсам на 7% вверх», кумулятивно ×1.02·1.04·1.04·1.02·1.07).
  // buyback ВЫКЛЮЧЕН (Olegka 2026-08-23: «ММ больше не откупаю у чужаков, только
  // друг с другом торгуют») — ММ больше НЕ выкупают sub-флор лоты живых игроков за
  // голд; держат цену только своими ask-ордерами (торгуют между собой).
  // +10% ко всем РЕСУРСНЫМ коридорам (wood/food/ore) — Olegka 2026-08-27 («вздергивай цену на ресурсы на 10%»).
  // vol ×1.5 (0.055→0.083 и т.п.) — Olegka 2026-08-31 «делай более волатильный рынок»:
  // больше амплитуда шага цены внутри того же коридора → свечи ходят заметно сильнее.
  wood_gold: { res: 'wood', min: 4.503212094, max: 6.092581068, center: 5.297896581, vol: 0.083, marketOrders: true, buyback: false },
  food_gold: { res: 'food', min: 3.973422435, max: 5.297896581, center: 4.635659509, vol: 0.075, marketOrders: true, buyback: false },
  ore_gold:  { res: 'ore',  min: 5.033001752, max: 9.006424188, center: 7.019712970, vol: 0.090, marketOrders: true, buyback: false },
  eggs_gold: { res: 'eggs', min: 72.244044288, max: 132.447414528, center: 96.325392384, vol: 0.083, marketOrders: false },
  // GOLD/TON: ММ продают голд за TON. Коридор +2%, +4%, ещё +4%, ещё +2% — Olegka 2026-08-22.
  // decimals:8 — при 7 знаках шаг 1e-7 «съедал» бы 2% (Δ≈1.4e-8), поэтому 8.
  // Olegka 2026-08-31 «слишком предсказуемый рынок, стоит колом — играйся с диапазоном,
  // чтоб игроки в бинарку не знали куда пойдёт цена в следующие 15 сек»: gold_ton (пара
  // Бинарки) делаем НЕПРЕДСКАЗУЕМОЙ на коротком окне — vol ×~2.3 (0.075→0.17, свечи ходят
  // заметно сильнее) + СВОЙ слабый theta 0.005 (почти рандом-волк: цена больше НЕ тянется
  // к центру телеграфируя направление; в 15-сек окне вход↔закрытие = честная монетка).
  // Коридор min/max (экономический флор/потолок) НЕ трогаем — двигаем только амплитуду
  // ВНУТРИ него. jitter — доп. случайный «порыв» ±jitter*width поверх шага (см. stepPrice),
  // чтобы даже у границ направление не читалось заранее.
  // Olegka 2026-09-02 «делай графики непредсказуемее»: vol 0.17→0.22 и jitter 0.06→0.10 —
  // цена сильнее гуляет по ВСЕЙ ширине расширенного коридора (≈0.9e-6…1.9e-6), доходит до
  // потолка ~1.9e-6 (1.9 TON/1М) и падает обратно; theta 0.005 (почти рандом-волк) — направление
  // на 15-сек окне Бинарки не читается. min/center/max ниже — стартовые, их перетирает
  // applyGoldTonBandRamp() на целевой коридор GT_TARGET_BAND × пуш (см. ниже).
  // Olegka 2026-09-23 (text): «ММ отключи на продажу голды, ты чего?» — ММ БОЛЬШЕ НЕ
  // ПРОДАЁТ ГОЛД на рынке: marketOrders true→false, как eggs_gold стал chart-only.
  // Сим-ММ перестаёт выставлять ask-ордера gold_ton (продажу голда за TON); ценовой
  // ФИД/свечи gold_ton (OU-симуляция) для графиков Бинарки ПРОДОЛЖАЮТ жить (getMarketMid
  // при marketOrders:false возвращает sim-цену). Существующие ask-лоты mmk_ по gold_ton
  // сняты разово при этом деплое. Реверс — вернуть marketOrders:true.
  gold_ton:  { res: 'gold', min: 0.00000076, max: 0.0000016, center: 0.0000012, vol: 0.22,
               theta: 0.005, jitter: 0.10, marketOrders: false, decimals: 8, amtMin: 100000, amtMax: 400000 },
};
const SIM_PAIR_IDS = Object.keys(SIM_PAIRS);

function isSimPair(pair) { return Object.prototype.hasOwnProperty.call(SIM_PAIRS, pair); }
// Живой (после рамп-мутаций) ценовой коридор пары — читает анти-манипуляционный
// страж (market-guard.js), чтобы отбивать ордера с ценой далеко вне коридора.
function getSimBand(pair) {
  const cfg = SIM_PAIRS[pair];
  if (!cfg) return null;
  return { min: cfg.min, center: cfg.center, max: cfg.max };
}
// Текущая АВТОРИТЕТНАЯ (серверная) цена пары — тот же процесс, что питает график
// Бинарки. Бинарка считает исход по НЕЙ, а не по цене, присланной клиентом, чтобы
// манипуляции/подделка цены не «срабатывали» (Olegka 2026-08-23). null — если пара
// не симулируется или состояние ещё не инициализировано.
function getSimPrice(pair) {
  const st = state[pair];
  if (!st) return null;
  const cfg = SIM_PAIRS[pair];
  const dec = (cfg && cfg.decimals) || 6;
  return +Number(st.price).toFixed(dec);
}
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function rnd(a, b) { return a + Math.random() * (b - a); }

// ─── ЖИВАЯ рыночная середина (mid) по РЕАЛЬНЫМ ордерам рынка ───
// Olegka 2026-08-30: «биржа стоит колом, а рынок — нет; синхронизируй». Раньше и
// AMM, и Биржа показывали чисто симуляционную цену getSimPrice (OU-процесс в тесном
// коридоре — почти не двигается). Теперь берём НАСТОЯЩУЮ середину живого стакана:
// (лучший bid + лучший ask) / 2 по активным ордерам рынка (те же db-ордера, что
// видят игроки). «Лучший» ask/bid берём с учётом глубины (пропускаем пылинки-лоты
// меньше минимального лота ММ), чтобы одиночный микро-ордер не дёргал курс. Если
// живых ордеров нет — падаем на getSimPrice. Клампим к ±2× коридора ММ, чтобы
// экстремальный лот не увёл отображаемый курс в абсурд. Двигается вместе с рынком —
// Биржа больше не «стоит колом», курс синхронен рынку.
function _bestByDepth(orders, minDepth) {
  if (!orders || !orders.length) return null;
  let cum = 0;
  for (const o of orders) {
    cum += safeNum(o.amount);
    if (cum >= minDepth) return o.pricePerUnit;
  }
  return orders[orders.length - 1].pricePerUnit; // глубины мало — берём край
}
function getMarketMid(pair) {
  const sim = getSimPrice(pair);
  try {
    const cfg = SIM_PAIRS[pair];
    // Живую середину строим ТОЛЬКО по парам с реальной ММ-книгой (wood/food/ore/gold_ton).
    // eggs_gold — chart-only с отдельным P2P-флором (~1499 голд/яйцо, не связан с sim-
    // коридором 72–132): его лоты нельзя мешать в mid → держим на sim-курсе.
    if (!cfg || !cfg.marketOrders) return sim;
    const minDepth = Math.max(1, (cfg.amtMin || 400) * 0.5); // порог «значимой» глубины
    const asks = db.getActiveOrders(pair);       // продажи, по цене возрастанию (лучший ask = минимум)
    const bids = db.getActiveBuyOrders(pair);    // покупки, по цене убыванию (лучший bid = максимум)
    const bestAsk = _bestByDepth(asks, minDepth);
    const bestBid = _bestByDepth(bids, minDepth);
    let mid = null;
    if (bestAsk > 0 && bestBid > 0) mid = (bestAsk + bestBid) / 2;
    else if (bestAsk > 0) mid = bestAsk;
    else if (bestBid > 0) mid = bestBid;
    if (mid > 0) {
      if (sim > 0) mid = clamp(mid, sim / 2, sim * 2); // не даём одиночному лоту увести курс в абсурд
      return +mid.toFixed(cfg.decimals || 6);
    }
  } catch (_) { /* fail-soft → sim */ }
  return sim;
}
function mmId(i) { return `mmk_${String((i % MM_TOTAL) + 1).padStart(3, '0')}`; }
function gridStart(tfSec, atMs = Date.now()) { const m = tfSec * 1000; return Math.floor(atMs / m) * m; }
function safeNum(v) { return Number.isFinite(v) ? v : 0; }

// ─── GOLD/TON: «пушим потихонечку курс вверх», первая цель 1e-6, держим сутки± ───
// (Olegka 2026-08-22). Коридор gold_ton плавно (за GT_RAMP_HOURS) поднимается от
// стартовых значений к целевому — центр ~1e-6 — и там ЗАКРЕПЛЯЕТСЯ. Момент старта
// рампы персистится в settings (переживает рестарт). Ширина целевого коридора
// оставлена достаточной, чтобы OU-шаг не «съедался» округлением до 8 знаков.
// Olegka 2026-09-02 («делай графики непредсказуемее, пусть цена доходит до 1.9 TON
// за миллион и падает вниз снова»): РАСШИРЯЕМ целевой коридор gold_ton так, чтобы
// цена свободно гуляла ≈0.9e-6 … 1.9e-6 (0.9 … 1.9 TON за 1 000 000 голд) и падала
// обратно. Пик 1.9e-6 достигается с учётом множителя дирижёра (× getGoldPushMult):
// max 1.6e-6 × текущий пуш ≈1.19 = ~1.9e-6; чтобы пик не убегал выше 1.9 — понижен
// GOLD_PUSH_CAP (см. ниже). Волатильность/непредсказуемость самого шага — в SIM_PAIRS.gold_ton.
const GT_TARGET_PRICE = 0.0000012;     // центр целевого коридора (× пуш ≈ живой центр графика)
const GT_RAMP_HOURS = 12;              // «потихонечку» — доводим курс до цели за 12ч
const GT_START_BAND  = { min: 0.000000675177984, center: 0.000000787707648, max: 0.000000900237312 };
const GT_TARGET_BAND = { min: 0.00000076, center: GT_TARGET_PRICE, max: 0.0000016 };
function goldTonRampStartMs() {
  let t = Number(db.getSetting('goldTonRampStartMs'));
  if (!t || !Number.isFinite(t)) { t = Date.now(); db.setSetting('goldTonRampStartMs', t); }
  return t;
}
function applyGoldTonBandRamp() {
  const p = clamp((Date.now() - goldTonRampStartMs()) / (GT_RAMP_HOURS * 3600000), 0, 1);
  const cfg = SIM_PAIRS.gold_ton;
  const lerp = (a, b) => a + (b - a) * p;
  // «Дирижёр» рынка (market-conductor.js) поверх якорного коридора медленно ПУШИТ
  // курс золота вверх множителем (см. getGoldPushMult) — коридор сразу «видят» и
  // рынок, и AMM, и биржа (все читают getSimPrice/getSimBand) → единый фид.
  const push = getGoldPushMult();
  cfg.min    = lerp(GT_START_BAND.min,    GT_TARGET_BAND.min)    * push;
  cfg.center = lerp(GT_START_BAND.center, GT_TARGET_BAND.center) * push;
  cfg.max    = lerp(GT_START_BAND.max,    GT_TARGET_BAND.max)    * push;
}

// ─── «Дирижёр» рынка: множитель медленного пуша курса золота (Olegka 2026-08-24) ───
// Olegka (voice): «создай агента-дирижёра над AMM+биржей+рынком, который потихоньку
// пушит голду». Дирижёр (market-conductor.js) держит в settings множитель курса
// gold_ton (≥1), а здесь мы применяем его поверх якорного коридора. Потолок ×GOLD_PUSH_CAP
// — золото (его в игре избыток) дорожает в TON очень плавно и не убегает. Двигается
// ТОЛЬКО игровой коридор цены — реального движения TON нет.
// Olegka 2026-08-27: аудит показал, что золото у ЖИВЫХ игроков не избыточно, а
// ДЕФИЦИТНО и сжимается (~1.05 млрд, было 1.54 млрд) — 11 млрд это мёртвая казна.
// Дефицитному золоту логично дать дорожать в TON заметнее (но всё так же плавно):
// потолок пуша 1.25→1.5 — больше «воздуха» дирижёру, чтобы курс золота полз вверх и
// коридор перепродажи ММ поднялся ВЫШЕ пола продажи 1.1e-6 (иначе релист хоардит).
// Olegka 2026-09-02: пик графика должен доходить ДО ~1.9e-6 (1.9 TON/1М) и падать
// обратно — не выше. Понижаю потолок пуша 1.5→1.2: при GT_TARGET_BAND.max=1.6e-6
// эффективный максимум = 1.6e-6 × ≤1.2 = ~1.9e-6. Текущий множитель дирижёра (~1.19)
// ниже нового потолка → скачка нет, просто дальше вверх коридор не убегает.
export const GOLD_PUSH_CAP = 1.2;
export function getGoldPushMult() {
  const rec = db.getSetting('conductorGoldPush');
  const m = rec && Number.isFinite(Number(rec.mult)) ? Number(rec.mult) : 1;
  return clamp(m, 1, GOLD_PUSH_CAP);
}

// ─── Плавное ПОНИЖЕНИЕ коридора выкупа ресурсов на 25% ───
// Olegka 2026-08-23: «Понизь коридор выкупа ресов на 20% но не резко» → затем
// «опускай коридор торговли на ресурсных ММ на 25%» (тот же день). Коридоры
// wood/food/ore (min/center/max) плавно (за RES_RAMP_HOURS) сползают к 75% от
// стартовых значений и там ЗАКРЕПЛЯЮТСЯ. Цена сама следует за коридором (OU-возврат
// к center), а флор выкупа = cfg.min тоже опускается постепенно — резкого сброса
// нет. Момент старта рампы персистится в settings (переживает рестарт).
const RES_RAMP_HOURS = 24;             // «не резко» — доводим коридоры до цели за сутки
const RES_TARGET_FACTOR = 0.75;        // целевой уровень = 75% от старта (−25%)
const RES_RAMP_PAIRS = ['wood_gold', 'food_gold', 'ore_gold'];
// Снимок стартовых коридоров (значения на момент правки) — до любых мутаций cfg.
const RES_START_BANDS = {
  // +10% — Olegka 2026-08-27 («вздергивай цену на ресурсы на 10%»); держим синхронно с SIM_PAIRS выше.
  wood_gold: { min: 4.503212094, center: 5.297896581, max: 6.092581068 },
  food_gold: { min: 3.973422435, center: 4.635659509, max: 5.297896581 },
  ore_gold:  { min: 5.033001752, center: 7.019712970, max: 9.006424188 },
};
function resBandRampStartMs() {
  let t = Number(db.getSetting('resBandRampStartMs'));
  if (!t || !Number.isFinite(t)) { t = Date.now(); db.setSetting('resBandRampStartMs', t); }
  return t;
}
function applyResBandRamp() {
  const p = clamp((Date.now() - resBandRampStartMs()) / (RES_RAMP_HOURS * 3600000), 0, 1);
  const f = 1 - (1 - RES_TARGET_FACTOR) * p; // 1.0 → 0.80 плавно
  for (const pair of RES_RAMP_PAIRS) {
    const cfg = SIM_PAIRS[pair];
    const s = RES_START_BANDS[pair];
    if (!cfg || !s) continue;
    cfg.min    = s.min * f;
    cfg.center = s.center * f;
    cfg.max    = s.max * f;
  }
}

// ─── «Пересечение» нашего ММ (аккаунт Олега) с симуляционными ММ на gold_ton ───
// Olegka 2026-08-22: «чтоб они у меня тоже покупали и продавали». Обратную сторону
// (наши ММ ПРОДАЮТ Олегу) уже делает mm-engine — он выкупает ask-ордера симуляции.
// Здесь добавляем прямую: казна (SYSTEM) ВЫКУПАЕТ ask-ордера аккаунта Олега за TON,
// снимая его дешёвые лоты и толкая флор вверх. Экономно: TON берём из казны и
// возвращаем в неё золото Олега (escrow снят при создании ордера) → эмиссии TON
// живым игрокам нет. Жёсткий суточный лимит, чтобы казну не осушить.
const MM_CROSS_TON_PER_DAY = 3;        // TON/сутки на выкуп ask-ордеров Олега из казны (Olegka 2026-08-23: 5→3, меньше TON казны на поддержку избыточного золота)
const MM_CROSS_MAX_PER_CYCLE = 4;      // не больше стольких лотов за цикл (~30с)
function _mskDate() { return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' }); }
function _crossTonToday() {
  const rec = db.getSetting('mmCrossTonDay');
  return (rec && rec.date === _mskDate()) ? safeNum(rec.spent) : 0;
}
function _addCrossTonToday(amt) {
  const today = _mskDate();
  const rec = db.getSetting('mmCrossTonDay');
  const base = (rec && rec.date === today) ? safeNum(rec.spent) : 0;
  db.setSetting('mmCrossTonDay', { date: today, spent: +(base + safeNum(amt)).toFixed(4) });
}
function olegMMId() {
  const cfg = db.getSetting('mm_auto_config') || {};
  return String(cfg.playerId || process.env.MM_PLAYER_ID || '<ADMIN_TG_ID>');
}
function reconcileGoldTonCross() {
  let dayspent = _crossTonToday();
  if (dayspent >= MM_CROSS_TON_PER_DAY) return;
  const olegId = olegMMId();
  const asks = db.getActiveOrders('gold_ton')
    .filter((o) => String(o.playerId) === olegId)
    .sort((a, b) => a.pricePerUnit - b.pricePerUnit);
  if (!asks.length) return;
  let filled = 0;
  for (const head of asks) {
    if (filled >= MM_CROSS_MAX_PER_CYCLE || dayspent >= MM_CROSS_TON_PER_DAY) break;
    const order = db.getOrder(head.id);
    if (!order || order.status !== 'active' || order.side === 'buy') continue;
    const cost = +(order.amount * order.pricePerUnit).toFixed(4); // TON
    if (!(cost > 0)) continue;
    if (dayspent + cost > MM_CROSS_TON_PER_DAY) continue; // не влезает в суточный лимит
    const sysTons = safeNum(db.getPlayer('SYSTEM')?.tons);
    if (sysTons < cost) break; // казна пуста — TON не эмитим
    debitSystem({ tons: cost, source: `mm_cross_buy_oleg #${order.id}` });
    creditSystem({ gold: order.amount, source: `mm_cross_buy_oleg_gold #${order.id}` });
    const seller = db.getOrCreatePlayer(olegId);
    db.updatePlayer(olegId, {
      tons: +(safeNum(seller.tons) + cost).toFixed(4),
      marketTonEarned: +((seller.marketTonEarned || 0) + cost).toFixed(4),
    });
    db.updateOrder(order.id, {
      status: 'filled', filledAt: Math.floor(Date.now() / 1000),
      filledBy: 'MM_SIM', buyerName: 'MM', sellerName: seller.username || olegId,
      totalCost: cost,
    });
    dayspent += cost; _addCrossTonToday(cost); filled++;
    console.log(`[mm-sim] CROSS buy Oleg ask #${order.id}: ${order.amount} gold @ ${order.pricePerUnit} → ${cost} TON`);
  }
}

// ─── Постепенный ввод MM (4 каждые 5 часов) ───
function rolloutStartMs() {
  let t = Number(db.getSetting('mmRolloutStartMs'));
  if (!t || !Number.isFinite(t)) { t = Date.now(); db.setSetting('mmRolloutStartMs', t); }
  return t;
}
// Сколько MM введено по графику ввода: 10, 20, …, 100. Монотонно растёт со временем.
function rolloutMMCount() {
  const elapsedH = (Date.now() - rolloutStartMs()) / 3600000;
  const steps = Math.floor(elapsedH / MM_STEP_HOURS);      // 0 в самом начале
  return clamp(MM_STEP * (1 + steps), MM_STEP, MM_TOTAL);
}

// ─── Ночное окно: 90% ММ выключены 23:31–06:38 МСК (Olegka 2026-08-20) ───
// В это окно на рынке остаётся ~10% активных ММ → меньше ask-ордеров и выкупа.
const MM_NIGHT_ACTIVE_FRAC = 0.10;      // сколько ММ остаётся активными ночью
const MSK_OFFSET_MIN = 180;             // МСК = UTC+3 (без перевода часов)
const NIGHT_START_MIN = 23 * 60 + 31;   // 23:31 МСК — выключаем
const NIGHT_END_MIN   = 6 * 60 + 38;    // 06:38 МСК — включаем обратно
function isMMNightWindow(atMs = Date.now()) {
  const mskMin = (Math.floor(atMs / 60000) + MSK_OFFSET_MIN) % 1440;
  // окно пересекает полночь: [23:31 .. 24:00) ∪ [00:00 .. 06:38)
  return mskMin >= NIGHT_START_MIN || mskMin < NIGHT_END_MIN;
}

// Сколько MM активно прямо сейчас: как правило = ввод, но ночью только ~10%.
function activeMMCount() {
  const base = rolloutMMCount();
  if (isMMNightWindow()) return clamp(Math.round(base * MM_NIGHT_ACTIVE_FRAC), 1, base);
  return base;
}
// Доля активных ММ от введённых (1 днём, ~0.1 ночью) — для масштаба выкупа.
function nightScale() {
  const base = rolloutMMCount();
  return base > 0 ? activeMMCount() / base : 1;
}
// Все ли 100 введены → можно показывать графики Бинарки для ресурс-пар.
// По ГРАФИКУ ВВОДА (не по ночному окну), чтобы графики не мигали каждую ночь.
function chartsReady() { return rolloutMMCount() >= MM_TOTAL; }
// Сколько ask-ордеров держать сейчас на паре (растёт вместе с числом MM).
function asksForNow() {
  const frac = activeMMCount() / MM_TOTAL;
  return clamp(Math.round(ASKS_PER_PAIR * frac), 2, ASKS_PER_PAIR);
}

// ─── Состояние в памяти ───
// state[pair] = { price, candles:{tf:[{o,h,l,c,t}]}, forming:{tf:{o,h,l,c,t}} }
const state = {};

function seedCandles(pair, tf, endPrice) {
  const cfg = SIM_PAIRS[pair];
  const arr = [];
  let p = endPrice;
  // строим назад лёгким блужданием в коридоре, потом «пришиваем» конец к текущей цене
  const seq = [];
  for (let i = 0; i < MAX_CANDLES; i++) {
    const o = p;
    let hi = o, lo = o;
    for (let k = 0; k < 4; k++) {
      p += (Math.random() - 0.5) * cfg.vol * (cfg.max - cfg.min) * 0.6;
      p = clamp(p, cfg.min, cfg.max);
      hi = Math.max(hi, p); lo = Math.min(lo, p);
    }
    seq.push({ o, h: hi, l: lo, c: p });
  }
  const shift = endPrice - p;
  const gs = gridStart(tf);
  for (let i = 0; i < seq.length; i++) {
    const c = seq[i];
    arr.push({
      o: clamp(c.o + shift, cfg.min, cfg.max),
      h: clamp(c.h + shift, cfg.min, cfg.max),
      l: clamp(c.l + shift, cfg.min, cfg.max),
      c: clamp(c.c + shift, cfg.min, cfg.max),
      t: gs - (seq.length - i) * tf * 1000,
    });
  }
  return arr;
}

function initState() {
  const saved = db.getSetting('mmSimPrices') || {};
  for (const pair of SIM_PAIR_IDS) {
    const cfg = SIM_PAIRS[pair];
    const price = clamp(Number(saved[pair]) || cfg.center, cfg.min, cfg.max);
    const candles = {};
    const forming = {};
    for (const tf of TFS) {
      candles[tf] = seedCandles(pair, tf, price);
      forming[tf] = { o: price, h: price, l: price, c: price, t: gridStart(tf) };
    }
    state[pair] = { price, candles, forming };
  }
}

// Один шаг цены: возврат к центру + шум от «сделок MM друг с другом».
function stepPrice(pair) {
  const cfg = SIM_PAIRS[pair];
  const st = state[pair];
  const width = cfg.max - cfg.min;
  // theta — сила притяжения к центру (0.03→0.018 — Olegka 2026-08-31: слабее возврат к
  // центру, цена гуляет шире = волатильнее). Пара может задать СВОЙ theta (cfg.theta):
  // gold_ton (Бинарка) держим на ~0.005 — почти рандом-волк, направление не читается.
  const theta = Number.isFinite(cfg.theta) ? cfg.theta : 0.018;
  const noise = (Math.random() - 0.5) * 2 * cfg.vol * width;
  // Доп. случайный «порыв» (Olegka 2026-08-31): непредсказуемый рывок вверх/вниз поверх
  // шага, чтобы в 15-сек окне Бинарки направление было честной монеткой даже у границ.
  const jitter = cfg.jitter ? (Math.random() - 0.5) * 2 * cfg.jitter * width : 0;
  let p = st.price + theta * (cfg.center - st.price) + noise + jitter;
  // мягкий отскок от границ коридора
  if (p < cfg.min) p = cfg.min + Math.abs(noise) * 0.5;
  if (p > cfg.max) p = cfg.max - Math.abs(noise) * 0.5;
  st.price = clamp(+p.toFixed(cfg.decimals || 6), cfg.min, cfg.max);
}

function updateCandles(pair) {
  const st = state[pair];
  const p = st.price;
  for (const tf of TFS) {
    let f = st.forming[tf];
    const gs = gridStart(tf);
    if (f.t !== gs) {
      // закрыть текущую и открыть новую по сетке реального времени
      st.candles[tf].push({ o: f.o, h: f.h, l: f.l, c: f.c, t: f.t });
      while (st.candles[tf].length > MAX_CANDLES) st.candles[tf].shift();
      f = { o: p, h: p, l: p, c: p, t: gs };
      st.forming[tf] = f;
    } else {
      f.c = p; f.h = Math.max(f.h, p); f.l = Math.min(f.l, p);
    }
  }
}

// ─── Реальные ask-ордера MM на рынке (держат цену в коридоре) ───
// eggs_gold пропускаем — chart-only. Число ордеров растёт вместе с вводом MM.
// Только свои лоты (mmk_*) этой же пары: номер из памяти мог достаться лоту игрока (12.12.2026 — клонирование ресурсов).
function isOwnAsk(o, pair) { return String(o.playerId).startsWith('mmk_') && o.pair === pair && o.kind !== 'item'; }
function reconcileMarketOrders(pair) {
  const cfg = SIM_PAIRS[pair];
  const idsSetting = db.getSetting('mmSimAskIds') || {};
  let ids = Array.isArray(idsSetting[pair]) ? idsSetting[pair].slice() : [];
  if (!cfg.marketOrders) {
    // Пара стала chart-only (marketOrders:false, напр. gold_ton — Olegka 2026-09-23
    // «отключи ММ на продажу голды»). Снимаем ВСЕ ask-лоты ММ по этой паре, чтобы
    // ранее выставленный на продажу голд ушёл с рынка, затем выходим. Идемпотентно.
    const stale = db.getActiveOrders(pair)
      .filter(o => String(o.playerId).startsWith('mmk_') && o.side !== 'buy');
    for (const o of stale) {
      db.updateOrder(o.id, { status: 'cancelled', cancelledAt: Math.floor(Date.now() / 1000) });
    }
    if (ids.length) { idsSetting[pair] = []; db.setSetting('mmSimAskIds', idsSetting); }
    return;
  }
  const st = state[pair];
  const asksNow = asksForNow();

  const dec = cfg.decimals || 6;
  for (let slot = 0; slot < asksNow; slot++) {
    // цена: небольшой веер вверх от текущей цены, но не выше потолка коридора
    const frac = slot / Math.max(1, asksNow - 1);
    let price = st.price * (1 + 0.002 + frac * 0.06);
    price = clamp(+price.toFixed(dec), cfg.min, cfg.max);
    const amount = Math.floor(rnd(cfg.amtMin || 400, cfg.amtMax || 4000));
    const seller = mmId(slot * 7 + SIM_PAIR_IDS.indexOf(pair) * 13);

    const existing = ids[slot] != null ? db.getOrder(ids[slot]) : null;
    if (existing && existing.status === 'active' && existing.side !== 'buy' && isOwnAsk(existing, pair)) {
      db.updateOrder(existing.id, { pricePerUnit: price, amount });
    } else {
      const ord = db.createOrder(seller, pair, amount, price);
      ids[slot] = ord.id;
    }
  }
  // Слоты сверх asksNow (ночью пул сжимается) — снимаем лишние ask-ордера с рынка.
  for (let slot = asksNow; slot < ids.length; slot++) {
    const extra = ids[slot] != null ? db.getOrder(ids[slot]) : null;
    if (extra && extra.status === 'active' && extra.side !== 'buy' && isOwnAsk(extra, pair)) {
      db.updateOrder(extra.id, { status: 'cancelled', cancelledAt: Math.floor(Date.now() / 1000) });
    }
  }
  ids.length = asksNow;
  idsSetting[pair] = ids;
  db.setSetting('mmSimAskIds', idsSetting);
}

// ─── Выкуп у игроков за голд (держим ФЛОР коридора) ───
// Olegka 2026-08-20: «ММ на парах Еда/Руда/Дерево могут выкупать у игроков тоже
// за голду, чтоб держать цену». Скупаем лоты ЖИВЫХ игроков, выставленные ДЕШЕВЛЕ
// нижней границы коридора (cfg.min) — именно они тянут цену вниз. Платим продавцу
// его же цену голдом (голд эмитится — это и есть цена поддержки флора), лот
// закрываем как исполненный, ресурс «поглощается» ММ. Только ресурс/голд пары с
// buyback:true. gold_ton НЕ выкупаем (ММ там TON не тратят, чужие лоты не берут —
// см. шапку файла). Бюджет за цикл ограничен, чтобы дампы-киты не минтили голд.
const MM_BUYBACK_GOLD_BUDGET = Number(process.env.MM_BUYBACK_GOLD_BUDGET) || 5_000_000; // голд / пара / цикл (~30с)
const MM_BUYBACK_MAX_ORDERS = 40; // не больше стольких лотов за цикл на пару
const RES_LABEL = {
  wood: { icon: '🪵', ru: 'дерева' },
  food: { icon: '🍖', ru: 'еды' },
  ore:  { icon: '⛏️', ru: 'руды' },
};

function isRealSeller(id) {
  const s = String(id);
  return !isSystemPlayer(id) && !s.startsWith('mmk_') && !s.startsWith('npc_');
}

function reconcileBuyback(pair) {
  const cfg = SIM_PAIRS[pair];
  if (!cfg.marketOrders || !cfg.buyback) return;
  // sub-флор лоты живых игроков, дешёвые первыми
  const subFloor = db.getActiveOrders(pair)
    .filter((o) => o.pricePerUnit < cfg.min && isRealSeller(o.playerId))
    .sort((a, b) => a.pricePerUnit - b.pricePerUnit);
  if (!subFloor.length) return;

  // Ночью активны ~10% ММ → и выкуп (эмиссия голда) масштабируем на ту же долю.
  const scale = nightScale();
  let budget = Math.floor(MM_BUYBACK_GOLD_BUDGET * scale);
  const maxOrders = Math.max(1, Math.round(MM_BUYBACK_MAX_ORDERS * scale));
  let bought = 0;
  for (const head of subFloor) {
    if (bought >= maxOrders || budget <= 0) break;
    // перечитываем свежий ордер перед мутацией (мог быть куплен/снят)
    const order = db.getOrder(head.id);
    if (!order || order.status !== 'active' || order.side === 'buy') continue;
    if (!(order.pricePerUnit < cfg.min) || !isRealSeller(order.playerId)) continue;

    const cost = Math.max(1, Math.floor(order.amount * order.pricePerUnit)); // голд, целыми
    if (cost > budget) continue; // не влезает в бюджет цикла — оставим на следующий

    const sellerId = order.playerId;
    const seller = db.getOrCreatePlayer(sellerId);
    const sellerRes = { ...(seller.resources || {}) };
    sellerRes.gold = +(safeNum(sellerRes.gold) + cost).toFixed(1);
    db.updatePlayer(sellerId, { resources: sellerRes });

    db.updateOrder(order.id, {
      status: 'filled',
      filledAt: Math.floor(Date.now() / 1000),
      filledBy: 'MM_SIM',
      buyerName: 'MM',
      sellerName: seller.username || sellerId,
      totalCost: cost,
    });

    const lbl = RES_LABEL[cfg.res] || { icon: '', ru: cfg.res };
    try {
      notifyPlayerMarketSale(sellerId,
        `💰 Рынок выкупил твой лот: ${order.amount.toLocaleString('ru-RU')} ${lbl.icon} ${lbl.ru} ` +
        `по ${order.pricePerUnit} → зачислено <b>${cost.toLocaleString('ru-RU')} 🪙 золота</b>.`);
    } catch (e) { /* уведомление не критично */ }

    budget -= cost;
    bought++;
    console.log(`[mm-sim] BUYBACK ${pair} #${order.id}: ${order.amount} @ ${order.pricePerUnit} → ${cost} gold → ${sellerId}`);
  }
}

// ─── Вольное плавание: снять все стоящие ask-ордера ММ-ботов (mmk_*) с рынка ───
// Живые лоты игроков и gold_ton-аски Олега не трогаем — они «плывут» дальше как есть.
function cancelAllMMAsks() {
  let n = 0;
  const nowSec = Math.floor(Date.now() / 1000);
  for (const pair of SIM_PAIR_IDS) {
    for (const o of db.getActiveOrders(pair)) {
      if (!o || o.side === 'buy') continue;
      if (!String(o.playerId).startsWith('mmk_')) continue;
      try { db.updateOrder(o.id, { status: 'cancelled', cancelledAt: nowSec }); n++; } catch (_) {}
    }
  }
  db.setSetting('mmSimAskIds', {}); // забыть слоты — заново их не переиспользуем
  if (n) console.log(`[mm-sim] free-float: снято ${n} ask-ордеров ММ-ботов с рынка`);
}

// ─── Публичное API ───
function getSimFeed(pair, tfSec) {
  if (!isSimPair(pair)) return null;
  const cfg = SIM_PAIRS[pair];
  const st = state[pair];
  if (!st) return null;
  const tf = TFS.includes(+tfSec) ? +tfSec : 5;
  const dec = cfg.decimals || 6;
  const closed = st.candles[tf] || [];
  const forming = st.forming[tf];
  const candles = closed.concat(forming ? [forming] : []).map(c => ({
    o: +c.o.toFixed(dec), h: +c.h.toFixed(dec), l: +c.l.toFixed(dec), c: +c.c.toFixed(dec), t: c.t,
  }));
  return {
    pair,
    resource: cfg.res,
    price: +st.price.toFixed(cfg.decimals || 6),
    band: { min: cfg.min, max: cfg.max, center: cfg.center },
    mmCount: activeMMCount(),
    mmTotal: MM_TOTAL,
    chartsReady: chartsReady(),
    tf,
    candles,
    serverTime: Math.floor(Date.now() / 1000),
  };
}

function getSimSummary() {
  const pairs = {};
  for (const pair of SIM_PAIR_IDS) {
    const cfg = SIM_PAIRS[pair];
    const price = state[pair] ? state[pair].price : cfg.center;
    pairs[pair] = {
      resource: cfg.res,
      price: +price.toFixed(cfg.decimals || 6),
      band: { min: cfg.min, max: cfg.max, center: cfg.center },
    };
  }
  return {
    pairs,
    mmCount: activeMMCount(),
    mmTotal: MM_TOTAL,
    chartsReady: chartsReady(),
    serverTime: Math.floor(Date.now() / 1000),
  };
}

// ─────────────────────────────────────────────────────────────────────────
// БИНАРКА — «котировки от балды» (Olegka 2026-09-02)
// «В бинарке котировки от балды поставь, пусть двигаются как заблагорассудится,
//  никакой логики, просто в рамках приблизительных наших цен.»
// Отдельный ценовой фид ТОЛЬКО для графика Бинарки: чистое случайное блуждание
// БЕЗ возврата к центру и без ММ-логики — «двигается как хочет». Держится «в рамках
// наших цен» лишь мягким отскоком от границ ЖИВОГО коридора соответствующей пары
// (getSimBand): гуляет свободно, но в тех же приблизительных пределах, что и настоящий
// курс. Живой РЫНОК/AMM/Биржа этот фид НЕ читают — только Бинарка (см. routes/bank.js).
// Server-authoritative: исход ставки считается по ЭТОМУ же фиду, поэтому что игрок
// видит на графике — то и есть цена входа/закрытия (WYSIWYG, подделать нельзя).
const BINARY_PAIR_IDS = ['gold_ton', 'wood_gold', 'food_gold', 'ore_gold'];
const BINARY_STEP_FRAC = 0.10; // размах шага «от балды» — доля ширины коридора за тик
const binaryState = {};

// ── График ПРОТИВ толпы (Olegka 2026-09-20, ПРОД) ─────────────────────────────
// «Следи за ставками людей: если кто-то ставит на повышение — разворачивай график
// в другую сторону.» Копим «давление ставок» по паре: ставка buy(вверх) → +,
// sell(вниз) → −, вес ~ размеру ставки. В stepBinary толкаем цену в ПРОТИВОПОЛОЖНУЮ
// сторону (толпа поставила вверх → график вниз), чтобы их ставки не срабатывали.
// Давление затухает каждый тик (ставки короткие: 15/30/60с), новые ставки его
// освежают. Bias ограничен — график остаётся «живым» рандом-волком, а не обрывом.
const binaryPressure = {};              // pair -> число со знаком (лин толпы), затухает
const BINARY_PRESSURE_DECAY = 0.92;     // затухание давления за тик (пол-жизни ~8 тиков ≈ 16с)
const BINARY_PRESSURE_CAP = 1.5;        // насыщение накопленного давления
const BINARY_BIAS_FRAC = 0.12;          // макс. доля ширины коридора на разворот за тик

// Зарегистрировать ставку игрока в давлении толпы (зовётся из routes/bank.js при
// постановке). weight ~ нормированный размер ставки (см. bank.js). Идёт В СТОРОНУ
// ставки; разворот против неё делает stepBinary.
export function nudgeBinaryPressure(pair, direction, weight = 1) {
  if (!BINARY_PAIR_IDS.includes(pair)) return;
  const dir = direction === 'buy' ? 1 : (direction === 'sell' ? -1 : 0);
  if (!dir) return;
  const w = clamp(Number(weight) || 1, 0.2, 2.5);
  const cur = Number(binaryPressure[pair]) || 0;
  binaryPressure[pair] = clamp(cur + dir * 0.6 * w, -BINARY_PRESSURE_CAP, BINARY_PRESSURE_CAP);
}

// Приблизительный коридор «наших цен» = живой sim-коридор пары (для gold_ton он ползёт
// вместе с рампой/дирижёром — Бинарка гуляет в тех же рамках).
function binaryBand(pair) {
  const b = getSimBand(pair);
  if (b) return b;
  const cfg = SIM_PAIRS[pair];
  return { min: cfg.min, center: cfg.center, max: cfg.max };
}

function seedBinaryCandles(pair, tf, endPrice) {
  const band = binaryBand(pair);
  const width = band.max - band.min;
  const arr = [];
  let p = endPrice;
  const seq = [];
  for (let i = 0; i < MAX_CANDLES; i++) {
    const o = p; let hi = o, lo = o;
    for (let k = 0; k < 4; k++) {
      p += (Math.random() - 0.5) * BINARY_STEP_FRAC * width;
      p = clamp(p, band.min, band.max);
      hi = Math.max(hi, p); lo = Math.min(lo, p);
    }
    seq.push({ o, h: hi, l: lo, c: p });
  }
  const shift = endPrice - p;
  const gs = gridStart(tf);
  for (let i = 0; i < seq.length; i++) {
    const c = seq[i];
    arr.push({
      o: clamp(c.o + shift, band.min, band.max),
      h: clamp(c.h + shift, band.min, band.max),
      l: clamp(c.l + shift, band.min, band.max),
      c: clamp(c.c + shift, band.min, band.max),
      t: gs - (seq.length - i) * tf * 1000,
    });
  }
  return arr;
}

function initBinaryState() {
  const saved = db.getSetting('binarySimPrices') || {};
  for (const pair of BINARY_PAIR_IDS) {
    const band = binaryBand(pair);
    const price = clamp(Number(saved[pair]) || band.center, band.min, band.max);
    const candles = {};
    const forming = {};
    for (const tf of TFS) {
      candles[tf] = seedBinaryCandles(pair, tf, price);
      forming[tf] = { o: price, h: price, l: price, c: price, t: gridStart(tf) };
    }
    binaryState[pair] = { price, candles, forming };
  }
}

// Один шаг «от балды»: чистый рандом-волк, никакого притяжения к центру. В рамках
// коридора наших цен держим только мягким отскоком от границ.
function stepBinary(pair) {
  const st = binaryState[pair];
  if (!st) return;
  const cfg = SIM_PAIRS[pair];
  const band = binaryBand(pair);
  const width = band.max - band.min;
  // Разворот ПРОТИВ толпы: давление>0 (ставят вверх) → цену ВНИЗ, и наоборот.
  const press = clamp(Number(binaryPressure[pair]) || 0, -1, 1);
  const bias = -press * BINARY_BIAS_FRAC * width;
  let p = st.price + (Math.random() - 0.5) * 2 * BINARY_STEP_FRAC * width + bias;
  binaryPressure[pair] = (Number(binaryPressure[pair]) || 0) * BINARY_PRESSURE_DECAY;
  if (p < band.min) p = band.min + Math.random() * 0.3 * width;
  if (p > band.max) p = band.max - Math.random() * 0.3 * width;
  st.price = clamp(+p.toFixed((cfg && cfg.decimals) || 6), band.min, band.max);
}

function updateBinaryCandles(pair) {
  const st = binaryState[pair];
  if (!st) return;
  const p = st.price;
  for (const tf of TFS) {
    let f = st.forming[tf];
    const gs = gridStart(tf);
    if (f.t !== gs) {
      st.candles[tf].push({ o: f.o, h: f.h, l: f.l, c: f.c, t: f.t });
      while (st.candles[tf].length > MAX_CANDLES) st.candles[tf].shift();
      f = { o: p, h: p, l: p, c: p, t: gs };
      st.forming[tf] = f;
    } else {
      f.c = p; f.h = Math.max(f.h, p); f.l = Math.min(f.l, p);
    }
  }
}

// Цена Бинарки «сейчас» — АВТОРИТЕТНАЯ для исхода ставки (bank.js). null — если пара
// не из Бинарки или состояние ещё не готово (тогда bank.js падает на getSimPrice).
function getBinaryPrice(pair) {
  const st = binaryState[pair];
  if (!st) return null;
  const cfg = SIM_PAIRS[pair];
  return +Number(st.price).toFixed((cfg && cfg.decimals) || 6);
}

function getBinaryFeed(pair, tfSec) {
  if (!BINARY_PAIR_IDS.includes(pair)) return null;
  const cfg = SIM_PAIRS[pair];
  const st = binaryState[pair];
  if (!st) return null;
  const tf = TFS.includes(+tfSec) ? +tfSec : 5;
  const dec = cfg.decimals || 6;
  const band = binaryBand(pair);
  const closed = st.candles[tf] || [];
  const forming = st.forming[tf];
  const candles = closed.concat(forming ? [forming] : []).map(c => ({
    o: +c.o.toFixed(dec), h: +c.h.toFixed(dec), l: +c.l.toFixed(dec), c: +c.c.toFixed(dec), t: c.t,
  }));
  return {
    pair,
    resource: cfg.res,
    price: +st.price.toFixed(dec),
    band: { min: band.min, max: band.max, center: band.center },
    mmCount: activeMMCount(),
    mmTotal: MM_TOTAL,
    chartsReady: chartsReady(),
    tf,
    candles,
    serverTime: Math.floor(Date.now() / 1000),
  };
}

let _timer = null;
let _tickN = 0;
let _lastLoggedActive = 0;

function startMarketSim() {
  if (_timer) return;
  applyGoldTonBandRamp();        // поднять коридор gold_ton по текущему прогрессу рампы ДО initState
  goldTonRampStartMs();          // зафиксировать момент старта рампы курса (persist)
  applyResBandRamp();            // понизить коридоры ресурсов по текущему прогрессу рампы ДО initState
  resBandRampStartMs();          // зафиксировать момент старта рампы ресурсов (persist)
  initState();
  initBinaryState();             // отдельный «от балды» фид для графика Бинарки
  rolloutStartMs(); // зафиксировать момент старта ввода (persist)
  _lastLoggedActive = activeMMCount();
  console.log(`[mm-sim] Старт: активно ${_lastLoggedActive}/${MM_TOTAL} MM, пары ${SIM_PAIR_IDS.join(', ')} (chartsReady=${chartsReady()})`);
  // сразу выставить ордера на рынок + подобрать sub-флор лоты игроков
  if (MM_FREE_FLOAT && MM_SELF_TRADE) {
    console.log('[mm-sim] САМИ С СОБОЙ: сим-ММ держат ask-книгу по ресурс-парам (env MM_SELF_TRADE), выкуп/кросс выключены');
    for (const pair of SIM_PAIR_IDS) {
      try { reconcileMarketOrders(pair); } catch (e) { console.error('[mm-sim] reconcile init', pair, e.message); }
    }
  } else if (MM_FREE_FLOAT) {
    // Вольное плавание: снимаем стоящие ask-ордера ММ-ботов, чтобы книга отпустилась.
    try { cancelAllMMAsks(); } catch (e) { console.error('[mm-sim] free-float cancel', e.message); }
    console.log('[mm-sim] ВОЛЬНОЕ ПЛАВАНИЕ: ММ-ордера не выставляются, выкуп/кросс выключены, фид цен/свечей активен');
  } else {
    if (MM_NO_BUYOUT) console.log('[mm-sim] БЕЗ ВЫКУПА: ММ ставят свои ордера, но лоты игроков не скупаются (env MM_NO_BUYOUT)');
    for (const pair of SIM_PAIR_IDS) {
      try { reconcileMarketOrders(pair); } catch (e) { console.error('[mm-sim] reconcile init', pair, e.message); }
      if (!MM_NO_BUYOUT) { try { reconcileBuyback(pair); } catch (e) { console.error('[mm-sim] buyback init', pair, e.message); } }
    }
    if (!MM_NO_BUYOUT) { try { reconcileGoldTonCross(); } catch (e) { console.error('[mm-sim] cross init', e.message); } }
  }
  _timer = setInterval(() => {
    try {
      applyGoldTonBandRamp(); // плавно тянем коридор gold_ton к цели 1e-6
      applyResBandRamp();     // плавно опускаем коридоры ресурсов к −20%
      for (const pair of SIM_PAIR_IDS) {
        stepPrice(pair);
        updateCandles(pair);
      }
      // Бинарка — независимый «от балды» рандом-волк (не влияет на рынок/AMM/биржу).
      for (const pair of BINARY_PAIR_IDS) {
        stepBinary(pair);
        updateBinaryCandles(pair);
      }
      _tickN++;
      if (_tickN % RESEED_EVERY_TICKS === 0) {
        const prices = {};
        for (const pair of SIM_PAIR_IDS) {
          prices[pair] = state[pair].price;
          if (!MM_FREE_FLOAT || MM_SELF_TRADE) {
            try { reconcileMarketOrders(pair); } catch (e) { console.error('[mm-sim] reconcile', pair, e.message); }
            if (!MM_FREE_FLOAT && !MM_NO_BUYOUT) { try { reconcileBuyback(pair); } catch (e) { console.error('[mm-sim] buyback', pair, e.message); } }
          }
        }
        if (!MM_FREE_FLOAT && !MM_NO_BUYOUT) {
          try { reconcileGoldTonCross(); } catch (e) { console.error('[mm-sim] cross', e.message); }
        }
        db.setSetting('mmSimPrices', prices); // якорь цены для рестарта
        const binPrices = {};
        for (const pair of BINARY_PAIR_IDS) if (binaryState[pair]) binPrices[pair] = binaryState[pair].price;
        db.setSetting('binarySimPrices', binPrices); // якорь «от балды»-фида Бинарки для рестарта
        // Лог, когда очередная партия MM «переехала» на прод.
        const act = activeMMCount();
        if (act !== _lastLoggedActive) {
          _lastLoggedActive = act;
          console.log(`[mm-sim] Введено ${act}/${MM_TOTAL} MM${chartsReady() ? ' — все на месте, графики Бинарки включены' : ''}`);
        }
      }
    } catch (e) { console.error('[mm-sim] tick error:', e.message); }
  }, TICK_MS);
  if (_timer.unref) _timer.unref();
}

function stopMarketSim() {
  if (_timer) { clearInterval(_timer); _timer = null; }
}

export {
  SIM_PAIRS,
  SIM_PAIR_IDS,
  MM_TOTAL,
  TFS,
  isSimPair,
  getSimBand,
  getSimPrice,
  getMarketMid,
  activeMMCount,
  chartsReady,
  getSimFeed,
  getSimSummary,
  getBinaryPrice,
  getBinaryFeed,
  startMarketSim,
  stopMarketSim,
};
