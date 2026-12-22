import { trx } from '../i18n/tx.js';
import { useState } from 'react';
import TonConfirmDialog from './TonConfirmDialog';
import { useT } from '../i18n';

const COLLAPSE_KEY = 'cv_autotrain_collapsed';

function formatDuration(sec, u) {
  const uh = u?.h ?? trx("ч"), um = u?.m ?? trx("м");
  if (sec <= 0) return `0${um}`;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h}${uh} ${m}${um}`;
  return `${m}${um}`;
}

function loadCollapsed() {
  try { return localStorage.getItem(COLLAPSE_KEY) === '1'; } catch { return false; }
}

export default function AutoTrainBanner({ autoTrain, tons, onBuy, onToggle, busy }) {
  const { t } = useT();
  const timeUnits = { h: t('atbx.unitH'), m: t('atbx.unitM') };
  const [confirm, setConfirm] = useState(null); // null | { offline: boolean }
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const [toggling, setToggling] = useState(false);

  const active = autoTrain?.active;
  const paused = !!autoTrain?.paused;
  const offline = !!autoTrain?.offline;
  const price = autoTrain?.priceTon ?? 0.1;
  const priceOffline = autoTrain?.priceTonOffline ?? 0.2;
  const remainingSec = autoTrain?.remainingSec ?? 0;

  if (!autoTrain) return null;

  const setCollapse = (v) => {
    setCollapsed(v);
    try { localStorage.setItem(COLLAPSE_KEY, v ? '1' : '0'); } catch {}
  };

  const handleToggle = async () => {
    if (toggling) return;
    setToggling(true);
    try { await onToggle?.(!paused); } finally { setToggling(false); }
  };

  // Collapsed: tiny restore chip so the banner never covers the barracks.
  if (collapsed) {
    return (
      <button
        type="button"
        className={`auto-train-chip${active && !paused ? ' auto-train-chip--active' : ''}`}
        onClick={() => setCollapse(false)}
        title={t('atbx.expand')}
      >
        ⚔ {active
          ? (paused ? t('atbx.pausedShort') : `${offline ? '🌙 ' : ''}⏱ ${formatDuration(remainingSec, timeUnits)}`)
          : t('atbx.titleShort')}
        <span className="auto-train-chip__expand">▾</span>
      </button>
    );
  }

  return (
    <>
      <div className={`auto-train-banner ui-jitter-train${active && !paused ? ' auto-train-banner--active' : ''}${paused ? ' auto-train-banner--paused' : ''}`}>
        <button
          type="button"
          className="auto-train-banner__collapse"
          onClick={() => setCollapse(true)}
          title={t('atbx.collapse')}
          aria-label={t('atbx.collapse')}
        >
          ✕
        </button>
        <div className="auto-train-banner__text">
          <div className="auto-train-banner__title">
            {active
              ? (paused
                  ? t('atbx.paused')
                  : `${t('atbx.active')}${offline ? ` 🌙` : ''}`)
              : t('atbx.title')}
          </div>
          <div className="auto-train-banner__sub">
            {active
              ? (paused
                  ? t('atbx.pausedHint')
                  : `${t('atbx.activeHint', { time: formatDuration(remainingSec, timeUnits) })}${offline ? ` ${t('atbx.offlineActive')}` : ''}`)
              : t('atbx.hintTiers', { price: String(price), priceOffline: String(priceOffline) })}
          </div>
        </div>
        {!active && (
          <div className="auto-train-banner__controls">
            <button
              type="button"
              className="auto-train-banner__btn"
              disabled={busy || (tons ?? 0) < price}
              onClick={() => setConfirm({ offline: false })}
            >
              💎 {price}
            </button>
            <button
              type="button"
              className="auto-train-banner__btn auto-train-banner__btn--offline"
              disabled={busy || (tons ?? 0) < priceOffline}
              onClick={() => setConfirm({ offline: true })}
              title={t('atbx.buyOffline')}
            >
              🌙 {priceOffline}
            </button>
          </div>
        )}
        {active && (
          <div className="auto-train-banner__controls">
            <button
              type="button"
              className={`auto-train-banner__toggle${paused ? ' auto-train-banner__toggle--resume' : ''}`}
              disabled={toggling}
              onClick={handleToggle}
            >
              {paused ? `▶ ${t('atbx.resume')}` : `⏸ ${t('atbx.pause')}`}
            </button>
            {!offline && (
              <button
                type="button"
                className="auto-train-banner__btn auto-train-banner__btn--offline"
                disabled={busy || (tons ?? 0) < priceOffline}
                onClick={() => setConfirm({ offline: true })}
                title={t('atbx.upgradeOffline')}
              >
                🌙 {priceOffline}
              </button>
            )}
            <span className="auto-train-banner__badge">⏱ {formatDuration(remainingSec, timeUnits)}</span>
          </div>
        )}
      </div>
      {confirm && (
        <TonConfirmDialog
          title={confirm.offline ? t('atbx.confirmTitleOffline') : t('atbx.confirmTitle')}
          description={confirm.offline ? t('atbx.confirmDescOffline') : t('atbx.confirmDesc')}
          tonCost={confirm.offline ? priceOffline : price}
          currentTons={tons ?? 0}
          onCancel={() => setConfirm(null)}
          onConfirm={async () => {
            const off = confirm.offline;
            setConfirm(null);
            await onBuy?.(off);
          }}
        />
      )}
    </>
  );
}
