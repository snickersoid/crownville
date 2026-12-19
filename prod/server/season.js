// server/season.js — «Сезонный цикл после зимы» (задача Олега 2026-08-24)
//
// СУТЬ (лор). Зима кончилась → пришла ВЕСНА и весенняя РАСПУТИЦА: закрома пусты,
// новых запасов ещё мало. Земля отходит от мороза постепенно:
//   • ВЕСНА  — пул эмиссии работает лишь на 25%, распутица; банки, лишившись
//              притока, режут ставку по депозитам вдвое (−50% к текущей).
//   • ЛЕТО   — пул поднимается до 50%, запасы копятся; банк даёт −25% к текущей.
//   • ОСЕНЬ  — «закрома заполняются на 100%», всё возвращается в норму: пул 100%,
//              банк снова платит как сейчас.
// После осени экономика остаётся в НОРМАЛЬНОМ режиме (100%/100%) до следующей
// зимы, которую владелец открывает отдельно (winter.js, свои даты).
//
// Экономика: чистый рычаг эмиссии/процентов, TON не задействован. Всё считается
// от календаря (WINTER_ENDS_AT), поля игрока не нужны — миграция БД не требуется.
// Во время самой зимы сезонный множитель = 1 (заморозку держит winter.js:
// winterProductionMult / warmMult), чтобы не задваивать штраф.

import { WINTER_ENDS_AT, isWinter } from './winter.js';

// Длина одного пост-зимнего сезона (весна/лето/осень). По умолчанию — как зима,
// 7 суток; можно переопределить env SEASON_DAYS без пересборки логики.
function seasonDays() {
  const v = Number(process.env.SEASON_DAYS);
  return Number.isFinite(v) && v > 0 ? v : 7;
}
function seasonLenMs() {
  return seasonDays() * 24 * 3600 * 1000;
}

export const SPRING_STARTS_AT = WINTER_ENDS_AT;                       // конец зимы = начало весны

export function summerStartsAt() { return SPRING_STARTS_AT + seasonLenMs(); }
export function autumnStartsAt() { return SPRING_STARTS_AT + 2 * seasonLenMs(); }
export function autumnEndsAt()   { return SPRING_STARTS_AT + 3 * seasonLenMs(); }

// Текущий сезон: 'winter' | 'spring' | 'summer' | 'autumn' | 'normal'.
// 'normal' — устойчивое состояние после осени (полная норма, как «осень»).
export function getSeason(now = Date.now()) {
  if (isWinter(now)) return 'winter';
  if (now < SPRING_STARTS_AT) return 'normal'; // до старта цикла — обычный режим
  if (now < summerStartsAt()) return 'spring';
  if (now < autumnStartsAt()) return 'summer';
  if (now < autumnEndsAt())   return 'autumn';
  return 'normal';
}

// Множитель ПУЛА ЭМИССИИ по сезону: весна 25%, лето 50%, осень/норма 100%.
// Зимой = 1 (её штраф держит winterProductionMult отдельно — не задваиваем).
export function seasonPoolMult(now = Date.now()) {
  switch (getSeason(now)) {
    case 'spring': return 0.25;
    case 'summer': return 0.50;
    default:       return 1.0; // autumn / normal / winter
  }
}

// Множитель СТАВКИ ПО ДЕПОЗИТАМ по сезону: весна −50% (×0.5), лето −25% (×0.75),
// осень/норма — как сейчас (×1). Зимой = 1 (заморозку держит warmMult в bank.js).
export function seasonBankRateMult(now = Date.now()) {
  switch (getSeason(now)) {
    case 'spring': return 0.50;
    case 'summer': return 0.75;
    default:       return 1.0; // autumn / normal / winter
  }
}

// 🏭 Множитель ФАКТИЧЕСКОЙ ДОБЫЧИ зданий по сезону (Олег 2026-08-26, «запускаем
// весну на наших новых реалиях — ресурсные здания и всё, что производит
// продукцию, весной падает до 25%»). После того как пул эмиссии полностью убран
// (economy-cap.js → добыча теперь классическая, по зданиям/героям), старый
// seasonPoolMult перестал влиять на экономику. Этот рычаг переносит сезонную
// распутицу на саму добычу зданий: весна ×0.25, лето ×0.50, осень/норма ×1.
// Зимой = 1 — заморозку держит winter.js (winterProductionMult/warmMult), чтобы
// не задваивать штраф. Применяется в game.js getBuildingProduction единым
// коэффициентом к добыче КАЖДОГО здания (и реальный /collect, и превью
// BuildPanel), поэтому фактические и визуальные цифры остаются согласованными.
// ОСЕНЬ (Олег 2026-09-24 «осень это не двойной фарм, а просто 100% добычи без
// минусов, но и не ×2»): осенью добыча ресурсов возвращается к НОРМЕ (×1.0) —
// никакого штрафа как весной/летом, но и никакого удвоения. Это ровно обычная
// добыча зданий. (Ранее было ×2.0 «двойной фарм» — откачено по задаче Олега.)
// После осени — та же норма ×1.0.
export function seasonProductionMult(now = Date.now()) {
  switch (getSeason(now)) {
    case 'spring': return 0.25;
    case 'summer': return 0.50;
    case 'autumn': return 1.0;  // 100% добычи: без штрафа, но и НЕ удвоение (Олег 24.09)
    default:       return 1.0;  // normal / winter
  }
}

// Состояние для клиента (плашка «Весенняя распутица» и т.п.). null вне цикла.
export function getSeasonClientState(now = Date.now()) {
  const season = getSeason(now);
  if (season === 'winter' || season === 'normal') return null;
  const nextAt = season === 'spring' ? summerStartsAt()
    : season === 'summer' ? autumnStartsAt()
    : autumnEndsAt();
  return {
    season,                                  // 'spring' | 'summer' | 'autumn'
    poolPct: Math.round(seasonProductionMult(now) * 100),   // добыча зданий: весна 25% / лето 50%
    prodPct: Math.round(seasonProductionMult(now) * 100),
    bankRatePct: Math.round(seasonBankRateMult(now) * 100),
    nextSeasonAt: nextAt,                     // ms — когда сменится сезон
  };
}
