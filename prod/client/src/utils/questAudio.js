// Звуковое сопровождение квеста «Спящий Василиск» (Olegka STAGE 2026-08-18).
// Таверна — средневековая флейта (мелодичный луп), схватка с Василиском —
// звуки прыжков и атак. Всё синтезируется через Web Audio API (готовых аудио-
// ассетов флейты в проекте нет), поэтому не тянем бинарники и не зависим от них.
//
// Olegka: «при входе если включённая музыка или выключенная — включи музыкальное
// сопровождение при Общении в таверне». Поэтому флейта играет НЕЗАВИСИМО от
// глобального тумблера музыки — но громкость берём из настроек игрока (cv_vol).

let ctx = null;

function getVolume() {
  try {
    const v = localStorage.getItem('cv_vol');
    return v !== null ? JSON.parse(v) / 100 : 0.2;
  } catch {
    return 0.2;
  }
}

function isSfxOn() {
  try {
    const v = localStorage.getItem('cv_sfx');
    return v !== null ? JSON.parse(v) : true;
  } catch {
    return true;
  }
}

function ac() {
  if (ctx) return ctx;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  } catch {
    return null;
  }
  return ctx;
}

function resume() {
  const a = ac();
  if (a && a.state === 'suspended') a.resume().catch(() => {});
  return a;
}

// ————— Средневековая флейта (таверна) —————
// Спокойная мелодия в дорийском ладе (ре-дорийский), которую нарочно ведём как
// деревянную флейту: чистая волна (triangle) + мягкая атака/спад + лёгкое вибрато.
const D_DORIAN = { D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.0, A4: 440.0, B4: 493.88, C5: 523.25, D5: 587.33 };
// [нота, длительность в долях]. Неспешный медиевальный наигрыш.
const FLUTE_MELODY = [
  ['D4', 1], ['F4', 1], ['A4', 1], ['G4', 1],
  ['F4', 1], ['E4', 1], ['D4', 2],
  ['A4', 1], ['C5', 1], ['D5', 2],
  ['C5', 1], ['A4', 1], ['G4', 1], ['F4', 1],
  ['E4', 1], ['G4', 1], ['F4', 1], ['E4', 1],
  ['D4', 3], [null, 1],
];
const BEAT = 0.42; // секунд на долю
// Громкость флейты в таверне. Olegka STAGE 2026-08-18: «сделай флейту громче» —
// подняли множитель 0.35 → 0.62.
const FLUTE_VOL_MULT = 0.62;

let fluteTimer = null;
let fluteMaster = null;
let fluteStopped = true;

function playFluteNote(a, freq, start, dur, vol) {
  if (!freq) return;
  const osc = a.createOscillator();
  const gain = a.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, start);

  // Лёгкое вибрато для «дыхания» флейты
  const vib = a.createOscillator();
  const vibGain = a.createGain();
  vib.frequency.setValueAtTime(5, start);
  vibGain.gain.setValueAtTime(freq * 0.008, start);
  vib.connect(vibGain).connect(osc.frequency);
  vib.start(start);
  vib.stop(start + dur + 0.05);

  // Мягкая огибающая (дерево, не резкий орган).
  // exponentialRampToValueAtTime падает в WebKit (iOS), если целевое значение = 0
  // («value cannot be 0») — а vol=0, когда громкость в настройках выставлена в 0.
  // Кламп к крошечному эпсилону: звук всё равно неслышим, но приложение не крашится.
  const peak = Math.max(vol, 0.0001);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.06);
  gain.gain.setValueAtTime(peak, start + dur * 0.6);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

  osc.connect(gain).connect(fluteMaster);
  osc.start(start);
  osc.stop(start + dur + 0.05);
}

function scheduleFluteLoop() {
  const a = ac();
  if (!a || fluteStopped) return;
  const vol = getVolume() * FLUTE_VOL_MULT;
  if (fluteMaster) fluteMaster.gain.value = vol;
  let t = a.currentTime + 0.08;
  const loopStart = t;
  for (const [note, beats] of FLUTE_MELODY) {
    const dur = beats * BEAT;
    playFluteNote(a, note ? D_DORIAN[note] : 0, t, dur * 0.92, vol);
    t += dur;
  }
  const loopLen = (t - loopStart) * 1000;
  fluteTimer = setTimeout(scheduleFluteLoop, loopLen - 60);
}

