// Движок скинов главного экрана (задача Олега 2026-12-02, стейдж → прод 02.12).
// По умолчанию у всех «Классика»; «Классика» и «Ледяное царство» бесплатные.
// «Готика» (04.12.2026) — платная (price, CROWN): применяется только при владении,
// владение отдаёт сервер (GET /api/city-skins/owned). Продажи пока нет («Скоро»):
// в К1.0 нет внутриигрового баланса CROWN; владеют только SKIN_FREE_USERS сервера.
// Ни localStorage, ни CloudStorage, ни ?skin=goth без владения скин не включают.
//
// Скин = запись в SKINS + папка ассетов public/assets/skins/<id>/ + карта подмен
// <id>.map.json (генерирует tools/sync-skin-<id>.sh). Компоненты НЕ хардкодят
// пути скина: любая картинка интерфейса проходит через skinAsset(src) — по карте
// подмен он возвращает путь скина или исходный путь (фолбэк на оригинал, если
// версии скина нет). CSS-картинки (фон .app, баннер Новых Земель…) берутся из
// CSS-переменных, которые выставляет applySkin(); рамки и панели — border-image
// из раздела frames карты (переменные --skin-frame-<имя>-*).
//
// Выбор хранится на устройстве (localStorage cv_city_skin) и дублируется в
// Telegram CloudStorage — чтобы скин, выбранный на компьютере, был и на телефоне
// (в прошлой попытке на телефоне «фон не сменился», потому что выбор жил только
// в localStorage другого устройства). Для проверки: ?skin=ice / ?skin=classic.
//
// Праздничный слой (Рождество) — отдельные файлы поверх скина (bg.xmas…,
// xmasAssets), включается и снимается датой (from..to включительно, местная дата).
import { useSyncExternalStore } from 'react'; // места декора по умолчанию — utils/festivePlaces.js (13.12.2026)
import iceMap from './ice.map.json';
import gothMap from './goth.map.json';
import cyberMap from './cyber.map.json';
import zoneMap from './zone.map.json';
import atlantisMap from './atlantis.map.json';
import coastMap from './coast.map.json';
import istanbulMap from './istanbul.map.json';

// Бонус скина к добыче, % (подпись на скине). Начисляет сервер: server/skin-production.js, числа держать одинаковыми.
export const SKIN_PROD_PCT = { goth: 5, cyber: 5, zone: 5, atlantis: 10, coast: 12, istanbul: 15 };
const PROD_LABEL = {
  ru: 'NFT: +{n}% к добыче', en: 'NFT: +{n}% production', uk: 'NFT: +{n}% до видобутку', es: 'NFT: +{n}% producción',
  pt: 'NFT: +{n}% produção', tr: 'NFT: +%{n} üretim', ar: 'NFT: +{n}% إنتاج',
};
export function skinBonusLabel(id, lang) {
  const n = SKIN_PROD_PCT[id];
  return n ? (PROD_LABEL[String(lang || '').slice(0, 2)] || PROD_LABEL.en).replace('{n}', n) : '';
}

