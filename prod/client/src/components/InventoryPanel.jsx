import { trx } from '../i18n/tx.js';
import { useState } from 'react';
import { formatTime } from '../utils';
import { useT } from '../i18n/index.jsx';
import { tItemName, tItemDesc } from '../i18n/translate.js';
import GameIcon from './GameIcon';

const BOOST_SUBTYPE_KEYS = ['all', 'construction', 'research', 'training', 'production', 'universal'];
const BOOST_SUBTYPE_I18N = {
  all: 'inventory.subAll',
  construction: 'inventory.subConstruction',
  research: 'inventory.subResearch',
  training: 'inventory.subTraining',
  production: 'inventory.subProduction',
  universal: 'inventory.subUniversal',
};

function groupItems(inventory, itemConfig, tab) {
  const items = [];
  for (const [itemId, count] of Object.entries(inventory)) {
    if (count <= 0) continue;
    const cfg = itemConfig[itemId];
    if (!cfg) continue;
    if (tab === 'domes' && cfg.type !== 'dome' && cfg.type !== 'dome_hard') continue;
    if (tab === 'boosts' && cfg.type !== 'boost') continue;
    // Светлана 2026-08-07: DON'T hide category/production ("Добыча") speed-ups —
    // players who owned them saw their items "пропали". Show ALL speed-ups; using
    // one still converts it to the universal pool (or applies the ×2 for Добыча).
    if (tab === 'items' && cfg.type !== 'consumable') continue;
    if (tab === 'parts' && cfg.type !== 'part') continue;
    items.push({ ...cfg, count });
  }
  if (tab === 'parts') {
    // Stable ordering by rarity: rusty → common → rare → epic.
    const ORDER = ['rusty_sword', 'rusty_bow', 'rusty_shield', 'rusty_armor', 'rusty_catapult', 'common_part', 'rare_part', 'epic_part'];
    items.sort((a, b) => {
      const ai = ORDER.indexOf(a.id); const bi = ORDER.indexOf(b.id);
      return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi);
    });
  } else {
    items.sort((a, b) => a.seconds - b.seconds);
  }
  return items;
}

function ItemCard({ item, onUse, onSalvageRusty, onSalvageTraining, hint, t, busy }) {
  const isDome = item.type === 'dome';
  return (
    <div className="inv-card" style={{ borderColor: item.color + '44' }}>
      <div className="inv-card__icon" style={{ background: item.color + '22' }}>{item.icon?.startsWith('/') ? <GameIcon icon={item.icon} size={28} /> : item.icon}</div>
      <div className="inv-card__body">
        <div className="inv-card__name">{tItemName(item.id, item, t)}</div>
        <div className="inv-card__desc">{tItemDesc(item.id, item, t)}</div>
        {hint && <div className="inv-card__hint">{hint}</div>}
      </div>
      <div className="inv-card__right">
        <span className="inv-card__count">×{item.count}</span>
        {(item.type === 'dome' || item.type === 'boost') && item.seconds > 0 && (
          <span className="inv-card__total-time" style={{ fontSize: 11, opacity: 0.8, whiteSpace: 'nowrap' }}>
            = {formatTime(item.seconds * item.count, t)}
          </span>
        )}
        {onUse && <button className="inv-card__use" disabled={busy} style={{ background: item.color + '33', borderColor: item.color + '66', opacity: busy ? 0.5 : 1 }} onClick={() => onUse(item.id)}>{t('common.use')}</button>}
        {isDome && onSalvageRusty && (
          <button className="inv-card__use" disabled={busy} style={{ marginTop: 4, fontSize: 10, background: '#5a4a2233', borderColor: '#aa884466', opacity: busy ? 0.5 : 1 }} onClick={() => onSalvageRusty(item.id)}>
            {t('inventory.salvageRusty') || '→ Parts'}
          </button>
        )}
        {isDome && onSalvageTraining && (
          <button className="inv-card__use" disabled={busy} style={{ marginTop: 4, fontSize: 10, background: '#224a5a33', borderColor: '#66aa8866', opacity: busy ? 0.5 : 1 }} onClick={() => onSalvageTraining(item.id)}>
            {t('inventory.salvageTraining') || '→ Speed'}
          </button>
        )}
      </div>
    </div>
  );
}

