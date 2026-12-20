// CrownPay — единая оплата покупок через токен CROWN (владелец, 11.09.2026).
// Пока включено ТОЛЬКО для id из CROWNPAY_ALLOW (по умолчанию владелец <ADMIN_TG_ID>).
//
// Схема (как в Crown Miner): игрок нажимает «Купить» → клиент спрашивает цену
// (/price) → окно «Оплатить в GRAM / в CROWN» → /quote (счёт в хабе Crown Miner,
// комментарий «CP cv q<qid> #<tgid>») → TON Connect → хаб видит оплату, выкупает
// CROWN за GRAM на DeDust, сжигает 50% CROWN и зовёт наш /fulfil → мы зачисляем
// ровно цену покупки в TON-баланс игрока и ПОВТОРЯЕМ исходный запрос (тот же
// роут, тот же initData) — покупка списывает эти TON, баланс возвращается к прежнему.
// Никакого «пополни баланс»: кредит живёт только внутри одной покупки.
import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import db from '../db.js';
import { getUpgradeCost, BUILDING_CONFIG } from '../game.js';
import { getShopCatalog } from '../shop.js';
import { VIP_PLANS } from '../vip.js';
import { PACK_CONFIG } from '../packs.js';
import { SHOP_PRICES, getArtifactByKind } from '../artifacts.js';
import { getTraderCatalog, TAROT_SPREADS, TAROT_SPREAD_ALIAS, tarotFreeNow } from '../fair.js';
import { getClanForPlayer } from '../clan.js';
import { SKIN_PRICES, SKIN_BUY_PATH, skinSaleOpen, citySkinState, grantPaidSkin, skinGram, setSkinRateSource } from './city-skins.js';   // «Готика» за CROWN (04.12.2026)

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ALLOW = new Set(String(process.env.CROWNPAY_ALLOW || '<ADMIN_TG_ID>').split(',').map((s) => s.trim()).filter(Boolean));
const HUB = (process.env.CROWNPAY_HUB || 'https://test.crownville.online/cmapi').replace(/\/$/, '');
const KEY = process.env.CROWNPAY_KEY || '';
const CALLBACK = process.env.CROWNPAY_CALLBACK || 'https://crownville.online/api/crownpay/fulfil';
const SELF = process.env.CROWNPAY_SELF || `http://127.0.0.1:${process.env.PORT || 3001}`;
const FILE = path.join(__dirname, '../data/crownpay.json');

export function crownpayEnabled(tid) { return !!KEY && ALLOW.has(String(tid)); }

let state = { pending: {}, done: {} };
try { state = Object.assign(state, JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch { /* первый запуск */ }
function save() { try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(state)); } catch (e) { console.error('[crownpay] save', e.message); } }
const now = () => Math.floor(Date.now() / 1000);
const bName = (type) => (BUILDING_CONFIG[type] && BUILDING_CONFIG[type].name) || type;

