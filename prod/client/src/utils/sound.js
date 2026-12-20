const SFX_PATH = '/sounds/';
const SFX_EXT = '.wav';

const cache = {};
let musicAudio = null;
let musicName = null;
let bgAudio = null;
let bgStarted = false;

function getSetting(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v !== null ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}

function getVolume() {
  return (getSetting('cv_vol', 20) / 100);
}

function isSfxOn() {
  return getSetting('cv_sfx', true);
}

function isMusicOn() {
  return getSetting('cv_music', true);
}

function getAudio(name) {
  if (cache[name]) return cache[name];
  const audio = new Audio(`${SFX_PATH}${name}${SFX_EXT}`);
  audio.preload = 'auto';
  cache[name] = audio;
  return audio;
}

export function playSound(name) {
  if (!isSfxOn()) return;
  try {
    const audio = getAudio(name);
    audio.volume = getVolume();
    audio.currentTime = 0;
    audio.play().catch(() => {});
  } catch {}
}

// Разовый звуковой клип по ПОЛНОМУ пути (mp3/wav), в обход wav-кэша SFX.
// Синглтон: новый вызов глушит предыдущий. Используется для «ликования толпы»
// в Осаде Ходоков и в предпросмотре битвы (Olegka 2026-09-17). Уважает тумблер
// SFX и общую громкость игрока.
let clipAudio = null;
export function playClip(src, { volMult = 1, loop = false } = {}) {
  if (!isSfxOn()) return;
  try {
    stopClip();
    const audio = new Audio(src);
    audio.loop = loop;
    audio.volume = Math.min(1, getVolume() * volMult);
    audio.play().catch(() => {});
    clipAudio = audio;
  } catch {}
}

export function stopClip() {
  if (clipAudio) {
    try { clipAudio.pause(); clipAudio.currentTime = 0; } catch {}
    clipAudio = null;
  }
}

export function playMusic(name, loop = true) {
  if (!isMusicOn()) return;
  if (musicName === name && musicAudio && !musicAudio.paused) return;
  stopMusic();
  try {
    // Полный путь (mp3 из Flow Music) или имя wav из /sounds — Олег 2026-12-19
    const audio = new Audio(name.startsWith('/') ? name : `${SFX_PATH}${name}${SFX_EXT}`);
    audio.loop = loop;
    audio.volume = musicVol(name);
    pauseBgMusic(); // ярмарка/экран со своей музыкой — город молчит (Олег 2026-12-19)
    audio.play().catch(() => {});
    musicAudio = audio;
    musicName = name;
  } catch {}
}

function musicVol(name) {
  return String(name || '').startsWith('/') ? Math.min(1, getVolume() * 1.6) : getVolume() * 0.4;
}

export function stopMusic() {
  if (musicAudio) {
    try {
      musicAudio.pause();
      musicAudio.currentTime = 0;
    } catch {}
    musicAudio = null;
    musicName = null;
    if (bgStarted) resumeBgMusic();
  }
}

export function updateMusicVolume() {
  if (musicAudio) {
    musicAudio.volume = musicVol(musicName);
  }
  if (bgAudio) {
    bgAudio.volume = getVolume() * 0.3;
  }
}

function tryPlayBg() {
  if (!isMusicOn()) return;
  if (musicAudio && !musicAudio.paused) return; // играет музыка экрана — фон не включаем
  try {
    if (!bgAudio) {
      bgAudio = new Audio('/music/bg.mp3');
      bgAudio.loop = true;
      bgAudio.preload = 'auto';
    }
    bgAudio.volume = getVolume() * 0.3;
    bgAudio.play().then(() => {
      bgStarted = true;
      cleanup();
    }).catch(() => {});
  } catch {}
}

function cleanup() {
  for (const ev of ['pointerdown', 'touchstart', 'click', 'keydown']) {
    document.removeEventListener(ev, onFirstInteraction, true);
  }
}

function onFirstInteraction() {
  tryPlayBg();
}

for (const ev of ['pointerdown', 'touchstart', 'click', 'keydown']) {
  document.addEventListener(ev, onFirstInteraction, { capture: true, passive: true });
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && bgStarted && isMusicOn()) {
    tryPlayBg();
  }
});

export function startBgMusic() {
  tryPlayBg();
}

export function pauseBgMusic() {
  if (bgAudio) {
    try { bgAudio.pause(); } catch {}
  }
}

export function resumeBgMusic() {
  if (!isMusicOn() || !bgAudio) return;
  try {
    bgAudio.volume = getVolume() * 0.3;
    bgAudio.play().catch(() => {});
  } catch {}
}

export function toggleBgMusic(on) {
  if (on) {
    if (bgStarted) resumeBgMusic();
    else tryPlayBg();
  } else {
    pauseBgMusic();
  }
}


// Приглушить музыку экрана, пока говорит персонаж (гадалка) — Олег 2026-12-19
export function duckMusic(on) {
  if (musicAudio) {
    try { musicAudio.volume = musicVol(musicName) * (on ? 0.3 : 1); } catch {}
  }
}
