import { trx } from '../i18n/tx.js';
import { useState, useEffect, useRef, memo, useSyncExternalStore } from 'react';
import { formatNumber } from '../utils';
import { useT } from '../i18n/index.jsx';
import { tBuildingName } from '../i18n/translate.js';
import { ResIcon } from '../contexts/UiIconsContext';
import GameIcon from './GameIcon';

const RES_KEYS = ['gold', 'food', 'wood', 'ore'];

const P = {
  bg: '#0d0d1a',
  bgCard: '#1a1a2e',
  border: '#333355',
  text: '#e8e8f0',
  textDim: '#8888aa',
  green: '#5aad4a',
  gold: '#e8c44a',
};

function formatBoostTime(sec, t) {
  if (sec <= 0) return '';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const du = t?.('common.day') ?? 'd';
  const hu = t?.('common.hour') ?? 'h';
  const mu = t?.('common.min') ?? 'm';
  if (d > 0) return `${d}${du} ${h}${hu}`;
  const m = Math.floor((sec % 3600) / 60);
  return h > 0 ? `${h}${hu} ${m}${mu}` : `${m}${mu}`;
}

function BoostBadge({ icon, label, value, sub, color }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 8,
      padding: '7px 10px', marginBottom: 5,
      background: 'rgba(80,200,120,0.08)', borderRadius: 10,
      border: `1px solid ${color || '#3a7a3a'}`,
    }}>
      <span style={{ flexShrink: 0 }}><GameIcon icon={icon} size={20} /></span>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: P.text }}>{label}</div>
        {sub && <div style={{ fontSize: 10, color: P.textDim }}>{sub}</div>}
      </div>
      <div style={{ fontSize: 14, fontWeight: 700, color: color || '#5aad4a', flexShrink: 0 }}>{value}</div>
    </div>
  );
}

const SOURCE_ICONS = { research: '🔬', hero: '🦸', artifacts: '🎖️', clan: '🏰' };
const SOURCE_LABELS = { research: 'boost.srcResearch', hero: 'boost.srcHero', artifacts: 'boost.srcArtifacts', clan: 'boost.srcClan' };

// 2026-05-20: "Diminishing returns" explainer added after several top
// players (Filippos, etc.) complained that putting on a +25% artifact
// gave them only +1-2 food/min instead of the expected +25%. Root cause
// is simply that bonuses in Crownville are ADDITIVE (mult = 1 + Σ% / 100),
// so once a player already has +500%+ stacked (research + heroes + arts +
// clan + sets), each new +25% only adds ~4-5% to the effective rate. This
// is intentional, not a bug — we just need to show the math in the UI so
// players can make informed decisions about which artifact to slot.
//
// effectivePctOf(deltaPct, stackPct) returns the relative bump in rate
// from adding `deltaPct` on top of an already-stacked `stackPct`:
//   stack mult = 1 + stack/100
//   new   mult = 1 + (stack+delta)/100
//   gain  = newMult / stackMult - 1 = (delta/100) / (1 + stack/100)
function effectivePctOf(deltaPct, stackPct) {
  const mult = 1 + (Number(stackPct) || 0) / 100;
  if (mult <= 0) return 0;
  return (Number(deltaPct) || 0) / 100 / mult * 100;
}