function countByTab(inventory, itemConfig) {
  const counts = { domes: 0, boosts: 0, items: 0, parts: 0 };
  for (const [itemId, count] of Object.entries(inventory || {})) {
    if (count <= 0) continue;
    const cfg = itemConfig?.[itemId];
    if (!cfg) continue;
    if (cfg.type === 'dome' || cfg.type === 'dome_hard') counts.domes += count;
    else if (cfg.type === 'boost') counts.boosts += count;
    else if (cfg.type === 'consumable') counts.items += count;
    else if (cfg.type === 'part') counts.parts += count;
  }
  return counts;
}

// Sell-to-gold row for a time pool. Owner 2026-08-06: 100 gold per 1 hour.
function ExchangeRow({ maxHours, value, onValue, onGo, busy, t }) {
  const h = Math.floor(Number(value) || 0);
  return (
    <div style={{ marginTop: 6 }}>
      <div style={{ fontSize: 10, opacity: 0.6, marginBottom: 3 }}>{t('invx.exchangeRate', { max: maxHours })}</div>
      <div style={{ display: 'flex', gap: 4 }}>
        <input
          type="number" min="1" max={maxHours} placeholder={t('invx.hoursPlaceholder')} value={value}
          onChange={(e) => onValue(e.target.value)}
          style={{ width: 46, fontSize: 12, padding: '4px 6px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.2)', background: 'rgba(0,0,0,0.25)', color: 'inherit' }}
        />
        <button
          onClick={onGo} disabled={busy || !(h > 0)}
          style={{ flex: 1, fontSize: 11, padding: '5px 8px', borderRadius: 6, border: '1px solid rgba(255,200,60,0.5)', background: 'rgba(255,200,60,0.18)', color: 'inherit', cursor: h > 0 ? 'pointer' : 'default', whiteSpace: 'nowrap' }}
        >
          {busy ? '…' : (h > 0 ? t('invx.exchangeBtnGain', { gain: h * 100 }) : t('invx.exchangeBtn'))}
        </button>
      </div>
    </div>
  );
}