// ── Курс (CROWN за 1 GRAM) из хаба, кэш 60 с ──
let rateCache = { crownPerGram: 0, ts: 0 };
async function getRate() {
  if (Date.now() - rateCache.ts < 60000 && rateCache.crownPerGram > 0) return rateCache.crownPerGram;
  try {
    const r = await fetch(HUB + '/api/crownpay/rate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    if (j && j.ok && Number(j.crownPerGram) > 0) rateCache = { crownPerGram: Number(j.crownPerGram), ts: Date.now() };
  } catch (e) { console.warn('[crownpay] rate', e.message); }
  return rateCache.crownPerGram || 0;
}
const toCrown = (gram, rate) => Math.max(1, Math.round(gram * rate));
setSkinRateSource(getRate);   // цена скина в CROWN для карточки (5 TON × курс), 04.12.2026

// ── Цены: зеркало проверок в самих роутах. null = этот запрос TON не стоит (обычный путь). ──
const PRICES = {
  '/api/game/upgrade': (p, b) => {
    const bl = db.getBuilding(b.building_id);
    if (!bl || String(bl.playerId) !== String(p.id) || bl.upgradingTo) return null;
    if (b.freeMode || b.payWith === 'gold') return null;
    const cost = getUpgradeCost(bl.type, bl.level + 1);
    if (!cost || !(cost.tonCost > 0)) return null;
    return { gram: +Number(cost.tonCost).toFixed(4), title: `${bName(bl.type)} → ур. ${bl.level + 1}` };
  },
  '/api/game/boost-upgrade': (p, b) => {
    const bl = db.getBuilding(b.building_id);
    if (!bl || String(bl.playerId) !== String(p.id) || !bl.upgradingTo || !bl.upgradeFinishAt) return null;
    const remaining = Math.max(0, bl.upgradeFinishAt - now());
    if (remaining <= 0) return null;
    const l6 = ['mill', 'sawmill', 'mine'].includes(bl.type) && (bl.upgradingTo || 0) >= 6;
    return { gram: l6 ? 2 : +(Math.max(1, Math.ceil(remaining / 3600)) / 100).toFixed(2), title: `⚡ Ускорить: ${bName(bl.type)}` };
  },
  '/api/game/repair/boost': (p) => {
    if (!p.repairing || !p.repairing.finishAt) return null;
    const remaining = Math.max(0, p.repairing.finishAt - now());
    if (remaining <= 0) return null;
    return { gram: +(Math.max(1, Math.ceil(remaining / 3600)) / 100).toFixed(2), title: '⚡ Ускорить ремонт' };
  },
  '/api/shop/buy': (p, b) => {
    if (b.payWith === 'gold') return null;
    const qty = Math.max(1, Math.floor(Number(b.quantity) || 1));
    const it = (getShopCatalog(p) || []).find((x) => x && x.itemId === b.itemId);
    const t = Number(it && it.price && it.price.tons) || 0;
    if (!(t > 0)) return null;
    return { gram: +(t * qty).toFixed(4), title: `${it.name || b.itemId}${qty > 1 ? ' ×' + qty : ''}` };
  },
  '/api/shop/vip': (p, b) => {
    const plan = VIP_PLANS[b.planId];
    if (!plan || !(plan.price > 0)) return null;
    return { gram: +Number(plan.price).toFixed(4), title: `VIP: ${plan.name || b.planId}` };
  },
  '/api/shop/pack': (p, b) => {
    if (b.payWith === 'gold') return null;
    const pack = PACK_CONFIG[b.packId];
    if (!pack || !pack.shopPack || !(pack.price > 0)) return null;
    return { gram: +Number(pack.price).toFixed(4), title: `Набор: ${pack.name || b.packId}` };
  },
  '/api/hero/shop/buy': (p, b) => {
    const art = getArtifactByKind(b.kind);
    const pr = art && SHOP_PRICES[art.rarity];
    const t = Number(pr && pr.ton) || 0;
    if (!(t > 0)) return null;
    return { gram: +t.toFixed(4), title: `Артефакт: ${art.name || b.kind}` };
  },
  '/api/fair/trader/buy': (p, b) => {
    const cat = getTraderCatalog(String(p.id));
    const it = cat && cat.stock && cat.stock.find((i) => i.itemId === b.itemId);
    const t = Number(it && it.traderPrice && it.traderPrice.tons) || 0;
    if (!(t > 0)) return null;
    return { gram: +t.toFixed(4), title: `Торговец: ${it.name || b.itemId}` };
  },
  // Олег 20.12: расклад судьбы у Гадалки — 0,1 GRAM (оплата голдой идёт мимо CrownPay).
  '/api/fair/tarot/draw': (p, b) => {
    if (b.payWith !== 'ton' || b.stageStub) return null;  // stageStub: заглушка стейджа, счёт не выставляем
    const sp = TAROT_SPREADS[TAROT_SPREAD_ALIAS[b.spread] || b.spread];
    if (!sp) return null;
    if (!sp.gram || sp.freeOnly) return null;  // «на удачу» — бесплатный, счёта нет
    return { gram: sp.gram, title: `Гадалка: ${sp.title}` };
  },
  // Olegka 2026-10-06: Бинарка выключена (BINARY_DISABLED в routes/bank.js) — счёт не выставляем.
  '/api/bank/binary/ton/unlock': () => null,
  '/api/bank/binary/place': (p, b) => {
    return null;
    if (b.currency !== 'ton') return null;
    const a = Number(b.amount) || 0;
    if (!(a > 0)) return null;
    return { gram: +a.toFixed(4), title: `Ставка ${+a.toFixed(4)} GRAM` };
  },
  '/api/army/lend': (p, b) => {
    const count = Math.floor(Number(b.count) || 0), hours = Number(b.durationHours) || 0;
    if (!(count > 0 && hours > 0)) return null;
    const c1 = getClanForPlayer(String(p.id)), c2 = getClanForPlayer(String(b.targetId || ''));
    if (c1 && c2 && c1.id === c2.id) return null;
    let gram = +(0.1 * (count / 100) * (hours / 24)).toFixed(2);
    if (gram < 0.01) gram = 0.01;
    return { gram, title: `Аренда войск: ${count} ${b.type || ''}`.trim() };
  },
};
export const CROWNPAY_PATHS = Object.keys(PRICES);

function priceFor(player, pathname, body) {
  const fn = PRICES[pathname];
  if (!fn) return null;
  try { return fn(player, body || {}); } catch (e) { console.warn('[crownpay] price', pathname, e.message); return null; }
}

// ── Повтор исходного запроса после зачисления (тот же роут, тот же initData) ──
async function replay(qid) {
  const d = state.done[qid];
  if (!d || !d.path || d.result) return;
  try {
    const r = await fetch(SELF + d.path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': d.initData || '', 'X-CrownPay-Replay': qid },
      body: JSON.stringify(d.body || {}),
      signal: AbortSignal.timeout(30000),
    });
    let body = null; try { body = await r.json(); } catch { body = { error: 'bad_json', status: r.status }; }
    d.result = { status: r.status, body, at: now() };
    console.log(`[crownpay] ↻ ${d.uid} ${d.path} → HTTP ${r.status} ${JSON.stringify(body).slice(0, 160)}`);
  } catch (e) {
    d.result = { status: 0, body: { error: e.message }, at: now() };
    console.error('[crownpay] replay', qid, e.message);
  }
  delete d.initData;   // после повтора initData не храним
  save();
}