export const SKINS = [
  {
    id: 'classic',
    preview: '/assets/skins/prev-classic.webp',
  },
  {
    id: 'ice',
    themeClass: 'skin-ice',
    map: iceMap,
    snow: true,
    xmas: { from: '2026-12-01', to: '2027-01-15', themeClass: 'skin-xmas' },
    ginger: { from: '2026-12-12', to: '2027-01-15' }, // пряничный слой (декор layer:'ginger')
    // превью для окна выбора, если sync-скрипт не положил свои
    preview: '/assets/skins/prev-ice.webp',
    // Релиз 12.12 (Олег 09.12): платный — 2 TON или 40 млн очков Royal Tap; кто в игре до 12.12 — бесплатно (сервер)
    price: 2,
    previewXmas: '/assets/skins/prev-ice-xmas.webp',
    // Рождественский декор (слой SkinDecor, STAGE 2026-12-02 v3): спрайты из
    // map.decor (sync кладёт xmas-tree.png → decor.tree и т.д.). Координаты — в %
    // ПОРТРЕТНОГО ФОНА 1080×2340 (тот же cover/center-top, что у .app), x — центр
    // спрайта, y — его нижняя кромка («ноги»), w — ширина в % ширины фона.
    // Зоны свободны от рейлов и баннеров: центр между катками и правый нижний
    // угол над «Ходоками». Карта может переопределить позицию (map.decorLayout).
    // wide — позиция для широкой колонки (десктоп/альбом, .app шире 0.6 высоты):
    // там фон обрезан снизу и низ сцены занят зданиями — ставим выше, у катка;
    // wide: null — на широкой колонке спрайт не рисуем (итерация 5).
    decorLayout: {
      tree: { x: 40, y: 62, w: 20, wide: { x: 17, y: 42, w: 15 } },
      gifts: { x: 52, y: 63, w: 11, wide: { x: 26, y: 42.5, w: 8 } },
      lanterns: { x: 27, y: 60, w: 10, wide: null },
      // итерация 4: был x 89 / y 74 — под закреплёнными зданиями справа внизу;
      // теперь свободный лёд правее ёлки, левее правого рейла
      snowman: { x: 72, y: 61.5, w: 10, wide: { x: 86, y: 42, w: 7 } },
      // «День пряничного домика» (12.12 → до конца рождественского слоя): пряничный
      // слой поверх ледяного (окно дат — skin.ginger, тест: ?ginger=1). url прямо здесь.
      gHouse: { layer: 'ginger', url: '/assets/skins/ice/ginger/house.webp?v=g3', x: 20, y: 88, w: 21, wide: { x: 64, y: 59.8, w: 21 } },
      gCupcake: { layer: 'ginger', url: '/assets/skins/ice/ginger/cupcake.webp?v=g3', x: 71, y: 72.5, w: 16.5, wide: { x: 74, y: 47, w: 13 } },
      gCanes: { layer: 'ginger', url: '/assets/skins/ice/ginger/canes.webp?v=g3', x: 73, y: 37, w: 12, wide: { x: 76, y: 40, w: 9 } },
      gMen: { layer: 'ginger', url: '/assets/skins/ice/ginger/men.webp?v=g3', x: 53, y: 87, w: 12, wide: { x: 46, y: 59.5, w: 9 } },
      gSweets: { layer: 'ginger', url: '/assets/skins/ice/ginger/sweets.webp?v=g3', x: 29.5, y: 38, w: 18, wide: { x: 85, y: 59.3, w: 13 } },
    },
  },
  // «Готика» (2026-12-04): своя палитра (.skin-gth в skins.css), без снега и без
  // рождественского слоя; сцена — туман-виньетка + летучие мыши/вороны (map.scene, SkinScene).
  // Платная: цена для подписи; настоящая цена и владение — на сервере (routes/city-skins.js).
  {
    id: 'goth',
    themeClass: 'skin-gth', // не skin-goth: правило TonConnect div[class*=go] поднимало .app над рейлами
    map: gothMap,
    snow: false,
    preview: '/assets/skins/goth/preview-base.webp',
    price: 5,   // TON (база; CROWN по курсу приходит с сервера)
  },
  // «Киберпанк» (2026-12-05): неоновый мегаполис (.skin-cyb в skins.css), без снега и без рождественского слоя;
  // сцена — неоновая виньетка + лёгкий дождь + дроны/аэрокары (map.scene, SkinScene). Платный, как готика:
  // 5 TON (CROWN по курсу), владение и продажа — на сервере (routes/city-skins.js, CYBER_SALE).
  {
    id: 'cyber',
    themeClass: 'skin-cyb', // не «cyber…»: имя проверено на [class*=…] бандла (там только TonConnect [class*=go])
    map: cyberMap,
    snow: false,
    preview: '/assets/skins/cyber/preview-base.webp',
    price: 10,   // TON (база; CROWN по курсу приходит с сервера)
  },
  // «Аномальная зона» (2026-12-05): заброшенный промышленный край с АЭС на горизонте (.skin-zn в skins.css),
  // без снега; сцена — туман, вихри, вороньё (map.scene.zone, SkinZoneScene). Платный: 5 TON (CROWN по курсу),
  // владение и продажа — на сервере (routes/city-skins.js, ZONE_SALE).
  {
    id: 'zone',
    themeClass: 'skin-zn', // проверено на [class*=…] бандла (там только TonConnect [class*=go])
    map: zoneMap,
    snow: false,
    preview: '/assets/skins/zone/preview-base.webp',
    price: 20,   // TON (база; CROWN по курсу приходит с сервера)
  },
  // «Атлантида» (2026-12-05): подводный стимпанк с дворцом-куполом на горизонте (.skin-atl в skins.css),
  // без снега; сцена — лучи, пузыри, медузы, рыбки, субмарина (map.scene.atlantis, SkinAtlantisScene).
  // Платный: 5 TON (CROWN по курсу), владение и продажа — на сервере (routes/city-skins.js, ATLANTIS_SALE).
  {
    id: 'atlantis',
    themeClass: 'skin-atl', // проверено на [class*=…] бандла (там только TonConnect [class*=go])
    map: atlantisMap,
    snow: false,
    preview: '/assets/skins/atlantis/preview-base.webp',
    price: 40,   // TON (база; CROWN по курсу приходит с сервера)
  },
  // «Неоновый берег» (2026-12-07): тропический город у океана на закате (.skin-cst в skins.css),
  // без снега; сцена — блики лагуны, чайки, катер, гидроцикл, фламинго (map.scene.coast, SkinCoastScene).
  // Платный: 5 TON (CROWN по курсу), владение и продажа — на сервере (routes/city-skins.js, COAST_SALE).
  {
    id: 'coast',
    themeClass: 'skin-cst', // проверено на [class*=…] бандла (там только TonConnect [class*=go])
    map: coastMap,
    snow: false,
    preview: '/assets/skins/coast/preview-base.webp',
    price: 80,   // TON (база; CROWN по курсу приходит с сервера)
  },
  // «Стамбул» (2026-12-07): Босфор на закате (.skin-ist в skins.css), без снега;
  // сцена — солнце и блики, чайки (map.scene.istanbul, SkinIstScene).
  // Платный: 5 TON (CROWN по курсу), владение и продажа — на сервере (routes/city-skins.js, ISTANBUL_SALE).
  {
    id: 'istanbul',
    themeClass: 'skin-ist',
    map: istanbulMap,
    snow: false,
    preview: '/assets/skins/istanbul/preview-base.webp',
    price: 160,   // TON (база; CROWN по курсу приходит с сервера)
  },
];

