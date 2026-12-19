// ─────────────────────────────────────────────────────────────────────────
// Market Guard — анти-манипуляционный слой рынка (Olegka 2026-08-24:
// «Улавливай манипулятивные движения на рынке и делай всё, чтобы манипуляция
// не прошла. Киты научились манипулировать — будь хитрее их»).
//
// Аудит прод-рынка (server/tmp-manip-audit.mjs) выявил три реальных вектора:
//   1) Дренаж TON из MM: киты сливают gold_ton-лоты в MM Олега и выкачивают
//      реальный TON (один кит — 7 TON за 48ч; суточный лимит 5 TON выбирается
//      несколькими китами почти полностью каждый день).
//   2) Экстремальные цены (спуфинг книги): десятки активных лотов с ценой в
//      ×10 выше / далеко ниже реального коридора — засоряют флор/график и служат
//      приманкой для чужих филлов и для авто-выкупа MM.
//   3) Спуфинг отменами (layering): выставил крупный ордер, качнул флор, снял.
//
// Принципы:
//   • Бьём ТОЛЬКО по манипуляциям — легальную торговлю не трогаем (пороги
//     заведомо шире нормальной волатильности).
//   • Симуляционные ММ (mmk_/npc_/SYSTEM) и наш MM освобождены — они держат
//     коридор и торгуют между собой намеренно.
//   • Fail-open: любая ошибка стража НЕ должна ломать торговлю — при исключении
//     ордер проходит (см. try/catch на местах вызова).
// ─────────────────────────────────────────────────────────────────────────

import { getSimBand } from './mm-market-sim.js';

// ─── Настройки ───
// Пары с реальным ценовым коридором ММ (по ним ловим ценовые аномалии). Яйца
// (eggs_*) НЕ включаем: их P2P-флор (1499 голд/яйцо) намеренно не связан с
// chart-only sim-коридором (72–132), общий бэнд-гард их бы ложно блокировал.
const BAND_PAIRS = new Set(['wood_gold', 'food_gold', 'ore_gold', 'gold_ton']);
// ВЕРХНЯЯ граница (band.max × PRICE_BAND_MULT). Olegka 2026-08-27 («чего ты не
// даёшь людям тоже торговать?»): верхний кап ×3 душил честных продавцов, которые
// просто хотят выставить ДОРОЖЕ коридора. А продать дорого рынок не роняет и TON
// у ММ не выкачивает — ММ авто-выкупает только ДЕШЁВЫЕ демпинги, а флор/график
// считается по 10 САМЫМ ДЕШЁВЫМ лотам (дорогой лот его не двигает). То есть
// верхний кап почти ничего не защищал, но людям торговать не давал. Поднимаю
// ×3 → ×10: продавай хоть кратно выше рынка — заполнится, только если покупатель
// согласится, это проблема продавца, а не манипуляция. Нижний пол (анти-wash-
// trade / анти-дамп-флуд) остаётся жёстким — его Олег сам просил не ослаблять.
const PRICE_BAND_MULT = 10;
// НИЖНЯЯ граница для РЕСУРСНЫХ пар (wood/food/ore _gold).
// ⚠ Olegka 2026-08-24 (revert мягкого пола): «не учёл, что они могут САМИ СЕБЕ
// продать и залить рынок — нельзя давать продать по такой цене, рынок в другом
// коридоре идёт». Ранее (тем же днём) пол был ослаблен до band.min/20 (≈0.2
// голд/дерево при рынке ~4.8), чтобы человек мог отдать свой ресурс дёшево. Но
// кит выставляет ультра-дешёвый лот и ВЫКУПАЕТ его сам (wash-trade) — печатает
// сделку/флор далеко ВНЕ коридора и «заливает» рынок. Возвращаем симметричный
// ×3 (как у верхней границы): продать можно вплоть до band.min/3,
// что всё ещё сильно ниже коридора для честной скидки, но отсекает
// суб-коридорный дамп-флуд.
// Olegka 2026-08-29 («очень отличаются цены рынка от биржи, синхронизируй»): 80%+
// живых лотов стояли НИЖЕ дна коридора ММ (band.min/3 давал уезжать втрое ниже) →
// «пол рынка» был ~25-30% ниже курса Биржи (mid). Биржа зажимает заявки строго в
// [band.min, band.max]; чтобы РЫНОК жил в том же коридоре, ужимаю нижнюю границу
// band.min/3 → band.min (×1): пол рынка = дно коридора Биржи, ниже курса ММ ставить
// нельзя (как на Бирже). Скидка внутри коридора (band.min ~на 15-20% ниже mid) есть.
const PRICE_BAND_LOW_MULT_RES = 1;
const RES_BAND_PAIRS = new Set(['wood_gold', 'food_gold', 'ore_gold']);
// НИЖНЯЯ граница для ГОЛДА (gold_ton).
// Olegka 2026-08-24 (скрин «почему ты не даёшь ставить ниже цену?»): жёсткий пол
// band.min (×1) слишком тесный — не давал честно скинуть голду даже чуть ниже
// живого коридора. Ослабляю до band.min/3 — симметрично верхней ×3 и как у
// ресурсов: продать можно заметно ниже коридора (честная скидка), но экстремальный
// суб-коридорный дамп-флуд/спуф всё ещё отсечён. Реальный дренаж TON из ММ через
// дешёвый дамп по-прежнему ограничен НЕ этим полом, а суточным капом выкупа MM
// (MM_SELL_CAP_TON_PER_DAY + общий MAX_TON_PER_DAY), так что послабление безопасно.
// Верх остаётся ×3 (продать дорого = проблема только продавца). Ноль-цена
// («отдать голд бесплатно», owner 2026-08-20) проходит выше по price>0 гейту.
const PRICE_BAND_LOW_MULT_GOLD = 3;