// ── Клиентские роуты (за telegramAuth) ──
const router = Router();

router.get('/info', async (req, res) => {
  const tid = String(req.telegramId || '');
  const enabled = crownpayEnabled(tid);
  // Скин «Готика» (04.12.2026): свой флаг GOTH_SALE, не зависит от CROWNPAY_ALLOW — открывается только путь скина.
  const paths = enabled ? CROWNPAY_PATHS.slice() : [];
  if (KEY && skinSaleOpen(tid)) paths.push(SKIN_BUY_PATH);
  const on = paths.length > 0;
  res.json({ ok: true, enabled: on, paths, rate: on ? await getRate() : 0 });
});

router.post('/price', async (req, res) => {
  const tid = String(req.telegramId || '');
  if (String(req.body?.path || '') === SKIN_BUY_PATH) {
    const sp = await skinPrice(tid, req.body?.body).catch((e) => ({ ok: false, error: e.message }));
    if (!sp.ok) return res.json({ ok: true, gram: 0, error: sp.error });
    return res.json({ ok: true, gram: sp.gram, crown: sp.crown, rate: sp.rate, title: sp.title });
  }
  if (!crownpayEnabled(tid)) return res.json({ ok: true, gram: 0 });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ ok: false, error: 'no_player' });
  const pr = priceFor(player, String(req.body?.path || ''), req.body?.body);
  if (!pr || !(pr.gram > 0)) return res.json({ ok: true, gram: 0 });
  const rate = await getRate();
  res.json({ ok: true, gram: pr.gram, crown: rate > 0 ? toCrown(pr.gram, rate) : 0, rate, title: pr.title });
});

