// «Рубеж»: boot, input, fixed-step loop, start and finish of a battle, sounds, automatic quality.
// URL: ?lang= ?skin= ?night= ?q=low|high ?bot=1|casual|good|idle ?t=SECONDS ?shot=1 ?seed= ?cos=cape,antlers ?intro=1
//      demo only: ?bas=1..4 (age of the Basilisk; called when the battle starts by itself) ?relic=sword|shield ?grit=0..8 ?up=0..10 (training)
import * as C from './config.js';
import { createSim, TICK, dirOf, encodeLog, decodeLog } from './sim.js';
import { makeBot } from './bot.js';
import { createNet } from './net.js';
import { createUI } from './ui.js';
import { makeT, detectLang } from './text.js';
import audio from './audio.js';
import { createView } from './view.js';

const q = new URLSearchParams(location.search), $ = (id) => document.getElementById(id), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lang = detectLang(), t = makeT(lang), net = createNet(), Q = Math.SQRT1_2;
document.documentElement.lang = lang;
// autoplay and rewinding are only for the demo: a real run is always played by hand
const dev = net.demo ? { bot: q.get('bot'), t: Number(q.get('t')) || 0, shot: q.has('shot'), seed: q.get('seed'), intro: q.has('intro'), cos: q.get('cos') } : {};
const auto = !!(dev.bot || dev.t || dev.shot || dev.intro);

let V = null, view = null, sim = null, run = null, log = [], bot = null, playing = false, paused = false, frozen = false, acc = 0, lastT = 0, starting = false, endAt = 0, said = {}, hintUntil = 0, moved = 0, fpsV = 60, loading = null;
let fin = 0, finishing = null, unsent = null, saveT = 0, tipId = null, line = { k: '', t: 0, next: '' }, opening = null;
/** Nobody looks at the veil longer than this. The request itself goes on; null = no answer yet. */
const VEIL = 8000, soon = (p, ms = VEIL) => Promise.race([p, sleep(ms).then(() => null)]);

const setView = (d) => { if (!d) return; V = { ...V, ...d }; ui.setView(d); face(); };
/** The nest card shows the real model of his age: one picture, made while nothing else is drawn. */
const faces = new Set(), nestAge = () => (V && V.basilisk && V.basilisk.hatched && V.basilisk.age) || 0;
function face() { const a = nestAge(); if (!view || playing || starting || !a || faces.has(a)) return; faces.add(a); try { const url = view.portrait(a), next = a < 4 ? view.portrait(a + 1, true) : ''; if (url) ui.portrait(a, url, next); } catch (e) { console.warn('[rubezh] portrait', e); } }
// refusals that bring the fresh state: the camp shows the new price, age or keepsake at once
const FRESH = new Set(['not_hatched', 'price_changed', 'keepsake_changed', 'relic_busy', 'full', 'no_meals']);
/** An older battle that was counted or paid back while we were away. */
const setBack = (r) => { if (r && r.recovered) { const { result, reward, ok, dup, ...rest } = r.recovered; if (typeof r.recovered === 'object') setView(rest); ui.toast(t('recovered')); } if (r && r.refunded && r.ok) ui.toast(t.err('refunded')); };
/** Applies the answer of the server; tells about an error; true when all is well. */
function apply(r) {
  if (r && r.ok) { const { result, reward, setup, runId, dup, recovered, ...rest } = r; setView(rest); return true; }
  const e = (r && r.error) || 'generic'; setBack(r); if (FRESH.has(e)) { const { ok, error, need, status, ours, recovered, refunded, ...rest } = r; setView(rest); } ui.toast(t.err(e)); if (e === 'old_client') setTimeout(() => net.reload(), 1600); return false;
}
async function shop(f, okText) {
  ui.busy(true); const p = f(), done = (r) => { if (apply(r) && okText) { ui.toast(okText(r)); audio.play('coins'); } };
  try { const r = await soon(p); if (r) done(r); else { ui.toast(t('net_slow')); p.then(done); } } finally { ui.busy(false); }   // the same tap again is safe: the key of the purchase is kept
}

/** The full game is another Telegram app: opened by Telegram itself when we are inside of it. */
function openFull(url) {
  if (!url) return; try { const w = window.parent.Telegram.WebApp; if (w.initData && w.openTelegramLink) { w.openTelegramLink(url); return; } } catch { /* not in Telegram */ }
  window.open(url, '_blank', 'noopener,noreferrer');
}

