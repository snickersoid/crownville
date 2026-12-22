import { trx } from '../i18n/tx.js';
import { useRef, useCallback } from 'react';

// Перетаскивание плавающих кнопок/зданий титульной страницы (как иконки
// приложений на смартфоне): зажал в любом месте элемента → тащишь куда хочешь.
// Позиция сохраняется в localStorage и ограничена рамкой титульной картинки (.app).
//
// Плюс к перетаскиванию: ДОЛГИЙ ТАП (~500мс без движения) по элементу показывает
// крестик ✕ в углу — тап по нему прячет элемент (как удаление ярлыка на телефоне).
//
// Опция pinch (для титульных зданий, задача Олега): двумя пальцами щипком можно
// менять размер элемента. Масштаб зажат в [minScale..maxScale] (по умолчанию
// 0.5..2 — «в два раза меньше / в два раза больше от текущего») и сохраняется.
//
// Опция mirror (для титульных зданий, задача Олега 2026-08-29): удержание ЗДАНИЯ
// на титульной ~3 секунды без движения ОТРАЖАЕТ его зеркально по горизонтали
// (scaleX(-1)). Состояние сохраняется в localStorage (floatmirror:).
//
// Реализация: вешаем нативные pointer-события на сам DOM-узел через ref-callback.
// Смещение/масштаб/зеркало применяем инлайном с `!important`, чтобы победить
// сбросы `transform: none !important` в рейлах.

const DRAG_POS_PREFIX = 'floatpos:';
const DRAG_HIDE_PREFIX = 'floathidden:';
const DRAG_SCALE_PREFIX = 'floatscale:';
const DRAG_MIRROR_PREFIX = 'floatmirror:';
const DRAG_ROTATE_PREFIX = 'floatrotate:';
const DRAG_THRESHOLD = 14; // px — меньше считаем кликом (тапом), а не перетаскиванием.
const EDGE_MARGIN = 2;
const LONGPRESS_MS = 500; // сколько держать, чтобы появился крестик удаления
const MIRROR_MS = 3000;   // сколько держать здание, чтобы отразить его зеркально
const REMOVE_X_TTL = 3500; // через сколько крестик сам исчезает, если не нажали
const TAP_WINDOW_MS = 300; // окно ожидания следующего тапа (двойной/тройной тап)
const TAP_WINDOW_OPEN_MS = 250; // то же, но для элементов с onTap (здания): быстрее открываются

function loadOffset(id, def) {
  const d = { dx: Number(def?.dx) || 0, dy: Number(def?.dy) || 0 };
  try {
    const raw = localStorage.getItem(DRAG_POS_PREFIX + id);
    if (!raw) return d;
    const p = JSON.parse(raw);
    return { dx: Number(p.dx) || 0, dy: Number(p.dy) || 0 };
  } catch { return d; }
}

function saveOffset(id, dx, dy) {
  try { localStorage.setItem(DRAG_POS_PREFIX + id, JSON.stringify({ dx, dy })); } catch {}
}

function loadScale(id) {
  try {
    const raw = localStorage.getItem(DRAG_SCALE_PREFIX + id);
    const v = raw != null ? Number(raw) : 1;
    return Number.isFinite(v) && v > 0 ? v : 1;
  } catch { return 1; }
}

function saveScale(id, scale) {
  try { localStorage.setItem(DRAG_SCALE_PREFIX + id, String(scale)); } catch {}
}

function loadMirror(id) {
  try { return localStorage.getItem(DRAG_MIRROR_PREFIX + id) === '1'; } catch { return false; }
}

function saveMirror(id, mirrored) {
  try {
    if (mirrored) localStorage.setItem(DRAG_MIRROR_PREFIX + id, '1');
    else localStorage.removeItem(DRAG_MIRROR_PREFIX + id);
  } catch {}
}

function loadRotate(id) {
  try {
    const raw = localStorage.getItem(DRAG_ROTATE_PREFIX + id);
    const v = raw != null ? Number(raw) : 0;
    return Number.isFinite(v) ? v : 0;
  } catch { return 0; }
}

function saveRotate(id, deg) {
  try {
    if (deg) localStorage.setItem(DRAG_ROTATE_PREFIX + id, String(deg));
    else localStorage.removeItem(DRAG_ROTATE_PREFIX + id);
  } catch {}
}