// ── Скин «Готика» за CROWN (вариант А, 04.12.2026) ──
// Цена фиксирована в CROWN (SKIN_PRICES на сервере); хаб выставляет счёт в GRAM, поэтому
// gram = цена / курс, а хаб пересчитывает обратно в CROWN. Если курс хаба ушёл больше чем
// на 1% — счёт не отдаём (rate_moved), игрок жмёт ещё раз. Двойной тап: тот же открытый
// счёт (тот же игрок, скин, способ, кошелёк, моложе 15 мин) отдаётся повторно, новый не создаётся.
// 2-я редакция (слово Олега 04.12.2026): база 5 TON — счёт в GRAM ровно на 5, в CROWN = 5 × курс хаба на момент счёта.
async function skinPrice(tid, body) {
  const skin = String((body && body.skin) || '');
  const gram = skinGram(skin);
  if (!gram) return { ok: false, error: 'unknown_skin' };
  if (!KEY || !skinSaleOpen(tid, skin)) return { ok: false, error: 'skin_sale_soon' };
  const st = await citySkinState(tid);
  if (st.paused.includes(skin)) return { ok: false, error: 'on_sale' }; // NFT этого скина на продаже
  if (st.owned.includes(skin)) return { ok: false, error: 'already_owned' };
  const rate = await getRate();
  if (!(rate > 0)) return { ok: false, error: 'no_rate' };
  return { ok: true, skin, rebuy: st.tokenized.includes(skin), rate, gram, crown: toCrown(gram, rate), title: `Скин «${({ goth: 'Готика', cyber: 'Киберпанк', zone: 'Аномальная зона', atlantis: 'Атлантида', coast: 'Неоновый берег', istanbul: 'Стамбул' })[skin] || skin}»` };
}
const skinQuoteLocks = new Map();
async function skinQuote(req, res) {
  const tid = String(req.telegramId || '');
  while (skinQuoteLocks.has(tid)) { try { await skinQuoteLocks.get(tid); } catch { /* ignore */ } }
  let unlock; skinQuoteLocks.set(tid, new Promise((r) => { unlock = r; }));
  try {
    const body = { skin: String(req.body?.body?.skin || '') };
    const pay = req.body?.pay === 'crown' ? 'crown' : 'gram';
    const wallet = String(req.body?.wallet || '');
    const sp = await skinPrice(tid, body);
    if (!sp.ok) return res.status(sp.error === 'already_owned' || sp.error === 'on_sale' ? 409 : sp.error === 'skin_sale_soon' ? 503 : sp.error === 'no_rate' ? 502 : 400).json({ ok: false, error: sp.error });
    const t = now();
    for (const [qid, pd] of Object.entries(state.pending)) {
      if (pd.path === SKIN_BUY_PATH && String(pd.uid) === tid && pd.body && pd.body.skin === body.skin && pd.pay === pay && pd.wallet === wallet && pd.gram === sp.gram && pd.hub && t - pd.at < 15 * 60) {
        console.log(`[crownpay] скин: повтор счёта ${qid} для ${tid} (двойной тап)`);
        return res.json({ ok: true, qid, reused: true, gram: pd.gram, crown: pd.crown, rate: pd.hub.rate, pay, title: pd.title, to: pd.hub.to, amount: pd.hub.amount, payload: pd.hub.payload, comment: pd.hub.comment });
      }
    }
    const r = await fetch(HUB + '/api/crownpay/quote', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CrownPay-Key': KEY },
      body: JSON.stringify({ game: 'cv', uid: tid, gram: sp.gram, kind: SKIN_BUY_PATH, id: sp.skin, title: sp.title, pay, wallet, callback: CALLBACK }),
      signal: AbortSignal.timeout(15000),
    });
    const q = await r.json();
    if (!q || !q.ok) return res.status(502).json({ ok: false, error: (q && q.error) || 'hub_failed', detail: q && q.detail });
    if (Math.abs(Number(q.gram) - sp.gram) > 1e-6 || Math.abs(Number(q.crown) - sp.crown) > sp.crown * 0.01) {
      rateCache.ts = 0;
      console.warn(`[crownpay] скин: курс ушёл, счёт ${q.qid} на ${q.gram} GRAM / ${q.crown} CROWN вместо ${sp.gram} / ${sp.crown} не отдан`);
      return res.status(409).json({ ok: false, error: 'rate_moved' });
    }
    state.pending[q.qid] = { uid: tid, path: SKIN_BUY_PATH, rebuy: !!sp.rebuy, body, initData: '', gram: sp.gram, crown: q.crown, pay, wallet, title: sp.title, at: now(), hub: { to: q.to, amount: q.amount, payload: q.payload, comment: q.comment, rate: q.rate } };
    save();
    console.log(`[crownpay] счёт ${q.qid} ${tid} скин ${sp.skin} ${sp.gram} GRAM / ${q.crown} CROWN (${pay})`);
    res.json({ ok: true, qid: q.qid, gram: sp.gram, crown: q.crown, rate: q.rate, pay, title: sp.title, to: q.to, amount: q.amount, payload: q.payload, comment: q.comment });
  } catch (e) { res.status(502).json({ ok: false, error: 'hub_unreachable', detail: e.message }); }
  finally { skinQuoteLocks.delete(tid); unlock(); }
}
// Подтверждённая хабом оплата скина: записать владение (без кредита TON и без повтора запроса).
const skinFulfilling = new Set();
async function fulfilSkin(res, { qid, uid, gram, pend, b }) {
  if (skinFulfilling.has(qid)) return res.status(409).json({ ok: false, error: 'busy' });
  skinFulfilling.add(qid);
  try {
    if (state.done[qid]) return res.json({ ok: true, dup: true });
    if (pend && String(pend.uid) !== uid) return res.status(400).json({ ok: false, error: 'uid_mismatch' });
    const skin = String((pend && pend.body && pend.body.skin) || b.id || '');
    const need = skinGram(skin);
    if (!need) return res.status(400).json({ ok: false, error: 'unknown_skin' });
    const crown = Number(b.crown) || 0;
    // Счёт из нашего state засчитывается по своей сумме (в т.ч. открытые до 04.12 ~23:00 UTC счета на 1000 CROWN —
    // старая цена, оплаченное не теряем). Без нашего счёта (state потерян) — только счёт на полную цену в GRAM
    // или старый счёт на 1000 CROWN.
    if (!pend && !(gram >= need * 0.97) && !(crown >= 970)) return res.status(400).json({ ok: false, error: 'price_mismatch' });
    const g = await grantPaidSkin({ qid, tid: uid, skin, gram, crown, payIn: b.payIn, paid: b.paid, rebuy: !!(pend && pend.rebuy) });
    let credited = 0, result;
    if (g.result === 'already_owned') {
      // Скин уже был (оплачены два счёта): как в остальных покупках CrownPay — оплата остаётся игроку кредитом TON.
      const player = db.getPlayer(uid);
      if (player) { db.updatePlayer(uid, { tons: +((Number(player.tons) || 0) + gram).toFixed(4) }); credited = gram; }
      result = { status: 409, body: { ok: false, error: 'already_owned', creditedTon: credited } };
    } else {
      result = { status: 200, body: { ok: true, skin, owned: g.owned } };
    }
    state.done[qid] = { uid, gram, crown, payIn: b.payIn, paid: b.paid, creditedAt: now(), credited, path: SKIN_BUY_PATH, body: { skin }, initData: '', title: pend ? pend.title : b.title, skin: g.result, result: { ...result, at: now() } };
    delete state.pending[qid];
    save();
    console.log(`[crownpay] ✅ ${uid} оплатил ${b.paid} ${String(b.payIn || '').toUpperCase()} по счёту ${qid} → скин ${skin}: ${g.result}${credited ? `, кредит ${credited} TON` : ''}`);
    res.json({ ok: true, skin, result: g.result, credited });
  } catch (e) {
    console.error('[crownpay] скин fulfil', qid, e.message);
    res.status(500).json({ ok: false, error: 'grant_failed' });
  } finally { skinFulfilling.delete(qid); }
}

