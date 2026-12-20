// Отбивки в игровой чат Crownville: покупки бустов Royal Tap, сжигание CROWN, выкуп CROWN, ликвидность.
// Задача владельца 12.12.2026. Бот и чаты — те же, что у карточек «Deposit» (notifications.js): STATS_BOT_TOKEN + STATS_CHAT_IDS.
// На стейдже STATS_CHAT_IDS — тестовый чат, на проде — игровые чаты; отдельных чатов этот модуль НЕ заводит.
//
// Принципы:
//  * только по факту: покупка — после выдачи буста по подтверждённой оплате; сжигание/выкуп/ликвидность — после подтверждённой транзакции;
//  * одна отбивка на событие: ключ в таблице tapper_notify_log (PRIMARY KEY), повтор вызова ничего не шлёт;
//  * вызов не ждёт сеть и не бросает ошибок (fire-and-forget), очередь разбирает фоновый цикл;
//  * 429 — ждём retry_after и повторяем; тайм-аут = «мог уйти», второй раз не шлём (урок 17.11 с crown-notify);
//  * наплыв: 4+ покупок в очереди — один дайджест со всеми покупками; сжигания/выкупы/ликвидность за 45 с — одно сообщение (монеты суммируются каждая отдельно);
//  * тестовые покупки (sim) по умолчанию только в лог; в чат — если TAPPER_NOTIFY_SIM_TO_CHAT=1 (стейдж, тестовый чат);
//  * выключатель: env TAPPER_NOTIFY=0 или db.setSetting('tapperNotifyOn', false).
// Публичные функции: notifyBoostPurchase, notifyCrownBurn, notifyCrownBuyback, notifyLiquidity, startTapperChainWatch, renderPreview.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import sharp from 'sharp';
import db from './tapper-db.js'; // 12.12: в отдельном процессе тапалки (TAPPER_STANDALONE) общий db.js не грузим — лёгкий слой с тем же pool

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.join(__dirname, 'assets', 'tapper-notify');
const ICONS = process.env.TAPPER_BOOST_ICON_DIR || path.join(__dirname, '..', 'client', 'public', 'assets', 'tapper', 'boost');
const TOKEN = () => process.env.STATS_BOT_TOKEN || '';
const CHATS = () => (process.env.TAPPER_NOTIFY_CHAT_IDS || process.env.STATS_CHAT_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
const PLAY_URL = () => process.env.TAPPER_NOTIFY_PLAY_URL || 'https://t.me/Crownvillebot?start=tapplay' /* без реферального кода: открывает игру, тапалка на главном экране */;
const NB = ' ';
const DIGEST_FROM = 4;
// 20.12: картинки NFT-карточек скинов для отбивки «Куплен скин»
const NFT_DIRS = [process.env.TAPPER_SKIN_CARD_DIR, path.join(__dirname, '..', 'client', 'public', 'assets', 'tapper', 'nft'), path.join(__dirname, '..', 'client', 'dist', 'assets', 'tapper', 'nft')].filter(Boolean);          // столько покупок в очереди и больше — один дайджест
const DIGEST_MAX_LINES = 12;    // строк покупок в одном сообщении дайджеста
const COALESCE_MS = 45000;      // окно склейки сжиганий/выкупов/ликвидности
const STALE_MS = 6 * 3600e3;    // старше — не шлём (очередь простояла)
const SPACING_MS = 3500;        // пауза между сообщениями в чат (лимит группы ~20/мин)

export const enabled = () => {
  if (process.env.TAPPER_NOTIFY === '0') return false;
  try { return db.getSetting('tapperNotifyOn') !== false; } catch { return true; }
};

// ───────── форматирование ─────────
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const grp = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, NB);
export const fmtGram = (x) => { const n = Number(x); const t = (Math.round(n * 1000) / 1000).toString(); const [a, b] = t.split('.'); return grp(a) + (b ? '.' + b : ''); };
export const fmtCrown = (x) => { const n = Number(x); const t = n >= 100 ? String(Math.round(n)) : (Math.round(n * 100) / 100).toString(); const [a, b] = t.split('.'); return grp(a) + (b ? '.' + b : ''); };
const txLink = (tx, ru) => `<a href="https://tonviewer.com/transaction/${esc(tx)}">${ru ? 'транзакция' : 'transaction'}</a>`;

const OFFERS = {
  double1h: ['Двойной удар ×2 · 1 ч', 'Double Strike ×2 · 1 h'], double24h: ['Двойной удар ×2 · сутки', 'Double Strike ×2 · 24 h'], double7d: ['Двойной удар ×2 · неделя', 'Double Strike ×2 · 7 days'],
  tea: ['Горячий чай (+5 запасов энергии)', 'Hot Tea (+5 energy refills)'], salute: ['Салют (5 ракет)', 'Fireworks (5 rockets)'], shield24h: ['Страховка шара · сутки', 'Ball Insurance · 24 h'],
  night7d: ['Ночной слуга · неделя', 'Night Servant · 7 days'], starter: ['Набор новичка', 'Starter Pack'], royal24h: ['Королевский набор · сутки', 'Royal Pack · 24 h'], pass: ['Сезонный пропуск', 'Season Pass'],
};
const ART = { double1h: 'double', double24h: 'double', double7d: 'double', tea: 'tea', salute: 'salute', shield24h: 'shield', night7d: 'night', starter: 'starter', royal24h: 'royal', pass: 'pass' };
const THEMES = {
  classic: ['Классика', 'Classic', '#7a1530'], ice: ['Ледяное царство', 'Ice Kingdom', '#1d5f8f'], goth: ['Готика', 'Gothic', '#4a1f66'], cyber: ['Киберпанк', 'Cyberpunk', '#0e6f78'],
  zone: ['Зона', 'The Zone', '#4d5a2a'], atlantis: ['Атлантида', 'Atlantis', '#0b4f7a'], coast: ['Побережье', 'Coast', '#a8641c'], istanbul: ['Стамбул', 'Istanbul', '#8a2a2a'],
};

