// Тапалка «Royal Tap» (до 08.12 «Королевский тап»; задача Олега 07.12.2026, СТЕЙДЖ).
// Механика по мотивам Notcoin: тапы → очки сезона, энергия, бусты, тап-слуга,
// лиги, сквады = кланы, «золотая снежинка». ОЧКИ НЕ ДЕНЬГИ: обмена пока нет —
// решение Олега: «очки + обмен потом», курс объявляется отдельно до конца сезона.
// Всё считает сервер: клиент только присылает число тапов, сервер режет его по
// энергии и по скорости (MAX_TPS), криты и золото решает сервер.
import { trMsg } from '../tr-msg.js';
import { Router } from 'express';
import { listFor as taskListFor, markStarted as taskStarted, verifyTask, awardTask } from '../tapper-tasks.js'; // 12.12: задания за очки
import db, { notifyPlayer } from '../tapper-db.js'; // 09.12: общий db игры или лёгкий слой отдельного процесса
import { createBoosts, getConfig as boostCfg, payMult, botHoursFor, activeView as boostActive, isOn as boostOn, stockOf, stockTake, passDaily, ensureBoostTables } from '../tapper-boosts.js'; // 12.12: платные бусты (GRAM/CROWN), конфиг server/data/tapper-boosts.json
import { notifySkinPurchase } from '../tapper-notify.js'; // 20.12: отбивка в чат «куплен скин»
import { applyFollow, noMintSkins, followEnabled } from '../nft-skins-follow.js'; // 12.12: скин следует за NFT (флаг ROYALTAP_FOLLOW)

const SEASON_END = process.env.TAPPER_SEASON_END || '2027-01-31T21:00:00Z';
const MAX_TPS = 14;            // больше 14 тапов/с человек не делает — остальное автокликер
// 12.12 (жалоба Den Is: жест AssistiveTouch на айфоне — одно касание повторяет ~10 тапов): пальцами разом
// больше CLUSTER_MAX касаний не сделать; лишние «одновременные» в пачке не считаем (энергию за них не берём).
// Окно чуть уже клиентского (40 мс) — чтобы из-за округления не срезать честные тапы в несколько пальцев.
const CLUSTER_MS = 35, CLUSTER_MAX = 4;
export function humanTaps(iv) {
  let t = 0, start = -Infinity, k = 0, ok = 0;
  for (const x of iv) {
    t += x;
    if (t - start < CLUSTER_MS) k++; else { start = t; k = 1; }
    if (k <= CLUSTER_MAX) ok++;
  }
  return ok;
}
const BURST = 112;             // 09.12: пачки раз в 3–6 с (+сеть) — 14 тап/с × 8 с; было 40 при отправке раз в 1 с
const CRIT_CHANCE = 0.012;     // ~1 тап из 80 — крит ×10
const GOLD_WINDOW_MS = 9000;   // снежинка видна 6 с + 3 с на сеть
const BOT_PRICE = 150000;
const BOT_HOURS = 3;
const DAILY_FILL = 3, DAILY_TURBO = 3, TURBO_MS = 20000, TURBO_MULT = 5;
// Трещины шара (слово Олега 07.12: «слишком много нажимал — шар разбился, прогресс пропал»).
// Каждый тап греет шар; пауза от REST_MS остужает. Ровный ритм (автокликер) и сверхскорость
// греют во много раз сильнее. Разбился — сгорают очки текущей серии (с последнего отдыха ≥2 с),
// шар восстанавливается BREAK_MS, при повторах за час — вдвое дольше.
const HEAT_TAP = 0.04;         // 13.12 Олег: шар трещал слишком быстро — ×1/3, ~2500 тапов без отдыха до разбития
const HEAT_FAST = 0.1;         // доп. за тап, если в пачке быстрее FAST_TPS (13.12: тоже ×1/3, антибот-ритм HEAT_ROBOT не трогали)
const FAST_TPS = 11;
const HEAT_ROBOT = 7;          // за пачку с «машинным» ровным ритмом
const ROBOT_CV = 0.07;         // разброс интервалов меньше 7% — не человек
const REST_MS = 1500, STREAK_RESET_MS = 2000, COOL_PER_SEC = 20;
const BREAK_MS = 20000, BREAK_MAX_MS = 320000;
// Ходок на главном экране: поймал — приз как за золотую снежинку.
const WALKER_COOLDOWN_MS = 50000, WALKER_PER_DAY = 25;

