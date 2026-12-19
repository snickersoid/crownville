// Задания Royal Tap (Олег + владелец, 12.12.2026). Награда — очки тапалки (не GRAM и не CROWN),
// каждое задание один раз на аккаунт. Список и награды — в конфиге: server/tapper-tasks.config.json,
// без пересборки перекрывается файлом <data>/cfg/tapper-tasks.json (или TAPPER_TASKS_FILE).
// Проверки только на сервере:
//   wallet   — кошелёк игрока сохранён в игре (TON Connect → /api/wallet/save-address);
//   noobgems — на кошельке, подтверждённом подписью (ton_proof, привязка на /nft-mint/?bind=1),
//              есть выпущенная в основной сети коллекция по открытому API NoobGems;
//   member   — getChatMember нашим ботом; пока бот не админ в этом канале/чате, задание скрыто;
//   link     — переход: сервер помнит момент нажатия и отдаёт награду не раньше чем через LINK_WAIT_MS;
//   video    — «посмотреть видео» (14.12, Олег): пост с роликом; награда не раньше чем через VIDEO_WAIT_MS после «Смотреть».
//              Список ведёт 46:/root/work/rt-video/rt_video.py (id vid_*). Сам досмотр Telegram не сообщает.
//   app      — «зайти в мини-приложение» другого нашего проекта: после нажатия «Перейти» сервер спрашивает у того проекта
//              (внутренний GET .../rt-open?tg=&since=, ключ — общий секрет /run/secrets/rt-open.key), открывал ли игрок
//              приложение после этого момента (подпись initData проверяет тот проект). Не ответил — не засчитываем.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Address } from '@ton/core';
import { followStatus } from './nft-skins-follow.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const TYPES = new Set(['wallet', 'noobgems', 'member', 'link', 'app', 'video']);
const LINK_WAIT_MS = 5000;
const VIDEO_WAIT_MS = 15000;
const ADMIN_TTL_MS = 5 * 60 * 1000;
// проекты, которые умеют отвечать «открывал ли игрок мини-приложение после времени T» (RT-OPEN-1213)
const APPS = {
  cards: 'https://cards.crownville.online/api/rt-open',
  lands: 'https://test.crownville.online/lands-mp/rt-open',
  touch: 'https://touch.crownville.online/api/rt-open',
  video: 'https://test.crownville.online/crown-video/api/rt-open',
};
const appUrl = (k) => process.env['TAPPER_RT_' + k.toUpperCase() + '_URL'] || APPS[k];
let rtKey = null;
function readKey() {
  if (rtKey) return rtKey;
  for (const f of [process.env.TAPPER_RT_KEY_FILE, '/run/secrets/rt-open.key', '/root/.secrets/rt-open.key']) {
    try { const k = fs.readFileSync(f, 'utf8').trim(); if (k.length >= 32) return (rtKey = k); } catch { /* */ }
  }
  return '';
}
// ответ «нет» помним 15 с: окно заданий опрашивает нас часто, а чужие проекты и NoobGems не должны получать лишнюю нагрузку
const negCache = new Map();
const NEG_MS = 15000;
const NOOBGEMS = () => String(process.env.NOOBGEMS_API || 'https://noobgems.com').replace(/\/+$/, '');
const botToken = () => process.env.TAPPER_TASKS_BOT_TOKEN || process.env.PUBLIC_BOT_TOKEN || process.env.BOT_TOKEN || '';