// Имя — как в карточках «Deposit» (notifications.js maskName / depositDisplayName): маска, а ник владельца заменён случайным именем.
const HIDDEN = new Set(['olegkotelegko', 'olegka', 'олегка', 'монтекристо']);
const RANDOM = ['Alex', 'Maks', 'Igor', 'Denis', 'Roman', 'Sergey', 'Pavel', 'Andrey', 'Nikita', 'Artem', 'Vlad', 'Dima', 'Kirill', 'Egor', 'Timur', 'Ruslan', 'Ivan', 'Anton', 'Fedor', 'Gleb', 'Marat', 'Oskar', 'Damir', 'Yaroslav'];
function maskName(name) {
  if (!name) return 'Anonymous';
  const c = [...name], n = c.length;
  if (n <= 2) return c[0] + '·';
  if (n <= 4) return c.slice(0, 2).join('') + '·'.repeat(n - 2);
  if (n <= 7) return c.slice(0, 3).join('') + '··' + c[n - 1];
  return c.slice(0, 4).join('') + '··' + c.slice(-2).join('');
}
const publicName = (name) => (HIDDEN.has(String(name || '').trim().replace(/^@/, '').toLowerCase()) ? maskName(RANDOM[Math.floor(Math.random() * RANDOM.length)]) : maskName(name));

// ───────── таблица и очередь ─────────
let tableP = null;
function ensureTable() {
  if (!db.pool) return Promise.reject(new Error('no_pool'));
  if (!tableP) {
    tableP = db.pool.query(`CREATE TABLE IF NOT EXISTS tapper_notify_log (
      key TEXT PRIMARY KEY, kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', payload JSONB NOT NULL,
      sim BOOLEAN NOT NULL DEFAULT false, msg_ids JSONB, err TEXT, tries INT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), sent_at TIMESTAMPTZ);
      CREATE INDEX IF NOT EXISTS tapper_notify_log_pending ON tapper_notify_log (status, created_at);`).then(async () => {
      // «Первый запуск»: отметка времени, раньше которой события из сети не публикуем; зависшие sending -> unsure (не повторять).
      await db.pool.query(`UPDATE tapper_notify_log SET status='unsure' WHERE status='sending' AND created_at < now() - interval '5 minutes'`);
      if (db.getSetting && db.getSetting('tapperNotifyBaselineAt') == null) db.setSetting('tapperNotifyBaselineAt', Date.now());
    }).catch((e) => { tableP = null; throw e; });
  }
  return tableP;
}
export const baselineMs = () => { try { return Number(db.getSetting('tapperNotifyBaselineAt')) || 0; } catch { return 0; } };

async function enqueue(key, kind, payload, sim) {
  try {
    if (!enabled()) { console.log(`[tapper-notify] выключено, пропуск ${key}`); return; }
    await ensureTable();
    const r = await db.pool.query(`INSERT INTO tapper_notify_log (key, kind, payload, sim) VALUES ($1,$2,$3,$4) ON CONFLICT (key) DO NOTHING RETURNING key`, [key, kind, JSON.stringify(payload), !!sim]);
    if (r.rowCount) { console.log(`[tapper-notify] в очереди ${key}${sim ? ' (тест)' : ''}`); kick(); }
  } catch (e) { console.error('[tapper-notify] enqueue', key, e.message); }
}

// ───────── публичные функции событий (не бросают, не ждут сеть) ─────────
/** Куплен буст. Вызывать ПОСЛЕ выдачи (status === 'granted'). Ключ = qid счёта: повтор вызова ничего не шлёт.
 *  { qid, tid, offer ('double24h'...), pay ('gram'|'crown'), paid (число в монете оплаты), gram (цена в GRAM), sim (bool), theme? (скин игрока), username? } */
export function notifyBoostPurchase(ev) {
  try {
    if (!ev || !ev.qid) return;
    const p = { tid: String(ev.tid || ''), offer: String(ev.offer || ''), qty: Math.max(1, Math.floor(Number(ev.qty)) || 1), pay: ev.pay === 'crown' ? 'crown' : 'gram', paid: Number(ev.paid) || 0, gram: Number(ev.gram) || 0, theme: ev.theme || null, username: ev.username || null, at: Date.now() };
    void enqueue('boost:' + ev.qid, 'boost', p, !!ev.sim);
  } catch (e) { console.error('[tapper-notify] boost', e.message); }
}
/** Сожжено CROWN. { tx (хэш подтверждённой транзакции, обязателен), crown (число), source ('boosts'|'crownpay'|...), totalBurned? } Ключ = tx. */
export function notifyCrownBurn(ev) { chainEvent('burn', ev, (e) => ({ crown: Number(e.crown) || 0, source: e.source || 'game', totalBurned: e.totalBurned != null ? Number(e.totalBurned) : null })); }
/** Выкуплено CROWN. { tx, crown, gram } Ключ = tx. */
export function notifyCrownBuyback(ev) { chainEvent('buyback', ev, (e) => ({ crown: Number(e.crown) || 0, gram: Number(e.gram) || 0 })); }
/** Ликвидность. { tx, gram, crown? } — CROWN может не быть (владелец: главное добавлять GRAM). Ключ = tx. */
export function notifyLiquidity(ev) { chainEvent('liquidity', ev, (e) => ({ gram: Number(e.gram) || 0, crown: Number(e.crown) || 0 })); }
/** 20.12 (Олег): куплен скин Royal Tap. Без имени покупателя. Вызывать ПОСЛЕ записи покупки.
 *  { key (уникальный: skin:<qid> | skinpts:<tid>:<skin>:<ms>), skin, pay ('taps'|'crown'|'gram'), paid, gram?, at?, backfill?, sim? } */