const KEY = 'cv_city_skin';
export const SKIN_EVENT = 'cv-city-skin-changed';
const DEFAULT_ID = 'classic';

// Картинки, которые подключены из CSS (url(...) в index.css): CSS берёт их из
// переменной, applySkin() кладёт туда путь скина или убирает переменную.
const CSS_VAR_ASSETS = {
  '--img-bg-village': '/assets/bg-village.png?v=81666345',
  '--img-newlands-banner': '/assets/newlands-banner.jpg',
  '--img-newlands-btn': '/assets/newlands-btn.webp',
};
// Рамки/панели (border-image) — имена из раздела frames карты.
// ring-rail, bar-def, bar-hp — картинки без 9-slice (накладка/заливка), только url.
// v3 (2026-12-02): close-btn, cta-btn, bar-frame — рамки; frost-vignette, aurora,
// column-edge, garland — слои-картинки (url). Рамка, пришедшая из ice/v3, даёт
// на <html> ещё класс skin-v3--<имя> (у v3 свои срезы/ширины из карты).
export const FRAME_NAMES = [
  'frame-top', 'frame-pill', 'ring-rail', 'badge-label', 'frame-banner', 'nav-panel', 'bar-def', 'bar-hp',
  'close-btn', 'cta-btn', 'bar-frame', 'frost-vignette', 'aurora', 'column-edge', 'garland', 'ring-glass',
];

// ---------- хранилище выбора ----------
const byId = (id) => SKINS.find((s) => s.id === id) || SKINS[0];

