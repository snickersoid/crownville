import { useState } from 'react';
import GameIcon from './GameIcon';
import { ResIcon } from '../contexts/UiIconsContext';
import SpeedupDialog, { SpeedupButton } from './SpeedupDialog';
import TonConfirmDialog from './TonConfirmDialog';
import { useT } from '../i18n/index.jsx';

function formatK(n) {
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
  return String(n);
}

export default function CityStatsDetail({ buildings, cityCurrentHp, cityMaxHp, cityDefense, damageReduction, damagePenalty, repairCost, repairing, repairRemaining, onRepair, onRepairBoost, onClose, resources, inventory, itemConfig, onUseOptimalBoost, speedupTimeSec = 0, tons }) {
  const { t } = useT();
  const [showSpeedup, setShowSpeedup] = useState(false);
  const [tonConfirm, setTonConfirm] = useState(null);

  const hpBuildings = (buildings || [])
    .filter((b) => (b.maxHp || 0) > 0)
    .sort((a, b) => (b.maxHp || 0) - (a.maxHp || 0));

  const defBuildings = (buildings || [])
    .filter((b) => (b.defense || 0) > 0)
    .sort((a, b) => (b.defense || 0) - (a.defense || 0));

  const regenPerHour = cityMaxHp > 0 ? Math.round(cityMaxHp * 0.01) : 0;
  const hpPct = cityMaxHp > 0 ? Math.round(cityCurrentHp / cityMaxHp * 100) : 100;
  const damaged = cityMaxHp > 0 && cityCurrentHp < cityMaxHp;
  const isRepairing = !!(repairing && repairing.finishAt);

  return (
    <div className="city-stats-overlay" onClick={onClose}>
      <div className="city-stats-panel" onClick={(e) => e.stopPropagation()}>
        <button className="city-stats-panel__close" onClick={onClose}>&#x2715;</button>
        <h3 className="city-stats-panel__title">&#x1F3F0; {t('city.stats')}</h3>

        <div className="city-stats-panel__section">
          <div className="city-stats-panel__section-title">&#x2764;&#xFE0F; {t('city.hp')}</div>
          <div className="city-stats-panel__summary">
            <span className="city-stats-panel__total">{formatK(cityCurrentHp)} / {formatK(cityMaxHp)}</span>
            <span className="city-stats-panel__regen">+{regenPerHour}/{t('common.hour')} ({t('city.autoRegen')})</span>
          </div>
          <div className="city-stats-panel__bar">
            <div
              className="city-stats-panel__bar-fill city-stats-panel__bar-fill--hp"
              style={{ width: hpPct + '%' }}
            />
          </div>

          {damaged && damagePenalty > 0 && !isRepairing && (
            <div className="city-stats-panel__penalty">
              ⚠️ {t('city.penalty')} <strong>{damagePenalty}%</strong>
            </div>
          )}

          {isRepairing && (
            <div className="city-stats-panel__repair-active">
              <div className="city-stats-panel__repair-active-text">
                🔧 {t('city.repair')} {repairRemaining > 0 ? `${Math.floor(repairRemaining / 60)}:${String(repairRemaining % 60).padStart(2, '0')}` : t('city.repairFinish')}
              </div>
              {onRepairBoost && repairRemaining > 0 && (
                <>
                  <button className="uni-boost-btn" onClick={() => {
                    const boostCost = +(Math.max(1, Math.ceil(repairRemaining / 3600)) / 100).toFixed(2);
                    setTonConfirm({ title: t('tonConfirm.boostTitle'), desc: `🔧 ${t('city.repair')}`, cost: boostCost, action: onRepairBoost });
                  }}>
                    {t('common.speedUpTon', { cost: +(Math.max(1, Math.ceil(repairRemaining / 3600)) / 100).toFixed(2) })}
                  </button>
                  <SpeedupButton targetType="construction" remainingSec={repairRemaining} speedupTimeSec={speedupTimeSec} inventory={inventory} itemConfig={itemConfig} onClick={() => setShowSpeedup(true)} />
                  {showSpeedup && (
                    <SpeedupDialog targetType="repair" targetId="city" remainingSec={repairRemaining} speedupTimeSec={speedupTimeSec} inventory={inventory} itemConfig={itemConfig} onApply={onUseOptimalBoost} onClose={() => setShowSpeedup(false)} />
                  )}
                </>
              )}
            </div>
          )}

          {!isRepairing && damaged && repairCost && (() => {
            const res = resources || {};
            const canAfford = ['gold', 'food', 'wood', 'ore'].every(r => (res[r] || 0) >= (repairCost[r] || 0));
            return (
              <>
                <button
                  className={`uni-upgrade-btn ${!canAfford ? 'uni-upgrade-btn--disabled' : ''}`}
                  onClick={canAfford && onRepair ? onRepair : undefined}
                >
                  🔧 {t('city.repairAll')} —{' '}
                  {['gold', 'food', 'wood', 'ore'].filter(r => repairCost[r] > 0).map(r => (
                    <span key={r} style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: (res[r] || 0) < repairCost[r] ? '#ff6655' : 'inherit' }}>
                      <ResIcon res={r} size={14} /> {formatK(repairCost[r])}
                    </span>
                  ))}
                </button>
                {!canAfford && (
                  <div style={{ fontSize: 11, color: '#ff8866', textAlign: 'center', marginTop: 4 }}>
                    {t('city.repairInsuff')}
                  </div>
                )}
              </>
            );
          })()}

          <div className="city-stats-panel__breakdown">
            {hpBuildings.map((b) => {
              const cur = b.currentHp || 0;
              const pct = b.maxHp > 0 ? Math.round(cur / b.maxHp * 100) : 100;
              const isDmg = cur < (b.maxHp || 0);
              return (
                <div key={b.id} className={'city-stats-panel__row' + (isDmg ? ' city-stats-panel__row--damaged' : '')}>
                  <span className="city-stats-panel__row-icon"><GameIcon icon={b.icon} size={24} /></span>
                  <span className="city-stats-panel__row-name">{t('bld.' + b.type)} {t('common.level')}{b.level}</span>
                  <div className="city-stats-panel__row-bar-wrap">
                    <div className="city-stats-panel__row-bar">
                      <div
                        className={'city-stats-panel__row-fill city-stats-panel__row-fill--hp' + (isDmg ? ' city-stats-panel__row-fill--low' : '')}
                        style={{ width: pct + '%' }}
                      />
                    </div>
                  </div>
                  <span className="city-stats-panel__row-val">{formatK(cur)}/{formatK(b.maxHp)}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="city-stats-panel__section">
          <div className="city-stats-panel__section-title">&#x1F6E1;&#xFE0F; {t('city.def')}</div>
          <div className="city-stats-panel__summary">
            <span className="city-stats-panel__total">DEF: {cityDefense}</span>
            <span className="city-stats-panel__reduction">{t('city.defReduce')} {damageReduction}%</span>
          </div>
          <div className="city-stats-panel__formula">
            {t('city.defFormula')}
          </div>
          <div className="city-stats-panel__breakdown">
            {defBuildings.map((b) => (
              <div key={b.id} className="city-stats-panel__row">
                <span className="city-stats-panel__row-icon"><GameIcon icon={b.icon} size={24} /></span>
                <span className="city-stats-panel__row-name">{t('bld.' + b.type)} {t('common.level')}{b.level}</span>
                <span className="city-stats-panel__row-def">+{b.defense} DEF</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {tonConfirm && (
        <TonConfirmDialog
          title={tonConfirm.title}
          description={tonConfirm.desc}
          tonCost={tonConfirm.cost}
          currentTons={tons || 0}
          onConfirm={() => { tonConfirm.action(); setTonConfirm(null); }}
          onCancel={() => setTonConfirm(null)}
        />
      )}
    </div>
  );
}
