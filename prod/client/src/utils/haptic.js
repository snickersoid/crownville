// Лёгкая вибрация (Telegram HapticFeedback) на нажатия и результаты действий.
// Вне Telegram и в клиентах < 6.1 — ничего не делает.
// Выключатель: localStorage.cv_haptic_off = '1'.

const MIN_GAP_MS = 60;
let lastAt = 0;

function getHaptic() {
  try {
    if (localStorage.getItem('cv_haptic_off') === '1') return null;
  } catch { /* ignore */ }
  try {
    const wa = window.Telegram?.WebApp;
    if (!wa || !wa.HapticFeedback) return null;
    if (typeof wa.isVersionAtLeast === 'function' && !wa.isVersionAtLeast('6.1')) return null;
    return wa.HapticFeedback;
  } catch {
    return null;
  }
}

function fire(fn) {
  const now = Date.now();
  if (now - lastAt < MIN_GAP_MS) return;
  const hf = getHaptic();
  if (!hf) return;
  lastAt = now;
  try { fn(hf); } catch { /* ignore */ }
}

export function isHapticOn() {
  try { return localStorage.getItem('cv_haptic_off') !== '1'; } catch { return true; }
}

export function setHapticOn(on) {
  try {
    if (on) localStorage.removeItem('cv_haptic_off');
    else localStorage.setItem('cv_haptic_off', '1');
  } catch { /* ignore */ }
}

export function tapHaptic() {
  fire((hf) => hf.impactOccurred('light'));
}

export function successHaptic() {
  fire((hf) => hf.notificationOccurred('success'));
}

export function errorHaptic() {
  fire((hf) => hf.notificationOccurred('error'));
}

// Обёртка для промиса действия: успех → success, ошибка → error
// (отмена оплаты пользователем — e.cancelled — без вибрации). Результат/ошибка проходят дальше как есть.
export function withResultHaptic(promise) {
  return promise.then(
    (r) => { successHaptic(); return r; },
    (e) => { if (!e || !e.cancelled) errorHaptic(); throw e; },
  );
}

const TAP_SELECTOR = 'button, [role="button"], .btn, a';
let installed = false;

// Один глобальный слушатель: pointerdown (capture, passive) по кнопкам/ссылкам.
// Без preventDefault — скролл и драг не затрагиваются.
export function installTapHaptics() {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  document.addEventListener('pointerdown', (e) => {
    try {
      if (e.button !== undefined && e.button !== 0) return;
      const t = e.target;
      const el = t && typeof t.closest === 'function' ? t.closest(TAP_SELECTOR) : null;
      if (!el) return;
      if (el.disabled || el.getAttribute('aria-disabled') === 'true' || el.closest('fieldset[disabled]')) return;
      tapHaptic();
    } catch { /* ignore */ }
  }, { capture: true, passive: true });
}