export function startTavernFlute() {
  const a = resume();
  if (!a) return;
  if (!fluteStopped) return;
  fluteStopped = false;
  if (!fluteMaster) {
    fluteMaster = a.createGain();
    fluteMaster.gain.value = getVolume() * FLUTE_VOL_MULT;
    fluteMaster.connect(a.destination);
  }
  scheduleFluteLoop();
}

export function stopTavernFlute() {
  fluteStopped = true;
  if (fluteTimer) { clearTimeout(fluteTimer); fluteTimer = null; }
  if (fluteMaster && ctx) {
    try {
      fluteMaster.gain.cancelScheduledValues(ctx.currentTime);
      fluteMaster.gain.setValueAtTime(fluteMaster.gain.value, ctx.currentTime);
      fluteMaster.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.4);
    } catch {}
  }
}

// ————— Боевые звуки (схватка с Василиском) —————
// Прыжок — короткий восходящий «бип»; атака/огонь — резкий нисходящий рёв с шумом.
export function playJumpSfx() {
  if (!isSfxOn()) return;
  const a = resume();
  if (!a) return;
  const vol = getVolume() * 0.5;
  const t = a.currentTime;
  const osc = a.createOscillator();
  const gain = a.createGain();
  osc.type = 'square';
  osc.frequency.setValueAtTime(320, t);
  osc.frequency.exponentialRampToValueAtTime(760, t + 0.12);
  gain.gain.setValueAtTime(vol, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
  osc.connect(gain).connect(a.destination);
  osc.start(t);
  osc.stop(t + 0.18);
}

export function playAttackSfx() {
  if (!isSfxOn()) return;
  const a = resume();
  if (!a) return;
  const vol = getVolume() * 0.5;
  const t = a.currentTime;
  // тон-рёв
  const osc = a.createOscillator();
  const gain = a.createGain();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(420, t);
  osc.frequency.exponentialRampToValueAtTime(90, t + 0.22);
  gain.gain.setValueAtTime(vol * 0.9, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
  osc.connect(gain).connect(a.destination);
  osc.start(t);
  osc.stop(t + 0.28);
  // шумовой «фыр» огня
  try {
    const dur = 0.22;
    const buf = a.createBuffer(1, Math.floor(a.sampleRate * dur), a.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    const noise = a.createBufferSource();
    noise.buffer = buf;
    const ng = a.createGain();
    ng.gain.setValueAtTime(vol * 0.6, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    noise.connect(ng).connect(a.destination);
    noise.start(t);
  } catch {}
}

// ————— Фанфары победителя (Olegka STAGE 2026-08-18) —————
// Яркий торжественный наигрыш в мажоре «трубами» (sawtooth+square) при победе.
// Играет один раз, независимо от тумблера музыки, но масштабируется громкостью.
const FANFARE = [
  ['G4', 0, 0.18], ['C5', 0.16, 0.18], ['E5', 0.32, 0.18], ['G5', 0.48, 0.34],
  ['E5', 0.82, 0.14], ['G5', 0.96, 0.7],   // финальная выдержанная нота
];
const FANFARE_HZ = { G4: 392.0, C5: 523.25, E5: 659.25, G5: 783.99 };
export function playVictoryFanfare() {
  const a = resume();
  if (!a) return;
  const base = getVolume() * 0.6;
  if (base <= 0) return;
  const t0 = a.currentTime + 0.03;
  const master = a.createGain();
  master.gain.value = base;
  master.connect(a.destination);
  for (const [note, at, dur] of FANFARE) {
    const freq = FANFARE_HZ[note];
    for (const [type, mul] of [['sawtooth', 1], ['square', 0.5]]) {
      const osc = a.createOscillator();
      const g = a.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0 + at);
      g.gain.setValueAtTime(0.0001, t0 + at);
      g.gain.exponentialRampToValueAtTime(mul, t0 + at + 0.03);
      g.gain.setValueAtTime(mul, t0 + at + dur * 0.7);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
      osc.connect(g).connect(master);
      osc.start(t0 + at);
      osc.stop(t0 + at + dur + 0.05);
    }
  }
  // финальный «блеск» — короткий колокольчик
  const bell = a.createOscillator();
  const bg = a.createGain();
  bell.type = 'triangle';
  bell.frequency.setValueAtTime(FANFARE_HZ.G5 * 2, t0 + 0.96);
  bg.gain.setValueAtTime(0.5, t0 + 0.96);
  bg.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.9);
  bell.connect(bg).connect(master);
  bell.start(t0 + 0.96);
  bell.stop(t0 + 2.0);
}

// ————— Музыкальная вставка проигравшего (Olegka STAGE 2026-08-18) —————
// Печальный нисходящий мотив в миноре с низким гулом — «поражение».
const DEFEAT = [
  ['A4', 0, 0.5], ['F4', 0.5, 0.5], ['D4', 1.0, 0.6], ['A3', 1.6, 1.0],
];
const DEFEAT_HZ = { A4: 440.0, F4: 349.23, D4: 293.66, A3: 220.0 };
export function playDefeatMusic() {
  const a = resume();
  if (!a) return;
  const base = getVolume() * 0.5;
  if (base <= 0) return;
  const t0 = a.currentTime + 0.03;
  const master = a.createGain();
  master.gain.value = base;
  master.connect(a.destination);
  // низкий гул-дрон
  const drone = a.createOscillator();
  const dg = a.createGain();
  drone.type = 'sine';
  drone.frequency.setValueAtTime(110, t0);
  dg.gain.setValueAtTime(0.0001, t0);
  dg.gain.exponentialRampToValueAtTime(0.5, t0 + 0.3);
  dg.gain.setValueAtTime(0.5, t0 + 2.0);
  dg.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.8);
  drone.connect(dg).connect(master);
  drone.start(t0);
  drone.stop(t0 + 2.9);
  for (const [note, at, dur] of DEFEAT) {
    const osc = a.createOscillator();
    const g = a.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(DEFEAT_HZ[note], t0 + at);
    g.gain.setValueAtTime(0.0001, t0 + at);
    g.gain.exponentialRampToValueAtTime(0.9, t0 + at + 0.08);
    g.gain.setValueAtTime(0.9, t0 + at + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
    osc.connect(g).connect(master);
    osc.start(t0 + at);
    osc.stop(t0 + at + dur + 0.05);
  }
}

// ————— Романтическая мелодия «уезд в закат» (Olegka STAGE 2026-08-18) —————
// Тёплый нежный вальсовый наигрыш (арфа-подобный sine), лупится на время кат-сцены
// уезда рыцаря с незнакомкой в закат. Играет независимо от тумблера музыки.
const ROMANCE_HZ = { G3: 196.0, C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.0, A4: 440.0, C5: 523.25 };
const ROMANCE_MELODY = [
  ['E4', 1], ['G4', 1], ['C5', 2],
  ['A4', 1], ['G4', 1], ['E4', 2],
  ['D4', 1], ['F4', 1], ['A4', 2],
  ['G4', 1], ['E4', 1], ['C4', 2],
  [null, 1],
];
const ROMANCE_BEAT = 0.5;
let romanceTimer = null;
let romanceMaster = null;
let romanceStopped = true;

function playRomanceNote(a, freq, start, dur, vol) {
  if (!freq) return;
  // Кламп громкости к эпсилону: exponentialRampToValueAtTime(0) крашит WebKit (iOS).
  const v = Math.max(vol, 0.0001);
  const osc = a.createOscillator();
  const gain = a.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(v, start + 0.05);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(gain).connect(romanceMaster);
  osc.start(start);
  osc.stop(start + dur + 0.05);
  // мягкая октава-подложка для теплоты
  const oc = a.createOscillator();
  const og = a.createGain();
  oc.type = 'triangle';
  oc.frequency.setValueAtTime(freq / 2, start);
  og.gain.setValueAtTime(0.0001, start);
  og.gain.exponentialRampToValueAtTime(v * 0.4, start + 0.06);
  og.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  oc.connect(og).connect(romanceMaster);
  oc.start(start);
  oc.stop(start + dur + 0.05);
}

function scheduleRomanceLoop() {
  const a = ac();
  if (!a || romanceStopped) return;
  const vol = getVolume() * 0.5;
  if (romanceMaster) romanceMaster.gain.value = vol;
  let t = a.currentTime + 0.08;
  const loopStart = t;
  for (const [note, beats] of ROMANCE_MELODY) {
    const dur = beats * ROMANCE_BEAT;
    playRomanceNote(a, note ? ROMANCE_HZ[note] : 0, t, dur * 0.95, vol);
    t += dur;
  }
  const loopLen = (t - loopStart) * 1000;
  romanceTimer = setTimeout(scheduleRomanceLoop, loopLen - 60);
}

export function startSunsetRomance() {
  const a = resume();
  if (!a) return;
  if (!romanceStopped) return;
  romanceStopped = false;
  if (!romanceMaster) {
    romanceMaster = a.createGain();
    romanceMaster.gain.value = getVolume() * 0.5;
    romanceMaster.connect(a.destination);
  }
  scheduleRomanceLoop();
}

export function stopSunsetRomance() {
  romanceStopped = true;
  if (romanceTimer) { clearTimeout(romanceTimer); romanceTimer = null; }
  if (romanceMaster && ctx) {
    try {
      romanceMaster.gain.cancelScheduledValues(ctx.currentTime);
      romanceMaster.gain.setValueAtTime(romanceMaster.gain.value, ctx.currentTime);
      romanceMaster.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.5);
    } catch {}
  }
}

// ————— Падающий рёв Василиска (Olegka STAGE 2026-08-18) —————
// Когда Василиск (или игрок в его теле в «жадном» финале) проваливается в пекло —
// протяжный нисходящий РЁВ: низкий звериный рык двумя голосами + падающий
// доплеровский «свист» + шумовой хрип. Тон и свист падают вниз, будто зверь
// летит в бездну. Играет независимо от тумблера музыки, масштабируется громкостью.
export function playFallingRoar() {
  const a = resume();
  if (!a) return;
  const base = getVolume() * 0.75;
  if (base <= 0) return;
  const t0 = a.currentTime + 0.02;
  const dur = 1.5;
  const master = a.createGain();
  master.gain.value = base;
  master.connect(a.destination);

  // низкий рык — тон падает 190 → 36 Гц
  const roar = a.createOscillator();
  const rg = a.createGain();
  roar.type = 'sawtooth';
  roar.frequency.setValueAtTime(190, t0);
  roar.frequency.exponentialRampToValueAtTime(36, t0 + dur);
  rg.gain.setValueAtTime(0.0001, t0);
  rg.gain.exponentialRampToValueAtTime(0.9, t0 + 0.12);
  rg.gain.setValueAtTime(0.9, t0 + dur * 0.55);
  rg.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  roar.connect(rg).connect(master);
  roar.start(t0); roar.stop(t0 + dur + 0.05);

  // второй голос октавой ниже — «звериная» масса
  const sub = a.createOscillator();
  const sg = a.createGain();
  sub.type = 'square';
  sub.frequency.setValueAtTime(95, t0);
  sub.frequency.exponentialRampToValueAtTime(22, t0 + dur);
  sg.gain.setValueAtTime(0.0001, t0);
  sg.gain.exponentialRampToValueAtTime(0.5, t0 + 0.14);
  sg.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  sub.connect(sg).connect(master);
  sub.start(t0); sub.stop(t0 + dur + 0.05);

  // падающий «свист» (доплер) — sine 820 → 100 Гц
  const whistle = a.createOscillator();
  const wg = a.createGain();
  whistle.type = 'sine';
  whistle.frequency.setValueAtTime(820, t0);
  whistle.frequency.exponentialRampToValueAtTime(100, t0 + dur * 0.9);
  wg.gain.setValueAtTime(0.0001, t0);
  wg.gain.exponentialRampToValueAtTime(0.35, t0 + 0.1);
  wg.gain.exponentialRampToValueAtTime(0.0001, t0 + dur * 0.92);
  whistle.connect(wg).connect(master);
  whistle.start(t0); whistle.stop(t0 + dur);

  // шумовой «рёв-хрип» — понижающийся lowpass-шум
  try {
    const nd = 1.1;
    const buf = a.createBuffer(1, Math.floor(a.sampleRate * nd), a.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    const noise = a.createBufferSource();
    noise.buffer = buf;
    const nf = a.createBiquadFilter();
    nf.type = 'lowpass';
    nf.frequency.setValueAtTime(1200, t0);
    nf.frequency.exponentialRampToValueAtTime(180, t0 + nd);
    const ng = a.createGain();
    ng.gain.setValueAtTime(base * 0.5, t0);
    ng.gain.exponentialRampToValueAtTime(0.0001, t0 + nd);
    noise.connect(nf).connect(ng).connect(a.destination);
    noise.start(t0);
  } catch {}
}
