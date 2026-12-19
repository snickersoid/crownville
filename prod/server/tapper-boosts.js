// Платные бусты Royal Tap (задача владельца 12.12.2026; схема и цены утверждены им 12.12).
// ВСЁ, что можно менять без пересборки, лежит в одном конфиге: server/data/tapper-boosts.json
// (цена в GRAM, срок, сила, вкл/выкл; читается заново при каждом запросе, если файл изменился).
//
// Деньги (слова владельца 12.12):
//   оплата GRAM : 50% команде, 25% на выкуп CROWN, 25% на сжигание;
//   оплата CROWN: 25% сжигается, 75% в казну (отдельный учёт);
//   когда фонды выкупа и сжигания GRAM вместе набирают 10 GRAM — ОДНА покупка CROWN, половина купленного
//   сжигается, половина остаётся на отдельном учёте (куда её направить — решит владелец).
// Всё считается в нано (BigInt), сумма долей всегда равна оплате. Журнал — цепочка хэшей.
// ВАЖНО (двойное деление): хаб CrownPay сам сжигает 50% CROWN каждой оплаты и копит GRAM на выкуп. Для счетов
// kind=tapper-boost хабу нужна правка «не делить» (docs/tapper-boosts-hub.patch) — до неё продажа на проде выключена (sale.on=false).
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Router } from 'express';
import { notifyBoostPurchase } from './tapper-notify.js'; // отбивка в игровой чат о покупке (после выдачи, вне транзакции; ошибки Telegram выдаче не мешают)

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const CONFIG_FILE = process.env.TAPPER_BOOSTS_FILE || path.join(__dirname, 'data/tapper-boosts.json');
const H = 3600e3;

