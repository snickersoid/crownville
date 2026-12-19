// Бой пачками (17.12.2026, Дрон: «все твои войска доступны для отправки, во время боя отправляешь пачками
// и смотришь, достаточно или нет»; потери — только с выпущенных отрядов, по родам войск с учётом контры).
// Как работает:
//  1) /api/battle/start с waves:true — пробный прогон старого /start (все проверки: купол, щиты, лимиты, капча,
//     месть), без расчёта и без записи. Открывается сессия: вся армия делится на 12 отрядов-карт, как в долине.
//  2) /api/battle/wave/deploy — игрок выпустил отряд. Сервер прибавляет его войска к выпущенным и пробным
//     прогоном старого /start (без записи) считает исход для выпущенных: хватает сил или нет. Победа фиксируется.
//  3) /api/battle/wave/finish (или сам по таймеру, если игрок ушёл) — настоящий /start на ВЫПУЩЕННЫЕ войска
//     с исходом, который игрок видел в бою. Дальше как раньше: /complete и экран итогов.
// Выключатель без пересборки: настройка wave_battle_off=1 — бой идёт по-старому (вся армия, исход сразу).
import db from './db.js';

const TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
const SQUADS = 12;                  // столько отрядов-карт у нападающего в долине
const IDLE_MS = 3 * 60 * 1000;      // нет ходов 3 мин — бой закрывается сам
const MAX_MS = 8 * 60 * 1000;       // предел сессии
const sessions = new Map();         // id -> s

export function waveOff() { try { const v = db.getSetting('wave_battle_off'); return v === 1 || v === true || v === '1'; } catch { return false; } }

// Та же раскладка армии на отряды, что в долине (client/public/valley applyExt → split): вес рода по силе.
export function squadSplit(troops, n = SQUADS) {
  const w = { infantry: 1, archers: 1.2, cavalry: 2, catapults: 4 };
  const pw = TYPES.map(t => Math.max(0, Number(troops?.[t]) || 0) * w[t]);
  const tot = pw.reduce((a, b) => a + b, 0);
  const o = {}; TYPES.forEach(t => { o[t] = 0; });
  if (!tot) return o;
  const raw = pw.map(v => v / tot * n);
  const fl = raw.map((v, i) => (pw[i] > 0 ? Math.max(1, Math.floor(v)) : 0));
  let left = n - fl.reduce((a, b) => a + b, 0);
  const ord = raw.map((v, i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0; left > 0 && k < 40; k++) { const i = ord[k % ord.length][1]; if (pw[i] > 0) { fl[i]++; left--; } }
  while (left < 0) { const i = fl.indexOf(Math.max(...fl)); fl[i]--; left++; }
  TYPES.forEach((t, i) => { o[t] = fl[i]; });
  return o;
}
// Войска в первых `used` отрядах рода: N делится на k отрядов, первые N%k отрядов на 1 больше.
export function troopsOfSquads(troops, sq, used) {
  const out = {};
  for (const t of TYPES) {
    const N = Math.max(0, Math.floor(Number(troops?.[t]) || 0)), k = Math.max(0, sq?.[t] || 0), u = Math.max(0, Math.min(k, used?.[t] || 0));
    if (!k || !u) { out[t] = 0; continue; }
    const base = Math.floor(N / k), extra = N % k;
    out[t] = base * u + Math.min(u, extra);
  }
  return out;
}
const sumT = (o) => TYPES.reduce((s, t) => s + (o?.[t] || 0), 0);

function startHandlerOf(router) {
  const layer = router.stack.find((l) => l.route && l.route.path === '/start' && l.route.methods.post);
  return layer && layer.route.stack[layer.route.stack.length - 1].handle;
}
function callStart(router, req) {
  const handler = startHandlerOf(router);
  if (!handler) return { status: 500, body: { error: 'start_handler_missing' } };
  let out = null;
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(x) { out = { status: this.statusCode, body: x }; return this; } };
  try { handler(req, res); } catch (e) { return { status: 500, body: { error: 'wave_failed', message: e.message } }; }
  return out || { status: 500, body: { error: 'wave_no_answer' } };
}
const NO_SQUADS = { status: 409, body: { error: 'no_squads', message: 'Ты не выпустил ни одного отряда — бой не засчитан, войска целы.' } };

function finishSession(s, router) {
  if (s.done) return s.final;
  s.done = true; clearTimeout(s.timer);
  const sent = troopsOfSquads(s.troops, s.sq, s.used);
  // Войска могли потратить во время боя (рынок, казармы) — отправляем не больше, чем есть сейчас.
  const now = db.getPlayer(s.atk)?.troops || {};
  for (const t of TYPES) sent[t] = Math.min(sent[t], Math.max(0, Math.floor(Number(now[t]) || 0)));
  if (sumT(sent) <= 0) {
    s.final = NO_SQUADS;
  } else {
    s.final = callStart(s.router || router, {
      telegramId: s.atk, headers: {}, body: { ...s.body, troops: sent },
      _liveResume: true, _waveSession: true, _nftPierce: s.nftPierce, _liveWinner: s.fate === 'win' ? 'player' : 'enemy',
    });
  }
  console.log(`[wave] ${s.id} ${s.atk}→${s.target} squads=${JSON.stringify(s.used)} sent=${sumT(sent)} fate=${s.fate} status=${s.final.status}${s.final.status !== 200 ? ' ' + (s.final.body?.error || '') : ''}`);
  setTimeout(() => sessions.delete(s.id), 10 * 60 * 1000);
  return s.final;
}
function arm(s) {
  clearTimeout(s.timer);
  const wait = Math.max(1000, Math.min(IDLE_MS, s.created + MAX_MS - Date.now()));
  s.timer = setTimeout(() => { try { finishSession(s); } catch (e) { console.log('[wave] auto finish', e.message); } }, wait);
}

