// Платные скины главного экрана (задача Олега 2026-12-04).
//
// ЦЕНА (слово Олега 04.12.2026, 2-я редакция): база в TON/GRAM — «Готика» 5 TON; это и минимум
// для любого будущего платного скина (SKIN_MIN_GRAM). Цена в CROWN не хранится: она считается от
// GRAM по курсу хаба в момент выставления счёта и фиксируется в самом счёте.
// Лёд и классика бесплатные (лёд публично обещан бесплатным) — в SKIN_PRICES их нет.
//
// Оплата — через CrownPay (routes/crownpay.js, «вариант А»): счёт хаба Crown Miner (game 'cv'),
// игрок платит с кошелька 5 GRAM или CROWN по курсу, хаб подтверждает оплату вызовом
// /api/crownpay/fulfil, и только тогда grantPaidSkin() записывает скин в owned_skins (ключ
// telegram_id+skin) и журнал skin_purchases (ключ qid — повтор того же счёта ничего не дублирует).
//
// Продажа включается флагом GOTH_SALE=on (env сервиса), по умолчанию off → «Скоро · 5 TON».
// GOTH_SALE_IDS=id1,id2 — продажа только этим id (проба). SKIN_FREE_USERS владеют бесплатно.
// Игроки К1.0 хранятся по Telegram id (req.telegramId из telegramAuth).
import { Router } from 'express';
import db from '../db.js';
import { tapperOwnedSkins, tapperRebought, iceFree } from './tapper.js'; // Royal Tap: скины за очки + бесплатный лёд основателям (релиз 12.12)
import { notifySkinPurchase } from '../tapper-notify.js'; // 20.12: отбивка в чат «куплен скин»
import { applyFollow, noMintSkins } from '../nft-skins-follow.js'; // «скин следует за NFT» (12.12, флаг ROYALTAP_FOLLOW)

// Релиз 12.12 (Олег 09.12): лестница цен в TON — лёд 2 (или 40 млн очков Royal Tap; кто в игре до 12.12 — бесплатно),
// готика 5, кибер 10, зона 20, атлантида 40, берег 80, стамбул 160. Минимум снижен с 5 до 2 ради льда.
export const SKIN_MIN_GRAM = 2;                          // минимум для любого платного скина, TON
export const SKIN_PRICES = { ice: { gram: 2 }, goth: { gram: 5 }, cyber: { gram: 10 }, zone: { gram: 20 }, atlantis: { gram: 40 }, coast: { gram: 80 }, istanbul: { gram: 160 } };
// 16.12.2026 (Олег): разработчики покупают и минтят скины как все игроки — список пуст. Было: [<ADMIN_TG_ID>, 446223925, <ADMIN_TG_ID>]
export const SKIN_FREE_USERS = [];
export const SKIN_BUY_PATH = '/api/city-skins/buy';
const FREE = new Set(SKIN_FREE_USERS.map(String));
// Продажа — ПО СКИНУ (05.12.2026, «Киберпанк»): <ID>_SALE=on (GOTH_SALE, CYBER_SALE, ZONE_SALE, ATLANTIS_SALE, COAST_SALE, ISTANBUL_SALE) или общий список SKIN_SALE=goth,cyber,zone,atlantis,coast,istanbul;
// <ID>_SALE_IDS=id1,id2 — проба только этим id. GOTH_SALE/GOTH_SALE_IDS работают как раньше.
const envList = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);
const SALE_ALL = new Set(envList(process.env.SKIN_SALE).map((s) => s.toLowerCase()));
const SALE_ON = new Set(Object.keys(SKIN_PRICES).filter((id) => SALE_ALL.has(id) || String(process.env[id.toUpperCase() + '_SALE'] || 'off').trim().toLowerCase() === 'on'));
const SALE_IDS = Object.fromEntries(Object.keys(SKIN_PRICES).map((id) => [id, new Set(envList(process.env[id.toUpperCase() + '_SALE_IDS']))]));
console.log(`[city-skins] продажа: ${[...SALE_ON].join(',') || 'нет'}`);

// Цена скина в GRAM (0 — не платный/неизвестный); никогда не ниже SKIN_MIN_GRAM.
export function skinGram(id) {
  const c = SKIN_PRICES[String(id || '')];
  if (!c) return 0;
  return Math.max(SKIN_MIN_GRAM, Number(c.gram) || 0);
}

// Курс CROWN за 1 GRAM — источник регистрирует routes/crownpay.js (кэш хаба 60 с).
let rateFn = null;
export function setSkinRateSource(fn) { rateFn = fn; }
async function crownPerGram() { try { return rateFn ? Number(await rateFn()) || 0 : 0; } catch { return 0; } }