const ui = createUI($('ui'), {
  t, lang, sound: !audio.isMuted(),
  onPlay: (night, bas, seen) => start(night, bas, false, seen),
  onFeed: (meal) => shop(() => net.feed(meal), () => t('ok_feed', { n: meal })), onTest: (o) => shop(() => net.test(o)),
  onUpgrade: (k, price) => shop(() => net.upgrade(k, price), (r) => t('ok_upgrade', { b: t('t_' + k), n: r.level ?? (r.upgrades || {})[k] ?? '' })),
  onBuy: (k, price) => shop(() => net.buy(k, price), () => t('ok_buy', { b: t('i_' + k) })),
  onWear: (k, on) => shop(() => net.wear(k, on)),
  onExit: async (from) => {
    if (from === 'camp') return net.close(); let slow = false;
    if (from === 'battle') { ui.busy(true); try { slow = !await soon(leave().then(() => true)); } finally { ui.busy(false); } }
    const tab = from === 'train' ? 'train' : 'play'; fin++; ui.showCamp(tab); if (slow) ui.toast(t('sent_later')); audio.music(false); if (finishing) await finishing; const v = await net.view(); if (v.ok) { setView(v); if (!playing) setBack(v); }
  },
  onResend: () => { if (unsent) send(unsent); },
  onPause: () => pause(true), onResume: () => pause(false), onLink: (g) => net.link(g), onFull: openFull, onSound: (on) => audio.setMuted(!on),
});