// Друзья (08.12, план раскрутки): друг приходит по обычной реф-ссылке игры (?start=ref_<tid>,
// game player.referredBy). Когда друг сделал REF_QUALIFY_TAPS настоящих тапов — бонус обоим,
// дальше пригласившему капает REF_SHARE от очков друга за тапы (не за бонусы и призы).
const envN = (k, d) => (Number.isFinite(Number(process.env[k])) && process.env[k] !== '' ? Number(process.env[k]) : d);
const REF_QUALIFY_TAPS = envN('TAPPER_REF_TAPS', 500);
const REF_BONUS_INVITER = envN('TAPPER_REF_BONUS', 25000);
const REF_BONUS_FRIEND = envN('TAPPER_REF_BONUS_FRIEND', 10000);
const REF_SHARE = envN('TAPPER_REF_SHARE', 0.10);
// Сквады = кланы игры. Недельная гонка (неделя с понедельника 00:00 МСК): очки за тапы идут в копилку
// клана недели; топ-3 клана получают призы каждому активному участнику (≥ SQUAD_ACTIVE_MIN за неделю).
const SQUAD_PRIZES = String(process.env.TAPPER_SQUAD_PRIZES || '1000000,500000,250000').split(',').map(Number);
const SQUAD_ACTIVE_MIN = envN('TAPPER_SQUAD_ACTIVE', 20000);
const BOT_NAME = () => process.env.BOT_USERNAME || 'Crownvillebot';
// Своя рефералка тапалки (Олег 08.12: «ссылки отличные от Кроунвиля, все по новой, у всех по нулям»):
// ссылка tap_<tid>; рефералы игры (referredBy) в тапалку НЕ идут. Если у бота есть «главное мини-приложение» —
// ?startapp=tap_<id> открывает игру сразу, иначе ?start=tap_<id> ведёт в бота, он даёт кнопку «Играть» с меткой.
// Режим: TAPPER_STARTAPP=1/0, иначе спрашиваем getMe один раз.
let mainApp = process.env.TAPPER_STARTAPP === '1' ? true : process.env.TAPPER_STARTAPP === '0' ? false : null;
async function hasMainApp() {
  if (mainApp !== null) return mainApp;
  try {
    const j = await (await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/getMe`, { signal: AbortSignal.timeout(5000) })).json();
    if (j.ok) mainApp = !!j.result.has_main_web_app;
  } catch { /* сеть до Telegram бывает нестабильна — пока ссылка через бота */ }
  return !!mainApp;
}
const tapLink = async (tid) => `https://t.me/${BOT_NAME()}?${(await hasMainApp()) ? 'startapp' : 'start'}=tap_${tid}`;
const MSK = 3 * 3600e3;
const weekStart = (t = Date.now()) => {           // понедельник 00:00 МСК, в UTC-мс
  const d = new Date(t + MSK); const dow = (d.getUTCDay() + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dow) - MSK;
};
const weekKey = (t = Date.now()) => new Date(weekStart(t) + MSK).toISOString().slice(0, 10);
const prevWeekKey = () => weekKey(weekStart() - 1000);

export const LEAGUES = [
  { id: 'squire', min: 0 }, { id: 'knight', min: 50000 }, { id: 'baron', min: 250000 },
  { id: 'count', min: 1000000 }, { id: 'duke', min: 5000000 }, { id: 'king', min: 25000000 },
];
const UPG = {
  tap:   { base: 250,  mult: 2.1, max: 15 },
  cap:   { base: 250,  mult: 2.0, max: 15 },
  regen: { base: 2000, mult: 2.6, max: 5 },
};
const upgCost = (k, lvl) => Math.round(UPG[k].base * Math.pow(UPG[k].mult, lvl));
const tapValue = (p) => 1 + p.lvl_tap;
const energyCap = (p) => 1000 + 500 * p.lvl_cap;
// 12.12 (владелец утвердил срезку): 1 + 0,2 за уровень (0-5: 1 / 1,2 / 1,4 / 1,6 / 1,8 / 2 энергии в секунду); тот же темп идёт в доход ночного слуги
const regenPerSec = (p) => Math.round((1 + 0.2 * p.lvl_regen) * 10) / 10;
const leagueOf = (pts) => { let l = LEAGUES[0]; for (const x of LEAGUES) if (pts >= x.min) l = x; return l.id; };
const todayKey = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10); // сутки по Москве
// 12.12 Олег: «снежинка кликабельная — пусть появляется в 10 раз реже» (было 70–180 с, стало 700–1800 с).
// Этот же таймер гоняет стимпанк-краба на море и другие скиновые бонусы (/golden) — они тоже реже в 10 раз.
const nextGold = () => new Date(Date.now() + (700 + Math.random() * 1100) * 1000);

// Скины главного экрана за очки тапалки (Олег 08.12: «продавались за тапы, только стоили баснословных тапов»).
// Олег 08.12: «каждый скин дороже предыдущего на 10%» — по порядку выхода скинов; цена округляется до тысячи.
// «До одного скина тапать не меньше недели, а то и месяц»: база 40 млн = неделя игрока со всеми улучшениями
// и слугой (~5,7 млн/сутки: 8 заходов, 3 запаса, ракеты, ходоки, снежинки, слуга), обычному — около месяца.
// База меняется переменной TAPPER_SKIN_PRICE. Новый скин — в конец списка.
// Очки списываются (лига может опуститься) — это и есть цена.
const SKIN_BASE_PRICE = Number(process.env.TAPPER_SKIN_PRICE || 40000000);
// Олег 09.12: «Ледяное царство» первым — 40 млн очков (или 2 TON); кто в игре до релиза — бесплатно (iceFree).
const TAP_SKINS = ['ice', 'goth', 'cyber', 'zone', 'atlantis', 'coast', 'istanbul'];
const ICE_FREE_BEFORE = Date.parse(process.env.TAPPER_ICE_FREE_BEFORE || '2026-12-12T12:12:00Z')   /* 12.12: до момента релиза */ / 1000;
export function iceFree(tid) {
  try {
    const gp = db.getPlayer ? db.getPlayer(String(tid)) : null;
    return !!gp && ((gp.createdAt && gp.createdAt < ICE_FREE_BEFORE) || !!gp.rejoinedAt);
  } catch { return false; }
}
// Финал (Олег 08.12): лампа Аладдина — последний скин; продаётся только тому, у кого есть остальные пять.
// Олег 08.12: никто не знает, что лампу надо потереть, и никто не знает, что за это будет — никаких обещаний и гарантий.
// Сервер молча записывает, кто и в каком порядке догадался потереть (tapper_finale); что кому подарить — решают Олег с командой.
const FINALE_SKIN = 'istanbul';
// тестовые кнопки финала — только на stage.* (на проде их нет, даже если зайти стейдж-ботом)
// 12.12 (критик): тестовая выдача лампы — только где явно TAPPER_STAGE=1 (стейдж); подставной X-Forwarded-Host не учитываем.
const isStageHost = (req) => process.env.TAPPER_STAGE === '1' && /^stage\./i.test(String((req && req.headers && req.headers.host) || ''));
// для лампы нужны остальные платные скины (ледяное не в счёт — у старых игроков оно бесплатное)
// Олег 09.12: Стамбул купить может любой — скин работает как обычный, но ЛАМПА «живая» (тереть, минт NFT, продажа)
// только у того, у кого есть ВСЕ предыдущие скины (ледяное засчитывается и бесплатное, у старых игроков).
const FINALE_REQ = ['ice', 'goth', 'cyber', 'zone', 'atlantis', 'coast'];
// Скины, купленные за TON через CrownPay (таблица owned_skins игры, релиз 12.12): тапалка их тоже засчитывает —
// чтобы не предлагать купить ещё раз за очки и чтобы лампа видела «все предыдущие». Отдельным соединением, вне
// транзакции тапалки (на стейдже таблицы может не быть — тогда просто пусто).
async function paidSkins(tid) {
  try { const r = await db.pool.query('SELECT skin FROM owned_skins WHERE telegram_id=$1', [String(tid)]); return new Set(r.rows.map((x) => x.skin)); }
  catch { return new Set(); }
}
async function ownedTapSet(client, tid) {
  const own = await client.query('SELECT skin FROM tapper_skins WHERE tid=$1', [tid]);
  const has = new Set(own.rows.map((x) => x.skin));
  for (const x of await paidSkins(tid)) has.add(x);
  if (iceFree(tid)) has.add('ice');
  const f = await followSkins(client, tid, [...has]);
  return f ? new Set(f.owned) : has;
}
// «Скин следует за NFT»: null = правило выключено. base - купленное/натапанное в игре.
async function followSkins(client, tid, base) {
  if (!followEnabled()) return null;
  const reb = (await client.query('SELECT skin FROM tapper_skin_rebuy WHERE tid=$1', [tid])).rows.map((x) => x.skin);
  return applyFollow(tid, base, { rebought: reb });
}
const FINALE_NOTIFY = String(process.env.TAPPER_FINALE_NOTIFY || '').split(',').map((x) => x.trim()).filter(Boolean);
const skinPrice = (id) => Math.round((SKIN_BASE_PRICE * 1.1 ** TAP_SKINS.indexOf(id)) / 1000) * 1000;

let ready = null;
function ensureTable() {
  if (!db.pool) return Promise.reject(new Error('no_db'));
  if (!ready) ready = db.pool.query(`
    CREATE TABLE IF NOT EXISTS tapper_players (
      tid TEXT PRIMARY KEY,
      points BIGINT NOT NULL DEFAULT 0,
      taps BIGINT NOT NULL DEFAULT 0,
      energy INT NOT NULL DEFAULT 1000,
      energy_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_tap_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      allowance REAL NOT NULL DEFAULT 40,
      lvl_tap INT NOT NULL DEFAULT 0,
      lvl_cap INT NOT NULL DEFAULT 0,
      lvl_regen INT NOT NULL DEFAULT 0,
      has_bot BOOLEAN NOT NULL DEFAULT false,
      bot_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      daily_key TEXT NOT NULL DEFAULT '',
      daily_fill INT NOT NULL DEFAULT 3,
      daily_turbo INT NOT NULL DEFAULT 3,
      turbo_until TIMESTAMPTZ,
      gold_at TIMESTAMPTZ,
      name TEXT,
      clan_id TEXT,
      clan_name TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    ALTER TABLE tapper_players ADD COLUMN IF NOT EXISTS crack REAL NOT NULL DEFAULT 0;
    ALTER TABLE tapper_players ADD COLUMN IF NOT EXISTS streak_pts BIGINT NOT NULL DEFAULT 0;
    ALTER TABLE tapper_players ADD COLUMN IF NOT EXISTS broken_until TIMESTAMPTZ;
    ALTER TABLE tapper_players ADD COLUMN IF NOT EXISTS breaks_n INT NOT NULL DEFAULT 0;
    ALTER TABLE tapper_players ADD COLUMN IF NOT EXISTS breaks_at TIMESTAMPTZ;
    ALTER TABLE tapper_players ADD COLUMN IF NOT EXISTS walker_at TIMESTAMPTZ;
    ALTER TABLE tapper_players ADD COLUMN IF NOT EXISTS walker_n INT NOT NULL DEFAULT 0;
    ALTER TABLE tapper_players ADD COLUMN IF NOT EXISTS ref_tid TEXT;
    ALTER TABLE tapper_players ADD COLUMN IF NOT EXISTS ref_paid BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE tapper_players ADD COLUMN IF NOT EXISTS ref_pending BIGINT NOT NULL DEFAULT 0;
    ALTER TABLE tapper_players ADD COLUMN IF NOT EXISTS ref_earned BIGINT NOT NULL DEFAULT 0;
    ALTER TABLE tapper_players ADD COLUMN IF NOT EXISTS week_key TEXT NOT NULL DEFAULT '';
    ALTER TABLE tapper_players ADD COLUMN IF NOT EXISTS week_pts BIGINT NOT NULL DEFAULT 0;
    ALTER TABLE tapper_players ADD COLUMN IF NOT EXISTS week_clan TEXT;
    ALTER TABLE tapper_players ADD COLUMN IF NOT EXISTS prev_week_pts BIGINT NOT NULL DEFAULT 0;
    ALTER TABLE tapper_players ADD COLUMN IF NOT EXISTS prev_clan TEXT;
    ALTER TABLE tapper_players ADD COLUMN IF NOT EXISTS prize_week TEXT NOT NULL DEFAULT '';
    ALTER TABLE tapper_players ADD COLUMN IF NOT EXISTS boosts JSONB NOT NULL DEFAULT '{}'::jsonb;
    CREATE INDEX IF NOT EXISTS tapper_players_ref ON tapper_players (ref_tid);
    CREATE INDEX IF NOT EXISTS tapper_players_week ON tapper_players (week_key, week_clan);
    CREATE TABLE IF NOT EXISTS tapper_squad_week (
      week TEXT NOT NULL, clan_id TEXT NOT NULL, name TEXT, pts BIGINT NOT NULL DEFAULT 0,
      PRIMARY KEY (week, clan_id)
    );
    CREATE TABLE IF NOT EXISTS tapper_skins (
      tid TEXT NOT NULL, skin TEXT NOT NULL, price BIGINT NOT NULL, bought_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (tid, skin)
    );
    CREATE TABLE IF NOT EXISTS tapper_skin_rebuy (
      tid TEXT NOT NULL, skin TEXT NOT NULL, price BIGINT NOT NULL DEFAULT 0, bought_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (tid, skin)
    );
    CREATE TABLE IF NOT EXISTS tapper_finale (
      place INT PRIMARY KEY, tid TEXT NOT NULL UNIQUE, name TEXT, wish TEXT,
      at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS tapper_regen_refund (
      tid TEXT PRIMARY KEY, old_lvl INT NOT NULL, refund BIGINT NOT NULL, points_before BIGINT NOT NULL,
      at TIMESTAMPTZ NOT NULL DEFAULT now(), seen BOOLEAN NOT NULL DEFAULT false, rolled_back BOOLEAN NOT NULL DEFAULT false
    );
    CREATE INDEX IF NOT EXISTS tapper_players_points ON tapper_players (points DESC);
    CREATE INDEX IF NOT EXISTS tapper_players_clan ON tapper_players (clan_id);
  `).catch((e) => { ready = null; throw e; });
  return ready;
}

function playerMeta(tid, tgUser) {
  const p = db.getPlayer ? db.getPlayer(tid) : null;
  const name = (p && (p.name || p.username)) || (tgUser && (tgUser.first_name || tgUser.username)) || ('#' + String(tid).slice(-4));
  let clanId = null, clanName = null;
  try {
    if (p && p.clanId && db.getClan) {
      const c = db.getClan(p.clanId);
      if (c) { clanId = String(p.clanId); clanName = c.name || c.tag || null; }
    }
  } catch { /* клан не обязателен */ }
  const ref = p && p.referredBy && String(p.referredBy) !== String(tid) ? String(p.referredBy) : null;
  return { name: String(name).slice(0, 32), clanId, clanName, ref };
}

// Загрузить игрока под блокировкой строки, досчитать энергию и сбросить «дневные».
async function load(client, tid, tgUser, fast = false) {
  // 09.12 (нагрузочный тест: потолок ~700 пачек/с): на частых запросах (/tap, /golden, /walker) не переписываем
  // имя/клан каждый раз — сначала просто берём строку под замок; INSERT…ON CONFLICT только если строки нет.
  let meta = null;
  if (fast) {
    const r0 = await client.query('SELECT * FROM tapper_players WHERE tid=$1 FOR UPDATE', [tid]);
    if (r0.rowCount) return finishLoad(r0.rows[0], tid, tgUser, null);
  }
  meta = playerMeta(tid, tgUser);
  await client.query(
    `INSERT INTO tapper_players (tid, name, clan_id, clan_name, gold_at) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (tid) DO UPDATE SET name=EXCLUDED.name, clan_id=EXCLUDED.clan_id, clan_name=EXCLUDED.clan_name`,
    [tid, meta.name, meta.clanId, meta.clanName, nextGold()]);
  const r = await client.query('SELECT * FROM tapper_players WHERE tid=$1 FOR UPDATE', [tid]);
  return finishLoad(r.rows[0], tid, tgUser, meta);
}
function finishLoad(p, tid, tgUser, meta) {
  p.points = Number(p.points); p.taps = Number(p.taps);
  const now = Date.now();
  const cap = energyCap(p);
  const rate = regenPerSec(p);
  const from = new Date(p.energy_at).getTime();
  const add = Math.floor(Math.max(0, (now - from) / 1000) * rate);
  if (p.energy + add >= cap) { p.energy = cap; p.energy_at = new Date(now); }
  else { p.energy += add; p.energy_at = new Date(from + (add / rate) * 1000); }
  const dk = todayKey();
  p.streak_pts = Number(p.streak_pts);
  if (p.daily_key !== dk) { p.daily_key = dk; p.daily_fill = DAILY_FILL; p.daily_turbo = DAILY_TURBO; p.walker_n = 0; }
  if (!p.boosts || typeof p.boosts !== 'object') p.boosts = {};
  passDaily(p, dk); // сезонный пропуск: +2 запаса и +2 ракеты раз в сутки (лежат до использования, в полночь не сгорают)
  if (!p.gold_at || new Date(p.gold_at).getTime() + GOLD_WINDOW_MS < now) p.gold_at = nextGold();
  // друг: пригласивший из игры (referredBy) закрепляется один раз
  // (08.12) пригласивший закрепляется только своей ссылкой тапалки — см. POST /claim-ref
  for (const k of ['ref_pending', 'ref_earned', 'week_pts', 'prev_week_pts']) p[k] = Number(p[k]);
  // новая неделя сквадов: прошлая неделя игрока уходит в prev_* (для приза)
  const wk = weekKey();
  if (p.week_key !== wk) {
    const wasPrev = p.week_key === prevWeekKey();
    p.prev_week_pts = wasPrev ? p.week_pts : 0;
    p.prev_clan = wasPrev ? p.week_clan : null;
    p.week_key = wk; p.week_pts = 0; p.week_clan = meta ? meta.clanId : p.clan_id;
  }
  p._after = [];
  return p;
}

// Очки в копилку клана недели (после COMMIT, отдельным запросом — без блокировок чужих строк).
function squadAdd(p, delta) {
  if (!delta || !p.clan_id) return;
  const [wk, clan, name] = [p.week_key, p.clan_id, p.clan_name];
  p._after.push(() => db.pool.query(
    `INSERT INTO tapper_squad_week (week, clan_id, name, pts) VALUES ($1,$2,$3,GREATEST(0,$4::bigint))
     ON CONFLICT (week, clan_id) DO UPDATE SET pts = GREATEST(0, tapper_squad_week.pts + $4::bigint), name = COALESCE(EXCLUDED.name, tapper_squad_week.name)`,
    [wk, clan, name, Math.round(delta)]));
}
// Доля пригласившему (копится в его ref_pending, забирается при его следующем входе).
function refAdd(p, amount) {
  if (!p.ref_tid || !(amount > 0)) return;
  const [to, n] = [p.ref_tid, Math.floor(amount)];
  if (!n) return;
  p._after.push(() => db.pool.query(
    `INSERT INTO tapper_players (tid, ref_pending) VALUES ($1,$2)
     ON CONFLICT (tid) DO UPDATE SET ref_pending = tapper_players.ref_pending + EXCLUDED.ref_pending`, [to, n]));
}

async function save(client, p) {
  await client.query(
    `UPDATE tapper_players SET points=$2, taps=$3, energy=$4, energy_at=$5, last_tap_at=$6, allowance=$7,
       lvl_tap=$8, lvl_cap=$9, lvl_regen=$10, has_bot=$11, bot_at=$12, daily_key=$13, daily_fill=$14,
       daily_turbo=$15, turbo_until=$16, gold_at=$17, crack=$18, streak_pts=$19, broken_until=$20,
       breaks_n=$21, breaks_at=$22, walker_at=$23, walker_n=$24,
       ref_tid=$25, ref_paid=$26, ref_pending=$27, ref_earned=$28, week_key=$29, week_pts=$30, week_clan=$31,
       prev_week_pts=$32, prev_clan=$33, prize_week=$34, boosts=$35::jsonb WHERE tid=$1`,
    [p.tid, p.points, p.taps, p.energy, p.energy_at, p.last_tap_at, p.allowance, p.lvl_tap, p.lvl_cap,
     p.lvl_regen, p.has_bot, p.bot_at, p.daily_key, p.daily_fill, p.daily_turbo, p.turbo_until, p.gold_at,
     p.crack, p.streak_pts, p.broken_until, p.breaks_n, p.breaks_at, p.walker_at, p.walker_n,
     p.ref_tid, p.ref_paid, p.ref_pending, p.ref_earned, p.week_key, p.week_pts, p.week_clan,
     p.prev_week_pts, p.prev_clan, p.prize_week, JSON.stringify(p.boosts || {})]);
}

function view(p, extra = {}) {
  const now = Date.now();
  const turboLeft = p.turbo_until ? Math.max(0, new Date(p.turbo_until).getTime() - now) : 0;
  return {
    ok: true,
    points: p.points, taps: p.taps,
    energy: p.energy, energyCap: energyCap(p), regen: regenPerSec(p),
    tapValue: tapValue(p), turboMs: turboLeft, turboMult: TURBO_MULT,
    league: leagueOf(p.points), leagues: LEAGUES,
    lvl: { tap: p.lvl_tap, cap: p.lvl_cap, regen: p.lvl_regen },
    cost: {
      tap: p.lvl_tap >= UPG.tap.max ? null : upgCost('tap', p.lvl_tap),
      cap: p.lvl_cap >= UPG.cap.max ? null : upgCost('cap', p.lvl_cap),
      regen: p.lvl_regen >= UPG.regen.max ? null : upgCost('regen', p.lvl_regen),
      bot: p.has_bot ? null : BOT_PRICE,
    },
    hasBot: p.has_bot, botHours: botHoursFor(p, BOT_HOURS),
    // «бесплатно сегодня» + купленные запасы (они лежат до использования; сначала тратятся бесплатные)
    daily: { fill: p.daily_fill + stockOf(p, 'fill'), turbo: p.daily_turbo + stockOf(p, 'rockets'), freeFill: p.daily_fill, freeTurbo: p.daily_turbo },
    boosts: boostActive(p), payMult: payMult(p),
    goldInMs: p.gold_at ? new Date(p.gold_at).getTime() - now : null,
    clan: p.clan_name || null,
    weekPts: p.week_pts, refEarned: p.ref_earned,
    crack: Math.round(p.crack * 10) / 10, streakPts: p.streak_pts,
    brokenMs: p.broken_until ? Math.max(0, new Date(p.broken_until).getTime() - now) : 0,
    heat: { tap: HEAT_TAP, restMs: REST_MS, cool: COOL_PER_SEC },
    seasonEnd: SEASON_END,
    exchange: 'later',
    ...extra,
  };
}

let inflight = 0;
const FAST_PATHS = new Set(['/tap', '/golden', '/walker']);
// Сервер подсказывает телефону, через сколько слать следующую пачку: занят — реже (Олег 09.12: «чтоб на наплыве не вставало»).
const nextGapMs = () => (inflight > 40 ? 8000 : inflight > 15 ? 5000 : 3000);
async function tx(req, res, fn) {
  const tid = String(req.telegramId || '');
  if (!tid) return res.status(401).json({ ok: false, error: 'no_auth' });
  if (Date.now() > Date.parse(SEASON_END) && req.method === 'POST') return res.status(409).json({ ok: false, error: 'season_over' });
  let client;
  inflight++;
  try {
    await ensureTable();
    client = await db.pool.connect();
    await client.query('BEGIN');
    const p = await load(client, tid, req.telegramUser, FAST_PATHS.has(req.path));
    const out = await fn(p, client);
    await save(client, p);
    await client.query('COMMIT');
    for (const f of p._after) { try { await f(); } catch (e) { console.error('[tapper/after]', e.message); } }
    res.json(out && out.error ? { ...out, nextMs: nextGapMs() } : view(p, { ...(out || {}), nextMs: nextGapMs() }));
  } catch (e) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('[tapper]', e.message);
    res.status(e.message === 'no_db' ? 503 : 500).json({ ok: false, error: 'tapper_error' });
  } finally {
    inflight--;
    if (client) client.release();
  }
}

const router = Router();

// Платные бусты (12.12): оплата GRAM/CROWN через CrownPay, выдача только после подтверждённой оплаты по номеру счёта.
// withPlayer — выдача из callback хаба (без запроса игрока); snapshot — чтение состояния без долгой блокировки строки.
async function withPlayer(tid, fn) {
  await ensureTable();
  await ensureBoostTables(db.pool);
  const client = await db.pool.connect();
  let p;
  try {
    await client.query('BEGIN');
    p = await load(client, String(tid), null);
    const out = await fn(p, client);
    await save(client, p);
    await client.query('COMMIT');
    for (const f of p._after) { try { await f(); } catch (e) { console.error('[tapper/after]', e.message); } }
    return out;
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
  finally { client.release(); }
}
async function snapshot(tid) { return withPlayer(tid, async (p) => ({ ...p, boosts: JSON.parse(JSON.stringify(p.boosts || {})) })); }
const boosts = createBoosts({
  db, withPlayer, snapshot,
  seasonEnd: () => Date.parse(SEASON_END), dayKey: todayKey,
  notify: (to, text) => notifyPlayer(to, text),
  hub: (process.env.CROWNPAY_HUB || 'https://test.crownville.online/cmapi').replace(/\/$/, ''),
  key: process.env.CROWNPAY_KEY || '',
  callback: process.env.TAPPER_BOOST_CALLBACK || 'https://crownville.online/api/tapper/boost/fulfil',
  isStageHost,
});
export const boostFulfilRouter = boosts.fulfilRouter;
export { withPlayer as tapperWithPlayer };
router.use('/boost', boosts.router);

// Открыть тапалку: заодно забрать то, что натапал «Дворцовый слуга».
async function skinShop(client, tid) {
  const r = await client.query('SELECT skin FROM tapper_skins WHERE tid=$1', [tid]);
  const own = new Set(r.rows.map((x) => x.skin));
  const paid = await paidSkins(tid);
  const list = TAP_SKINS.map((id) => ({ id, price: skinPrice(id), owned: own.has(id) || paid.has(id) || (id === 'ice' && iceFree(tid)) }));
  const base = list.filter((x) => x.owned).map((x) => x.id);
  const f = await followSkins(client, tid, base);
  if (!f || !f.follow || f.unknown) return list;
  const nm = noMintSkins(f, base);
  return list.map((x) => ({ ...x, owned: f.owned.includes(x.id), ...(f.paused.includes(x.id) ? { paused: true } : {}), ...(nm.includes(x.id) ? { nomint: true } : {}) }));
}

// Финал: кто уже потёр лампу, можно ли тереть мне. Имена победителей видны всем (это и есть гонка).
async function finaleView(client, tid, req) {
  const has = await ownedTapSet(client, tid);
  const prevAll = FINALE_REQ.every((x) => has.has(x));
  const mine = await client.query('SELECT 1 FROM tapper_finale WHERE tid=$1', [tid]);
  return { all: prevAll && has.has(FINALE_SKIN), prevAll, lamp: has.has(FINALE_SKIN), rubbed: mine.rowCount > 0, test: isStageHost(req) };
}

// Для /api/city-skins/owned: скины, купленные за очки, открываются в окне скинов.
// Скины, купленные заново после продажи своего NFT: право на них в игре, а не в NFT.
export async function tapperRebought(tid) {
  if (!db.pool || !tid) return [];
  await ensureTable();
  const r = await db.pool.query('SELECT skin FROM tapper_skin_rebuy WHERE tid=$1', [String(tid)]);
  return r.rows.map((x) => x.skin);
}

export async function tapperOwnedSkins(tid) {
  if (!db.pool || !tid) return [];
  await ensureTable();
  const r = await db.pool.query('SELECT skin FROM tapper_skins WHERE tid=$1', [String(tid)]);
  return r.rows.map((x) => x.skin);
}

router.post('/buy-skin', (req, res) => tx(req, res, async (p, client) => {
  const id = String((req.body && req.body.skin) || '');
  if (!TAP_SKINS.includes(id)) return { ok: false, error: 'unknown_skin' };
  const had = await client.query('SELECT 1 FROM tapper_skins WHERE tid=$1 AND skin=$2', [p.tid, id]);
  const legacy = !!(had.rowCount || (id === 'ice' && iceFree(p.tid)) || (await paidSkins(p.tid)).has(id));
  // «уже владеет» = текущее владение: продал свой NFT - скин можно купить заново (NFT из него повторно не минтится)
  const f = await followSkins(client, p.tid, legacy ? [id] : []);
  const live = !!f && f.follow && !f.unknown;
  if (live && f.paused.includes(id)) return { ok: false, error: 'on_sale' };
  if (live ? f.owned.includes(id) : legacy) return { ok: false, error: 'already_owned' };
  const rebuy = live && f.tokenized.includes(id);
  const price = skinPrice(id);
  if (p.points < price) return { ok: false, error: 'not_enough' };
  p.points -= price;
  await client.query('INSERT INTO tapper_skins (tid, skin, price) VALUES ($1,$2,$3) ON CONFLICT (tid, skin) DO NOTHING', [p.tid, id, price]);
  if (rebuy) await client.query('INSERT INTO tapper_skin_rebuy (tid, skin, price) VALUES ($1,$2,$3) ON CONFLICT (tid, skin) DO NOTHING', [p.tid, id, price]);
  console.log('[tapper] скин за очки', p.tid, id, price);
  { const at = Date.now(); p._after.push(() => notifySkinPurchase({ key: `skinpts:${p.tid}:${id}:${at}`, skin: id, pay: 'taps', paid: price, at, tid: p.tid, name: p.name })); }
  return { boughtSkin: id, skins: await skinShop(client, p.tid), finale: await finaleView(client, p.tid, req) };
}));

// Потёр лампу (жест на главном экране). Места раздаются строго по очереди — под замком.
router.post('/rub', (req, res) => tx(req, res, async (p, client) => {
  const has = await ownedTapSet(client, p.tid);
  if (!has.has(FINALE_SKIN) || !FINALE_REQ.every((x) => has.has(x))) return { ok: false, error: 'need_all' };
  await client.query('SELECT pg_advisory_xact_lock(7708120)');
  const had = await client.query('SELECT place FROM tapper_finale WHERE tid=$1', [p.tid]);
  let rub;
  if (had.rowCount) rub = { again: true };
  else {
    const c = await client.query('SELECT count(*)::int AS n FROM tapper_finale');
    const place = c.rows[0].n + 1;
    {
      await client.query('INSERT INTO tapper_finale (place, tid, name) VALUES ($1,$2,$3)', [place, p.tid, p.name]);
      rub = { first: true };
      console.log('[tapper] ФИНАЛ: лампу потёр', p.tid, p.name, 'место', place);
      const who = p.name || ('#' + String(p.tid).slice(-4));
      for (const a of FINALE_NOTIFY) p._after.push(() => notifyPlayer(a, `🧞 Royal Tap: ${who} (id ${p.tid}) потёр лампу — ${place}-й по счёту`));
    }
  }
  return { rub, finale: await finaleView(client, p.tid, req) };
}));

// Только стейдж (бот стейджа): выдать себе все скины / сбросить финал — чтобы проверить концовку без 308 млн очков.
router.post('/finale-test', (req, res) => tx(req, res, async (p, client) => {
  if (!isStageHost(req)) return { ok: false, error: 'stage_only' };
  const k = String((req.body && req.body.kind) || '');
  if (k === 'grant') {
    for (const id of FINALE_REQ) {
      await client.query('INSERT INTO tapper_skins (tid, skin, price) VALUES ($1,$2,0) ON CONFLICT DO NOTHING', [p.tid, id]);
    }
    p.points = Math.max(p.points, skinPrice(FINALE_SKIN) + 1000);
  } else if (k === 'reset') {
    await client.query('DELETE FROM tapper_finale');
    await client.query('DELETE FROM tapper_skins WHERE tid=$1 AND price=0', [p.tid]);
    await client.query('DELETE FROM tapper_skins WHERE tid=$1 AND skin=$2', [p.tid, FINALE_SKIN]);
  } else return { ok: false, error: 'unknown' };
  console.log('[tapper] финал-тест', k, p.tid);
  return { test: k, skins: await skinShop(client, p.tid), finale: await finaleView(client, p.tid, req) };
}));

// Счётчик «в игре / сейчас играют» (Олег 09.12: «как на Notcoin — видно, сколько людей в игре»).
// Только настоящие цифры: игроки Кроунвиля без ботов; «сейчас» — заходили в игру или тапали за 5 минут. Кэш 30 с.
let onlineCache = null, onlineAt = 0;
router.get('/online', async (req, res) => {
  try {
    if (!onlineCache || Date.now() - onlineAt > 30000) {
      onlineAt = Date.now();
      const g = await db.pool.query(`SELECT
          count(*) FILTER (WHERE NOT COALESCE((data->>'isBot')::bool, false))::int AS players,
          count(*) FILTER (WHERE NOT COALESCE((data->>'isBot')::bool, false)
            AND (data->>'lastActiveAt')::bigint > extract(epoch from now())::bigint - 300)::int AS game_now
        FROM players`);
      const t = await db.pool.query(`SELECT count(*)::int AS tappers,
          count(*) FILTER (WHERE last_tap_at > now() - interval '5 minutes')::int AS tap_now FROM tapper_players`);
      const x = { ...g.rows[0], ...t.rows[0] };
      onlineCache = { ok: true, players: x.players, now: Math.max(x.game_now, x.tap_now), tappers: x.tappers };
    }
    res.json(onlineCache);
  } catch (e) {
    console.error('[tapper/online]', e.message);
    res.json(onlineCache || { ok: false });
  }
});

// Забрать доход «Дворцового слуги» (с bot_at или через минуту после последнего тапа, не больше botHours).
// 14.12 (Олег, «слуга натапал +1, хотя меня 2 часа не было»): зовём и из /tap — раньше, если игра висела открытой
// в фоне и игрок сразу начинал тапать, тап сдвигал last_tap_at и следующий /state обнулял накопленные часы.
function collectBot(p, now = Date.now()) {
  if (!p.has_bot) return 0;
  const from = Math.max(new Date(p.bot_at).getTime(), new Date(p.last_tap_at).getTime() + 60000);
  const secs = Math.min(botHoursFor(p, BOT_HOURS) * 3600, Math.max(0, (now - from) / 1000));
  const earned = Math.floor(secs * regenPerSec(p) * tapValue(p) * 0.5);
  p.points += earned;
  p.bot_at = new Date(now);
  return earned;
}

router.get('/state', (req, res) => tx(req, res, async (p, client) => {
  const botEarned = collectBot(p);
  // доля с друзей, накопленная с прошлого входа
  let refIncome = 0;
  if (p.ref_pending > 0) {
    refIncome = p.ref_pending;
    p.points += refIncome; p.ref_earned += refIncome; p.ref_pending = 0;
    p.week_pts += refIncome; squadAdd(p, refIncome);
  }
  // приз сквада за прошлую неделю (один раз)
  let squadPrize = null;
  const prev = prevWeekKey();
  if (p.prize_week !== prev) {
    p.prize_week = prev;
    if (p.prev_clan && p.prev_week_pts >= SQUAD_ACTIVE_MIN) {
      const r = await client.query('SELECT clan_id, name FROM tapper_squad_week WHERE week=$1 AND pts > 0 ORDER BY pts DESC LIMIT $2', [prev, SQUAD_PRIZES.length]);
      const i = r.rows.findIndex((x) => x.clan_id === p.prev_clan);
      if (i >= 0 && SQUAD_PRIZES[i] > 0) {
        p.points += SQUAD_PRIZES[i];
        squadPrize = { place: i + 1, prize: SQUAD_PRIZES[i], name: r.rows[i].name };
        console.log('[tapper] приз сквада', p.tid, prev, i + 1, SQUAD_PRIZES[i]);
      }
    }
  }
  // один раз: игроку, которому сбросили «Быстрый отдых» и вернули очки (разовая срезка 12.12)
  let regenRefund = null;
  const rr = await client.query('UPDATE tapper_regen_refund SET seen=true WHERE tid=$1 AND NOT seen AND NOT rolled_back RETURNING old_lvl, refund', [p.tid]);
  if (rr.rowCount) regenRefund = { lvl: rr.rows[0].old_lvl, pts: Number(rr.rows[0].refund) };
  return { botEarned, refIncome, squadPrize, regenRefund, skins: await skinShop(client, p.tid), finale: await finaleView(client, p.tid, req) };
}));

// Пачка тапов (клиент шлёт раз в ~1 с). Сервер режет по скорости и энергии.
router.post('/tap', (req, res) => tx(req, res, async (p) => {
  const asked = Math.max(0, Math.min(500, Math.floor(Number(req.body && req.body.count) || 0)));
  const now = Date.now();
  if (p.broken_until && new Date(p.broken_until).getTime() > now) {
    return { accepted: 0, rejected: asked, gained: 0, crits: 0, broken: true };
  }
  const botEarned = collectBot(p, now);           // до сдвига last_tap_at, иначе часы слуги пропадут
  const realGapMs = Math.max(0, now - new Date(p.last_tap_at).getTime());
  const dt = realGapMs / 1000;
  // Интервалы между тапами от клиента: iv[0] — пауза перед первым тапом пачки.
  let iv = Array.isArray(req.body && req.body.iv) ? req.body.iv.slice(0, 500).map((x) => Math.max(0, Number(x) || 0)) : [];
  const ivOk = iv.length === asked && asked > 0;
  // Остывание: только по паузам ≥ REST_MS, и не больше реально прошедшего времени.
  let restMs = 0, longestRest = 0;
  if (ivOk) for (const x of iv) { if (x >= REST_MS) restMs += x - REST_MS; if (x > longestRest) longestRest = x; }
  else if (realGapMs >= REST_MS) { restMs = realGapMs - REST_MS; longestRest = realGapMs; }
  restMs = Math.min(restMs, realGapMs);
  p.crack = Math.max(0, p.crack - (restMs / 1000) * COOL_PER_SEC);
  if (Math.min(longestRest, realGapMs + 1000) >= STREAK_RESET_MS) p.streak_pts = 0;   // отдохнул — серия сохранена
  p.allowance = Math.min(BURST, p.allowance + dt * MAX_TPS);
  const turbo = p.turbo_until && new Date(p.turbo_until).getTime() > now;
  const human = ivOk ? humanTaps(iv) : asked;
  if (asked - human >= 5) console.log(`[tapper] лишние касания tid=${p.tid} прислано=${asked} засчитываем не больше=${human}`);
  let n = Math.min(human, Math.floor(p.allowance));
  if (!turbo) n = Math.min(n, Math.floor(p.energy / 1));
  p.allowance -= n;
  if (!turbo) p.energy -= n;
  let crits = 0;
  for (let i = 0; i < n; i++) if (Math.random() < CRIT_CHANCE) crits++;
  const mult = turbo ? TURBO_MULT : 1;
  const baseGain = (n - crits) * tapValue(p) * mult + crits * tapValue(p) * mult * 10;
  const pm = payMult(p);                       // платные бусты: общий множитель за ТАПЫ не выше потолка (ракета — отдельно)
  const gained = Math.floor(baseGain * pm);
  p.points += gained; p.taps += n;
  p.streak_pts += gained;
  p.last_tap_at = new Date(now);
  p.week_pts += gained; p.week_clan = p.clan_id || p.week_clan;
  squadAdd(p, gained);
  refAdd(p, baseGain * REF_SHARE);             // доля друга — от обычных очков, бусты её не раздувают
  // друг «разогнал шар» — бонус обоим (один раз)
  let refBonus = 0;
  if (p.ref_tid && !p.ref_paid && p.taps >= REF_QUALIFY_TAPS) {
    p.ref_paid = true; refBonus = REF_BONUS_FRIEND;
    p.points += REF_BONUS_FRIEND;
    refAdd(p, REF_BONUS_INVITER);
    const [to, who] = [p.ref_tid, p.name || ('#' + String(p.tid).slice(-4))];
    p._after.push(() => notifyPlayer(to,
      `👑 Твой друг ${who} разогнал шар в Royal Tap: +${REF_BONUS_INVITER.toLocaleString('ru-RU')} очков тебе, и 10% от его тапов теперь твои. Заходи забрать!\n` +
      `👑 Your friend ${who} got going in Royal Tap: +${REF_BONUS_INVITER.toLocaleString('en-US')} points for you, plus 10% of their taps. Come collect!`));
    console.log('[tapper] друг засчитан', p.tid, '→', to);
  }
  if (p.energy >= energyCap(p)) p.energy_at = new Date(now);

  // Нагрев шара.
  let heat = n * HEAT_TAP;
  let robot = false;
  const inner = ivOk ? iv.slice(1).filter((x) => x < REST_MS) : [];
  if (inner.length >= 8) {
    const mean = inner.reduce((a, b) => a + b, 0) / inner.length;
    const sd = Math.sqrt(inner.reduce((a, b) => a + (b - mean) ** 2, 0) / inner.length);
    if (mean > 0 && sd / mean < ROBOT_CV) robot = true;
    if (mean > 0 && 1000 / mean > FAST_TPS) heat += n * HEAT_FAST;
  }
  if (asked > 0 && !ivOk) robot = true;            // тапы без ритма — прямой запрос, не палец
  if (robot) heat += HEAT_ROBOT;
  p.crack += heat;

  if (p.crack >= 100) {
    // «Страховка шара»: очки серии целы, пауза остаётся; защита от автокликеров не ослаблена (нагрев, паузы, MAX_TPS) —
    // и страховка не действует, если разбитие вызвано «машинным» ритмом.
    const insured = boostOn(p, 'shield') && !robot;
    const lost = insured ? 0 : Math.min(p.points, p.streak_pts);
    p.points -= lost;
    const wl = Math.min(p.week_pts, lost);
    p.week_pts -= wl; squadAdd(p, -wl);
    const hourAgo = now - 3600e3;
    p.breaks_n = (p.breaks_at && new Date(p.breaks_at).getTime() > hourAgo) ? p.breaks_n + 1 : 1;
    p.breaks_at = new Date(now);
    const ms = Math.min(BREAK_MAX_MS, BREAK_MS * Math.pow(2, p.breaks_n - 1));
    p.broken_until = new Date(now + ms);
    p.crack = 0; p.streak_pts = 0;
    console.log(`[tapper] шар разбит tid=${p.tid} потеряно=${lost} робот=${robot} разбитий/ч=${p.breaks_n}`);
    return { accepted: n, rejected: asked - n, gained, crits, broken: true, lost, robot, refBonus, insured, botEarned };
  }
  return { accepted: n, rejected: asked - n, gained, crits, robot, refBonus, botEarned };
}));

// Пойманный Ходок на главном экране — приз как у золотой снежинки.
router.post('/walker', (req, res) => tx(req, res, async (p) => {
  const now = Date.now();
  if (p.walker_n >= WALKER_PER_DAY) return { ok: false, error: 'walker_day_limit' };
  if (p.walker_at && now - new Date(p.walker_at).getTime() < WALKER_COOLDOWN_MS) return { ok: false, error: 'walker_cooldown' };
  const prize = tapValue(p) * 500;
  p.points += prize;
  p.walker_at = new Date(now); p.walker_n += 1;
  return { walker: prize, walkerLeft: WALKER_PER_DAY - p.walker_n };
}));

router.post('/upgrade', (req, res) => tx(req, res, async (p) => {
  const k = String((req.body && req.body.kind) || '');
  if (k === 'bot') {
    if (p.has_bot) return { ok: false, error: 'already' };
    if (p.points < BOT_PRICE) return { ok: false, error: 'not_enough' };
    p.points -= BOT_PRICE; p.has_bot = true; p.bot_at = new Date();
    return { bought: 'bot' };
  }
  if (!UPG[k]) return { ok: false, error: 'unknown' };
  const lvl = p['lvl_' + k];
  if (lvl >= UPG[k].max) return { ok: false, error: 'max' };
  const c = upgCost(k, lvl);
  if (p.points < c) return { ok: false, error: 'not_enough' };
  p.points -= c; p['lvl_' + k] = lvl + 1;
  return { bought: k };
}));

router.post('/daily', (req, res) => tx(req, res, async (p) => {
  const k = String((req.body && req.body.kind) || '');
  if (k === 'fill') {
    if (p.daily_fill <= 0 && stockOf(p, 'fill') <= 0) return { ok: false, error: 'none_left' };
    // 08.12 (Олег: «запас энергии не работает»): при полной энергии заряд не тратим
    if (p.energy >= energyCap(p)) return { ok: false, error: 'already_full' };
    if (p.daily_fill > 0) p.daily_fill -= 1; else stockTake(p, 'fill'); p.energy = energyCap(p); p.energy_at = new Date();
  } else if (k === 'turbo') {
    if (p.daily_turbo <= 0 && stockOf(p, 'rockets') <= 0) return { ok: false, error: 'none_left' };
    if (p.daily_turbo > 0) p.daily_turbo -= 1; else stockTake(p, 'rockets');
    p.turbo_until = new Date(Date.now() + TURBO_MS);
  } else return { ok: false, error: 'unknown' };
  return { used: k };
}));

// «Золотая снежинка»: сервер сам знает, когда она пролетает; поймал в окне — ×50 очков за тап ×10.
router.post('/golden', (req, res) => tx(req, res, async (p) => {
  const at = p.gold_at ? new Date(p.gold_at).getTime() : 0;
  const now = Date.now();
  if (!(now >= at - 1500 && now <= at + GOLD_WINDOW_MS)) return { ok: false, error: 'missed' };
  const prize = tapValue(p) * 500;
  p.points += prize;
  p.gold_at = nextGold();
  return { golden: prize };
}));

// Пришёл по ссылке тапалки (start_param tap_<id>): закрепляем пригласившего, только если игрок
// в тапалке новый (ещё не тапал) и пригласившего у него нет. Сам себя и «друг друга по кругу» — нельзя.
router.post('/claim-ref', (req, res) => tx(req, res, async (p, client) => {
  const m = /^tap_(\d{3,20})$/.exec(String((req.body && req.body.ref) || ''));
  if (!m) return { claimed: false, why: 'bad_ref' };
  const ref = m[1];
  if (ref === p.tid) return { claimed: false, why: 'self' };
  if (p.ref_tid) return { claimed: false, why: 'has_ref' };
  if (p.taps > 0) return { claimed: false, why: 'not_new' };
  const back = await client.query('SELECT ref_tid FROM tapper_players WHERE tid=$1', [ref]);
  if (back.rows[0] && back.rows[0].ref_tid === p.tid) return { claimed: false, why: 'cycle' };
  p.ref_tid = ref;
  console.log('[tapper] друг пришёл по ссылке', p.tid, '←', ref);
  return { claimed: true };
}));

// Друзья: ссылка-приглашение, кто пришёл, кто уже засчитан, сколько капнуло.
router.get('/friends', async (req, res) => {
  const tid = String(req.telegramId || '');
  if (!tid) return res.status(401).json({ ok: false, error: 'no_auth' });
  try {
    await ensureTable();
    const [list, me] = await Promise.all([
      db.pool.query(`SELECT name, points, taps, ref_paid FROM tapper_players WHERE ref_tid=$1 ORDER BY points DESC LIMIT 50`, [tid]),
      db.pool.query(`SELECT ref_earned, ref_pending,
                       (SELECT count(*)::int FROM tapper_players WHERE ref_tid=$1) AS tapping,
                       (SELECT count(*)::int FROM tapper_players WHERE ref_tid=$1 AND ref_paid) AS paid
                     FROM tapper_players WHERE tid=$1`, [tid]),
    ]);
    const gp = db.getPlayer ? db.getPlayer(tid) : null;
    const m = me.rows[0] || {};
    res.json({
      ok: true,
      link: await tapLink(tid),
      invited: m.tapping || 0,
      tapping: m.tapping || 0, paid: m.paid || 0,
      earned: Number(m.ref_earned || 0), pending: Number(m.ref_pending || 0),
      rules: { taps: REF_QUALIFY_TAPS, bonus: REF_BONUS_INVITER, friendBonus: REF_BONUS_FRIEND, share: REF_SHARE },
      list: list.rows.map((r) => ({ name: r.name || '…', points: Number(r.points), paid: r.ref_paid,
        progress: r.ref_paid ? 1 : Math.min(1, Number(r.taps) / REF_QUALIFY_TAPS), league: leagueOf(Number(r.points)) })),
    });
  } catch (e) {
    console.error('[tapper/friends]', e.message);
    res.status(500).json({ ok: false, error: 'tapper_error' });
  }
});

// Приглашение-открытка (Олег 08.12: «реферальная ссылка должна идти с красивой пригласительной картинкой»).
// Готовим сообщение с фото и кнопкой (savePreparedInlineMessage, Bot API 8.0), клиент открывает
// Telegram.WebApp.shareMessage(id). Готовит тот бот, через которого открыта игра. Картинки собирает
// make_invite.py из арта Flow: /assets/tapper/invite/invite-{friend,squad}-{ru,en}.jpg.
// Новую картинку — новым именем файла: адрес с ?v= Telegram не принимает.
router.post('/invite-msg', async (req, res) => {
  const tid = String(req.telegramId || '');
  if (!tid) return res.status(401).json({ ok: false, error: 'no_auth' });
  const kind = req.body && req.body.kind === 'squad' ? 'squad' : 'friend';
  const lang = req.body && req.body.lang === 'ru' ? 'ru' : 'en';
  const wantLang = String((req.body && req.body.lang) || 'en').slice(0, 2);
  const byLang = (ruText, enText) => { const r = lang === 'ru' ? ruText : trMsg(ruText, wantLang); return r === ruText && lang !== 'ru' ? enText : r; }; // приглашение на языке игрока
  const token = (req.isStageBot ? process.env.BOT_TOKEN : (process.env.PUBLIC_BOT_TOKEN || process.env.BOT_TOKEN)) || '';
  if (!token) return res.json({ ok: false, error: 'no_bot' });
  let url, caption, btn;
  if (kind === 'friend') {
    url = await tapLink(tid);
    const b = REF_BONUS_FRIEND.toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-US');
    caption = byLang(`👑 Royal Tap в Кроунвиле — тапай со мной!\nБонус +${b} очков на старте. Только не разбей шар 😉`, `👑 Royal Tap in Crownville — tap with me!\n+${b} points bonus to start. Just don’t shatter the ornament 😉`);
    btn = byLang('👑 Играть', '👑 Play');
  } else {
    const meta = playerMeta(tid, req.telegramUser);
    let c = null; try { c = meta.clanId && db.getClan ? db.getClan(meta.clanId) : null; } catch { /* */ }
    if (!c || !c.inviteCode) return res.json({ ok: false, error: 'no_clan' });
    url = `https://t.me/${BOT_NAME()}?startapp=clan_${c.inviteCode}`;
    const name = String(meta.clanName || c.name || '').slice(0, 40);
    caption = byLang(`🏰 Вступай в наш клан «${name}» в Кроунвиле!\nВместе берём приз недели в Royal Tap — до 1 000 000 очков каждому, кто тапает.`, `🏰 Join our clan “${name}” in Crownville!\nLet’s win the weekly Royal Tap prize together — up to 1,000,000 points each.`);
    btn = byLang('🏰 Вступить', '🏰 Join');
  }
  // публичный адрес картинки: домен, с которого открыта игра (Origin), только наш *.crownville.online;
  // иначе TAPPER_PUBLIC_URL / Host (nginx передаёт настоящий домен). localhost Telegram не скачает.
  const own = (u) => /^https:\/\/([a-z0-9-]+\.)*crownville\.online$/i.test(u || '');
  const origin = String(req.headers.origin || '').replace(/\/$/, '');
  const host = `https://${req.headers['x-forwarded-host'] || req.headers.host}`;
  const base = (own(origin) ? origin : process.env.TAPPER_PUBLIC_URL || (own(host) ? host : 'https://crownville.online')).replace(/\/$/, '');
  const pic = `${base}/assets/tapper/invite/invite-${kind}-${lang}`;
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/savePreparedInlineMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user_id: Number(tid),
        result: {
          type: 'photo', id: `${kind}-${tid}-${Date.now()}`.slice(0, 64),
          photo_url: `${pic}.jpg`, thumbnail_url: `${pic}-thumb.jpg`, // без ?v= — Telegram отвечает WEBDOCUMENT_URL_INVALID
          photo_width: 1280, photo_height: 720, caption,
          reply_markup: { inline_keyboard: [[{ text: btn, url }]] },
        },
        allow_user_chats: true, allow_bot_chats: false, allow_group_chats: true, allow_channel_chats: true,
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!j.ok || !j.result || !j.result.id) {
      console.error('[tapper/invite-msg]', kind, j.error_code, j.description);
      return res.json({ ok: false, error: 'tg_failed', link: url });
    }
    res.json({ ok: true, id: j.result.id, link: url });
  } catch (e) {
    console.error('[tapper/invite-msg]', e.message);
    res.json({ ok: false, error: 'tg_failed', link: url });
  }
});