// Продажа скина открыта этому игроку: флаг скина + ключ CrownPay (без ключа счёт не выставить).
// Без skin — открыта ли продажа хотя бы одного скина (путь скина в окне CrownPay).
export function skinSaleOpen(tid, skin) {
  if (!process.env.CROWNPAY_KEY) return false;
  const ids = skin === undefined ? Object.keys(SKIN_PRICES) : [String(skin || '')];
  return ids.some((id) => SKIN_PRICES[id] && (SALE_ON.has(id) || (SALE_IDS[id] && SALE_IDS[id].has(String(tid || '')))));
}
export function skinsOnSale(tid) { return Object.keys(SKIN_PRICES).filter((id) => skinSaleOpen(tid, id)); }

// ── Таблицы (миграция без DROP) ──
const SQL = `
CREATE TABLE IF NOT EXISTS owned_skins (
  telegram_id TEXT NOT NULL,
  skin TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'crownpay',
  qid TEXT,
  crown NUMERIC,
  gram NUMERIC,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (telegram_id, skin)
);
CREATE TABLE IF NOT EXISTS skin_purchases (
  qid TEXT PRIMARY KEY,
  telegram_id TEXT NOT NULL,
  skin TEXT NOT NULL,
  gram NUMERIC,
  crown NUMERIC,
  pay_in TEXT,
  paid NUMERIC,
  result TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS skin_purchases_tid ON skin_purchases (telegram_id);
CREATE TABLE IF NOT EXISTS tapper_skin_rebuy (
  tid TEXT NOT NULL, skin TEXT NOT NULL, price BIGINT NOT NULL DEFAULT 0, bought_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tid, skin)
);
`;
let ready = null;
function ensureTables() {
  if (!db.pool) return Promise.reject(new Error('db_not_ready'));
  if (!ready) ready = db.pool.query(SQL).then(() => { console.log('[city-skins] таблицы owned_skins/skin_purchases готовы'); }).catch((e) => { ready = null; throw e; });
  return ready;
}
setTimeout(() => { ensureTables().catch((e) => console.error('[city-skins] миграция', e.message)); }, 5000);

// Куплено/натапано в игре (без учёта NFT).
export async function boughtCitySkins(tid) {
  tid = String(tid || '');
  if (!tid) return [];
  if (FREE.has(tid)) return Object.keys(SKIN_PRICES);
  await ensureTables();
  const r = await db.pool.query('SELECT skin FROM owned_skins WHERE telegram_id = $1', [tid]);
  const tap = await tapperOwnedSkins(tid).catch(() => []);            // купленные за очки Royal Tap
  const own = new Set([...r.rows.map((x) => x.skin), ...tap]);
  if (iceFree(tid)) own.add('ice');                                    // «основатели» (в игре до 12.12)
  return [...own].filter((id) => SKIN_PRICES[id]);
}

// Владение с учётом NFT: { base, owned, paused, tokenized, holds, follow, unknown }.
export async function citySkinState(tid) {
  tid = String(tid || '');
  const base = await boughtCitySkins(tid);
  if (!tid) return { base, owned: base, paused: [], tokenized: [], holds: [], follow: false };
  const rebought = FREE.has(tid) ? [] : await tapperRebought(tid).catch(() => []);
  return { base, ...(await applyFollow(tid, base, { isTest: FREE.has(tid), rebought })) };
}
export async function ownedCitySkins(tid) {
  return (await citySkinState(tid)).owned.filter((id) => SKIN_PRICES[id]);
}

