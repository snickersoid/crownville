// Живая оборона (17.12.2026, Олег: «чтобы на меня нападали живые люди», «кати сразу на прод»).
// Если цель PvP-атаки сейчас в игре — бой не решается мгновенно, а идёт вживую: сервер крутит тот же движок
// «Битвы за долину» (client/.../valley/index.html, без картинки, в отдельном vm-контексте), принимает ходы
// обоих игроков, за отсутствующего играет компьютер. Победитель подставляется в старый расчёт /api/battle/start
// (грабёж склада, потери, обидчики, месть — без изменений). Выключатель без пересборки: настройка live_def_off=1.
import vm from 'node:vm';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import db from './db.js';
import { squadSplit, troopsOfSquads } from './wave-battle.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PAGE_PATHS = [
  path.join(HERE, '../client/dist/valley/index.html'),
  path.join(HERE, '../client/public/valley/index.html'),
  '/app/client/dist/valley/index.html',
];
const ONLINE_SEC = 15;          // «в сети» = опрашивал тревогу последние 15 с
const AWAY_SEC = 8;             // сторона молчит 8 с → за неё играет компьютер
// Автозащита (Дрон 20.12): если защитник в сети, но не принял бой, оборона ведётся автоматически всей армией.
// Прежняя пауза DEF_JOIN_GRACE_MS=60с (Олег 19.12) держала защитника пассивным «человеком» до входа — слабый сносил
// ворота катапультами, пока армия не вышла. Теперь за не вошедшего защитника сразу играет ИИ; если он зайдёт — управление отдаётся ему.
// Вернуть паузу: вернуть DEF_JOIN_GRACE_MS и в tick() для side 'D' держать 'human', пока !defJoined && now-created < GRACE.
const TICK = 0.1;               // шаг сервера, с
const MAX_MATCH_MS = 4 * 60 * 1000;

const online = new Map();       // tid -> ms последнего опроса
const matches = new Map();      // id -> match
let SRC = null;

export function liveOff() { try { const v = db.getSetting('live_def_off'); return v === 1 || v === true || v === '1'; } catch { return false; } }
export function markOnline(tid) { if (tid) online.set(String(tid), Date.now()); if (online.size > 50000) online.clear(); }
export function isOnline(tid) { const t = online.get(String(tid)); return !!t && Date.now() - t < ONLINE_SEC * 1000; }
function busyOf(tid) { for (const m of matches.values()) if (!m.over && (m.atk === tid || m.def === tid)) return m; return null; }

function pageScript() {
  if (SRC) return SRC;
  for (const p of PAGE_PATHS) {
    try {
      const html = fs.readFileSync(p, 'utf8');
      const a = html.lastIndexOf('<script>'), b = html.lastIndexOf('</script>');
      if (a > 0 && b > a) { SRC = html.slice(a + 8, b); return SRC; }
    } catch { /* следующий путь */ }
  }
  throw new Error('valley page not found');
}
// Заглушка браузера: любой DOM/canvas-вызов возвращает её же, числа — 0.
function stub() {
  const f = function () {};
  const p = new Proxy(f, {
    get(t, k) {
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === Symbol.iterator) return function* () {};
      if (k === 'then') return undefined;
      if (k === 'length' || k === 'width' || k === 'height') return 1;
      return p;
    },
    set() { return true; },
    apply() { return p; },
    construct() { return p; },
  });
  return p;
}
function makeSim(cfg, seed) {
  const s = stub();
  const ctx = {
    console, Math, JSON, Date, Number, String, Object, Array, Map, Set, Symbol, Promise, isFinite, parseFloat, parseInt,
    document: s, Image: s, localStorage: s, navigator: { language: 'ru' }, location: { origin: '' },
    requestAnimationFrame: () => 0, setTimeout: () => 0, clearTimeout: () => 0, setInterval: () => 0, fetch: () => new Promise(() => {}),
  };
  ctx.window = ctx; ctx.parent = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(pageScript(), ctx, { timeout: 2000 });
  ctx.__cfg = cfg; ctx.__seed = seed;
  vm.runInContext("applyExt(__cfg);headless=true;AUTO=false;newGame('live',__seed);G.ctl={A:'human',D:'ai'};", ctx, { timeout: 1000 });
  return ctx;
}
const run = (m, code) => vm.runInContext(code, m.ctx, { timeout: 500 });