// Сквады недели: гонка кланов, мой клан, его участники, призы, ссылка «позвать в сквад».
router.get('/squad', async (req, res) => {
  const tid = String(req.telegramId || '');
  if (!tid) return res.status(401).json({ ok: false, error: 'no_auth' });
  try {
    await ensureTable();
    const wk = weekKey(), prev = prevWeekKey();
    const meta = playerMeta(tid, req.telegramUser);
    const [clans, last, members] = await Promise.all([
      db.pool.query('SELECT clan_id, name, pts FROM tapper_squad_week WHERE week=$1 AND pts > 0 ORDER BY pts DESC LIMIT 20', [wk]),
      db.pool.query('SELECT name, pts FROM tapper_squad_week WHERE week=$1 AND pts > 0 ORDER BY pts DESC LIMIT 3', [prev]),
      meta.clanId ? db.pool.query(`SELECT tid, name, week_pts FROM tapper_players WHERE week_key=$1 AND week_clan=$2 AND week_pts > 0
                                   ORDER BY week_pts DESC LIMIT 30`, [wk, meta.clanId]) : Promise.resolve({ rows: [] }),
    ]);
    let my = null;
    if (meta.clanId) {
      const r = await db.pool.query(`SELECT pts, (SELECT count(*)::int + 1 FROM tapper_squad_week WHERE week=$1 AND pts > s.pts) AS place
                                     FROM tapper_squad_week s WHERE week=$1 AND clan_id=$2`, [wk, meta.clanId]);
      let invite = null;
      try { const c = db.getClan && db.getClan(meta.clanId); if (c && c.inviteCode) invite = `https://t.me/${BOT_NAME()}?startapp=clan_${c.inviteCode}`; } catch { /* */ }
      const row = r.rows[0];
      my = { name: meta.clanName, pts: row ? Number(row.pts) : 0, place: row ? row.place : null, invite,
        active: members.rows.filter((x) => Number(x.week_pts) >= SQUAD_ACTIVE_MIN).length };
    }
    const meRow = await db.pool.query('SELECT week_key, week_pts FROM tapper_players WHERE tid=$1', [tid]);
    const myPts = meRow.rows[0] && meRow.rows[0].week_key === wk ? Number(meRow.rows[0].week_pts) : 0;
    res.json({
      ok: true, week: wk, endsAt: new Date(weekStart() + 7 * 864e5).toISOString(),
      prizes: SQUAD_PRIZES, activeMin: SQUAD_ACTIVE_MIN, myPts,
      my,
      clans: clans.rows.map((r) => ({ name: r.name || '…', pts: Number(r.pts), me: !!meta.clanId && r.clan_id === meta.clanId })),
      members: members.rows.map((r) => ({ name: r.name || '…', pts: Number(r.week_pts), me: r.tid === tid, active: Number(r.week_pts) >= SQUAD_ACTIVE_MIN })),
      last: last.rows.map((r) => ({ name: r.name || '…', pts: Number(r.pts) })),
    });
  } catch (e) {
    console.error('[tapper/squad]', e.message);
    res.status(500).json({ ok: false, error: 'tapper_error' });
  }
});