// ---------- input: floating joystick and keys ----------
const joy = (() => {
  const c = document.createElement('canvas'), S = 168; c.width = c.height = S * 2; c.style.cssText = `position:fixed;width:${S}px;height:${S}px;left:0;top:0;pointer-events:none;display:none;z-index:2;will-change:transform`; $('stage').append(c); const g = c.getContext('2d'); g.scale(2, 2);
  return {
    hide() { c.style.display = 'none'; },
    draw(x, y, dx, dy) { c.style.display = 'block'; c.style.transform = `translate(${x - S / 2}px,${y - S / 2}px)`; g.clearRect(0, 0, S, S); g.fillStyle = 'rgba(255,255,255,.13)'; g.strokeStyle = 'rgba(255,255,255,.62)'; g.lineWidth = 3; g.beginPath(); g.arc(S / 2, S / 2, 54, 0, 7); g.fill(); g.stroke(); g.fillStyle = 'rgba(255,255,255,.82)'; g.beginPath(); g.arc(S / 2 + dx, S / 2 + dy, 24, 0, 7); g.fill(); },
  };
})();
const P = { id: null, x: 0, y: 0, dx: 0, dy: 0 }, keys = new Set(), R = 54;
const stage = $('stage'), drop = () => { P.id = null; P.dx = P.dy = 0; joy.hide(); };
stage.addEventListener('pointerdown', (e) => { if (!playing || paused || P.id !== null || e.button) return; if (view && view.inIntro) view.skipIntro(); if (view) view.skipShow(); P.id = e.pointerId; P.x = e.clientX; P.y = e.clientY; P.dx = P.dy = 0; ui.hint(null); try { stage.setPointerCapture(e.pointerId); } catch { /* old browser */ } joy.draw(P.x, P.y, 0, 0); });
stage.addEventListener('pointermove', (e) => {
  if (e.pointerId !== P.id) return; let dx = e.clientX - P.x, dy = e.clientY - P.y; const d = Math.hypot(dx, dy);
  if (d > R * 1.5) { const k = (d - R * 1.5) / d; P.x += dx * k; P.y += dy * k; dx -= dx * k; dy -= dy * k; }  // the base follows a long pull
  P.dx = dx; P.dy = dy; const k = Math.min(1, R / (Math.hypot(dx, dy) || 1)); joy.draw(P.x, P.y, dx * k, dy * k);
});
for (const e of ['pointerup', 'pointercancel', 'lostpointercapture']) stage.addEventListener(e, (v) => { if (v.pointerId === P.id) drop(); });
stage.addEventListener('contextmenu', (e) => e.preventDefault()); document.addEventListener('touchmove', (e) => { if (playing && e.cancelable && ui.mode === 'hud' && !paused) e.preventDefault(); }, { passive: false }); document.addEventListener('gesturestart', (e) => e.preventDefault());
const KEY = { KeyW: 'u', ArrowUp: 'u', KeyS: 'd', ArrowDown: 'd', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r' };
addEventListener('keydown', (e) => { const k = KEY[e.code]; if (k && playing) { keys.add(k); e.preventDefault(); if (view && view.inIntro) view.skipIntro(); if (view && !e.repeat) view.skipShow(); } if (e.code === 'Escape' && playing && !paused && ui.mode === 'hud') { pause(true); ui.showPause(); } });
addEventListener('keyup', (e) => { const k = KEY[e.code]; if (k) keys.delete(k); }); addEventListener('blur', () => { keys.clear(); drop(); });
/** Screen vector -> world direction 0..32: the camera looks from the south-east at 45 degrees. */
function inputDir() {
  let x = 0, y = 0; if (P.id !== null && Math.hypot(P.dx, P.dy) > 9) { x = P.dx; y = P.dy; } else { x = (keys.has('r') ? 1 : 0) - (keys.has('l') ? 1 : 0); y = (keys.has('d') ? 1 : 0) - (keys.has('u') ? 1 : 0); }
  return x || y ? dirOf((x + y) * Q, (y - x) * Q) : 0;
}

// ---------- loading of the 3D part ----------
const SAFE = 'rz_safe3d', mark = () => { try { localStorage.setItem(SAFE, '1'); } catch { /* private mode */ } };   // the phone lost the picture once: from now on the light picture
const quality = () => { const f = q.get('q'); if (f === 'low' || f === 'high' || f === 'safe') return f; try { if (localStorage.getItem(SAFE)) return 'safe'; } catch { /* private mode */ } const m = navigator.deviceMemory || 4, c = navigator.hardwareConcurrency || 4; return m <= 2 || c <= 3 ? 'low' : 'high'; };
function load3d() {
  if (view) return Promise.resolve(view); if (loading) return loading; const skin = (V && V.skin) || q.get('skin') || 'classic';
  loading = (async () => {
    const make = (quality) => createView({ canvas: $('gl'), look: C.SKIN_LOOK[skin] || C.SKIN_LOOK.classic, quality, season: !(V && V.season) || V.season.on !== false, onProgress: (p) => { if (ui.mode === 'load') ui.showLoading(p); } });
    const first = quality(); let v; try { v = await make(first); } catch (e) { if (first === 'safe') throw e; console.warn('[rubezh] 3d, the light picture next', e); mark(); const c = document.createElement('canvas'); c.id = 'gl'; $('gl').replaceWith(c); v = await make('safe'); }
    v.resize(); v.warm(); view = v; setTimeout(face, 60); $('gl').addEventListener('webglcontextlost', lost, { once: true }); return v;
  })();
  loading.catch(() => { loading = null; }); return loading;
}

/** The phone has taken the picture away: the battle stands still, a new scene is made and the same battle goes on. */
async function lost(e) {
  e.preventDefault(); mark(); save(); const old = view; view = loading = null; if (old) old.dispose(); drop();
  const was = playing && sim; if (was) { paused = true; audio.music(false); ui.toast(t('redraw')); }
  const c = document.createElement('canvas'); c.id = 'gl'; $('gl').replaceWith(c);
  if (!was) return;                                      // in the camp: it will be made for the next battle
  ui.busy(true);
  try { await sleep(400); await load3d(); view.newBattle(sim, dress()); view.jump(); view.frame(1e-4, 1); ui.showPause(); }
  catch (err) { console.error('[rubezh] 3d', err); ui.toast(t('e_webgl')); setTimeout(() => location.reload(), 2500); }   // the checkpoint gives the battle back
  finally { ui.busy(false); }
}
const worn = () => (dev.cos ? dev.cos.split(',') : (V && V.cosmetics && V.cosmetics.worn) || []);
const dress = () => ({ cosmetics: worn(), nest: (sim.setup.loadout.basilisk || {}).age || nestAge() });
/** How far the battle has got: kept outside of this page. */
const save = () => { saveT = 0; if (run && sim && log.length && sim.state.phase === 'play' && !auto) net.checkpoint(run.id, encodeLog(log)); };

// ---------- battle ----------
async function start(night, bas, again, seen = { basPrice: V && V.basiliskCost, attPrice: V && V.attempts ? V.attempts.nextPrice : undefined }) { // again: go on with the battle that was cut off; seen: the prices on the screen when he pressed
  if (starting) return; starting = true;
  try {
    if (!view) { ui.showLoading(.02); await sleep(30); try { await load3d(); } catch (e) { console.error('[rubezh] 3d', e); mark(); ui.showCamp('play'); ui.toast(t('e_webgl')); return; } }
    ui.busy(true); const sig = (again ? 'r' : 's') + night + !!bas, shown = { basPrice: bas ? seen.basPrice : undefined, attPrice: seen.attPrice, keepsake: V && V.keepsake && V.keepsake.tag };   // what the player saw when he pressed the button
    // one request for a battle at a time: two of them in the air could close a battle that is already paid for
    if (opening && opening.sig !== sig) { const old = opening; old.taken = true; const was = await soon(old.job); if (!was) old.taken = false; else if (!was.ok) setBack(was); if (!was || was.ok) { ui.busy(false); ui.showCamp('play'); if (was) lateStart(was); else ui.toast(t('net_slow')); return; } }
    if (!opening) { const o = opening = { sig, taken: true }; o.job = (async () => { if (finishing) await finishing; return again ? net.resume() : net.start(night, bas, shown); })().catch((e) => { console.error('[rubezh] start', e); return { ok: false, error: 'network' }; }).then((r) => { if (opening === o) opening = null; if (!o.taken) lateStart(r); return r; }); }
    const o = opening; o.taken = true; const r = await soon(o.job); ui.busy(false);           // the attempt is spent only when the game is ready to run
    if (!r) { o.taken = false; ui.showCamp('play'); ui.toast(t(net.pending() ? 'sent_later' : 'net_slow')); return; }
    if (!r.ok) { ui.showCamp('play'); if (r.waits && r.error === 'network') { setBack(r); ui.toast(t('sent_later')); } else apply(r); return; }
    const { ok, runId, setup, log: was, resumed, recovered, leftMs, ...rest } = r; setView(rest); setBack({ ok, recovered }); begin(setup, runId, false, was);
  } finally { starting = false; ui.busy(false); }
}
/** The battle was opened after we had stopped waiting: it is paid for, so it is offered, not thrown at the player. */
function lateStart(r) {
  if (!r.ok) { setBack(r); return; } const { ok, runId, setup, log: was, resumed, recovered, leftMs, ...rest } = r; setView(rest); setBack({ ok, recovered });
  if (!playing && ui.mode === 'camp') ui.offer(t('rs_q'), t('rs_yes'), t('rs_no'), () => start(setup.night, !!setup.loadout.basilisk, true));
}
function begin(setup, runId, quick, was) {
  fin++; unsent = null; saveT = 0; tipId = null; line = { k: '', t: 0, next: '' };
  sim = createSim(setup); run = { id: runId, night: sim.setup.night }; log = []; if (was) { try { for (const d of decodeLog(was)) { if (sim.state.phase === 'end') break; log.push(d); sim.step(d); } } catch (e) { console.warn('[rubezh] log', e); sim = createSim(setup); log = []; } if (!log.length) was = null; } acc = 0; endAt = 0; said = {}; hintUntil = 0; moved = 0; paused = false; frozen = false; drop(); keys.clear();
  view.newBattle(sim, dress()); if (was) view.jump(); else if (!quick) view.mode('intro');
  bot = dev.bot || (dev.t && 'casual') ? makeBot(dev.bot === '1' || !dev.bot ? 'casual' : dev.bot, setup.seed) : null;
  ui.showHud(); hud(); playing = true; lastT = performance.now(); if (!quick && !was) { audio.play('horn', { vol: .7 }); audio.music(true, .34); } Q9.reset();
  if (was) { moved = 9; view.frame(1e-4, 1); if (sim.state.phase === 'play') { pause(true); ui.showPause(); } else if (sim.state.phase === 'end') { playing = false; finish(); } }
}
async function leave() { // giving up counts as a defeat: the server has already taken the attempt
  playing = false; paused = false; const r = run; run = null; if (!r || !sim) return;
  const a = await net.finish(r.id, encodeLog(log), net.demo ? { ...sim.result(), win: false } : undefined); if (a.ok) { const { result, reward, ...rest } = a; setView(rest); }
}
function pause(on) { if (!playing && on) return; paused = on; drop(); keys.clear(); if (on) save(); if (on) audio.music(false); else { lastT = performance.now(); acc = 0; if (playing) audio.music(true, .34); } }
/** The battle has ended, or is won and only the lights are left: its log must not depend on the next seconds. */
function seal() { if (!run || !sim || auto || sim.state.phase === 'play') return; while (sim.state.phase !== 'end') { log.push(0); sim.step(0); } net.stash(run.id, encodeLog(log)); }
/** An old result is sent again by itself while the player is in the camp. */
async function resend() { if (playing || starting || finishing || opening || ui.mode !== 'camp' || !net.pending()) return; const v = await net.view(); if (v.ok) { setView(v); setBack(v); } }
net.onLate((r) => { if (r.ok) { setBack({ ok: true, recovered: r }); return; } ui.toast(t.err('refunded')); });
setInterval(resend, 30000); addEventListener('online', resend);
function finish() {
  const r = run, res = sim.result(); run = null; if (!r) return; const base = { win: res.win, night: r.night, result: res, advice: res.win ? null : sim.advice(), called: !!sim.setup.loadout.basilisk };
  audio.music(false); if (res.win) audio.jingle(); send({ id: r.id, log: encodeLog(log), base, res });
}
/** Sends the battle to the server. A reply that comes when another battle is on only refreshes the numbers of the camp. */
function send(u) {
  const my = ++fin, here = () => my === fin && ui.mode === 'result' && !playing; unsent = null; ui.showResult({ ...u.base, waiting: true }); let answered = false;
  setTimeout(() => { if (!answered && here()) ui.showResult({ ...u.base, waiting: true, later: true }); }, VEIL);
  const p = finishing = (async () => {
    const a = await net.finish(u.id, u.log, net.demo ? u.res : undefined); answered = true;
    if (a.ok) { if (!here()) ui.toast(t('recovered')); const { result, reward, ...rest } = a, res = result || u.res; setView(rest); if (here()) ui.showResult({ ...u.base, result: res, win: res.win, reward, waiting: false }); const v = await net.view(); if (v.ok) setView(v); return; }
    const retry = !a.status || a.status >= 500 || a.status === 429 || a.status === 401 || a.status === 403; if (!here()) return;
    unsent = retry ? u : null; ui.showResult({ ...u.base, error: a.error || 'network', retry, waiting: false }); if (a.error === 'old_client') setTimeout(() => net.reload(), 2500);
  })().catch((e) => { console.error('[rubezh] finish', e); if (here()) { unsent = u; ui.showResult({ ...u.base, error: 'network', retry: true, waiting: false }); } }).finally(() => { if (finishing === p) finishing = null; });
  return p;
}

// ---------- hud, hints and sounds ----------
const DO = { recruit: 'q_recruit', garrison: 'q_garrison', barracks: 'q_barracks', knights: 'q_knights', forge: 'q_forge', townhall: 'q_townhall', treasury: 'q_treasury', tree: 'q_tree', towerUp: 'a_towerUp', weapon: 'a_weapon', tower: 'a_tower' };
const relicOf = (r) => (!r || !r.kind ? null : { kind: r.kind, f: r.kind === 'sword' ? (r.strikes + 1) / r.every : r.cool ? 1 - r.left / r.cool : 1 });
/** The line under the clock says what the arrow says; the goal we save for stays below in small letters. */
function hud() {
  const s = sim.state, z = s.quest, h = s.hint, G = s.goal, out = { coins: s.purse, clock: s.clock, wave: s.wave + 1, waves: 6, treeHp: s.tree.hp, treeMax: s.tree.max, task: '', taskN: '', taskFill: 0, taskCoin: false, sub: '', subCoin: false, relic: relicOf(s.relic) };
  if (s.phase === 'play' && view.pace === 1) {            // nothing to do while the king is shown
    const chain = z.i >= 0, name = chain ? t('q_' + z.id) : G.plot ? t(DO[G.kind] || 'q_hold') : t('q_hold');
    const paid = G.cost > 0 ? Math.min(G.cost, s.purse + G.cost - G.left) : 0, full = G.cost > 0 ? paid / G.cost : chain && z.n > 1 ? z.have / z.n : 0, n = G.cost > 0 ? `${paid}/${G.cost}` : chain && z.n > 1 ? `${Math.min(z.n, z.have)}/${z.n}` : '';
    // what the arrow shows; a new line must live for a moment, so that the text does not blink
    let k = h.kind === 'quest' || (h.plot && h.plot === G.plot) ? 'goal' : h.kind === 'help' ? 'help:' + (h.plot ? s.plots[C.PLOT_INDEX[h.plot]].kind : '') : h.kind; if (k === 'coins' && h.need <= 0) k = 'goal';
    if (k !== line.next) { line.next = k; line.t = s.time; } const over = (line.k === 'boss' && !s.boss) || (line.k === 'raiser' && s.raiser < 0) || (line.k === 'ram' && s.ram < 0) || (line.k === 'storm' && k !== 'storm'); if (!line.k || over || k === 'tree' || k === 'gate' || k === 'boss' || k === 'raiser' || k === 'ram' || k === 'wolves' || k === 'storm' || (line.k === 'coins' && h.need <= 0) || s.time - line.t > .7) line.k = k; k = line.k;
    if (k !== 'tree' && said.storm != null && s.time - said.storm < 3) k = 'storm';        // right after the horn the storm is the main line, whatever the arrow does
    const main = k === 'goal' || k === 'help:' ? '' : k.startsWith('help:') ? t(DO[k.slice(5)] || 'q_hold') : k === 'coins' ? t('k_coins', { n: Math.max(1, h.need) }) : k === 'boss' ? t((s.boss ? s.boss.kind : sim.setup.night < 7 ? 5 : 6) === 5 ? 'k_boss_king' : 'k_boss_surmag') : t('k_' + k);
    if (main && main !== name) { out.task = main; if (n) { out.sub = name + ' ' + n; out.subCoin = G.cost > 0; } else if (chain) out.sub = name; } else { out.task = name; out.taskN = n; out.taskFill = full; out.taskCoin = G.cost > 0; }
    if (s.wave === 5 && (k === 'boss' || k === 'tree')) out.sub = '';
    if (k !== 'storm' && said.storm != null && s.time - said.storm < 6) { out.sub = t('k_storm'); out.subCoin = false; }   // the arrow may lead to a pad near by, the word about the storm stays
  }
  ui.updateHud(out);
}
function hints(dir, dt) {
  const s = sim.state; if (dir) moved += dt; let h = null; if (s.phase !== 'play' || dev.shot || s.wave >= 5) { ui.hint(null); tipId = null; return; }
  const kind = s.hint.kind, plot = s.hint.plot; if (moved < .6) { ui.hint(P.id === null ? 'drag' : null); tipId = null; return; } ui.hint(null);
  if (run && run.night === 1) { if (kind === 'coins' && s.time < 26 && s.coinsEarned < 6) h = 'coins'; else if (kind === 'quest' && s.quest.i === 0 && s.time < 45) h = 'plot'; }
  if (!h && s.quest.id === 'garrison' && plot === s.quest.plot) h = 'garrison';
  if (!h && kind === 'gate' && !said.rep) { hintUntil ||= s.time + 5; if (s.time < hintUntil) h = 'repair'; else said.rep = 1; }
  tipId = h ? 'h_' + h : null;
}
/** Everything that hangs over the picture: bubbles at their places, arrows at the edge, the health of the king. */
function overlay() {
  const s = sim.state, on = s.phase === 'play' && playing; if (!on) return;
  if (tipId) { const p = view.at(s.hint.x, 2.6, s.hint.z); ui.tip(p.y < 0 || p.y > p.h ? null : t(tipId), p.x, p.y); } else ui.tip(null, 0, 0);
  const b = view.boss(); ui.boss(b && b.bar ? { name: t('n_' + b.kind), hp: b.hp } : null); const m = [];
  const edge = (p, cls) => { const L = view.at(s.lord.x, 1, s.lord.z), a = Math.atan2(p.y - L.y, p.x - L.x); m.push({ x: Math.max(26, Math.min(p.w - 26, p.x)), y: Math.max(190, Math.min(p.h - 30, p.y)), a, cls }); };
  if (b && !b.seen) edge(b, 'king');
  for (const [i, cls] of [[s.raiser, 'raiser'], [s.ram, 'ram']]) if (i >= 0 && s.enemies.on[i]) { const p = view.at(s.enemies.x[i], 1.6, s.enemies.z[i]); if (p.x < 0 || p.x > p.w || p.y < 60 || p.y > p.h) edge(p, cls); }
  if (s.sneaks > 0) { const E = s.enemies; let i = -1, bd = 1e9; for (let k = 0; k < E.hi; k++) if (E.on[k] && E.sneak[k]) { const d = (E.x[k] - s.tree.x) ** 2 + (E.z[k] - s.tree.z) ** 2; if (d < bd) { bd = d; i = k; } } if (i >= 0) { const p = view.at(E.x[i], .8, E.z[i]); if (p.x < 0 || p.x > p.w || p.y < 60 || p.y > p.h) edge(p, 'wolf'); } }
  // the storm: one mark for each gate, both at the same time
  for (let g = 0; g < 2 && run && run.night >= 6; g++) { const E = s.enemies, G = s.gates[g]; let i = -1, bd = 1e9; for (let k = 0; k < E.hi; k++) if (E.on[k] && E.role[k] === C.R_STORM && C.ROUTES[E.route[k]].gate === g) { const d = (E.x[k] - G.x) ** 2 + (E.z[k] - G.z) ** 2; if (d < bd) { bd = d; i = k; } } if (i >= 0) { const p = view.at(E.x[i], 1, E.z[i]); if (p.x < 0 || p.x > p.w || p.y < 60 || p.y > p.h) edge(p, 'storm'); } }
  ui.marks(m);
}
const near = (x, z) => { const L = sim.state.lord; return Math.max(0, 1 - Math.hypot(x - L.x, z - L.z) / 24); }, once = (k, gap, f) => { const n = sim.state.time; if (said[k] != null && n - said[k] < gap) return; said[k] = n; f(); };
function hear(list) {
  let shots = 0, tower = 0, hit = 0, clash = 0, kill = 0, named = -1;
  for (const e of list) switch (e.t) {
    case 'shot': if (e.kind === 1) tower = Math.max(tower, near(e.x, e.z)); else if (e.kind !== 3) shots = Math.max(shots, near(e.x, e.z)); break;
    case 'hit': if (e.src === 'lance' || e.src === 'knight') clash = Math.max(clash, near(e.x, e.z)); else if (e.src !== 'basilisk') hit = Math.max(hit, near(e.x, e.z)); break;
    case 'kill': kill = Math.max(kill, near(e.x, e.z)); if (e.big) audio.play('boom', { vol: .9 }); break;
    case 'pick': audio.play('coins', { vol: .55, rate: 1.05 }); break; case 'pay': audio.play('coins', { vol: .8, rate: 1.2 }); break; case 'collect': audio.play('coins'); break; case 'sweep': audio.play('coins', { vol: .16, rate: 1.3 }); break;
    case 'deny': { audio.play('thud', { vol: .35, rate: 1.5 }); const p = view.at(e.x, 1.6, e.z); ui.say(t('d_' + e.why, { n: e.need }), p.x, p.y); break; }
    case 'stage': audio.play('hammer', { vol: 1.1 }); audio.bells({ n: 4 }); ui.banner(t('bn_stage', { b: t('b_' + e.kind), n: e.stage, m: e.stages }), 'gold'); break;
    // the first of its kind on this evening is called by its name, the same as on the card in the camp
    case 'threat': if (e.id === 'storm') said.storm = sim.state.time; if (!e.first || e.id === 'surmag' || e.id === 'horde') break; named = e.i; said.sn = sim.state.time; ui.banner('th_' + e.id, 'bad', 'th_' + e.id + '_s');
      if (e.id === 'wolves') audio.play('roar', { vol: .55, rate: 1.7 }); else if (e.id === 'storm') { audio.play('horn', { vol: 1.1, rate: .8 }); audio.play('drums'); } else if (e.id === 'raiser') audio.play('giant', { vol: .6, rate: 1.5 }); else audio.play('drums', { vol: .8 }); break;
    case 'raise': once('ra', 3, () => audio.play('giant', { vol: .15 + .35 * near(e.x, e.z), rate: 1.8 })); break;
    case 'stagger': audio.play('clash', { vol: .9, rate: .8 }); once('st', 9, () => ui.banner('bn_stagger', 'gold')); break;
    case 'phase': ui.banner('bn_phase', 'bad'); audio.play('giant', { vol: 1.2, rate: .8 }); audio.play('drums'); break;
    case 'relic': if (e.kind === 'shield') { ui.banner('bn_relic', 'gold'); audio.play('boom', { vol: .7, rate: 1.5 }); audio.bells({ n: 6 }); } else audio.play('clash', { vol: 1.1, rate: .7 }); break;
    case 'sneak': once('sn', 6, () => { ui.banner('bn_sneak', 'bad'); audio.play('roar', { vol: .45, rate: 1.7 }); }); break; case 'leap': audio.play('thud', { vol: .25 + .5 * near(e.x, e.z), rate: 1.3 }); break;
    case 'bells': ui.banner('bn_bells', 'gold'); audio.bells({ n: 14, gap: .08, vol: 1.4 }); break;
    case 'build': audio.play('hammer', { vol: 1.2 }); if (e.kind === 'tree') { ui.banner('bn_treelit', 'gold'); audio.bells({ n: 8 }); } break;
    case 'recruit': audio.play('horn', { vol: .35, rate: 1.35 }); audio.bells({ n: 2 }); break; case 'garrison': audio.play('thud', { vol: .5, rate: 1.3 }); break;
    case 'slam': audio.play('thud', { vol: 1.2 * near(e.x, e.z) + .2 }); break; case 'gate': if (near(sim.state.gates[e.i].x, sim.state.gates[e.i].z) > .2) audio.play('wood', { vol: .4 }); break;
    case 'gateDown': audio.play('wood', { vol: 1.3 }); once('gd', 12, () => ui.banner('bn_gate', 'bad')); break; case 'repair': audio.play('hammer', { vol: .6, rate: e.calm ? 1.25 : 1 }); break;
    case 'treeHit': once('th', 22, () => { ui.banner('bn_treehit', 'bad'); audio.play('drums', { vol: .8 }); }); break; case 'treewave': audio.bells({ n: 5 }); audio.play('fire', { vol: .7 }); break;
    case 'wave': audio.play('horn'); ui.banner(e.i === 0 ? t('bn_start') : e.i === 5 ? t('bn_last') : t('bn_wave', { n: e.i + 1 })); if (e.i === 5) audio.play('drums'); break;
    case 'bosskill': ui.banner(e.kind === 5 ? 'bn_down_king' : 'bn_down_surmag', 'gold'); audio.play('boom', { vol: 1.2 }); audio.play('coins', { vol: 1.2, rate: .9 }); audio.bells({ n: 10, gap: .07, vol: 1.3 }); break;
    case 'bossfall': setTimeout(() => audio.play('boom', { vol: 1.1, rate: .9 }), 700); break;
    case 'giant': audio.play('giant'); if (e.i !== named) ui.banner(e.kind === 5 ? 'bn_king' : e.kind === 6 ? 'bn_surmag' : 'bn_morak', 'bad'); break;
    case 'basilisk': if (e.phase === 'start') { audio.play('roar'); ui.banner('bn_basilisk', 'gold'); } else audio.play('roar', { vol: .4, rate: 1.2 }); break;
    case 'lordDown': audio.play('thud', { vol: 1.3 }); ui.banner('bn_lordDown', 'bad'); break; case 'lordUp': audio.bells({ n: 3 }); break; case 'quest': audio.bells({ n: 4 }); break;
    case 'midnight': audio.music(false); audio.chimes({ n: 6, gap: .85 }); ui.ending('win'); ui.banner('bn_midnight', 'gold'); break; case 'end': if (!e.win) { ui.ending('lose'); audio.play('boom'); audio.music(false); } break;
    default:
  }
  if (shots) audio.play('bow', { vol: shots }); if (tower) audio.play('ballista', { vol: tower * .6 }); if (clash) audio.play('clash', { vol: clash }); if (hit) audio.play('hit', { vol: hit * .8 }); if (kill) audio.play('kill', { vol: kill });
}

// ---------- automatic quality: steps down when frames are slow, never flickers back ----------
const Q9 = { a: 0, n: 0, wait: 2, reset() { this.a = this.n = 0; this.wait = 2.5; }, add(dt) { if (q.get('q') || dev.shot || dt > .25) return;   // a longer gap is a sleeping tab, not a slow phone
  if (this.wait > 0) { this.wait -= dt; return; } this.a += dt; this.n++; if (this.a < 2) return; const f = this.n / this.a; this.a = this.n = 0; if (f < 42 && view.tier < 3) { view.setTier(view.tier + (f < 24 ? 2 : 1)); this.wait = 1.5; } } };

function stepOnce() { const d = bot ? bot(sim) : inputDir(); log.push(d); sim.step(d); view.events(sim.events); return d; }
function loop(now) {
  requestAnimationFrame(loop); if (!view || !sim || paused || frozen || (!playing && ui.mode !== 'hud')) { lastT = now; return; }
  const raw = Math.max(0, (now - lastT) / 1000), dt = Math.min(.1, raw); lastT = now; fpsV += ((raw > 0 ? 1 / raw : 60) - fpsV) * .06;
  if (playing && !view.inIntro) {
    acc += dt * view.pace; let n = 0, d = 0; while (acc >= TICK && n < 4 && sim.state.phase !== 'end') { acc -= TICK; n++; d = stepOnce(); hear(sim.events); } if (n === 4 || sim.state.phase === 'end') acc = Math.min(acc, TICK);
    if (n) { hud(); hints(d, n * TICK); saveT += n * TICK; if (saveT > 5) save(); }
    if (sim.state.phase === 'end') { if (!endAt) seal(); if (!endAt) endAt = now + (sim.state.tree.hp > 0 ? 3600 : 3000); else if (now > endAt) { playing = false; finish(); } }
  }
  view.frame(dt, Math.min(1, acc / TICK)); overlay(); Q9.add(raw);
}

/** Moves the battle on without drawing (screenshots, tests); the last seconds are played with effects. */
function forward(sec, fxSec = 2.4) {
  const end = sim.state.tick + Math.round(sec / TICK), fx = end - Math.round(fxSec / TICK); view.noDraw(true); let was = false;
  while (sim.state.tick < end && sim.state.phase !== 'end') { const d = bot ? bot(sim) : 0; log.push(d); sim.step(d); if (sim.state.tick >= fx || sim.state.phase !== 'play') { if (!was) { was = true; view.jump(); } view.events(sim.events); view.frame(TICK, 1); } }
  if (sim.state.phase === 'end') { const left = Math.min(120, end - sim.state.tick); for (let i = 0; i < left; i++) view.frame(TICK, 1); } view.noDraw(false); hud(); if (sim.state.phase !== 'play') ui.ending(sim.state.tree.hp > 0 ? 'win' : 'lose');
}
window.__rz = { get sim() { return sim; }, get view() { return view; }, fps: () => Math.round(fpsV), log: () => encodeLog(log), forward: net.demo ? forward : undefined, draw: () => { if (view) { view.frame(1e-4, 1); overlay(); } }, freeze: (v) => { frozen = v; } };

document.addEventListener('visibilitychange', () => { if (document.hidden && playing && !paused && !dev.shot && sim && sim.state.phase === 'play') { pause(true); ui.showPause(); } });
addEventListener('pagehide', () => { save(); seal(); });

(async function boot() {
  audio.init(); ui.showLoading(.03); const got = await net.view(VEIL); if (got.ok) { setView(got); setBack(got); }
  requestAnimationFrame(loop);
  if (!got.ok) { ui.showCamp('play'); apply(got); if (!got.status || got.status >= 500) ui.offer(t.err(got.error || 'network'), t('again'), t('close'), () => location.reload()); return; }
  if (!auto) { ui.showCamp('play'); if (got.active) ui.offer(t('rs_q'), t('rs_yes'), t('rs_no'), () => start(got.active.setup.night, false, true)); else ui.demo(); setTimeout(() => load3d().catch((e) => console.error('[rubezh] 3d', e)), 350); return; }  // the 3D part loads while the camp is read
  await load3d(); const night = Math.max(1, Math.min(7, Number(q.get('night')) || 1)), up = q.has('up') ? Math.max(0, Math.min(10, Number(q.get('up')) | 0)) : night - 1, age = Math.max(0, Math.min(4, Number(q.get('bas')) | 0));
  const st = await net.start(night, false, { attPrice: V.attempts && V.attempts.nextPrice, keepsake: V.keepsake && V.keepsake.tag }), base = st.ok ? st.setup : { v: C.RULES_V, night, loc: 1, season: true, loadout: { city: {}, bonus: {} } }, setup = { ...base, seed: dev.seed ? Number(dev.seed) >>> 0 : base.seed || 7 };
  setup.loadout = { ...setup.loadout, basilisk: age ? { age } : null, relic: ['sword', 'shield'].includes(q.get('relic')) ? q.get('relic') : '', grit: Math.max(0, Math.min(8, Number(q.get('grit')) | 0)) };
  if (up) setup.loadout.training = Object.fromEntries(C.TRACKS.map((k) => [k, up]));
  begin(setup, st.ok ? st.runId : 'demo:none', !dev.intro); if (dev.shot) { frozen = true; view.clean(true); } if (dev.t) forward(dev.t);
  if (dev.shot) { view.frame(1e-4, 1); view.frame(1e-4, 1); overlay(); window.__done = 1; }
})().catch((e) => { console.error('[rubezh] boot', e); ui.showCamp('play'); ui.toast(t('e_webgl')); });