function tick(m) {
  if (m.over) return;
  const now = Date.now();
  for (const side of ['A', 'D']) {
    // За не вошедшего защитника (defJoined=false) сразу играет ИИ — автозащита всей армией (Дрон 20.12).
    const want = (m.auto[side] || now - (m.seen[side] || 0) > AWAY_SEC * 1000) ? 'ai' : 'human';
    run(m, `G.ctl.${side}='${want}'`);
  }
  // шаг по реальным часам (таймер Node «плавает»), кусками не больше 0.1 с — как у клиента
  let dt = Math.min(1, (now - (m.lastTick || now - TICK * 1000)) / 1000); m.lastTick = now;
  try { while (dt > 0.0001) { const d = Math.min(TICK, dt); run(m, `step(${d.toFixed(4)})`); dt -= d; if (run(m, 'G.state') !== 'battle') break; } } catch (e) { console.log('[live] step error', e.message); }
  const st = run(m, 'G.state');
  if (st !== 'battle' || now - m.created > MAX_MATCH_MS) finishMatch(m);
}

function finishMatch(m) {
  if (m.over) return;
  m.over = true; clearInterval(m.timer);
  const w = run(m, 'G.winner') || 'D';
  m.snap = JSON.parse(run(m, 'JSON.stringify(liveSnap())'));
  m.winner = w;
  // Бой пачками (Дрон 17.12): в итог идут только выпущенные в бой отряды, остальные остаются дома.
  let sent = m.body.troops;
  try {
    const left = JSON.parse(run(m, 'JSON.stringify(G.A.cards)'));
    const used = {}; for (const t of Object.keys(m.sq || {})) used[t] = Math.max(0, (m.sq[t] || 0) - (Number(left[t]) || 0));
    sent = troopsOfSquads(m.body.troops, m.sq, used);
  } catch (e) { console.log('[live] cards read', e.message); }
  if (!Object.values(sent || {}).some((v) => v > 0)) {
    m.final = { status: 409, body: { error: 'no_squads', message: 'Ты не выпустил ни одного отряда — бой не засчитан, войска целы.' } };
    console.log(`[live] ${m.id} ${m.atk}→${m.def} winner=${w} no squads sent`);
    setTimeout(() => matches.delete(m.id), 10 * 60 * 1000);
    return;
  }
  // Старый расчёт с подставленным победителем: грабёж, потери, обидчики, лимиты — как в обычном PvP.
  const req = { telegramId: m.atk, body: { ...m.body, troops: sent }, _liveResume: true, _nftPierce: m.nftPierce, _liveWinner: w === 'A' ? 'player' : 'enemy', headers: {} };
  const res = {
    statusCode: 200,
    status(c) { this.statusCode = c; return this; },
    json(b) { m.final = { status: this.statusCode, body: b }; return this; },
  };
  try { m.startHandler(req, res); } catch (e) { m.final = { status: 500, body: { error: 'live_resolve_failed', message: e.message } }; }
  if (!m.final) m.final = { status: 500, body: { error: 'live_resolve_failed' } };
  console.log(`[live] ${m.id} ${m.atk}→${m.def} winner=${w} status=${m.final.status}${m.final.status !== 200 ? ' ' + (m.final.body?.error || m.final.body?.code || '') + (m.final.body?.message ? ' :: ' + m.final.body.message : '') : ''} t=${Math.round(m.snap.t)}s`);
  setTimeout(() => matches.delete(m.id), 10 * 60 * 1000);
}

function startHandlerOf(router) {
  const layer = router.stack.find((l) => l.route && l.route.path === '/start' && l.route.methods.post);
  return layer && layer.route.stack[layer.route.stack.length - 1].handle;
}

/**
 * Зовётся в начале /api/battle/start. true — ответ уже отправлен (живой бой начат или проверка отказала).
 * sideCfg(attackerId, defenderId, sendTroops, defTroops) → cfg поля долины (крепость, улучшения, скин, сила). Синхронно.
 */