function ExpandableBoostBadge({ icon, label, value, sub, color, details, t, stackPct, defaultOpen }) {
  const [open, setOpen] = useState(!!defaultOpen);
  // Same-stack examples players actually see on items (sets / artifacts /
  // research tiers). Keep the list short so the dropdown stays compact.
  const SAMPLE_DELTAS = [5, 10, 25, 50];
  const showMath = typeof stackPct === 'number' && stackPct > 0;
  const mult = showMath ? (1 + stackPct / 100) : 1;
  return (
    <div>
      <div
        onClick={() => (details?.length > 0 || showMath) && setOpen(v => !v)}
        style={{
          display: 'flex', alignItems: 'center', gap: 8,
          padding: '7px 10px', marginBottom: open ? 0 : 5,
          background: 'rgba(80,200,120,0.08)', borderRadius: open ? '10px 10px 0 0' : 10,
          border: `1px solid ${color || '#3a7a3a'}`,
          cursor: (details?.length > 0 || showMath) ? 'pointer' : 'default',
        }}
      >
        <span style={{ flexShrink: 0 }}><GameIcon icon={icon} size={20} /></span>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: P.text }}>{label} {(details?.length > 0 || showMath) && <span style={{ fontSize: 10, color: P.textDim }}>{open ? '▲' : '▼'}</span>}</div>
          {sub && <div style={{ fontSize: 10, color: P.textDim }}>{sub}</div>}
          {showMath && (
            <div style={{ fontSize: 10, color: '#e8c44a', marginTop: 2 }}>
              ≈ {t('boost.multiplierLabel') || 'multiplier'} ×{mult.toFixed(2)}
            </div>
          )}
        </div>
        <div style={{ fontSize: 14, fontWeight: 700, color: color || '#5aad4a', flexShrink: 0 }}>{value}</div>
      </div>
      {open && (details?.length > 0 || showMath) && (
        <div style={{
          padding: '4px 10px 8px',
          marginBottom: 5,
          background: 'rgba(60,60,120,0.15)',
          borderRadius: '0 0 10px 10px',
          border: `1px solid ${color || '#3a7a3a'}`,
          borderTop: 'none',
        }}>
          {details?.length > 0 && details.map(d => (
            <div key={d.source} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '3px 0' }}>
              <span style={{ fontSize: 11, color: P.text }}>{SOURCE_ICONS[d.source] || '•'} {t(SOURCE_LABELS[d.source] || d.source)}</span>
              <span style={{ fontSize: 12, fontWeight: 700, color: '#8899dd' }}>+{d.pct}%</span>
            </div>
          ))}
          {showMath && (
            <div style={{ marginTop: details?.length > 0 ? 8 : 0, paddingTop: details?.length > 0 ? 8 : 0, borderTop: details?.length > 0 ? '1px solid rgba(255,255,255,0.08)' : 'none' }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: P.textDim, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 }}>
                {t('boost.nextBonusEffect') || 'Effect of next bonus'}
              </div>
              {SAMPLE_DELTAS.map(dlt => {
                const eff = effectivePctOf(dlt, stackPct);
                return (
                  <div key={dlt} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '2px 0' }}>
                    <span style={{ fontSize: 11, color: P.text }}>+{dlt}%</span>
                    <span style={{ fontSize: 11, fontWeight: 600, color: '#9dd29d' }}>≈ +{eff.toFixed(eff < 1 ? 2 : 1)}% {t('boost.toRate') || 'to rate'}</span>
                  </div>
                );
              })}
              <div style={{ fontSize: 10, color: P.textDim, marginTop: 6, lineHeight: 1.4 }}>
                {t('boost.diminishingHint') || 'Bonuses stack additively. The more you have, the less each new % adds.'}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ResourcePopup({ resKey, breakdown, productionPerMinute, boosts, rebalance, emissionPool, season, onClose }) {
  const { t } = useT();
  const items = breakdown?.[resKey] || [];
  // Buildings produce `gross`; army upkeep (shown as its own line below) is
  // subtracted so the popup "Всего" matches the NET rate on the HUD resource
  // bar (which already does perMin − upkeepPerMin). Prior to 2026-08-26 the
  // total was gross and ignored the upkeep line it displayed, so the HUD and
  // this popup disagreed by exactly the upkeep (Oleg's "numbers don't match").
  const grossTotal = productionPerMinute?.[resKey] || 0;
  const upkeepPerMinRes = (rebalance?.upkeepPerHour?.[resKey] || 0) / 60;
  const decayPerMinRes = (rebalance?.decayPerHour?.[resKey] || 0) / 60;
  // Чистая добыча = здания − содержание армии − распад (Дрон/владелец 2026-09-02: «не учитываешь минусы»).
  const total = +(grossTotal - upkeepPerMinRes - decayPerMinRes).toFixed(2);
  const { skinBonusPct, productionBonusPct, productionBonusBreakdown } = boosts || {};
  // INCOME-1312: стартовый доход идёт плюсом к зданиям; бусты действуют на здания, на него самого — нет (game.js newbieFlat).
  const starter = items.some(i => i.starter);
  const { productionBoost, permanentProductionBoost, damagePenalty } = boosts || {};
  const resBonusPct = productionBonusPct?.[resKey] || 0;
  const resBreakdown = productionBonusBreakdown?.[resKey] || [];
  const resDecay = rebalance?.decayPerRes?.[resKey] || false;
  const hasBoosts = skinBonusPct > 0 || productionBoost || permanentProductionBoost || damagePenalty > 0 || resBonusPct > 0
    || rebalance?.upkeepPerHour?.[resKey] > 0 || (rebalance?.garrisonInfo?.multiplier < 1 && rebalance?.penaltyMultiplier > 0) || rebalance?.decayPerHour?.[resKey] > 0 || (season && typeof season.prodPct === 'number' && season.prodPct < 100);

  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 99998,
        background: 'rgba(0,0,0,0.7)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: P.bg, borderRadius: 14,
          border: `1px solid ${P.border}`,
          width: '90%', maxWidth: 360, maxHeight: '80vh',
          overflow: 'hidden', display: 'flex', flexDirection: 'column',
        }}
        onClick={e => e.stopPropagation()}
      >
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '12px 16px', borderBottom: `1px solid ${P.border}`,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 16, fontWeight: 700, color: P.text }}>
            <ResIcon res={resKey} size={22} />
            {t('res.' + resKey)} {t('res.sources')}
          </div>
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: P.textDim, fontSize: 20, cursor: 'pointer' }}>✕</button>
        </div>

        <div style={{ overflowY: 'auto', padding: '8px 12px', flex: 1, WebkitOverflowScrolling: 'touch' }}>
          {hasBoosts && (
            <div style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: P.textDim, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6, paddingLeft: 4 }}>
                {t('boost.activeTitle')}
              </div>
              {resBonusPct > 0 && (
                <ExpandableBoostBadge
                  icon="📚"
                  label={t('boost.researchBonus')}
                  value={`+${resBonusPct}%`}
                  sub={t('boost.tapToExpand')}
                  color="#7b8aff"
                  details={resBreakdown}
                  stackPct={resBonusPct}
                  defaultOpen
                  t={t}
                />
              )}
              {skinBonusPct > 0 && (
                <BoostBadge
                  icon="🎨"
                  label={t('boost.skins')}
                  value={`+${skinBonusPct}%`}
                  sub={t('boost.skinsDesc')}
                  color="#c77bff"
                />
              )}
              {permanentProductionBoost && (
                <BoostBadge
                  icon="/uploads/icon_boost_star.png"
                  label={t('boost.earlyMinter')}
                  value={`×${permanentProductionBoost.multiplier}`}
                  sub={t('boost.earlyMinterDesc')}
                  color="#e8c44a"
                />
              )}
              {productionBoost && (
                <BoostBadge
                  icon="/uploads/icon_boost_vip.png"
                  label={t('boost.vipProd')}
                  value={`×${productionBoost.multiplier}`}
                  sub={`⏳ ${formatBoostTime(productionBoost.remainingSec, t)}`}
                  color="#5aad4a"
                />
              )}
              {damagePenalty > 0 && (
                <BoostBadge
                  icon="/uploads/icon_boost_damage.png"
                  label={t('boost.damagePenalty')}
                  value={`-${damagePenalty}%`}
                  sub={t('boost.damagePenaltyDesc')}
                  color="#cc4444"
                />
              )}
              {season && typeof season.prodPct === 'number' && season.prodPct < 100 && (
                <BoostBadge
                  icon="🌦️"
                  label={t('boost.season') || trx("Сезон")}
                  value={`×${(season.prodPct / 100).toFixed(2)}`}
                  sub={t('boost.seasonDesc') || trx("Сезонный штраф к добыче (уже в цифрах)")}
                  color="#cc8844"
                />
              )}
              {rebalance?.upkeepPerHour?.[resKey] > 0 && (
                <BoostBadge
                  icon="🍽️"
                  label={t('rebalance.armyUpkeep') || 'Army upkeep'}
                  value={`-${formatNumber(rebalance.upkeepPerHour[resKey])}${t('res.perHour')}`}
                  sub={t('rebalance.upkeepDesc') || 'Troops consume resources every hour'}
                  color="#cc6644"
                />
              )}
              {rebalance?.garrisonInfo && rebalance.garrisonInfo.multiplier < 1 && rebalance.penaltyMultiplier > 0 && (
                <BoostBadge
                  icon="/uploads/icon_boost_garrison.png"
                  label={t('rebalance.garrison') || 'Garrison'}
                  value={`${Math.round(rebalance.garrisonInfo.multiplier * 100)}%`}
                  sub={`${rebalance.garrisonInfo.current}/${rebalance.garrisonInfo.required} ${t('rebalance.troopsNeeded') || 'troops needed'}`}
                  color="#ff8844"
                />
              )}
              {rebalance?.decayPerHour?.[resKey] > 0 && (
                <BoostBadge
                  icon="📉"
                  label={t('rebalance.decay') || 'Resource decay'}
                  value={`-${formatNumber(rebalance.decayPerHour[resKey])}${t('res.perHour')}`}
                  sub={t('rebalance.decayDesc') || 'Resources above 3× warehouse capacity decay over time'}
                  color="#aa4444"
                />
              )}
            </div>
          )}

          <div style={{ fontSize: 11, fontWeight: 700, color: P.textDim, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6, paddingLeft: 4 }}>
            {t('boost.buildingsTitle')}
          </div>

          {starter && (
            <div style={{ fontSize: 11, lineHeight: 1.4, color: P.textDim, padding: '0 4px', marginBottom: 8 }}>
              {t('res.starterNote')}
            </div>
          )}

          {items.length === 0 && (
            <div style={{ textAlign: 'center', padding: 20, color: P.textDim }}>{t('res.noSources')}</div>
          )}

          {items.map((item, i) => (
            <div key={i} style={{
              display: 'flex', alignItems: 'center', gap: 10,
              padding: '8px 10px', marginBottom: 6,
              background: P.bgCard, borderRadius: 10,
              border: `1px solid ${P.border}`,
              opacity: item.upgrading ? 0.5 : 1,
            }}>
              <GameIcon icon={item.icon} size={28} />
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: P.text }}>
                  {tBuildingName(item.buildingType, { name: item.buildingName }, t)}
                    {item.level > 0 && <span style={{ fontSize: 11, color: P.textDim, marginLeft: 4 }}>{t('common.level')} {item.level}</span>}
                </div>
                {item.upgrading && (
                  <div style={{ fontSize: 11, color: '#ffaa44', fontWeight: 600 }}>{t('res.upgradingPaused')}</div>
                )}
                {!item.upgrading && item.workers > 0 && (
                  <div style={{ fontSize: 11, color: P.textDim }}>👷 {item.workers} {t('res.workers')}</div>
                )}
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                {item.upgrading ? (
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#ffaa44' }}>⏸</div>
                ) : (
                  <>
                    <div style={{ fontSize: 14, fontWeight: 700, color: P.green }}>+{formatNumber(item.perMinute)}{t('res.perMin')}</div>
                    <div style={{ fontSize: 10, color: P.textDim }}>+{formatNumber(+(item.perMinute * 60).toFixed(1))}{t('res.perHour')}</div>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>

        <div style={{ padding: '10px 16px', borderTop: `1px solid ${P.border}` }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, fontWeight: 700 }}>
            <span style={{ color: P.text }}>{t('common.total')}:</span>
            <span style={{ color: total < 0 ? '#e06060' : P.green }}>{total >= 0 ? '+' : ''}{formatNumber(total)}{t('res.perMin')} ({total >= 0 ? '+' : ''}{formatNumber(+(total * 60).toFixed(1))}{t('res.perHour')})</span>
          </div>
          {hasBoosts && (
            <div style={{ fontSize: 10, color: P.textDim, textAlign: 'right', marginTop: 2 }}>{t('res.inclBoosts')}</div>
          )}
        </div>
      </div>
    </div>
  );
}

