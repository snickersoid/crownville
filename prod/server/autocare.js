// Опекун аккаунта партнёра Дмитрия (1657473399) на время восстановления после операции.
// Решение владельца 18.10.2026. Работает только при AUTOCARE=1 и только до 08.11.2026 включительно.
// Внутри процесса прогоняет те же обработчики, что кнопки игры (не HTTP от имени игрока):
//  • лаборатория: яйца Basilisk + золото → золотые яйца → отправка в Crown Miner (корм майнеров) — сразу по-настоящему;
//  • банк: вкладу с золотом 3ceae7f56090 выключить автопродление и забрать его В СРОК (не досрочно);
//  • корм василискам порциями на 3 дня, только если в городе остаётся больше 100 000 каждого ресурса;
//  • часы купола за золото (корм майнеров важнее), подъём купола из запаса; 3 бесплатных спина колеса;
//  • сводка владельцу раз в сутки через бота игры.
// Никаких выводов, рынка, покупок за TON/CROWN, автонайма войск.
// Выключить: AUTOCARE=0 в docker-compose.yml (сервис crownville-prod) или файл server/data/autocare/OFF.
// После 08.11.2026 удалить файл, строку подключения в index.js и переменную в compose.
import fs from 'fs';
import db from './db.js';
import heroRouter from './routes/hero.js';
import xgameRouter from './routes/xgame.js';
import bankRouter from './routes/bank.js';
import shopRouter from './routes/shop.js';
import gameRouter from './routes/game.js';
import fairRouter from './routes/fair.js';
import { notifyPlayer } from './notify.js';

const UID = '1657473399';
const OWNER = '<ADMIN_TG_ID>';
const END_AT = Date.parse('2026-12-08T21:00:00Z');
const REAL_FROM = Date.parse('2026-10-19T06:00:00Z');   // до 19.10 09:00 МСК всё, кроме корма майнеров, — только в журнал
const SLOTS = [{ h: 9, m: 20 }, { h: 15, m: 20 }, { h: 21, m: 20 }];
const DIR = '/app/server/data/autocare';
const GOLD_DEPOSIT_ID = '3ceae7f56090';
const GOLD_PER_GOLDEN = 2000, EGGS_PER_GOLDEN = 2000;
const GOLD_RESERVE = 5000;
const KEEP_RES = 100000;                                 // корм василискам — только если остаётся больше
const BSK_NEED_PER_DAY = { food: 12282, wood: 5935, ore: 5488 };   // полный рацион его фермы на 18.10 (17 василисков)
const FEED_EVERY_MS = 72 * 3600e3;
const LIMITS = { goldenPerDay: 30, domeHoursPerDay: 20, domePoolMaxH: 30 };
const HUB = (process.env.CROWNPAY_HUB || 'https://test.crownville.online/cmapi').replace(/\/$/, '');
const KEY = process.env.CROWNPAY_KEY || '';

const mskNow = () => new Date(Date.now() + 3 * 3600e3);
const mskDay = () => mskNow().toISOString().slice(0, 10);
function log(ev, data = {}) {
  const rec = { at: new Date().toISOString(), game: 'crownville', ev, ...data };
  try { fs.mkdirSync(DIR, { recursive: true }); fs.appendFileSync(DIR + '/journal.jsonl', JSON.stringify(rec) + '\n'); } catch {}
  console.log('[autocare]', JSON.stringify(rec));
}
function loadState() { try { return JSON.parse(fs.readFileSync(DIR + '/state.json', 'utf8')); } catch { return {}; } }
function saveState(s) { try { fs.writeFileSync(DIR + '/state.json', JSON.stringify(s, null, 1)); } catch {} }

