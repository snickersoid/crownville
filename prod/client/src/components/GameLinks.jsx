import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';
import './GameLinks.css';
import { SkinImg } from '../skins/SkinLayer';
import { cardsTourneyOn, cardsTourneyLabel } from '../utils/cardsTourney';

// «Наши проекты» — ряд кружков-ссылок на другие игры Crownville (задача Олега 2026-10-20).
// Показывается на заставке загрузки и вверху титульной (в .title-banners).
// Олег 2026-11-20: 6 кружков (+ CrownCards и Touch My Heart), ссылки — реферальные Олега
// (<ADMIN_TG_ID>) в формате каждой игры: Miner/Survival — ref<id>, Basilisk/Lands/TMH — ref_<id>,
// CrownCards — startapp=r<id>.
const GAMES = [
  { key: 'miner', name: 'Crown Miner', url: 'https://t.me/CrownMinerBot?start=ref393596785', img: '/assets/gamelinks/gl-miner.jpg' },
  { key: 'basilisk', name: 'Basilisk', url: 'https://t.me/BasiliskCrownvilleBot?start=ref_393596785', img: '/assets/gamelinks/gl-basilisk.jpg' },
  { key: 'survival', name: 'Survival', url: 'https://t.me/NewCrownVilleSurvivorBot?start=ref393596785', img: '/assets/gamelinks/gl-survival.jpg' },
  { key: 'lands', name: 'Lands', url: 'https://t.me/NewCrownLandsBot?start=ref_393596785', img: '/assets/gamelinks/gl-lands.jpg' },
  { key: 'cards', name: 'CrownCards', url: 'https://t.me/CrownCards_game?startapp=r393596785', img: '/assets/gamelinks/gl-cards.jpg' },
  { key: 'heart', name: 'TouchMyHeart', url: 'https://t.me/touchmyheart_app?start=ref_393596785', img: '/assets/gamelinks/gl-heart.jpg' },
];

function openGame(url) {
  const tg = window.Telegram?.WebApp;
  if (tg && tg.initData && typeof tg.openTelegramLink === 'function') { tg.openTelegramLink(url); return; }
  window.open(url, '_blank', 'noopener,noreferrer');
}

// Олег 2026-12-04: плашку на титульной можно убрать крестиком слева (справа — 🔄).
// Ключ в формате useFloatDrag (floathidden:<id>) — кнопка 🔄 «вернуть всё» сама
// стирает его и шлёт floatlayout:reset, по которому плашка снова появляется.
const HIDE_KEY = 'floathidden:gamelinks';
function readHidden() {
  try { return localStorage.getItem(HIDE_KEY) === '1'; } catch { return false; }
}

// Счётчик «в игре / сейчас играют» на заставке (Олег 09.12: «как на Notcoin — при заходе видно, сколько людей»).
// Настоящие цифры с сервера тапалки (/api/tapper/online: игроки без ботов, «сейчас» — за 5 минут).
function OnlineCounter({ ru }) {
  // прошлые цифры показываем сразу: заставка часто гаснет раньше, чем приходит ответ (Олег 12.12)
  const [o, setO] = useState(() => { try { const x = JSON.parse(localStorage.getItem('cv_online_last') || 'null'); return x && x.ok ? x : null; } catch { return null; } });
  useEffect(() => {
    let initData = '';
    try { initData = window.Telegram?.WebApp?.initData || ''; } catch { /* */ }
    if (!initData) return undefined;
    let dead = false;
    fetch('/api/tapper/online', { headers: { 'X-Telegram-Init-Data': initData }, cache: 'no-store' })
      .then((r) => r.json()).then((j) => { if (j && j.ok) { try { localStorage.setItem('cv_online_last', JSON.stringify(j)); } catch { /* */ } if (!dead) setO(j); } }).catch(() => {});
    return () => { dead = true; };
  }, []);
  if (!o) return null;
  const f = (n) => Number(n || 0).toLocaleString(ru ? 'ru-RU' : 'en-US');
  return (
    <div className="gamelinks__online">
      <span>👑 {f(o.players)} {ru ? 'в игре' : 'in the game'}</span>
      <span><i className="gamelinks__dot" /> {f(o.now)} {ru ? 'сейчас играют' : 'playing now'}</span>
      {o.tappers > 0 && <span data-tappers="1">👆 {f(o.tappers)} {ru ? 'уже тапают' : 'already tapping'}</span>}
    </div>
  );
}

