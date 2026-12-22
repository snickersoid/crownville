import { trx } from '../i18n/tx.js';
import { useState, useEffect, useRef } from 'react';
import { formatNumber, formatTime } from '../utils';
import { getServerNow } from '../hooks/useGame';
import { ResIcon } from '../contexts/UiIconsContext';
import GameIcon from './GameIcon';
import BuildPanel from './BuildPanel';
import SpeedupDialog, { SpeedupButton } from './SpeedupDialog';
import TonConfirmDialog from './TonConfirmDialog';
import { useT } from '../i18n/index.jsx';
import { tBuildingName, tBuildingDesc, tFortressSub, tFortressSubDesc } from '../i18n/translate.js';

const SUB_ORDER = ['moat', 'spikes', 'towers', 'catapult_towers', 'logs'];

function SubUpgradeTimer({ finishAt, onComplete }) {
  const { t } = useT();
  const [remaining, setRemaining] = useState(0);
  // ПЕРФ 2026-12-02: раньше по окончании таймера POST completeFortressSub уходил
  // КАЖДУЮ секунду до прихода нового state. Теперь — один вызов на одно значение
  // finishAt; повтор не чаще раза в 10 с, если state так и не сменился (сбой сети).
  const completeRef = useRef({ finishAt: null, at: 0 });
  useEffect(() => {
    if (!finishAt) return;
    const update = () => {
      const left = Math.max(0, finishAt - getServerNow());
      setRemaining(left);
      if (left <= 0 && onComplete) {
        const c = completeRef.current;
        const now = Date.now();
        if (c.finishAt !== finishAt || now - c.at >= 10000) {
          completeRef.current = { finishAt, at: now };
          onComplete();
        }
      }
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [finishAt, onComplete]);

  if (!finishAt || remaining <= 0) return null;
  return <div className="uni-progress__timer">⏱ {formatTime(remaining, t)}</div>;
}

export default function FortressPanel({
  buildings, config, slotInfo, tons, resources, allBuildings,
  troops, fortressData, fortressSubConfig,
  onBuy, onUpgrade, onBoost, onCancelUpgrade,
  onUpgradeSub, onCompleteSub, onGarrison, onGarrisonCatapults, onBoostSub,
  onClose, onNavigateTo,
  embedded,
  inventory, itemConfig, onUseOptimalBoost, speedupTimeSec = 0,
}) {
  const { t } = useT();
  const [viewMode, setViewMode] = useState('fortress');
  const [garrisonInput, setGarrisonInput] = useState('');
  const [catGarrisonInput, setCatGarrisonInput] = useState('');
  const [showFortSpeedup, setShowFortSpeedup] = useState(false);
  const [tonConfirm, setTonConfirm] = useState(null);

  const fort = buildings?.[0];
  const hasFortress = !!fort;
  const fortLevel = fort?.level || 0;
  const fd = fort?.fortressData || {};
  const subUpgrading = fd.subUpgrading || null;

  // ПЕРФ 2026-12-02: App больше не перерисовывается каждую секунду, а окно
  // ускорения (SpeedupDialog) показывает оставшееся время из пропса — пока оно
  // открыто, тикаем локально раз в секунду, чтобы отсчёт шёл как раньше.
  const [, setSpeedupTick] = useState(0);
  const speedupTicking = showFortSpeedup && !!subUpgrading;
  useEffect(() => {
    if (!speedupTicking) return undefined;
    const id = setInterval(() => setSpeedupTick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, [speedupTicking]);

  const currentGarrison = fd.garrisonedArchers || 0;
  const currentCatGarrison = fd.garrisonedCatapults || 0;

  useEffect(() => {
    setGarrisonInput(String(currentGarrison));
  }, [currentGarrison]);

  useEffect(() => {
    setCatGarrisonInput(String(currentCatGarrison));
  }, [currentCatGarrison]);

  if (!config) return null;

  if (!hasFortress) {
    return (
      <BuildPanel
        type="fortress"
        config={config}
        buildings={buildings}
        slotInfo={slotInfo}
        tons={tons}
        resources={resources}
        allBuildings={allBuildings}
        onBuy={onBuy}
        onUpgrade={onUpgrade}
        onBoost={onBoost}
        onCancelUpgrade={onCancelUpgrade}
        onClose={onClose}
        onNavigateTo={onNavigateTo}
        inventory={inventory}
        itemConfig={itemConfig}
        onUseOptimalBoost={onUseOptimalBoost}
        speedupTimeSec={speedupTimeSec}
      />
    );
  }

  const bonusHpDef = fortLevel * 3;

  function canUpgradeSub(key) {
    if (!fortressSubConfig?.[key]) return { ok: false, reason: t('fortress.noConfig') };
    const cfg = fortressSubConfig[key];
    if (fortLevel < cfg.unlockFortressLevel) return { ok: false, reason: `${t('fortress.reqFortress')} ${cfg.unlockFortressLevel}` };
    const curLvl = fd[key] || 0;
    if (curLvl >= cfg.maxLevel) return { ok: false, reason: t('fortress.maxLvl') };
    if (curLvl + 1 > fortLevel) return { ok: false, reason: `${t('fortress.maxForLvl')} ${fortLevel}` };
    if (subUpgrading) return { ok: false, reason: t('fortress.upgradeInProgress') };
    const nextCfg = cfg.levels[curLvl + 1];
    if (!nextCfg) return { ok: false, reason: t('fortress.noData') };
    for (const r of ['gold', 'food', 'wood', 'ore']) {
      if ((resources[r] || 0) < (nextCfg.cost[r] || 0)) return { ok: false, reason: t('fortress.insuffRes') };
    }
    return { ok: true };
  }

  const towersCfg = fortressSubConfig?.towers;
  const towersLvl = fd.towers || 0;
  const towersLevelCfg = towersLvl > 0 && towersCfg ? towersCfg.levels[towersLvl] : null;
  const towerCount = towersLevelCfg?.towerCount || 0;
  const perTowerCap = towersLevelCfg?.capacityPerTower || towersLevelCfg?.capacity || 0;
  const maxGarrison = towerCount * perTowerCap;
  const availableArchers = (troops?.archers || 0);
  const maxPossible = Math.min(maxGarrison, availableArchers + currentGarrison);

  const catTowersCfg = fortressSubConfig?.catapult_towers;
  const catTowersLvl = fd.catapult_towers || 0;
  const catTowersLevelCfg = catTowersLvl > 0 && catTowersCfg ? catTowersCfg.levels[catTowersLvl] : null;
  const catTowerCount = catTowersLevelCfg?.towerCount || 0;
  const catPerTowerCap = catTowersLevelCfg?.capacityPerTower || 0;
  const maxCatGarrison = catTowerCount * catPerTowerCap;
  const availableCatapults = (troops?.catapults || 0);
  const maxCatPossible = Math.min(maxCatGarrison, availableCatapults + currentCatGarrison);

  const content = (
    <>
      <div className="resource-group__mode-tabs">
        <button className={`resource-group__mode-tab ${viewMode === 'fortress' ? 'resource-group__mode-tab--active' : ''}`} onClick={() => setViewMode('fortress')}>
          {t('fortress.tabDefense')}
        </button>
        <button className={`resource-group__mode-tab ${viewMode === 'building' ? 'resource-group__mode-tab--active' : ''}`} onClick={() => setViewMode('building')}>
          {t('fortress.tabBuilding')}
        </button>
      </div>

      {viewMode === 'building' && (
        <BuildPanel
          type="fortress"
          config={config}
          buildings={buildings}
          slotInfo={slotInfo}
          tons={tons}
          resources={resources}
          allBuildings={allBuildings}
          onBuy={onBuy}
          onUpgrade={onUpgrade}
          onBoost={onBoost}
          onCancelUpgrade={onCancelUpgrade}
          onClose={onClose}
          onNavigateTo={onNavigateTo}
          inventory={inventory}
          itemConfig={itemConfig}
          onUseOptimalBoost={onUseOptimalBoost}
          speedupTimeSec={speedupTimeSec}
        />
      )}

      {viewMode === 'fortress' && (
        <div className="fortress-content">
          {(towersLvl > 0 || catTowersLvl > 0) && (() => {
            // Surface garrison status at the top — players were missing
            // that "fortress at lvl 5" doesn't auto-fill the towers, so
            // they were defending with empty turrets.
            const archersFillPct = maxGarrison > 0 ? (currentGarrison / maxGarrison) : 1;
            const catFillPct = maxCatGarrison > 0 ? (currentCatGarrison / maxCatGarrison) : 1;
            const archersBad = maxGarrison > 0 && archersFillPct < 0.5;
            const catsBad = maxCatGarrison > 0 && catFillPct < 0.5;
            const anyBad = archersBad || catsBad;
            const archersFull = maxGarrison > 0 && currentGarrison >= maxGarrison;
            const catsFull = maxCatGarrison > 0 && currentCatGarrison >= maxCatGarrison;
            const allFull = (maxGarrison === 0 || archersFull) && (maxCatGarrison === 0 || catsFull);
            return (
              <div
                className={`fortress-garrison-status ${anyBad ? 'fortress-garrison-status--warn' : (allFull ? 'fortress-garrison-status--full' : '')}`}
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 10,
                  alignItems: 'center',
                  padding: '8px 10px',
                  borderRadius: 8,
                  marginBottom: 8,
                  fontSize: 12,
                  background: anyBad ? 'rgba(255,82,82,0.12)' : (allFull ? 'rgba(76,175,80,0.12)' : 'rgba(255,255,255,0.04)'),
                  border: `1px solid ${anyBad ? 'rgba(255,82,82,0.3)' : (allFull ? 'rgba(76,175,80,0.3)' : 'rgba(255,255,255,0.08)')}`,
                  color: anyBad ? '#ff8a80' : (allFull ? '#a5d6a7' : '#ccc'),
                }}
              >
                <span>{t('fortress.garrisonStatus') || trx("Гарнизон:")}</span>
                {maxGarrison > 0 && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <GameIcon icon="/uploads/icon_troop_archers.png" size={14} />
                    <strong>{currentGarrison}</strong>/{maxGarrison}
                  </span>
                )}
                {maxCatGarrison > 0 && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <GameIcon icon="/uploads/icon_troop_catapults.png" size={14} />
                    <strong>{currentCatGarrison}</strong>/{maxCatGarrison}
                  </span>
                )}
                {anyBad && (
                  <span style={{ marginLeft: 'auto', fontStyle: 'italic', fontSize: 11 }}>
                    ⚠ {t('fortress.fillAllPrompt') || trx("Заполни башни для бонуса к обороне")}
                  </span>
                )}
                {allFull && !anyBad && (
                  <span style={{ marginLeft: 'auto', fontSize: 11 }}>✓ {t('fortress.garrisonFull') || trx("Башни заполнены")}</span>
                )}
              </div>
            );
          })()}
          <div className="fortress-bonus">
            <span className="fortress-bonus__label">{t('fortress.cityBonus')}</span>
            <span className="fortress-bonus__value">+{bonusHpDef}% HP / DEF</span>
          </div>

          <div className="fortress-subs">
            {SUB_ORDER.map((key) => {
              const sCfg = fortressSubConfig?.[key];
              if (!sCfg) return null;
              const lvl = fd[key] || 0;
              const locked = fortLevel < sCfg.unlockFortressLevel;
              const check = canUpgradeSub(key);
              const nextLvl = lvl + 1;
              const nextCfg = nextLvl <= sCfg.maxLevel ? sCfg.levels[nextLvl] : null;
              const currentCfg = lvl > 0 ? sCfg.levels[lvl] : null;
              const isThisUpgrading = subUpgrading && subUpgrading.type === key;

              return (
                <div key={key} className={`fortress-sub ${locked ? 'fortress-sub--locked' : ''}`}>
                  <div className="fortress-sub__header">
                    <span className="fortress-sub__icon"><GameIcon icon={sCfg.icon} size={28} /></span>
                    <span className="fortress-sub__name">{tFortressSub(key, sCfg, t)}</span>
                    <span className="fortress-sub__level">{t('common.level')} {lvl}/{sCfg.maxLevel}</span>
                  </div>
                  <div className="fortress-sub__desc">{tFortressSubDesc(key, sCfg, t)}</div>

                  {currentCfg && (
                    <div className="fortress-sub__stats">
                      {key === 'moat' && <span>{t('fortress.slowdown')} {currentCfg.slowPct}%</span>}
                      {key === 'spikes' && <span>{t('fortress.dps')} {currentCfg.dps} | {t('fortress.slowdown')} {currentCfg.slowPct}%</span>}
                      {key === 'towers' && <span>{t('fortress.towers')} {currentCfg.towerCount || 1} | {currentCfg.capacityPerTower || currentCfg.capacity} {t('fortress.archers')} {t('fortress.each')} ({t('fortress.total')} {(currentCfg.towerCount || 1) * (currentCfg.capacityPerTower || currentCfg.capacity)}) | +{currentCfg.rangeBonusPct}% {t('fortress.range')} | +{currentCfg.dmgBonusPct}% {t('fortress.dmg')}</span>}
                      {key === 'catapult_towers' && <span>{t('fortress.towers')} {currentCfg.towerCount || 1} | {currentCfg.capacityPerTower} {t('fortress.catapults')} {t('fortress.each')} ({t('fortress.total')} {(currentCfg.towerCount || 1) * currentCfg.capacityPerTower}) | +{currentCfg.rangeBonusPct}% {t('fortress.range')} | +{currentCfg.dmgBonusPct}% {t('fortress.dmg')}</span>}
                      {key === 'logs' && <span>{t('fortress.logs')} {currentCfg.count} | {t('fortress.damage')} {currentCfg.damage} | {t('fortress.cooldown')} {currentCfg.cooldownSec}{t('common.sec')}</span>}
                    </div>
                  )}

                  {isThisUpgrading && (
                    <div className="uni-progress" style={{ margin: '8px 0' }}>
                      <div className="uni-progress__bar">
                        <div className="uni-progress__fill" style={{ width: '100%', animation: 'none', opacity: 0.6 }} />
                      </div>
                      <SubUpgradeTimer finishAt={subUpgrading.finishAt} onComplete={onCompleteSub} />
                      <button className="uni-boost-btn" onClick={() => {
                        const remaining = Math.max(0, subUpgrading.finishAt - getServerNow());
                        const boostCost = +(Math.max(1, Math.ceil(remaining / 3600)) / 100).toFixed(2);
                        setTonConfirm({
                          title: t('tonConfirm.boostTitle'),
                          desc: tFortressSub(key, t),
                          cost: boostCost,
                          action: () => onBoostSub?.(),
                        });
                      }}>{t('common.speedUpTon', { cost: +(Math.max(1, Math.ceil(Math.max(0, subUpgrading.finishAt - getServerNow()) / 3600)) / 100).toFixed(2) })}</button>
                      <SpeedupButton targetType="fortress" remainingSec={Math.max(0, subUpgrading.finishAt - getServerNow())} speedupTimeSec={speedupTimeSec} inventory={inventory} itemConfig={itemConfig} onClick={() => setShowFortSpeedup(true)} />
                      {showFortSpeedup && (
                        <SpeedupDialog targetType="fortress" targetId={key} remainingSec={Math.max(0, subUpgrading.finishAt - getServerNow())} speedupTimeSec={speedupTimeSec} inventory={inventory} itemConfig={itemConfig} onApply={onUseOptimalBoost} onClose={() => setShowFortSpeedup(false)} />
                      )}
                    </div>
                  )}

                  {key === 'towers' && towersLvl > 0 && (
                    <div className="fortress-garrison-inline">
                      <div className="fortress-garrison-inline__row">
                        <span className="fortress-garrison-inline__label"><GameIcon icon="/uploads/icon_troop_archers.png" size={16} /> {t('fortress.inTowers')} <strong>{currentGarrison}</strong> / {maxGarrison}</span>
                        <span className="fortress-garrison-inline__avail">{t('fortress.available')} {availableArchers}</span>
                      </div>
                      <div className="fortress-garrison-inline__actions">
                        <button
                          className="fortress-garrison-inline__quick"
                          onClick={() => onGarrison(maxPossible)}
                          disabled={currentGarrison >= maxPossible}
                          style={(maxGarrison > 0 && currentGarrison < maxGarrison / 2) ? {
                            boxShadow: '0 0 0 2px rgba(76,175,80,0.55)',
                            background: 'rgba(76,175,80,0.18)',
                            fontWeight: 700,
                          } : undefined}
                        >{t('fortress.fillAll')}</button>
                        <button className="fortress-garrison-inline__quick fortress-garrison-inline__quick--remove" onClick={() => onGarrison(0)} disabled={currentGarrison === 0}>{t('fortress.removeAll')}</button>
                      </div>
                      <div className="fortress-garrison-inline__manual">
                        <input type="number" inputMode="numeric" min={0} max={maxPossible} value={garrisonInput} onChange={(e) => setGarrisonInput(e.target.value)} className="fortress-garrison__input" />
                        <button className="fortress-garrison__btn" onClick={() => onGarrison(Number(garrisonInput))} disabled={Number(garrisonInput) === currentGarrison}>{t('common.apply')}</button>
                      </div>
                    </div>
                  )}

                  {key === 'catapult_towers' && catTowersLvl > 0 && (
                    <div className="fortress-garrison-inline">
                      <div className="fortress-garrison-inline__row">
                        <span className="fortress-garrison-inline__label"><GameIcon icon="/uploads/icon_troop_catapults.png" size={16} /> {t('fortress.inTowers')} <strong>{currentCatGarrison}</strong> / {maxCatGarrison}</span>
                        <span className="fortress-garrison-inline__avail">{t('fortress.available')} {availableCatapults}</span>
                      </div>
                      <div className="fortress-garrison-inline__actions">
                        <button
                          className="fortress-garrison-inline__quick"
                          onClick={() => onGarrisonCatapults(maxCatPossible)}
                          disabled={currentCatGarrison >= maxCatPossible}
                          style={(maxCatGarrison > 0 && currentCatGarrison < maxCatGarrison / 2) ? {
                            boxShadow: '0 0 0 2px rgba(76,175,80,0.55)',
                            background: 'rgba(76,175,80,0.18)',
                            fontWeight: 700,
                          } : undefined}
                        >{t('fortress.fillAll')}</button>
                        <button className="fortress-garrison-inline__quick fortress-garrison-inline__quick--remove" onClick={() => onGarrisonCatapults(0)} disabled={currentCatGarrison === 0}>{t('fortress.removeAll')}</button>
                      </div>
                      <div className="fortress-garrison-inline__manual">
                        <input type="number" inputMode="numeric" min={0} max={maxCatPossible} value={catGarrisonInput} onChange={(e) => setCatGarrisonInput(e.target.value)} className="fortress-garrison__input" />
                        <button className="fortress-garrison__btn" onClick={() => onGarrisonCatapults(Number(catGarrisonInput))} disabled={Number(catGarrisonInput) === currentCatGarrison}>{t('common.apply')}</button>
                      </div>
                    </div>
                  )}

                  {locked && (
                    <div className="fortress-sub__lock">{t('fortress.lockedReq')} {sCfg.unlockFortressLevel}</div>
                  )}

                  {!locked && nextCfg && !isThisUpgrading && (
                    <div className="fortress-sub__upgrade">
                      <div className="fortress-sub__cost">
                        {['gold', 'food', 'wood', 'ore'].map((r) => nextCfg.cost[r] > 0 && (
                          <span key={r} className={(resources[r] || 0) < nextCfg.cost[r] ? 'text-red' : ''}>
                            <ResIcon res={r} size={14} />{formatNumber(nextCfg.cost[r])}
                          </span>
                        ))}
                        <span className="fortress-sub__time">⏱ {formatTime(nextCfg.timeSec, t)}</span>
                      </div>
                      <button
                        className={`uni-upgrade-btn ${check.ok ? '' : 'uni-upgrade-btn--disabled'}`}
                        disabled={!check.ok}
                        onClick={() => onUpgradeSub(key)}
                        title={check.ok ? '' : check.reason}
                      >
                        {check.ok ? `${t('fortress.upgradeBtn')} ${nextLvl}` : check.reason}
                      </button>
                    </div>
                  )}

                  {!locked && lvl >= sCfg.maxLevel && (
                    <div className="fortress-sub__maxed">{t('fortress.maxLevel')}</div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );

  const confirmDialog = tonConfirm && (
    <TonConfirmDialog
      title={tonConfirm.title}
      description={tonConfirm.desc}
      tonCost={tonConfirm.cost}
      currentTons={tons}
      onConfirm={() => { tonConfirm.action(); setTonConfirm(null); }}
      onCancel={() => setTonConfirm(null)}
    />
  );

  if (embedded) {
    return <>{content}{confirmDialog}</>;
  }

  return (
    <div className="build-panel fortress-panel">
      <div className="build-panel__header">
        <button className="build-panel__close" onClick={onClose}>×</button>
        <span className="build-panel__icon"><GameIcon icon={config.icon} size={28} /></span>
        <span className="build-panel__title">
          {fort.iconLabel || tBuildingName('fortress', config, t)} ({t('common.level')} {fortLevel})
        </span>
      </div>
      {content}
      {confirmDialog}
    </div>
  );
}