function invoke(router, method, url, body) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const req = { method, url, originalUrl: url, baseUrl: '', path: url, body: body || {}, query: {}, params: {}, headers: {},
      telegramId: UID, telegramUser: { id: Number(UID) }, ip: '127.0.0.1', get: () => undefined, header: () => undefined };
    const res = { statusCode: 200, headersSent: false,
      status(c) { this.statusCode = c; return this; }, json(o) { finish({ status: this.statusCode, body: o }); return this; },
      send(o) { return this.json(o); }, end() { return this.json(null); }, setHeader() {}, set() { return this; }, type() { return this; } };
    try { router(req, res, (err) => { if (err) reject(err); else finish({ status: 404, body: { error: 'route_not_found' } }); }); } catch (e) { reject(e); }
    setTimeout(() => { if (!done) reject(new Error('timeout')); }, 60000);
  });
}
const short = (o) => JSON.stringify(o).slice(0, 300);

async function minerFeed() {
  if (!KEY) return null;
  try {
    const r = await fetch(HUB + '/api/crownpay/goldeggs', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CrownPay-Key': KEY }, body: JSON.stringify({ uid: UID }), signal: AbortSignal.timeout(10000) });
    const j = await r.json().catch(() => null);
    return j && j.ok ? j.feed : null;
  } catch { return null; }
}

let running = false;
async function runOnce(why, slot) {
  if (running) return; running = true;
  try {
    if (Date.now() > END_AT) { log('expired'); return; }
    if (fs.existsSync(DIR + '/OFF')) { log('off_switch'); return; }
    const hh = mskNow().getUTCHours(), mm = mskNow().getUTCMinutes();
    if (hh === 22 || (hh === 23 && mm < 30)) { log('skip_window', { why }); return; }
    if (!db.getPlayer(UID)) { log('no_player'); return; }
    const st = loadState(); const day = mskDay(); st.days = st.days || {};
    const today = (st.days[day] = st.days[day] || { golden: 0, domeH: 0, spins: 0, notes: [] });
    const real = Date.now() >= REAL_FROM;
    const gold = () => Math.floor((db.getPlayer(UID).resources || {}).gold || 0);

    // 1. Корм майнеров: золотые яйца → Crown Miner (по-настоящему сразу).
    let feed = await minerFeed();
    if (!feed) log('miner_feed_unavailable');
    else {
      const r = Math.max(1, feed.ration || 1), s = Math.floor(feed.goldEggs || 0);
      let need = 0;
      if (s < r * 3 || !feed.fed) need = Math.max(r * 7 - s, feed.fed ? 0 : r);
      need = Math.min(need, Math.max(0, r * 20 - s), LIMITS.goldenPerDay - today.golden);
      const p = db.getPlayer(UID);
      const byGold = Math.floor((gold() - GOLD_RESERVE) / GOLD_PER_GOLDEN);
      const byEggs = Math.floor((p.basiliskEggs || 0) / EGGS_PER_GOLDEN);
      const n = Math.max(0, Math.min(need, byGold, byEggs));
      log('golden_plan', { minerStock: s, ration: r, fed: feed.fed, need, byGold, byEggs, n });
      if (need > n) today.short = { need, made: n, gold: gold(), eggs: Math.floor(p.basiliskEggs || 0) };
      if (n > 0) {
        const c = await invoke(heroRouter, 'POST', '/golden-eggs/convert', { count: n });
        log('golden_convert', { count: n, status: c.status, ok: c.body && c.body.ok, resp: short(c.body) });
        if (c.body && c.body.ok) {
          today.golden += n;
          const sm = await invoke(heroRouter, 'POST', '/golden-eggs/send-miner', { count: n });
          log('golden_send_miner', { count: n, status: sm.status, ok: sm.body && sm.body.ok, pending: sm.body && sm.body.pending, miner: sm.body && sm.body.miner });
          if (sm.body && sm.body.ok) today.sent = (today.sent || 0) + n;
        }
      }
      feed = (await minerFeed()) || feed;
      today.minerAfter = { goldEggs: feed.goldEggs, ration: feed.ration, fed: feed.fed, days: feed.days };
    }

    // 2. Банк: у золотого вклада выключить автопродление, в срок — забрать.
    {
      const b = await invoke(bankRouter, 'GET', '/');
      const dep = ((b.body && b.body.deposits) || []).find((d) => d.id === GOLD_DEPOSIT_ID);
      if (!dep) log('gold_deposit_absent');
      else if (dep.reinvest) {
        if (real) { const r = await invoke(bankRouter, 'POST', '/reinvest', { depositId: GOLD_DEPOSIT_ID, enabled: false }); log('deposit_reinvest_off', { status: r.status, fee: r.body && r.body.fee, error: r.body && r.body.error }); }
        else log('dry', { would: 'выключить автопродление золотого вклада', amount: Math.round(dep.amount), maturesAt: new Date(dep.maturesAt * 1000).toISOString() });
      } else if (Math.floor(Date.now() / 1000) >= dep.maturesAt) {
        if (real) { const r = await invoke(bankRouter, 'POST', '/withdraw', { depositId: GOLD_DEPOSIT_ID }); log('deposit_withdraw', { status: r.status, resp: short(r.body) }); if (r.status === 200) today.notes.push('золотой вклад вернулся на руки'); }
        else log('dry', { would: 'забрать золотой вклад в срок' });
      }
    }

    // 3. Корм василискам порциями на 3 дня.
    if (!st.lastBskFeedAt || Date.now() - st.lastBskFeedAt >= FEED_EVERY_MS) {
      const res = db.getPlayer(UID).resources || {};
      const pack = {}; let any = false;
      for (const k of Object.keys(BSK_NEED_PER_DAY)) { const v = Math.max(0, Math.min(BSK_NEED_PER_DAY[k] * 3, Math.floor((res[k] || 0) - KEEP_RES))); pack[k] = v; if (v > 0) any = true; }
      if (!any) log('bsk_feed_skip', { reason: 'мало ресурсов в городе', food: Math.floor(res.food || 0) });
      else if (real) {
        const r = await invoke(xgameRouter, 'POST', '/feed/send', pack);
        log('bsk_feed', { pack, status: r.status, ok: r.body && r.body.ok, error: r.body && r.body.error });
        if (r.body && r.body.ok) { st.lastBskFeedAt = Date.now(); today.bskFeed = pack; }
      } else log('dry', { would: 'покормить василисков на 3 дня', pack });
    }

    // 4. Купол: часы за золото только из остатка после корма майнеров, затем поднять купол из запаса.
    {
      const r = feed ? Math.max(1, feed.ration || 1) : 7, s = feed ? Math.floor(feed.goldEggs || 0) : 0;
      const goldForFeed = Math.max(0, r * 3 - s) * GOLD_PER_GOLDEN;
      const p = db.getPlayer(UID);
      const poolH = Math.floor((p.domeTimeSec || 0) / 3600);
      const spare = gold() - GOLD_RESERVE - goldForFeed;
      const hours = Math.max(0, Math.min(LIMITS.domeHoursPerDay - today.domeH, LIMITS.domePoolMaxH - poolH, Math.floor(spare / 500)));
      if (hours >= 1 && !st.domeBuyOff) {
        if (real) {
          const tonsBefore = Number(p.tons || 0);
          const b = await invoke(shopRouter, 'POST', '/buy', { itemId: 'dome_1h', quantity: hours, payWith: 'gold' });
          const tonsAfter = Number(db.getPlayer(UID).tons || 0);
          log('dome_buy', { hours, status: b.status, ok: b.body && b.body.success, error: b.body && b.body.error });
          if (tonsAfter < tonsBefore - 1e-9) { st.domeBuyOff = 'списался GRAM'; log('dome_buy_disabled', { tonsBefore, tonsAfter }); }
          if (b.body && b.body.success) today.domeH += hours;
        } else log('dry', { would: 'купить часы купола за золото', hours, spare });
      } else log('dome_buy_skip', { hours, spare, poolH });
      if (Math.floor((db.getPlayer(UID).domeTimeSec || 0)) >= 3600) {
        if (real) { const a = await invoke(gameRouter, 'POST', '/dome/activate'); log('dome_activate', { status: a.status, ok: a.body && a.body.success, error: a.body && a.body.error }); }
        else log('dry', { would: 'поднять купол из запаса' });
      }
    }

    // 5. Бесплатные спины колеса (утром).
    if (slot === 9 || (why === 'startup' && !today.spinTried)) {
      today.spinTried = 1;
      for (let i = 0; i < 3; i++) {
        if (!real) { log('dry', { would: 'бесплатный спин колеса' }); break; }
        const r = await invoke(fairRouter, 'POST', '/roulette/spin', { wheelType: 'free' });
        log('free_spin', { status: r.status, error: r.body && r.body.error, prizes: r.body && short(r.body.prizes || r.body.result || '') });
        if (r.status !== 200) break; today.spins++;
      }
    }

    // 6. Сводка владельцу раз в сутки (вечерний запуск).
    if (slot === 21 && !today.reported) { today.reported = 1; notifyPlayer(OWNER, summary(day, today, real)); log('report_sent'); }
    saveState(st);
  } catch (e) { log('error', { msg: e.message, stack: String(e.stack || '').slice(0, 300) }); }
  finally { running = false; }
}

function summary(day, t, real) {
  const p = db.getPlayer(UID) || {};
  const since = Date.now() / 1000 - 86400;
  const raids = (p.battleHistory || []).filter((b) => b.role === 'defender' && (b.timestamp || 0) >= since);
  const lost = raids.filter((b) => b.winner === 'enemy').length;
  const m = t.minerAfter || {};
  const fmt = (n) => Math.floor(n || 0).toLocaleString('ru-RU');
  const lines = [`<b>Дмитрий (MuLangB): сводка за ${day.split('-').reverse().join('.')}</b>`, ''];
  lines.push(m.fed ? `Майнеры накормлены. Золотых яиц в запасе ${fmt(m.goldEggs)}, хватит на ${fmt(m.days)} дн. (по ${m.ration} в день).`
    : `Майнеры сегодня голодные. В запасе ${fmt(m.goldEggs)} золотых яиц, нужно ${m.ration || '?'} в день.`);
  if (t.golden) lines.push(`Сделано и отправлено в шахту золотых яиц: ${t.sent || 0}.`);
  if (t.short) lines.push(`Не хватило на ${t.short.need - t.short.made} золотых яиц: в городе ${fmt(t.short.gold)} золота и ${fmt(t.short.eggs)} яиц.`);
  lines.push(`Город: золота ${fmt((p.resources || {}).gold)}, нападений за сутки ${raids.length} (проиграно ${lost}).`);
  if (t.bskFeed) lines.push('Василискам отправлен корм на 3 дня.');
  if (t.domeH) lines.push(`Куплено часов купола: ${t.domeH}.`);
  if (t.spins) lines.push(`Бесплатных спинов колеса: ${t.spins}.`);
  for (const n of t.notes || []) lines.push(n[0].toUpperCase() + n.slice(1) + '.');
  if (!real) lines.push('', 'Первые сутки остальное (кроме корма майнеров) только записывается в журнал, по-настоящему с завтрашнего утра.');
  lines.push('', 'Автоопека работает до 08.11.');
  return lines.join('\n');
}

export function startAutocare() {
  if (process.env.AUTOCARE !== '1') return;
  log('start', { slots: SLOTS, until: '2026-12-08' });
  setTimeout(() => runOnce('startup', null), 150000);
  let lastSlot = '';
  setInterval(() => {
    const n = mskNow(); const h = n.getUTCHours(), mi = n.getUTCMinutes();
    for (const s of SLOTS) {
      const key = mskDay() + '-' + s.h;
      if (h === s.h && mi >= s.m && mi < s.m + 10 && lastSlot !== key) { lastSlot = key; runOnce('slot ' + s.h, s.h); }
    }
  }, 60000);
}
