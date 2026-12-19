// «Витрина королевств» (13.12.2026): снимок своей титульной для сервера.
// Раскладка зданий, замка, сада, дорожек и декора живёт на устройстве (useFloatDrag, localStorage).
// Чтобы её увидели другие игроки, снимаем положение предметов с экрана и отправляем на сервер.
//
// Единицы — пиксели портретного фона 1080×2340, который лежит на .app как cover / center top:
// предмет остаётся на том же месте КАРТИНКИ на любом экране. Часть скинов опускает фон на
// телефоне (background-position: center 10vh) — этот сдвиг тоже учитываем.
import { useEffect } from 'react';
import { getActiveSkin, skinsOwnedLoaded, isSkinViewing } from '../skins';
import { getPaths } from './gardenPath';
import { saveKingdomLayout, fetchKingdom } from '../api';
import { TITLE_BUILDING_EVENT } from './titleBuilding';
import { GARDEN_DECOR_EVENT } from './gardenDecor';
import { CASTLE_DECOR_EVENT } from './castleDecor';
import { GARDEN_PATH_EVENT } from './gardenPath';

export const BG_W = 1080;
export const BG_H = 2340;


// Где лежит фон внутри колонки .app: k — px экрана на единицу фона, ox/oy — его левый верхний угол.
export function sceneGeometry(app) {
  const w = app.clientWidth; const h = app.clientHeight;
  const k = Math.max(w / BG_W, h / BG_H);
  let oy = 0;
  const bg = app.querySelector('.skin-bg__img');
  if (bg) {
    const m = /(-?[\d.]+)px\s*$/.exec(getComputedStyle(bg).backgroundPosition || '');
    if (m) oy = Number(m[1]) || 0;
  }
  return { w, h, k, ox: (w - BG_W * k) / 2, oy };
}

const LAYOUT_ID = /^float(?:pos|scale|mirror|rotate|hidden|z):(?:title-building-|garden-(?!rail$)|castle-|xmas-)/;
const PLACED = ['cv_title_buildings', 'cv_garden_placed', 'cv_castles_placed', 'cv_garden_paths_v2'];
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };

// Отпечаток раскладки ЭТОГО устройства: меняется, только когда игрок что-то переставил.
function layoutSignature() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && (LAYOUT_ID.test(k) || PLACED.includes(k))) out.push(`${k}=${localStorage.getItem(k)}`);
    }
  } catch { return null; }
  const lvl = document.querySelector('#root .app [data-castle-lvl]')?.getAttribute('data-castle-lvl'); // замок растёт сам
  out.push(`v3|${lvl || ''}`);
  out.sort();
  let h = 5381; const s = out.join('\n');
  for (let i = 0; i < s.length; i += 1) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `${s.length}.${h.toString(36)}`;
}

// Снять раскладку с экрана. null — экран ещё не готов (картинки грузятся).
export function captureLayout() {
  const app = document.querySelector('#root .app');
  const view = app && app.querySelector('.village-view');
  if (!app || !view || !app.clientWidth || !app.clientHeight) return null;
  const g = sceneGeometry(app);
  const a = app.getBoundingClientRect();
  const zoom = a.width / app.clientWidth || 1;        // сцену могли приблизить (режим сада)
  const ux = (px) => (px - g.ox) / g.k; const uy = (px) => (px - g.oy) / g.k;
  const found = [];
  for (const node of app.querySelectorAll('[data-kv]')) {
    const [t, ...rest] = node.getAttribute('data-kv').split(':'); const id = rest.join(':');
    const floatId = node.getAttribute('data-kv-float') || '';
    const off = node.style.display === 'none';
    if (t === 'x' && off) { found.push({ z: 0, it: { t, id, h0: 1 } }); continue; } // убранный праздничный предмет
    if (t === 'x' && !['floatpos:', 'floatscale:', 'floatmirror:'].some((p) => get(p + floatId) != null)) continue; // стоит по умолчанию — витрина расставит сама
    if (off) continue;
    const img = node.tagName === 'IMG' ? node : node.querySelector('img');
    if (img && !img.complete) return null;
    if (!node.offsetWidth || !node.offsetHeight) { if (img && !img.naturalWidth) continue; return null; }
    const r = node.getBoundingClientRect();
    const scale = Number(get('floatscale:' + floatId)) || 1;
    const rot = Number(get('floatrotate:' + floatId)) || 0;
    found.push({
      z: Number(node.style.zIndex) || 0,
      it: {
        t, id,
        x: ux(((r.left + r.right) / 2 - a.left) / zoom), y: uy(((r.top + r.bottom) / 2 - a.top) / zoom),
        w: (node.offsetWidth * scale) / g.k, h: (node.offsetHeight * scale) / g.k,
        ...(rot && t === 'g' ? { r: rot } : null),
        ...(get('floatmirror:' + floatId) === '1' ? { m: 1 } : null),
      },
    });
  }
  // порядок в списке = порядок перекрытия (последний — сверху)
  const items = found.map((f, i) => ({ ...f, i })).sort((p, q) => p.z - q.z || p.i - q.i).map((f) => f.it);
  const v = view.getBoundingClientRect();
  const dx = (v.left - a.left) / zoom; const dy = (v.top - a.top) / zoom;
  const all = getPaths();
  const total = all.reduce((n, p) => n + p.pts.length, 0);
  const step = Math.max(1, Math.ceil(total / 2500));
  const paths = all.map((p) => ({
    p: p.pts.filter((_, i) => i % step === 0 || i === p.pts.length - 1).map((q) => [Math.round(ux(q.x + dx)), Math.round(uy(q.y + dy))]),
  }));
  return { items, paths, oy: g.oy / g.k, vw: g.w, vh: g.h, scene: { y: uy(dy), h: view.clientHeight / g.k, w: (all[0]?.w || 12) / g.k } };
}

