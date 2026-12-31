// LAMPFUND-1912: «Лампа джина» — подраздел раздела «Король» (Олег 19.12.2026).
// Фонд ламп = 50% ДОХОДА ПЛАТФОРМЫ от покупок в Royal Tap (бусты, пропуск, слуга, скины; минты NFT НЕ входят), всё в CROWN.
//   Выкуп и сжигание CROWN (поддержка цены) не трогаем. Доход платформы берём по факту из журнала tapper_boost_ledger:
//   GRAM — team_nano (50%: ещё 25% выкуп, 25% сжигание) по курсу на момент покупки; CROWN — treasury_nano (75%: 25% сжигание).
//   Скины (skin_purchases, журнала долей нет) — по той же схеме: GRAM 50%, CROWN 75%. Вторая половина дохода — платформе на развитие.
// Фонд: 60% — топ-3 ламп «Стамбул» (50/30/20), 40% — места 4–10 поровну. Каждое место получает ровно свою ставку.
// Копилки (Олег 19.12): доля свободного места копится и достаётся тому, кто соберёт эту лампу.
// Пауза (Олег 19.12): лампа приносит доход, только пока у владельца на кошельке есть все 6 NFT (ice, goth, cyber, zone,
//   atlantis, coast) и сама лампа. Нет полного набора — доля места копится и выплачивается, когда набор снова полный.
//   (Запретить передачу NFT в блокчейне нельзя: коллекции уже выпущены по стандарту TON; это правило дохода в игре.)
// Раздача раз в неделю, пн 00:00 МСК: фонд покупок недели делится между лампами, активными в этот момент.
// Место = очередь минта лампы: игра сама замечает минт (tokenized у /follow сервиса минта) и закрепляет место за игроком.
// Выплат здесь нет — только витрина и учёт; выплаты делает команда вручную. Откат: убрать 2 строки LAMPFUND-1912 в server/index.js
// и client/src/components/KingPanel.jsx, передеплой. Таблицы lamp_seats / lamp_pauses безвредны.
import { Router } from 'express';
import db from '../db.js';
import { followStatus, followEnabled } from '../nft-skins-follow.js';

const SEATS = 10;
const FUND_OF_PLATFORM = 0.5; // GRAM: фонд ламп = половина дохода платформы (поправка 19.12)
const FUND_OF_CROWN = 0.5; // LAMP50-3112 (Олег 31.12): фонд = 50% ВСЕХ потраченных CROWN; сжигание 25% идёт из доли игры
const SKIN_PLATFORM = { gram: 0.5, crown: 0.75 }; // доля платформы у скинов — как у бустов Royal Tap
const TOP_W = [0.5, 0.3, 0.2];
const TOP_PART = 0.6; // 60% фонда — топ-3 (50/30/20), 40% — места 4–10 поровну
const W = [...TOP_W.map((w) => TOP_PART * w), ...Array(SEATS - 3).fill((1 - TOP_PART) / (SEATS - 3))]; // доли места в фонде, сумма = 1
const SET = ['ice', 'goth', 'cyber', 'zone', 'atlantis', 'coast'];
const CACHE_MS = 60000, SCAN_MS = 60000; // кэш 1 мин; игра опрашивает раз в 30 мин и при открытии блока
// Неделя раздачи: с понедельника 00:00 МСК (= воскресенье 21:00 UTC). Поменять день — сдвинуть EPOCH.
const WEEK_MS = 7 * 86400000;
const EPOCH = Date.UTC(2026, 11, 13, 21, 0, 0); // вс 13.12.2026 21:00 UTC = пн 14.12 00:00 МСК
const weekStart = (t) => EPOCH + Math.floor((t - EPOCH) / WEEK_MS) * WEEK_MS;

let ready = null;
const ensure = () => (ready ||= db.pool.query(`
  CREATE TABLE IF NOT EXISTS lamp_seats (
    place integer PRIMARY KEY CHECK (place BETWEEN 1 AND ${SEATS}), tid text NOT NULL UNIQUE, at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE IF NOT EXISTS lamp_pauses (
    id bigserial PRIMARY KEY, place integer NOT NULL, from_at timestamptz NOT NULL DEFAULT now(), to_at timestamptz, reason text);
  CREATE UNIQUE INDEX IF NOT EXISTS lamp_pauses_open ON lamp_pauses(place) WHERE to_at IS NULL;`).catch((e) => { ready = null; throw e; }));

const tables = new Map();
const hasTable = async (t) => {
  if (!tables.has(t)) tables.set(t, (await db.pool.query('SELECT to_regclass($1) IS NOT NULL AS ok', [t])).rows[0].ok);
  return tables.get(t);
};

