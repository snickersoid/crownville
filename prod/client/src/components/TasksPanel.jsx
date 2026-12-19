import { useState, useEffect, useCallback } from 'react';
import { useT } from '../i18n/index.jsx';
import { fetchTasks, startTask, checkTask } from '../api';
import ChestDropTooltip from './ChestDropTooltip.jsx';

// Partner-tasks panel.
//
// Server-side feature lives behind TASKS_ENABLED env flag. When the flag
// is off the GET request returns 404, which we surface as a friendly
// "coming soon" empty state.
//
// Note: chest opening is intentionally NOT wired in the UI yet. Players
// can earn chests by completing tasks, but for now we only show what's
// inside via ChestDropTooltip. The /api/tasks/open-chest endpoint is
// still alive on the server for the future.

const TIER_FALLBACK = {
  wooden: { color: '#a87a4a', emoji: '🟫', labelKey: 'tasks.tierWooden' },
  iron:   { color: '#c0c4cc', emoji: '⬜', labelKey: 'tasks.tierIron'   },
  silver: { color: '#e8d76a', emoji: '🟨', labelKey: 'tasks.tierSilver' },
};

function fmtDuration(t, sec) {
  if (!sec || sec <= 0) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0 && m > 0) return `${h}${t('common.hourShort') || 'h'} ${m}${t('common.minuteShort') || 'm'}`;
  if (h > 0) return `${h}${t('common.hourShort') || 'h'}`;
  return `${m}${t('common.minuteShort') || 'm'}`;
}

function openPartnerLink(url) {
  if (!url) return;
  try {
    const tg = window.Telegram?.WebApp;
    if (tg && typeof tg.openTelegramLink === 'function' && /^https?:\/\/t\.me\//i.test(url)) {
      tg.openTelegramLink(url);
      return;
    }
    if (tg && typeof tg.openLink === 'function') {
      tg.openLink(url);
      return;
    }
  } catch { /* fall through */ }
  window.open(url, '_blank', 'noopener,noreferrer');
}