function readStored() {
  let id = DEFAULT_ID;
  try {
    const q = /[?&]skin=([a-z0-9_-]+)/i.exec(window.location.search);
    if (q && SKINS.some((s) => s.id === q[1])) {
      id = q[1];
      if (id === DEFAULT_ID) localStorage.removeItem(KEY); else localStorage.setItem(KEY, id);
      return id;
    }
    id = localStorage.getItem(KEY) || DEFAULT_ID;
  } catch { /* localStorage недоступен */ }
  return SKINS.some((s) => s.id === id) ? id : DEFAULT_ID;
}

function localYmd(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function isXmasNow(skin, now = new Date()) {
  const x = skin && skin.xmas;
  if (!x || !x.from || !x.to) return false;
  const day = localYmd(now);
  return day >= x.from && day <= x.to;
}

// ---------- владение платными скинами (2026-12-04) ----------
// wantedId — что игрок выбрал (localStorage/CloudStorage/?skin=), activeId — что
// реально применено: платный скин без владения → «Классика». Список владения
// приходит с сервера; до ответа платный скин не включается.
let ownedPaid = new Set();
let ownedLoaded = false;
let saleOpen = false;   // сервер: продажа открыта (GOTH_SALE), иначе «Скоро»
let saleSkins = null;    // сервер: какие скины продаются (05.12, по скину); null — старый ответ, общий флаг
export function skinSaleOpen(id) { return id && saleSkins ? saleSkins.has(id) : saleOpen; }
let skinPrices = {};    // сервер: { goth: { gram: 5, crown: ≈N по курсу } }
export function skinPriceInfo(id) { return skinPrices[id] || null; }
export function isSkinOwned(skin) { return !!skin && (!skin.price || ownedPaid.has(skin.id)); }
export function skinsOwnedLoaded() { return ownedLoaded; }
const allowedId = (id) => { const s = byId(id); return isSkinOwned(s) ? s.id : DEFAULT_ID; };

// Витрина королевств (13.12.2026): на время просмотра чужой титульной показываем ЕЁ скин. Выбор игрока и
// владение не меняются; viewId = null — обычная работа. Скин проверен сервером.
let viewId = null;
export function isSkinViewing() { return viewId !== null; }
export function setViewSkin(id) {
  const next = id == null ? null : byId(id).id;
  if (next === viewId) return;
  viewId = next;
  reapply();
}

let wantedId = typeof window !== 'undefined' ? readStored() : DEFAULT_ID;
let activeId = allowedId(wantedId);
let xmasOn = isXmasNow(byId(activeId));
const listeners = new Set();
const snapOf = () => `${activeId}|${xmasOn ? 1 : 0}|${ownedLoaded ? 1 : 0}|${[...ownedPaid].join(',')}|${saleOpen ? 1 : 0}|${saleSkins ? [...saleSkins].join('+') : ''}|${Object.keys(skinPrices).map((k) => k + ':' + (skinPrices[k] && skinPrices[k].crown)).join(',')}`;
let snap = snapOf();

function notify() {
  snap = snapOf();
  applySkin();
  for (const fn of listeners) { try { fn(); } catch { /* ignore */ } }
  try { window.dispatchEvent(new Event(SKIN_EVENT)); } catch { /* ignore */ }
}

// Применить выбранное с учётом владения (после ответа сервера / смены выбора).
function reapply() {
  const next = viewId || allowedId(wantedId);
  if (next !== activeId) { activeId = next; xmasOn = isXmasNow(byId(next)); }
  notify();
}

export function setOwnedSkins(list, sale) {
  if (sale !== undefined) saleOpen = !!sale;
  ownedPaid = new Set((Array.isArray(list) ? list : []).filter((id) => SKINS.some((s) => s.id === id && s.price)));
  ownedLoaded = true;
  reapply();
}

function fetchOwnedSkins(attempt = 0) {
  let initData = '';
  try { initData = window.Telegram?.WebApp?.initData || ''; } catch { /* ignore */ }
  if (!initData) { if (attempt < 3) setTimeout(() => fetchOwnedSkins(attempt + 1), 2000); return; }
  fetch('/api/city-skins/owned', { headers: { 'X-Telegram-Init-Data': initData } })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error('http ' + r.status))))
    .then((j) => { if (j && j.prices && typeof j.prices === 'object') skinPrices = j.prices; if (j && Array.isArray(j.saleSkins)) saleSkins = new Set(j.saleSkins); setOwnedSkins(j && j.owned, !!(j && j.sale)); })
    .catch(() => { if (attempt < 3) setTimeout(() => fetchOwnedSkins(attempt + 1), 5000 * (attempt + 1)); });
}