function isHidden(id) {
  try { return localStorage.getItem(DRAG_HIDE_PREFIX + id) === '1'; } catch { return false; }
}

function saveHidden(id, hidden) {
  try {
    if (hidden) localStorage.setItem(DRAG_HIDE_PREFIX + id, '1');
    else localStorage.removeItem(DRAG_HIDE_PREFIX + id);
  } catch {}
}

// Кнопка «Вернуть всё» (🔄) сбрасывает раскладку плавающих КНОПОК/баннеров, xmas-декора
// и (с 18.12.2026, задача Олега) САДОВОГО декора (`garden-*`): предмет, ушедший в
// «карман» (за край/под кнопку «Сад»), возвращается на место по «вернуть всё». Пиновку
// зданий (`title-building-*`) и замки (`castle-*`) она НЕ трогает — их игрок ставит сам,
// и «вернуть всё» их не роняет.
function idIsResettable(id) {
  if (!id) return false;
  if (id.startsWith('title-building-')) return false;    // здание
  if (id.startsWith('castle-')) return false;            // замок (13.12.2026): игрок поставил его сам
  return true;                                           // кнопки/баннеры/xmas-декор И садовый декор (garden-*)
}

// Извлекает id из ключа localStorage (снимает известный префикс), иначе null.
function idFromLayoutKey(k) {
  for (const p of [DRAG_POS_PREFIX, DRAG_HIDE_PREFIX, DRAG_SCALE_PREFIX, DRAG_MIRROR_PREFIX, DRAG_ROTATE_PREFIX]) {
    if (k.startsWith(p)) return k.slice(p.length);
  }
  return null;
}

// Сброс раскладки титульной: очищаем сохранённые позиции/масштабы/зеркала/скрытия
// ТОЛЬКО у сбрасываемых элементов (кнопок/баннеров/xmas-декора/садового декора), затем
// оповещаем каждый активный хук событием — он вернёт свой элемент на место, сбросит
// размер/зеркало и покажет.
export function resetFloatLayout() {
  try {
    const kill = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      const id = idFromLayoutKey(k);
      if (id != null && idIsResettable(id)) kill.push(k);
    }
    kill.forEach(k => localStorage.removeItem(k));
  } catch {}
  try { window.dispatchEvent(new Event('floatlayout:reset')); } catch {}
}

// Режим тапа Royal Tap (body.tp-docked, Олег 12.12): всё плавающее замирает — не двигается, не масштабируется,
// не зеркалится и не показывает крестик; обычный тап по кнопке работает.
// ── Порядок предметов титульной (Олег 12.12): последний поставленный или передвинутый — поверх остальных.
// floatz:<id> — номер в стопке, floatz:# — счётчик. Работает для элементов с opts.stack (здания, замки, сад, декор).
const DRAG_Z_PREFIX = 'floatz:';
function loadZ(id) { try { return Number(localStorage.getItem(DRAG_Z_PREFIX + id)) || 0; } catch { return 0; } }
function nextZ(id) {
  try {
    const n = Math.max(10, Number(localStorage.getItem(DRAG_Z_PREFIX + '#')) || 0) + 1;
    localStorage.setItem(DRAG_Z_PREFIX + '#', String(n)); localStorage.setItem(DRAG_Z_PREFIX + id, String(n));
    return n;
  } catch { return 0; }
}
// Предмет сняли с титульной — в следующий раз он встанет сверху как новый.
export function forgetFloatZ(id) { try { localStorage.removeItem(DRAG_Z_PREFIX + id); } catch { /* ignore */ } }
const isTapMode = () => document.body.classList.contains('tp-docked');
// Предметы сцены (здания, замки, сад, декор — opts.stack) двигаются только в режиме сада (Дрон 15.12):
// вне его случайное касание домика не сдвигает раскладку, тап по зданию открывает его как раньше.
const isGardenMode = () => !!document.querySelector('.app--garden-mode');

