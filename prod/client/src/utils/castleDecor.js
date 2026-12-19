// Замки уровней на главном экране (задача Олега 2026-12-02, STAGE): во вкладке
// «Замки» окна «Оформление города» игрок ставит замок любого уровня, которого достиг
// его город (уровень Ратуши + уровень Крепости, максимум 10), в любую точку экрана.
// С 03.12 (Олег): на экране максимум ОДИН замок — «Поставить» заменяет стоящий.
// Бесплатно, сервер/экономику не трогаем — как Садоводство (utils/gardenDecor.js):
// что стоит, хранится на устройстве (localStorage cv_castles_placed) и дублируется
// в Telegram CloudStorage (как выбор скина), позиция/масштаб/зеркало — в
// useFloatDrag по ключу castle-<instId>.
// В записи только уровень: картинку (ледяную/классическую) выбирает скин при выводе.
const KEY = 'cv_castles_placed'; // массив из 0..1 записи { instId, lvl }
export const CASTLE_DECOR_EVENT = 'cv-castles-changed';
export const CASTLE_MAX_LEVEL = 10;
export const CASTLE_PLACE_LIMIT = 1; // на экране один замок

// ВРЕМЕННЫЙ ВЫКЛЮЧАТЕЛЬ (03.12, жалоба Олега «завис экран» на телефоне, причина не
// найдена): по умолчанию замки ВЫКЛЮЧЕНЫ — нет вкладки «Замки» и слоя на экране,
// сохранённый замок не трогаем. Включить для проверки: ?castles=1 (запоминается на
// устройстве, ?castles=0 — выключить) или CASTLES_DEFAULT = true.
const CASTLES_DEFAULT = true;
let castlesOn = CASTLES_DEFAULT;
if (typeof window !== 'undefined') {
  try {
    const q = /[?&]castles=([01])/.exec(window.location.search);
    if (q) localStorage.setItem('cv_castles_on', q[1]);
    const v = localStorage.getItem('cv_castles_on');
    if (v === '1' || v === '0') castlesOn = v === '1';
  } catch { /* ignore */ }
}
export function castlesEnabled() { return castlesOn; }

// Уровень города для замков: Ратуша + Крепость (та же формула, что у прежнего
// дефолтного замка VillageOverlay), 1..10.
export function castleLevelFrom(buildings) {
  const list = Array.isArray(buildings) ? buildings : [];
  const th = list.find((b) => b && b.type === 'townhall')?.level || 1;
  const fort = list.find((b) => b && b.type === 'fortress')?.level || 0;
  return Math.min(CASTLE_MAX_LEVEL, Math.max(1, th + fort));
}

// Картинки: экран — лёгкий webp (≤ ~200 КБ), окно — превью (≤ 30 КБ).
// Ключи — пути классики; skinAsset() подменяет их на ледяные по карте скина.
export const castleImg = (lvl) => `/assets/castles/castle-${lvl}.webp`;
export const castlePreview = (lvl) => `/assets/castles/castle-${lvl}-prev.webp`;
export const castleFallback = (lvl) => `/assets/village-${lvl}.png`;

const valid = (e) => e && typeof e.instId === 'string' && Number.isInteger(e.lvl) && e.lvl >= 1 && e.lvl <= CASTLE_MAX_LEVEL;

// Из старых тестов могло остаться несколько замков — оставляем ПОСЛЕДНИЙ поставленный.
function parse(raw) {
  try {
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) return arr.filter(valid).map((e) => ({ instId: e.instId, lvl: e.lvl })).slice(-CASTLE_PLACE_LIMIT);
  } catch { /* ignore */ }
  return [];
}

function read() {
  try { const raw = localStorage.getItem(KEY); if (raw) return parse(raw); } catch { /* ignore */ }
  return [];
}