export function refreshOwnedSkins() { fetchOwnedSkins(0); }

export function getActiveSkin() { return byId(activeId); }
export function isXmasActive() { return xmasOn; }

export function setActiveSkin(id, { cloud = true } = {}) {
  const skin = byId(id);
  if (!isSkinOwned(skin)) return getActiveSkin(); // платный без владения — не выбирается
  wantedId = skin.id;
  try {
    if (skin.id === DEFAULT_ID) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, skin.id);
  } catch { /* ignore */ }
  if (cloud) {
    try {
      const cs = window.Telegram?.WebApp?.CloudStorage;
      if (cs && typeof cs.setItem === 'function') cs.setItem(KEY, skin.id, () => {});
    } catch { /* ignore */ }
  }
  if (skin.id !== activeId && !viewId) {
    activeId = skin.id;
    xmasOn = isXmasNow(skin);
    notify();
  }
  return skin;
}

// ---------- подмена картинок ----------
// Ключ карты = путь оригинала без домена/квери: '/uploads/icon_res_gold.png'.
export function normSrc(src) {
  if (typeof src !== 'string' || !src) return '';
  let s = src.trim();
  const m = /^https?:\/\/[^/]+(\/.*)$/i.exec(s);
  if (m) s = m[1];
  const q = s.search(/[?#]/);
  if (q >= 0) s = s.slice(0, q);
  return s;
}

function lookup(skin, key, xmas) {
  const map = skin && skin.map;
  if (!map || !key) return null;
  if (xmas && map.xmasAssets && map.xmasAssets[key]) return map.xmasAssets[key];
  return (map.assets && map.assets[key]) || null;
}

// Главная функция: путь картинки для текущего скина (или исходный).
// key — ключ манифеста для мест, где один и тот же файл оригинала означает
// разное (кнопка «Сад» и садовая беседка — один PNG): сначала раздел keys карты.
export function skinAsset(src, key) {
  if (typeof src !== 'string' || activeId === DEFAULT_ID) return src;
  const skin = byId(activeId);
  if (key) {
    const k = skin.map && skin.map.keys && skin.map.keys[key];
    return k || src;
  }
  const hit = lookup(skin, normSrc(src), xmasOn);
  return hit || src;
}

// Иконки uiIcons (ключ → значение): накладываем скин поверх state.uiIcons.
export function skinUiIcons(icons) {
  if (activeId === DEFAULT_ID || !icons) return icons;
  const skin = byId(activeId);
  const ui = (skin.map && skin.map.ui) || {};
  const out = { ...icons };
  for (const k of Object.keys(out)) {
    if (ui[k]) out[k] = ui[k];
    else if (typeof out[k] === 'string' && (out[k].startsWith('/') || out[k].startsWith('http'))) out[k] = skinAsset(out[k]);
  }
  for (const k of Object.keys(ui)) if (!(k in out)) out[k] = ui[k];
  return out;
}

// onError для <img>: файл скина не загрузился → вернуть оригинал.
export function onSkinImgError(e) {
  const img = e && e.currentTarget;
  if (!img) return;
  const orig = img.getAttribute('data-skin-orig');
  if (orig && img.getAttribute('src') !== orig) img.setAttribute('src', orig);
}

// Фон главного экрана: { portrait, wide } (null = классический фон).
// Рождественский декор спрайтами: [{ id, url, x, y, w }] или [] (нет спрайтов /
// не праздник). Пока спрайтов нет — пусто, и в праздник остаётся запечённый фон.
// Пряничный слой: окно дат skin.ginger (местная дата), тест — ?ginger=1 (хранится в сессии).
export function isGingerNow(skin, now = new Date()) {
  const g = skin && skin.ginger;
  if (!g) return false;
  try {
    if (/[?&]ginger=1/.test(window.location.search)) sessionStorage.setItem('cv_ginger', '1');
    if (/[?&]ginger=0/.test(window.location.search)) sessionStorage.removeItem('cv_ginger');
    if (sessionStorage.getItem('cv_ginger') === '1') return true;
  } catch { /* нет window/sessionStorage */ }
  const day = localYmd(now);
  return day >= g.from && day <= g.to;
}

// Праздничный слой на ВСЕХ скинах, кроме ледяного (у него свой) — Олег 12.12: ёлка + пряники. Картинки ледяного скина.
// Координаты — % фона 1080×2340 (как decorLayout): x — центр, y — «ноги»; места между площадками и выше нижней панели.
const FESTIVE = { from: '2026-12-12', to: '2027-01-15' };
const gi = (n) => `/assets/skins/ice/ginger/${n}.webp?v=g3`;
const FESTIVE_LAYOUT = {
  tree: { x: 46, y: 66.5, w: 20, wide: { x: 17, y: 42, w: 15 } },
  gHouse: { url: gi('house'), x: 57, y: 76.5, w: 19, wide: { x: 64, y: 59.8, w: 19 } },
  gMen: { url: gi('men'), x: 42, y: 76, w: 11, wide: { x: 46, y: 59.5, w: 9 } },
  gCupcake: { url: gi('cupcake'), x: 80, y: 76, w: 14, wide: { x: 74, y: 47, w: 12 } },
  gCanes: { url: gi('canes'), x: 52, y: 43.5, w: 10, wide: { x: 76, y: 40, w: 8 } },
  gSweets: { url: gi('sweets'), x: 27, y: 56, w: 15, wide: { x: 85, y: 59.3, w: 12 } },
};
// «Побережье» на телефоне опущено на 11% высоты экрана (CST_DY) — суша ниже
const FESTIVE_COAST = { tree: { x: 50, y: 77.5, w: 18 }, gHouse: { x: 23, y: 71.5, w: 17 }, gMen: { x: 37, y: 76 }, gCupcake: { x: 59, y: 52, w: 12 }, gCanes: { x: 45, y: 52 }, gSweets: { x: 65, y: 79, w: 13 } };
const FESTIVE_IST = { tree: { x: 50, y: 72, w: 18 }, gHouse: { x: 61, y: 78.5, w: 17 }, gMen: { x: 42, y: 79 }, gSweets: { x: 27, y: 49.5, w: 13 } };
const FESTIVE_LOW = new Set(['coast', 'goth', 'cyber', 'zone', 'atlantis']); // у всех них фон на телефоне опущен
function festiveDecor(skin, now = new Date()) {
  if (!skin) return [];
  const day = localYmd(now);
  if (day < FESTIVE.from || day > FESTIVE.to) return [];
  const treeUrl = iceMap && iceMap.decor && iceMap.decor.tree;
  return Object.keys(FESTIVE_LAYOUT).map((id) => ({ id, url: treeUrl, ...FESTIVE_LAYOUT[id], ...(FESTIVE_LOW.has(skin.id) ? FESTIVE_COAST[id] : skin.id === 'istanbul' ? FESTIVE_IST[id] : null) })).filter((x) => x.url && !(skin.id === 'istanbul' && x.id === 'gCupcake')); // в Стамбуле на этом месте фонтан
}

export function skinDecor(skin = getActiveSkin(), xmas = xmasOn) {
  if (skin && skin.id !== 'ice') return festiveDecor(skin);
  if (!xmas || !skin || !skin.map) return [];
  const d = skin.map.decor || {};
  const lay = { ...(skin.decorLayout || {}), ...(skin.map.decorLayout || {}) };
  const ginger = isGingerNow(skin);
  return Object.keys(lay)
    .filter((id) => lay[id] && (lay[id].layer === 'ginger' ? ginger && lay[id].url : d[id]))
    .map((id) => ({ id, url: d[id] || lay[id].url, ...lay[id] }));
}

export function skinBackground(skin = getActiveSkin(), xmas = xmasOn) {
  const bg = skin && skin.map && skin.map.bg;
  if (!bg || !bg.portrait) return null;
  // декор спрайтами есть → в праздник обычный портретный фон (без запечённой ёлки)
  const sprites = skinDecor(skin, xmas).length > 0;
  const portrait = (xmas && !sprites && bg.xmas) || bg.portrait;
  const wide = (xmas && !sprites && bg.xmasWide) || bg.wide || null;
  return { portrait, wide };
}

export function skinPreview(skin, now = new Date()) {
  if (!skin) return null;
  const pv = (skin.map && skin.map.preview) || {};
  if (isXmasNow(skin, now)) return pv.xmas || skin.previewXmas || pv.base || skin.preview;
  return pv.base || skin.preview || null;
}

// ---------- применение к документу (классы + CSS-переменные) ----------
let appliedClasses = [];
let appliedFrameClasses = [];
let appliedKeyVars = [];
export function skinClasses(skin = getActiveSkin(), xmas = xmasOn) {
  if (!skin || !skin.themeClass) return '';
  const c = ['skin-on', skin.themeClass];
  if (xmas && skin.xmas && skin.xmas.themeClass) c.push(skin.xmas.themeClass);
  return c.join(' ');
}

const cssUrl = (u) => `url("${String(u).replace(/"/g, '%22')}")`;

export function applySkin() {
  if (typeof document === 'undefined') return;
  const skin = getActiveSkin();
  const root = document.documentElement;
  const body = document.body;
  const targets = [root, body].filter(Boolean);
  const cls = skinClasses(skin, xmasOn).split(' ').filter(Boolean);
  for (const t of targets) {
    appliedClasses.forEach((c) => t.classList.remove(c));
    appliedFrameClasses.forEach((c) => t.classList.remove(c));
    cls.forEach((c) => t.classList.add(c));
  }
  appliedClasses = cls;
  // CSS-картинки
  for (const [v, src] of Object.entries(CSS_VAR_ASSETS)) {
    const s = skinAsset(src);
    if (s && s !== src) root.style.setProperty(v, cssUrl(s));
    else root.style.removeProperty(v);
  }
  // фон: портрет на .app, широкий — на body для экранов шире высоты
  const bg = skin.id === DEFAULT_ID ? null : skinBackground(skin, xmasOn);
  if (bg) {
    root.style.setProperty('--img-bg-village', cssUrl(bg.portrait));
    root.style.setProperty('--skin-bg-portrait', cssUrl(bg.portrait));
    if (bg.wide) root.style.setProperty('--skin-bg-wide', cssUrl(bg.wide));
    else root.style.removeProperty('--skin-bg-wide');
  } else {
    root.style.removeProperty('--skin-bg-portrait');
    root.style.removeProperty('--skin-bg-wide');
  }
  // рамки border-image
  const frames = (skin.id !== DEFAULT_ID && skin.map && skin.map.frames) || {};
  const fcls = [];
  for (const name of FRAME_NAMES) {
    const f = frames[name];
    const p = `--skin-frame-${name}`;
    if (f && f.url) {
      root.style.setProperty(p, cssUrl(f.url));
      // 9-slice: срез (+ fill, если нарисована середина); без среза — кольцо 50%
      root.style.setProperty(`${p}-slice`, f.slice != null ? `${f.slice}${f.fill ? ' fill' : ''}` : '50% fill');
      root.style.setProperty(`${p}-slice-nofill`, f.slice != null ? String(f.slice) : '50%');
      if (f.width != null) root.style.setProperty(`${p}-width`, String(f.width)); else root.style.removeProperty(`${p}-width`);
      if (f.outset != null) root.style.setProperty(`${p}-outset`, String(f.outset)); else root.style.removeProperty(`${p}-outset`);
      root.style.setProperty(`${p}-repeat`, String(f.repeat || 'stretch'));
      fcls.push(`skin-frame--${name}`);
      if (f.v3) fcls.push(`skin-v3--${name}`);
    } else {
      [p, `${p}-slice`, `${p}-slice-nofill`, `${p}-width`, `${p}-outset`, `${p}-repeat`].forEach((x) => root.style.removeProperty(x));
    }
  }
  // v3 by_key: иконки, которые подменяются ТОЛЬКО в своей кнопке (их src общий с
  // баннером осады, эмодзи по экрану, садом). CSS берёт --skin-key-<ключ> по
  // селектору кнопки (content:url на <img>), глобальная карта по src их не трогает.
  const rk = (skin.id !== DEFAULT_ID && skin.map && skin.map.railKeys) || {};
  for (const v of appliedKeyVars) root.style.removeProperty(v);
  appliedKeyVars = [];
  for (const [k, u] of Object.entries(rk)) {
    const slug = k.replace(/[^a-z0-9]+/gi, '-');
    root.style.setProperty(`--skin-key-${slug}`, cssUrl(u));
    appliedKeyVars.push(`--skin-key-${slug}`);
    fcls.push(`skin-key--${slug}`);
  }
  // v3: общее кольцо рейлов на ВСЕ кнопки (иконки v3 — без своих колец)
  if (skin.id !== DEFAULT_ID && skin.map && skin.map.ringAll && frames['ring-rail']) fcls.push('skin-ring-all');
  // праздничный декор спрайтами (слой SkinDecor) — гирлянда над нижним меню и т.п.
  if (skin.id !== DEFAULT_ID && skinDecor(skin, xmasOn).length) fcls.push('skin-decor-on');
  for (const t of targets) fcls.forEach((c) => t.classList.add(c));
  appliedFrameClasses = fcls;
}

// ---------- React ----------
function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const getSnap = () => snap;

// Хук: перерисовать компонент при смене скина/праздничного слоя.
export function useSkin() {
  useSyncExternalStore(subscribe, getSnap, getSnap);
  const skin = getActiveSkin();
  return {
    skin,
    id: skin.id,
    xmas: xmasOn,
    classes: skinClasses(skin, xmasOn),
    bg: skin.id === DEFAULT_ID ? null : skinBackground(skin, xmasOn),
    decor: skinDecor(skin, xmasOn),
    frames: (skin.id !== DEFAULT_ID && skin.map && skin.map.frames) || {},
    asset: skinAsset,
  };
}

// ---------- старт ----------
if (typeof window !== 'undefined') {
  const recheck = () => {
    const x = isXmasNow(getActiveSkin());
    if (x !== xmasOn) { xmasOn = x; notify(); }
  };
  try {
    setInterval(recheck, 10 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) recheck(); });
    window.addEventListener('storage', (e) => {
      if (e.key === KEY) { const id = readStored(); if (id !== wantedId) { wantedId = id; reapply(); } }
    });
  } catch { /* ignore */ }
  if (document.body) applySkin();
  else document.addEventListener('DOMContentLoaded', applySkin, { once: true });
  // Выбор с другого устройства (Telegram CloudStorage, Bot API 6.9+).
  try {
    const wa = window.Telegram?.WebApp;
    const cs = wa?.CloudStorage;
    const hasUrlSkin = /[?&]skin=/.test(window.location.search);
    if (!hasUrlSkin && cs && typeof cs.getItem === 'function' && (!wa.isVersionAtLeast || wa.isVersionAtLeast('6.9'))) {
      cs.getItem(KEY, (err, val) => {
        if (!err && typeof val === 'string' && val && SKINS.some((s) => s.id === val) && val !== wantedId) {
          // выбор с другого устройства: запоминаем, применится при владении
          wantedId = val;
          try { if (val === DEFAULT_ID) localStorage.removeItem(KEY); else localStorage.setItem(KEY, val); } catch { /* ignore */ }
          reapply();
        }
      });
    }
  } catch { /* ignore */ }
  // Владение платными скинами (2026-12-04)
  if (SKINS.some((s) => s.price)) fetchOwnedSkins();
}