export function liveTryStart(req, res, router, sideCfg) {
  try {
    let b = req.body || {};
    const me = String(req.telegramId || '');
    if (req._liveResume || req._liveProbe || !b.liveOk || !b.targetId || liveOff()) return false;
    const target = String(b.targetId);
    if (!isOnline(target) || target === me) return false;
    if (busyOf(target)) return res.status(409).json({ error: 'Target is already being attacked', code: 'target_busy' }), true;
    if (busyOf(me)) return false;
    const handler = startHandlerOf(router);
    if (!handler) return false;
    // Войска берём с сервера, а не из клиента: после Василиска/потерь клиент шлёт старую армию → «Not enough Catapults» (Дрон 17.12).
    {
      const pt = db.getPlayer(me)?.troops || {}; const fix = {};
      for (const t of ['infantry', 'archers', 'cavalry', 'catapults']) {
        const have = Math.max(0, Math.floor(Number(pt[t]) || 0));
        fix[t] = b.waves ? have : Math.min(have, Math.max(0, Math.floor(Number(b.troops?.[t]) || 0)));
      }
      req.body = b = { ...b, troops: fix };
    }
    // Сухой прогон старого /start: все проверки (купол, щиты, лимиты, капча, месть) без расчёта боя.
    let probe = null;
    const pres = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(x) { probe = { status: this.statusCode, body: x }; return this; } };
    handler(Object.assign(Object.create(req), { telegramId: me, body: b, _liveProbe: true }), pres);
    if (!probe) return false;
    if (probe.status !== 200 || !probe.body?.liveProbe) { res.status(probe.status).json(probe.body); return true; }
    if (!probe.body.isPvP || String(probe.body.defenderId) !== target) return false;
    if (probe.body.vasilisk) return false; // замок под Василиском — не живой бой, а пачками: жжёт только выпущенное (Дрон 17.12)
    const cfgX = sideCfg(me, target, probe.body.sendTroops, probe.body.opponentTroops);
    const id = `L${me}_${Date.now()}`;
    const seed = (Math.random() * 1e9) | 0;
    const sq = squadSplit(probe.body.sendTroops);
    const cfg = { ...cfgX, mode: 'attack', atkTroops: probe.body.sendTroops, defTroops: probe.body.opponentTroops, sqA: sq };
    const m = {
      id, atk: me, def: target, body: { ...b, troops: probe.body.sendTroops, waves: false }, sq, nftPierce: probe.body.nftPierce === true, created: Date.now(), seen: { A: Date.now(), D: 0 }, auto: { A: false, D: false },
      atkName: probe.body.playerName || 'Лорд', defName: probe.body.opponentName || 'Лорд', cfg, startHandler: handler, over: false,
    };
    m.ctx = makeSim(cfg, seed);
    m.timer = setInterval(() => { try { tick(m); } catch (e) { console.log('[live] tick', e.message); finishMatch(m); } }, TICK * 1000);
    matches.set(id, m);
    console.log(`[live] start ${id} ${me}→${target}`);
    res.json({ live: true, liveId: id, side: 'A', cfg: { ...cfg, enemyName: m.defName, live: { id, side: 'A' } } });
    return true;
  } catch (e) {
    console.log('[live] start failed, обычный бой:', e.message);
    return false;
  }
}

// ── для /api/td3 ──
export function alertFor(tid) {
  markOnline(tid);
  for (const m of matches.values()) if (!m.over && m.def === String(tid) && !m.defJoined) return { id: m.id, attackerName: m.atkName };
  return null;
}
export function joinAsDefender(tid, id) {
  const m = matches.get(String(id));
  if (!m || m.def !== String(tid)) return null;
  m.defJoined = true; m.seen.D = Date.now();
  return { ...m.cfg, mode: 'defense', enemyName: m.atkName, live: { id: m.id, side: 'D' }, over: m.over };
}
export function stateFor(tid, id) {
  const m = matches.get(String(id));
  if (!m) return { gone: true };
  const side = m.atk === String(tid) ? 'A' : m.def === String(tid) ? 'D' : null;
  if (!side) return { gone: true };
  m.seen[side] = Date.now();
  const snap = m.over ? m.snap : JSON.parse(run(m, 'JSON.stringify(liveSnap())'));
  const out = { snap, over: m.over, winner: m.winner || null };
  if (m.over) {
    out.final = side === 'A' ? m.final : { status: m.final?.status, body: { winner: m.final?.body?.winner === 'player' ? 'enemy' : 'player', loot: m.final?.body?.rewards || null, error: m.final?.body?.error || null } };
  }
  return out;
}
export function command(tid, id, c) {
  const m = matches.get(String(id));
  if (!m || m.over) return { ok: false };
  const side = m.atk === String(tid) ? 'A' : m.def === String(tid) ? 'D' : null;
  if (!side) return { ok: false };
  m.seen[side] = Date.now();
  const TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
  const ABS = side === 'A' ? ['volley', 'rush'] : ['logs', 'tar', 'repair', 'sortie'];
  const lane = Math.max(0, Math.min(2, Number(c.lane) || 0));
  if (c.k === 'auto') { m.auto[side] = !!c.v; return { ok: true }; }
  if (c.k === 'spawn' && TYPES.includes(c.v)) return { ok: !!run(m, `spawn('${side}','${c.v}',${lane})`) };
  if (c.k === 'ab' && ABS.includes(c.v)) return { ok: !!run(m, `ability('${side}','${c.v}',${lane})`) };
  return { ok: false };
}
