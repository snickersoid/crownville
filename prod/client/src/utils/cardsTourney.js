// Подсказка «Турнир» на кнопках Crown Cards (Олег 11.12.2026: «мигающая кнопка карт, завтра покерный турнир»).
// Горит до конца 12.12.2026 (UTC) и потом каждую субботу (субботний покерный турнир).
const TX = { ru: 'Турнир', uk: 'Турнір', en: 'Tournament', tr: 'Turnuva', pt: 'Torneio', es: 'Torneo', ar: 'بطولة' };
export function cardsTourneyOn(now = Date.now()) {
  return now < Date.UTC(2026, 11, 13) || new Date(now).getUTCDay() === 6;
}
export function cardsTourneyLabel() {
  let l = 'en';
  try { l = String(document.documentElement.lang || 'en').slice(0, 2).toLowerCase(); } catch { /* */ }
  return '♠ ' + (TX[l] || TX.en);
}