router.post('/quote', async (req, res) => {
  if (String(req.body?.path || '') === SKIN_BUY_PATH) return skinQuote(req, res);
  const tid = String(req.telegramId || '');
  if (!crownpayEnabled(tid)) return res.status(403).json({ ok: false, error: 'crownpay_off' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ ok: false, error: 'no_player' });
  const pathname = String(req.body?.path || ''), body = req.body?.body || {};
  const pay = req.body?.pay === 'crown' ? 'crown' : 'gram';
  const wallet = String(req.body?.wallet || '');
  const pr = priceFor(player, pathname, body);
  if (!pr || !(pr.gram > 0)) return res.status(400).json({ ok: false, error: 'not_priced' });
  try {
    const r = await fetch(HUB + '/api/crownpay/quote', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CrownPay-Key': KEY },
      body: JSON.stringify({ game: 'cv', uid: tid, gram: pr.gram, kind: pathname, id: String(body.building_id || body.itemId || body.planId || body.packId || body.kind || ''), title: pr.title, pay, wallet, callback: CALLBACK }),
      signal: AbortSignal.timeout(15000),
    });
    const q = await r.json();
    if (!q || !q.ok) return res.status(502).json({ ok: false, error: (q && q.error) || 'hub_failed', detail: q && q.detail });
    state.pending[q.qid] = { uid: tid, path: pathname, body, initData: req.headers['x-telegram-init-data'] || '', gram: pr.gram, crown: q.crown, pay, title: pr.title, at: now() };
    save();
    console.log(`[crownpay] счёт ${q.qid} ${tid} ${pathname} ${pr.gram} GRAM / ${q.crown} CROWN (${pay})`);
    res.json({ ok: true, qid: q.qid, gram: pr.gram, crown: q.crown, rate: q.rate, pay, title: pr.title, to: q.to, amount: q.amount, payload: q.payload, comment: q.comment });
  } catch (e) { res.status(502).json({ ok: false, error: 'hub_unreachable', detail: e.message }); }
});