// ЖЁСТКИЙ ФИКС-ФЛОР gold_ton.
// Olegka 2026-08-28 («кто дампит цену? наша цена должна быть ВЫШЕ»): аудит показал,
// что честная цена голда ≈ 1e-6 TON/голд (взвешенная по AMM-ликвидности gold_ton:
// ~170M голд ↔ ~173 TON эскроу; совпадает с целью коридора GT_TARGET_PRICE=1e-6),
// а на рынке живые сливали лоты до 4.7e-7 — вдвое ниже. Дамп был возможен, потому
// что пол стоял на 1e-7 (0.1 TON/1М голд) — в 10 раз ниже коридора ММ. Поднимаю пол
// до 9e-7 (0.9 TON / 1 000 000 голд) = нижняя граница коридора ММ: ниже того, что
// сам маркет-мейкер держит (≈1e-6), выставить голд НЕЛЬЗЯ. Прежний пол 0.1 TON/1М
// (Olegka 2026-08-27) сознательно перекрыт этой более свежей задачей владельца.
// Olegka 2026-08-28 (heads-up про раздачу сундуков за покупки в CS): «готовь ММ
// делать просадку». Чтобы флуд голды реально мог просесть, а не упереться в пол
// 9e-7 (всего ~10% ниже коридора), временно опускаю фикс-пол до 3e-7 (0.3 TON /
// 1 000 000 голд) — окно для настоящей просадки, но всё ещё ×3 выше старого
// wash-пола 1e-7. Вернуть после раздачи = поднять обратно к 9e-7.
// Olegka 2026-08-29 («синхронизируй цены рынка и биржи»): раздача сундуков CS (под
// которую пол временно опускали до 3e-7) завершена 28.08 → возвращаю пол к 9e-7
// (0.9 TON / 1М голд) = дно коридора ММ (band.min gold_ton) = пол Биржи. Живые
// дампили голд до 4e-7 (−61% к курсу ММ ~1.03e-6) — это и был главный разрыв
// «рынок ≠ биржа». Теперь ниже курса ММ выставить голд нельзя (как на Бирже).
// Olegka 2026-09-04 (пересылка от игрока «не могу поставить голд ниже 0.9 за 1 лям»):
// опускаю фикс-пол 9e-7 → 1e-7 (0.1 TON / 1М голд) — при выключенном ММ (free-float)
// авто-выкупа нет, никто не обязан покупать дамп, лот заполнится только если покупатель
// согласится. Даю игрокам ставить свою цену. 1e-7 остаётся анти-wash минимумом (>0).
export const GOLD_TON_HARD_FLOOR = 1e-7;