// ПЕРФ 2026-12-02: «+N» ожидающих ресурсов подписан на стор из useGame сам —
// ежесекундный тик перерисовывает только этот <span>, а не App/ResourceBar.
// Селектор возвращает целое число → React пропускает рендер, пока оно не изменится.
const NOOP_SUBSCRIBE = () => () => {};
function PendingTag({ store, resKey, fallback }) {
  const val = useSyncExternalStore(
    store ? store.subscribe : NOOP_SUBSCRIBE,
    () => Math.floor((store ? store.get()?.[resKey] : fallback?.[resKey]) || 0),
  );
  return val > 0 ? <span className="resource-bar__pending">+{formatNumber(val)}</span> : null;
}

function ResourceBar({ resources, pending, pendingStore, productionPerMinute, productionBreakdown, productionBoost, permanentProductionBoost, damagePenalty, skinBonusPct, productionBonusPct, productionBonusBreakdown, rebalance, emissionPool, season, onOverlayChange }) {
  const { t } = useT();
  const [flash, setFlash] = useState(false);
  const [popup, setPopup] = useState(null);
  const prevResRef = useRef(resources);

  // Tell App when the resource-sources popup is open so it hides the body-portaled
  // floats (Basilisk portal / Binarka banner) — they belong only on the title view.
  useEffect(() => { onOverlayChange?.(!!popup); }, [popup]);

  useEffect(() => {
    const prev = prevResRef.current;
    const changed = Object.keys(resources).some((k) => resources[k] > prev[k]);
    if (changed) {
      setFlash(true);
      const timer = setTimeout(() => setFlash(false), 600);
      return () => clearTimeout(timer);
    }
    prevResRef.current = resources;
  }, [resources]);

  const upkeepPerHour = rebalance?.upkeepPerHour || {};
  const upkeepPerMin = {};
  for (const r of RES_KEYS) upkeepPerMin[r] = (upkeepPerHour[r] || 0) / 60;
  const decayPerHourBar = rebalance?.decayPerHour || {};
  const decayPerMin = {};
  for (const r of RES_KEYS) decayPerMin[r] = (decayPerHourBar[r] || 0) / 60;


  const boostTags = [];
  if (permanentProductionBoost) boostTags.push({ icon: '/uploads/icon_boost_star.png', label: `×${permanentProductionBoost.multiplier}`, color: '#e8c44a' });
  if (productionBoost) boostTags.push({ icon: '/uploads/icon_boost_vip.png', label: `×${productionBoost.multiplier}`, color: '#5aad4a' });
  if (damagePenalty > 0) boostTags.push({ icon: '/uploads/icon_boost_damage.png', label: `-${damagePenalty}%`, color: '#cc4444' });
  if (rebalance?.garrisonInfo && rebalance.garrisonInfo.multiplier < 1 && rebalance.penaltyMultiplier > 0) {
    boostTags.push({ icon: '/uploads/icon_boost_garrison.png', label: `${Math.round(rebalance.garrisonInfo.multiplier * 100)}%`, color: '#ff8844' });
  }

  return (
    <>
      <div className={`resource-bar ${flash ? 'resource-bar--flash' : ''}`}>
        {RES_KEYS.map((key) => {
          const stored = Math.floor(resources[key]);
          const perMin = productionPerMinute[key] || 0;
          const netPerMin = +(perMin - (upkeepPerMin[key] || 0) - (decayPerMin[key] || 0)).toFixed(2);
          const isActive = stored > 0 || perMin > 0;

          return (
            <div
              key={key}
              className={`resource-bar__item ${isActive ? '' : 'resource-bar__item--dim'}`}
              onClick={() => setPopup(key)}
              title={t('res.' + key)}
              style={{ cursor: 'pointer' }}
            >
              <span className="resource-bar__icon"><ResIcon res={key} size={16} /></span>
              <div className="resource-bar__col">
                <span className="resource-bar__value">{formatNumber(stored)}</span>
                <div className="resource-bar__sub">
                  {netPerMin > 0 && <span className="resource-bar__rate">+{formatNumber(netPerMin)}{t('res.perMin')}</span>}
                  {netPerMin < 0 && <span className="resource-bar__rate" style={{ color: '#cc4444' }}>{formatNumber(netPerMin)}{t('res.perMin')}</span>}
                  {netPerMin === 0 && perMin === 0 && (productionBreakdown?.[key] || []).some(i => i.upgrading) && (
                    <span className="resource-bar__paused">⏸</span>
                  )}
                  <PendingTag store={pendingStore} resKey={key} fallback={pending} />
                </div>
              </div>
            </div>
          );
        })}
        {boostTags.length > 0 && (
          <div className="resource-bar__boosts" onClick={() => setPopup('gold')}>
            {boostTags.map((b, i) => (
              <span key={i} className="resource-bar__boost-tag" style={{ borderColor: b.color, color: b.color }}>
                <GameIcon icon={b.icon} size={14} />{b.label}
              </span>
            ))}
          </div>
        )}
      </div>

      {popup && (
        <ResourcePopup
          resKey={popup}
          breakdown={productionBreakdown}
          productionPerMinute={productionPerMinute}
          boosts={{ productionBoost, permanentProductionBoost, damagePenalty, skinBonusPct, productionBonusPct, productionBonusBreakdown }}
          rebalance={rebalance}
          emissionPool={emissionPool}
          season={season}
          onClose={() => setPopup(null)}
        />
      )}
    </>
  );
}

// ПЕРФ 2026-12-02: memo — App перерисовывается часто (тосты, панели, 10-сек тик
// курса золота); полоса ресурсов — только когда реально изменились её пропсы.
export default memo(ResourceBar);