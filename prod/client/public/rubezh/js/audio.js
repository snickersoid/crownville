// Sounds of the quest: small mp3 from ./sfx + synthesised bells. No dependencies.
// Nothing is created before the first gesture; every call is safe before that and when WebAudio is missing.
const KEY = 'rz_snd', BASE = new URL('../sfx/', import.meta.url).href;

// name -> files, default volume, least gap between two plays (ms), most voices at once
const S = {
  bow: [['bow_0', 'bow_1'], .32, 55, 4], arrow: [['arrow_fly_0'], .22, 90, 3], hit: [['arrow_hit_0'], .3, 60, 4],
  ballista: [['ballista_0', 'ballista_1'], .5, 90, 3], clash: [['clash_0', 'clash_1', 'clash_2'], .3, 110, 3],
  coins: [['coins_0'], .32, 70, 4], horn: [['horn'], .6, 1500, 1], drums: [['drums'], .5, 3000, 1],
  boom: [['boom_0', 'boom_2'], .55, 120, 3], giant: [['giant_0', 'giant_1'], .6, 500, 2], roar: [['roar_0'], .7, 700, 1],
  thud: [['thud_0'], .5, 90, 3], wood: [['wood_break_0', 'wood_fall'], .5, 120, 3], hammer: [['hammer_1', 'hammer_2'], .4, 80, 3],
  kill: [['kill_0'], .3, 90, 3], fire: [['fire_0'], .4, 250, 2],
};
const ALIAS = { shoot: 'bow', coin: 'coins', sword: 'clash', stomp: 'thud', build: 'hammer', gate: 'wood', break: 'wood', die: 'kill', explosion: 'boom' };

let ctx, master, sfxBus, musBus, echo, noiseBuf, musSrc, musWant = false, musVol = .4, hooked = false;
const bufs = new Map(), last = {}, live = {}, turn = {};
let muted = false; try { muted = localStorage.getItem(KEY) === '0'; } catch { /* storage closed */ }

function load(file) {
  if (!bufs.has(file)) bufs.set(file, fetch(BASE + file + '.mp3').then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
    .then(a => new Promise((ok, no) => ctx.decodeAudioData(a, ok, no))).then(b => { bufs.set(file, b); return b; }).catch(() => { bufs.set(file, null); return null; }));
  return bufs.get(file);
}

function start() { // inside a user gesture
  if (ctx) { if (ctx.state !== 'running' && !document.hidden) ctx.resume().catch(() => {}); return true; }
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return false;
  try { ctx = new AC(); } catch { return false; }
  master = ctx.createGain(); master.gain.value = muted ? 0 : 1;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 5; master.connect(comp); comp.connect(ctx.destination);
  sfxBus = ctx.createGain(); sfxBus.connect(master); musBus = ctx.createGain(); musBus.gain.value = 0; musBus.connect(master);
  echo = ctx.createGain(); echo.gain.value = .3; const d = ctx.createDelay(1), fb = ctx.createGain(), lp = ctx.createBiquadFilter(); // cold mountain echo for bells
  d.delayTime.value = .27; fb.gain.value = .38; lp.type = 'lowpass'; lp.frequency.value = 2600; echo.connect(d); d.connect(lp); lp.connect(fb); fb.connect(d); lp.connect(sfxBus);
  ctx.resume().catch(() => {});
  for (const k in S) for (const f of S[k][0]) load(f);
  document.addEventListener('visibilitychange', () => { if (document.hidden) ctx.suspend().catch(() => {}); else ctx.resume().catch(() => {}); });
  if (musWant) runMusic();
  return true;
}

/** Hooks the first gesture; call once at boot. */
export function init() {
  if (hooked || typeof window === 'undefined') return; hooked = true;
  for (const e of ['pointerdown', 'touchend', 'keydown', 'click']) window.addEventListener(e, start, { capture: true, passive: true });
}

/** play('bow', {vol: 0..1.5, rate: 1}); true when the sound really starts. */
export function play(name, { vol = 1, rate = 1 } = {}) {
  name = ALIAS[name] || name; const s = S[name]; if (!s || !ctx || muted || ctx.state !== 'running') return false;
  const now = performance.now(); if (now - (last[name] ?? -1e9) < s[2] || (live[name] || 0) >= s[3]) return false;
  const n = turn[name] = ((turn[name] ?? -1) + 1) % s[0].length, b = bufs.get(s[0][n]); if (!b || b.then) return false;
  last[name] = now; live[name] = (live[name] || 0) + 1;
  const src = ctx.createBufferSource(), g = ctx.createGain(); src.buffer = b; src.playbackRate.value = rate * (.94 + Math.random() * .12); g.gain.value = s[1] * vol;
  src.connect(g); g.connect(sfxBus); src.onended = () => { live[name]--; g.disconnect(); }; src.start(); return true;
}

async function runMusic() {
  const b = await load('music_battle'); if (!b || !musWant || musSrc) return;
  musSrc = ctx.createBufferSource(); musSrc.buffer = b; musSrc.loop = true; musSrc.connect(musBus); musSrc.start(); fade(musVol, 1.5);
}
const fade = (v, t) => { const g = musBus.gain, n = ctx.currentTime; g.cancelScheduledValues(n); g.setValueAtTime(g.value, n); g.linearRampToValueAtTime(v, n + t); };