export default function InventoryContent({ inventory, itemConfig, productionBoost, dome, onUseItem, onUseItemAuto, onSalvageDome, speedupTimeSec = 0, domeTimeSec = 0, domePoolPaused = false, onActivateDome, onExchangePool, onToggleDomePause, compensationTons = 0 }) {
  const { t } = useT();
  const [domeBusy, setDomeBusy] = useState(false);
  const [pauseBusy, setPauseBusy] = useState(false);
  const togglePause = async () => {
    if (pauseBusy || typeof onToggleDomePause !== 'function') return;
    setPauseBusy(true);
    try { await onToggleDomePause(!domePoolPaused); } catch (e) { /* surfaced by parent toast */ } finally { setPauseBusy(false); }
  };
  const [exHours, setExHours] = useState({ dome: '', speedup: '' });
  const [exBusy, setExBusy] = useState('');
  const exchange = async (type) => {
    const h = Math.floor(Number(exHours[type]) || 0);
    const maxH = Math.floor((type === 'dome' ? domeTimeSec : speedupTimeSec) / 3600);
    if (h <= 0 || h > maxH || exBusy) return;
    setExBusy(type);
    try { await onExchangePool?.(type, h); setExHours((s) => ({ ...s, [type]: '' })); }
    catch (e) { /* surfaced by parent toast */ }
    finally { setExBusy(''); }
  };
  const canRaiseDome = domeTimeSec > 0 && dome && !dome.active && !dome.inCooldown && typeof onActivateDome === 'function';
  const raiseDome = async () => {
    if (!canRaiseDome || domeBusy) return;
    setDomeBusy(true);
    try { await onActivateDome(); } catch (e) { /* surfaced by parent toast */ } finally { setDomeBusy(false); }
  };
  const counts = countByTab(inventory, itemConfig);
  const defaultTab = counts.boosts > 0 ? 'boosts' : counts.domes > 0 ? 'domes' : 'items';
  const [tab, setTab] = useState(defaultTab);
  const [autoMsg, setAutoMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  if (!itemConfig) return <div className="inv-empty">{t('common.loading')}</div>;

  const items = groupItems(inventory || {}, itemConfig, tab);

  const handleUse = async (itemId) => {
    const cfg = itemConfig[itemId];
    if (!cfg) return;
    if (cfg.type === 'dome' || cfg.type === 'dome_hard' || (cfg.type === 'boost' && cfg.subtype === 'production') || cfg.type === 'consumable') {
      onUseItem(itemId);
      return;
    }
    if (cfg.type === 'boost' && onUseItemAuto) {
      setBusy(true);
      setAutoMsg(null);
      try {
        const data = await onUseItemAuto(itemId);
        const label = data?.appliedTo || '';
        setAutoMsg({ ok: true, text: t('inventory.autoApplied') || `Applied to ${label}` });
      } catch (e) {
        const msg = e?.message || '';
        if (msg.includes('no_active_timer')) {
          setAutoMsg({ ok: false, text: t('inventory.noTimer') || 'No active timer to speed up' });
        } else {
          setAutoMsg({ ok: false, text: msg });
        }
      } finally {
        setBusy(false);
        setTimeout(() => setAutoMsg(null), 3000);
      }
    }
  };

  return (
    <div className="inv-content">
      {/* Time pools + sell-to-gold (100 gold/hour, owner 2026-08-06) */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 150px', padding: '10px 12px', borderRadius: 8, background: 'rgba(120,150,220,0.14)', border: '1px solid rgba(120,150,220,0.3)' }}>
          <div style={{ fontSize: 11, opacity: 0.75 }}>⚡ {t('invx.speedupPool')}</div>
          <div style={{ fontSize: 16, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{speedupTimeSec > 0 ? formatTime(speedupTimeSec, t) : '—'}</div>
          {speedupTimeSec >= 3600 && typeof onExchangePool === 'function' && (
            <ExchangeRow maxHours={Math.floor(speedupTimeSec / 3600)} value={exHours.speedup} onValue={(v) => setExHours((s) => ({ ...s, speedup: v }))} onGo={() => exchange('speedup')} busy={exBusy === 'speedup'} t={t} />
          )}
        </div>
        <div style={{ flex: '1 1 150px', padding: '10px 12px', borderRadius: 8, background: 'rgba(74,200,255,0.12)', border: '1px solid rgba(74,200,255,0.3)' }}>
          <div style={{ fontSize: 11, opacity: 0.75 }}>🛡️ {t('invx.domePool')}</div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ fontSize: 16, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{domeTimeSec > 0 ? formatTime(domeTimeSec, t) : '—'}</div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              {typeof onToggleDomePause === 'function' && (
                <button
                  onClick={togglePause} disabled={pauseBusy} title={t('invx.pauseTitle')}
                  style={{ fontSize: 12, padding: '6px 10px', borderRadius: 7, border: `1px solid ${domePoolPaused ? 'rgba(255,180,60,0.6)' : 'rgba(255,255,255,0.25)'}`, background: domePoolPaused ? 'rgba(255,180,60,0.2)' : 'rgba(255,255,255,0.07)', color: 'inherit', cursor: 'pointer', whiteSpace: 'nowrap' }}
                >
                  {pauseBusy ? '…' : (domePoolPaused ? t('invx.resume') : t('invx.pause'))}
                </button>
              )}
              {canRaiseDome && (
                <button onClick={raiseDome} disabled={domeBusy} style={{ fontSize: 12, padding: '6px 10px', borderRadius: 7, border: '1px solid rgba(74,200,255,0.5)', background: 'rgba(74,200,255,0.18)', color: 'inherit', cursor: 'pointer' }}>
                  {domeBusy ? '…' : t('invx.raiseDome')}
                </button>
              )}
            </div>
          </div>
          {domePoolPaused && (
            <div style={{ fontSize: 10, opacity: 0.75, marginTop: 4, color: 'rgba(255,200,120,0.95)' }}>
              {t('invx.poolPausedNote')}
            </div>
          )}
          {domeTimeSec >= 3600 && typeof onExchangePool === 'function' && (
            <ExchangeRow maxHours={Math.floor(domeTimeSec / 3600)} value={exHours.dome} onValue={(v) => setExHours((s) => ({ ...s, dome: v }))} onGo={() => exchange('dome')} busy={exBusy === 'dome'} t={t} />
          )}
        </div>

        {/* Компенсационный GRAM-пул (Olegka 2026-08-16): возврат за старые
            завышенные цены прокачки героев. Тратится в игре как обычный GRAM,
            но не выводится на кошелёк. Показываем только тем, у кого он есть. */}
        {compensationTons > 0 && (
          <div style={{ flex: '1 1 150px', padding: '10px 12px', borderRadius: 8, background: 'rgba(120,220,150,0.14)', border: '1px solid rgba(120,220,150,0.35)' }}>
            <div style={{ fontSize: 11, opacity: 0.8 }}>💎 {t('invx.compensationTon')}</div>
            <div style={{ fontSize: 16, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{(+compensationTons).toFixed(2)} GRAM</div>
            <div style={{ fontSize: 10, opacity: 0.75, marginTop: 4, lineHeight: 1.35 }}>
              {t('invx.compensationNote')}
            </div>
          </div>
        )}
      </div>

      {/* Owner/Olegka 2026-08-07: players thought their speed-up/dome HOURS
          "disappeared". They didn't — the old scroll/dome ITEMS were merged
          into the two pools above. This hint explains where they went and
          nudges anyone on a stale cached web-view to reopen the app. */}
      <div style={{ fontSize: 11, opacity: 0.7, lineHeight: 1.4, margin: '2px 2px 8px', padding: '6px 10px', borderRadius: 8, background: 'rgba(255,255,255,0.05)' }}>
        {t('invx.poolsMergedHint')}
      </div>

      {productionBoost && (
        <div className="inv-active-boost">
          <span className="inv-active-boost__icon">⛏️</span>
          <span>{t('inventory.prodBoost')} <b>×{productionBoost.multiplier}</b></span>
          <span className="inv-active-boost__time">{formatTime(productionBoost.remainingSec, t)}</span>
        </div>
      )}

      {dome && dome.active && (
        <div className="inv-active-boost" style={{ borderColor: dome.unbreakable ? '#ffd24a66' : '#4ac8ff44' }}>
          <span className="inv-active-boost__icon">🛡️</span>
          <span>{dome.unbreakable ? t('invx.hardDomeActive') : t('inventory.domeActive')}</span>
          <span className="inv-active-boost__time">{formatTime(dome.remainingSec, t)}</span>
        </div>
      )}

      {/*
        2026-05-19: dome cooldown banner. After a dome (manual or auto)
        expires, players enter a forced 12h window where they CAN'T put
        up a new shield — this is the anti-farming half of the rule.
        Banner stays until cooldown ticks out so the player understands
        why their dome items are greyed-out.
      */}
      {dome && !dome.active && dome.inCooldown && (
        <div className="inv-active-boost" style={{ borderColor: '#88888866', background: '#22222266', opacity: 0.85 }}>
          <span className="inv-active-boost__icon">⏳</span>
          <span>{t('inventory.domeCooldown') || trx("Купол: перезарядка")}</span>
          <span className="inv-active-boost__time">{formatTime(dome.cooldownRemainingSec, t)}</span>
        </div>
      )}

      {autoMsg && (
        <div className="inv-auto-msg" style={{ background: autoMsg.ok ? '#2e7d3244' : '#c6282844', borderRadius: 8, padding: '6px 10px', margin: '4px 0', fontSize: 13, textAlign: 'center' }}>
          {autoMsg.ok ? '✅' : '⚠️'} {autoMsg.text}
        </div>
      )}

      {/* Owner 2026-08-06: "Материалы" (parts) tab removed; boost sub-filter chips
          removed — only the universal speed-up pool remains. */}
      <div className="inv-tabs">
        <button className={`inv-tab ${tab === 'domes' ? 'inv-tab--active' : ''}`} onClick={() => setTab('domes')}>{t('inventory.tabDomes')}{counts.domes > 0 ? ` (${counts.domes})` : ''}</button>
        <button className={`inv-tab ${tab === 'boosts' ? 'inv-tab--active' : ''}`} onClick={() => setTab('boosts')}>{t('inventory.tabBoosts')}{counts.boosts > 0 ? ` (${counts.boosts})` : ''}</button>
        <button className={`inv-tab ${tab === 'items' ? 'inv-tab--active' : ''}`} onClick={() => setTab('items')}>{t('inventory.tabItems')}{counts.items > 0 ? ` (${counts.items})` : ''}</button>
      </div>

      {false && tab === 'parts' && (
        // Crafting materials can only be consumed via the Forge/Lab building
        // panels, not from the Warehouse itself. Testers kept asking "where
        // do I craft with these?" — this banner closes that gap with a
        // persistent navigation hint rather than just the empty-state copy.
        <div className="inv-parts-hint">
          <div className="inv-parts-hint__title">{t('inventory.partsHintTitle') || trx("Где скрафтить?")}</div>
          <div className="inv-parts-hint__text">
            {t('inventory.partsHintText') || trx("Закрой Склад → тапни по зданию «Кузница» или «Лаборатория» в деревне → кнопка «⚒ Мастерская». Там обменяй детали на артефакты и зелья.")}
          </div>
        </div>
      )}

      <div className="inv-grid">
        {items.length === 0 && (
          <div className="inv-empty">
            {tab === 'domes' ? t('inventory.noDomes')
              : tab === 'items' ? t('inventory.noItems')
              : tab === 'parts' ? t('inventory.noParts')
              : t('inventory.noBoosts')}
          </div>
        )}
        {items.map(item => {
          const isTicket = item.subtype === 'scout_ticket' || item.subtype === 'attack_ticket';
          // 2026-05-19: domes are blocked entirely while a shield is up
          // OR while the player is in the post-dome 12h cooldown. The
          // server returns 409 either way, but locking the button avoids
          // wasted clicks and the brief "ghost refund" flash.
          const isDome = item.type === 'dome';
          // Спец-купол (Олег 2026-08-22): непробиваемый купол на заявленные часы.
          // Кулдаун его НЕ блокирует (премиум) — только уже активный щит.
          const isHardDome = item.type === 'dome_hard';
          const domeLocked = (isDome && dome && (dome.active || dome.inCooldown)) || (isHardDome && dome && dome.active);
          const canUse = !isTicket && !domeLocked && (item.type === 'dome' || item.type === 'dome_hard' || item.type === 'boost' || item.type === 'consumable');
          const isSpeedup = item.type === 'boost' && item.subtype !== 'production';
          const ticketHint = isTicket ? (t('inventory.ticketAutoHint') || 'Used automatically when daily limit is reached') : null;
          let domeHint = null;
          if (isHardDome) {
            const hrs = Math.round((item.seconds || 0) / 3600);
            domeHint = domeLocked
              ? t('invx.hardDomeShieldActive', { time: formatTime(dome.remainingSec, t) })
              : t('invx.hardDomeHint', { hrs });
          } else if (isDome && domeLocked) {
            if (dome.active) {
              domeHint = (t('inventory.domeHintActive') || trx("Уже активен")) + ' — ' + formatTime(dome.remainingSec, t);
            } else if (dome.inCooldown) {
              domeHint = (t('inventory.domeHintCooldown') || trx("Кулдаун купола")) + ' — ' + formatTime(dome.cooldownRemainingSec, t);
            }
          } else if (isDome) {
            domeHint = t('inventory.domeHintIdle') || trx("Активирует купол на 6ч, далее 12ч перезарядки");
          }
          return (
            <ItemCard
              key={item.id}
              item={item}
              t={t}
              onUse={canUse ? handleUse : null}
              onSalvageRusty={isDome && onSalvageDome ? (id) => onSalvageDome(id, 'rusty') : null}
              onSalvageTraining={isDome && onSalvageDome ? (id) => onSalvageDome(id, 'training') : null}
              hint={ticketHint || domeHint || (isSpeedup ? (t('inventory.hintAuto') || t('inventory.hint')) : null)}
              busy={busy}
            />
          );
        })}
      </div>
    </div>
  );
}