export function useFloatDrag(id, baseTransform = '', opts = {}) {
  const pinch = !!opts.pinch;
  const mirror = !!opts.mirror;
  const tapGestures = !!opts.tapGestures; // двойной тап — зеркало, тройной — исходный размер
  const stack = opts.stack || false; // true — встаёт сверху при постановке; 'base' — внизу, пока не передвинули
  const rotate = !!opts.rotate; // двумя пальцами крутить (вместе со щипком)
  const noHide = !!opts.noHide; // не показывать крестик-скрытие по долгому тапу
                                // (кнопка Сада: долгий тап = вход в режим, не скрытие)
  const minScale = opts.minScale ?? 0.5;
  const maxScale = opts.maxScale ?? 2;
  // Дефолтную позицию держим в ref, чтобы новый объект-литерал на каждый рендер
  // не пересоздавал ref-callback (иначе слушатели переподвешиваются, сбивая жест).
  const defRef = useRef(opts.defaultOffset || { dx: 0, dy: 0 });
  defRef.current = opts.defaultOffset || { dx: 0, dy: 0 };
  // Колбэк ОДИНОЧНОГО тапа (задача Олега 2026-08-31: один тап по зданию = войти в
  // него). Держим в ref, чтобы смена идентичности функции не переподвешивала
  // слушатели. Работает только вместе с tapGestures (иначе тап открывает сразу).
  const onTapRef = useRef(opts.onTap);
  onTapRef.current = opts.onTap;
  // Колбэк УДАЛЕНИЯ через красный крестик (задача Олега 2026-08-31: долгое зажатие
  // объекта Садоводства → крестик → вернуть его на склад). Если задан — тап по
  // крестику зовёт его (снять копию с титульной) вместо стандартного скрытия
  // элемента (floathidden), которое к складу объект не возвращает.
  const onRemoveRef = useRef(opts.onRemove);
  onRemoveRef.current = opts.onRemove;

  const nodeRef = useRef(null);
  const st = useRef({
    dx: 0, dy: 0, o0x: 0, o0y: 0, startX: 0, startY: 0,
    dragging: false, moved: false, primaryId: null,
    scale: 1, pinching: false, pinchStartDist: 0, pinchStartScale: 1, pointers: new Map(),
    rot: 0, pinchStartAngle: 0, pinchStartRot: 0,
    mirrored: false, mirrorTimer: null,
    tapCount: 0, tapTimer: null,
    lpTimer: null, xNode: null, xTimer: null, clearMovedTimer: null,
  });

  const apply = useCallback(() => {
    const node = nodeRef.current;
    if (!node) return;
    const { dx, dy, scale, mirrored, rot } = st.current;
    const parts = [];
    if (baseTransform) parts.push(baseTransform);
    if (dx || dy) parts.push(`translate(${dx}px, ${dy}px)`);
    // Поворот применяем ДО масштаба/зеркала (крутим объект вокруг его центра).
    if (rot) parts.push(`rotate(${rot}deg)`);
    // Масштаб и зеркало объединяем в один scale(sx, sy): зеркало = отрицательный
    // sx при сохранении вертикального размера.
    const sx = (mirrored ? -1 : 1) * (scale || 1);
    const sy = scale || 1;
    if (sx !== 1 || sy !== 1) parts.push(`scale(${sx}, ${sy})`);
    // Пока элемент не трогали и нет базового transform — не выставляем transform,
    // чтобы сохранить штатную CSS-анимацию нажатия (:active scale) и базовый центр.
    if (!parts.length) { node.style.removeProperty('transform'); return; }
    node.style.setProperty('transform', parts.join(' '), 'important');
  }, [baseTransform]);

  // Держим элемент в рамках титульной картинки (.app), иначе — вьюпорта.
  const clampIntoBounds = useCallback(() => {
    const node = nodeRef.current;
    if (!node) return;
    const app = document.querySelector('.app');
    const b = app ? app.getBoundingClientRect()
                   : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    const r = node.getBoundingClientRect();
    let ax = 0, ay = 0;
    if (r.left < b.left + EDGE_MARGIN) ax = (b.left + EDGE_MARGIN) - r.left;
    else if (r.right > b.right - EDGE_MARGIN) ax = (b.right - EDGE_MARGIN) - r.right;
    if (r.top < b.top + EDGE_MARGIN) ay = (b.top + EDGE_MARGIN) - r.top;
    else if (r.bottom > b.bottom - EDGE_MARGIN) ay = (b.bottom - EDGE_MARGIN) - r.bottom;
    if (ax || ay) { st.current.dx += ax; st.current.dy += ay; apply(); }
  }, [apply]);

  // Шар Royal Tap закрывает середину главного экрана. Если предмет спрятался под ним — выдвигаем к ближнему краю.
  const avoidBall = useCallback(() => {
    const node = nodeRef.current; const ball = document.querySelector('#root .tp-dock-ball .tp-obj');
    if (!stack || !node || !ball || node.style.display === 'none') return false;
    const b = ball.getBoundingClientRect(); const r = node.getBoundingClientRect();
    const R = b.width / 2; const bx = b.left + R; const by = b.top + b.height / 2;
    const vx = (r.left + r.right) / 2 - bx; const vy = (r.top + r.bottom) / 2 - by; const d = Math.hypot(vx, vy);
    const need = R + Math.min(r.width, r.height) * 0.36;      // больше половины предмета снаружи
    if (!R || d >= need || Math.min(r.width, r.height) > b.width) return false;
    const ux = d > 4 ? vx / d : 0; const uy = d > 4 ? vy / d : 1;
    st.current.dx += ux * (need - d); st.current.dy += uy * (need - d); apply();
    return true;
  }, [apply, stack]);

  // Поднять предмет наверх стопки (начали двигать или менять размер).
  const raise = useCallback(() => {
    if (!stack || !nodeRef.current) return;
    const z = loadZ(id); let top = 0; try { top = Number(localStorage.getItem(DRAG_Z_PREFIX + '#')) || 0; } catch { /* ignore */ }
    nodeRef.current.style.zIndex = String(z && z === top ? z : nextZ(id) || 1);
  }, [id, stack]);

  // Прячем крестик удаления (если показан).
  const hideRemoveX = useCallback(() => {
    const s = st.current;
    if (s.xTimer) { clearTimeout(s.xTimer); s.xTimer = null; }
    if (s.xNode && s.xNode.parentNode) s.xNode.parentNode.removeChild(s.xNode);
    s.xNode = null;
  }, []);

  // Показываем крестик ✕ в углу элемента. Тап по нему → элемент скрывается.
  const showRemoveX = useCallback(() => {
    const node = nodeRef.current;
    const s = st.current;
    if (!node || s.xNode) return;
    const x = document.createElement('span');
    x.className = 'float-remove-x';
    x.textContent = '✕';
    x.setAttribute('title', trx("Убрать"));
    const onX = (e) => {
      e.preventDefault();
      e.stopPropagation();
      hideRemoveX();
      const rm = onRemoveRef.current;
      if (rm) {
        // Садоводство: вернуть объект на склад (снять копию), НЕ прятать через
        // floathidden. Компонент размонтируется сам по событию перерисовки.
        try { rm(); } catch {}
        return;
      }
      node.style.setProperty('display', 'none', 'important');
      saveHidden(id, true);
    };
    x.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); });
    x.addEventListener('click', onX);
    if (stack) {
      // Предметы сцены (13.12.2026): внутри <img> крестик не рисуется, а внутри сцены его перекрывает шар —
      // ставим крупный крестик поверх всего, на правый верхний угол предмета.
      const r = node.getBoundingClientRect();
      const put = (p, v) => x.style.setProperty(p, v, 'important');
      put('position', 'fixed'); put('right', 'auto'); put('bottom', 'auto'); put('transform', 'none');
      put('left', `${Math.max(4, Math.min(window.innerWidth - 50, r.right - 36))}px`);
      put('top', `${Math.max(4, Math.min(window.innerHeight - 130, r.top - 10))}px`);
      put('box-sizing', 'border-box'); put('width', '44px'); put('height', '44px'); put('line-height', '40px'); put('font-size', '21px');
      put('pointer-events', 'auto'); put('z-index', '100002');
      document.body.appendChild(x);
    } else node.appendChild(x);
    s.xNode = x;
    try { window.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.('medium'); } catch {}
    s.xTimer = setTimeout(() => hideRemoveX(), REMOVE_X_TTL);
  }, [id, stack, hideRemoveX]);

  // Гасим таймеры долгого удержания (крестик 500мс и зеркало 3с). Вызывается при
  // движении, втором пальце и отпускании — поэтому оба жеста требуют статичного
  // удержания без сдвига пальца.
  const clearLongPress = useCallback(() => {
    const s = st.current;
    if (s.lpTimer) { clearTimeout(s.lpTimer); s.lpTimer = null; }
    if (s.mirrorTimer) { clearTimeout(s.mirrorTimer); s.mirrorTimer = null; }
  }, []);

  const onPointerDown = useCallback((e) => {
    const node = nodeRef.current;
    if (!node) return;
    if (e.target && e.target.closest && e.target.closest('.float-remove-x')) return;
    const s = st.current;
    s.locked = isTapMode() || (!!stack && !isGardenMode());
    if (s.locked) { s.pointers.clear(); s.pinching = false; }
    if (!s.locked) raise(); // тронул последним — встал поверх остальных (Олег 12.12)
    if (pinch && !s.locked) {
      // Свежий ПЕРВЫЙ палец нового касания (isPrimary) — значит других активных
      // указателей быть не должно. Если в карте остались «залипшие» пальцы от
      // прошлого щипка (в Telegram-WebView pointerup/cancel иногда теряется при
      // прерванном мультитаче), чистим их и флаг щипка. Иначе новый одиночный тап
      // посчитается ВТОРЫМ пальцем → объект только масштабируется/крутится, но НЕ
      // двигается — жалоба Олега 2026-08-31 «подвисает, сдвинуть нельзя».
      if (e.isPrimary) { s.pointers.clear(); s.pinching = false; }
      s.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { node.setPointerCapture(e.pointerId); } catch {}
      // Второй палец → входим в режим щипка (масштаб), перетаскивание прерываем.
      if (s.pointers.size === 2) {
        clearLongPress();
        hideRemoveX();
        s.dragging = false;
        s.primaryId = null;
        const [a, b] = [...s.pointers.values()];
        s.pinchStartDist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        s.pinchStartScale = s.scale || 1;
        // Стартовый угол между пальцами → поворачиваем объект на дельту угла.
        s.pinchStartAngle = Math.atan2(b.y - a.y, b.x - a.x);
        s.pinchStartRot = s.rot || 0;
        s.pinching = true;
        s.moved = true; // подавляем клик после жеста
        raise();
        return;
      }
      if (s.pointers.size > 2) return; // лишние пальцы игнорируем
    }
    // Одиночный указатель → обычное перетаскивание.
    s.dragging = true;
    s.moved = false;
    s.primaryId = e.pointerId;
    s.o0x = s.dx; s.o0y = s.dy;
    s.startX = e.clientX - s.dx;
    s.startY = e.clientY - s.dy;
    // Долгий тап без движения → показать крестик удаления (кроме noHide-элементов).
    clearLongPress();
    if (s.locked) return;
    if (!noHide) {
      s.lpTimer = setTimeout(() => { if (!s.moved && !s.pinching) showRemoveX(); }, LONGPRESS_MS);
    }
    // Ещё более долгое удержание (3с) без движения → отразить здание зеркально.
    if (mirror) {
      s.mirrorTimer = setTimeout(() => {
        if (s.moved || s.pinching) return;
        s.mirrored = !s.mirrored;
        saveMirror(id, s.mirrored);
        hideRemoveX();
        apply();
        try { window.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.('heavy'); } catch {}
        try { window.navigator?.vibrate?.(40); } catch {}
      }, MIRROR_MS);
    }
    if (!pinch) { try { node.setPointerCapture(e.pointerId); } catch {} }
  }, [pinch, mirror, noHide, stack, id, clearLongPress, showRemoveX, hideRemoveX, apply, raise]);

  const onPointerMove = useCallback((e) => {
    const s = st.current;
    if (s.locked) {
      if (s.dragging && e.pointerId === s.primaryId && Math.hypot(e.clientX - s.o0x - s.startX, e.clientY - s.o0y - s.startY) > DRAG_THRESHOLD) s.moved = true; // палец увели — это не нажатие
      return;
    }
    if (pinch && s.pinching) {
      if (s.pointers.has(e.pointerId)) s.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (s.pointers.size >= 2) {
        const [a, b] = [...s.pointers.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        let sc = s.pinchStartScale * (dist / s.pinchStartDist);
        sc = Math.min(maxScale, Math.max(minScale, sc));
        s.scale = sc;
        if (rotate) {
          const ang = Math.atan2(b.y - a.y, b.x - a.x);
          s.rot = s.pinchStartRot + (ang - s.pinchStartAngle) * (180 / Math.PI);
        }
        apply();
      }
      return;
    }
    if (!s.dragging || (s.primaryId != null && e.pointerId !== s.primaryId)) return;
    s.dx = e.clientX - s.startX;
    s.dy = e.clientY - s.startY;
    if (!s.moved && Math.hypot(s.dx - s.o0x, s.dy - s.o0y) > DRAG_THRESHOLD) { s.moved = true; clearLongPress(); raise(); }
    apply();
  }, [pinch, rotate, minScale, maxScale, apply, clearLongPress, raise]);

  // Мульти-тап по объекту титульной (задача Олега 2026-08-30, STAGE):
  // ДВОЙНОЙ тап — отразить зеркально; ТРОЙНОЙ тап — вернуть исходный вид
  // (размер 1×, без поворота и зеркала). Считаем тапы в окне TAP_WINDOW_MS.
  const registerTap = useCallback(() => {
    const s = st.current;
    s.tapCount = (s.tapCount || 0) + 1;
    if (s.tapTimer) clearTimeout(s.tapTimer);
    s.tapTimer = setTimeout(() => {
      const n = s.tapCount;
      s.tapCount = 0;
      s.tapTimer = null;
      if (n === 1) {
        // одиночный тап → основное действие элемента (напр. войти в здание)
        const fn = onTapRef.current;
        if (fn) { try { fn(); } catch {} }
      } else if (s.locked) {
        // режим тапа: частые тапы не зеркалят и не сбрасывают объект
      } else if (n === 2) {
        // двойной тап → зеркало
        s.mirrored = !s.mirrored;
        saveMirror(id, s.mirrored);
        apply();
        try { window.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.('medium'); } catch {}
      } else if (n >= 3) {
        // тройной тап → исходный размер (сброс масштаба/поворота/зеркала)
        s.scale = 1; s.rot = 0; s.mirrored = false;
        saveScale(id, 1); saveRotate(id, 0); saveMirror(id, false);
        apply();
        clampIntoBounds();
        try { window.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.('rigid'); } catch {}
      }
    // Если у элемента есть действие на одиночный тап (вход в здание) — ждём
    // следующий тап короче, чтобы здание открывалось быстрее (perf 2026-12-02).
    // Открывать сразу нельзя: открывшееся окно перехватит второй тап и
    // двойной/тройной жест (зеркало/сброс) перестанет работать.
    }, onTapRef.current ? TAP_WINDOW_OPEN_MS : TAP_WINDOW_MS);
  }, [id, apply, clampIntoBounds]);

  const onPointerUp = useCallback((e) => {
    const node = nodeRef.current;
    const s = st.current;
    if (pinch) s.pointers.delete(e.pointerId);
    try { node && node.releasePointerCapture(e.pointerId); } catch {}
    if (s.pinching) {
      if (s.pointers.size < 2) {
        s.pinching = false;
        saveScale(id, s.scale);
        if (rotate) saveRotate(id, s.rot);
        clampIntoBounds();
        s.dragging = false;
        s.primaryId = null;
        if (s.clearMovedTimer) clearTimeout(s.clearMovedTimer);
        s.clearMovedTimer = setTimeout(() => { s.moved = false; }, 300);
      }
      return;
    }
    if (!s.dragging || (s.primaryId != null && e.pointerId !== s.primaryId)) return;
    s.dragging = false;
    s.primaryId = null;
    clearLongPress();
    if (s.locked) { if (!s.moved && tapGestures) registerTap(); return; }
    // Из-под шара Royal Tap больше не выталкиваем: предмет стоит там, где его поставили (Дрон 15.12).
    if (s.moved) { clampIntoBounds(); saveOffset(id, s.dx, s.dy); }
    else {
      s.dx = s.o0x; s.dy = s.o0y; apply();
      // держали до крестика — это не нажатие: здание не открываем, ждём решения игрока
      if (tapGestures && !s.xNode) registerTap(); // чистый тап → двойной/тройной жест
    }
  }, [id, pinch, rotate, tapGestures, clampIntoBounds, clearLongPress, apply, registerTap]);

  const onClickCapture = useCallback((e) => {
    // Для элементов с мульти-тапом ВСЕГДА глушим нативный клик: открытие/жесты
    // идут через registerTap (иначе первый тап двойного/тройного сразу сработал бы
    // как onClick). Для остальных — глушим только после перетаскивания.
    // Клик по крестику «убрать» (он дописан ВНУТРЬ узла) не глушим — иначе захват
    // клика на узле съедал его и замок/объект не убирался (STAGE 2026-12-02, замки).
    if (e.target && e.target.closest && e.target.closest('.float-remove-x')) return;
    if (st.current.moved || tapGestures) { e.preventDefault(); e.stopPropagation(); st.current.moved = false; }
  }, [tapGestures]);

  const onDragStart = useCallback((e) => { e.preventDefault(); }, []);

  // Сброс раскладки (кнопка 🔄): вернуть на место, сбросить размер/зеркало и показать.
  const onReset = useCallback(() => {
    const node = nodeRef.current;
    const s = st.current;
    hideRemoveX();
    clearLongPress();
    if (s.clearMovedTimer) { clearTimeout(s.clearMovedTimer); s.clearMovedTimer = null; }
    if (s.tapTimer) { clearTimeout(s.tapTimer); s.tapTimer = null; }
    s.tapCount = 0;
    // Дефолт может быть функцией (напр. freeSpot у садового декора) — вычислим его.
    let def = defRef.current;
    if (typeof def === 'function') { try { def = def(node) || { dx: 0, dy: 0 }; } catch { def = { dx: 0, dy: 0 }; } }
    s.dx = Number(def && def.dx) || 0;
    s.dy = Number(def && def.dy) || 0;
    s.scale = 1;
    s.mirrored = false;
    s.rot = 0;
    s.pointers.clear();
    s.pinching = false;
    if (node) { node.style.removeProperty('display'); }
    apply();
  }, [hideRemoveX, clearLongPress, apply]);

  const onAvoid = useCallback(() => { if (avoidBall()) { clampIntoBounds(); saveOffset(id, st.current.dx, st.current.dy); } }, [id, avoidBall, clampIntoBounds]);

  const ref = useCallback((node) => {
    const prev = nodeRef.current;
    if (prev && prev !== node) {
      prev.removeEventListener('pointerdown', onPointerDown);
      prev.removeEventListener('pointermove', onPointerMove);
      prev.removeEventListener('pointerup', onPointerUp);
      prev.removeEventListener('pointercancel', onPointerUp);
      prev.removeEventListener('click', onClickCapture, true);
      prev.removeEventListener('dragstart', onDragStart);
      window.removeEventListener('floatlayout:reset', onReset);
      window.removeEventListener('floatlayout:avoid', onAvoid);
    }
    nodeRef.current = node;
    if (!node) { hideRemoveX(); return; }
    node.style.touchAction = 'none';
    node.style.userSelect = 'none';
    node.style.webkitUserSelect = 'none';
    node.addEventListener('pointerdown', onPointerDown);
    node.addEventListener('pointermove', onPointerMove);
    node.addEventListener('pointerup', onPointerUp);
    node.addEventListener('pointercancel', onPointerUp);
    node.addEventListener('click', onClickCapture, true);
    node.addEventListener('dragstart', onDragStart);
    // На «вернуть всё» реагируют кнопки/баннеры/xmas-декор/садовый декор — не здания и не замки.
    if (idIsResettable(id)) window.addEventListener('floatlayout:reset', onReset);
    if (stack) window.addEventListener('floatlayout:avoid', onAvoid);
    if (isHidden(id)) node.style.setProperty('display', 'none', 'important');
    if (stack) node.style.zIndex = String(loadZ(id) || (stack === 'base' ? 1 : nextZ(id)) || 1);
    let def = defRef.current;
    if (typeof def === 'function') {
      let had = null; try { had = localStorage.getItem(DRAG_POS_PREFIX + id); } catch { /* ignore */ }
      def = had ? null : def(node) || { dx: 0, dy: 0 };
      if (def) saveOffset(id, def.dx, def.dy);
    }
    const off = loadOffset(id, def);
    st.current.dx = off.dx; st.current.dy = off.dy;
    st.current.scale = pinch ? loadScale(id) : 1;
    st.current.mirrored = mirror ? loadMirror(id) : false;
    st.current.rot = rotate ? loadRotate(id) : 0;
    apply();
    if (off.dx || off.dy) requestAnimationFrame(() => clampIntoBounds());
  }, [id, pinch, mirror, rotate, stack, apply, clampIntoBounds, onPointerDown, onPointerMove, onPointerUp, onClickCapture, onDragStart, onReset, onAvoid, hideRemoveX]);

  return ref;
}