/** Зовётся в начале /api/battle/start. true — ответ уже отправлен (сессия открыта или проверка отказала). */
export function waveTryOpen(req, res, router, sideInfo) {
  const b = req.body || {};
  if (!b.waves || req._liveResume || req._liveProbe || req._waveFate || waveOff()) return false;
  const me = String(req.telegramId || '');
  if (!me) return false;
  for (const s of sessions.values()) if (s.atk === me && !s.done) finishSession(s, router); // прошлый бой не бросаем — подводим итог
  const player = db.getPlayer(me);
  const troops = {};
  for (const t of TYPES) troops[t] = Math.max(0, Math.floor(Number(player?.troops?.[t]) || 0));
  if (sumT(troops) <= 0) { res.status(400).json({ error: 'Select at least 1 unit' }); return true; }
  // Пробный прогон старого /start на всю армию: все проверки, без расчёта и без записи.
  const probe = callStart(router, Object.assign(Object.create(req), { telegramId: me, body: { ...b, troops }, _liveProbe: true }));
  if (probe.status !== 200 || !probe.body?.liveProbe) { res.status(probe.status).json(probe.body); return true; }
  const target = String(probe.body.defenderId || '');
  if (!target) { res.status(500).json({ error: 'No available opponents' }); return true; }
  const id = `W${me}_${Date.now()}`;
  const s = {
    id, atk: me, target, created: Date.now(), router,
    body: { ...b, targetId: target, troops, waves: false, liveOk: false },
    troops, sq: squadSplit(troops), used: {}, fate: 'loss', nftPierce: probe.body.nftPierce === true,
    vasilisk: probe.body.vasilisk === true, // замок под Василиском: жжёт только выпущенный отряд (Дрон 17.12)
  };
  for (const t of TYPES) s.used[t] = 0;
  sessions.set(id, s);
  arm(s);
  const opp = probe.body.opponentTroops || {};
  const pw = sideInfo ? sideInfo(me, target, troops, opp) : { atkPow: 1, defPow: 1 };
  console.log(`[wave] open ${id} ${me}→${target} army=${sumT(troops)} squads=${JSON.stringify(s.sq)}`);
  res.json({
    wave: { id, sq: s.sq, target }, winner: null, isPvP: !!probe.body.isPvP,
    player: { username: probe.body.playerName, troops, totalTroops: sumT(troops), power: pw.atkPow },
    opponent: { username: probe.body.opponentName, troops: opp, totalTroops: sumT(opp), power: pw.defPow, vasilisk: s.vasilisk },
  });
  return true;
}

function sessionOf(req) {
  const s = sessions.get(String(req.body?.id || ''));
  if (!s || s.atk !== String(req.telegramId || '')) return null;
  return s;
}

export function waveDeploy(req, res, router) {
  const s = sessionOf(req);
  if (!s) return res.status(404).json({ error: 'wave_gone' });
  if (s.done) return res.json({ ok: false, done: true, fate: s.fate });
  const type = String(req.body?.type || '');
  if (!TYPES.includes(type)) return res.status(400).json({ error: 'bad_type' });
  if (s.used[type] >= s.sq[type]) return res.json({ ok: false, fate: s.fate, error: 'no_cards' });
  s.used[type]++;
  arm(s);
  // Василиск (Дрон 17.12): выпустил первый отряд — это уже атака. Сразу настоящий коммит: Василиск жжёт
  // только выпущенное, бой окончен. Пока не выпускал ни одного — «Дальше»/выход без потерь (no_squads).
  if (s.vasilisk) {
    const final = finishSession(s, router);
    return res.json({ ok: true, fate: 'loss', done: true, vasilisk: true, message: final?.body?.error || '' });
  }
  if (s.fate !== 'win') { // победа, раз показанная, не отбирается
    const sent = troopsOfSquads(s.troops, s.sq, s.used);
    const r = callStart(s.router || router, { telegramId: s.atk, headers: {}, body: { ...s.body, troops: sent }, _liveResume: true, _waveFate: true, _nftPierce: s.nftPierce });
    if (r.status === 200 && r.body?.waveFate) s.fate = r.body.winner === 'player' ? 'win' : 'loss';
    else console.log(`[wave] ${s.id} fate check ${r.status} ${r.body?.error || ''}`);
  }
  res.json({ ok: true, fate: s.fate, used: s.used });
}

export function waveFinish(req, res, router) {
  const s = sessionOf(req);
  if (!s) return res.status(404).json({ error: 'wave_gone', message: 'Бой уже закрыт' });
  // Отдаём итог как ответ /start (код + тело): клиент ждёт battleId прямо в теле. Раньше {status, body} уходил
  // обёрнутым в 200, экран не видел battleId и писал «Бой не засчитан», хотя бой засчитан (Николай 17.12).
  const f = finishSession(s, router);
  res.status(f.status || 200).json(f.body);
}