export default function TasksPanel({ onClose, onReload }) {
  const { t } = useT();
  const [data, setData] = useState({ tasks: [], chestInventory: {}, eligibility: null, tiers: [] });
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [tooltipTier, setTooltipTier] = useState(null); // chest tier object to show drops for
  const [now, setNow] = useState(Math.floor(Date.now() / 1000));

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const r = await fetchTasks();
      setData({
        tasks: Array.isArray(r?.tasks) ? r.tasks : [],
        chestInventory: r?.chestInventory || {},
        eligibility: r?.eligibility || null,
        tiers: Array.isArray(r?.tiers) ? r.tiers : [],
      });
    } catch (e) {
      setError(e?.data?.error || e?.message || 'failed');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    const i = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 30_000);
    return () => clearInterval(i);
  }, []);

  const onStart = async (task) => {
    if (busy) return;
    setBusy('start:' + task.id);
    setError('');
    try {
      const r = await startTask(task.id);
      if (r?.refUrl) openPartnerLink(r.refUrl);
      await refresh();
    } catch (e) {
      setError(e?.data?.error || e?.message || 'failed');
    } finally {
      setBusy('');
    }
  };

  const onCheck = async (task) => {
    if (busy) return;
    setBusy('check:' + task.id);
    setError('');
    try {
      const r = await checkTask(task.id);
      if (r?.completed) {
        // Refresh to pick up new chest inventory
        await refresh();
        if (typeof onReload === 'function') await onReload();
      } else if (r?.pending) {
        setError(t('tasks.notCompletedYet') || 'Not completed in partner yet — try again later');
      }
    } catch (e) {
      const code = e?.data?.error;
      if (code === 'cooldown') {
        const sec = e?.data?.retryAfterSec || 30;
        setError((t('tasks.cooldown') || 'Wait {sec}s before next check').replace('{sec}', sec));
      } else if (code === 'rate_limited') {
        setError(t('tasks.rateLimited') || 'Too many checks — try again later');
      } else if (code === 'task_expired') {
        setError(t('tasks.expired') || 'Task expired — start it again');
        await refresh();
      } else if (code === 'not_eligible') {
        setError(t('tasks.notEligibleAction') || 'Account does not meet requirements');
      } else {
        setError(e?.message || 'failed');
      }
    } finally {
      setBusy('');
    }
  };

  // Resolve a tier object (id, name, color, icon, drops) for a given tier id.
  // Falls back to a minimal stub if the server didn't send tiers (older
  // server without the API extension).
  const resolveTier = useCallback((tierId) => {
    const found = (data.tiers || []).find(x => x.id === tierId);
    if (found) return found;
    const fb = TIER_FALLBACK[tierId];
    return fb ? {
      id: tierId,
      name: t(fb.labelKey) || tierId,
      color: fb.color,
      icon: null,
      description: '',
      drops: [],
    } : { id: tierId, name: tierId, color: '#888', drops: [] };
  }, [data.tiers, t]);

  const showDrops = (tierId) => setTooltipTier(resolveTier(tierId));

  const elig = data.eligibility;
  const eligibilityBanner = elig && !elig.ok ? (
    <div style={{ background: 'rgba(224,168,72,0.15)', border: '1px solid #e0a848', borderRadius: 8, padding: 10, marginBottom: 10, fontSize: 12 }}>
      <strong>{t('tasks.notEligibleTitle') || 'Account requirements not met'}</strong>
      <div style={{ opacity: 0.8, marginTop: 4 }}>
        {elig.reason === 'account_too_new' && (t('tasks.needAccountAge') || 'Account must be at least {h}h old').replace('{h}', elig.need?.value || 24)}
        {elig.reason === 'townhall_too_low' && (t('tasks.needTH') || 'Townhall level {n}+ required').replace('{n}', elig.need?.value || 3)}
        {elig.reason === 'no_deposit' && (t('tasks.needDeposit') || 'Deposit at least {x} GRAM to unlock').replace('{x}', elig.need?.value || 1)}
      </div>
    </div>
  ) : null;

  const chestSection = Object.keys(data.chestInventory).length > 0 ? (
    <div style={{ background: 'rgba(255,255,255,0.04)', borderRadius: 8, padding: 10, marginBottom: 10 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 8, gap: 8 }}>
        <div style={{ fontSize: 13, fontWeight: 600 }}>
          {t('tasks.yourChests') || 'Your chests'}
        </div>
        <div style={{ fontSize: 10, opacity: 0.6 }}>
          {t('tasks.openingComingSoon') || 'Opening — coming soon'}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {Object.entries(data.chestInventory).map(([tierId, count]) => {
          const tier = resolveTier(tierId);
          const fb = TIER_FALLBACK[tierId] || { color: tier.color || '#888', emoji: '📦', labelKey: '' };
          return (
            <button
              key={tierId}
              onClick={() => showDrops(tierId)}
              title={t('tasks.tapForDrops') || 'Tap to see possible drops'}
              style={{
                padding: '6px 10px',
                background: 'rgba(255,255,255,0.06)',
                color: '#fff',
                border: `1px solid ${tier.color || fb.color}`,
                borderRadius: 6,
                fontWeight: 600,
                fontSize: 12,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              {tier.icon ? (
                <img
                  src={tier.icon}
                  alt=""
                  style={{ width: 22, height: 22, objectFit: 'contain' }}
                  onError={e => { e.currentTarget.outerHTML = `<span style="font-size:18px">${fb.emoji}</span>`; }}
                />
              ) : (
                <span style={{ fontSize: 18 }}>{fb.emoji}</span>
              )}
              <span style={{ color: tier.color || fb.color }}>
                {tier.name || (fb.labelKey && t(fb.labelKey)) || tierId}
              </span>
              <span style={{ background: 'rgba(0,0,0,0.35)', padding: '2px 6px', borderRadius: 4, fontSize: 11, color: '#fff' }}>
                ×{count}
              </span>
              <span style={{ fontSize: 10, opacity: 0.55 }}>ⓘ</span>
            </button>
          );
        })}
      </div>
    </div>
  ) : null;

  return (
    <div className="tasks-panel" style={{ padding: 14, maxWidth: 580, position: 'relative' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 18 }}>{t('tasks.title') || 'Partner tasks'}</h3>
          <div style={{ fontSize: 12, opacity: 0.7 }}>{t('tasks.subtitle') || 'Complete tasks in partner games to earn chests'}</div>
        </div>
        {onClose && <button className="wh-header__close" onClick={onClose}>✕</button>}
      </div>

      {eligibilityBanner}
      {error && <div style={{ color: '#e0556e', marginBottom: 8, fontSize: 12 }}>{error}</div>}
      {chestSection}

      {loading && data.tasks.length === 0 && <div>{t('common.loading') || 'Loading…'}</div>}

      {!loading && data.tasks.length === 0 && (
        <div style={{ fontSize: 13, opacity: 0.75, textAlign: 'center', padding: 20 }}>
          {t('tasks.empty') || 'No active tasks at the moment. Check back soon!'}
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {data.tasks.map(task => (
          <TaskRow
            key={task.id}
            task={task}
            now={now}
            busy={busy}
            onStart={() => onStart(task)}
            onCheck={() => onCheck(task)}
            onTierClick={() => showDrops(task.chestTier)}
            t={t}
          />
        ))}
      </div>

      {tooltipTier && (
        <ChestDropTooltip
          tier={tooltipTier}
          onClose={() => setTooltipTier(null)}
        />
      )}
    </div>
  );
}

function TaskRow({ task, now, busy, onStart, onCheck, onTierClick, t }) {
  const tierMeta = TIER_FALLBACK[task.chestTier] || { color: '#888', emoji: '📦', labelKey: 'tasks.tierUnknown' };
  const state = task.state;
  const started = !!state?.startedAt;
  const completed = !!state?.completedAt;
  const expiresAt = started ? state.startedAt + (task.durationHours || 24) * 3600 : 0;
  const remaining = expiresAt > 0 ? Math.max(0, expiresAt - now) : 0;
  const expired = started && !completed && remaining === 0;

  const isStartBusy = busy === 'start:' + task.id;
  const isCheckBusy = busy === 'check:' + task.id;

  return (
    <div
      style={{
        background: 'rgba(255,255,255,0.04)',
        borderRadius: 8,
        padding: 12,
        border: `1px solid ${completed ? '#4dd87d' : 'rgba(255,255,255,0.08)'}`,
        display: 'flex',
        gap: 10,
        opacity: completed ? 0.85 : 1,
      }}
    >
      {task.imageUrl && (
        <div style={{ flexShrink: 0 }}>
          <img
            src={task.imageUrl}
            alt=""
            style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 6 }}
            onError={e => { e.currentTarget.style.display = 'none'; }}
          />
        </div>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 600, fontSize: 14 }}>{task.title}</span>
          <button
            type="button"
            onClick={onTierClick}
            title={t('tasks.tapForDrops') || 'Tap to see possible drops'}
            style={{
              fontSize: 10,
              padding: '2px 6px',
              borderRadius: 4,
              background: tierMeta.color,
              color: '#1a1a1a',
              fontWeight: 600,
              border: 'none',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <span>{tierMeta.emoji}</span>
            <span>{t(tierMeta.labelKey) || task.chestTier}</span>
            <span style={{ opacity: 0.65, fontSize: 9 }}>ⓘ</span>
          </button>
          {task.requiresPayment && (
            <span style={{ fontSize: 10, padding: '2px 6px', borderRadius: 4, background: '#e0a848', color: '#1a1a1a', fontWeight: 600 }}>
              💰 {task.paymentNote || (t('tasks.paid') || 'Paid')}
            </span>
          )}
        </div>
        <div style={{ fontSize: 12, opacity: 0.78, marginTop: 4, whiteSpace: 'pre-wrap' }}>
          {task.description}
        </div>
        <div style={{ marginTop: 8, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {!started && !completed && (
            <button
              onClick={onStart}
              disabled={isStartBusy}
              style={{
                padding: '6px 12px', fontSize: 12, fontWeight: 600,
                background: '#6492e0', color: '#fff', border: 'none', borderRadius: 6,
                cursor: isStartBusy ? 'not-allowed' : 'pointer',
              }}
            >
              {isStartBusy ? '…' : (t('tasks.openInPartner') || 'Open in partner')}
            </button>
          )}
          {started && !completed && !expired && (
            <>
              <button
                onClick={onStart}
                disabled={isStartBusy}
                style={{
                  padding: '6px 12px', fontSize: 12,
                  background: 'rgba(255,255,255,0.12)', color: '#fff', border: 'none', borderRadius: 6,
                  cursor: 'pointer',
                }}
              >
                ↗ {t('tasks.reopen') || 'Reopen'}
              </button>
              <button
                onClick={onCheck}
                disabled={isCheckBusy}
                style={{
                  padding: '6px 12px', fontSize: 12, fontWeight: 600,
                  background: '#4dd87d', color: '#0d2415', border: 'none', borderRadius: 6,
                  cursor: isCheckBusy ? 'not-allowed' : 'pointer',
                }}
              >
                {isCheckBusy ? '…' : (t('tasks.checkNow') || 'Check completion')}
              </button>
              <span style={{ fontSize: 11, opacity: 0.7 }}>
                ⏳ {fmtDuration(t, remaining)}
              </span>
            </>
          )}
          {expired && (
            <>
              <span style={{ fontSize: 11, color: '#e0a848' }}>{t('tasks.expired') || 'Expired'}</span>
              <button
                onClick={onStart}
                disabled={isStartBusy}
                style={{
                  padding: '6px 12px', fontSize: 12,
                  background: '#6492e0', color: '#fff', border: 'none', borderRadius: 6,
                  cursor: 'pointer',
                }}
              >
                {t('tasks.retry') || 'Try again'}
              </button>
            </>
          )}
          {completed && (
            <span style={{ fontSize: 12, color: '#4dd87d', fontWeight: 600 }}>
              ✓ {t('tasks.completed') || 'Completed'} — {tierMeta.emoji} {t(tierMeta.labelKey) || task.chestTier} {t('tasks.granted') || 'granted'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
