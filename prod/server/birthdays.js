// Дни рождения игроков (задача Олега 2026-09-04, photo=баннер «С Днём Рождения»).
// Когда именинник заходит в игру — показываем полноэкранный баннер + фанфары,
// с крестиком-закрытием. Показ РОВНО один раз в его день рождения.
//
// Почему реестром, а не «из Телеграма автоматически»: initData Mini App НЕ
// содержит даты рождения, а игровой сервер не ходит в Bot API (getChat.birthdate
// доступен только тем, кто открыл дату боту, и лишь через отдельный бот-сервис).
// Поэтому дни рождения ведём здесь по telegramId. Формат значения — "MM-DD"
// (месяц-день; год не важен). Пополнять можно двумя способами:
//   1) добавить строку в BIRTHDAYS ниже, либо
//   2) записать игроку поле player.birthday = "MM-DD" (приоритет над реестром) —
//      так их сможет проставлять бот, если начнёт собирать даты из Телеграма.
const BIRTHDAYS = {
  // Олег прислал: этот ID сегодня (04.09) празднует ДР.
  '5943995738': '09-04',
};

// Текущая дата в МСК как { year, md:"MM-DD" } — та же зона, что и весь прод.
function mskParts() {
  // en-CA => "YYYY-MM-DD"
  const ymd = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' });
  const [y, m, d] = ymd.split('-');
  return { year: Number(y), md: `${m}-${d}` };
}

// Приводим значение к "MM-DD". Принимаем "MM-DD" и "YYYY-MM-DD".
function normalizeMd(v) {
  if (!v || typeof v !== 'string') return null;
  const m = v.trim().match(/^(?:\d{4}-)?(\d{2})-(\d{2})$/);
  if (!m) return null;
  return `${m[1]}-${m[2]}`;
}

export function getPlayerBirthdayMd(telegramId, player) {
  const fromPlayer = normalizeMd(player && player.birthday);
  if (fromPlayer) return fromPlayer;
  return normalizeMd(BIRTHDAYS[String(telegramId)]);
}

// Статус для payload /state. Активен, если сегодня ДР этого игрока И в текущем
// году баннер ему ещё не показывали (ack пишет player.birthdayAckYear).
export function getBirthdayStatus(telegramId, player) {
  const md = getPlayerBirthdayMd(telegramId, player);
  if (!md) return null;
  const { year, md: todayMd } = mskParts();
  if (md !== todayMd) return null;
  if (Number(player && player.birthdayAckYear) === year) return null;
  return { active: true, year, md };
}

// Отметить, что баннер за этот год показан (вызывается из /birthday/ack).
// Возвращает true, если что-то поменяли.
export function ackBirthday(db, telegramId) {
  const player = db.getPlayer(telegramId);
  if (!player) return false;
  const { year } = mskParts();
  if (Number(player.birthdayAckYear) === year) return false;
  db.updatePlayer(telegramId, { birthdayAckYear: year });
  return true;
}

export { BIRTHDAYS };
