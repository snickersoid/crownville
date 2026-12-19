// ─────────────────────────────────────────────────────────────────────────
// ДИРИЖЁР РЫНКА (market conductor) — единый управляющий над AMM + Биржей + Рынком.
// Olegka 2026-08-24 (voice): «АММ и биржа и рынок — это всё должно быть единое
// целое, а ты создай агента, который этим всем как дирижёр будет управлять и
// потихоньку пушить голду».
//
// Три отдела уже связаны ценой: рынок (mm-market-sim) питает единым фидом
// getSimPrice/getSimBand и AMM, и биржу, и живой рынок. Дирижёр досводит их в ОДНО
// целое и добавляет «руку управляющего»:
//
//  1. ЕДИНЫЙ ПУЛЬС. Один тик крутит начисление AMM (tickAmm) и биржи (tickBourse)
//     под одной палочкой — вместо двух разрозненных таймеров.
//  2. «ПОТИХОНЬКУ ПУШИТ ГОЛДУ». По реальному времени очень плавно поднимает
//     множитель курса золота gold_ton сверх якоря (1e-6), с жёстким потолком
//     (GOLD_PUSH_CAP ×1.25). Золото в игре избыточно (аудиты 21–24.08 — инфляция,
//     копится у китов), поэтому дирижёр даёт ему медленно ДОРОЖАТЬ в TON: спрос на
//     золото ↑, коридор цены ↑ → это мягкий голд-сток. Персистентно (переживает
//     рестарт), идемпотентно по времени (двигаем строго на прошедшие сутки·rate).
//  3. ЕДИНОЕ СОСТОЯНИЕ. getConductorState() — общий снимок цен/коридоров рынка +
//     сводка AMM и биржи + статус пуша. Его отдаёт /bank/market-hub и подмешивает
//     в state AMM/биржи (routes/bank.js), чтобы игрок видел: это один управляемый
//     рынок под общим дирижёром, а не три отдельных окошка.
//
// БЕЗОПАСНОСТЬ: пуш двигает ТОЛЬКО игровой ценовой коридор (getSimBand), не реальный
// TON. Входы/тела/доходы AMM и биржи дирижёр не трогает. Реального движения TON нет.
// ─────────────────────────────────────────────────────────────────────────
import db from './db.js';
import { tickAmm } from './amm.js';
import { tickBourse } from './bourse.js';
import { getSimSummary, getGoldPushMult, GOLD_PUSH_CAP } from './mm-market-sim.js';

// «Потихоньку» — на сколько дирижёр толкает курс золота вверх за сутки.
// Olegka 2026-08-27 (позже, voice): «удерживай ценовой коридор, но НЕ в сторону
// роста, держи флор». Тогда пуш был остановлен (rate=0), множитель заморожен.
// Olegka 2026-08-30 (voice): «да, я хочу ПУШ золота и хочу чтобы АММ работал
// нормально… цена золота должна быть справедливой». Живой срез показал: справедливая
// цена голда по AMM-ликвидности ≈1.06e-6 TON/голд, а рынок провалился до 2e-7 (5×
// ниже) — коридор отпустили, дамперы льют, никто не держит. Возвращаю ПУШ: дирижёр
// снова «потихоньку» толкает курс золота вверх (0.04 = 4%/сутки, компаундит от уже
// достигнутого множителя до жёсткого потолка GOLD_PUSH_CAP ×1.5). Коридор gold_ton
// (его читают и рынок, и AMM, и биржа) плавно поднимается к справедливой цене. Это
// движет ТОЛЬКО игровой ценовой коридор — реального движения TON нет.
const PUSH_RATE_PER_DAY = 0.04;

// Kill-switch «вольное плавание» (Olegka 2026-09-02): ММ выключены, рынок отпущен.
// Пуш золота (искусственный подъём коридора gold_ton) при этом ОСТАНАВЛИВАЕМ — курс
// не толкаем ни вверх, ни вниз, множитель замораживаем. Начисления AMM/биржи (доход
// игроков) продолжают работать. Реверс — убрать env MM_FREE_FLOAT (docker-compose).
const MM_FREE_FLOAT = process.env.MM_FREE_FLOAT === 'true' || process.env.MM_FREE_FLOAT === '1';

function safeNum(v) { return Number.isFinite(Number(v)) ? Number(v) : 0; }
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

// Толкнуть множитель курса золота на прошедшее реальное время (идемпотентно).
// Компаундим от прошлого множителя на elapsedDays·rate и упираем в потолок.
function bumpGoldPush() {
  const now = Date.now();
  const rec = db.getSetting('conductorGoldPush') || {};
  const prevMult = Number.isFinite(Number(rec.mult)) ? Number(rec.mult) : 1;
  // Вольное плавание: множитель заморожен — не двигаем курс, только держим lastBumpMs
  // свежим, чтобы при возврате ММ пуш не «наверстал» весь простой одним рывком.
  if (MM_FREE_FLOAT) {
    db.setSetting('conductorGoldPush', { mult: prevMult, lastBumpMs: now, cap: GOLD_PUSH_CAP });
    return prevMult;
  }
  const last = Number.isFinite(Number(rec.lastBumpMs)) ? Number(rec.lastBumpMs) : now;
  const elapsedDays = Math.max(0, now - last) / 86400000;
  let mult = prevMult * (1 + PUSH_RATE_PER_DAY * elapsedDays);
  mult = clamp(+mult.toFixed(8), 1, GOLD_PUSH_CAP);
  db.setSetting('conductorGoldPush', { mult, lastBumpMs: now, cap: GOLD_PUSH_CAP });
  return mult;
}

// Реестры активных участников AMM/биржи ведут сами модули (settings). Читаем их
// напрямую, без импорта модулей друг в друга (не плодим циклов).
function activeCount(key) {
  const arr = db.getSetting(key);
  return Array.isArray(arr) ? arr.length : 0;
}

// Единый тик дирижёра: пульс доходности AMM+биржи + медленный пуш золота.
export function tickConductor() {
  try { tickAmm(); } catch (e) { console.error('[conductor] amm tick:', e.message); }
  try { tickBourse(); } catch (e) { console.error('[conductor] bourse tick:', e.message); }
  let mult = 1;
  try { mult = bumpGoldPush(); } catch (e) { console.error('[conductor] gold-push:', e.message); }
  return mult;
}

// Единое состояние рынка под дирижёром — для /bank/market-hub и подмешивания в AMM/биржу.
export function getConductorState() {
  let market = null;
  try { market = getSimSummary(); } catch (_) { market = null; }
  const push = getGoldPushMult();
  return {
    market, // цены/коридоры всех пар + сколько MM активно (единый фид рынка)
    goldPush: {
      mult: +push.toFixed(6),
      cap: GOLD_PUSH_CAP,
      pct: +((push - 1) * 100).toFixed(2),       // насколько уже толкнули курс золота вверх
      ratePerDayPct: +(PUSH_RATE_PER_DAY * 100).toFixed(2),
    },
    amm: { activePlayers: activeCount('ammActivePlayerIds') },
    bourse: { activePlayers: activeCount('bourseActivePlayerIds') },
    note: 'AMM, Биржа и Рынок — единый рынок Crownville под общим дирижёром. Курс золота медленно растёт.',
    aferta: 'Это игровые средства. Всё, что здесь происходит — часть игры Crownville, а не финансовая услуга.',
    serverTime: Math.floor(Date.now() / 1000),
  };
}

export { PUSH_RATE_PER_DAY };