router.get('/top', async (req, res) => {
  try {
    await ensureTable();
    const tid = String(req.telegramId || '');
    const [players, clans, me] = await Promise.all([
      db.pool.query('SELECT tid, name, clan_name, points FROM tapper_players ORDER BY points DESC LIMIT 30'),
      db.pool.query(`SELECT clan_id, max(clan_name) AS name, sum(points)::bigint AS points, count(*)::int AS members
                     FROM tapper_players WHERE clan_id IS NOT NULL GROUP BY clan_id ORDER BY 3 DESC LIMIT 20`),
      db.pool.query('SELECT count(*)::int + 1 AS rank FROM tapper_players WHERE points > (SELECT points FROM tapper_players WHERE tid=$1)', [tid]),
    ]);
    res.json({
      ok: true,
      players: players.rows.map((r) => ({ name: r.name, clan: r.clan_name, points: Number(r.points), me: r.tid === tid, league: leagueOf(Number(r.points)) })),
      clans: clans.rows.map((r) => ({ name: r.name, points: Number(r.points), members: r.members })),
      myRank: me.rows[0] ? me.rows[0].rank : null,
    });
  } catch (e) {
    console.error('[tapper/top]', e.message);
    res.status(500).json({ ok: false, error: 'tapper_error' });
  }
});

