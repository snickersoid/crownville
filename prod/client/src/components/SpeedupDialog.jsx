import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { formatTime } from '../utils';
import { useT } from '../i18n/index.jsx';
import { tItemName } from '../i18n/translate.js';
import GameIcon from './GameIcon';

function usePreventBodyScroll() {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);
}

function subtypeMatches(subtype, targetType) {
  if (subtype === targetType || subtype === 'all') return true;
  if ((targetType === 'fortress' || targetType === 'hero' || targetType === 'repair') && subtype === 'construction') return true;
  return false;
}

const SUBTYPE_ORDER = { training: 0, construction: 1, research: 2, all: 9 };

function getEligibleItems(inventory, itemConfig, targetType) {
  const eligible = [];
  for (const [itemId, count] of Object.entries(inventory || {})) {
    if (count <= 0) continue;
    const cfg = itemConfig?.[itemId];
    if (!cfg || cfg.type !== 'boost') continue;
    if (cfg.subtype === 'production') continue;
    if (!subtypeMatches(cfg.subtype, targetType)) continue;
    eligible.push({ id: itemId, seconds: cfg.seconds, available: count, name: cfg.name, icon: cfg.icon, color: cfg.color, subtype: cfg.subtype, _cfg: cfg });
  }
  eligible.sort((a, b) => {
    const ga = SUBTYPE_ORDER[a.subtype] ?? 5;
    const gb = SUBTYPE_ORDER[b.subtype] ?? 5;
    if (ga !== gb) return ga - gb;
    return a.seconds - b.seconds;
  });
  return eligible;
}

function calcOptimalCounts(eligible, remainingSec) {
  const counts = {};
  let remaining = remainingSec;
  const descending = [...eligible].sort((a, b) => b.seconds - a.seconds);
  for (const item of descending) {
    if (remaining <= 0) { counts[item.id] = 0; continue; }
    const use = Math.min(Math.floor(remaining / item.seconds), item.available);
    counts[item.id] = use;
    remaining -= use * item.seconds;
  }
  if (remaining > 0) {
    const ascending = [...eligible].sort((a, b) => a.seconds - b.seconds);
    for (const item of ascending) {
      if ((counts[item.id] || 0) < item.available) {
        counts[item.id] = (counts[item.id] || 0) + 1;
        break;
      }
    }
  }
  return counts;
}

function emptyCounts(eligible) {
  const c = {};
  for (const item of eligible) c[item.id] = 0;
  return c;
}

const SUBTYPE_LABELS = {
  training: 'speedup.groupTraining',
  construction: 'speedup.groupConstruction',
  research: 'speedup.groupResearch',
  all: 'speedup.groupUniversal',
};