router.get('/status/:qid', (req, res) => {
  const tid = String(req.telegramId || '');
  const qid = String(req.params.qid || '');
  const d = state.done[qid];
  if (d) { if (String(d.uid) !== tid) return res.status(403).json({ ok: false }); return res.json({ ok: true, paid: true, replayed: !!d.result, result: d.result || null, gram: d.gram, crown: d.crown }); }
  const p = state.pending[qid];
  if (!p || String(p.uid) !== tid) return res.status(404).json({ ok: false, error: 'unknown' });
  res.json({ ok: true, paid: false, replayed: false });
});

// ── Callback хаба (по ключу, без telegramAuth): зачисление + повтор ──
export const crownpayFulfilRouter = Router();
crownpayFulfilRouter.post('/', (req, res) => {
  if (!KEY || (req.headers['x-crownpay-key'] || '') !== KEY) return res.status(403).json({ ok: false, error: 'forbidden' });
  const b = req.body || {};
  const qid = String(b.qid || ''), uid = String(b.uid || ''), gram = +Number(b.gram || 0).toFixed(4);
  if (!qid || !/^\d{5,}$/.test(uid) || !(gram > 0)) return res.status(400).json({ ok: false, error: 'bad_body' });
  if (state.done[qid]) return res.json({ ok: true, dup: true });
  { const ps = state.pending[qid] || null; if ((ps && ps.path === SKIN_BUY_PATH) || (!ps && String(b.kind || '') === SKIN_BUY_PATH)) return fulfilSkin(res, { qid, uid, gram, pend: ps, b }); }
  const player = db.getPlayer(uid);
  if (!player) return res.status(404).json({ ok: false, error: 'no_player' });
  const pend = state.pending[qid] || null;
  const newTons = +((Number(player.tons) || 0) + gram).toFixed(4);
  db.updatePlayer(uid, { tons: newTons });
  state.done[qid] = { uid, gram, crown: Number(b.crown) || 0, payIn: b.payIn, paid: b.paid, creditedAt: now(), path: pend ? pend.path : null, body: pend ? pend.body : null, initData: pend ? pend.initData : '', title: pend ? pend.title : b.title };
  delete state.pending[qid];
  save();
  console.log(`[crownpay] ✅ ${uid} оплатил ${b.paid} ${String(b.payIn || '').toUpperCase()} по счёту ${qid} (${gram} GRAM / ${b.crown} CROWN) → кредит ${gram} TON, повтор ${pend ? pend.path : '—'}`);
  res.json({ ok: true, credited: gram, replay: pend ? pend.path : null });
  if (pend) setTimeout(() => replay(qid).catch(() => {}), 50);
});

export default router;
