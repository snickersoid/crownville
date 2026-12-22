// Лёгкий слой базы для отдельного процесса тапалки (09.12): тот же Postgres, что у игры, но свой пул.
// Игра держит игроков в памяти и пишет их в таблицу players; тапалке нужны только имя, клан, пригласивший
// и дата регистрации — берём их из players/clans раз в минуту (несколько тысяч строк, ~десятки мс).
import { trMsg, msgLang } from './tr-msg.js';
import pg from 'pg';

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.TAPPER_PG_POOL || 30),
});
pool.on('error', (e) => console.error('[tapper-lite] pg', e.message));

const players = new Map();
const clans = new Map();
let refreshedAt = 0;

async function refresh() {
  try {
    const r = await pool.query(`SELECT id,
        data->>'name' AS name, data->>'username' AS username, data->>'clanId' AS clan, data->>'languageCode' AS lang,
        data->>'referredBy' AS ref, (data->>'createdAt')::bigint AS ca, (data->>'rejoinedAt')::bigint AS rj,
        COALESCE((data->>'isBot')::bool, false) AS bot
      FROM players`);
    const next = new Map();
    for (const x of r.rows) {
      next.set(String(x.id), {
        telegramId: String(x.id), name: x.name, username: x.username, languageCode: x.lang || null, clanId: x.clan || null,
        referredBy: x.ref || null, createdAt: x.ca || 0, rejoinedAt: x.rj || null, isBot: x.bot,
      });
    }
    const c = await pool.query('SELECT id, data FROM clans');
    const nextC = new Map();
    for (const x of c.rows) {
      const d = x.data || {};
      nextC.set(String(x.id), { id: x.id, name: d.name, tag: d.tag, inviteCode: d.inviteCode });
    }
    players.clear(); for (const [k, v] of next) players.set(k, v);
    clans.clear(); for (const [k, v] of nextC) clans.set(k, v);
    refreshedAt = Date.now();
  } catch (e) {
    console.error('[tapper-lite] refresh', e.message);
  }
}
await refresh();
setInterval(refresh, 60 * 1000).unref();

const db = {
  pool,
  getPlayer: (tid) => players.get(String(tid)) || null,
  getClan: (id) => clans.get(String(id)) || null,
  liteRefreshedAt: () => refreshedAt,
};
export default db;

// Уведомление игроку через основной бот (как notify.js игры), без очереди и без базы.
export async function notifyPlayer(playerId, text) {
  const token = process.env.BOT_TOKEN || '';
  if (!token || !playerId) return;
  const p = players.get(String(playerId));
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: String(playerId), text: p ? trMsg(text, msgLang(p)) : text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000),
    });
  } catch (e) { console.error('[tapper-lite] notify', e.message); }
}