// Задания (12.12): список и проверки — server/tapper-tasks.js; награда очками под замком строки игрока.
router.get('/tasks', async (req, res) => {
  const tid = String(req.telegramId || '');
  if (!tid) return res.status(401).json({ ok: false, error: 'no_auth' });
  try { res.json(await taskListFor(db.pool, tid)); }
  catch (e) { console.error('[tapper/tasks]', e.message); res.status(500).json({ ok: false, error: 'tapper_error' }); }
});
router.post('/tasks/go', async (req, res) => {
  const tid = String(req.telegramId || '');
  if (!tid) return res.status(401).json({ ok: false, error: 'no_auth' });
  try { res.json(await taskStarted(db.pool, tid, String((req.body && req.body.id) || ''))); }
  catch (e) { console.error('[tapper/tasks]', e.message); res.status(500).json({ ok: false, error: 'tapper_error' }); }
});
router.post('/tasks/claim', async (req, res) => {
  const tid = String(req.telegramId || '');
  if (!tid) return res.status(401).json({ ok: false, error: 'no_auth' });
  let v;
  try { v = await verifyTask(db.pool, tid, String((req.body && req.body.id) || '')); }
  catch (e) { console.error('[tapper/tasks]', e.message); return res.status(500).json({ ok: false, error: 'tapper_error' }); }
  if (!v.ok) return res.json(v);
  return tx(req, res, (p, client) => awardTask(client, p, v.task, v.detail));
});

export default router;