// ── конфиг ──
let cache = { key: '', at: 0, list: [] };
function readList(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const seen = new Set();
  return (Array.isArray(j.tasks) ? j.tasks : []).filter((t) => {
    const ok = t && /^[a-z0-9_]{1,40}$/i.test(t.id) && !seen.has(t.id) && TYPES.has(t.type) && t.on !== false
      && Number.isInteger(t.reward) && t.reward > 0 && t.reward <= 1000000
      && (t.type !== 'member' || !!t.chat) && (t.type !== 'app' || !!APPS[t.check]) && (t.type === 'wallet' || /^https:\/\//.test(t.url || ''));
    if (ok) seen.add(t.id);
    return ok;
  });
}
export function taskList() {
  if (Date.now() - cache.at < 5000) return cache.list;
  const files = [process.env.TAPPER_TASKS_FILE, path.join(DIR, 'data/cfg/tapper-tasks.json'),
    path.join(DIR, 'data/tapper-cfg/tapper-tasks.json'), path.join(DIR, 'tapper-tasks.config.json')].filter(Boolean);
  for (const f of files) {
    try {
      const key = f + ':' + fs.statSync(f).mtimeMs;
      const list = key === cache.key ? cache.list : readList(f);
      if (!list.length) { console.warn('[tapper-tasks] пустой список', f); continue; } // 13.12: полупустой/битый конфиг не должен прятать кнопку «Задания»
      cache = { key, at: Date.now(), list };
      return list;
    } catch (e) {
      if (e.code !== 'ENOENT') console.error('[tapper-tasks] конфиг', f, e.message); // битый файл — берём следующий
    }
  }
  // все файлы пусты/биты — отдаём последний рабочий список, а не пустоту (иначе кнопка «Задания» пропадает)
  return cache.list;
}

// ── Telegram ──
async function tg(method, body) {
  const r = await fetch(`https://api.telegram.org/bot${botToken()}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(6000),
  });
  return r.json();
}
let botId = null;
const adminCache = new Map(); // chat -> { at, ok, inflight }
// getChatMember по чужому человеку Telegram гарантирует только боту-админу — без этого задание не показываем.
async function canCheck(chat) {
  const c = adminCache.get(chat) || { at: 0, ok: false, inflight: null };
  adminCache.set(chat, c);
  if (Date.now() - c.at < ADMIN_TTL_MS) return c.ok;
  if (!c.inflight) {
    c.inflight = (async () => {
      try {
        if (!botId) botId = (await tg('getMe', {})).result?.id || null;
        if (!botId) throw new Error('no_bot');
        const j = await tg('getChatMember', { chat_id: chat, user_id: botId });
        c.ok = !!j.ok && (j.result.status === 'administrator' || j.result.status === 'creator');
        c.at = Date.now();
      } catch (e) { c.at = Date.now() - ADMIN_TTL_MS + 30000; console.warn('[tapper-tasks] проверка прав', chat, e.name || e.message); }
      finally { c.inflight = null; }
      return c.ok;
    })();
  }
  return c.inflight;
}
async function isMember(chat, tid) {
  const j = await tg('getChatMember', { chat_id: chat, user_id: Number(tid) });
  if (!j.ok) {
    if (/user not found|participant_id_invalid|user_not_participant/i.test(j.description || '')) return false;
    throw new Error(j.description || 'tg_error');
  }
  const st = j.result.status;
  return st === 'creator' || st === 'administrator' || st === 'member' || (st === 'restricted' && !!j.result.is_member);
}

// ── NoobGems ──
async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { accept: 'application/json' } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('noobgems http ' + r.status);
  return r.json();
}
// wallet — адрес, владение которым игрок доказал подписью. Возвращает slug выпущенной коллекции или null.
export async function createdCollection(wallet) {
  const prof = await getJson(`${NOOBGEMS()}/api/profile/${encodeURIComponent(wallet)}`);
  if (!prof || !prof.address || !(prof.stats && prof.stats.collections > 0)) return null;
  const list = await getJson(`${NOOBGEMS()}/api/collections?limit=100&creator=${encodeURIComponent(prof.address)}`);
  const c = ((list && list.items) || []).find((x) => x.network === 'mainnet');
  return c ? String(c.slug || c.id) : null;
}

// Любая NFT, заминченная на этот кошелёк (в том числе скин Royal Tap), по открытой ленте активности NoobGems.
export async function mintedNft(wallet) {
  const a = await getJson(`${NOOBGEMS()}/api/profile/${encodeURIComponent(wallet)}/activity?type=mint&limit=1`);
  const it = a && Array.isArray(a.items) ? a.items[0] : null;
  if (it) return 'mint ' + String(it.txHash || it.contractAddress || '').slice(0, 80);
  const slug = await createdCollection(wallet); // прежний вариант: своя выпущенная коллекция
  return slug ? 'collection ' + slug : null;
}
async function appOpened(kind, tid, sinceMs) {
  const key = readKey();
  if (!key) throw new Error('no_key');
  const since = Math.floor(sinceMs / 1000) - 10; // запас на расхождение часов
  const r = await fetch(`${appUrl(kind)}?tg=${encodeURIComponent(tid)}&since=${since}`, { headers: { 'X-Rt-Key': key }, signal: AbortSignal.timeout(4000) });
  if (!r.ok) throw new Error('app http ' + r.status);
  const j = await r.json();
  if (!j || j.ok !== true || typeof j.opened !== 'boolean') throw new Error('app bad body');
  return j.opened;
}

// ── база ──
let ready = null;
export function ensureTaskTable(pool) {
  if (!ready) ready = pool.query(`
    CREATE TABLE IF NOT EXISTS tapper_tasks (
      tid TEXT NOT NULL, task TEXT NOT NULL, reward BIGINT NOT NULL DEFAULT 0, detail TEXT,
      started_at TIMESTAMPTZ, claimed_at TIMESTAMPTZ,
      PRIMARY KEY (tid, task)
    )`).catch((e) => { ready = null; throw e; });
  return ready;
}
async function walletOf(pool, tid) {
  const r = await pool.query(`SELECT data->>'walletAddress' AS w FROM players WHERE id=$1`, [tid]);
  return (r.rows[0] && r.rows[0].w) || null;
}

/** Список заданий игрока. */
export async function listFor(pool, tid) {
  await ensureTaskTable(pool);
  const rows = (await pool.query('SELECT task, started_at, claimed_at FROM tapper_tasks WHERE tid=$1', [tid])).rows;
  const by = new Map(rows.map((r) => [r.task, r]));
  const all = taskList();
  const visible = await Promise.all(all.map(async (t) => !!by.get(t.id)?.claimed_at || t.type !== 'member' || canCheck(t.chat).catch(() => false)));
  const hasWallet = !!(await walletOf(pool, tid));
  return {
    ok: true,
    hasWallet,
    tasks: all.filter((t, i) => visible[i]).map((t) => ({
      id: t.id, type: t.type, reward: t.reward, url: t.url || null, title: t.title || null,
      done: !!by.get(t.id)?.claimed_at, started: !!by.get(t.id)?.started_at,
    })),
  };
}

/** Нажали «Перейти» (для заданий-переходов). */
export async function markStarted(pool, tid, id) {
  const t = taskList().find((x) => x.id === id);
  if (!t || (t.type !== 'link' && t.type !== 'app' && t.type !== 'video')) return { ok: false, error: 'unknown_task' };
  await ensureTaskTable(pool);
  // для app отсчёт «открыл после» — от последнего нажатия, для link — от первого
  const upd = t.type === 'app' ? 'now()' : 'COALESCE(tapper_tasks.started_at, now())';
  await pool.query(`INSERT INTO tapper_tasks (tid, task, started_at) VALUES ($1,$2,now()) ON CONFLICT (tid, task) DO UPDATE SET started_at=${upd} WHERE tapper_tasks.claimed_at IS NULL`, [tid, id]);
  return { ok: true };
}

/** Проверка выполнения — вне транзакции игрока (внутри неё нельзя ждать чужие сервисы). */
export async function verifyTask(pool, tid, id) {
  const t = taskList().find((x) => x.id === id);
  if (!t) return { ok: false, error: 'unknown_task' };
  await ensureTaskTable(pool);
  const row = (await pool.query('SELECT started_at, claimed_at FROM tapper_tasks WHERE tid=$1 AND task=$2', [tid, id])).rows[0];
  if (row && row.claimed_at) return { ok: false, error: 'already' };
  const ck = tid + ':' + id;
  const neg = negCache.get(ck);
  if ((t.type === 'app' || t.type === 'noobgems') && neg && Date.now() - neg.at < NEG_MS && (!row || String(row.started_at) === neg.started)) return neg.res;
  const no = (res) => { negCache.set(ck, { at: Date.now(), res, started: row ? String(row.started_at) : '' }); if (negCache.size > 5000) negCache.clear(); return res; };
  try {
    if (t.type === 'app') {
      if (!row || !row.started_at) return { ok: false, error: 'not_started' };
      return (await appOpened(t.check, tid, new Date(row.started_at).getTime())) ? { ok: true, task: t } : no({ ok: false, error: 'not_opened' });
    }
    if (t.type === 'wallet') {
      const w = await walletOf(pool, tid);
      return w ? { ok: true, task: t, detail: w } : { ok: false, error: 'no_wallet' };
    }
    if (t.type === 'link' || t.type === 'video') {
      if (!row || !row.started_at) return { ok: false, error: 'not_started' };
      return Date.now() - new Date(row.started_at).getTime() >= (t.type === 'video' ? VIDEO_WAIT_MS : LINK_WAIT_MS) ? { ok: true, task: t } : { ok: false, error: 'too_fast' };
    }
    if (t.type === 'member') {
      if (!(await canCheck(t.chat))) return { ok: false, error: 'unavailable' };
      return (await isMember(t.chat, tid)) ? { ok: true, task: t } : { ok: false, error: 'not_member' };
    }
    // noobgems: любая заминченная NFT (скин Royal Tap или обычная) на подтверждённом кошельке
    const st = await followStatus(tid);
    if (!st) return { ok: false, error: 'unavailable' };
    if (st.tokenized && st.tokenized.length) return { ok: true, task: t, detail: 'rt-skin ' + st.tokenized[0] }; // сервис минта скинов знает: игрок минтил
    if (!st.wallets.length) return no({ ok: false, error: 'bind_wallet' });
    for (const w of st.wallets.slice(-5)) {
      const m = await mintedNft(w);
      if (m) return { ok: true, task: t, detail: `${w} ${m}` };
    }
    let shown = null;
    try { const a = Address.parse(st.wallets[st.wallets.length - 1]).toString({ bounceable: false }); shown = `${a.slice(0, 4)}…${a.slice(-4)}`; } catch { /* */ }
    return no({ ok: false, error: 'no_mint', wallet: shown });
  } catch (e) {
    console.warn('[tapper-tasks] проверка', id, tid, e.message);
    return { ok: false, error: 'unavailable' };
  }
}

/** Выдача: внутри транзакции тапалки (строка игрока заперта), второй раз не выдаётся. */
export async function awardTask(client, p, task, detail) {
  const r = await client.query(
    `INSERT INTO tapper_tasks (tid, task, reward, detail, claimed_at) VALUES ($1,$2,$3,$4,now())
     ON CONFLICT (tid, task) DO UPDATE SET reward=EXCLUDED.reward, detail=EXCLUDED.detail, claimed_at=now()
     WHERE tapper_tasks.claimed_at IS NULL RETURNING 1`,
    [p.tid, task.id, task.reward, detail || null]);
  if (!r.rowCount) return { ok: false, error: 'already' };
  p.points += task.reward;
  console.log('[tapper] задание', p.tid, task.id, task.reward);
  return { taskDone: task.id, taskReward: task.reward };
}
