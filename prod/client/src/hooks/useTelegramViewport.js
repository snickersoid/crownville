import { useEffect } from 'react';

/* Fullscreen на телефоне (iPhone 13 mini, Дрон 2026-10-11): в честном fullscreen
   (Bot API 8.0+) webview уходит под чёлку, кнопки Telegram и home-indicator.
   CSS env(safe-area-inset-*) их не отдаёт — только JS-API safeAreaInset
   (устройство) + contentSafeAreaInset (контролы Telegram). Возвращает сумму
   отступов сверху и снизу, на которую html.tg-fs-phone поджимает body. */
function applyPhoneFullscreen() {
  const tg = window.Telegram?.WebApp;
  const html = document.documentElement;
  const on = html.dataset.fsPhone === '1' && !!tg?.isFullscreen;
  html.classList.toggle('tg-fs-phone', on);
  if (!on) return 0;
  const csa = tg.contentSafeAreaInset || {};
  const sa = tg.safeAreaInset || {};
  let top = (Number(sa.top) || 0) + (Number(csa.top) || 0);
  let bottom = (Number(sa.bottom) || 0) + (Number(csa.bottom) || 0);
  // Инсеты ещё не пришли — типовые для iPhone с чёлкой, чтобы шапка не ушла под кнопки.
  const touch = ['ios', 'android'].includes(String(tg.platform || '').toLowerCase());
  if (top <= 0 && touch) { top = 94; if (bottom <= 0) bottom = 34; }
  html.style.setProperty('--tg-safe-top', `${top}px`);
  html.style.setProperty('--tg-safe-bottom', `${bottom}px`);
  return top + bottom;
}

function applyViewportHeight() {
  const tg = window.Telegram?.WebApp;
  const inset = applyPhoneFullscreen();
  let h = inset > 0
    ? window.innerHeight - inset
    : (tg?.viewportStableHeight || tg?.viewportHeight || window.innerHeight);
  // 12.12 (Олег): после сворачивания мини-аппа Telegram оставляет «свёрнутую»
  // высоту (десятки px) в viewportStableHeight и не всегда шлёт новую после
  // разворота → .app сжимался, был чёрный экран с одним нижним меню.
  // Если высота Telegram явно меньше окна — верим окну.
  const ih = window.innerHeight || 0;
  if (inset <= 0 && ih > 200 && h < ih * 0.6) h = ih;
  if (h > 0) {
    document.documentElement.style.setProperty('--app-height', `${h}px`);
  }
}

/** Keeps --app-height in sync with Telegram WebView (100dvh is broken on some Android builds). */
export function useTelegramViewport() {
  useEffect(() => {
    applyViewportHeight();
    const tg = window.Telegram?.WebApp;
    const onResize = () => applyViewportHeight();
    const events = ['viewportChanged', 'fullscreenChanged', 'safeAreaChanged', 'contentSafeAreaChanged'];
    // После разворота размеры приходят с задержкой — перепроверяем несколько раз.
    let timers = [];
    const onShow = () => {
      if (document.visibilityState !== 'visible') return;
      timers.forEach(clearTimeout);
      timers = [0, 150, 500, 1200].map(ms => setTimeout(applyViewportHeight, ms));
    };
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('focus', onShow);
    window.addEventListener('pageshow', onShow);
    events.forEach(e => tg?.onEvent?.(e, onResize));
    tg?.onEvent?.('activated', onShow);
    return () => {
      timers.forEach(clearTimeout);
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('focus', onShow);
      window.removeEventListener('pageshow', onShow);
      tg?.offEvent?.('activated', onShow);
      window.removeEventListener('resize', onResize);
      events.forEach(e => tg?.offEvent?.(e, onResize));
    };
  }, []);
}
