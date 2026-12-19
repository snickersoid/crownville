// Титульные здания — игрок долгим нажатием на карточку здания может
// «прикрепить» его на главную страницу вместо стандартного замка/деревни
// (задача Олега 2026-08-11). С 2026-08-26 можно закрепить ДО 3 зданий, каждое
// таскается и масштабируется щипком (см. useFloatDrag pinch). Храним выбор
// локально на устройстве, чтобы не трогать сервер/экономику; VillageOverlay
// слушает событие и перерисовывается.
const KEY = 'cv_title_buildings';       // новый формат: массив до 3 записей
const OLD_KEY = 'cv_title_building';     // legacy: одиночная запись
export const TITLE_BUILDING_EVENT = 'cv-title-building-changed';
export const MAX_TITLE_BUILDINGS = 3;

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return arr.filter((e) => e && e.type).slice(0, MAX_TITLE_BUILDINGS);
    }
    // Миграция со старого одиночного формата.
    const old = localStorage.getItem(OLD_KEY);
    if (old) {
      const e = JSON.parse(old);
      if (e && e.type) return [{ type: e.type, icon: e.icon }];
    }
  } catch {}
  return [];
}

function write(arr) {
  try {
    const clean = (arr || []).filter((e) => e && e.type).slice(0, MAX_TITLE_BUILDINGS);
    if (clean.length) localStorage.setItem(KEY, JSON.stringify(clean));
    else localStorage.removeItem(KEY);
    localStorage.removeItem(OLD_KEY);
  } catch {}
  try { window.dispatchEvent(new Event(TITLE_BUILDING_EVENT)); } catch {}
}

export function getTitleBuildings() {
  return read();
}

export function isTitleBuilding(type) {
  return read().some((e) => e.type === type);
}

// Переключить закрепление здания. Возвращает { pinned, full }:
//  pinned=true  — здание закреплено этим вызовом;
//  full=true    — уже 3 закреплённых, добавить нельзя (здание НЕ было закреплено).
export function toggleTitleBuilding(entry) {
  if (!entry || !entry.type) return { pinned: false, full: false };
  const arr = read();
  const idx = arr.findIndex((e) => e.type === entry.type);
  if (idx >= 0) { arr.splice(idx, 1); write(arr); return { pinned: false, full: false }; }
  if (arr.length >= MAX_TITLE_BUILDINGS) return { pinned: false, full: true };
  try { localStorage.removeItem('floathidden:title-building-' + entry.type); } catch {} // раньше спрятали крестиком — снова видно
  // новое здание ставим соразмерно замку (было в полтора раза крупнее); тройной тап — крупный вид
  try { const k = 'floatscale:title-building-' + entry.type; if (!localStorage.getItem(k)) localStorage.setItem(k, window.innerHeight < 700 ? '0.5' : '0.68'); } catch {}
  arr.push({ type: entry.type, icon: entry.icon });
  write(arr);
  return { pinned: true, full: false };
}

// Совместимость со старым API (одиночное здание).
export function getTitleBuilding() {
  return read()[0] || null;
}
export function setTitleBuilding(entry) {
  if (entry && entry.type) {
    const arr = read();
    if (!arr.some((e) => e.type === entry.type) && arr.length < MAX_TITLE_BUILDINGS) {
      arr.push({ type: entry.type, icon: entry.icon });
      write(arr);
    }
  } else {
    write([]);
  }
}

export function clearTitleBuilding() {
  write([]);
}
