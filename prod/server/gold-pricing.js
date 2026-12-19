// Gold pricing for TON-gated upgrades (heroes, research, buildings).
//
// Owner (Oleg) 2026-08-11: everywhere an upgrade costs TON, the player may pay
// in gold instead. The TON price itself is NEVER affected — only the gold
// alternative uses this rate.
//
// Owner (Oleg) 2026-08-16: FIX the gold price everywhere to a clean, static
// ratio of 0.1 TON per 1 000 000 gold (i.e. 1 TON = 10 000 000 gold).
//
// Owner (Oleg) 2026-08-20 (rolled back): a flat ×2 (1 TON = 20 000 000 gold)
// was «слишком много» in one jump.
//
// Owner (Oleg) 2026-08-20 (this change): instead of a big flat jump, the gold
// price of upgrades RISES CONTINUOUSLY — +1 gold per 1 TON every second, so the
// price visibly ticks up «прямо на глазах». Players see it climbing and get the
// incentive to pull gold out of deposits and spend NOW. The base is the normal
// 1 TON = 10 000 000 gold; TON prices themselves are still untouched.
const GOLD_PER_TON_BASE_VALUE = 10_000_000; // 0.1 TON = 1M gold — the starting rate
// Owner (Oleg) 2026-08-20: «Цены на прокачку останови в голде пока» — freeze the
// gold price. Growth set to 0 so the rate stays flat at the base (1 TON = 10M gold)
// and no longer ticks up. TON prices themselves remain untouched.
const GOLD_GROWTH_PER_SEC = 0;              // frozen — no per-second growth
// Anchor: 2026-08-20 00:00:00 UTC — the moment the ticking price went live.
const GOLD_PRICING_ANCHOR_MS = Date.UTC(2026, 7, 20, 0, 0, 0);
// Safety ceiling so the rate can never run away if the clock/anchor misbehaves.
const GOLD_PER_TON_CAP = 1_000_000_000;

// Owner (Olegka) 2026-08-24 — «весной цены в голд начнут расти»: мы обещали, что с
// весной золотая цена апгрейдов поползёт вверх, чтобы стимулировать покупать СЕЙЧАС,
// пока дёшево. Механика: СЕГОДНЯ (24.08) цена держится последний день на базе
// (1 TON = 10M gold), а с ЗАВТРА каждый календарный день (по МСК) прибавляет
// +10 000 gold к курсу. TON-цены при этом не трогаются — дорожает только золотой
// эквивалент. Тик по дням (не по секундам): считаем целые сутки МСК от якоря.
const GOLD_GROWTH_PER_DAY = 10_000;          // +10k gold/TON за каждые сутки МСК
// Якорь: 24.08.2026 00:00 МСК (= 23.08 21:00 UTC) — старт «сегодня, последний день
// по базовой цене». daysElapsed=0 сегодня → база; =1 завтра → +10k; и т.д.
const GOLD_SPRING_ANCHOR_MS = Date.UTC(2026, 7, 23, 21, 0, 0);
const DAY_MS = 86_400_000;

// Целых суток МСК прошло от весеннего якоря (0 сегодня, 1 завтра, …).
export function goldSpringDaysElapsed(nowMs = Date.now()) {
  return Math.max(0, Math.floor((nowMs - GOLD_SPRING_ANCHOR_MS) / DAY_MS));
}

// ─────────────────────────────────────────────────────────────────────────────
// Owner (Olegka) 2026-08-22 — «Правило 48 часов»: если ГОЛД держит свою рыночную
// цену 48 часов подряд, то цена на героев / прокачки / всё (в золоте) меняется
// ПРОПОРЦИОНАЛЬНО рыночной цене золота (пара gold_ton). TON-цены НЕ трогаются —
// меняется только золотой эквивалент.
//
// Как: тик раз в ~N минут читает рыночный флор пары gold_ton (средняя из 10
// самых дешёвых РЕАЛЬНЫХ лотов, без SYSTEM/бот-аккаунтов, цена > 0) и переводит
// его в goldPerTon = 1 / floor. Пока рыночный курс держится в пределах ±BAND от
// «якоря», крутится 48-часовой таймер; как только курс уходит за полосу — таймер
// сбрасывается на новый якорь. Продержался 48 ч → курс апгрейдов пегуется к
// рынку (confirmedRate) и окно перезапускается для следующего пег-шага.
//
// Анти-манипуляция: разовый вброс дорогого/бесплатного лота ничего не меняет —
// нужно удержать цену целых 48 часов, что дорого и на виду у всего рынка.
import db from './db.js';

const PEG_HOLD_SEC = 48 * 3600;   // «держит цену 48 часов»
const PEG_BAND = 0.20;            // ±20% считается «той же ценой» (рыночный шум)
// Клампы, чтобы тролль-лоты не увели курс в абсурд. Ниже 100k гольда/TON (золото
// дороже рынка ×13) и выше кап — не пускаем.
const PEG_MIN_GOLD_PER_TON = 100_000;
const PEG_MAX_GOLD_PER_TON = GOLD_PER_TON_CAP;

// Текущий рыночный goldPerTon по паре gold_ton (или null, если рынка нет).
function getMarketGoldPerTon() {
  let orders;
  try {
    orders = db.getActiveOrders('gold_ton');
  } catch { return null; }
  if (!Array.isArray(orders) || orders.length === 0) return null;
  const real = orders.filter((o) =>
    o && o.pricePerUnit > 0 &&
    o.playerId !== 'SYSTEM' &&
    !String(o.playerId).startsWith('npc_') &&
    !String(o.playerId).startsWith('bot_'));
  if (real.length === 0) return null;
  const cheapest = real.sort((a, b) => a.pricePerUnit - b.pricePerUnit).slice(0, 10);
  const floor = cheapest.reduce((s, o) => s + o.pricePerUnit, 0) / cheapest.length;
  if (!(floor > 0)) return null;
  const gpt = 1 / floor; // TON/gold → gold/TON
  return Math.min(PEG_MAX_GOLD_PER_TON, Math.max(PEG_MIN_GOLD_PER_TON, Math.round(gpt)));
}

