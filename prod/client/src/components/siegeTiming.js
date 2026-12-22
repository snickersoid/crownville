import { trx } from '../i18n/tx.js';
// Единый расчёт таймеров Осады/Ходоков — тот же, что в WalkersPanel (раздел
// «Ходоки»), чтобы обратный отсчёт на титульном баннере и на странице «Осада»
// совпадал секунда-в-секунду с разделом Ходоки (задача Olegka 2026-09-16).
export const SEASON_ORDER = ['spring', 'summer', 'autumn', 'winter'];

// Живой обратный отсчёт до абсолютного момента → «Д ЧЧ:ММ:СС».
export function fmtClock(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const pad = (x) => String(x).padStart(2, '0');
  return (d > 0 ? (trx("{0}д", [d]) + " ") : '') + `${pad(h)}:${pad(m)}:${pad(sec)}`;
}

// Из публичного состояния /api/walkers/state и текущего времени считает:
//  - siege: идёт ли осада прямо сейчас
//  - walkersArriveMsLeft: сколько осталось до прихода Ходоков (середина зимы)
//  - approaching: зима (окно приближения+осады Ходоков)
//  - hadSiege: осада уже случалась (есть запись боя для просмотра)
export function computeSiegeTiming(st, now) {
  if (!st) return { siege: false, approaching: false, walkersArriveMsLeft: 0, hadSiege: false, season: null, battleStartAt: 0 };
  const siege = !!st.siege;
  const seasonLenMs = (st.seasonLenSec || 7 * 86400) * 1000;
  const winterStartAt = st.season === 'winter'
    ? (st.seasonEndsAt || 0) - seasonLenMs
    : (st.seasonEndsAt || 0) + ((SEASON_ORDER.indexOf('winter') - SEASON_ORDER.indexOf(st.season) + 4) % 4 - 1) * seasonLenMs;
  // Старт баталии = момент прихода Ходоков. Сервер может назначить ТОЧНОЕ время (arriveAt,
  // Olegka 2026-09-18 «отсчёт на 12.00 МСК»); иначе — середина зимы (штатная доля 0.5).
  // Приход в эту зиму отменён (st.walkersCancelled) → ближайшая баталия через год (4 сезона).
  const battleStartAt = st.walkersCancelled
    ? winterStartAt + 4 * seasonLenMs + seasonLenMs / 2
    : Number(st.arriveAt) || (winterStartAt + seasonLenMs / 2);
  const walkersArriveMsLeft = Math.max(0, battleStartAt - now);
  // Запись битвы есть, ТОЛЬКО если осада текущего цикла уже случилась (Olegka
  // 2026-09-16 «какая запись если ещё боя не было»). Раньше hadSiege ловил
  // ПРОШЛОГОДНИЙ lastOutcome и показывал «Смотреть запись» до прихода Ходоков.
  const hadSiege = !!st.lastOutcome && !!st.lastOutcomeAt && st.lastOutcomeAt >= winterStartAt;
  return {
    siege,
    approaching: (st.season === 'winter' && !st.walkersCancelled) || siege,
    walkersArriveMsLeft,
    hadSiege,
    battleStartAt,
    season: st.season || null,
  };
}