export function notifySkinPurchase(ev) {
  try {
    if (!ev || !ev.key || !THEMES[ev.skin]) return;
    const pay = ev.pay === 'taps' ? 'taps' : ev.pay === 'crown' ? 'crown' : 'gram';
    const tid = String(ev.tid || '');
    const p = { skin: String(ev.skin), pay, paid: Number(ev.paid) || 0, gram: Number(ev.gram) || 0, at: Number(ev.at) || Date.now(), backfill: !!ev.backfill, tid, name: ev.name || (tid ? nameOf(tid, null) : null) };
    if (!(p.paid > 0)) return; // выдача тестовым/бесплатно - не покупка
    void enqueue(String(ev.key), 'skin', p, !!ev.sim);
  } catch (e) { console.error('[tapper-notify] skin', e.message); }
}
/** 20.12: выпущена NFT скина (сервис минта 89). { id, skin, index, gram, tid, at } Ключ mint:<id>. */
export function notifySkinMint(ev) {
  try {
    if (!ev || !ev.id || !THEMES[ev.skin]) return;
    const tid = String(ev.tid || '');
    void enqueue('mint:' + ev.id, 'mint', { skin: String(ev.skin), index: Number(ev.index), gram: Number(ev.gram) || 0, tid, name: tid ? nameOf(tid, null) : null, at: Number(ev.at) || Date.now() }, false);
  } catch (e) { console.error('[tapper-notify] mint', e.message); }
}
function chainEvent(kind, ev, pick) {
  try {
    if (!ev || !/^[0-9a-fA-F]{16,}$/.test(String(ev.tx || ''))) { console.warn(`[tapper-notify] ${kind}: нет подтверждённого хэша транзакции — не шлём`); return; }
    const p = pick(ev);
    if (kind === 'burn' && !(p.crown > 0)) return;
    if (kind === 'buyback' && !(p.crown > 0)) return;
    if (kind === 'liquidity' && !(p.gram > 0 || p.crown > 0)) return;
    void enqueue(`${kind}:${String(ev.tx).toLowerCase()}`, kind, { ...p, tx: String(ev.tx), at: Number(ev.at) || Date.now() }, !!ev.sim);
  } catch (e) { console.error('[tapper-notify]', kind, e.message); }
}

// ───────── тексты ─────────
const playBtn = () => ({ inline_keyboard: [[{ text: '👑 Открыть Royal Tap / Open Royal Tap', url: PLAY_URL() }]] });

