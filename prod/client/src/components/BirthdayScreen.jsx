import { trx } from '../i18n/tx.js';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ackBirthday } from '../api';

// 🎂 День рождения (Олег 2026-09-04, photo=баннер «С Днём Рождения»).
// Когда именинник заходит в игру — на весь экран падает поздравительный баннер
// с фанфарами и крестиком-закрытием. Показ РОВНО один раз в его ДР: сервер
// отдаёт birthday.active только пока не пришёл /birthday/ack (birthdayAckYear),
// а localStorage-замок по дате страхует от повторного показа в этой сессии.
function seenKey(md, year) {
  return `cv_birthday_seen_${year}_${md}`;
}

export default function BirthdayScreen({ birthday, telegramId }) {
  const audioRef = useRef(null);
  const closedRef = useRef(false);
  const md = birthday?.md;
  const year = birthday?.year;
  const [closed, setClosed] = useState(() => {
    try { return md ? localStorage.getItem(seenKey(md, year)) === '1' : false; } catch { return false; }
  });

  const active = !!(birthday && birthday.active) && !closed;

  useEffect(() => {
    if (!active) return;
    const el = audioRef.current;
    // Пытаемся сыграть фанфары сразу; если автозапуск заблокирован webview —
    // проигрываем на первом же касании пользователя.
    const play = () => { try { el && el.play().catch(() => {}); } catch { /* ignore */ } };
    play();
    const evs = ['pointerdown', 'touchstart', 'click', 'keydown'];
    const onGesture = () => { play(); };
    evs.forEach((ev) => document.addEventListener(ev, onGesture, { once: true, passive: true, capture: true }));
    return () => {
      evs.forEach((ev) => document.removeEventListener(ev, onGesture, { capture: true }));
    };
  }, [active]);

  if (!active) return null;

  const close = () => {
    if (closedRef.current) return;
    closedRef.current = true;
    try { const el = audioRef.current; if (el) { el.pause(); } } catch { /* ignore */ }
    try { if (md) localStorage.setItem(seenKey(md, year), '1'); } catch { /* ignore */ }
    // Помечаем на сервере — больше в этот ДР не покажем (и с других устройств).
    try { ackBirthday(telegramId); } catch { /* ignore */ }
    setClosed(true);
  };

  return createPortal(
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 100000,
        background: 'rgba(6, 10, 24, 0.92)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 12, animation: 'cvBirthdayFade 260ms ease-out',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <style>{`
        @keyframes cvBirthdayFade { from { opacity: 0; } to { opacity: 1; } }
        @keyframes cvBirthdayPop { from { transform: scale(0.86); opacity: 0; } to { transform: scale(1); opacity: 1; } }
      `}</style>

      <div
        style={{
          position: 'relative', maxWidth: 'min(96vw, 720px)', maxHeight: '90vh',
          borderRadius: 18, overflow: 'hidden',
          boxShadow: '0 18px 60px rgba(0,0,0,0.6), 0 0 0 2px rgba(255,214,102,0.55)',
          animation: 'cvBirthdayPop 360ms cubic-bezier(0.2, 0.9, 0.3, 1.2)',
        }}
      >
        <img
          src="/assets/birthday-banner.jpg"
          alt={trx("С Днём Рождения!")}
          style={{ display: 'block', width: '100%', height: 'auto', maxHeight: '90vh', objectFit: 'contain' }}
        />
        <button
          type="button"
          onClick={close}
          aria-label={trx("Закрыть")}
          style={{
            position: 'absolute', top: 10, right: 10,
            width: 42, height: 42, borderRadius: '50%',
            border: '2px solid rgba(255,255,255,0.85)',
            background: 'rgba(0,0,0,0.55)', color: '#fff',
            fontSize: 22, lineHeight: '38px', fontWeight: 700,
            cursor: 'pointer', padding: 0,
          }}
        >
          ✕
        </button>
      </div>

      <audio ref={audioRef} src="/sounds/fanfare.wav" preload="auto" />
    </div>,
    document.body,
  );
}
