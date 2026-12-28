// «Рубеж»: отдельный квест-режим. Сама игра - страница /rubezh/index.html (WebGL) во весь экран, здесь только рамка.
// Запросы (/api/rubezh), языки и отступы Telegram страница берёт сама из window.parent (тот же домен).
// Сообщения от страницы: {rubezh:'close'} закрыть, {rubezh:'reload'} открыть заново свежую версию, {rubezh:'link', game} другая игра,
// {rubezh:'battle', on} идёт бой: закрытие приложения Telegram переспрашивает, чтобы случайное касание не съело попытку.
// Своих зависимостей от словарей нет, поэтому файл одинаков для стейджа и прода.
import { useEffect, useRef, useState } from 'react';

// Те же ссылки, что в GameLinks.jsx.
const LINKS = {
  lands: 'https://t.me/NewCrownLandsBot?start=ref_393596785',
  basilisk: 'https://t.me/BasiliskCrownvilleBot?start=ref_393596785',
  cards: 'https://t.me/CrownCards_game?startapp=r393596785',
};
// [не открылось, ещё раз, закрыть]
const TEXT = {
  ru: ['Рубеж не открылся. Проверь интернет.', 'Ещё раз', 'Закрыть'],
  en: ['The outpost did not open. Check your internet.', 'Try again', 'Close'],
  uk: ['Рубіж не відкрився. Перевір інтернет.', 'Ще раз', 'Закрити'],
  tr: ['Sınır açılmadı. İnternetini kontrol et.', 'Tekrar dene', 'Kapat'],
  pt: ['A fronteira não abriu. Verifique a internet.', 'Tentar de novo', 'Fechar'],
  es: ['La frontera no se abrió. Revisa tu internet.', 'Reintentar', 'Cerrar'],
  ar: ['لم يُفتح الثغر. تحقق من الإنترنت.', 'أعد المحاولة', 'إغلاق'],
};
function langNow() {
  try { const l = localStorage.getItem('cv_lang'); if (TEXT[l]) return l; } catch { /* хранилище закрыто */ }
  return TEXT[document.documentElement.lang] ? document.documentElement.lang : 'ru';
}
const tgApp = () => window.Telegram?.WebApp;

function openLink(game) {
  const url = Object.hasOwn(LINKS, game) ? LINKS[game] : null; if (!url) return;
  const tg = tgApp();
  if (tg && tg.initData && typeof tg.openTelegramLink === 'function') tg.openTelegramLink(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}

export default function RubezhScreen({ onClose }) {
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState('load');            // load | ok | fail
  const frame = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Подтверждение закрытия: включаем только на время боя и возвращаем как было.
  const guard = useRef(false);
  const setGuard = (on) => {
    const tg = tgApp();
    try {
      if (on && !guard.current && !tg?.isClosingConfirmationEnabled) { tg?.enableClosingConfirmation?.(); guard.current = true; }
      else if (!on && guard.current) { guard.current = false; tg?.disableClosingConfirmation?.(); }
    } catch { /* старый клиент */ }
  };
  const again = () => { setGuard(false); setState('load'); setNonce((n) => n + 1); };

  useEffect(() => {
    const onMsg = (ev) => {
      if (ev.origin !== window.location.origin || ev.source !== frame.current?.contentWindow || !ev.data || typeof ev.data !== 'object') return;
      const m = ev.data.rubezh;
      if (m === 'close') closeRef.current?.();
      else if (m === 'reload') again();
      else if (m === 'link') openLink(ev.data.game);
      else if (m === 'battle') setGuard(ev.data.on === true);
    };
    window.addEventListener('message', onMsg);
    // Джойстик тянут вниз: на обычных телефонах Telegram в это время сворачивает окно. Возвращаем как было.
    const tg = tgApp(); let was = false;
    try { was = tg?.isVerticalSwipesEnabled !== false; if (was) tg?.disableVerticalSwipes?.(); tg?.expand?.(); } catch { /* старый клиент */ }
    const old = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('message', onMsg); setGuard(false);
      document.body.style.overflow = old;
      try { if (was) tg?.enableVerticalSwipes?.(); } catch { /* старый клиент */ }
    };
  }, []);

  // Страница не загрузилась за 20 с - показать выход: своей кнопки «закрыть» у неё ещё нет.
  useEffect(() => {
    if (state !== 'load') return undefined;
    const id = setTimeout(() => setState((s) => (s === 'load' ? 'fail' : s)), 20000);
    return () => clearTimeout(id);
  }, [state, nonce]);

  // Сервер на любой неизвестный адрес отвечает главной страницей игры: убедиться, что внутри именно «Рубеж».
  const onLoad = () => {
    let ok = true;
    try { ok = /^\/rubezh\//.test(frame.current.contentWindow.location.pathname) && !frame.current.contentDocument.getElementById('root'); } catch { /* */ }
    setState(ok ? 'ok' : 'fail');
    try { frame.current.contentWindow.focus(); } catch { /* */ }
  };

  const lang = langNow(); const tx = TEXT[lang];
  const btn = { padding: '11px 26px', margin: 6, borderRadius: 12, border: '1px solid #c9a24a', background: '#2a1a1c', color: '#f3ead6', fontSize: 16, fontWeight: 700 };
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 5000, background: '#0d1524' }}>
      <iframe key={nonce} ref={frame} title="rubezh" src={'/rubezh/index.html' + (nonce ? '?r=' + nonce : '')} onLoad={onLoad} allow="autoplay" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0, touchAction: 'none' }} />
      {state === 'fail' && (
        <div dir={lang === 'ar' ? 'rtl' : 'ltr'} style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center', background: '#0d1524', color: '#f3ead6', fontSize: 18 }}>
          <div style={{ marginBottom: 16 }}>{tx[0]}</div>
          <div><button style={btn} onClick={again}>{tx[1]}</button><button style={btn} onClick={() => closeRef.current?.()}>{tx[2]}</button></div>
        </div>
      )}
    </div>
  );
}