function boostLine(p, themeLabelIdx) {
  const o = OFFERS[p.offer] || [p.offer, p.offer];
  const price = p.pay === 'crown' ? `<b>${fmtCrown(p.paid)}${NB}CROWN</b> (≈${fmtGram(p.gram)}${NB}GRAM)` : `<b>${fmtGram(p.paid)}${NB}GRAM</b>`;
  return { o, price, who: publicName(p.username) };
}
export function textBoost(p, userName) {
  const o = OFFERS[p.offer] || [p.offer, p.offer];
  const th = THEMES[p.theme] || THEMES.classic;
  const price = p.pay === 'crown' ? `<b>${fmtCrown(p.paid)}${NB}CROWN</b> (≈${fmtGram(p.gram)}${NB}GRAM)` : `<b>${fmtGram(p.paid)}${NB}GRAM</b>`;
  return [
    `🛒 <b>Royal Tap · Куплен буст / Boost purchased</b>`, ``,
    `<b>${esc(publicName(userName))}</b>: «${esc(o[0])}»${p.qty > 1 ? ' ×' + p.qty : ''}`,
    `<i>${esc(o[1])}${p.qty > 1 ? ' ×' + p.qty : ''}</i>`, ``,
    `💰 ${price}`,
    `🎨 ${esc(th[0])} / ${esc(th[1])}`,
  ].join('\n');
}
export function textBoostDigest(items) {   // items: [{p, name}]
  const lines = items.map(({ p, name }) => {
    const o = OFFERS[p.offer] || [p.offer, p.offer];
    const price = p.pay === 'crown' ? `${fmtCrown(p.paid)}${NB}CROWN (≈${fmtGram(p.gram)}${NB}GRAM)` : `${fmtGram(p.paid)}${NB}GRAM`;
    return `• <b>${esc(publicName(name))}</b> — ${esc(o[0])}${p.qty > 1 ? ' ×' + p.qty : ''} · ${price}`;
  });
  return [`🛒 <b>Royal Tap · Новые покупки бустов / New boost purchases</b>`, `<i>${items.length} шт.</i>`, ``, ...lines].join('\n');
}
function skinPrice(p) {
  if (p.pay === 'taps') return `<b>${grp(String(Math.round(p.paid)))}${NB}тапсов</b> / <i>taps</i>`;
  if (p.pay === 'crown') return `<b>${fmtCrown(p.paid)}${NB}CROWN</b>${p.gram > 0 ? ` (≈${fmtGram(p.gram)}${NB}GRAM)` : ''}`;
  return `<b>${fmtGram(p.paid)}${NB}GRAM</b>`;
}
const dayMsk = (ms) => new Date(ms + 3 * 3600e3).toISOString().slice(5, 10).split('-').reverse().join('.');
// 20.12 (Олег): имя сокращённое, как у бустов; Олегу - подставное сокращённое (по id и по нику)
const OWNER_TIDS = new Set(['<ADMIN_TG_ID>']);
const skinWho = (p) => (OWNER_TIDS.has(String(p.tid || '')) ? maskName(RANDOM[Math.floor(Math.random() * RANDOM.length)]) : (p.name || p.tid) ? publicName(p.name || nameOf(p.tid, null)) : null);
export function textSkin(p) {
  const th = THEMES[p.skin] || [p.skin, p.skin];
  const who = skinWho(p);
  return [`🎨 <b>Royal Tap · Куплен скин / Skin purchased</b>`, ``, ...(who ? [`👤 <b>${esc(who)}</b>`] : []), `«${esc(th[0])}» / <i>${esc(th[1])}</i>`, ``, `💰 ${skinPrice(p)}`].join('\n');
}
export function textSkinDigest(ps, backfill) {
  const lines = ps.map((p) => { const th = THEMES[p.skin] || [p.skin, p.skin]; const who = skinWho(p); return `• ${backfill ? dayMsk(p.at) + ' — ' : ''}${who ? '<b>' + esc(who) + '</b> — ' : ''}«${esc(th[0])}» / ${esc(th[1])} · ${skinPrice(p)}`; });
  const head = backfill ? `🎨 <b>Royal Tap · Покупки скинов за последние дни / Skins bought recently</b>` : `🎨 <b>Royal Tap · Новые покупки скинов / New skin purchases</b>`;
  return [head, `<i>${ps.length} шт.</i>`, ``, ...lines].join('\n');
}
const mintNo = (p) => (Number.isFinite(p.index) ? ` · №${p.index + 1}` : '');
export function textMint(p) {
  const th = THEMES[p.skin] || [p.skin, p.skin]; const who = skinWho(p);
  return [`💎 <b>Royal Tap · Выпущена NFT скина / Skin NFT minted</b>`, ``, ...(who ? [`👤 <b>${esc(who)}</b>`] : []), `«${esc(th[0])}» / <i>${esc(th[1])}</i>${mintNo(p)}`, ...(p.gram > 0 ? [``, `💰 минт / mint: <b>${fmtGram(p.gram)}${NB}GRAM</b>`] : [])].join('\n');
}
export function textMintDigest(ps) {
  const lines = ps.map((p) => { const th = THEMES[p.skin] || [p.skin, p.skin]; const who = skinWho(p); return `• ${who ? '<b>' + esc(who) + '</b> — ' : ''}«${esc(th[0])}» / ${esc(th[1])}${mintNo(p)}${p.gram > 0 ? ' · ' + fmtGram(p.gram) + NB + 'GRAM' : ''}`; });
  return [`💎 <b>Royal Tap · Новые NFT скинов / New skin NFTs</b>`, `<i>${ps.length} шт.</i>`, ``, ...lines].join('\n');
}
export function textBurn(p) {
  const src = { boosts: ['бусты Royal Tap', 'Royal Tap boosts'], crownpay: ['оплаты в CROWN', 'CROWN payments'], game: ['игровые траты', 'in-game spending'] }[p.source] || ['игровые траты', 'in-game spending'];
  const out = [`🔥 <b>Сожжено CROWN / CROWN burned</b>`, ``, `<b>${fmtCrown(p.crown)}${NB}CROWN</b> навсегда выведены из обращения`, `<i>Permanently removed from supply</i>`, ``, `Источник: ${src[0]} / ${src[1]}`];
  if (p.totalBurned > 0) out.push(`Всего сожжено / Total burned: <b>${fmtCrown(p.totalBurned)}${NB}CROWN</b>`);
  return out;
}
export function textBuyback(p) {
  return [`💎 <b>Выкуплено CROWN / CROWN bought back</b>`, ``, `<b>${fmtCrown(p.crown)}${NB}CROWN</b> куплено на рынке`, ...(p.gram > 0 ? [`за <b>${fmtGram(p.gram)}${NB}GRAM</b>`] : []), `<i>Bought on the market${p.gram > 0 ? ' for ' + fmtGram(p.gram) + ' GRAM' : ''}</i>`];
}
export function textLiquidity(p) {
  const parts = [];
  if (p.gram > 0) parts.push(`<b>+${fmtGram(p.gram)}${NB}GRAM</b>`);
  if (p.crown > 0) parts.push(`<b>+${fmtCrown(p.crown)}${NB}CROWN</b>`);
  return [`💧 <b>Ликвидность пополнена / Liquidity added</b>`, ``, `${parts.join(' и / and ')} в пул`, `<i>Added to the pool</i>`];
}

