import { useEffect, useState } from 'react';
import { useT } from '../i18n';

/**
 * Banner shown at the top of the main village view while the beta army-cap
 * feature is active. Three states:
 *   - warning: feature is announced, countdown to activation (ARMY_CAP_WARNING)
 *   - transition: activation has fired, 7-day exchange window is open
 *   - enforced: transition window closed (only shown if user is still overcap,
 *     otherwise we just render nothing)
 *
 * The banner can be collapsed by the user — collapsed state is persisted in
 * localStorage so they are not nagged on every reload. The ENFORCED overcap
 * variant deliberately cannot be fully collapsed (it still shrinks to a single
 * line, but the user can't hide it entirely because it blocks training).
 *
 * Props:
 *   armyCap: object returned by the server under rebalance.armyCap, extended
 *            with `mode`, `phase`, `activationAt`, `transitionEndAt`, etc.
 *            when the beta cap is enabled server-side.
 *
 * NOTE (2026-04-27): The "exchange" UI was removed. The banner is now a pure
 * info/warning surface — no buttons that open a panel, no in-game way to
 * burn units. We keep the countdown so players see the upcoming change.
 */
function fmtDuration(sec, t) {
  if (sec <= 0) return '0m';
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const minutes = Math.floor((sec % 3600) / 60);
  if (days > 0) return `${days}${t('common.shortDay') || 'd'} ${hours}${t('common.shortHour') || 'h'}`;
  if (hours > 0) return `${hours}${t('common.shortHour') || 'h'} ${minutes}${t('common.shortMinute') || 'm'}`;
  return `${minutes}${t('common.shortMinute') || 'm'}`;
}

const LS_KEY = 'cv.armyCapBanner.collapsed';

function readCollapsed() {
  try { return localStorage.getItem(LS_KEY) === '1'; } catch { return false; }
}
function writeCollapsed(v) {
  try { localStorage.setItem(LS_KEY, v ? '1' : '0'); } catch {}
}