// Раз в минуту: 1) кто сминтил лампу (кандидаты — у кого скин «Стамбул» есть в игре); 2) у кого из хозяев мест неполный набор.
let scanAt = 0, scanning = null;
async function scan() {
  if (scanning || Date.now() - scanAt < SCAN_MS || !followEnabled()) return scanning;
  scanAt = Date.now();
  scanning = (async () => {
    await ensure();
    const owned = (await hasTable('owned_skins')) ? `UNION SELECT telegram_id FROM owned_skins WHERE skin='istanbul'` : '';
    const c = await db.pool.query(`(SELECT tid FROM tapper_skins WHERE skin='istanbul' ${owned})
      EXCEPT SELECT tid FROM lamp_seats`).catch(() => ({ rows: [] }));
    for (const { tid } of c.rows) {
      const st = await followStatus(tid).catch(() => null);
      if (!st || !st.tokenized.includes('istanbul')) continue;
      await db.pool.query(`INSERT INTO lamp_seats (place, tid)
        SELECT COALESCE(MAX(place),0)+1, $1 FROM lamp_seats HAVING COALESCE(MAX(place),0) < ${SEATS}
        ON CONFLICT DO NOTHING`, [tid]).then(() => console.log('[lamp-fund] лампа:', tid)).catch((e) => console.warn('[lamp-fund] seat', e.message));
    }
    const seats = (await db.pool.query('SELECT place, tid FROM lamp_seats')).rows;
    for (const { place, tid } of seats) {
      const st = await followStatus(tid).catch(() => null);
      if (!st) continue; // сервис не ответил — состояние не меняем
      const missing = ['istanbul', ...SET].filter((x) => !st.holds.includes(x) || st.paused.includes(x));
      if (missing.length) {
        await db.pool.query(`INSERT INTO lamp_pauses (place, reason) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [place, missing.join(',')]).catch(() => {});
      } else {
        await db.pool.query(`UPDATE lamp_pauses SET to_at=now() WHERE place=$1 AND to_at IS NULL`, [place]).catch(() => {});
      }
    }
  })().catch((e) => console.warn('[lamp-fund] scan', e.message)).finally(() => { scanning = null; });
  return scanning;
}

// crown — вся покупка в CROWN; platform — что по факту осталось платформе, в CROWN.
const BOOSTS_SQL = `
SELECT l.at, l.pay,
  CASE WHEN l.pay='crown' THEN l.amount_nano/1e9 ELSE o.gram_nano/1e9 * COALESCE(o.rate,0) END AS crown,
  CASE WHEN l.pay='crown' THEN l.treasury_nano/1e9 ELSE l.team_nano/1e9 * COALESCE(o.rate,0) END AS platform
  FROM tapper_boost_ledger l JOIN tapper_boost_orders o USING (qid) WHERE NOT l.sim`;
const SKINS_SQL = `
SELECT at, pay_in AS pay, crown, crown * CASE WHEN pay_in='crown' THEN ${SKIN_PLATFORM.crown} ELSE ${SKIN_PLATFORM.gram} END AS platform FROM (
  SELECT sp.created_at AS at, sp.pay_in, CASE WHEN sp.pay_in='crown' THEN sp.paid
    ELSE COALESCE(NULLIF(sp.crown,0), sp.gram * (SELECT o.rate FROM tapper_boost_orders o WHERE o.rate > 0
      ORDER BY abs(extract(epoch FROM o.created_at - sp.created_at)) LIMIT 1), 0) END AS crown
  FROM skin_purchases sp WHERE sp.result='granted') x`;
async function purchasesSql() {
  const parts = [];
  if (await hasTable('tapper_boost_ledger') && await hasTable('tapper_boost_orders')) parts.push(BOOSTS_SQL);
  if (await hasTable('skin_purchases')) parts.push(SKINS_SQL);
  return parts.length ? parts.join('\nUNION ALL\n') + '\nORDER BY 1' : null;
}


// Заглушка для стейджа: примерные покупки с 05.12 (≈225 тыс. CROWN за первые 14 дней; ~60% оплат GRAM — платформе 50%,
// ~40% CROWN — платформе 75%), дальше «живые» покупки раз в ~10 мин, так что фонд только растёт. Даты фиксированные.
// 4 лампы; у 4-й с 18.12 неполный набор (пауза). Только на стейдже (бот *stage*) или LAMP_FUND_DEMO=1.
const D0 = Date.UTC(2026, 11, 5, 9, 0, 0), H = 3600000, DAY = 24 * H;
function demoData(me) {
  const now = Date.now(), rows = [];
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 160; i++) {
    const crown = 300 + rnd() * 2200;
    rows.push({ at: D0 + i * (14 * DAY / 160) + rnd() * H, crown, platform: crown * (rnd() < 0.6 ? 0.5 : 0.75) });
  }
  const B = 10 * 60000; // «живая» покупка раз в 10 мин (детерминированно по времени)
  for (let k = Math.ceil((D0 + 14 * DAY) / B); k * B <= now; k++) {
    const r = ((Math.imul(k, 2654435761) >>> 0) % 100003) / 100003;
    const crown = 60 + r * 1400;
    rows.push({ at: k * B, crown, platform: crown * (r < 0.6 ? 0.5 : 0.75) });
  }
  const seats = [
    { place: 1, tid: 'demo1', name: 'Аладдин', at: D0 + 2 * DAY },
    { place: 2, tid: me || 'demo2', name: 'Жасмин', at: D0 + 5 * DAY },
    { place: 3, tid: 'demo3', name: 'Абу', at: D0 + 8 * DAY },
    { place: 4, tid: 'demo4', name: 'Султан', at: D0 + 10 * DAY },
  ];
  const pauses = [{ place: 4, from: D0 + 13 * DAY, to: null }];
  return { rows, seats, pauses };
}
const isDemo = (req) => process.env.LAMP_FUND_DEMO === '1' || /stage/i.test(process.env.BOT_USERNAME || '')
  || /^stage\./i.test(String(req.headers['x-forwarded-host'] || req.headers.host || ''));

let cache = null;
async function compute(demo, me) {
  if (!demo && cache && Date.now() - cache.ts < CACHE_MS) return cache.data;
  let rows, seatRows, pauses;
  if (demo) ({ rows, seats: seatRows, pauses } = demoData(me));
  else {
    await ensure();
    scan();
    const sql = await purchasesSql();
    const [p, s, ps] = await Promise.all([
      sql ? db.pool.query(sql) : { rows: [] },
      db.pool.query(`SELECT s.place, s.tid, s.at, tp.name FROM lamp_seats s LEFT JOIN tapper_players tp ON tp.tid=s.tid ORDER BY s.place`),
      db.pool.query(`SELECT place, from_at, to_at FROM lamp_pauses`),
    ]);
    rows = p.rows;
    seatRows = s.rows.map((r) => ({ place: r.place, tid: r.tid, name: r.name || 'Игрок', at: new Date(r.at).getTime() }));
    pauses = ps.rows.map((r) => ({ place: r.place, from: new Date(r.from_at).getTime(), to: r.to_at ? new Date(r.to_at).getTime() : null }));
  }
  const bySeat = new Map(seatRows.map((x) => [x.place, x]));
  const paused = (place, t) => pauses.some((x) => x.place === place && x.from <= t && (x.to == null || t < x.to));
  // Раздача раз в неделю (пн 00:00 МСК): фонд недели (половина дохода платформы за неделю) делится между лампами, активными
  // в момент раздачи. Доля пустого места или лампы на паузе уходит в копилку места (pending); первая раздача, на которой место
  // активно, отдаёт хозяину и копилку.
  const now = Date.now();
  const lastClose = weekStart(now), nextClose = lastClose + WEEK_MS;
  const st = Array.from({ length: SEATS }, () => ({ accrued: 0, pending: 0 }));
  const weeks = new Map(); // конец недели -> фонд недели
  let total = 0, platform = 0, fund = 0, cur = 0;
  const recent = []; // последние поступления в фонд (без имён покупателей)
  for (const row of rows) {
    const amt = Number(row.crown) || 0, plat = Math.max(0, Number(row.platform) || 0), t = new Date(row.at).getTime();
    if (!(amt > 0)) continue;
    const f = row.pay === 'crown' ? amt * FUND_OF_CROWN : plat * FUND_OF_PLATFORM;
    total += amt; platform += plat; fund += f;
    recent.push({ at: t, fund: f, pay: row.pay || null });
    if (t >= lastClose) { cur += f; continue; }
    const end = weekStart(t) + WEEK_MS;
    weeks.set(end, (weeks.get(end) || 0) + f);
  }
  const isActive = (place, T) => { const s = bySeat.get(place); return !!s && s.at <= T && !paused(place, T); };
  for (const [end, f] of [...weeks.entries()].sort((a, b) => a[0] - b[0])) {
    for (let i = 0; i < SEATS; i++) {
      const v = f * W[i], S = st[i];
      if (isActive(i + 1, end)) { S.accrued += v + S.pending; S.pending = 0; } else S.pending += v;
    }
  }
  let accruedAll = 0, pendingAll = 0;
  const seats = st.map((S, i) => {
    const seat = bySeat.get(i + 1);
    const active = isActive(i + 1, now);
    accruedAll += S.accrued; pendingAll += S.pending;
    return { place: i + 1, pct: W[i] * 100, filled: !!seat, active, paused: !!seat && !active,
      name: seat ? seat.name : null, tid: seat ? seat.tid : null, at: seat ? seat.at : null, accrued: S.accrued, pending: S.pending,
      week: cur * W[i] }; // доля этой недели; если в момент раздачи лампа не активна — уйдёт в копилку
  });
  const data = { ok: true, currency: 'CROWN', demo, total, support: total - platform, platform, pool: fund, dev: platform - fund,
    weekPool: cur, nextPayout: nextClose, recent: recent.slice(-6).reverse(), now, accruedAll, pendingAll, minted: seatRows.length, seatsTotal: SEATS, seats };
  if (!demo) cache = { ts: Date.now(), data };
  return data;
}

const router = Router();
router.get('/state', async (req, res) => {
  try {
    const me = String(req.telegramId || '');
    const d = await compute(isDemo(req), me);
    res.json({ ...d, seats: d.seats.map(({ tid, ...x }) => ({ ...x, mine: !!me && tid === me })) });
  } catch (e) { console.error('[lamp-fund]', e.message); res.status(500).json({ ok: false, error: 'db' }); }
});
export default router;