// Спуфинг: сколько отмен за окно допускаем, прежде чем включить кулдаун.
const SPOOF_WINDOW_SEC = 600;    // окно наблюдения — 10 мин
const SPOOF_MAX_CANCELS = 8;     // > стольких отмен за окно → кулдаун
const SPOOF_COOLDOWN_SEC = 300;  // блок новых ордеров на 5 мин

// Анти-фарм MM: сколько ОДИН реальный игрок может «слить» в авто-выкуп MM за
// сутки. Спред общий суточный лимит (MAX_TON_PER_DAY) между многими, чтобы один
// кит не выгребал весь TON-бюджет MM.
// Olegka 2026-08-31: «выкупай с лимитом х2 от сейчас» — удваиваю анти-фарм лимит
// на одного продавца (общий суточный кап MAX_TON_PER_DAY тоже удвоен). Глубокие
// дампы ≤50% флора выкупаются в обход этого лимита (см. DEEP_DUMP_FLOOR_FRAC).
const MM_SELL_CAP_TON_PER_DAY = 2.0;         // TON/сутки на одного продавца (было 1.0)
const MM_SELL_CAP_GOLD_PER_DAY = 4_000_000;  // голд/сутки на одного продавца (было 2M)

function safeNum(v) { return Number.isFinite(v) ? v : 0; }
function nowSec() { return Math.floor(Date.now() / 1000); }
function mskDate() { return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' }); }

// ─────────────────────────────────────────────────────────────────────────
// 1) Ценовой бэнд-гард: цена ордера далеко вне коридора ММ = манипуляция.
// Возвращает null, если цена в норме; иначе {reason, lo, hi} для 400-ответа.
// Ноль-цену НЕ трогаем (gold_ton «отдать голд бесплатно» разрешён владельцем).
// ─────────────────────────────────────────────────────────────────────────
export function priceBandViolation(pair, price) {
  try {
    if (!BAND_PAIRS.has(pair)) return null;
    if (!(price > 0)) return null; // ноль/пусто — пусть решает базовая валидация роута
    const band = getSimBand(pair);
    if (!band || !(band.min > 0) || !(band.max > 0)) return null;
    // gold_ton — ЖЁСТКИЙ фикс-пол 1e-7 (0.1 TON / 1M голд), не динамический band.min/3.
    const lo = pair === 'gold_ton'
      ? GOLD_TON_HARD_FLOOR
      : band.min / (RES_BAND_PAIRS.has(pair) ? PRICE_BAND_LOW_MULT_RES : PRICE_BAND_MULT);
    const hi = band.max * PRICE_BAND_MULT;
    if (price < lo || price > hi) {
      const dec = pair === 'gold_ton' ? 9 : 4;
      return {
        reason: 'price_out_of_band',
        lo: +lo.toFixed(dec),
        hi: +hi.toFixed(dec),
        center: +band.center.toFixed(dec),
      };
    }
    return null;
  } catch { return null; } // fail-open
}

// Тот же коридор [lo, hi], что применяет priceBandViolation, но как ЗНАЧЕНИЯ —
// чтобы Биржа держала заявки ровно в тех же границах, что и живой рынок (единый
// торговый диапазон рынок↔биржа, Olegka 2026-08-30). null — пара без коридора.
export function priceBounds(pair) {
  try {
    if (!BAND_PAIRS.has(pair)) return null;
    const band = getSimBand(pair);
    if (!band || !(band.min > 0) || !(band.max > 0)) return null;
    const lo = pair === 'gold_ton'
      ? GOLD_TON_HARD_FLOOR
      : band.min / (RES_BAND_PAIRS.has(pair) ? PRICE_BAND_LOW_MULT_RES : PRICE_BAND_MULT);
    const hi = band.max * PRICE_BAND_MULT;
    return { lo, hi, band };
  } catch { return null; }
}

// ─────────────────────────────────────────────────────────────────────────
// 2) Спуф-трекер отмен. recordCancel — при каждой отмене своего ордера;
// spoofCooldownLeft — сколько секунд осталось до снятия кулдауна (0 = можно).
// Память процесса (сбрасывается на рестарте — приемлемо для троттла).
// ─────────────────────────────────────────────────────────────────────────
const _cancelLog = new Map();   // playerId -> [tsSec, ...]
const _spoofUntil = new Map();  // playerId -> tsSec до которого блок

export function recordCancel(playerId) {
  try {
    const id = String(playerId);
    const t = nowSec();
    const arr = (_cancelLog.get(id) || []).filter(ts => t - ts <= SPOOF_WINDOW_SEC);
    arr.push(t);
    _cancelLog.set(id, arr);
    if (arr.length > SPOOF_MAX_CANCELS) {
      _spoofUntil.set(id, t + SPOOF_COOLDOWN_SEC);
      console.log(`[guard] SPOOF cooldown for ${id}: ${arr.length} cancels in ${SPOOF_WINDOW_SEC}s → block ${SPOOF_COOLDOWN_SEC}s`);
    }
  } catch { /* fail-open */ }
}

export function spoofCooldownLeft(playerId) {
  try {
    const id = String(playerId);
    const until = _spoofUntil.get(id) || 0;
    const left = until - nowSec();
    return left > 0 ? left : 0;
  } catch { return 0; }
}

// ─────────────────────────────────────────────────────────────────────────
// 3) Анти-фарм MM: суточный лимит выкупа MM у ОДНОГО реального продавца.
// mmBuyExceedsSellerCap — проверка ДО выкупа; recordMMBuy — учёт ПОСЛЕ успеха.
// Симуляционные ММ (mmk_/npc_/SYSTEM) освобождены — торговля с ними намеренная.
// ─────────────────────────────────────────────────────────────────────────
const _mmSellerDay = new Map(); // `${date}|${sellerId}` -> { ton, gold }

function _isSimId(id) {
  const s = String(id);
  return s === 'SYSTEM' || s.startsWith('mmk_') || s.startsWith('npc_');
}
function _mmKey(sellerId) { return `${mskDate()}|${String(sellerId)}`; }
function _mmRec(sellerId) {
  const key = _mmKey(sellerId);
  let rec = _mmSellerDay.get(key);
  if (!rec) { rec = { ton: 0, gold: 0 }; _mmSellerDay.set(key, rec); }
  return rec;
}

// true → выкуп у этого продавца превысит суточный лимит, MM должен пропустить лот.
export function mmBuyExceedsSellerCap(sellerId, pair, cost) {
  try {
    if (_isSimId(sellerId)) return false; // сим-ММ не капаем
    const rec = _mmRec(sellerId);
    // TON-пары (gold_ton + eggs_ton, Olegka 2026-08-27) капаем по TON-лимиту,
    // остальные (голд-quote) — по голд-лимиту. Иначе TON-стоимость eggs_ton (~0.0003)
    // сравнивалась бы с голд-капом 2M и анти-фарм по продавцу не срабатывал бы.
    if (pair === 'gold_ton' || pair === 'eggs_ton') return rec.ton + safeNum(cost) > MM_SELL_CAP_TON_PER_DAY;
    return rec.gold + safeNum(cost) > MM_SELL_CAP_GOLD_PER_DAY;
  } catch { return false; } // fail-open
}

export function recordMMBuy(sellerId, pair, cost) {
  try {
    if (_isSimId(sellerId)) return;
    const rec = _mmRec(sellerId);
    if (pair === 'gold_ton' || pair === 'eggs_ton') rec.ton += safeNum(cost);
    else rec.gold += safeNum(cost);
  } catch { /* fail-open */ }
}

export const GUARD_LIMITS = {
  PRICE_BAND_MULT, PRICE_BAND_LOW_MULT_RES, PRICE_BAND_LOW_MULT_GOLD,
  SPOOF_WINDOW_SEC, SPOOF_MAX_CANCELS,
  SPOOF_COOLDOWN_SEC, MM_SELL_CAP_TON_PER_DAY, MM_SELL_CAP_GOLD_PER_DAY,
};