// ── Конфиг ──
export const DEFAULT_CONFIG = {
  sale: { on: false, ids: [] },                  // on: продажа открыта всем; ids: пробная продажа только этим tid (до открытия)
  payGram: true, payCrown: true,
  maxPaidMult: 2.5,                              // потолок множителя очков за тапы от платных бустов (ракета отдельно)
  doubleMult: 2, passTapBonus: 0.25,             // «двойной удар» ×2; сезонный пропуск +25% (складывается: 1 + 1 + 0.25, не выше потолка)
  nightHours: 8, stockCap: 10000, maxQty: 1000, starterLevel: 5,   // 12.12 (Дрон): штучные бусты можно брать пачками (до maxQty штук за платёж), потолок запаса поднят
  rate: { maxAgeSec: 600, quoteTtlSec: 1800, graceSec: 600, moveTolerance: 0.01, underpayTolerance: 0.015 },
  split: { gram: { team: 50, buyback: 25, burn: 25 }, crown: { burn: 25, treasury: 75 } },
  buyback: { thresholdGram: 10, maxSlipPct: 3, owner: '<ADMIN_TG_ID>' },
  pass: { dailyFill: 2, dailyRockets: 2 },
  offers: {
    double1h:   { art: 'double',  gram: 0.3, on: true, effects: { double: { hours: 1 } } },
    double24h:  { art: 'double',  gram: 1.5, on: true, effects: { double: { hours: 24 } } },
    double7d:   { art: 'double',  gram: 10,  on: true, effects: { double: { hours: 168 } } },
    tea:        { art: 'tea',     gram: 0.5, on: true, multi: true, effects: { fill: 5 } },
    salute:     { art: 'salute',  gram: 0.3, on: true, multi: true, effects: { rockets: 5 } },
    shield24h:  { art: 'shield',  gram: 0.5, on: true, effects: { shield: { hours: 24 } } },
    night7d:    { art: 'night',   gram: 2,   on: true, effects: { night: { hours: 168 } } },
    starter:    { art: 'starter', gram: 1,   on: true, effects: { starter: true } },
    royal24h:   { art: 'royal',   gram: 2.5, on: true, effects: { double: { hours: 24 }, shield: { hours: 24 }, fill: 5, rockets: 5 } },
    pass:       { art: 'pass',    gram: 15,  on: true, effects: { pass: true } },
  },
};
let cfgCache = { mtime: -1, at: 0, cfg: null };
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
function merge(a, b) {
  if (!isObj(a) || !isObj(b)) return b === undefined ? a : b;
  const o = { ...a };
  for (const k of Object.keys(b)) o[k] = isObj(a[k]) && isObj(b[k]) ? merge(a[k], b[k]) : b[k];
  return o;
}
export function resetConfigCache() { cfgCache = { mtime: -1, at: 0, cfg: null }; }
export function getConfig() {
  const now = Date.now();
  if (cfgCache.cfg && now - cfgCache.at < 2000) return cfgCache.cfg;
  let file = {}, mt = 0;
  try { const st = fs.statSync(CONFIG_FILE); mt = st.mtimeMs; if (mt === cfgCache.mtime && cfgCache.cfg) { cfgCache.at = now; return cfgCache.cfg; } file = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') console.error('[boosts] конфиг не читается, беру прежний/умолчания:', e.message); if (cfgCache.cfg && e.code !== 'ENOENT') { cfgCache.at = now; return cfgCache.cfg; } }
  const cfg = merge(DEFAULT_CONFIG, file);
  const sg = cfg.split.gram, sc = cfg.split.crown;
  if (sg.team + sg.buyback + sg.burn !== 100 || sc.burn + sc.treasury !== 100) { console.error('[boosts] доли не дают 100% — беру умолчания'); cfg.split = DEFAULT_CONFIG.split; }
  cfgCache = { mtime: mt, at: now, cfg };
  return cfg;
}
export function saleOpen(cfg, tid) { return !!(cfg.sale && (cfg.sale.on || (Array.isArray(cfg.sale.ids) && cfg.sale.ids.map(String).includes(String(tid))))); }

// ── Нано-арифметика (без потерь на округлении) ──
export const NANO = 1_000_000_000n;
export function toNano(x) {
  if (typeof x === 'bigint') return x;
  const n = Number(x);
  if (!Number.isFinite(n) || n < 0) throw new Error('bad_amount');
  const [i, f = ''] = n.toFixed(9).split('.');
  return BigInt(i) * NANO + BigInt(f.padEnd(9, '0'));
}
export const fromNano = (b) => { b = BigInt(b); const i = b / NANO, f = (b % NANO).toString().padStart(9, '0').replace(/0+$/, ''); return f ? `${i}.${f}` : `${i}`; };
export const nanoToNum = (b) => Number(BigInt(b)) / 1e9;
export function splitGram(nano, cfg = getConfig()) {
  nano = BigInt(nano); const s = cfg.split.gram;
  const team = nano * BigInt(s.team) / 100n, buyback = nano * BigInt(s.buyback) / 100n;
  return { team, buyback, burn: nano - team - buyback };         // остаток от округления уходит в сжигание: сумма долей = оплата
}
export function splitCrown(nano, cfg = getConfig()) {
  nano = BigInt(nano); const burn = nano * BigInt(cfg.split.crown.burn) / 100n;
  return { burn, treasury: nano - burn };
}

// ── Состояние бустов игрока (p.boosts, JSONB) ──
export const boostsOf = (p) => { if (!p.boosts || typeof p.boosts !== 'object') p.boosts = {}; return p.boosts; };
export const isOn = (p, k, now = Date.now()) => { const b = p.boosts && p.boosts[k]; return !!b && Number(b.until) > now; };
export function payMult(p, cfg = getConfig(), now = Date.now()) {
  let m = 1;
  if (isOn(p, 'double', now)) m += cfg.doubleMult - 1;
  if (isOn(p, 'pass', now)) m += cfg.passTapBonus;
  return Math.min(cfg.maxPaidMult, m);
}
export const nightOn = (p, now = Date.now()) => isOn(p, 'night', now) || isOn(p, 'pass', now);
export const botHoursFor = (p, base, cfg = getConfig(), now = Date.now()) => (nightOn(p, now) ? Math.max(base, cfg.nightHours) : base);
export const stockOf = (p, k) => Math.max(0, Math.floor(Number(p.boosts && p.boosts[k]) || 0));
export function stockTake(p, k) { const b = boostsOf(p); if (stockOf(p, k) <= 0) return false; b[k] = stockOf(p, k) - 1; return true; }
// Пропуск: каждый новый день +N запасов и +N ракет (один раз в сутки по Москве)
export function passDaily(p, dayKey, cfg = getConfig(), now = Date.now()) {
  if (!isOn(p, 'pass', now)) return false;
  const b = boostsOf(p);
  if (b.pass.day === dayKey) return false;
  b.pass = { ...b.pass, day: dayKey };
  b.fill = Math.min(cfg.stockCap, stockOf(p, 'fill') + cfg.pass.dailyFill);
  b.rockets = Math.min(cfg.stockCap, stockOf(p, 'rockets') + cfg.pass.dailyRockets);
  return true;
}
export function activeView(p, cfg = getConfig(), now = Date.now()) {
  const left = (k) => (isOn(p, k, now) ? Math.max(0, Number(p.boosts[k].until) - now) : 0);
  return { doubleMs: left('double'), shieldMs: left('shield'), nightMs: left('night'), passMs: left('pass'), fill: stockOf(p, 'fill'), rockets: stockOf(p, 'rockets'), starter: !!(p.boosts && p.boosts.starter), payMult: payMult(p, cfg, now), nightOn: nightOn(p, now) };
}

// ── Можно ли продать / выдать ──
// Сколько штук можно взять за раз: не больше maxQty и чтобы запас не вышел за потолок
export function maxQtyFor(offer, p, cfg) {
  if (!offer || !offer.multi) return 1;
  const e = offer.effects || {}; let mx = Number(cfg.maxQty) || 1000;
  if (e.fill) mx = Math.min(mx, Math.floor((cfg.stockCap - stockOf(p, 'fill')) / e.fill));
  if (e.rockets) mx = Math.min(mx, Math.floor((cfg.stockCap - stockOf(p, 'rockets')) / e.rockets));
  return Math.max(0, mx);
}
export function evaluate(offer, p, now, cfg, seasonEndMs, { confirm = false, qty = 1 } = {}) {
  if (!offer || offer.on === false) return { ok: false, error: 'unknown_offer' };
  if (!Number.isInteger(qty) || qty < 1 || qty > (Number(cfg.maxQty) || 1000)) return { ok: false, error: 'bad_qty' };
  if (qty > 1 && !offer.multi) return { ok: false, error: 'qty_not_allowed' };
  if (now >= seasonEndMs) return { ok: false, error: 'season_over' };
  const e = offer.effects || {}, b = (p.boosts && typeof p.boosts === 'object') ? p.boosts : {};
  if (e.starter) {
    if (b.starter) return { ok: false, error: 'starter_used' };
    if (p.has_bot && p.lvl_tap >= cfg.starterLevel && p.lvl_cap >= cfg.starterLevel) return { ok: false, error: 'nothing_to_give' };
  }
  if (e.pass && isOn(p, 'pass', now)) return { ok: false, error: 'already_active' };
  if (e.night && isOn(p, 'pass', now)) return { ok: false, error: 'pass_covers_night' }; // 13.12: пропуск уже даёт 8 часов слуги, «Ночной слуга» поверх ничего не добавит
  let warn = null;
  for (const k of ['double', 'shield', 'night']) {
    if (!e[k]) continue;
    const cur = Math.max(now, Number(b[k] && b[k].until) || 0);
    if (cur >= seasonEndMs) return { ok: false, error: 'already_active' };
    const nu = cur + e[k].hours * H;
    if (nu > seasonEndMs) warn = { code: 'exceeds_season', until: seasonEndMs, lostHours: Math.ceil((nu - seasonEndMs) / H) };
  }
  if (e.pass && !(seasonEndMs > now)) return { ok: false, error: 'season_over' };
  if (e.fill && stockOf(p, 'fill') + e.fill * qty > cfg.stockCap) return { ok: false, error: 'stock_full', max: maxQtyFor(offer, p, cfg) };
  if (e.rockets && stockOf(p, 'rockets') + e.rockets * qty > cfg.stockCap) return { ok: false, error: 'stock_full', max: maxQtyFor(offer, p, cfg) };
  if (warn && !confirm) return { ok: false, error: 'season_warning', warn };
  return { ok: true, warn };
}
// Выдача: меняет p (внутри транзакции игрока). Срок не складывается в силу, а продлевается; не дальше конца сезона.
export function applyOffer(offer, p, now, cfg, seasonEndMs, dayKey, qty = 1) {
  const b = boostsOf(p), e = offer.effects || {}, out = {};
  for (const k of ['double', 'shield', 'night']) {
    if (!e[k]) continue;
    const cur = Math.max(now, Number(b[k] && b[k].until) || 0);
    b[k] = { until: Math.min(seasonEndMs, cur + e[k].hours * H) };
    out[k] = b[k].until;
  }
  if (e.fill) { b.fill = Math.min(cfg.stockCap, stockOf(p, 'fill') + e.fill * qty); out.fill = e.fill * qty; }
  if (e.rockets) { b.rockets = Math.min(cfg.stockCap, stockOf(p, 'rockets') + e.rockets * qty); out.rockets = e.rockets * qty; }
  if (e.starter) {
    if (!p.has_bot) { p.has_bot = true; p.bot_at = new Date(now); out.bot = true; }
    p.lvl_tap = Math.max(p.lvl_tap, cfg.starterLevel); p.lvl_cap = Math.max(p.lvl_cap, cfg.starterLevel);
    b.starter = true; out.starter = true;
  }
  // 13.12 (слово владельца): пропуск и «Ночной слуга» включают слугу, если его не было; после конца срока слуга остаётся с обычными часами
  if ((e.pass || e.night) && !p.has_bot) { p.has_bot = true; p.bot_at = new Date(now); out.bot = true; }
  if (e.pass) { b.pass = { until: seasonEndMs, day: '' }; passDaily(p, dayKey, cfg, now); out.pass = seasonEndMs; }
  return out;
}

// ── Курс CROWN за 1 GRAM из хаба (тот же источник, что у скинов) ──
export function createRate({ hub, fetchFn = fetch, nowFn = Date.now }) {
  let c = { crownPerGram: 0, ts: 0, got: 0 };
  return async function getRate(force = false) {
    const cfg = getConfig();
    if (!force && nowFn() - c.got < 30000 && c.crownPerGram > 0) return view();
    try {
      const r = await fetchFn(hub + '/api/crownpay/rate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(8000) });
      const j = await r.json();
      if (j && j.ok && Number(j.crownPerGram) > 0) { let ts = Number(j.ts) || nowFn(); if (ts < 1e12) ts *= 1000; c = { crownPerGram: Number(j.crownPerGram), ts, got: nowFn() }; }
    } catch (e) { console.warn('[boosts] курс:', e.message); }
    return view();
    function view() { const fresh = c.crownPerGram > 0 && nowFn() - c.ts <= cfg.rate.maxAgeSec * 1000; return { crownPerGram: fresh ? c.crownPerGram : 0, stale: !fresh, ts: c.ts }; }
  };
}
export const crownFor = (gram, rate) => Math.max(1, Math.round(Number(gram) * Number(rate)));

// ── Таблицы ──
const SQL = `
CREATE TABLE IF NOT EXISTS tapper_boost_orders (
  qid TEXT PRIMARY KEY, tid TEXT NOT NULL, offer TEXT NOT NULL, pay TEXT NOT NULL, wallet TEXT NOT NULL DEFAULT '',
  gram_nano BIGINT NOT NULL, crown_nano BIGINT NOT NULL DEFAULT 0, rate NUMERIC, sim BOOLEAN NOT NULL DEFAULT false,
  confirm BOOLEAN NOT NULL DEFAULT false, theme TEXT, status TEXT NOT NULL DEFAULT 'quoted', result JSONB,
  hub JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), expires_at TIMESTAMPTZ NOT NULL, granted_at TIMESTAMPTZ
);
ALTER TABLE tapper_boost_orders ADD COLUMN IF NOT EXISTS theme TEXT;
ALTER TABLE tapper_boost_orders ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;
ALTER TABLE tapper_boost_orders ADD COLUMN IF NOT EXISTS qty INT NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS tapper_boost_orders_tid ON tapper_boost_orders (tid, created_at DESC);
CREATE TABLE IF NOT EXISTS tapper_boost_ledger (
  id BIGSERIAL PRIMARY KEY, qid TEXT NOT NULL UNIQUE, tid TEXT NOT NULL, offer TEXT NOT NULL, pay TEXT NOT NULL,
  amount_nano NUMERIC(40,0) NOT NULL, team_nano NUMERIC(40,0) NOT NULL DEFAULT 0, buyback_nano NUMERIC(40,0) NOT NULL DEFAULT 0,
  burn_nano NUMERIC(40,0) NOT NULL DEFAULT 0, treasury_nano NUMERIC(40,0) NOT NULL DEFAULT 0, sim BOOLEAN NOT NULL DEFAULT false,
  note TEXT, at TIMESTAMPTZ NOT NULL DEFAULT now(), prev_hash TEXT NOT NULL, hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tapper_boost_funds (k TEXT PRIMARY KEY, v NUMERIC(40,0) NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS tapper_boost_buybacks (
  id BIGSERIAL PRIMARY KEY, idem TEXT NOT NULL UNIQUE, status TEXT NOT NULL, dry BOOLEAN NOT NULL DEFAULT true,
  spend_gram_nano NUMERIC(40,0) NOT NULL, rate NUMERIC, crown_bought_nano NUMERIC(40,0), burned_nano NUMERIC(40,0), held_nano NUMERIC(40,0),
  tx TEXT, at TIMESTAMPTZ NOT NULL DEFAULT now(), prev_hash TEXT NOT NULL, hash TEXT NOT NULL
);
`;
const FUND_KEYS = ['gram_in', 'gram_team', 'gram_buyback_pool', 'gram_burn_pool', 'crown_in', 'crown_burn_pending', 'crown_burned_onchain', 'crown_treasury', 'crown_bought_total', 'crown_burned_from_buyback', 'crown_held_from_buyback', 'gram_spent_buyback'];
let tablesP = null;
export function ensureBoostTables(pool) {
  if (!tablesP) tablesP = pool.query(SQL).then(() => Promise.all(FUND_KEYS.map((k) => pool.query('INSERT INTO tapper_boost_funds (k) VALUES ($1) ON CONFLICT DO NOTHING', [k])))).catch((e) => { tablesP = null; throw e; });
  return tablesP;
}
export const resetBoostTablesCache = () => { tablesP = null; };
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
async function fundAdd(client, k, v) { if (BigInt(v) !== 0n) await client.query('UPDATE tapper_boost_funds SET v = v + $2::numeric WHERE k=$1', [k, String(v)]); }
export async function fundsOf(poolOrClient) {
  const r = await poolOrClient.query('SELECT k, v::text FROM tapper_boost_funds');
  const o = {}; for (const x of r.rows) o[x.k] = BigInt(x.v); return o;
}

// Запись оплаты в журнал и деление (в транзакции клиента). Один счёт — одна запись (UNIQUE qid).
export async function recordPayment(client, { qid, tid, offer, pay, amountNano, sim = false, note = null, burnDoneNano = 0n }, cfg = getConfig()) {
  amountNano = BigInt(amountNano);
  const sp = pay === 'crown' ? splitCrown(amountNano, cfg) : splitGram(amountNano, cfg);
  const row = pay === 'crown'
    ? { team: 0n, buyback: 0n, burn: sp.burn, treasury: sp.treasury }
    : { team: sp.team, buyback: sp.buyback, burn: sp.burn, treasury: 0n };
  if (row.team + row.buyback + row.burn + row.treasury !== amountNano) throw new Error('split_sum_mismatch');
  await client.query('SELECT pg_advisory_xact_lock(7708121)');
  const dup = await client.query('SELECT 1 FROM tapper_boost_ledger WHERE qid=$1', [qid]);
  if (dup.rowCount) return { dup: true };
  const last = (await client.query('SELECT hash FROM tapper_boost_ledger ORDER BY id DESC LIMIT 1')).rows[0];
  const prev = last ? last.hash : 'genesis';
  const at = new Date().toISOString();
  const hash = sha([prev, qid, tid, offer, pay, amountNano, row.team, row.buyback, row.burn, row.treasury, at].join('|'));
  await client.query(
    `INSERT INTO tapper_boost_ledger (qid, tid, offer, pay, amount_nano, team_nano, buyback_nano, burn_nano, treasury_nano, sim, note, at, prev_hash, hash)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [qid, tid, offer, pay, String(amountNano), String(row.team), String(row.buyback), String(row.burn), String(row.treasury), sim, note, at, prev, hash]);
  if (pay === 'crown') {
    // хаб CrownPay сжёг долю ончейн сам (целые CROWN): помечаем выполненной, остаток (дробная часть/неудача) ждёт в учёте; второй раз не жжём
    let done = BigInt(burnDoneNano || 0); if (done > row.burn) done = row.burn;
    await fundAdd(client, 'crown_in', amountNano); await fundAdd(client, 'crown_burn_pending', row.burn - done); await fundAdd(client, 'crown_burned_onchain', done); await fundAdd(client, 'crown_treasury', row.treasury);
  } else {
    await fundAdd(client, 'gram_in', amountNano); await fundAdd(client, 'gram_team', row.team);
    await fundAdd(client, 'gram_buyback_pool', row.buyback); await fundAdd(client, 'gram_burn_pool', row.burn);
  }
  return { dup: false, split: row, hash };
}

// ── Выкуп: при ≥ порога (10 GRAM) в фондах выкупа и сжигания — одна покупка CROWN ──
// Реальная покупка (кошелёк платформы) — только если задан executor И включён флаг BOOSTS_BUYBACK_REAL=1; иначе сухой прогон.
let buyingNow = false;
let notifiedReady = false;
export async function maybeBuyback(pool, { getRate, notify, executor = null, real = process.env.BOOSTS_BUYBACK_REAL === '1', dry = process.env.BOOSTS_DRY_RUN === '1' } = {}) {
  const cfg = getConfig();
  if (buyingNow) return { skipped: 'busy' };
  buyingNow = true;
  const client = await pool.connect();
  let run = null;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(7708122)');
    const f = await fundsOf(client);
    const spend = (f.gram_buyback_pool || 0n) + (f.gram_burn_pool || 0n);
    const threshold = toNano(cfg.buyback.thresholdGram);
    if (spend < threshold) { await client.query('ROLLBACK'); return { skipped: 'below', spend }; }
    if (real && !executor) { await client.query('ROLLBACK'); return { skipped: 'no_executor', spend }; }
    if (!real && !dry) {   // покупка не включена и это не стейдж: фонды копятся, ничего не списываем
      await client.query('ROLLBACK');
      // Выкуп и сжигание делает хаб CrownPay (89) сразу при оплате; здесь только учёт, владельца не беспокоим (12.12.2026).
      return { skipped: 'not_enabled', spend };
    }
    const rateInfo = await getRate();
    if (!(rateInfo.crownPerGram > 0)) { await client.query('ROLLBACK'); return { skipped: 'no_rate', spend }; }
    const lastLedger = (await client.query('SELECT COALESCE(max(id),0)::text AS m FROM tapper_boost_ledger')).rows[0].m;
    const idem = sha(`bb|${lastLedger}|${spend}`);
    const exists = await client.query('SELECT 1 FROM tapper_boost_buybacks WHERE idem=$1', [idem]);
    if (exists.rowCount) { await client.query('ROLLBACK'); return { skipped: 'idem' }; }
    const rateScaled = BigInt(Math.round(rateInfo.crownPerGram * 1e9));
    const expected = spend * rateScaled / NANO;                    // CROWN в нано ожидаемо
    const minOut = expected * BigInt(100 - cfg.buyback.maxSlipPct) / 100n;
    let got = expected, tx = null, status = 'done_dry';
    if (real) {
      const r = await executor({ spendGramNano: spend, minCrownNano: minOut, rate: rateInfo.crownPerGram });
      if (!r || !r.ok) { await client.query('ROLLBACK'); return { skipped: 'executor_failed', error: r && r.error }; }
      got = BigInt(r.crownNano); tx = r.tx || null; status = 'done';
      if (got < minOut) { await client.query('ROLLBACK'); return { skipped: 'slippage', got, minOut }; }
    }
    const burned = got / 2n, held = got - burned;
    const prev = (await client.query('SELECT hash FROM tapper_boost_buybacks ORDER BY id DESC LIMIT 1')).rows[0];
    const prevHash = prev ? prev.hash : 'genesis';
    const at = new Date().toISOString();
    const hash = sha([prevHash, idem, spend, got, burned, held, status, at].join('|'));
    await client.query(
      `INSERT INTO tapper_boost_buybacks (idem, status, dry, spend_gram_nano, rate, crown_bought_nano, burned_nano, held_nano, tx, at, prev_hash, hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [idem, status, !real, String(spend), rateInfo.crownPerGram, String(got), String(burned), String(held), tx, at, prevHash, hash]);
    await fundAdd(client, 'gram_buyback_pool', -(f.gram_buyback_pool || 0n)); await fundAdd(client, 'gram_burn_pool', -(f.gram_burn_pool || 0n));
    await fundAdd(client, 'gram_spent_buyback', spend); await fundAdd(client, 'crown_bought_total', got);
    await fundAdd(client, 'crown_burned_from_buyback', burned); await fundAdd(client, 'crown_held_from_buyback', held);
    await client.query('COMMIT');
    run = { status, spend, got, burned, held, hash, dry: !real };
  } catch (e) { try { await client.query('ROLLBACK'); } catch { /* */ } console.error('[boosts] выкуп:', e.message); return { skipped: 'error', error: e.message };
  } finally { client.release(); buyingNow = false; }
  if (notify && run) {
    const t = `${run.dry ? 'СУХОЙ ПРОГОН. ' : ''}Royal Tap бусты: выкуп CROWN на ${fromNano(run.spend)} GRAM -> ${fromNano(run.got)} CROWN; сожжено ${fromNano(run.burned)}, остаётся на учёте ${fromNano(run.held)} (куда направить — решит владелец). Хэш ${run.hash.slice(0, 12)}`;
    try { await notify(getConfig().buyback.owner, t); } catch { /* */ }
  }
  return run;
}

// ── HTTP ──
const THEMES = ['classic', 'ice', 'goth', 'cyber', 'zone', 'atlantis', 'coast', 'istanbul'];
const asNum = (x) => Number(x) || 0;
const timingEq = (a, b) => { const A = Buffer.from(String(a)), B = Buffer.from(String(b)); return A.length === B.length && crypto.timingSafeEqual(A, B); };

// deps: { db, withPlayer(tid, fn), snapshot(tid), seasonEnd(): ms, dayKey(), notify, hub, key, isStageHost(req), simTids }
export function createBoosts(deps) {
  const { db, withPlayer, snapshot, seasonEnd, dayKey, notify, hub, key } = deps;
  const getRate = deps.getRate || createRate({ hub });
  const sim = !key;                                                 // нет ключа хаба — счета только имитируются (стейдж)
  const offerList = (cfg) => Object.entries(cfg.offers).filter(([, o]) => o && o.on !== false).map(([id, o]) => ({ id, ...o }));
  const title = (id, n = 1) => 'Royal Tap: ' + id + (n > 1 ? ' x' + n : '');

  async function offersFor(tid, p) {
    const cfg = getConfig(), now = Date.now(), end = seasonEnd();
    const rate = await getRate();
    const open = saleOpen(cfg, tid) && now < end;
    return {
      ok: true, sale: open, sim, season: { end: new Date(end).toISOString(), over: now >= end },
      pay: { gram: !!cfg.payGram, crown: !!cfg.payCrown && rate.crownPerGram > 0 && !rate.stale },
      rate: { crownPerGram: rate.crownPerGram, stale: rate.stale },
      active: activeView(p, cfg, now),
      offers: offerList(cfg).map((o) => {
        const ev = evaluate(o, p, now, cfg, end, { confirm: true });
        return { id: o.id, art: o.art, gram: o.gram, crown: rate.crownPerGram > 0 ? crownFor(o.gram, rate.crownPerGram) : 0, effects: o.effects, multi: !!o.multi, maxQty: maxQtyFor(o, p, cfg), sellable: open && ev.ok, reason: ev.ok ? null : ev.error, warn: ev.warn || null };
      }),
    };
  }

  const router = Router();
  router.get('/offers', async (req, res) => {
    const tid = String(req.telegramId || '');
    if (!tid) return res.status(401).json({ ok: false, error: 'no_auth' });
    try { const p = await snapshot(tid); res.json(await offersFor(tid, p)); }
    catch (e) { console.error('[boosts] offers', e.message); res.status(500).json({ ok: false, error: 'boost_error' }); }
  });

  const locks = new Map();
  router.post('/quote', async (req, res) => {
    const tid = String(req.telegramId || '');
    if (!tid) return res.status(401).json({ ok: false, error: 'no_auth' });
    while (locks.has(tid)) { try { await locks.get(tid); } catch { /* */ } }
    let unlock; locks.set(tid, new Promise((r) => { unlock = r; }));
    try {
      await ensureBoostTables(db.pool);
      const cfg = getConfig(), now = Date.now(), end = seasonEnd();
      const offer = cfg.offers[String(req.body && req.body.offer)];
      const pay = req.body && req.body.pay === 'crown' ? 'crown' : 'gram';
      const wallet = String((req.body && req.body.wallet) || '').slice(0, 100);
      const confirm = !!(req.body && req.body.confirm);
      const qRaw = req.body && req.body.qty; const qty = qRaw == null ? 1 : Number(qRaw);   // штук за один платёж; цена = цена штуки x qty (проверяется здесь, не на клиенте)
      if (!offer || offer.on === false) return res.status(400).json({ ok: false, error: 'unknown_offer' });
      if (now >= end) return res.status(409).json({ ok: false, error: 'season_over' });
      if (!saleOpen(cfg, tid)) return res.status(503).json({ ok: false, error: 'sale_off' });
      if (pay === 'gram' && !cfg.payGram) return res.status(400).json({ ok: false, error: 'gram_off' });
      if (pay === 'crown' && !cfg.payCrown) return res.status(400).json({ ok: false, error: 'crown_off' });
      const p = await snapshot(tid);
      const ev = evaluate(offer, p, now, cfg, end, { confirm, qty });
      if (!ev.ok) return res.status(409).json({ ok: false, error: ev.error, warn: ev.warn || null, max: ev.max });
      const offerId = String(req.body.offer);
      const rate = await getRate();
      if (pay === 'crown' && !(rate.crownPerGram > 0)) return res.status(502).json({ ok: false, error: 'no_rate' });
      const gramNano = toNano(offer.gram) * BigInt(qty);
      const gramTotal = nanoToNum(gramNano);
      const crown = pay === 'crown' ? crownFor(gramTotal, rate.crownPerGram) : 0;
      // Один счёт - одна оплата: каждый раз новый qid. Если кошелёк уже отправил платёж за это усиление и сеть
      // его ещё не подтвердила, новый счёт не выставляем (транзакция живёт 10 минут, берём 15).
      const sent = (await db.pool.query(`SELECT 1 FROM tapper_boost_orders WHERE tid=$1 AND offer=$2 AND status='quoted' AND sent_at > now() - interval '15 minutes' LIMIT 1`, [tid, offerId])).rows[0];
      if (sent) return res.status(409).json({ ok: false, error: 'payment_pending' });
      let q;
      if (sim) {
        q = { ok: true, qid: 'sim' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), gram: gramTotal, crown, rate: rate.crownPerGram, to: 'SIM', amount: '0', payload: '', comment: 'SIM' };
      } else {
        const r = await fetch(hub + '/api/crownpay/quote', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CrownPay-Key': key },
          body: JSON.stringify({ game: 'cv', uid: tid, gram: gramTotal, kind: 'tapper-boost', id: offerId, title: title(offerId, qty), pay, wallet, callback: deps.callback }),
          signal: AbortSignal.timeout(15000),
        });
        q = await r.json();
        if (!q || !q.ok) return res.status(502).json({ ok: false, error: (q && q.error) || 'hub_failed' });
        if (Math.abs(Number(q.gram) - gramTotal) > 1e-6) return res.status(502).json({ ok: false, error: 'hub_price_mismatch' });
        if (pay === 'crown' && Math.abs(Number(q.crown) - crown) > crown * cfg.rate.moveTolerance) return res.status(409).json({ ok: false, error: 'rate_moved' });
      }
      const crownFinal = pay === 'crown' ? Number(q.crown) : 0;
      const hubInfo = { to: q.to, amount: q.amount, payload: q.payload, comment: q.comment };
      const exp = new Date(now + cfg.rate.quoteTtlSec * 1000);
      await db.pool.query(
        `INSERT INTO tapper_boost_orders (qid, tid, offer, pay, wallet, gram_nano, crown_nano, rate, sim, confirm, hub, expires_at, theme, qty) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [q.qid, tid, offerId, pay, wallet, String(gramNano), String(toNano(crownFinal)), q.rate || rate.crownPerGram, sim, confirm, JSON.stringify(hubInfo), exp, THEMES.includes(String(req.body.theme)) ? String(req.body.theme) : null, qty]);
      console.log(`[boosts] счёт ${q.qid} ${tid} ${offerId}${qty > 1 ? ' x' + qty : ''} ${gramTotal} GRAM / ${crownFinal} CROWN (${pay})${sim ? ' SIM' : ''}`);
      res.json({ ok: true, qid: q.qid, offer: offerId, qty, gram: gramTotal, crown: crownFinal, rate: q.rate || rate.crownPerGram, pay, expiresAt: exp.toISOString(), ...hubInfo });
    } catch (e) { console.error('[boosts] quote', e.message); res.status(502).json({ ok: false, error: 'hub_unreachable' }); }
    finally { locks.delete(tid); unlock(); }
  });

  // Клиент сообщает, что кошелёк отправил платёж по счёту. Ничего не выдаёт, только закрывает повторную оплату.
  router.post('/sent', async (req, res) => {
    const tid = String(req.telegramId || '');
    if (!tid) return res.status(401).json({ ok: false, error: 'no_auth' });
    try {
      await ensureBoostTables(db.pool);
      await db.pool.query(`UPDATE tapper_boost_orders SET sent_at=now() WHERE qid=$1 AND tid=$2 AND status='quoted' AND sent_at IS NULL`, [String((req.body && req.body.qid) || ''), tid]);
      res.json({ ok: true });
    } catch (e) { console.error('[boosts] sent', e.message); res.status(500).json({ ok: false, error: 'boost_error' }); }
  });

  router.get('/status/:qid', async (req, res) => {
    const tid = String(req.telegramId || '');
    try {
      await ensureBoostTables(db.pool);
      const o = (await db.pool.query('SELECT status, result, offer, expires_at FROM tapper_boost_orders WHERE qid=$1 AND tid=$2', [String(req.params.qid), tid])).rows[0];
      if (!o) return res.status(404).json({ ok: false, error: 'unknown' });
      res.json({ ok: true, status: o.status, paid: o.status === 'granted', offer: o.offer, result: o.result || null });
    } catch (e) { res.status(500).json({ ok: false, error: 'boost_error' }); }
  });

  // Подтверждённая оплата. Только по ключу хаба (или внутренним вызовом имитации на стейдже). Один счёт — одна выдача.
  const busy = new Set();
  async function fulfil(b, { fromSim = false } = {}) {
    const cfg = getConfig();
    const qid = String(b.qid || ''), uid = String(b.uid || '');
    if (!qid || !/^\d{5,}$/.test(uid)) return { status: 400, body: { ok: false, error: 'bad_body' } };
    if (busy.has(qid)) return { status: 409, body: { ok: false, error: 'busy' } };
    busy.add(qid);
    try {
      await ensureBoostTables(db.pool);
      const o = (await db.pool.query('SELECT * FROM tapper_boost_orders WHERE qid=$1', [qid])).rows[0];
      if (!o) { console.warn('[boosts] оплата по неизвестному счёту', qid, uid); return { status: 404, body: { ok: false, error: 'unknown_order' } }; }
      if (o.tid !== uid) return { status: 400, body: { ok: false, error: 'uid_mismatch' } };
      if (o.sim !== fromSim) return { status: 403, body: { ok: false, error: 'sim_mismatch' } };
      if (o.status !== 'quoted') return { status: 200, body: { ok: true, dup: true, status: o.status } };
      const payIn = b.payIn === 'crown' ? 'crown' : 'gram';
      if (payIn !== o.pay) return { status: 400, body: { ok: false, error: 'pay_mismatch' } };
      let paidNano;
      try { paidNano = toNano(b.paid); } catch { return { status: 400, body: { ok: false, error: 'bad_paid' } }; }
      const tol = cfg.rate.underpayTolerance;
      const needNano = payIn === 'gram' ? BigInt(o.gram_nano) : BigInt(o.crown_nano);
      const minOk = needNano * BigInt(Math.round((1 - tol) * 10000)) / 10000n;
      const expired = Date.now() > new Date(o.expires_at).getTime() + cfg.rate.graceSec * 1000;
      let verdict = 'ok';
      if (paidNano < minOk) verdict = 'underpaid';
      else if (payIn === 'crown' && expired) {
        // счёт просрочен: оплата в CROWN сверяется с курсом сейчас (GRAM-оплата цены не теряет)
        const r = await getRate();
        if (!(r.crownPerGram > 0)) verdict = 'expired_no_rate';
        else { const nowNeed = toNano(crownFor(Number(o.gram_nano) / 1e9, r.crownPerGram)); if (paidNano < nowNeed * BigInt(Math.round((1 - tol) * 10000)) / 10000n) verdict = 'expired_underpaid'; }
      }
      const offer = cfg.offers[o.offer];
      const result = await withPlayer(uid, async (p, client) => {
        const upd = await client.query(`UPDATE tapper_boost_orders SET status='granting' WHERE qid=$1 AND status='quoted' RETURNING qid`, [qid]);
        if (!upd.rowCount) return { status: 'dup' };
        const hb = payIn === 'crown' && b.burn && b.burn.ok && Number(b.burn.amount) > 0 ? b.burn : null;   // сжигание 25% сделал хаб (kind=tapper-boost)
        const rec = await recordPayment(client, { qid, tid: uid, offer: o.offer, pay: payIn, amountNano: paidNano, sim: o.sim, note: verdict + (hb ? ` burn_seqno=${hb.seqno}` : payIn === 'crown' ? ' burn_pending' : ''), burnDoneNano: hb ? toNano(hb.amount) : 0n }, cfg);
        let st, out = null;
        const now = Date.now(), end = seasonEnd();
        if (verdict !== 'ok') st = 'paid_' + verdict;
        else if (!offer) st = 'paid_unknown_offer';
        else if (now >= end) st = 'paid_after_season';
        else {
          const ev = evaluate(offer, p, now, cfg, end, { confirm: true, qty: o.qty || 1 });
          if (!ev.ok) st = 'paid_not_granted_' + ev.error;
          else { out = applyOffer(offer, p, now, cfg, end, dayKey(), o.qty || 1); st = 'granted'; }
        }
        await client.query(`UPDATE tapper_boost_orders SET status=$2, result=$3, granted_at=CASE WHEN $2='granted' THEN now() ELSE NULL END WHERE qid=$1`, [qid, st, JSON.stringify({ out, verdict, split: { team: String(rec.split ? rec.split.team : 0), buyback: String(rec.split ? rec.split.buyback : 0), burn: String(rec.split ? rec.split.burn : 0), treasury: String(rec.split ? rec.split.treasury : 0) } })]);
        return { status: st, out };
      });
      if (result.status === 'dup') return { status: 200, body: { ok: true, dup: true } };
      console.log(`[boosts] ${result.status === 'granted' ? '✅' : '⚠'} ${uid} ${o.offer} ${payIn} ${b.paid} qid=${qid} -> ${result.status}`);
      if (result.status === 'granted') notifyBoostPurchase({ qid, tid: uid, offer: o.offer, qty: o.qty || 1, pay: payIn, paid: Number(b.paid), gram: Number(o.gram_nano) / 1e9, sim: !!o.sim, theme: o.theme || undefined });
      if (result.status !== 'granted' && notify) notify(cfg.buyback.owner, `Royal Tap бусты: оплата ${b.paid} ${payIn.toUpperCase()} от ${uid} по счёту ${qid} (${o.offer}) принята, но буст НЕ выдан: ${result.status}. Нужно ручное решение (возврат или выдача).`).catch(() => {});
      if (payIn === 'gram' && !fromSim) maybeBuyback(db.pool, { getRate, notify, executor: deps.executor }).catch((e) => console.error('[boosts] buyback', e.message));
      else if (payIn === 'gram') maybeBuyback(db.pool, { getRate, notify, executor: null, real: false, dry: true }).catch(() => {});
      return { status: 200, body: { ok: true, result: result.status, out: result.out } };
    } catch (e) { console.error('[boosts] fulfil', qid, e.message); return { status: 500, body: { ok: false, error: 'grant_failed' } }; }
    finally { busy.delete(qid); }
  }

  const fulfilRouter = Router();
  fulfilRouter.post('/', async (req, res) => {
    if (!key || !timingEq(req.headers['x-crownpay-key'] || '', key)) return res.status(403).json({ ok: false, error: 'forbidden' });
    const r = await fulfil(req.body || {});
    res.status(r.status).json(r.body);
  });

  // Имитация оплаты — ТОЛЬКО стейдж без ключа хаба и только для tid из BOOSTS_SIM_TIDS (по умолчанию никого): реальных людям не начисляем.
  router.post('/sim-pay', async (req, res) => {
    const tid = String(req.telegramId || '');
    const allowed = String(process.env.BOOSTS_SIM_TIDS || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (key || !deps.isStageHost(req) || !allowed.includes(tid)) return res.status(403).json({ ok: false, error: 'sim_off' });
    const o = (await db.pool.query('SELECT * FROM tapper_boost_orders WHERE qid=$1 AND tid=$2', [String(req.body && req.body.qid), tid])).rows[0];
    if (!o) return res.status(404).json({ ok: false, error: 'unknown' });
    const paid = o.pay === 'gram' ? Number(o.gram_nano) / 1e9 : Number(o.crown_nano) / 1e9;
    const r = await fulfil({ qid: o.qid, uid: tid, payIn: o.pay, paid }, { fromSim: true });
    res.status(r.status).json(r.body);
  });

  return { router, fulfilRouter, fulfil, getRate, offersFor, sim };
}

// Отчёт для владельца/админа: фонды, последние оплаты, проверка цепочки хэшей.
export async function ledgerReport(pool) {
  await ensureBoostTables(pool);
  const f = await fundsOf(pool);
  const rows = (await pool.query('SELECT * FROM tapper_boost_ledger ORDER BY id')).rows;
  let prev = 'genesis', okChain = true;
  for (const r of rows) {
    const h = sha([prev, r.qid, r.tid, r.offer, r.pay, r.amount_nano, r.team_nano, r.buyback_nano, r.burn_nano, r.treasury_nano, new Date(r.at).toISOString()].join('|'));
    if (r.prev_hash !== prev || r.hash !== h) { okChain = false; break; }
    prev = r.hash;
  }
  return { funds: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, fromNano(v)])), payments: rows.length, chainOk: okChain };
}
