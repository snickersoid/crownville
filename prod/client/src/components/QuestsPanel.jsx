import { useState, useEffect, useCallback } from 'react';
import { formatNumber } from '../utils';
import { useT } from '../i18n/index.jsx';
import { ResIcon } from '../contexts/UiIconsContext';
import { fetchQuests, claimQuest as apiClaimQuest } from '../api';

const RES_KEYS = ['gold', 'food', 'wood', 'ore'];

// Newbie quests panel.
//
// Designed as a slide-up overlay or a tab inside an existing screen.
// We don't auto-route the player to it; an entry point lives in the
// BottomBar (a small badge with claimable count). Quest progress is
// fully derivable from server-side state, so we just fetch the list,
// render rows, and offer a Claim button for completed-and-eligible
// quests.


export default function QuestsPanel({ onClose, onReload }) {
  const { t } = useT();
  const [quests, setQuests] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fetchQuests();
      setQuests(Array.isArray(data?.quests) ? data.quests : []);
    } catch (e) {
      setError(e?.message || 'failed');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const onClaim = async (qid) => {
    if (busy) return;
    setBusy(qid);
    setError('');
    try {
      await apiClaimQuest(qid);
      if (typeof onReload === 'function') await onReload();
      await refresh();
    } catch (e) {
      setError(e?.data?.error || e?.message || 'failed');
    } finally {
      setBusy('');
    }
  };

  const total = quests.length;
  const claimedCount = quests.filter(q => q.claimed).length;
  const claimableCount = quests.filter(q => q.completed && !q.claimed && q.eligible).length;

  return (
    <div className="quests-panel" style={{ padding: 14, maxWidth: 540, position: 'relative' }}>
      <div className="quests-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 18 }}>{t('quests.title')}</h3>
          <div style={{ fontSize: 12, opacity: 0.7 }}>{t('quests.subtitle')}</div>
          <div style={{ fontSize: 12, opacity: 0.85, marginTop: 4 }}>
            {t('quests.progress', { done: claimedCount, total })}
            {claimableCount > 0 && (
              <span style={{ marginLeft: 8, color: '#4dd87d' }}>
                · {t('quests.claimable', { n: claimableCount })}
              </span>
            )}
          </div>
        </div>
        {onClose && (
          <button className="wh-header__close" onClick={onClose}>✕</button>
        )}
      </div>

      {error && <div style={{ color: '#e0556e', marginBottom: 8 }}>{error}</div>}
      {loading && !quests.length && <div>{t('common.loading')}</div>}

      <div className="quests-list" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {quests.map(q => (
          <QuestRow
            key={q.id}
            q={q}
            busy={busy === q.id}
            onClaim={() => onClaim(q.id)}
            t={t}
          />
        ))}
      </div>
    </div>
  );
}

function QuestRow({ q, busy, onClaim, t }) {
  const pct = q.target > 0 ? Math.min(1, q.current / q.target) : 0;
  const claimable = q.completed && !q.claimed && q.eligible;

  return (
    <div
      className="quest-row"
      style={{
        background: 'rgba(255,255,255,0.04)',
        borderRadius: 8,
        padding: 10,
        border: '1px solid rgba(255,255,255,0.08)',
        opacity: q.claimed ? 0.6 : 1,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
            {q.title}
            {q.graduate && (
              <span style={{ fontSize: 10, padding: '2px 6px', borderRadius: 4, background: '#a08a3e' }}>
                {t('quests.graduateBadge')}
              </span>
            )}
          </div>
          <div style={{ fontSize: 12, opacity: 0.75, marginTop: 2 }}>{q.description}</div>
          <div style={{ marginTop: 6, fontSize: 11, opacity: 0.85 }}>
            {q.current}/{q.target}
          </div>
          <div
            style={{
              height: 4,
              background: 'rgba(255,255,255,0.1)',
              borderRadius: 4,
              marginTop: 4,
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${pct * 100}%`,
                height: '100%',
                background: q.completed ? '#4dd87d' : '#6492e0',
              }}
            />
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {RES_KEYS.filter(r => q.reward?.[r]).map(r => (
              <span key={r} style={{ display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 11 }}>
                <ResIcon res={r} size={12} />
                {formatNumber(q.reward[r])}
              </span>
            ))}
          </div>
          {q.claimed ? (
            <span style={{ fontSize: 12, color: '#4dd87d' }}>✓ {t('quests.claimed')}</span>
          ) : !q.eligible ? (
            <span style={{ fontSize: 11, color: '#e0a848' }}>{t('quests.notEligible')}</span>
          ) : claimable ? (
            <button
              disabled={busy}
              onClick={onClaim}
              style={{
                padding: '6px 12px',
                fontSize: 12,
                fontWeight: 600,
                background: '#4dd87d',
                color: '#0d2415',
                border: 'none',
                borderRadius: 4,
                cursor: busy ? 'not-allowed' : 'pointer',
              }}
            >
              {busy ? '…' : t('quests.claim')}
            </button>
          ) : (
            <span style={{ fontSize: 11, opacity: 0.7 }}>{t('quests.notReady')}</span>
          )}
        </div>
      </div>
    </div>
  );
}