// ───────── картинки ─────────
const imgCache = new Map();
async function bannerBoost(art, theme) {
  const k = art + '|' + theme; if (imgCache.has(k)) return imgCache.get(k);
  const th = THEMES[theme] || THEMES.classic;
  let icon = null;
  for (const t of [theme, 'classic']) { const f = path.join(ICONS, `boost-${art}-${t}.webp`); if (fs.existsSync(f)) { icon = await sharp(f).resize(420, 420).png().toBuffer(); break; } }
  const W = 1000, H = 520;
  const bg = Buffer.from(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg"><defs>
    <radialGradient id="g" cx="50%" cy="48%" r="70%"><stop offset="0" stop-color="${th[2]}"/><stop offset="1" stop-color="#0d0a1a"/></radialGradient>
    <radialGradient id="h" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#ffe9a8" stop-opacity=".55"/><stop offset="1" stop-color="#ffe9a8" stop-opacity="0"/></radialGradient></defs>
    <rect width="${W}" height="${H}" fill="url(#g)"/><circle cx="${W / 2}" cy="${H / 2}" r="300" fill="url(#h)"/>
    <rect x="10" y="10" width="${W - 20}" height="${H - 20}" rx="26" fill="none" stroke="#e9c36a" stroke-width="5"/>
    ${[[120, 90], [880, 120], [160, 400], [850, 420], [300, 60], [720, 470]].map(([x, y], i) => `<path d="M${x} ${y - 16}L${x + 5} ${y - 5}L${x + 16} ${y}L${x + 5} ${y + 5}L${x} ${y + 16}L${x - 5} ${y + 5}L${x - 16} ${y}L${x - 5} ${y - 5}Z" fill="#fff3c4" opacity="${0.5 + (i % 3) * 0.15}"/>`).join('')}</svg>`);
  let img = sharp(bg);
  if (icon) img = img.composite([{ input: icon, left: Math.round((W - 420) / 2), top: Math.round((H - 420) / 2) }]);
  const buf = await img.jpeg({ quality: 88 }).toBuffer();
  imgCache.set(k, buf); return buf;
}
async function bannerSkin(skin) {
  const k = 'skin|' + skin; if (imgCache.has(k)) return imgCache.get(k);
  const f = NFT_DIRS.map((d) => path.join(d, `${skin}.webp`)).find((x) => fs.existsSync(x));
  if (!f) return null;
  const buf = await sharp(f).resize({ width: 900, height: 900, fit: 'inside' }).flatten({ background: '#0d0a1a' }).jpeg({ quality: 88 }).toBuffer();
  imgCache.set(k, buf); return buf;
}
const staticBanner = (kind) => { const f = ['jpg', 'png', 'webp'].map((e) => path.join(ASSETS, `${kind}.${e}`)).find((x) => fs.existsSync(x)); return f ? fs.readFileSync(f) : null; };

// ───────── отправка ─────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastSendAt = 0;
async function tg(method, chat, fields, file) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const wait = lastSendAt + SPACING_MS - Date.now(); if (wait > 0) await sleep(wait);
    lastSendAt = Date.now();
    let r;
    try {
      let res;
      if (file) { const fd = new FormData(); fd.append('chat_id', chat); for (const [k, v] of Object.entries(fields)) fd.append(k, typeof v === 'string' ? v : JSON.stringify(v)); fd.append('photo', new Blob([file], { type: 'image/jpeg' }), 'tapper.jpg'); res = await fetch(`https://api.telegram.org/bot${TOKEN()}/${method}`, { method: 'POST', body: fd, signal: AbortSignal.timeout(60000) }); }
      else res = await fetch(`https://api.telegram.org/bot${TOKEN()}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: chat, ...fields }), signal: AbortSignal.timeout(30000) });
      r = await res.json();
    } catch (e) { return { ok: false, unsure: e && (e.name === 'TimeoutError' || e.name === 'AbortError'), why: String(e.message).slice(0, 100) }; }
    if (r.ok) return { ok: true, id: r.result.message_id };
    if (r.error_code === 429) { const s = Number(r.parameters && r.parameters.retry_after) || 5; console.warn(`[tapper-notify] 429, ждём ${s} с`); await sleep((s + 1) * 1000); continue; }
    return { ok: false, why: String(r.description || '').slice(0, 120) };
  }
  return { ok: false, why: 'rate_limited' };
}
async function sendToChats(text, img) {
  const ids = [];
  for (const chat of CHATS()) {
    let r = null;
    if (img) { const caption = text.length <= 1024 ? text : null; r = await tg('sendPhoto', chat, caption ? { caption, parse_mode: 'HTML', reply_markup: playBtn() } : { reply_markup: playBtn() }, img); if (r.ok && !caption) r = await tg('sendMessage', chat, { text, parse_mode: 'HTML', disable_web_page_preview: true }); }
    if (!r || (!r.ok && !r.unsure)) r = await tg('sendMessage', chat, { text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: playBtn() });
    if (r.unsure) return { ok: false, unsure: true, why: r.why };
    if (!r.ok) return { ok: false, why: r.why };
    ids.push(r.id);
  }
  return { ok: true, ids };
}

// ───────── фоновый разбор очереди ─────────
let timer = null, busy = false;
function kick() { if (!timer) timer = setInterval(() => { tick().catch((e) => console.error('[tapper-notify] tick', e.message)); }, 4000); if (timer.unref) timer.unref(); setTimeout(() => tick().catch(() => {}), 500).unref?.(); }
export function startTapperNotify() { kick(); }
// 20.12: после перезапуска разобрать то, что осталось в очереди (раньше цикл стартовал только с новой покупки)
{ const t = setTimeout(() => { if (db.pool) kick(); }, 20000); if (t.unref) t.unref(); }
// 20.12: слежение за минтами NFT (сервис 89 /mints). Только основной процесс, не отдельная тапалка. Старше MINT_FROM не публикуем.
const MINT_FROM = Date.parse(process.env.TAPPER_MINT_SINCE || '2026-12-20T08:20:00Z');
let mintSince = MINT_FROM;
async function pollMints() {
  const key = String(process.env.ROYALTAP_FOLLOW_KEY || ''); if (key.length < 24 || !db.pool || !enabled()) return;
  const api = String(process.env.ROYALTAP_API || 'https://nft.babayoga.pro/rt').replace(/\/+$/, '');
  try {
    const r = await fetch(`${api}/mints?since=${encodeURIComponent(new Date(mintSince - 120000).toISOString())}`, { headers: { 'x-royaltap-key': key }, signal: AbortSignal.timeout(15000) });
    const j = await r.json(); if (!j || !j.ok || !Array.isArray(j.mints)) return;
    for (const m of j.mints) { const at = Date.parse(m.at); if (!(at >= MINT_FROM)) continue; notifySkinMint({ id: m.id, skin: m.skin, index: m.index, gram: m.gram, tid: m.player, at }); if (at > mintSince) mintSince = at; }
  } catch (e) { console.warn('[tapper-notify] mints', e.message); }
}
if (process.env.TAPPER_STANDALONE !== '1' && process.env.TAPPER_MINT_WATCH !== '0') { const iv = setInterval(() => { pollMints(); }, 60000); if (iv.unref) iv.unref(); }

async function themeOf(tid) {
  try { const r = await db.pool.query('SELECT skin FROM tapper_skins WHERE tid=$1 ORDER BY bought_at DESC LIMIT 1', [tid]); return r.rows[0] ? r.rows[0].skin : 'classic'; } catch { return 'classic'; }
}
function nameOf(tid, fallback) {
  try { const gp = db.getPlayer && db.getPlayer(String(tid)); return (gp && (gp.username || gp.displayName)) || fallback || null; } catch { return fallback || null; }
}
const claim = async (keys, status = 'sending') => (await db.pool.query(`UPDATE tapper_notify_log SET status=$2, tries=tries+1 WHERE key = ANY($1) AND status='pending' RETURNING key`, [keys, status])).rows.map((x) => x.key);
const done = (keys, ok, extra = {}) => db.pool.query(`UPDATE tapper_notify_log SET status=$2, msg_ids=$3, err=$4, sent_at=CASE WHEN $2='sent' THEN now() ELSE sent_at END WHERE key = ANY($1)`, [keys, ok ? 'sent' : (extra.unsure ? 'unsure' : 'failed'), JSON.stringify(extra.ids || null), extra.why || null]);

async function tick() {
  if (busy) return; busy = true;
  try {
    await ensureTable();
    if (!enabled()) return;
    // протухшие
    await db.pool.query(`UPDATE tapper_notify_log SET status='skipped', err='stale' WHERE status='pending' AND created_at < now() - ($1 || ' milliseconds')::interval`, [String(STALE_MS)]);
    // тестовые: только в лог (если не разрешено в тестовый чат)
    const simToChat = process.env.TAPPER_NOTIFY_SIM_TO_CHAT === '1';
    const rows = (await db.pool.query(`SELECT key, kind, payload, sim, EXTRACT(EPOCH FROM (now()-created_at))*1000 AS age FROM tapper_notify_log WHERE status='pending' ORDER BY created_at LIMIT 200`)).rows;
    if (!rows.length) { if (timer && !busy) { /* оставляем цикл: дёшево */ } return; }
    const logOnly = rows.filter((r) => r.sim && !simToChat);
    for (const r of logOnly) { await db.pool.query(`UPDATE tapper_notify_log SET status='logged' WHERE key=$1 AND status='pending'`, [r.key]); console.log('[tapper-notify] (тест, только лог)', r.kind, r.key, JSON.stringify(r.payload)); }
    const live = rows.filter((r) => !(r.sim && !simToChat));
    if (!TOKEN() || !CHATS().length) { if (live.length) console.warn('[tapper-notify] нет STATS_BOT_TOKEN/STATS_CHAT_IDS — ждём'); return; }

    // покупки
    const boosts = live.filter((r) => r.kind === 'boost');
    if (boosts.length >= DIGEST_FROM) {
      for (let i = 0; i < boosts.length; i += DIGEST_MAX_LINES) {
        const chunk = boosts.slice(i, i + DIGEST_MAX_LINES); const keys = await claim(chunk.map((r) => r.key)); if (!keys.length) continue;
        const items = chunk.filter((r) => keys.includes(r.key)).map((r) => ({ p: r.payload, name: nameOf(r.payload.tid, r.payload.username) }));
        const res = await sendToChats(textBoostDigest(items) + '', staticBanner('boost-digest') || await bannerBoost('royal', 'classic'));
        await done(keys, res.ok, res);
      }
    } else {
      for (const r of boosts) {
        const keys = await claim([r.key]); if (!keys.length) continue;
        const p = r.payload; const theme = THEMES[p.theme] ? p.theme : await themeOf(p.tid);
        const res = await sendToChats(textBoost({ ...p, theme }, nameOf(p.tid, p.username)), await bannerBoost(ART[p.offer] || 'royal', theme));
        await done(keys, res.ok, res);
      }
    }
    // 20.12 скины: задним числом - одним списком; новые - по одному, 4+ - списком
    const skins = live.filter((r) => r.kind === 'skin');
    for (const back of [true, false]) {
      const g = skins.filter((r) => !!r.payload.backfill === back); if (!g.length) continue;
      if (back || g.length >= DIGEST_FROM) {
        for (let i = 0; i < g.length; i += DIGEST_MAX_LINES) {
          const chunk = g.slice(i, i + DIGEST_MAX_LINES); const keys = await claim(chunk.map((r) => r.key)); if (!keys.length) continue;
          const ps = chunk.filter((r) => keys.includes(r.key)).map((r) => r.payload).sort((a, b) => a.at - b.at);
          const res = await sendToChats(textSkinDigest(ps, back), await bannerSkin(ps[ps.length - 1].skin));
          await done(keys, res.ok, res);
        }
      } else {
        for (const r of g) { const keys = await claim([r.key]); if (!keys.length) continue; const res = await sendToChats(textSkin(r.payload), await bannerSkin(r.payload.skin)); await done(keys, res.ok, res); }
      }
    }
    // 20.12 минты NFT: по одному, 4+ - списком
    const mints = live.filter((r) => r.kind === 'mint');
    if (mints.length >= DIGEST_FROM) {
      for (let i = 0; i < mints.length; i += DIGEST_MAX_LINES) {
        const chunk = mints.slice(i, i + DIGEST_MAX_LINES); const keys = await claim(chunk.map((r) => r.key)); if (!keys.length) continue;
        const ps = chunk.filter((r) => keys.includes(r.key)).map((r) => r.payload).sort((a, b) => a.at - b.at);
        const res = await sendToChats(textMintDigest(ps), await bannerSkin(ps[ps.length - 1].skin)); await done(keys, res.ok, res);
      }
    } else for (const r of mints) { const keys = await claim([r.key]); if (!keys.length) continue; const res = await sendToChats(textMint(r.payload), await bannerSkin(r.payload.skin)); await done(keys, res.ok, res); }
    // сжигание / выкуп / ликвидность: склейка за окно
    for (const kind of ['burn', 'buyback', 'liquidity']) {
      const g = live.filter((r) => r.kind === kind); if (!g.length) continue;
      const newest = Math.min(...g.map((r) => r.age)), oldest = Math.max(...g.map((r) => r.age));
      if (newest < COALESCE_MS && oldest < 3 * COALESCE_MS) continue;     // ждём, вдруг придут ещё
      const keys = await claim(g.map((r) => r.key)); if (!keys.length) continue;
      const ps = g.filter((r) => keys.includes(r.key)).map((r) => r.payload);
      const sum = (f) => ps.reduce((a, p) => a + (Number(p[f]) || 0), 0);   // каждая монета суммируется отдельно, разные монеты не смешиваем
      const m = { crown: sum('crown'), gram: sum('gram'), source: ps.every((p) => p.source === ps[0].source) ? ps[0].source : 'game', totalBurned: ps.map((p) => p.totalBurned).filter((x) => x > 0).sort((a, b) => b - a)[0] || null };
      const lines = kind === 'burn' ? textBurn(m) : kind === 'buyback' ? textBuyback(m) : textLiquidity(m);
      const shown = ps.slice(0, 5); lines.push('');
      lines.push(shown.map((p, i) => `🔗 ${txLink(p.tx, true)} / ${txLink(p.tx, false)}${ps.length > 1 ? ' #' + (i + 1) : ''}`).join('\n'));
      if (ps.length > 5) lines.push(`<i>…и ещё ${ps.length - 5} (all ${ps.length} events merged)</i>`);
      const res = await sendToChats(lines.join('\n'), staticBanner(kind));
      await done(keys, res.ok, res);
    }
  } finally { busy = false; }
}

// ───────── отслеживание событий в сети (TON, tonapi) ─────────
// TAPPER_NOTIFY_WALLETS — наши кошельки платформы (через запятую). Классификация:
//   JettonBurn нашего CROWN (TAPPER_NOTIFY_CROWN_JETTON, raw 0:...) -> сжигание;
//   JettonSwap «TON -> CROWN» -> выкуп (GRAM = ton_in, CROWN = jetton_out);
//   перевод с нашего кошелька на адреса из TAPPER_NOTIFY_LIQ_ADDRS (пулы/вольты, raw 0:...) без JettonSwap -> ликвидность (GRAM и/или CROWN).
// Первый запуск не публикует старое (baseline), тот же event_id не шлётся дважды (ключ = хэш события).
// Кошелёк K2 CrownLands сюда НЕ добавлять: его сжигания уже шлёт crown-notify.mjs.
const raw = (a) => String((a && (a.address || a)) || '').toLowerCase();
export function classifyEvent(ev, crownJetton, liqAddrs, mine) {
  const out = [];
  const acts = (ev.actions || []).filter((a) => a.status === 'ok');
  const swap = acts.find((a) => a.type === 'JettonSwap' && a.JettonSwap && a.JettonSwap.ton_in && raw(a.JettonSwap.jetton_master_out) === crownJetton);
  for (const a of acts) {
    if (a.type === 'JettonBurn' && raw(a.JettonBurn.jetton) === crownJetton) out.push({ kind: 'burn', crown: Number(a.JettonBurn.amount) / 1e9 });
  }
  if (swap) out.push({ kind: 'buyback', gram: Number(swap.JettonSwap.ton_in) / 1e9, crown: Number(swap.JettonSwap.amount_out) / 1e9 });
  else if (liqAddrs.size) {
    let gram = 0, crown = 0;
    for (const a of acts) {
      if (a.type === 'TonTransfer' && mine.has(raw(a.TonTransfer.sender)) && liqAddrs.has(raw(a.TonTransfer.recipient))) gram += Number(a.TonTransfer.amount) / 1e9;
      if (a.type === 'JettonTransfer' && raw(a.JettonTransfer.jetton) === crownJetton && mine.has(raw(a.JettonTransfer.sender)) && liqAddrs.has(raw(a.JettonTransfer.recipient))) crown += Number(a.JettonTransfer.amount) / 1e9;
    }
    // TON, ушедшие вместе с газом (комиссия 0.1–0.3) — это не ликвидность: считаем только суммы от 1 GRAM или CROWN > 0
    if (gram >= 1 || crown > 0) out.push({ kind: 'liquidity', gram: gram >= 1 ? gram : 0, crown });
  }
  return out;
}
let watching = false;
export function startTapperChainWatch() {
  if (watching) return; watching = true;
  const wallets = (process.env.TAPPER_NOTIFY_WALLETS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const crownJetton = String(process.env.TAPPER_NOTIFY_CROWN_JETTON || '0:<HEX_REDACTED>').toLowerCase();
  const liq = new Set((process.env.TAPPER_NOTIFY_LIQ_ADDRS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
  if (!wallets.length) { console.log('[tapper-notify] отслеживание сети выключено (TAPPER_NOTIFY_WALLETS пуст)'); return; }
  const hdr = process.env.TONAPI_KEY ? { Authorization: 'Bearer ' + process.env.TONAPI_KEY } : {};
  const mine = new Set();
  const poll = async () => {
    try {
      await ensureTable(); if (!enabled()) return;
      const lock = await db.pool.query('SELECT pg_try_advisory_lock(7708131) AS ok'); if (!lock.rows[0].ok) return;
      try {
        const base = baselineMs();
        for (const w of wallets) {
          const j = await (await fetch(`https://tonapi.io/v2/accounts/${encodeURIComponent(w)}/events?limit=20&subject_only=true`, { headers: hdr, signal: AbortSignal.timeout(20000) })).json();
          for (const ev of (j.events || []).reverse()) {
            const at = Number(ev.timestamp) * 1000; if (!(at >= base)) continue;
            mine.add(raw(w)); for (const a of (ev.actions || [])) { const s = a.JettonBurn && a.JettonBurn.owner; if (s) mine.add(raw(s)); }
            for (const e of classifyEvent(ev, crownJetton, liq, mine)) {
              const arg = { tx: ev.event_id, at, ...e, source: e.kind === 'burn' ? 'platform' : undefined };
              if (e.kind === 'burn') notifyCrownBurn(arg); else if (e.kind === 'buyback') notifyCrownBuyback(arg); else notifyLiquidity(arg);
            }
          }
          await sleep(1200);
        }
      } finally { await db.pool.query('SELECT pg_advisory_unlock(7708131)').catch(() => {}); }
    } catch (e) { console.warn('[tapper-notify] watch', e.message); }
  };
  setInterval(poll, 60000).unref?.(); setTimeout(poll, 5000).unref?.();
  console.log('[tapper-notify] отслеживание сети включено:', wallets.length, 'кошелёк(ов)');
}

