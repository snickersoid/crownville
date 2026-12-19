// Тапалка (Royal Tap) берёт базу и уведомления отсюда (Олег 09.12: тапалку — в отдельный процесс).
// В основной игре — общий db.js / notify.js; в отдельном процессе (TAPPER_STANDALONE=1) — лёгкий слой
// tapper-db-lite.js: свой пул Postgres и справочник игроков/кланов из таблиц игры, без загрузки всей игры в память.
let dbImpl, notifyImpl;
if (process.env.TAPPER_STANDALONE === '1') {
  const lite = await import('./tapper-db-lite.js');
  dbImpl = lite.default; notifyImpl = lite.notifyPlayer;
} else {
  dbImpl = (await import('./db.js')).default;
  notifyImpl = (await import('./notify.js')).notifyPlayer;
}
export default dbImpl;
export function notifyPlayer(...a) { return notifyImpl(...a); }
