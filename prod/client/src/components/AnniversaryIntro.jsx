import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n/index.jsx';

// «Нам 5 месяцев» — юбилейное интро (задача Олега 2026-08-14, PROD).
// Интро-видео поверх всей игры показывается ПЕРЕД КАЖДЫМ заходом в период
// промо (как на стейдже), звук включён по умолчанию, кнопки «Пропустить» нет —
// закрывается ТОЛЬКО по кнопке «Зайти в Королевство». Баннер плавает поверх.
// Промо (интро + бесплатная ярмарка) действует до конца вс 16.08.2026 23:59 МСК,
// после чего интро больше не монтируется.
const ANNIV_EVENT_END = new Date('2026-08-16T23:59:00+03:00').getTime();
// Задача Олега 2026-08-14: интро показываем ОДИН раз. После того как игрок
// нажал «Зайти в Королевство» — больше не показываем (флаг в localStorage).
const ANNIV_SEEN_KEY = 'cv_anniv5_entered_v1';

function annivSeen() {
  try { return localStorage.getItem(ANNIV_SEEN_KEY) === '1'; } catch { return false; }
}

export function markAnniversarySeen() {
  try { localStorage.setItem(ANNIV_SEEN_KEY, '1'); } catch { /* ignore */ }
}

export function shouldShowAnniversary() {
  // Показываем только пока идёт промо И игрок ещё не заходил в Королевство.
  return Date.now() < ANNIV_EVENT_END && !annivSeen();
}

function fmtNum(n) {
  const v = Math.round(Number(n) || 0);
  return v.toLocaleString('ru-RU');
}

export default function AnniversaryIntro({ players = 0, tonTurnover = 0, onClose }) {
  const { t } = useT();
  const videoRef = useRef(null);
  // Звук включён по умолчанию (задача Олега). Если браузер/webview заблокирует
  // автозапуск со звуком — откатимся в muted и покажем кнопку «Включить звук».
  const [muted, setMuted] = useState(false);
  const closedRef = useRef(false);

  const close = () => {
    if (closedRef.current) return;
    closedRef.current = true;
    // Зашёл в Королевство — интро больше не показываем.
    markAnniversarySeen();
    onClose && onClose();
  };

  useEffect(() => {
    const el = videoRef.current;
    // Принудительно включаем звук при первом же касании/жесте пользователя,
    // даже если автозапуск со звуком заблокирован webview или звук выключен
    // в настройках браузера/Telegram (задача Олега: «включай на этот раз»).
    const forceSound = () => {
      const v = videoRef.current;
      if (!v) return;
      try {
        v.muted = false;
        v.volume = 0.7;
        setMuted(false);
        v.play().catch(() => {});
      } catch { /* ignore */ }
    };
    if (el) {
      el.muted = false;
      el.volume = 0.7;
      // Пытаемся играть со звуком; если политика автозапуска не даст —
      // проигрываем без звука и включим звук на первом жесте.
      Promise.resolve(el.play()).catch(() => {
        try {
          el.muted = true;
          setMuted(true);
          el.play().catch(() => {});
        } catch { /* ignore */ }
      });
    }
    // Ловим первый жест пользователя где угодно и включаем звук.
    const evs = ['pointerdown', 'touchstart', 'click', 'keydown'];
    const onGesture = () => { forceSound(); };
    evs.forEach((ev) => document.addEventListener(ev, onGesture, { once: true, passive: true, capture: true }));
    // Задача Олега 2026-08-14: интро НЕ закрывается само — только по кнопке
    // «Зайти в Королевство». Никакого авто-таймера и авто-закрытия по окончании.
    return () => {
      evs.forEach((ev) => document.removeEventListener(ev, onGesture, { capture: true }));
    };
  }, []);

  const toggleSound = () => {
    const el = videoRef.current;
    if (!el) return;
    const next = !muted;
    setMuted(next);
    el.muted = next;
    el.volume = 0.7;
    if (!next) { try { el.play().catch(() => {}); } catch { /* ignore */ } }
  };

  // «Посмотреть ещё раз» — перематываем видео в начало и играем со звуком.
  const replay = () => {
    const el = videoRef.current;
    if (!el) return;
    try {
      el.currentTime = 0;
      el.muted = false;
      el.volume = 0.7;
      setMuted(false);
      el.play().catch(() => {});
    } catch { /* ignore */ }
  };

  return (
    <div className="anniv-overlay" onClick={(e) => e.stopPropagation()}>
      <video
        ref={videoRef}
        className="anniv-video"
        src="/assets/anniversary-video.mp4"
        autoPlay
        muted={muted}
        playsInline
        preload="auto"
        controls={false}
        disablePictureInPicture
      />

      {/* Юбилейный баннер поверх видео */}
      <div className="anniv-banner">
        <div className="anniv-banner__sparks">✨👑✨</div>
        <div className="anniv-banner__title">{t('anx.title')}</div>
        <div className="anniv-banner__sub">{t('anx.sub')}</div>
        <div className="anniv-banner__stats">
          <div className="anniv-stat">
            <div className="anniv-stat__ico">🛡️</div>
            <div className="anniv-stat__val">{fmtNum(players)}</div>
            <div className="anniv-stat__lbl">{t('anx.livePlayers')}</div>
          </div>
          <div className="anniv-stat">
            <div className="anniv-stat__ico">💎</div>
            <div className="anniv-stat__val">{fmtNum(tonTurnover)} GRAM</div>
            <div className="anniv-stat__lbl">{t('anx.turnover')}</div>
          </div>
        </div>
        {/* Задача Олега 2026-08-14: баннер о свободном входе под статистикой */}
        <div className="anniv-banner__free">
          {t('anx.freeEntry')}
        </div>
      </div>

      <button type="button" className="anniv-sound" onClick={toggleSound}>
        {muted ? t('anx.soundOn') : t('anx.sound')}
      </button>

      {/* Зайти в Королевство — закрывает интро и открывает игру */}
      <button type="button" className="anniv-enter" onClick={close}>
        {t('anx.enterKingdom1')}<br />{t('anx.enterKingdom2')}
      </button>

      {/* Посмотреть ещё раз — перематывает ролик в начало */}
      <button type="button" className="anniv-replay" onClick={replay}>
        {t('anx.replay1')}<br />{t('anx.replay2')}
      </button>
    </div>
  );
}