// ───────── предпросмотр (без отправки): node tapper-notify.js --preview <папка> ─────────
export async function renderPreview(outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const demo = { tid: '1', offer: 'double24h', pay: 'gram', paid: 1.5, gram: 1.5, theme: 'ice' };
  const msgs = {
    boost: { text: textBoost(demo, 'Alexey'), img: await bannerBoost('double', 'ice') },
    boost_crown: { text: textBoost({ ...demo, offer: 'royal24h', pay: 'crown', paid: 2250, gram: 2.5, theme: 'cyber' }, 'Maria_K'), img: await bannerBoost('royal', 'cyber') },
    digest: { text: textBoostDigest([{ p: demo, name: 'Alexey' }, { p: { ...demo, offer: 'tea', paid: 0.5, gram: 0.5 }, name: 'Maria_K' }, { p: { ...demo, offer: 'pass', pay: 'crown', paid: 13500, gram: 15 }, name: 'dimon77' }, { p: { ...demo, offer: 'salute', paid: 0.3, gram: 0.3 }, name: 'Kolya' }]), img: await bannerBoost('royal', 'classic') },
    burn: { text: [...textBurn({ crown: 1234.56, source: 'boosts', totalBurned: 5268272.17 }), '', `🔗 ${txLink('<HEX_REDACTED>', true)} / ${txLink('x', false)}`].join('\n'), img: staticBanner('burn') },
    buyback: { text: [...textBuyback({ crown: 9100, gram: 10 }), '', `🔗 ${txLink('<HEX_REDACTED>', true)} / ${txLink('x', false)}`].join('\n'), img: staticBanner('buyback') },
    liquidity: { text: [...textLiquidity({ gram: 25, crown: 0 }), '', `🔗 ${txLink('<HEX_REDACTED>', true)} / ${txLink('x', false)}`].join('\n'), img: staticBanner('liquidity') },
  };
  let html = '<meta charset="utf-8"><body style="background:#17212b;color:#fff;font:15px Arial;max-width:520px;margin:20px auto">';
  for (const [k, m] of Object.entries(msgs)) {
    if (m.img) fs.writeFileSync(path.join(outDir, k + '.jpg'), m.img);
    html += `<div style="background:#182533;border-radius:12px;margin:18px 0;overflow:hidden">${m.img ? `<img src="${k}.jpg" style="width:100%;display:block">` : ''}<div style="padding:10px 14px;white-space:pre-wrap;line-height:1.4">${m.text.replace(/<a [^>]*>/g, '<span style="color:#6ab3f3">').replace(/<\/a>/g, '</span>')}</div><div style="padding:8px;text-align:center;background:#2b5278">👑 Открыть Royal Tap / Open Royal Tap</div></div>`;
    fs.writeFileSync(path.join(outDir, k + '.txt'), m.text);
  }
  fs.writeFileSync(path.join(outDir, 'index.html'), html);
  return Object.keys(msgs);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]) && process.argv[2] === '--preview') {
  renderPreview(process.argv[3] || '/tmp/tapper-notify-preview').then((k) => { console.log('preview', k.join(',')); process.exit(0); }).catch((e) => { console.error(e); process.exit(1); });
}
export const __test = { tick, classifyEvent };
