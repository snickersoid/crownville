import { useEffect, useState } from 'react';
import { useT } from '../i18n/index.jsx';

const TIER_META = {
  wooden: { color: '#a87a4a', emoji: '🟫', labelKey: 'tasks.tierWooden' },
  iron:   { color: '#c0c4cc', emoji: '⬜', labelKey: 'tasks.tierIron'   },
  silver: { color: '#e8d76a', emoji: '🟨', labelKey: 'tasks.tierSilver' },
};

const RARITY_COLOR = {
  common:    '#b0b6bd',
  uncommon:  '#5ad663',
  rare:      '#5aa8ff',
  epic:      '#c07cff',
  legendary: '#ffa83a',
};

function rewardLabel(t, r) {
  if (r.type === 'resource') {
    const resKey = r.key;
    return `${(r.amount || 0).toLocaleString()} ${t(`resources.${resKey}`) || resKey}`;
  }
  if (r.type === 'item') {
    return `${r.amount || 1}× ${t(`items.${r.key}`) || r.key}`;
  }
  if (r.type === 'artifact') {
    return `${t(`artifacts.${r.kind}`) || r.kind}`;
  }
  return r.key || '?';
}

export default function ChestOpenModal({ tier, rewards, label, onClose }) {
  const { t } = useT();
  const meta = TIER_META[tier] || { color: '#888', emoji: '📦', labelKey: 'tasks.tierUnknown' };
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    const timeout = setTimeout(() => setRevealed(true), 900);
    return () => clearTimeout(timeout);
  }, []);

  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'rgba(0,0,0,0.65)',
        padding: 20,
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: 'linear-gradient(180deg, #1f242c 0%, #161a20 100%)',
          borderRadius: 12,
          border: `2px solid ${meta.color}`,
          padding: 24,
          maxWidth: 380,
          width: '100%',
          textAlign: 'center',
        }}
        onClick={e => e.stopPropagation()}
      >
        <div style={{ fontSize: 14, opacity: 0.7, marginBottom: 6 }}>
          {t(meta.labelKey) || tier} {t('tasks.chestOpened') || 'opened!'}
        </div>

        <div
          style={{
            fontSize: 80,
            margin: '12px 0 18px',
            transition: 'transform 0.6s ease, opacity 0.4s ease',
            transform: revealed ? 'scale(0.9) rotate(-5deg)' : 'scale(1) rotate(0deg)',
            opacity: revealed ? 0.45 : 1,
          }}
        >
          {meta.emoji}
        </div>

        <div
          style={{
            display: 'flex', flexDirection: 'column', gap: 8,
            opacity: revealed ? 1 : 0,
            transform: revealed ? 'translateY(0)' : 'translateY(10px)',
            transition: 'opacity 0.5s ease, transform 0.5s ease',
            minHeight: 80,
          }}
        >
          <div style={{ fontSize: 13, opacity: 0.85 }}>
            {t('tasks.youGot') || 'You got:'}
          </div>
          {rewards.map((r, i) => {
            const isArtifact = r.type === 'artifact';
            const color = isArtifact ? (RARITY_COLOR[r.rarity] || '#fff') : '#fff';
            return (
              <div
                key={i}
                style={{
                  background: isArtifact ? `linear-gradient(90deg, ${color}22, transparent)` : 'rgba(255,255,255,0.05)',
                  borderRadius: 8,
                  padding: 10,
                  border: `1px solid ${color}55`,
                  fontSize: 14,
                  fontWeight: 600,
                  color,
                }}
              >
                {rewardLabel(t, r)}
                {isArtifact && (
                  <div style={{ fontSize: 11, opacity: 0.75, marginTop: 2, color: '#fff' }}>
                    {t(`rarity.${r.rarity}`) || r.rarity}
                  </div>
                )}
              </div>
            );
          })}
          {rewards.length === 0 && label && (
            <div style={{ opacity: 0.8 }}>{label}</div>
          )}
        </div>

        <button
          onClick={onClose}
          disabled={!revealed}
          style={{
            marginTop: 18,
            padding: '8px 16px',
            background: meta.color,
            color: '#1a1a1a',
            border: 'none',
            borderRadius: 6,
            fontWeight: 600,
            fontSize: 14,
            cursor: revealed ? 'pointer' : 'not-allowed',
            opacity: revealed ? 1 : 0.5,
          }}
        >
          {t('common.close') || 'Close'}
        </button>
      </div>
    </div>
  );
}
