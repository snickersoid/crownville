import { useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { SkinImg } from '../skins/SkinLayer';
import { useT } from '../i18n';
import GardenGuide from './GardenGuide';
import { guideText } from './gardenGuideText';
import { kingdomText } from './kingdomText';

// Режим Садоводства (задача Олега 2026-08-30, STAGE): плавающая кнопка «Сад»,
// которая живёт поверх титульной сцены, когда включён режим садоводства.
// - тащится пальцем по всему экрану (позиция запоминается);
// - короткий тап → открыть «творчество» (магазин/расстановка декораций);
// - УДЕРЖАНИЕ (~0.55с) → выйти из режима садоводства (вернуть весь интерфейс).
// Портал в document.body, чтобы не попасть под правило скрытия .app--garden-mode.

const POS_KEY = 'cv_garden_fab_pos';
const LONGPRESS_MS = 550;
const MOVE_THRESH = 12;
const FAB = 60;

function loadPos() {
  try {
    const raw = localStorage.getItem(POS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (Number.isFinite(p.x) && Number.isFinite(p.y)) return p;
    }
  } catch {}
  return { x: Math.max(6, window.innerWidth - FAB - 18), y: Math.max(6, window.innerHeight - FAB - 90) };
}

function clampPos(x, y) {
  return {
    x: Math.max(6, Math.min(window.innerWidth - FAB - 6, x)),
    y: Math.max(6, Math.min(window.innerHeight - FAB - 6, y)),
  };
}

export default function GardenModeFab({ quiet, onOpen, onExit, onPathDraw, onPathErase }) {
  const { lang } = useT();
  const G = guideText(lang);
  // первый вход в режим сада на устройстве — сразу показываем памятку (Олег 13.12.2026)
  const [guide, setGuide] = useState(() => { try { return localStorage.getItem('cv_garden_guide_seen') !== '1'; } catch { return false; } });
  const closeGuide = useCallback(() => { setGuide(false); try { localStorage.setItem('cv_garden_guide_seen', '1'); } catch {} }, []);
  const [pos, setPos] = useState(loadPos);
  // Мини-инструкция показывается КАЖДЫЙ раз при входе в режим Садоводства (задача
  // Олега 2026-08-31 «при входе в режим садоводства миниинструкция как пользоваться
  // этим режимом, про тапы»). Компонент монтируется заново при каждом входе, поэтому
  // стартуем с открытой памяткой; крестик прячет её только на текущую сессию.
  const [hintOpen, setHintOpen] = useState(true);
  const dismissHint = useCallback(() => { setHintOpen(false); }, []);
  const st = useRef({ dragging: false, moved: false, sx: 0, sy: 0, ox: 0, oy: 0, lp: null, lpFired: false });

  const onDown = useCallback((e) => {
    e.preventDefault();
    const s = st.current;
    s.dragging = true; s.moved = false; s.lpFired = false;
    s.sx = e.clientX; s.sy = e.clientY; s.ox = pos.x; s.oy = pos.y;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    if (s.lp) clearTimeout(s.lp);
    s.lp = setTimeout(() => {
      if (!s.moved) {
        s.lpFired = true;
        try { window.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.('heavy'); } catch {}
        onExit?.();
      }
    }, LONGPRESS_MS);
  }, [pos, onExit]);

  const onMove = useCallback((e) => {
    const s = st.current;
    if (!s.dragging) return;
    const dx = e.clientX - s.sx, dy = e.clientY - s.sy;
    if (!s.moved && Math.hypot(dx, dy) > MOVE_THRESH) {
      s.moved = true;
      if (s.lp) { clearTimeout(s.lp); s.lp = null; }
    }
    if (s.moved) setPos(clampPos(s.ox + dx, s.oy + dy));
  }, []);

  const onUp = useCallback(() => {
    const s = st.current;
    if (!s.dragging) return;
    s.dragging = false;
    if (s.lp) { clearTimeout(s.lp); s.lp = null; }
    if (s.moved) {
      setPos((p) => {
        const c = clampPos(p.x, p.y);
        try { localStorage.setItem(POS_KEY, JSON.stringify(c)); } catch {}
        return c;
      });
    } else if (!s.lpFired) {
      onOpen?.(); // чистый тап → творчество (магазин/расстановка)
    }
  }, [onOpen]);

  return createPortal(
    <>
      {guide && <GardenGuide onClose={closeGuide} />}
      {hintOpen && !quiet && (
        <div className="garden-mode-hint">
          <span className="garden-mode-hint__text">
            {G.hint}
          </span>
          <button type="button" className="gg-open" onClick={() => setGuide(true)}>{kingdomText(lang)('how')}</button>
          <button
            type="button"
            className="garden-mode-hint__close"
            aria-label={G.close}
            onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); dismissHint(); }}
          >
            ✕
          </button>
        </div>
      )}
      <div
        className="garden-mode-fab"
        style={{ left: pos.x, top: pos.y, visibility: quiet ? 'hidden' : undefined }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <SkinImg src="/assets/garden/garden-lot-flowerpath.png" skinKey="fab.gardenmode" alt="" draggable={false} />
        <span className="garden-mode-fab__tag">{G.tag}</span>
      </div>
      {/* Инструменты дорожек в ЛЕВОМ ВЕРХНЕМ углу (как на STAGE, задача Олега
          2026-09-01): «🧱 Дорожка» — прокладка тропинки с перспективой, «🧽 Стереть»
          — стирание уже проложенной дорожки. */}
      {!quiet && (onPathDraw || onPathErase) && (
        <div className="garden-tools">
          {onPathDraw && (
            <button
              type="button"
              className="garden-tool-btn"
              onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); onPathDraw?.(); }}
            >
              🧱 {G.pathBtn}
            </button>
          )}
          {onPathErase && (
            <button
              type="button"
              className="garden-tool-btn"
              onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); onPathErase?.(); }}
            >
              🧽 {G.erase}
            </button>
          )}
        </div>
      )}
    </>,
    document.body,
  );
}