export default function ArmyCapBanner({ armyCap, onOpenExchange }) {
  const { t } = useT();
  const [, setTick] = useState(0);
  const [collapsed, setCollapsed] = useState(() => readCollapsed());

  useEffect(() => {
    const iv = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(iv);
  }, []);

  const toggle = () => {
    setCollapsed((c) => {
      const next = !c;
      writeCollapsed(next);
      return next;
    });
  };

  // 2026-05-23: in power-cap mode we skip the warning banner entirely
  // (soft grandfathering — feature is silently on, no countdown / no
  // transition / no exchange UI). Per-troop UI in BuildPanel already
  // shows the power gauge. Only render this banner for the legacy
  // 'weighted' transition flow, kept for backward compat.
  if (!armyCap || armyCap.mode !== 'weighted') return null;
  if (!armyCap.phase) return null;

  const now = Math.floor(Date.now() / 1000);
  const phase = armyCap.phase;
  const untilActivation = Math.max(0, (armyCap.activationAt || 0) - now);
  const untilTransitionEnd = Math.max(0, (armyCap.transitionEndAt || 0) - now);

  const pointsLine = (
    <>
      {armyCap.total?.toLocaleString?.() ?? armyCap.total}
      {' / '}
      {armyCap.cap?.toLocaleString?.() ?? armyCap.cap}
      {' '}
      {t('armyCap.points') || 'pts'}
    </>
  );

  // Enforced + overcap: we do NOT let the user hide this banner — training is
  // actually frozen and hiding it would be confusing.
  const canCollapse = !(phase === 'enforced' && armyCap.overcap);

  // Compact / collapsed presentation used for all three phases.
  if (canCollapse && collapsed) {
    const shortTitle =
      phase === 'pre'
        ? (t('armyCap.warnTitle') || 'Army cap coming soon')
        : phase === 'transition'
        ? (t('armyCap.transitionTitle') || 'Army cap is live')
        : (t('armyCap.enforcedTitle') || 'Training frozen');
    const icon = phase === 'pre' ? '⏳' : phase === 'transition' ? '🛡️' : '🔒';
    const cls =
      phase === 'pre'
        ? 'army-cap-banner--warn'
        : phase === 'transition'
        ? 'army-cap-banner--transition'
        : 'army-cap-banner--enforced';
    return (
      <div className={`army-cap-banner army-cap-banner--compact ${cls}`}>
        <span className="army-cap-banner__icon">{icon}</span>
        <div className="army-cap-banner__compact-text">
          <span className="army-cap-banner__compact-title">{shortTitle}</span>
          <span className={armyCap.overcap ? 'army-cap-banner__pts army-cap-banner__pts--over' : 'army-cap-banner__pts'}>
            {pointsLine}
          </span>
          {armyCap.overcap && (
            <span className="army-cap-banner__excess">
              +{armyCap.excess?.toLocaleString?.() ?? armyCap.excess}
            </span>
          )}
        </div>
        <button
          className="army-cap-banner__toggle"
          onClick={toggle}
          aria-label={t('armyCap.expand') || 'Expand'}
          title={t('armyCap.expand') || 'Expand'}
        >▾</button>
      </div>
    );
  }

  if (phase === 'pre') {
    return (
      <div className="army-cap-banner army-cap-banner--warn">
        <span className="army-cap-banner__icon">⏳</span>
        <div className="army-cap-banner__text">
          <div className="army-cap-banner__title">
            {t('armyCap.warnTitle') || 'Army cap coming soon'}
          </div>
          <div className="army-cap-banner__sub">
            {(t('armyCap.warnSub') || 'Activation in {time}. Standing army + training + King reinforcements will be capped at {cap} points (1/2/3/4 per unit class).')
              .replace('{time}', untilActivation > 0 ? fmtDuration(untilActivation, t) : (t('armyCap.soon') || 'soon'))
              .replace('{cap}', String(armyCap.cap))}
          </div>
          <div className="army-cap-banner__stats">
            <span className={armyCap.overcap ? 'army-cap-banner__pts army-cap-banner__pts--over' : 'army-cap-banner__pts'}>
              {pointsLine}
            </span>
            {armyCap.overcap && (
              <span className="army-cap-banner__warn">
                ⚠ {t('armyCap.youreOver') || 'You are already over cap by'} +{armyCap.excess?.toLocaleString?.() ?? armyCap.excess}
              </span>
            )}
          </div>
        </div>
        {canCollapse && (
          <button
            className="army-cap-banner__toggle"
            onClick={toggle}
            aria-label={t('armyCap.collapse') || 'Collapse'}
            title={t('armyCap.collapse') || 'Collapse'}
          >▴</button>
        )}
      </div>
    );
  }

  if (phase === 'transition') {
    return (
      <div className="army-cap-banner army-cap-banner--transition">
        <span className="army-cap-banner__icon">🛡️</span>
        <div className="army-cap-banner__text">
          <div className="army-cap-banner__title">
            {t('armyCap.transitionTitle') || 'Army cap is live'}
          </div>
          <div className="army-cap-banner__sub">
            {(t('armyCap.transitionSub') || 'Standing army is now capped at {cap} points. Window ends in {time}.')
              .replace('{time}', fmtDuration(untilTransitionEnd, t))
              .replace('{cap}', String(armyCap.cap))}
          </div>
          <div className="army-cap-banner__stats">
            <span className={armyCap.overcap ? 'army-cap-banner__pts army-cap-banner__pts--over' : 'army-cap-banner__pts'}>
              {pointsLine}
            </span>
            {armyCap.overcap && (
              <span className="army-cap-banner__excess">
                +{armyCap.excess?.toLocaleString?.() ?? armyCap.excess}
              </span>
            )}
          </div>
          {typeof onOpenExchange === 'function' && (
            <button
              className="army-cap-banner__cta"
              onClick={onOpenExchange}
            >
              {t('armyCap.openExchange') || 'Exchange army for artifacts'}
            </button>
          )}
        </div>
        {canCollapse && (
          <button
            className="army-cap-banner__toggle"
            onClick={toggle}
            aria-label={t('armyCap.collapse') || 'Collapse'}
            title={t('armyCap.collapse') || 'Collapse'}
          >▴</button>
        )}
      </div>
    );
  }

  if (phase === 'enforced' && armyCap.overcap) {
    return (
      <div className="army-cap-banner army-cap-banner--enforced">
        <span className="army-cap-banner__icon">🔒</span>
        <div className="army-cap-banner__text">
          <div className="army-cap-banner__title">
            {t('armyCap.enforcedTitle') || 'Training frozen'}
          </div>
          <div className="army-cap-banner__sub">
            {(t('armyCap.enforcedSub') || '{total}/{cap} points. Reduce the army in battles to train again.')
              .replace('{total}', String(armyCap.total))
              .replace('{cap}', String(armyCap.cap))}
          </div>
        </div>
      </div>
    );
  }

  return null;
}