/** Battle music on/off; vol 0..1 */
export function music(on = true, vol = musVol) {
  musWant = !!on; musVol = vol; if (!ctx) return;
  if (on) { if (musSrc) fade(vol, .6); else runMusic(); } else if (musSrc) { const m = musSrc; musSrc = null; fade(0, .8); m.stop(ctx.currentTime + .9); }
}

export const isMuted = () => muted;
export function setMuted(v) { muted = !!v; try { localStorage.setItem(KEY, muted ? '0' : '1'); } catch { /* storage closed */ } if (ctx) master.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, .03); return muted; }
export const toggle = () => setMuted(!muted);

// ---- synthesis ------------------------------------------------------------------
const hz = m => 440 * 2 ** ((m - 69) / 12);
// one struck body: partials [ratio, level, decay]
function strike(f, at, vol, partials, attack = .003) {
  const out = ctx.createGain(); out.gain.value = vol; out.connect(sfxBus); out.connect(echo); let end = 0, left = partials.length;
  for (const [r, l, d] of partials) {
    const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f * r; g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(l, at + attack); g.gain.exponentialRampToValueAtTime(.0001, at + d);
    o.connect(g); g.connect(out); o.start(at); o.stop(at + d + .02); end = Math.max(end, d); o.onended = () => { if (!--left) out.disconnect(); };
  }
  return end;
}
const TOWER = [[.5, .5, 5], [1, .8, 3.6], [1.19, .45, 2.8], [1.5, .3, 2.2], [2, .5, 1.8], [2.74, .22, 1], [3.76, .12, .6]];
const CELESTA = [[1, .9, 1.5], [2, .16, .8], [4, .3, .5], [6.1, .06, .16]];
const ready = () => ctx && !muted && ctx.state === 'running';

/** Small sleigh-like shimmer: n quick rings */
export function bells({ n = 4, vol = 1, gap = .13 } = {}) {
  if (!ready()) return false; const t = ctx.currentTime + .01;
  if (!noiseBuf) { noiseBuf = ctx.createBuffer(1, ctx.sampleRate * .2, ctx.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  for (let i = 0; i < n; i++) {
    const at = t + i * gap, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = noiseBuf; f.type = 'bandpass'; f.frequency.value = 7200 + (i % 2) * 900; f.Q.value = 7; g.gain.setValueAtTime(.22 * vol, at); g.gain.exponentialRampToValueAtTime(.0001, at + .15);
    s.connect(f); f.connect(g); g.connect(sfxBus); s.start(at); strike(2350 + (i % 3) * 170, at, .035 * vol, [[1, 1, .3], [1.47, .7, .22], [2.09, .5, .15]]);
  }
  return true;
}

/** Midnight: `n` strokes of a tower clock, one per `gap` s; returns the length in s */
export function chimes({ n = 12, gap = 1.1, vol = 1 } = {}) {
  if (!ready()) return 0; for (let i = 0; i < n; i++) strike(196, ctx.currentTime + .02 + i * gap, (i === n - 1 ? .34 : .26) * vol, TOWER, .006); return n * gap + 4;
}

// Our own eight-bar tune in G, written for this quest: [beat, midi, level]
const TUNE = [
  [0, 79, 1], [.75, 74, .6], [1.5, 83, .9], [2.25, 81, .7], [3, 78, .8], [3.5, 74, .55], [4, 76, 1], [4.75, 83, .7], [5.5, 86, .95], [6.5, 84, .7],
  [7, 81, .8], [8, 72, .8], [8.5, 76, .6], [9, 81, .85], [9.75, 79, .7], [10.5, 88, 1], [11.5, 86, .7], [12, 78, .8], [12.75, 81, .7], [13.5, 90, .95], [14.5, 86, .7],
  [15, 91, 1], [15.33, 95, .6], [15.66, 98, .5], [16, 103, .55]];
const BASS = [[0, 55], [3, 50], [4, 52], [7, 57], [8, 48], [10.5, 52], [12, 50], [13.5, 54], [15, 43], [15, 55]];

/** Short winter jingle (celesta); returns its length in s */
export function jingle({ vol = 1, bpm = 168 } = {}) {
  if (!ready()) return 0; const b = 60 / bpm, t = ctx.currentTime + .03;
  for (const [q, m, l] of TUNE) strike(hz(m), t + q * b, .16 * l * vol, CELESTA); for (const [q, m] of BASS) strike(hz(m), t + q * b, .13 * vol, [[1, .9, 1.8], [2, .3, 1], [3, .1, .5]], .008);
  return 16 * b + 2;
}

/** State for tests and the debug panel */
export const state = () => ({ ctx: ctx ? ctx.state : 'none', muted, music: !!musSrc, loaded: [...bufs].filter(([, b]) => b && !b.then).map(([k]) => k), failed: [...bufs].filter(([, b]) => b === null).map(([k]) => k) });
export const audio = { init, play, music, setMuted, isMuted, toggle, bells, chimes, jingle, state };
export default audio;