function cloud() {
  try {
    const wa = window.Telegram?.WebApp;
    const cs = wa?.CloudStorage;
    if (cs && typeof cs.setItem === 'function' && (!wa.isVersionAtLeast || wa.isVersionAtLeast('6.9'))) return cs;
  } catch { /* ignore */ }
  return null;
}

// Снятый замок забывает свою позицию/размер/зеркало — новый встаёт на место по умолчанию.
function forgetLayout(instId) {
  try {
    for (const p of ['floatpos:', 'floatscale:', 'floatmirror:', 'floatrotate:', 'floathidden:']) localStorage.removeItem(`${p}castle-${instId}`);
  } catch { /* ignore */ }
}

function write(arr, { toCloud = true } = {}) {
  const clean = (arr || []).filter(valid).slice(-CASTLE_PLACE_LIMIT);
  const json = JSON.stringify(clean);
  try {
    if (clean.length) localStorage.setItem(KEY, json);
    else localStorage.removeItem(KEY);
  } catch { /* ignore */ }
  if (toCloud) {
    const cs = cloud();
    try { if (cs) cs.setItem(KEY, json, () => {}); } catch { /* ignore */ }
  }
  try { window.dispatchEvent(new Event(CASTLE_DECOR_EVENT)); } catch { /* ignore */ }
}

export function getPlacedCastles() { return read(); }
// Стартовый замок (Олег 13.12.2026): новичку ставим замок сами — сбоку от шара, уровень = уровень города, растёт с ним.
// Решаем один раз на устройстве: кто уже что-то расставил (customized) — тому не добавляем. Убрал крестиком — больше не появится.
const AUTO_KEY = 'cv_castle_auto';
export const AUTO_CASTLE_ID = 'auto';
export function autoCastleOn(customized) {
  try {
    let v = localStorage.getItem(AUTO_KEY);
    if (!v) { v = customized || localStorage.getItem(KEY) ? 'off' : 'on'; localStorage.setItem(AUTO_KEY, v); }
    return v === 'on' && !read().length;
  } catch { return false; }
}

export function getPlacedCastle() { return read()[0] || null; }

// Поставить замок уровня lvl ВМЕСТО стоящего (если стоял). Возвращает instId.
export function addCastleInstance(lvl) {
  if (!Number.isInteger(lvl) || lvl < 1 || lvl > CASTLE_MAX_LEVEL) return null;
  for (const e of read()) forgetLayout(e.instId);
  const instId = `c${lvl}-${Date.now().toString(36)}`;
  write([{ instId, lvl }]);
  return instId;
}

// Убрать замок (долгое нажатие → крестик, или «Убрать» в окне). Ничего не тратит:
// замок остаётся доступен во вкладке «Замки».
export function removeCastleInstance(instId) {
  try { localStorage.setItem(AUTO_KEY, 'off'); } catch { /* ignore */ }
  const arr = read();
  const rest = instId ? arr.filter((e) => e.instId !== instId) : [];
  arr.filter((e) => !rest.includes(e)).forEach((e) => forgetLayout(e.instId));
  write(rest);
}

// Старт: в хранилище больше одного замка (старые тесты) — оставить последний;
// на новом устройстве (локально пусто) — взять из Telegram CloudStorage.
if (typeof window !== 'undefined') {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const all = JSON.parse(raw);
      if (Array.isArray(all) && all.length > CASTLE_PLACE_LIMIT) {
        const keep = parse(raw);
        all.filter((e) => e && !keep.some((k) => k.instId === e.instId)).forEach((e) => e.instId && forgetLayout(e.instId));
        write(keep);
      }
    }
  } catch { /* ignore */ }
  try {
    const cs = cloud();
    if (cs && typeof cs.getItem === 'function' && !read().length) {
      cs.getItem(KEY, (err, val) => {
        if (err || typeof val !== 'string' || !val) return;
        const arr = parse(val);
        if (arr.length && !read().length) write(arr, { toCloud: false });
      });
    }
  } catch { /* ignore */ }
}