// «Сырая» раскладка этого устройства: ключи localStorage + размер экрана.
const RAW_KEYS = [...PLACED, 'cv_castle_auto'];
function rawLayout() {
  const app = document.querySelector('#root .app'); const keys = {};
  try { for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); if (k && (LAYOUT_ID.test(k) || RAW_KEYS.includes(k) || k === 'floatz:#')) keys[k] = localStorage.getItem(k); } } catch { return null; }
  return { w: app?.clientWidth || 0, h: app?.clientHeight || 0, keys };
}
// Игрок на этом устройстве ещё ничего не расставлял?
function deviceIsFresh() {
  try {
    for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); if (k && (/^float(?:pos|scale|mirror|rotate|hidden):/.test(k) && LAYOUT_ID.test(k) || PLACED.includes(k) && k !== 'cv_castles_placed')) return false; }
    return localStorage.getItem('cv_castle_auto') !== 'off';
  } catch { return false; }
}
const freshAtStart = typeof window !== 'undefined' && deviceIsFresh();
let restoreDone = false; // ответ сервера получен (есть что вернуть или нет)
// Новый телефон: достаём свою расстановку с сервера. Сдвиги пересчитываем под этот экран.
function restoreLayout(raw) {
  const app = document.querySelector('#root .app');
  if (!raw || !raw.keys || !app || !(raw.w > 0 && raw.h > 0)) return false;
  const kx = app.clientWidth / raw.w; const ky = app.clientHeight / raw.h; let n = 0;
  try {
    for (const [k, v] of Object.entries(raw.keys)) {
      if (typeof v !== 'string' || !(LAYOUT_ID.test(k) || RAW_KEYS.includes(k) || k === 'floatz:#')) continue;
      let val = v;
      if (k.startsWith('floatpos:')) { const p = JSON.parse(v); val = JSON.stringify({ dx: Math.round(p.dx * kx), dy: Math.round(p.dy * ky) }); }
      if (k === 'cv_garden_paths_v2') val = JSON.stringify(JSON.parse(v).map((p) => ({ ...p, pts: p.pts.map((q) => ({ x: Math.round(q.x * kx), y: Math.round(q.y * ky) })) })));
      localStorage.setItem(k, val); n += 1;
    }
  } catch { /* что успели — применим */ }
  if (n) for (const e of [TITLE_BUILDING_EVENT, GARDEN_DECOR_EVENT, CASTLE_DECOR_EVENT, GARDEN_PATH_EVENT, 'cv-layout-restored']) window.dispatchEvent(new Event(e));
  return n > 0;
}

const SENT_KEY = 'cv_kingdom_sent'; // { sig, skin } — что это устройство уже отправило
function readSent() { try { return JSON.parse(localStorage.getItem(SENT_KEY) || 'null'); } catch { return null; } }

// Невидимый компонент главного экрана: раз в 15 с сверяет отпечаток и отправляет изменения.
// Скин общий для всех устройств игрока и шлётся всегда; раскладка — только если её меняли здесь
// (иначе пустой экран компьютера затирал бы красивый экран телефона).
export function KingdomSync() {
  useEffect(() => {
    let busy = false; let pause = 0; let stop = false;
    const tick = async () => {
      if (stop || busy || document.hidden || Date.now() < pause || !window.Telegram?.WebApp?.initData) return;
      if (!skinsOwnedLoaded() || isSkinViewing()) return;
      const sent = readSent(); const sig = layoutSignature(); const skin = getActiveSkin().id;
      if (sig == null || (sent && sent.sig === sig && sent.skin === skin)) return;
      if (!sent && freshAtStart && !restoreDone) return; // сначала вернуть расстановку с сервера, потом отправлять
      const body = { skin, first: !sent };
      if (!sent || sent.sig !== sig) {
        const layout = captureLayout();
        if (!layout) return;                         // картинки ещё грузятся — в следующий раз
        body.layout = layout; body.raw = rawLayout();
      }
      busy = true;
      try {
        await saveKingdomLayout(body);
        try { localStorage.setItem(SENT_KEY, JSON.stringify({ sig, skin })); } catch { /* ignore */ }
      } catch { pause = Date.now() + 5 * 60 * 1000; } finally { busy = false; }
    };
    // Новый телефон: возвращаем расстановку сразу, даже если игрок успел что-то тронуть. Нет ответа — повторяем.
    let rt = 0;
    const restore = async () => {
      if (stop || restoreDone || !freshAtStart || readSent()) return;
      if (!window.Telegram?.WebApp?.initData) { rt = setTimeout(restore, 1500); return; }
      try {
        const mine = await fetchKingdom('me');
        if (stop) return;
        if (restoreLayout(mine.raw)) {
          await new Promise((r) => setTimeout(r, 1200));
          const skin = skinsOwnedLoaded() && !isSkinViewing() ? getActiveSkin().id : mine.skin;
          try { localStorage.setItem(SENT_KEY, JSON.stringify({ sig: layoutSignature(), skin })); } catch { /* ignore */ }
        }
        restoreDone = true;
      } catch { rt = setTimeout(restore, 8000); }
    };
    restore();
    const first = setTimeout(tick, 6000); const iv = setInterval(tick, 15000);
    return () => { stop = true; clearTimeout(first); clearTimeout(rt); clearInterval(iv); };
  }, []);
  return null;
}
