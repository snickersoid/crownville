// Садоводство — «дорожки», которые игрок рисует пальцем по газону
// (задача Олега 2026-08-31, STAGE, photo мозаичная жёлтая тропинка).
// Как и расстановка декораций, ГЕОМЕТРИЯ дорожки живёт ЛОКАЛЬНО на устройстве
// (localStorage) — сервер знает только про списание средств по длине (см).
// Точки хранятся в локальных координатах .village-view (px, при zoom=1), чтобы
// дорожка ехала/масштабировалась вместе со сценой при пане/зуме.
// v2: сброс ключа = «отмена всех дорожек» (Олег 2026-08-31, photo с широкими
// дорожками) — старые дорожки под ключом cv_garden_paths больше не читаются.
const KEY = 'cv_garden_paths_v2'; // массив { id, pts:[{x,y}...], w }
export const GARDEN_PATH_EVENT = 'cv-garden-path-changed';

// Ширина ПОЛОТНА дорожки на экране (px, локальные коорд. village-view).
// Олег 2026-08-31 (video): «сделай пропорциональной постройкам, а не огромное чудо» →
// ужал ядро мозаики 30→16px + бордюр +8→+4 (общая ширина ≈0.6 см при 37.8px/см),
// чтобы кирпичная тропинка была соразмерна домикам, а не в разы шире их.
// Олег 2026-08-31 (photo, «сделай ещё немного уже»): 16→12px.
export const GARDEN_PATH_WIDTH = 12;
// Жёсткий потолок ширины полотна ≈1.5 см (по требованию Олега — держим тропинку узкой).
export const GARDEN_PATH_MAX_WIDTH = Math.round(1.5 * 37.8); // ≈57px
// Пикселей на сантиметр (стандарт CSS: 96px/дюйм ÷ 2.54 см/дюйм ≈ 37.8).
export const GARDEN_PX_PER_CM = 37.8;

// ── Перспектива сцены (задача Олега 2026-08-31, video) ───────────────────────
// Титульная картинка нарисована в перспективе: верх сцены «уходит вдаль». Поэтому
// и дорожка, и Ходок должны сужаться/уменьшаться кверху. Соотношение — РОВНО в
// полтора раза: у самого НИЗА картинки — натуральный размер (фактор 1), у самого
// ВЕРХА — в 1.5 раза меньше (фактор 1/1.5). Одна и та же функция используется и для
// ширины дорожки, и для роста Ходока, чтобы пропорции совпадали.
export const GARDEN_PERSP_RATIO = 1.5;
export function gardenPerspFactor(y, viewH) {
  const H = viewH || 1;
  const t = Math.max(0, Math.min(1, y / H)); // 0 — верх сцены, 1 — низ
  const top = 1 / GARDEN_PERSP_RATIO;         // ≈0.667 у верха
  return top + (1 - top) * t;                 // 1.0 у низа
}

// Длина ломаной (в px) → её длина в сантиметрах.
export function pathLengthCm(pts) {
  if (!Array.isArray(pts) || pts.length < 2) return 0;
  let px = 0;
  for (let i = 1; i < pts.length; i += 1) {
    px += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return px / GARDEN_PX_PER_CM;
}

// Одноразово вычищаем старый ключ (широкие дорожки до 2026-08-31).
try { localStorage.removeItem('cv_garden_paths'); } catch {}
// Задача Олега 2026-08-31 (photo): «введи функцию построения дорожек с учётом
// перспективы» — фича рисования дорожек СНОВА включена, поэтому текущий ключ
// cv_garden_paths_v2 больше НЕ чистим на загрузке: проложенные и оплаченные
// тропинки должны сохраняться между сессиями (иначе оплата пропадала впустую).

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        return arr
          .filter((e) => e && Array.isArray(e.pts) && e.pts.length >= 2)
          .map((e) => ({ id: e.id, pts: e.pts, w: e.w || GARDEN_PATH_WIDTH }));
      }
    }
  } catch {}
  return [];
}

function write(arr) {
  try {
    const clean = (arr || []).filter((e) => e && Array.isArray(e.pts) && e.pts.length >= 2);
    if (clean.length) localStorage.setItem(KEY, JSON.stringify(clean));
    else localStorage.removeItem(KEY);
  } catch {}
  try { window.dispatchEvent(new Event(GARDEN_PATH_EVENT)); } catch {}
}

export function getPaths() { return read(); }

// id без Date.now()/Math.random (в проде их избегаем в скриптах, но тут клиент —
// всё же используем счётчик от текущего содержимого, чтобы не плодить коллизий).
function nextId(arr) {
  let n = 1;
  const used = new Set(arr.map((e) => e.id));
  while (used.has(`p${n}`)) n += 1;
  return `p${n}`;
}

export function addPath(pts, w) {
  const arr = read();
  const id = nextId(arr);
  arr.push({ id, pts, w: w || GARDEN_PATH_WIDTH });
  write(arr);
  return id;
}

export function removePath(id) {
  write(read().filter((e) => e.id !== id));
}

// Убрать последнюю проложенную дорожку (для «отменить»).
export function removeLastPath() {
  const arr = read();
  arr.pop();
  write(arr);
}

// ── Стирание уже проложенной дорожки (задача Олега 2026-09-01, photo) ─────────
// «Сделай, чтобы уже проложенную дорожку можно было отменять: выделяешь пальцем
// ту часть, которую хочешь удалить, она подсвечивается полупрозрачным голубым и
// выпадает меню Удалить/Отмена». Игрок в режиме «стёрки» ведёт пальцем — под
// пальцем кисть радиусом ERASE_RADIUS, все точки существующих дорожек, попавшие
// под кисть, помечаются к удалению. planErase считает предпросмотр (что удалим и
// что останется), applyErase применяет: точки под кистью выкидываются, а разрыв
// делит дорожку на уцелевшие отрезки (каждый ≥2 точек — своя дорожка).
export const ERASE_RADIUS = 22; // px в лок. коорд. village-view (радиус кисти-стёрки)

// Считает предпросмотр стирания: removed — участки под кистью (для голубой
// подсветки), kept — то, что останется. brushPts — точки проведённого пальца.
export function planErase(brushPts, radius) {
  const r = radius || ERASE_RADIUS;
  const r2 = r * r;
  const inside = (pt) => (brushPts || []).some((b) => {
    const dx = pt.x - b.x; const dy = pt.y - b.y;
    return dx * dx + dy * dy <= r2;
  });
  const paths = read();
  const removed = [];
  const kept = [];
  for (const p of paths) {
    let keepRun = [];
    let hitRun = [];
    for (const pt of p.pts) {
      if (inside(pt)) {
        if (keepRun.length) { kept.push({ pts: keepRun, w: p.w }); keepRun = []; }
        hitRun.push(pt);
      } else {
        if (hitRun.length) { removed.push({ pts: hitRun, w: p.w }); hitRun = []; }
        keepRun.push(pt);
      }
    }
    if (keepRun.length) kept.push({ pts: keepRun, w: p.w });
    if (hitRun.length) removed.push({ pts: hitRun, w: p.w });
  }
  return { removed, kept };
}

// Применяет стирание: оставляет только уцелевшие отрезки (≥2 точек), с новыми id.
export function applyErase(brushPts, radius) {
  const { kept } = planErase(brushPts, radius);
  const rebuilt = kept
    .filter((e) => Array.isArray(e.pts) && e.pts.length >= 2)
    .map((e, i) => ({ id: `p${i + 1}`, pts: e.pts, w: e.w || GARDEN_PATH_WIDTH }));
  write(rebuilt);
}
