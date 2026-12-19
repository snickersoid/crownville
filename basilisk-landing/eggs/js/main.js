/*  Ввод: кнопки корпуса (мультитач через pointer events), тапы по четвертям экрана, клавиатура. */
(function () {
  'use strict';

  const canvas = document.getElementById('screen');
  Game.init(canvas);
  Sprites.load(window.SPRITE_MANIFEST || {}, window.SPRITE_BASE || '').then(() => Game.invalidate());

  // ---------- Telegram Mini App ----------
  // Открыта из бота — Telegram передал данные запуска (в т.ч. в Telegram Web, где мини-апп сидит в iframe).
  // Без данных, но в iframe — значит встроена в приложение Basilisk: Telegram у родителя, вибро через postMessage.
  const tgw = window.Telegram && window.Telegram.WebApp;
  const tg = tgw && tgw.initData ? tgw : null;
  let embedded = false;
  if (!tg) { try { embedded = window.parent !== window; } catch (e) { embedded = true; } }
  if (tg) {
    // На весь экран: развернуть шторку, а на телефоне — полноэкранный режим Telegram (Bot API 8.0+)
    const full = () => {
      try {
        if (!tg.isExpanded) tg.expand();
        const phone = /^(android|ios)$/.test(tg.platform || '');
        if (phone && !tg.isFullscreen && typeof tg.requestFullscreen === 'function'
            && tg.isVersionAtLeast && tg.isVersionAtLeast('8.0')) tg.requestFullscreen();
      } catch (e) { /* старый клиент Telegram */ }
    };
    try {
      tg.ready();
      tg.expand();
      full();
      setTimeout(full, 400);
      if (tg.onEvent) tg.onEvent('viewportChanged', () => { try { if (!tg.isExpanded) tg.expand(); } catch (e) {} });
      if (tg.disableVerticalSwipes) tg.disableVerticalSwipes();   // свайп вниз не закрывает игру
      if (tg.setHeaderColor) tg.setHeaderColor('#17110f');
      if (tg.setBackgroundColor) tg.setBackgroundColor('#17110f');
    } catch (e) { /* старый клиент Telegram */ }
  }
  const haptic = tg && tg.HapticFeedback && tg.isVersionAtLeast && tg.isVersionAtLeast('6.1') ? tg.HapticFeedback : null;

  const vibrate = (p) => {
    try {
      if (embedded) {
        const kind = Array.isArray(p) ? 'error' : (p > 20 ? 'medium' : 'light');
        window.parent.postMessage({ type: 'eggs-haptic', kind }, '*');
        return;
      }
      if (haptic) {
        if (Array.isArray(p)) haptic.notificationOccurred('error');
        else haptic.impactOccurred(p > 20 ? 'medium' : 'light');
        return;
      }
      if (navigator.vibrate) navigator.vibrate(p);
    } catch (e) { /* нет вибро */ }
  };
  Game.onPenalty = () => vibrate([50, 30, 50]);

  const moveBtns = Array.from(document.querySelectorAll('.rbtn'));
  const flash = (el) => {
    if (!el) return;
    el.classList.add('on');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('on'), 130);
  };

  // ---------- кнопки корпуса ----------
  document.querySelectorAll('[data-act]').forEach((btn) => {
    let hold = null;
    let longDone = false;

    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      Snd.unlock();
      try { btn.setPointerCapture(e.pointerId); } catch (_) { /* старый браузер */ }
      clearTimeout(btn._t);
      btn.classList.add('on');
      vibrate(15);
      switch (btn.dataset.act) {
        case 'move': Game.move(+btn.dataset.pos); break;
        case 'gameA': Game.start('A'); break;
        case 'gameB': Game.start('B'); break;
        case 'time':
          longDone = false;
          hold = setTimeout(() => { hold = null; longDone = true; Game.toggleSound(); vibrate(30); }, 600);
          break;
      }
    });

    const release = (e) => {
      btn.classList.remove('on');
      if (btn.dataset.act === 'time' && hold) {
        clearTimeout(hold);
        hold = null;
        if (!longDone && e.type === 'pointerup') Game.timeButton();
      }
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  });

  // ---------- тап по четверти экрана ----------
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    Snd.unlock();
    const q = Game.quadrant(e.clientX, e.clientY);
    Game.move(q);
    flash(moveBtns.find((b) => +b.dataset.pos === q));
    vibrate(15);
  });

  // ---------- клавиатура (по физическим клавишам — работает и в русской раскладке) ----------
  const KEYPOS = { KeyQ: 0, KeyA: 1, KeyP: 2, KeyL: 3 };
  document.addEventListener('keydown', (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    Snd.unlock();
    const cur = Game.state.catcher;
    const side = cur >= 2 ? 2 : 0, low = cur & 1;
    let pos = KEYPOS[e.code];
    if (e.code === 'ArrowUp') pos = side;
    if (e.code === 'ArrowDown') pos = side + 1;
    if (e.code === 'ArrowLeft') pos = low;
    if (e.code === 'ArrowRight') pos = 2 + low;
    if (pos != null) {
      e.preventDefault();
      Game.move(pos);
      flash(moveBtns.find((b) => +b.dataset.pos === pos));
      return;
    }
    if (e.code === 'Digit1' || e.code === 'Numpad1') { Game.start('A'); flash(document.getElementById('btn-a')); }
    else if (e.code === 'Digit2' || e.code === 'Numpad2') { Game.start('B'); flash(document.getElementById('btn-b')); }
    else if (e.code === 'KeyT' || e.code === 'Space') { e.preventDefault(); Game.timeButton(); flash(document.getElementById('btn-time')); }
    else if (e.code === 'KeyM') Game.toggleSound();
  });

  // ---------- никакого зума, скролла и меню от случайных касаний ----------
  const stop = (e) => e.preventDefault();
  document.addEventListener('gesturestart', stop);
  document.addEventListener('dblclick', stop);
  document.addEventListener('contextmenu', stop);
  document.addEventListener('touchmove', stop, { passive: false });
  document.addEventListener('touchstart', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
})();