function outOfBand(rate, anchor) {
  if (!(anchor > 0)) return true;
  return Math.abs(rate - anchor) / anchor > PEG_BAND;
}

// Базовый курс (без пега): база 1 TON = 10M золота + весенний рост +10k/сутки МСК,
// зажат капом. Пол для пега — золотая цена апгрейдов никогда не опускается ниже.
function baseGoldPerTon() {
  const rate = GOLD_PER_TON_BASE_VALUE + goldSpringDaysElapsed() * GOLD_GROWTH_PER_DAY;
  return Math.min(GOLD_PER_TON_CAP, rate);
}

// Тик пег-правила. Зовётся из index.js по интервалу. Идемпотентно и дёшево.
//
// Olegka 2026-09-02 «подними сразу по курсу все скилы, все прокачки героев»:
// золотая цена TON-гейт апгрейдов (герои ур.8-10, исследования, здания) пегуется
// к РЫНОЧНОМУ курсу gold_ton НЕМЕДЛЕННО, без прежней 48-часовой выдержки.
//
// Olegka 2026-09-02 (2) «какой есть курс такая и цена в голд на все»: убран пол
// max(база, рынок) — теперь золотая цена = РОВНО рыночный курс gold_ton, следует
// за ним и ВВЕРХ, и ВНИЗ (WYSIWYG). Единственная защита — анти-троль кламп
// [PEG_MIN_GOLD_PER_TON..PEG_MAX_GOLD_PER_TON] (уже применён в getMarketGoldPerTon),
// т.е. курс = средняя из 10 самых дешёвых РЕАЛЬНЫХ лотов (без SYSTEM/бот),
// разовый вброс одного лота курс не сдвигает. Пока живых лотов gold_ton нет
// (m==null) — держится база (1 TON = 10M + весенний рост). Реверс к «только вверх»
// — вернуть max(baseGoldPerTon(), m); к 48ч-выдержке — anchor/hold-логику ниже.
export function tickGoldPeg() {
  const now = Math.floor(Date.now() / 1000);
  const st = db.getSetting('goldPeg') || {};
  const m = getMarketGoldPerTon();
  if (m == null) { st.lastTickAt = now; db.setSetting('goldPeg', st); return st; }
  st.lastMarketRate = m;
  // «Какой есть курс такая и цена»: подтверждаем рыночный курс как есть (вверх/вниз).
  const pegged = m;
  st.confirmedRate = pegged;
  st.confirmedAt = now;
  st.anchorRate = m;
  st.anchorSince = now;
  st.lastTickAt = now;
  db.setSetting('goldPeg', st);
  return st;
}

export function getGoldPegStatus() {
  const st = db.getSetting('goldPeg') || {};
  const now = Math.floor(Date.now() / 1000);
  const holdElapsed = st.anchorSince ? Math.max(0, now - st.anchorSince) : 0;
  return {
    ...st,
    holdElapsedSec: holdElapsed,
    holdRemainingSec: Math.max(0, PEG_HOLD_SEC - holdElapsed),
    holdTargetSec: PEG_HOLD_SEC,
    band: PEG_BAND,
    active: st.confirmedRate > 0,
    effectiveRate: getGoldPerTon(),
  };
}

// Kept as an export for callers that reference a base/fallback rate.
export const GOLD_PER_TON_BASE = GOLD_PER_TON_BASE_VALUE;

export function getGoldPricingInfo() {
  const rate = getGoldPerTon();
  const st = db.getSetting('goldPeg') || {};
  const pegged = st.confirmedRate > 0;
  return {
    goldPerTon: rate,
    stable: pegged,        // true, когда курс запеган к рынку по правилу 48 ч
    hasMarket: !!st.lastMarketRate,
    marketRate: st.lastMarketRate || null,
    pegged,
    base: GOLD_PER_TON_BASE_VALUE,
    anchorMs: GOLD_PRICING_ANCHOR_MS,
    growthPerSec: GOLD_GROWTH_PER_SEC,
    cap: GOLD_PER_TON_CAP,
    // Весенний рост курса (для баннера на Титульной): +10k gold/сут с завтра.
    growthPerDay: GOLD_GROWTH_PER_DAY,
    springAnchorMs: GOLD_SPRING_ANCHOR_MS,
    springDaysElapsed: goldSpringDaysElapsed(),
  };
}

export function getGoldPerTon() {
  // Правило 48 часов: если курс уже подтверждён (продержался 48 ч) — используем его.
  const st = db.getSetting('goldPeg');
  if (st && st.confirmedRate > 0) {
    return Math.min(PEG_MAX_GOLD_PER_TON, Math.max(PEG_MIN_GOLD_PER_TON, Math.round(st.confirmedRate)));
  }
  // Иначе — базовый курс (1 TON = 10M золота) + весенний рост: сегодня держится на
  // базе, а с завтра каждый день МСК прибавляет +10k gold (задача Олега 24.08).
  return baseGoldPerTon();
}

// Whole-gold cost to pay a given TON amount, at the current rate.
export function goldCostForTon(tonCost) {
  if (!(tonCost > 0)) return 0;
  return Math.ceil(tonCost * getGoldPerTon());
}
