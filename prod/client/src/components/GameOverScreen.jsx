import { useState } from 'react';
import { createPortal } from 'react-dom';
import { restartGame } from '../api';
import { useT } from '../i18n/index.jsx';

// 💀 Game Over (Олег 2026-08-25): у кого королевство разбили «в щепки» новички
// по весеннему ивенту Руин (ратуша снесена до основания, флаг ruinRazed) — при
// входе на весь экран падает арт разрушенного замка + текст и кнопка «начать
// заново». Пока флаг стоит — игрок фактически выведен из игры (оверлей поверх
// всего блокирует интерфейс).
//
// 🏰 2026-08-28 (Олег, photo): раньше «Начать заново» лишь открывала реф-ссылку
// бота, но повторный вход грузил тот же razed-аккаунт → игрок НЕ мог начать
// заново, вечный Game Over. Теперь кнопка бьёт в /api/game/restart: сервер
// обнуляет прогресс к новичку (город/армия/герои/ресурсы), реальные деньги/
// кошелёк/рефералка сохраняются, и приложение перезагружается в чистую игру.
export default function GameOverScreen({ gameOver, telegramId }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!gameOver || !gameOver.active) return null;

  // Ссылка владельца (Олег <ADMIN_TG_ID>) — фолбэк, если сброс на сервере не удался.
  const url = gameOver.referralUrl || 'https://t.me/Crownvillebot?start=ref_393596785';
  const openLink = () => {
    const tg = window.Telegram?.WebApp;
    if (tg && typeof tg.openTelegramLink === 'function' && /^https?:\/\/t\.me\//i.test(url)) {
      try { tg.openTelegramLink(url); return; } catch {}
    }
    if (tg && typeof tg.openLink === 'function') {
      try { tg.openLink(url); return; } catch {}
    }
    try { window.open(url, '_blank'); return; } catch {}
    try { window.location.href = url; } catch {}
  };

  const startOver = async () => {
    if (busy) return;
    setBusy(true);
    setErr('');
    try {
      await restartGame(telegramId);
      // Чистый лист готов на сервере — перезагружаем мини-апп в свежую игру.
      try { window.location.reload(); return; } catch {}
      window.location.href = window.location.href;
    } catch (e) {
      // Сброс не удался — не оставляем игрока в тупике: даём фолбэк по ссылке.
      setErr(t('gox.restartFail'));
      setBusy(false);
      openLink();
    }
  };

  return createPortal(
    <div className="gameover-overlay">
      <div className="gameover-card">
        <img className="gameover-art" src="/assets/game-over-ruins.jpg" alt={t('gox.alt')} />
        <h1 className="gameover-title">{t('gox.title')}</h1>
        <p className="gameover-text">
          {t('gox.body')}
        </p>
        <button className="gameover-btn" type="button" onClick={startOver} disabled={busy}>
          {busy ? t('gox.reviving') : t('gox.startOver')}
        </button>
        {err ? <p className="gameover-text" style={{ color: '#ffb3b3', marginTop: 8 }}>{err}</p> : null}
      </div>
    </div>,
    document.body,
  );
}