// Запись покупки после ПОДТВЕРЖДЁННОЙ оплаты (зовёт /api/crownpay/fulfil по ключу хаба)
// или сразу при покупке за GRAM со внутреннего баланса (source='gram', 13.12.2026).
// result: granted | already_owned (скин уже был) | dup_qid (этот счёт уже записан раньше).
export async function grantPaidSkin({ qid, tid, skin, gram, crown, payIn, paid, rebuy = false, source = 'crownpay' }) {
  tid = String(tid); qid = String(qid);
  if (!SKIN_PRICES[skin]) throw new Error('unknown_skin');
  await ensureTables();
  // покупка заново после продажи своего NFT: право на скин теперь в игре, а не в NFT
  const again = rebuy || (await citySkinState(tid)).tokenized.includes(skin);
  const c = await db.pool.connect();
  try {
    await c.query('BEGIN');
    const ins = await c.query(
      `INSERT INTO skin_purchases (qid, telegram_id, skin, gram, crown, pay_in, paid, result)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending') ON CONFLICT (qid) DO NOTHING RETURNING qid`,
      [qid, tid, skin, Number(gram) || 0, Number(crown) || 0, String(payIn || ''), Number(paid) || 0]);
    if (!ins.rowCount) {
      await c.query('ROLLBACK');
      const prev = (await db.pool.query('SELECT result FROM skin_purchases WHERE qid = $1', [qid])).rows[0];
      return { result: 'dup_qid', prev: prev && prev.result, owned: await ownedCitySkins(tid) };
    }
    const own = await c.query(
      `INSERT INTO owned_skins (telegram_id, skin, source, qid, crown, gram) VALUES ($1, $2, $6, $3, $4, $5)
       ON CONFLICT (telegram_id, skin) DO NOTHING RETURNING skin`,
      [tid, skin, qid, Number(crown) || 0, Number(gram) || 0, source]);
    let result = own.rowCount ? 'granted' : 'already_owned';
    if (again) {
      const reb = await c.query('INSERT INTO tapper_skin_rebuy (tid, skin, price) VALUES ($1, $2, 0) ON CONFLICT (tid, skin) DO NOTHING RETURNING skin', [tid, skin]);
      if (reb.rowCount) result = 'granted';
    }
    await c.query('UPDATE skin_purchases SET result = $2 WHERE qid = $1', [qid, result]);
    await c.query('COMMIT');
    if (result === 'granted') notifySkinPurchase({ key: 'skin:' + qid, tid, skin, pay: payIn === 'crown' ? 'crown' : 'gram', paid: Number(paid) || 0, gram: Number(gram) || 0 });
    return { result, owned: await ownedCitySkins(tid) };
  } catch (e) {
    try { await c.query('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  } finally { c.release(); }
}

// Цены для клиента: { goth: { gram: 5, crown: ≈N по текущему курсу } } (crown 0 — курса нет).
async function pricesForClient() {
  const rate = await crownPerGram();
  const out = {};
  for (const id of Object.keys(SKIN_PRICES)) { const g = skinGram(id); out[id] = { gram: g, crown: rate > 0 ? Math.max(1, Math.round(g * rate)) : 0 }; }
  return out;
}

const router = Router();

router.get('/owned', async (req, res) => {
  const tid = String(req.telegramId || '');
  if (!tid) return res.status(401).json({ ok: false, error: 'no_auth' });
  try {
    const st = await citySkinState(tid);
    res.json({ ok: true, owned: st.owned.filter((id) => SKIN_PRICES[id]), paused: st.paused, nomint: noMintSkins(st, st.base), prices: await pricesForClient(), currency: 'TON', sale: skinSaleOpen(tid), saleSkins: skinsOnSale(tid) });
  } catch (e) { console.error('[city-skins] owned', e.message); res.status(500).json({ ok: false, error: 'db' }); }
});

// Прямой вызов (не через окно CrownPay) скин НЕ выдаёт: выдача только после оплаты в /api/crownpay/fulfil.
router.post('/buy', async (req, res) => {
  const tid = String(req.telegramId || '');
  if (!tid) return res.status(401).json({ ok: false, error: 'no_auth' });
  const id = String((req.body && req.body.skin) || '');
  if (!SKIN_PRICES[id]) return res.status(400).json({ ok: false, error: 'unknown_skin' });
  try {
    const owned = await ownedCitySkins(tid);
    if (owned.includes(id)) return res.json({ ok: true, owned, charged: 0 });
    if (!skinSaleOpen(tid, id)) return res.status(503).json({ ok: false, error: 'skin_sale_soon' });
    res.status(402).json({ ok: false, error: 'pay_via_crownpay', price: skinGram(id), currency: 'TON' });
  } catch (e) { console.error('[city-skins] buy', e.message); res.status(500).json({ ok: false, error: 'db' }); }
});

// Покупка скина за GRAM с внутреннего баланса (слово Олега 13.12.2026): списываем GRAM
// с баланса игрока (player.tons), скин выдаём сразу, без кошелька/CrownPay. CROWN остаётся
// через CrownPay (кошелёк). Этот путь НЕ в списке CrownPay — идёт напрямую, без окна.
router.post('/buy-gram', async (req, res) => {
  const tid = String(req.telegramId || '');
  if (!tid) return res.status(401).json({ ok: false, error: 'no_auth' });
  const id = String((req.body && req.body.skin) || '');
  if (!SKIN_PRICES[id]) return res.status(400).json({ ok: false, error: 'unknown_skin' });
  try {
    const owned = await ownedCitySkins(tid);
    if (owned.includes(id)) return res.json({ ok: true, owned, charged: 0 });
    if (!skinSaleOpen(tid, id)) return res.status(503).json({ ok: false, error: 'skin_sale_soon' });
    const st = await citySkinState(tid);
    if (st.paused.includes(id)) return res.status(409).json({ ok: false, error: 'on_sale' });
    const need = skinGram(id);
    const player = db.getPlayer(tid);
    const tons = Number(player && player.tons) || 0;
    if (tons < need) return res.status(402).json({ ok: false, error: 'not_enough_ton', need, have: tons });
    const qid = `g${tid}-${id}-${Date.now()}`;
    const g = await grantPaidSkin({ qid, tid, skin: id, gram: need, crown: 0, payIn: 'gram', paid: need, rebuy: st.tokenized.includes(id), source: 'gram' });
    if (g.result === 'granted') db.updatePlayer(tid, { tons: +(tons - need).toFixed(4) });
    console.log(`[city-skins] ✅ ${tid} купил скин ${id} за ${need} GRAM со внутреннего баланса: ${g.result}`);
    res.json({ ok: true, skin: id, result: g.result, owned: g.owned, charged: g.result === 'granted' ? need : 0 });
  } catch (e) { console.error('[city-skins] buy-gram', e.message); res.status(500).json({ ok: false, error: 'db' }); }
});

export default router;