export default function GameLinks({ variant = 'bar' }) {
  const { lang } = useT();
  const closable = variant === 'bar';
  const [hidden, setHidden] = useState(() => closable && readHidden());
  useEffect(() => {
    if (!closable) return undefined;
    const on = () => setHidden(false);
    window.addEventListener('floatlayout:reset', on);
    return () => window.removeEventListener('floatlayout:reset', on);
  }, [closable]);
  // Режим тапа (Олег 12.12): панель улетает вверх и закрывает строку добычи (.resource-bar) на любом скине.
  // Сцена (.village-view) обрезает всё выше себя, поэтому на время тапа панель живёт порталом прямо в .app.
  const rootRef = useRef(null);
  const [dock, setDock] = useState(null); // { app, top, h, from, ph }
  useEffect(() => {
    if (!closable || hidden) { setDock(null); return undefined; }
    let on = false;
    const sync = (force) => {
      const docked = document.body.classList.contains('tp-docked');
      if (docked === on && !(force === true && docked)) return;
      on = docked;
      if (!docked) { setDock(null); return; }
      const el = rootRef.current; const rb = document.querySelector('.resource-bar'); const app = el && el.closest('.app');
      if (!el || !rb || !app) { on = false; return; }
      const r = rb.getBoundingClientRect(); const own = el.getBoundingClientRect(); const base = app.getBoundingClientRect();
      // PROJ-TOP 13.12 (Олег): панель встаёт у самого верха и закрывает верхнюю строку вместе с ресурсами
      setDock((d) => ({ app, top: 0, h: Math.ceil(r.bottom - base.top), from: d ? 0 : Math.round(own.top - base.top), ph: Math.round(own.height) }));
    };
    const onResize = () => sync(true);
    sync();
    const mo = new MutationObserver(() => sync());
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('resize', onResize);
    return () => { mo.disconnect(); window.removeEventListener('resize', onResize); };
  }, [closable, hidden]);
  const ru = /^(ru|uk|be|kk)/i.test(lang || '');
  const title = ru ? 'Наши проекты' : 'Our projects';
  if (hidden) return null;
  const hide = (e) => {
    e.stopPropagation();
    setHidden(true);
    try { localStorage.setItem(HIDE_KEY, '1'); } catch { /* ignore */ }
  };
  const panel = (
    <div ref={dock ? null : rootRef} className={`gamelinks gamelinks--${variant}${dock ? ' gamelinks--dock' : ''}`} data-gamelinks="1"
      style={dock ? { top: dock.top, minHeight: dock.h, '--gl-from': dock.from + 'px' } : undefined}>
      {variant === 'splash' && <OnlineCounter ru={title === 'Наши проекты'} />}
      {closable && (
        <button className="crown-treasury-banner__close gamelinks__close" onClick={hide} type="button"
          title={ru ? 'Убрать (вернуть — кнопка 🔄)' : 'Hide (restore with 🔄)'}>✕</button>
      )}
      <div className="gamelinks__title">{title}</div>
      <div className="gamelinks__row">
        {GAMES.map((g) => (
          <button key={g.key} type="button" className={`gamelinks__item${g.key === 'cards' && cardsTourneyOn() ? ' gamelinks__item--tourney' : ''}`} onClick={() => openGame(g.url)} title={g.name}>
            {g.key === 'cards' && cardsTourneyOn() && <span className="cv-tourney-badge">{cardsTourneyLabel()}</span>}
            <SkinImg className="gamelinks__img" src={g.img} alt={g.name} loading="eager" />
            <span className="gamelinks__cap">{g.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
  if (!dock) return panel;
  return <><div ref={rootRef} aria-hidden="true" style={{ height: dock.ph, visibility: 'hidden' }} />{createPortal(panel, dock.app)}</>;
}