export default function SpeedupDialog({ targetType, targetId, remainingSec, speedupTimeSec = 0, inventory, itemConfig, onApply, onClose }) {
  const { t } = useT();
  usePreventBodyScroll();
  // Olegka 2026-08-18: «верни людям время ускорения, они не видят своего времени».
  // Диалог показывал ТОЛЬКО свитки-предметы из инвентаря (getEligibleItems) и игнорировал
  // накопленный ПУЛ времени (speedupTimeSec) — а сервер /inventory/use-optimal с 2026-08-05
  // тратит именно пул, предметы игнорирует. Поэтому у игроков с временем в пуле (у большинства)
  // диалог висел на «нет предметов». Теперь диалог показывает и тратит пул времени.
  const poolSec = Math.max(0, Math.floor(speedupTimeSec || 0));
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState(null);

  const willCut = Math.min(poolSec, Math.max(0, remainingSec || 0));
  const completesInstantly = poolSec > 0 && willCut >= (remainingSec || 0);

  const handleOverlayClick = useCallback((e) => {
    if (e.target === e.currentTarget) onClose();
  }, [onClose]);

  const handleApply = async () => {
    if (poolSec <= 0 || applying) return;
    setApplying(true);
    try {
      // Сервер сам списывает пул (speedupTimeSec) до конца таймера; items не нужны.
      const reducedSec = await onApply(targetType, targetId, []);
      try { window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('success'); } catch {}
      setResult({ ok: true, sec: reducedSec || willCut });
      setTimeout(onClose, 900);
    } catch (e) {
      try { window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('error'); } catch {}
      setResult({ ok: false, msg: e?.message || 'Error' });
      setApplying(false);
    }
  };

  return createPortal(
    <div className="speedup-overlay" onClick={handleOverlayClick}>
      <div className="speedup-dialog" onClick={e => e.stopPropagation()}>
        <div className="speedup-dialog__header">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div className="speedup-dialog__title" style={{ flex: 1 }}>{t('speedup.title')}</div>
            <button onClick={onClose} className="speedup-dialog__close-btn">✕</button>
          </div>
          <div className="speedup-dialog__remaining">{t('speedup.remaining')} <b>{formatTime(remainingSec, t)}</b></div>
        </div>

        <div className="speedup-dialog__items">
          <div className="speedup-dialog__group">
            <div className="speedup-dialog__group-label">{t('spdx.yourTime')}</div>
            <div className="speedup-dialog__item">
              <span className="speedup-dialog__item-icon">⚡</span>
              <span className="speedup-dialog__item-name">{t('spdx.available')}</span>
              <span className="speedup-dialog__stepper-val"><b>{poolSec > 0 ? formatTime(poolSec, t) : '—'}</b></span>
            </div>
            {poolSec > 0 ? (
              <div className="speedup-dialog__summary-inline">
                {completesInstantly
                  ? <span className="speedup-dialog__instant">{t('speedup.instant')}</span>
                  : <span>{t('speedup.speedsUp')} <b>{formatTime(willCut, t)}</b></span>
                }
              </div>
            ) : (
              <div className="speedup-dialog__empty">{t('spdx.noPool')}</div>
            )}
          </div>
        </div>

        <div className="speedup-dialog__footer">
          <div className="speedup-dialog__btns">
            <button
              className="speedup-dialog__btn speedup-dialog__btn--apply"
              disabled={applying || poolSec <= 0}
              onClick={handleApply}
            >
              {applying ? '⏳...' : t('speedup.applyBtn')}
            </button>
            <button className="speedup-dialog__btn speedup-dialog__btn--cancel" onClick={onClose}>{t('common.cancel')}</button>
          </div>
        </div>
        {result && (
          <div className={`speedup-dialog__result ${result.ok ? 'speedup-dialog__result--ok' : 'speedup-dialog__result--err'}`}>
            {result.ok ? `⚡ −${formatTime(result.sec, t)}` : `⚠️ ${result.msg}`}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

export function SpeedupButton({ targetType, remainingSec, speedupTimeSec = 0, inventory, itemConfig, onClick, always = false }) {
  const { t } = useT();
  // Olegka 2026-08-18: кнопка появлялась только при наличии свитков-предметов и игнорировала
  // накопленный пул времени (speedupTimeSec) — из-за этого игроки с временем в пуле «не видели»
  // своего ускорения на крепости/ремонте. Теперь кнопка видна и когда есть пул времени.
  const pool = Math.floor(speedupTimeSec || 0);
  let hasItems = false;
  for (const [itemId, count] of Object.entries(inventory || {})) {
    if (count <= 0) continue;
    const cfg = itemConfig?.[itemId];
    if (!cfg || cfg.type !== 'boost') continue;
    if (cfg.subtype === 'production') continue;
    if (subtypeMatches(cfg.subtype, targetType)) { hasItems = true; break; }
  }
  // `always`: keep the button visible even with no matching scrolls (owner
  // 2026-08-04 — army training must always show a "speed up with scrolls"
  // button; the dialog then shows the empty state / lets you pick what you have).
  if (!hasItems && pool <= 0 && !always) return null;

  return (
    <button className="uni-speedup-btn" onClick={onClick}>
      {pool > 0 ? t('spdx.speedUpWithTime', { time: formatTime(pool, t) }) : t('speedup.fromInventory')}
    </button>
  );
}
