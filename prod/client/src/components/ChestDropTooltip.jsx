import { trx } from '../i18n/tx.js';
import { useT } from '../i18n/index.jsx';

// Compact "what can drop from this chest" popover.
//
// Used in two places:
//  1. Tier badge inside a task card → shows what reward the player would get
//     for completing this task.
//  2. Chest counter in the "Your chests" section → shows what's possibly
//     stored inside the chest the player already owns.
//
// Opening chests is intentionally NOT wired yet — this tooltip replaces the
// open-chest button while the feature is hidden. The data comes from
// GET /api/tasks → tiers[].drops, with weights normalized server-side.

const TIER_FALLBACK_EMOJI = {
  wooden: '🟫',
  iron:   '⬜',
  silver: '🟨',
};

const RARITY_COLOR = {
  common:    '#b0b6bd',
  uncommon:  '#5ad663',
  rare:      '#5aa8ff',
  epic:      '#c07cff',
  legendary: '#ffa83a',
};

function fmtRange(range) {
  if (!Array.isArray(range) || range.length < 2) return '';
  const [lo, hi] = range;
  if (lo === hi) return Number(lo).toLocaleString();
  return `${Number(lo).toLocaleString()}–${Number(hi).toLocaleString()}`;
}

function dropLabel(t, drop) {
  if (drop.kind === 'resource') {
    const isRandom = drop.resKey === 'random';
    const head = isRandom
      ? (t('tasks.dropResourceRandom') || 'Random resource')
      : (t(`resources.${drop.resKey}`) || drop.resKey);
    const range = fmtRange(drop.amountRange);
    return range ? `${head}: ${range}` : head;
  }
  if (drop.kind === 'craft_part') {
    const isRandom = drop.partId === 'rusty_random';
    const head = isRandom
      ? (t('tasks.dropCraftPartRandom') || 'Random rusty part')
      : (t(`items.${drop.partId}`) || drop.partId);
    const range = fmtRange(drop.countRange);
    return range ? `${head} × ${range}` : head;
  }
  if (drop.kind === 'artifact') {
    const rarityLabel = t(`rarity.${drop.rarity}`) || drop.rarity || '';
    return (t('tasks.dropArtifact') || '{rarity} artifact').replace('{rarity}', rarityLabel);
  }
  return drop.kind;
}

function dropColor(drop) {
  if (drop.kind === 'artifact') return RARITY_COLOR[drop.rarity] || '#fff';
  if (drop.kind === 'craft_part') return '#d8c068';
  return '#9bd1ff';
}

export default function ChestDropTooltip({ tier, onClose }) {
  const { t } = useT();
  if (!tier) return null;

  const fallbackEmoji = TIER_FALLBACK_EMOJI[tier.id] || '📦';
  const accent = tier.color || '#888';
  const drops = Array.isArray(tier.drops) ? tier.drops : [];

  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 1100,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'rgba(0,0,0,0.55)',
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          background: 'linear-gradient(180deg, #1f242c 0%, #161a20 100%)',
          borderRadius: 12,
          border: `2px solid ${accent}`,
          padding: 14,
          maxWidth: 320,
          width: '100%',
          boxShadow: '0 10px 40px rgba(0,0,0,0.5)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
          {tier.icon ? (
            <img
              src={tier.icon}
              alt=""
              style={{ width: 40, height: 40, objectFit: 'contain', flexShrink: 0 }}
              onError={e => {
                e.currentTarget.outerHTML = `<span style="font-size:32px">${fallbackEmoji}</span>`;
              }}
            />
          ) : (
            <span style={{ fontSize: 32 }}>{fallbackEmoji}</span>
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: accent }}>
              {tier.name || tier.id}
            </div>
            {tier.description && (
              <div style={{ fontSize: 11, opacity: 0.7, marginTop: 2 }}>
                {tier.description}
              </div>
            )}
          </div>
          <button
            onClick={onClose}
            aria-label={trx("Закрыть")}
            style={{
              background: 'rgba(255,255,255,0.08)', border: 'none',
              borderRadius: 6, color: '#fff', cursor: 'pointer',
              width: 28, height: 28, fontSize: 14, lineHeight: '28px',
              padding: 0, flexShrink: 0,
            }}
          >
            ✕
          </button>
        </div>

        <div style={{
          fontSize: 11, fontWeight: 600, opacity: 0.7,
          textTransform: 'uppercase', letterSpacing: 0.5,
          margin: '8px 0 6px',
        }}>
          {t('tasks.possibleDrops') || 'Possible drops'}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {drops.length === 0 && (
            <div style={{ fontSize: 12, opacity: 0.6, fontStyle: 'italic' }}>—</div>
          )}
          {drops.map((d, i) => {
            const color = dropColor(d);
            return (
              <div
                key={i}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                  background: 'rgba(255,255,255,0.04)',
                  borderRadius: 6,
                  padding: '6px 8px',
                  fontSize: 12,
                }}
              >
                <span style={{ color, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {dropLabel(t, d)}
                </span>
                <span style={{
                  background: `${color}22`,
                  border: `1px solid ${color}55`,
                  color,
                  padding: '2px 6px',
                  borderRadius: 4,
                  fontWeight: 700,
                  fontSize: 11,
                  flexShrink: 0,
                }}>
                  {d.pct}%
                </span>
              </div>
            );
          })}
        </div>

        <div style={{
          marginTop: 10,
          padding: '6px 8px',
          fontSize: 11,
          opacity: 0.6,
          textAlign: 'center',
          borderTop: '1px solid rgba(255,255,255,0.08)',
          paddingTop: 8,
        }}>
          {t('tasks.openingComingSoon') || 'Opening — coming soon'}
        </div>
      </div>
    </div>
  );
}
