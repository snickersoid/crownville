import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { formatNumber, formatTime } from '../utils';
import { isTitleBuilding, toggleTitleBuilding, getTitleBuildings, MAX_TITLE_BUILDINGS } from '../utils/titleBuilding';
import { openCrownMiner } from '../utils/crownMiner';
import { getServerNow } from '../hooks/useGame';
import GameIcon from './GameIcon';
import { useUiIcons, getResIcons, ResIcon, UiIcon } from '../contexts/UiIconsContext';
import SpeedupDialog, { SpeedupButton } from './SpeedupDialog';
import TonConfirmDialog from './TonConfirmDialog';
import CraftingPanel from './CraftingPanel';
import GoldenEggLab from './GoldenEggLab';
import { useT } from '../i18n/index.jsx';
import { tBuildingName, tBuildingDesc, tTroopName } from '../i18n/translate.js';

const NAV_ICON_MAP = {
  townhall: 'nav_townhall', hut: 'nav_hut', market: 'nav_market',
  mill: 'nav_mill', sawmill: 'nav_sawmill', mine: 'nav_mine',
  warehouse: 'nav_warehouse', forge: 'nav_forge', laboratory: 'nav_lab',
  herohouse: 'nav_hero', fortress: 'nav_fortress',
  infantry: 'nav_infantry', archers: 'nav_archers', cavalry: 'nav_cavalry', catapults: 'nav_catapults',
};

const TYPE_BLD_KEY = {
  hut: 'hut', townhall: 'townhall', sawmill: 'sawmill', mill: 'mill',
  mine: 'mine', market: 'market', warehouse: 'warehouse',
  infantry: 'barracks_infantry', archers: 'barracks_archers', cavalry: 'barracks_cavalry', catapults: 'barracks_catapults',
  forge: 'forge', laboratory: 'lab', herohouse: 'heroHouse', fortress: 'fortress',
};

function formatProd(value, mode, t) {
  if (mode === 'hourly') {
    const perHour = value * 60;
    return `${formatNumber(perHour)}${t?.('res.perHour') ?? '/h'}`;
  }
  return `${formatNumber(value)}${t?.('res.perMin') ?? '/m'}`;
}

const MILITARY_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];


export default function BuildPanel({
  type, config, buildings, slotInfo, tons, resources, allBuildings,
  availableWorkers, onBuy, onUpgrade, onBoost, onCancelUpgrade, onSetWorkers, onClose, onNavigateTo,
  troops, training, troopConfig, onTrain, onTrainBoost,
  inventory, itemConfig, onUseOptimalBoost, speedupTimeSec = 0,
  rebalance, onReload, emissionPool, autoTrain, onSetAutoTrainType, onToggleAutoTrain, onBuyAutoTrain,
  autoExpandType = null, autoExpandSig = 0, goldPerTon,
}) {
  const [buyFreeMode, setBuyFreeMode] = useState(false);
  const [tonConfirm, setTonConfirm] = useState(null);
  const { t } = useT();
  const isCraftingBuilding = type === 'forge' || type === 'laboratory';
  // HydraNFT crafting slots unlock only once the building reaches level 5
  // (Oleg 2026-08-09). Below that, show a hint instead of the forge.
  const HYDRA_MIN_LEVEL = 5;
  const craftBuildingLevel = (buildings && buildings.length)
    ? Math.max(...buildings.map((b) => b.level || 1))
    : 0;
  const hydraUnlocked = craftBuildingLevel >= HYDRA_MIN_LEVEL;

  if (!config || !type) return null;

  const info = slotInfo[type];

  let buyBlocked = false;
  let buyBlockedReq = null;
  if (info && info.buildRequirements) {
    for (const req of info.buildRequirements) {
      const matching = (allBuildings || []).filter((b) => b.type === req.type);
      const best = matching.reduce((max, b) => Math.max(max, b.level || 1), 0);
      if (best < req.minLevel) {
        buyBlocked = true;
        buyBlockedReq = req;
        break;
      }
    }
  }

  const uiIcons = useUiIcons();
  const headerIcon = uiIcons[NAV_ICON_MAP[type]] || config.icon;

  const tonCost = info?.nextCost ?? Infinity;
  const resCost = info?.nextResourceCost;
  const isBuildFree = tonCost === 0;

  const canBuyTon = !buyBlocked && tons >= tonCost;
  const canBuyRes = !buyBlocked && resCost && Object.entries(resCost).every(([r, amt]) => amt <= 0 || (resources?.[r] || 0) >= amt);
  const canBuy = info && !info.full && !buyBlocked && (isBuildFree || (buyFreeMode ? canBuyRes : canBuyTon));
  const hasResourceOption = resCost && Object.values(resCost).some(v => v > 0);

  const isResourceBuilding = config.workerBuilding;
  const isTownhall = type === 'townhall';
  const isMilitary = MILITARY_TYPES.includes(type);
  const productionMode = (isResourceBuilding || isTownhall) ? 'hourly' : 'minute';
  const hasProduction = Object.values(config.production).some((v) => v > 0);
  const showBaseProduction = isTownhall;

  return (
    <div className="build-panel">
      {/* For military barracks the whole header is hidden (Oleg 2026-08-10):
         the building name/desc show in the inline box beside the compact card
         below, and Oleg asked to drop the ✕ close + (i) info buttons entirely
         and pull the panel up tight under the troop-type tabs. Non-military
         buildings keep the normal header with title/icon/close/info. */}
      {!isMilitary && (
        <div className="build-panel__header">
          <span className="build-panel__header-icon"><GameIcon icon={headerIcon} size={48} /></span>
          <div className="build-panel__header-info">
            <h3 className="build-panel__title">{tBuildingName(type, config, t)}</h3>
            <p className="build-panel__desc">{tBuildingDesc(type, config, t)}</p>
            {isResourceBuilding && (
              <p className="build-panel__worker-hint"><UiIcon id="stat_population" size={18} /> {t('build.freeWorkers')} {availableWorkers ?? 0}</p>
            )}
          </div>
          <button className="build-panel__close" onClick={onClose}>✕</button>
        </div>
      )}

      {hasProduction && !isResourceBuilding && (
        <div className="build-panel__production">
          {/* Ратуша даёт все 4 ресурса поровну по реальной формуле (level²×8/100);
             показываем фактическую добычу/час, а не «сырой» конфиг per-min. */}
          {isTownhall && buildings[0]?.realProdPerHour != null ? (
            ['gold', 'food', 'ore', 'wood'].map((res) => (
              <span key={res}><ResIcon res={res} size={14} /> {formatNumber(buildings[0].realProdPerHour)}{t('res.perHour')}</span>
            ))
          ) : (
            <>
              {config.production.gold > 0 && <span><ResIcon res="gold" size={14} /> {config.production.gold}{t('res.perMin')}</span>}
              {config.production.food > 0 && <span><ResIcon res="food" size={14} /> {config.production.food}{t('res.perMin')}</span>}
              {config.production.ore > 0 && <span><ResIcon res="ore" size={14} /> {config.production.ore}{t('res.perMin')}</span>}
              {config.production.wood > 0 && <span><ResIcon res="wood" size={14} /> {config.production.wood}{t('res.perMin')}</span>}
            </>
          )}
          <span className="build-panel__production-note">{t('build.basePerBld')}</span>
        </div>
      )}

      {hasProduction && isResourceBuilding && (
        <div className="build-panel__production">
          {Object.entries(config.production).map(([res, val]) =>
            val > 0 ? (
              <span key={res} className="build-panel__production-res">
                <ResIcon res={res} size={14} /> {t('build.baseWorkerProd', { val: buildings[0]?.realBaseProdPerHour != null ? formatNumber(buildings[0].realBaseProdPerHour) : val })}
              </span>
            ) : null
          )}
          {buildings.length > 0 && buildings[0].realWorkerProdPerHour != null && (
            <span className="build-panel__production-note">{t('build.perWorker', { val: formatNumber(buildings[0].realWorkerProdPerHour) })}</span>
          )}
        </div>
      )}

      {showBaseProduction && (() => {
        const th = buildings[0];
        const bonusPct = th?.townhallBonusPct || ((th?.level || 1) * 10);
        return (
          <div className="build-panel__production">
            <span>{t('build.allResLvl')}</span>
            <span className="build-panel__production-note">{t('build.bonusAllBld', { pct: bonusPct })}</span>
          </div>
        );
      })()}

      {/* For non-military buildings the "available speed-up" line sits full-width
         above the slots. For barracks (military) it's moved INTO the empty space
         next to the compact building card so the screen is shorter and doesn't
         scroll (Oleg 2026-08-10) — see the inline block inside build-panel__slots. */}
      {buildings.length > 0 && !isMilitary && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 12px', margin: '2px 0 10px', borderRadius: 8, background: 'rgba(120,150,220,0.12)', border: '1px solid rgba(120,150,220,0.3)', fontSize: 13 }}>
          <span style={{ opacity: 0.85 }}>{t('bldx.speedupAvail')}</span>
          <b style={{ fontVariantNumeric: 'tabular-nums' }}>{speedupTimeSec > 0 ? formatTime(speedupTimeSec, t) : '—'}</b>
        </div>
      )}

      <div className="build-panel__slots ui-jitter-build">
        {buildings.map((b, i) => (
          <BuildingSlotCard
            key={b.id}
            building={b}
            autoExpandSig={i === 0 && autoExpandType === type ? autoExpandSig : 0}
            tons={tons}
            resources={resources}
            allBuildings={allBuildings}
            availableWorkers={availableWorkers}
            onUpgrade={onUpgrade}
            onBoost={onBoost}
            onCancelUpgrade={onCancelUpgrade}
            onSetWorkers={onSetWorkers}
            onNavigateTo={onNavigateTo}
            inventory={inventory}
            itemConfig={itemConfig}
            onUseOptimalBoost={onUseOptimalBoost}
            speedupTimeSec={speedupTimeSec}
            emissionPool={emissionPool}
            goldPerTon={goldPerTon}
          />
        ))}

        {isMilitary && buildings.length > 0 && (
          <div style={{ flex: '1 1 120px', minWidth: 120, display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderRadius: 14, background: 'rgba(120,150,220,0.12)', border: '1px solid rgba(120,150,220,0.3)' }}>
            <span style={{ flexShrink: 0, display: 'flex' }}><GameIcon icon={headerIcon} size={40} /></span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
              <b style={{ fontSize: 15, color: '#f4c542', lineHeight: 1.15 }}>{tBuildingName(type, config, t)}</b>
              <span style={{ fontSize: 12, opacity: 0.85, lineHeight: 1.15 }}>{tBuildingDesc(type, config, t)}</span>
            </div>
          </div>
        )}

        {!info.full && (
          <div className="build-panel__slot-buy-wrapper">
            {!isBuildFree && hasResourceOption && (
              <div className="build-panel__mode-tabs" onClick={(e) => e.stopPropagation()}>
                <button
                  className={`build-panel__mode-tab ${!buyFreeMode ? 'build-panel__mode-tab--active' : ''}`}
                  onClick={() => setBuyFreeMode(false)}
                >
                  <UiIcon id="currency_ton" size={14} /> {t('build.forTon')}
                </button>
                <button
                  className={`build-panel__mode-tab ${buyFreeMode ? 'build-panel__mode-tab--active' : ''}`}
                  onClick={() => setBuyFreeMode(true)}
                >
                  {t('build.forRes')}
                </button>
              </div>
            )}

            {!isBuildFree && buyFreeMode && resCost && (
              <div className="build-panel__upgrade-costs" style={{ marginBottom: 6 }}>
                {Object.entries(resCost).map(([r, amount]) =>
                  amount > 0 ? (
                    <span key={r} className={`build-panel__upgrade-cost ${(resources?.[r] || 0) < amount ? 'build-panel__upgrade-cost--lacking' : ''}`}>
                      <ResIcon res={r} size={18} />{formatNumber(amount)}
                    </span>
                  ) : null,
                )}
              </div>
            )}

            <button
              className={`build-panel__slot build-panel__slot--add ${canBuy ? 'build-panel__slot--affordable' : ''} ${!buyBlocked && !isBuildFree && !buyFreeMode ? 'build-panel__slot--ton-action' : ''}`}
              onClick={() => {
                if (isBuildFree) {
                  if (canBuy) onBuy(type, false);
                } else if (buyFreeMode) {
                  if (canBuy) onBuy(type, true);
                } else {
                  setTonConfirm({
                    title: t('tonConfirm.buyTitle'),
                    desc: tBuildingName(type, config, t),
                    cost: tonCost,
                    action: () => onBuy(type, false),
                  });
                }
              }}
            >
              <span className="build-panel__slot-icon">➕</span>
              <span className="build-panel__slot-cost">
                {isBuildFree ? t('build.freeBuild') : buyFreeMode ? t('build.buildForRes') : <><UiIcon id="currency_ton" size={14} /> {tonCost}</>}
              </span>
            </button>
            {!canBuy && !buyBlocked && !isBuildFree && buyFreeMode && (
              <div className="build-panel__buy-blocked" style={{ color: '#ff8866' }}>
                {t('build.insuffRes')}
              </div>
            )}
            {buyBlocked && buyBlockedReq && (
              <div className="build-panel__buy-blocked">
                {t('build.requires')}{' '}
                <span
                  className="build-panel__dep-link"
                  onClick={() => onNavigateTo && onNavigateTo(buyBlockedReq.type)}
                >
                  {t('bld.' + (TYPE_BLD_KEY[buyBlockedReq.type] || buyBlockedReq.type))} {t('common.level')}{buyBlockedReq.minLevel} ›
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* New single-plate auto-training under the ур.5 building card (Oleg
         2026-08-10): one button — army auto-training for 0.2 GRAM. Replaces the
         old dual-tier "Авто-тренировка ▾" banner and the per-type toggle. */}
      {isMilitary && buildings.length > 0 && onBuyAutoTrain && (
        <AutoTrainPlate
          type={type}
          autoTrain={autoTrain}
          tons={tons}
          onBuy={onBuyAutoTrain}
          onToggle={onToggleAutoTrain}
          onSetType={onSetAutoTrainType}
        />
      )}

      {/* "Построено: X / Y" line hidden for military barracks (Oleg 2026-08-10):
         he asked to drop it from the training screen. Other buildings keep it. */}
      {!isMilitary && (
        <p className="build-panel__count">{t('build.built')} {info.count} / {info.maxSlots}</p>
      )}

      {/* Лаборатория: вместо дубля крафта HydraNFT — переработка яиц в Золотые (Дрон 2026-10-16). */}
      {type === 'laboratory' && buildings.length > 0 && (
        <GoldenEggLab onReload={onReload} />
      )}

      {type === 'forge' && buildings.length > 0 && (
        hydraUnlocked ? (
          // Render the crafting UI inline, not as a modal. Telegram WebView
          // traps fixed-position modals inside transform/overflow parents,
          // which collapsed the modal into a tiny sub-scroll area where
          // testers could not even tap the Craft button (2026-04-23 report).
          // Placed BELOW the building card so the building sits above the
          // HydraNFT slots (Oleg 2026-08-09).
          <CraftingPanel
            inline
            tab={type === 'laboratory' ? 'lab' : 'forge'}
            inventory={inventory || {}}
            resources={resources || {}}
            onReload={onReload}
            onOpenHeroes={onNavigateTo ? () => onNavigateTo('herohouse') : null}
          />
        ) : (
          <div className="hydra-locked-note">
            {t('crafting.hydra.needLevel', {
              defaultValue: `Крафт HydraNFT откроется на уровне ${HYDRA_MIN_LEVEL} этого здания.`,
              level: HYDRA_MIN_LEVEL,
            })}
          </div>
        )
      )}

      {MILITARY_TYPES.includes(type) && buildings.length > 0 && (
        <TrainingSection
          type={type}
          troops={troops}
          training={training}
          troopConfig={troopConfig}
          onTrain={onTrain}
          onTrainBoost={onTrainBoost}
          resources={resources}
          tons={tons}
          inventory={inventory}
          itemConfig={itemConfig}
          onUseOptimalBoost={onUseOptimalBoost}
          speedupTimeSec={speedupTimeSec}
          rebalance={rebalance}
          autoTrain={autoTrain}
          onSetAutoTrainType={onSetAutoTrainType}
          onToggleAutoTrain={onToggleAutoTrain}
        />
      )}

      {tonConfirm && (
        <TonConfirmDialog
          title={tonConfirm.title}
          description={tonConfirm.desc}
          tonCost={tonConfirm.cost}
          currentTons={tons}
          onConfirm={() => { tonConfirm.action(); setTonConfirm(null); }}
          onCancel={() => setTonConfirm(null)}
        />
      )}
    </div>
  );
}

// Single auto-training plate shown right under the barracks card (Oleg
// 2026-08-10). One 0.2-GRAM button buys 24h army auto-training; while active it
// shows the remaining time and a pause/resume control. Replaces the old
// AutoTrainBanner + per-type toggle.
function AutoTrainPlate({ type, autoTrain, tons, onBuy, onToggle, onSetType }) {
  const { t } = useT();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!autoTrain) return null;

  const active = !!autoTrain.active;
  const paused = !!autoTrain.paused;
  const price = autoTrain.priceTonOffline ?? 0.05;
  const remainingSec = autoTrain.remainingSec ?? 0;

  // Per-type on/off toggle (Oleg 2026-08-10): replaces the word "армии" in the
  // title. Each troop type has its own switch, so the player picks exactly which
  // troops the paid auto-training builds. Defaults to ON when unset.
  const typeOn = autoTrain.types ? autoTrain.types[type] !== false : true;

  const fmt = (sec) => {
    if (sec <= 0) return t('bldx.zeroMin');
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return h > 0 ? t('bldx.hmShort', { h, m }) : t('bldx.mShort', { m });
  };

  const run = async (fn) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); } finally { setBusy(false); }
  };

  const TypeToggle = (
    <span
      role="switch"
      aria-checked={typeOn}
      title={typeOn ? t('bldx.autoTypeOnTitle') : t('bldx.autoTypeOffTitle')}
      onClick={(e) => {
        e.stopPropagation();
        if (!busy && onSetType) run(() => onSetType(type, !typeOn));
      }}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0,
        cursor: busy ? 'default' : 'pointer', userSelect: 'none',
      }}
    >
      <b style={{ color: typeOn ? '#4caf50' : 'var(--text-dim,#999)', fontSize: 12 }}>
        {typeOn ? t('bldx.on') : t('bldx.off')}
      </b>
      <span
        style={{
          position: 'relative', flex: '0 0 auto',
          width: 40, height: 22, borderRadius: 999,
          background: typeOn ? '#4caf50' : 'rgba(140,140,140,.45)',
          transition: 'background .2s ease',
          boxShadow: 'inset 0 0 0 1px rgba(0,0,0,.15)',
        }}
      >
        <span
          style={{
            position: 'absolute', top: 2, left: typeOn ? 20 : 2,
            width: 18, height: 18, borderRadius: '50%', background: '#fff',
            transition: 'left .2s ease',
            boxShadow: '0 1px 3px rgba(0,0,0,.35)',
          }}
        />
      </span>
    </span>
  );

  return (
    <div
      className="ui-jitter-train"
      style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
        width: '100%', margin: '4px 0 8px', padding: '9px 12px', borderRadius: 12,
        border: `1px solid ${active && !paused ? 'rgba(76,175,80,.5)' : 'rgba(120,150,220,.35)'}`,
        background: active && !paused ? 'rgba(76,175,80,.14)' : 'rgba(120,150,220,.12)',
      }}
    >
      {!active ? (
        <>
          <span style={{ fontSize: 13, opacity: .9, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span>⚔ {t('autoTrain.plateTitleShort') || 'Авто-тренировка'}</span>
            {TypeToggle}
          </span>
          <button
            type="button"
            disabled={busy || (tons ?? 0) < price}
            onClick={() => setConfirm(true)}
            style={{
              flexShrink: 0, padding: '7px 14px', borderRadius: 10, border: 'none',
              cursor: (tons ?? 0) < price ? 'not-allowed' : 'pointer',
              fontSize: 14, fontWeight: 700, color: '#0b1a10',
              opacity: (busy || (tons ?? 0) < price) ? .55 : 1,
              background: 'linear-gradient(180deg,#5fd07a,#3fae5a)',
            }}
          >
            💎 {price} GRAM
          </button>
        </>
      ) : (
        <>
          <span style={{ fontSize: 13, opacity: .9, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span>
              ⚔ {paused
                ? (t('autoTrain.paused') || 'Авто-тренировка на паузе')
                : `${t('autoTrain.plateActive') || 'Авто-тренировка активна'} · ⏱ ${fmt(remainingSec)}`}
            </span>
            {TypeToggle}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => run(() => onToggle?.(!paused))}
            style={{
              flexShrink: 0, padding: '7px 14px', borderRadius: 10, cursor: 'pointer',
              fontSize: 13, fontWeight: 700,
              border: `1px solid ${paused ? 'rgba(76,175,80,.6)' : 'rgba(255,170,68,.6)'}`,
              background: paused ? 'rgba(76,175,80,.18)' : 'rgba(255,170,68,.14)',
              color: paused ? '#4caf50' : '#ffaa44',
            }}
          >
            {paused ? `▶ ${t('autoTrain.resume') || 'Возобновить'}` : `⏸ ${t('autoTrain.pause') || 'Пауза'}`}
          </button>
        </>
      )}
      {confirm && (
        <TonConfirmDialog
          title={t('autoTrain.confirmTitleOffline') || '🌙 Авто-тренировка 24ч'}
          description={t('autoTrain.confirmDescOffline') || 'Казармы тренируются сами даже когда ты не в игре — армия копится офлайн (в пределах ресурсов и капа армии).'}
          tonCost={price}
          currentTons={tons ?? 0}
          onCancel={() => setConfirm(false)}
          onConfirm={() => { setConfirm(false); run(() => onBuy?.(true)); }}
        />
      )}
    </div>
  );
}

function TrainingSection({ type, troops, training, troopConfig, onTrain, onTrainBoost, resources, tons, inventory, itemConfig, onUseOptimalBoost, speedupTimeSec = 0, rebalance, autoTrain, onSetAutoTrainType, onToggleAutoTrain }) {
  const [count, setCount] = useState(1);
  const [now, setNow] = useState(getServerNow());
  const [showSpeedup, setShowSpeedup] = useState(false);
  const [tonConfirm, setTonConfirm] = useState(null);
  const { t } = useT();
  const cfg = troopConfig?.[type];
  if (!cfg || !cfg.hasBuilding) return null;

  const tr = training?.[type];
  const isTraining = tr && tr.count > 0 && tr.finishAt;

  useEffect(() => {
    if (!isTraining) return;
    const interval = setInterval(() => setNow(getServerNow()), 1000);
    return () => clearInterval(interval);
  }, [isTraining]);

  let completedSincePoll = 0;
  let remainingCount = isTraining ? tr.count : 0;
  let unitProgress = 0;
  let remaining = 0;

  if (isTraining) {
    const totalDuration = tr.finishAt - tr.startedAt;
    const timePerUnit = totalDuration > 0 ? totalDuration / tr.count : 0;
    const elapsed = now - tr.startedAt;

    if (tr.finishAt <= now) {
      completedSincePoll = tr.count;
      remainingCount = 0;
    } else if (timePerUnit > 0) {
      completedSincePoll = Math.min(Math.floor(elapsed / timePerUnit), tr.count);
      remainingCount = tr.count - completedSincePoll;
      const intoCurrentUnit = elapsed - completedSincePoll * timePerUnit;
      unitProgress = timePerUnit > 0 ? Math.min(1, intoCurrentUnit / timePerUnit) : 0;
    }

    remaining = Math.max(0, tr.finishAt - now);
  }

  const totalBatch = isTraining ? (tr.totalCount || tr.count) : 0;
  const doneFromBatch = totalBatch - remainingCount;
  const overallProgress = totalBatch > 0 ? doneFromBatch / totalBatch : 0;
  const currentCount = (troops?.[type] || 0) + completedSincePoll;
  const maxBatch = cfg.maxBatch || 1;
  const stats = cfg.stats || {};

  const personalCap = rebalance?.personalTroopCap?.[type];
  // 2026-05-15: server now exposes explicit per-troop unitCap; fall back to
  // legacy maxBatch×20 only for safety with older state payloads.
  const barracksCap = cfg.unitCap || (maxBatch * 20);
  const effectiveCap = personalCap != null ? Math.max(barracksCap, personalCap) : barracksCap;
  const atCap = currentCount >= effectiveCap;

  const armyCap = rebalance?.armyCap;
  const armyFreeze = !!armyCap?.freezeTraining;
  const armyOvercap = !!armyCap?.overcap;
  const isPowerMode = armyCap && (armyCap.mode === 'power' || armyCap.mode === 'weighted');

  // 2026-05-23: in power-cap mode `armyCap.remaining` is in army-power
  // units, divide by this troop's pwr/unit to get headroom in actual
  // units. Used to clamp the MAX preset and the +N count input so the
  // player can't queue more than the global cap allows.
  const unitPwr = (armyCap?.unitPower?.[type]) || 1;
  const powerRoomUnits = isPowerMode
    ? Math.max(0, Math.floor((armyCap.remaining || 0) / unitPwr))
    : Infinity;

  const unitUpkeep = rebalance?.upkeepRates?.[type] || {};

  const trainCost = {};
  for (const [r, v] of Object.entries(cfg.costPerUnit || {})) {
    trainCost[r] = +(v * count).toFixed(1);
  }

  const canAfford = Object.entries(trainCost).every(
    ([r, amount]) => (resources?.[r] || 0) >= amount,
  );

  return (
    <div className="training-section ui-jitter-train">
      <div className="training-section__header">
        <span className="training-section__icon">{cfg.icon?.startsWith('/') ? <GameIcon icon={cfg.icon} size={28} /> : cfg.icon}</span>
        <span className="training-section__title">{tTroopName(type, t)}</span>
        <span className="training-section__count">{currentCount}{effectiveCap ? ` / ${effectiveCap}` : ''}</span>
      </div>

      <div className="training-section__stats">
        <span>⚔️ {t('battle.statAtk')} {stats.atk}</span>
        <span>❤️ {t('battle.statHp')} {stats.hp}</span>
        <span>🛡️ {t('battle.statDef')} {stats.def}</span>
        {Object.entries(unitUpkeep).length > 0 && (
          <span style={{ color: '#cc8844', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            🍽️
            {Object.entries(unitUpkeep).map(([r, v]) => (
              <span key={r} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                {v}<ResIcon res={r} size={13} />
              </span>
            ))}
            {t('res.perHour')}
          </span>
        )}
      </div>

      {/* Old per-type auto-train toggle + pause button removed (Oleg
         2026-08-10): auto-training is now the single 0.2-GRAM plate under the
         building card. */}

      {armyCap && (
        <div className={`army-cap-line ${armyOvercap ? 'army-cap-line--overcap' : ''}`}>
          <span className="army-cap-line__label">
            ⚔ {isPowerMode ? (t('rebalance.armyPower') || 'Army power') : (t('rebalance.armyTotal') || 'Army')}
          </span>
          <span className="army-cap-line__value">
            {formatNumber(armyCap.total)} / {formatNumber(armyCap.cap)}
            {isPowerMode ? ` ${t('rebalance.pwrUnit') || 'pwr'}` : ''}
          </span>
          {!armyOvercap && armyCap.remaining > 0 && (
            <span className="army-cap-line__remaining">
              {t('rebalance.leftToFull') || 'Left to full army'}: {formatNumber(armyCap.remaining)}{isPowerMode ? ` ${t('rebalance.pwrUnit') || 'pwr'}` : ''}
            </span>
          )}
          {armyOvercap && (
            <span className="army-cap-line__excess">
              ⚠ +{formatNumber(armyCap.excess)} {t('rebalance.overcapExcess') || 'excess'}
            </span>
          )}
          {isPowerMode && !armyOvercap && powerRoomUnits > 0 && (
            <span className="army-cap-line__hint">
              {(t('rebalance.fitsHint') || '≈{n} more {unit} fit')
                .replace('{n}', formatNumber(powerRoomUnits))
                .replace('{unit}', tTroopName(type, t))}
            </span>
          )}
        </div>
      )}
      {armyFreeze && (
        <div className="army-cap-notice">
          {t('rebalance.armyOvercapNotice') || 'Army size cap reached. Reduce the total through battles before training new troops.'}
        </div>
      )}

      {isTraining && remainingCount > 0 ? (
        <div className="uni-progress">
          <div className="uni-progress__label">{t('build.training')} {remainingCount}</div>
          <div className="uni-progress__bar">
            <div className="uni-progress__fill" style={{ width: `${unitProgress * 100}%` }} />
          </div>
          <div className="uni-progress__label">{t('build.done')} {doneFromBatch} / {totalBatch}</div>
          <div className="uni-progress__bar">
            <div className="uni-progress__fill uni-progress__fill--blue" style={{ width: `${overallProgress * 100}%` }} />
          </div>
          <div className="uni-progress__timer">⏱ {formatTime(remaining, t)}</div>
          <button className="uni-boost-btn" onClick={() => {
            const boostCost = 0.01;
            setTonConfirm({
              title: t('tonConfirm.boostTitle'),
              desc: tTroopName(type, t),
              cost: boostCost,
              action: () => onTrainBoost?.(type),
            });
          }}>
            {t('common.speedUpTon', { cost: 0.01 })}
          </button>
          <button
            className="uni-speedup-btn"
            disabled={speedupTimeSec <= 0}
            title={speedupTimeSec > 0 ? '' : t('bldx.noSpeedupTime')}
            onClick={() => onUseOptimalBoost?.('training', type, [])}
          >
            ⚡ {t('bldx.speedByTime')} {speedupTimeSec > 0 ? `(${formatTime(speedupTimeSec, t)})` : t('bldx.dashNone')}
          </button>
        </div>
      ) : (
        <div className="training-section__form">
          {(() => null)()}
          {/* 2026-05-23: effectiveMax = min(barracks maxBatch, per-type room
             at this barracks level, global power-cap headroom). Whichever
             constraint binds first, that's the real max the player can
             queue right now. We re-derive it for every render rather than
             memoizing because all three inputs change as the player trains. */}
          <div className="training-section__count-row">
            {(() => {
              const roomLeft = Math.max(0, effectiveCap - currentCount);
              const effMax = Math.max(1, Math.min(maxBatch, roomLeft || maxBatch, powerRoomUnits || maxBatch));
              return (
                <>
                  <button className="training-section__count-btn" onClick={() => setCount(Math.max(1, count - 5))} disabled={count <= 1}>−5</button>
                  <button className="training-section__count-btn" onClick={() => setCount(Math.max(1, count - 1))} disabled={count <= 1}>−</button>
                  <input
                    type="number"
                    inputMode="numeric"
                    className="training-section__count-input"
                    value={count}
                    min={1}
                    max={effMax}
                    onChange={(e) => {
                      const v = parseInt(e.target.value, 10);
                      if (!isNaN(v)) setCount(Math.max(1, Math.min(effMax, v)));
                    }}
                  />
                  <button className="training-section__count-btn" onClick={() => setCount(Math.min(effMax, count + 1))} disabled={count >= effMax}>+</button>
                  <button className="training-section__count-btn" onClick={() => setCount(Math.min(effMax, count + 5))} disabled={count >= effMax}>+5</button>
                </>
              );
            })()}
          </div>
          <div className="training-section__presets">
            {(() => {
              const roomLeft = Math.max(0, effectiveCap - currentCount);
              const effMax = Math.max(1, Math.min(maxBatch, roomLeft || maxBatch, powerRoomUnits || maxBatch));
              return (
                <>
                  {[5, 10, 25, 50].filter(n => n <= effMax).map(n => (
                    <button key={n} className={`training-section__preset ${count === n ? 'training-section__preset--active' : ''}`} onClick={() => setCount(n)}>{n}</button>
                  ))}
                  <button className={`training-section__preset training-section__preset--max ${count === effMax ? 'training-section__preset--active' : ''}`} onClick={() => setCount(effMax)}>{t('common.max')} ({effMax})</button>
                </>
              );
            })()}
          </div>
          <div className="training-section__costs">
            {Object.entries(trainCost).map(([r, amount]) =>
              amount > 0 ? (
                <span key={r} className={`training-section__cost ${(resources?.[r] || 0) < amount ? 'training-section__cost--lacking' : ''}`}>
                  <ResIcon res={r} size={14} /> {formatNumber(amount)}
                </span>
              ) : null,
            )}
          </div>
          <button
            className={`uni-upgrade-btn ${(canAfford && !atCap && !armyFreeze) ? '' : 'uni-upgrade-btn--disabled'}`}
            onClick={(canAfford && !atCap && !armyFreeze) ? () => onTrain?.(type, count) : undefined}
            disabled={!canAfford || atCap || armyFreeze}
          >
            {armyFreeze
              ? (t('rebalance.armyOvercapBtn') || 'Army full')
              : atCap
                ? (t('rebalance.capReached') || 'Cap reached')
                : t('build.train')}
          </button>
        </div>
      )}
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

function BuildingSlotCard({ building, tons, resources, allBuildings, availableWorkers, onUpgrade, onBoost, onCancelUpgrade, onSetWorkers, onNavigateTo, inventory, itemConfig, onUseOptimalBoost, speedupTimeSec = 0, emissionPool, autoExpandSig = 0, goldPerTon }) {
  const [expanded, setExpanded] = useState(false);
  // Клик на титульной странице по зданию → сразу раскрываем карточку
  // (задача Олега 2026-08-11). Реагируем на смену сигнала.
  useEffect(() => {
    if (autoExpandSig) setExpanded(true);
  }, [autoExpandSig]);
  const [now, setNow] = useState(getServerNow());
  const [showSpeedup, setShowSpeedup] = useState(false);
  const [freeMode, setFreeMode] = useState(false);
  const [tonConfirm, setTonConfirm] = useState(null);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [showPoolConfirm, setShowPoolConfirm] = useState(false);
  const [showPinMenu, setShowPinMenu] = useState(false);
  const longPressTimer = useRef(null);
  const longPressFired = useRef(false);
  const { t } = useT();

  // Долгое нажатие на карточку здания → плашка «показать на титульной»
  // (задача Олега 2026-08-11).
  const startLongPress = () => {
    longPressFired.current = false;
    clearTimeout(longPressTimer.current);
    longPressTimer.current = setTimeout(() => {
      longPressFired.current = true;
      setShowPinMenu(true);
      try { window.navigator?.vibrate?.(30); } catch {}
    }, 550);
  };
  const cancelLongPress = () => { clearTimeout(longPressTimer.current); };
  const isPinnedToTitle = isTitleBuilding(building.type);
  // Уже закреплено максимум 3 здания и текущее не среди них — добавить нельзя.
  const pinFull = !isPinnedToTitle && getTitleBuildings().length >= MAX_TITLE_BUILDINGS;
  const applyPin = () => {
    toggleTitleBuilding({ type: building.type, icon: building.icon });
    setShowPinMenu(false);
  };

  const isUpgrading = building.upgrading && building.upgradeFinishAt;
  const isWorkerBuilding = building.maxWorkers != null;
  const isMarket = building.type === 'market';
  // Рудник 6-го уровня — портал в бота CrownMiner (задача Олега 2026-08-31): тап по
  // картинке рудника в карточке открывает бота, долгое нажатие — закрепить на титульной.
  const isMinerPortal = building.type === 'mine' && (building.level || 0) >= 6;
  const isTownhall = building.type === 'townhall';
  const isHut = building.type === 'hut';
  const productionMode = building.productionMode || 'minute';

  useEffect(() => {
    if (!isUpgrading) return;
    const interval = setInterval(() => setNow(getServerNow()), 1000);
    return () => clearInterval(interval);
  }, [isUpgrading]);

  const remaining = isUpgrading ? Math.max(0, building.upgradeFinishAt - now) : 0;
  const totalTime = isUpgrading ? (building.upgradeFinishAt - building.upgradeStartedAt) : 0;
  const progress = totalTime > 0 ? Math.min(1, 1 - remaining / totalTime) : 0;
  // 2026-08-26 (Oleg): ускорение стройки L6 Мельницы/Рудника/Лесопилки — ФИКС 2 GRAM
  // или 5000 часов из пула (иначе ждать 48ч). Совпадает с сервером.
  const resL6 = ['mill', 'sawmill', 'mine'].includes(building.type) && (building.upgradingTo || building.level + 1) >= 6;
  const POOL_NEED_L6_SEC = 5000 * 3600;        // полный пул за все 48ч стройки
  const L6_RATIO = (48 * 3600) / POOL_NEED_L6_SEC; // сек стройки на 1 сек пула
  const resL6BoostTon = 2;
  // 2026-08-27 (Oleg, новая формула): вклад пула ПРОПОРЦИОНАЛЕН — 5000ч снимают все
  // 48ч, вкинутые N часов снимают N*48/5000 часов со стройки. Докидывать можно частями.
  const resL6PoolToFinish = resL6 && isUpgrading ? Math.ceil(remaining / L6_RATIO) : 0;
  const resL6CanContribute = speedupTimeSec > 0 && remaining > 0;

  const prod = building.production || {};
  const hasProd = Object.values(prod).some((v) => v > 0);
  const nextUpgrade = building.nextUpgrade;
  const upgTonCost = nextUpgrade?.tonCost || 0;

  let canUpgrade = false;
  let canUpgradeFree = false;
  let upgradeBlocked = null;

  let unmetDeps = [];

  if (nextUpgrade && !isUpgrading) {
    unmetDeps = (nextUpgrade.dependencies || []).filter((dep) => {
      const matching = (allBuildings || []).filter((ab) => ab.type === dep.type);
      return !matching.some((ab) => (ab.level || 1) >= dep.minLevel);
    });
    if (unmetDeps.length > 0) {
      upgradeBlocked = 'deps';
    } else {
      const resOk = Object.entries(nextUpgrade.resources || {}).every(
        ([r, amount]) => amount <= 0 || (resources?.[r] || 0) >= amount,
      );
      const tonOk = (nextUpgrade.tonCost || 0) <= 0 || tons >= nextUpgrade.tonCost;
      canUpgrade = resOk && tonOk;

      const freeResOk = Object.entries(nextUpgrade.freeResources || {}).every(
        ([r, amount]) => amount <= 0 || (resources?.[r] || 0) >= amount,
      );
      canUpgradeFree = freeResOk;
    }
  }

  

  // Barracks/troop buildings render a smaller, compact card so the whole
  // training screen fits on one phone screen without scrolling (Oleg 2026-08-10).
  const isMilitary = MILITARY_TYPES.includes(building.type);

  if (!expanded) {
    return (
      <>
      <div
        className={`build-panel__slot build-panel__slot--built ${isMilitary ? 'build-panel__slot--compact' : ''} ${isUpgrading ? 'build-panel__slot--upgrading' : ''}`}
        onClick={() => { if (longPressFired.current) { longPressFired.current = false; return; } setExpanded(true); }}
        onPointerDown={startLongPress}
        onPointerUp={cancelLongPress}
        onPointerLeave={cancelLongPress}
        onPointerCancel={cancelLongPress}
        onContextMenu={(e) => e.preventDefault()}
      >
        {isUpgrading && (
          <div className="build-panel__progress-bar">
            <div className="build-panel__progress-fill" style={{ width: `${progress * 100}%` }} />
          </div>
        )}
        {isPinnedToTitle && <span className="build-panel__slot-pin" title={t('titleBld.pinned')}>📌</span>}
        <span className="build-panel__slot-icon"><GameIcon icon={building.icon} size={isMilitary ? 38 : 56} /></span>
        <span className="build-panel__slot-level">{t('common.level')}{building.level}</span>
        {building.population != null && !isUpgrading && (
          <span className="build-panel__slot-pop"><UiIcon id="stat_population" size={16} /> {building.population}/{building.maxPopulation}</span>
        )}
        {isWorkerBuilding && !isUpgrading && (
          <span className="build-panel__slot-pop"><UiIcon id="stat_population" size={16} /> {building.workers || 0}/{building.maxWorkers}</span>
        )}
        {isUpgrading && (
          <span className="build-panel__slot-timer"><UiIcon id="ui_clock" size={12} /> {formatTime(remaining, t)}</span>
        )}
      </div>
      {showPinMenu && createPortal(
        <div className="pin-menu-overlay" onClick={() => setShowPinMenu(false)}>
          <div className="pin-menu" onClick={(e) => e.stopPropagation()}>
            <div className="pin-menu__title">{t('titleBld.title')}</div>
            <div className="pin-menu__hint">{t('titleBld.hint')}</div>
            {isPinnedToTitle ? (
              <button className="pin-menu__btn pin-menu__btn--danger" onClick={applyPin}>{t('titleBld.unpin')}</button>
            ) : pinFull ? (
              <div className="pin-menu__hint pin-menu__hint--warn">{t('titleBld.full')}</div>
            ) : (
              <button className="pin-menu__btn pin-menu__btn--primary" onClick={applyPin}>{t('titleBld.pin')}</button>
            )}
            <button className="pin-menu__btn" onClick={() => setShowPinMenu(false)}>{t('common.cancel')}</button>
          </div>
        </div>, document.body, // внутри панели окно обрезалось
      )}
      </>
    );
  }

  return (
    <div className="build-panel__card" onClick={() => setExpanded(false)}>
      <div className="build-panel__card-main" onClick={(e) => e.stopPropagation()}>
        <div
          className={`build-panel__card-icon ${isMinerPortal ? 'build-panel__card-icon--miner' : ''}`}
          {...(isMinerPortal ? {
            onClick: () => { if (longPressFired.current) { longPressFired.current = false; return; } openCrownMiner(); },
            onPointerDown: startLongPress,
            onPointerUp: cancelLongPress,
            onPointerLeave: cancelLongPress,
            onPointerCancel: cancelLongPress,
            onContextMenu: (e) => e.preventDefault(),
            title: 'CrownMiner',
          } : {})}
        >
          <GameIcon icon={building.icon} size={120} />
          {isMinerPortal && <span className="build-panel__miner-cta">CrownMiner →</span>}
          {building.maxHp > 0 && (
            <div className="build-panel__card-hp-block">
              <div className="build-panel__card-hp-row">
                <span className="build-panel__card-hp-label">❤️</span>
                <div className="build-panel__card-hp-track">
                  <div
                    className="build-panel__card-hp-fill"
                    style={{
                      width: `${Math.round((building.currentHp / building.maxHp) * 100)}%`,
                      background: (building.currentHp / building.maxHp) > 0.6 ? '#4caf50' : (building.currentHp / building.maxHp) > 0.3 ? '#ff9800' : '#f44336',
                    }}
                  />
                </div>
              </div>
              <div className="build-panel__card-hp-vals">
                <span>{building.currentHp}/{building.maxHp}</span>
              </div>
              <div className="build-panel__card-def-row">
                {t('build.prevDef')} {building.defense}
              </div>
            </div>
          )}
        </div>
        <div className="build-panel__card-info">
          <div className="build-panel__card-level">{t('common.level')}{building.level}</div>

          {/* Upgrading state */}
          {isUpgrading && (
            <div className="uni-progress">
              <div className="uni-progress__label">{t('build.upgradingTo')}{building.upgradingTo || (building.level + 1)}</div>
              <div className="uni-progress__bar">
                <div className="uni-progress__fill" style={{ width: `${progress * 100}%` }} />
              </div>
              <div className="uni-progress__timer">⏱ {formatTime(remaining, t)}</div>
              {isWorkerBuilding && (
                <div style={{ fontSize: 11, color: '#ffaa44', textAlign: 'center', marginTop: 4 }}>{t('build.paused')}</div>
              )}
              <button className="uni-boost-btn" onClick={() => {
                const boostCost = resL6 ? resL6BoostTon : +(Math.max(1, Math.ceil(remaining / 3600)) / 100).toFixed(2);
                setTonConfirm({
                  title: t('tonConfirm.boostTitle'),
                  desc: `${tBuildingName(building.type, null, t)} → ${t('common.level')}${building.upgradingTo || (building.level + 1)}`,
                  cost: boostCost,
                  action: () => onBoost?.(building.id),
                });
              }}>
                {t('common.speedUpTon', { cost: resL6 ? resL6BoostTon : +(Math.max(1, Math.ceil(remaining / 3600)) / 100).toFixed(2) })}
              </button>
              <button
                className="uni-speedup-btn"
                disabled={resL6 ? !resL6CanContribute : speedupTimeSec <= 0}
                title={resL6 ? (resL6CanContribute ? '' : t('bldx.noSpeedupTime')) : (speedupTimeSec > 0 ? '' : t('bldx.noSpeedupTime'))}
                onClick={() => onUseOptimalBoost?.('construction', building.id, [])}
              >
                {resL6
                  ? `⚡ ${t('bldx.speedL6Need', { need: formatTime(resL6PoolToFinish, t) })}${speedupTimeSec > 0 ? ` ${t('bldx.speedL6Have', { have: formatTime(speedupTimeSec, t) })}` : ''}`
                  : <>⚡ {t('bldx.speedByTime')} {speedupTimeSec > 0 ? `(${formatTime(speedupTimeSec, t)})` : t('bldx.dashNone')}</>}
              </button>
              {resL6 && (
                <div style={{ fontSize: 11, color: '#ffcc66', textAlign: 'center', marginTop: 4, lineHeight: 1.3 }}>
                  {t('bldx.speedL6Note')}
                </div>
              )}
              <button
                className="uni-cancel-btn"
                onClick={() => setShowCancelConfirm(true)}
              >
                {t('build.cancelUpgrade')}
              </button>
              {showCancelConfirm && (
                <div className="uni-confirm-overlay" onClick={() => setShowCancelConfirm(false)}>
                  <div className="uni-confirm-dialog" onClick={(e) => e.stopPropagation()}>
                    <div className="uni-confirm-dialog__title">{t('build.cancelConfirmTitle')}</div>
                    <div className="uni-confirm-dialog__desc">{t('build.cancelConfirmDesc')}</div>
                    <div className="uni-confirm-dialog__actions">
                      <button className="uni-confirm-dialog__btn uni-confirm-dialog__btn--danger" onClick={() => { setShowCancelConfirm(false); onCancelUpgrade?.(building.id); }}>
                        {t('build.cancelConfirmYes')}
                      </button>
                      <button className="uni-confirm-dialog__btn" onClick={() => setShowCancelConfirm(false)}>
                        {t('build.cancelConfirmNo')}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Normal state */}
          {!isUpgrading && (
            <>
              {/* Current stats section */}
              <div className="build-panel__card-current">
                {/* Population */}
                {building.population != null && (
                  <div className="build-panel__card-pop">
                    <span><UiIcon id="stat_population" size={18} /> {building.population} / {building.maxPopulation}</span>
                    <span className="build-panel__card-pop-rate">+{building.ratePerHour}{t('res.perHour')}</span>
                  </div>
                )}

                {/* Townhall bonus */}
                {building.townhallBonusPct != null && (
                  <div className="build-panel__card-bonus">
                    📈 {t('build.bonusAllBld', { pct: building.townhallBonusPct })}
                  </div>
                )}


                {/* Market commission */}
                {isMarket && building.commissionRate != null && (
                  <div className="build-panel__card-stat">
                    {t('build.prevCommission')} <span className="build-panel__card-stat-val">{building.commissionRate}%</span>
                  </div>
                )}

                {/* Production display */}
                {hasProd && (
                  <div className="build-panel__card-prod">
                    {Object.entries(prod).map(([res, val]) =>
                      val > 0 ? <span key={res}><ResIcon res={res} size={14} /> {formatProd(val, productionMode, t)}</span> : null,
                    )}
                    {isWorkerBuilding && building.realBaseProdPerHour != null && (
                      <span className="build-panel__prod-detail">
                        {t('build.prodDetail', { base: formatNumber(building.realBaseProdPerHour), workers: formatNumber((building.workers || 0) * (building.realWorkerProdPerHour || 0)) })}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Upgrade section */}
              {nextUpgrade && (
                <div className="build-panel__card-upgrade">
                  <div className="build-panel__card-upgrade-title">
                    {t('build.upgradeTo')}{nextUpgrade.targetLevel} <GameIcon icon={nextUpgrade.icon} size={24} />
                  </div>

                  {/* What you get after upgrade */}
                  <div className="build-panel__upgrade-preview">
                    {/* Townhall: next bonus */}
                    {isTownhall && nextUpgrade.nextBonusPct != null && (
                      <div className="build-panel__preview-item">
                        📈 {t('build.bonusAllBld', { pct: building.townhallBonusPct })} → <span className="build-panel__preview-new">{t('build.bonusAllBld', { pct: nextUpgrade.nextBonusPct })}</span>
                      </div>
                    )}

                    {isTownhall && building.realProdPerHour != null && nextUpgrade.nextRealProdPerHour != null && (
                      <div className="build-panel__preview-item">
                        ⚒️ {formatNumber(building.realProdPerHour)}{t('res.perHour')} → <span className="build-panel__preview-new">{formatNumber(nextUpgrade.nextRealProdPerHour)}{t('res.perHour')}</span> {t('build.allResLabel')}
                      </div>
                    )}

                    {/* Hut/Townhall: next population */}
                    {nextUpgrade.nextPopStats && (
                      <div className="build-panel__preview-item">
                        <UiIcon id="stat_population" size={18} /> {t('build.prevPopulation')} {building.maxPopulation} → <span className="build-panel__preview-new">{nextUpgrade.nextPopStats.maxPopulation}</span>
                        {' '}(+{nextUpgrade.nextPopStats.ratePerHour}{t('res.perHour')})
                      </div>
                    )}

                    {/* Market: next commission */}
                    {isMarket && nextUpgrade.nextCommissionRate != null && (
                      <div className="build-panel__preview-item">
                        {t('build.prevCommission')} {building.commissionRate}% → <span className="build-panel__preview-new">{nextUpgrade.nextCommissionRate}%</span>
                      </div>
                    )}

                    {/* Resource buildings: next capacity & production */}
                    {isWorkerBuilding && nextUpgrade.nextWorkerCapacity != null && (
                      <>
                        <div className="build-panel__preview-item">
                          {t('build.prevMaxWorkers')} {building.maxWorkers} → <span className="build-panel__preview-new">{nextUpgrade.nextWorkerCapacity}</span>
                        </div>
                        {building.realWorkerProdPerHour != null && nextUpgrade.nextRealWorkerProdPerHour != null && (
                          <div className="build-panel__preview-item">
                            {t('build.prevProdWorker')} {formatNumber(building.realWorkerProdPerHour)}{t('res.perHour')} → <span className="build-panel__preview-new">{formatNumber(nextUpgrade.nextRealWorkerProdPerHour)}{t('res.perHour')}</span>
                          </div>
                        )}
                        {building.realBaseProdPerHour != null && nextUpgrade.nextRealBaseProdPerHour != null && (
                          <div className="build-panel__preview-item">
                            {t('build.prevBase')} {formatNumber(building.realBaseProdPerHour)}{t('res.perHour')} → <span className="build-panel__preview-new">{formatNumber(nextUpgrade.nextRealBaseProdPerHour)}{t('res.perHour')}</span>
                          </div>
                        )}
                      </>
                    )}

                    {/* Hut: production boost (doubles each level) */}
                    {isHut && hasProd && (
                      <div className="build-panel__preview-item">
                        {t('build.prevProduction')} x{Math.pow(2, building.level - 1)} → <span className="build-panel__preview-new">x{Math.pow(2, nextUpgrade.targetLevel - 1)}</span>
                      </div>
                    )}

                    {/* HP & Defense upgrade preview */}
                    {nextUpgrade.nextMaxHp != null && (
                      <div className="build-panel__preview-item">
                        {t('build.prevHp')} {building.maxHp} → <span className="build-panel__preview-new">{nextUpgrade.nextMaxHp}</span>
                      </div>
                    )}
                    {nextUpgrade.nextDefense != null && (
                      <div className="build-panel__preview-item">
                        {t('build.prevDef')} {building.defense} → <span className="build-panel__preview-new">{nextUpgrade.nextDefense}</span>
                      </div>
                    )}
                  </div>

                  {/* Mode tabs */}
                  <div className="build-panel__mode-tabs" onClick={(e) => e.stopPropagation()}>
                    <button
                      className={`build-panel__mode-tab ${!freeMode ? 'build-panel__mode-tab--active' : ''}`}
                      onClick={() => setFreeMode(false)}
                    >
                      <UiIcon id="currency_ton" size={14} /> {t('build.forTon')}
                    </button>
                    <button
                      className={`build-panel__mode-tab ${freeMode ? 'build-panel__mode-tab--active' : ''}`}
                      onClick={() => setFreeMode(true)}
                    >
                      {t('build.freeMode')}
                    </button>
                  </div>

                  {/* Resource costs */}
                  <div className="build-panel__upgrade-costs">
                    {Object.entries(freeMode ? (nextUpgrade.freeResources || {}) : (nextUpgrade.resources || {})).map(([r, amount]) =>
                      amount > 0 ? (
                        <span key={r} className={`build-panel__upgrade-cost ${(resources?.[r] || 0) < amount ? 'build-panel__upgrade-cost--lacking' : ''}`}>
                          <ResIcon res={r} size={18} />{formatNumber(amount)}
                        </span>
                      ) : null,
                    )}
                    {!freeMode && upgTonCost > 0 && (
                      <span className={`build-panel__upgrade-cost ${tons < upgTonCost ? 'build-panel__upgrade-cost--lacking' : ''}`}>
                        <UiIcon id="currency_ton" size={18} /> {upgTonCost}
                      </span>
                    )}
                  </div>

                  <div className="build-panel__upgrade-time">
                    <UiIcon id="ui_clock" size={14} /> {formatTime(freeMode ? nextUpgrade.freeTimeSec : nextUpgrade.upgradeTimeSec, t)}
                    {freeMode && <span className="build-panel__free-badge">x{Math.round((nextUpgrade.freeTimeSec || 0) / (nextUpgrade.upgradeTimeSec || 1))}</span>}
                  </div>

                  {/* Unmet dependencies */}
                  {upgradeBlocked === 'deps' && unmetDeps.length > 0 && (
                    <div className="build-panel__dep-warning">
                      {t('build.requires')}{' '}
                      {unmetDeps.map((d, i) => (
                        <span key={i}>
                          <span
                            className="build-panel__dep-link"
                            onClick={(e) => { e.stopPropagation(); onNavigateTo && onNavigateTo(d.type); }}
                          >
                            {t('bld.' + (TYPE_BLD_KEY[d.type] || d.type))} {t('common.level')}{d.minLevel} ›
                          </span>
                        </span>
                      ))}
                    </div>
                  )}

                  <button
                    className={`uni-upgrade-btn ${upgradeBlocked === 'deps' ? 'uni-upgrade-btn--disabled' : (freeMode ? canUpgradeFree : canUpgrade) ? '' : 'uni-upgrade-btn--warn'}`}
                    onClick={upgradeBlocked !== 'deps' ? () => {
                      const runUpgrade = () => {
                        if (freeMode) {
                          if (canUpgradeFree) onUpgrade(building.id, true);
                        } else if (upgTonCost > 0) {
                          setTonConfirm({
                            title: t('tonConfirm.upgradeTitle'),
                            desc: `${tBuildingName(building.type, null, t)} → ${t('common.level')}${nextUpgrade.targetLevel}`,
                            cost: upgTonCost,
                            action: () => onUpgrade(building.id, false),
                          });
                        } else {
                          onUpgrade(building.id, false);
                        }
                      };
                      // 🏭 Пул добычи убран (Олег 2026-08-26): ратуша 3 больше НЕ
                      // переводит в пул и не роняет добычу — предупреждение не показываем.
                      const thPoolWarn = isTownhall && building.level === 2 && nextUpgrade?.targetLevel === 3
                        && emissionPool?.enabled === true;
                      if (thPoolWarn) {
                        setShowPoolConfirm(true);
                        return;
                      }
                      runUpgrade();
                    } : undefined}
                    disabled={upgradeBlocked === 'deps'}
                  >
                    {upgradeBlocked === 'deps' ? t('build.locked') : freeMode ? t('build.upgradeFree') : t('build.upgradeBtn')}
                  </button>
                </div>
              )}

              {!nextUpgrade && building.level >= (building.maxLevel || 1) && (
                <div className="build-panel__max-level">{t('build.maxLevel')}</div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Worker controls — full width below the card header */}
      {!isUpgrading && isWorkerBuilding && (
        <div className="build-panel__card-workers" onClick={(e) => e.stopPropagation()}>
          <WorkerPanel
            building={building}
            allBuildings={allBuildings}
            availableWorkers={availableWorkers}
            onSetWorkers={onSetWorkers}
          />
        </div>
      )}

      {showPoolConfirm && (
        <div className="uni-confirm-overlay" onClick={() => setShowPoolConfirm(false)}>
          <div className="uni-confirm-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="uni-confirm-dialog__title">{t('emissionPool.thUpgradePoolTitle')}</div>
            <div className="uni-confirm-dialog__desc">{t('emissionPool.thUpgradePoolDesc')}</div>
            <div className="uni-confirm-dialog__actions">
              <button
                className="uni-confirm-dialog__btn uni-confirm-dialog__btn--danger"
                onClick={() => {
                  setShowPoolConfirm(false);
                  if (freeMode) {
                    if (canUpgradeFree) onUpgrade(building.id, true);
                  } else if ((nextUpgrade?.tonCost || 0) > 0) {
                    setTonConfirm({
                      title: t('tonConfirm.upgradeTitle'),
                      desc: `${tBuildingName(building.type, null, t)} → ${t('common.level')}${nextUpgrade?.targetLevel}`,
                      cost: nextUpgrade.tonCost,
                      action: () => onUpgrade(building.id, false),
                    });
                  } else {
                    onUpgrade(building.id, false);
                  }
                }}
              >
                {t('common.confirm') || 'Confirm'}
              </button>
              <button className="uni-confirm-dialog__btn" onClick={() => setShowPoolConfirm(false)}>
                {t('common.cancel') || 'Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}

      {tonConfirm && (
        <TonConfirmDialog
          title={tonConfirm.title}
          description={tonConfirm.desc}
          tonCost={tonConfirm.cost}
          currentTons={tons}
          onConfirm={() => { tonConfirm.action(); setTonConfirm(null); }}
          onCancel={() => setTonConfirm(null)}
        />
      )}

      {/* Долгое нажатие на картинку Рудника (портал CrownMiner) → закрепить на титульной */}
      {showPinMenu && createPortal(
        <div className="pin-menu-overlay" onClick={() => setShowPinMenu(false)}>
          <div className="pin-menu" onClick={(e) => e.stopPropagation()}>
            <div className="pin-menu__title">{t('titleBld.title')}</div>
            <div className="pin-menu__hint">{t('titleBld.hint')}</div>
            {isPinnedToTitle ? (
              <button className="pin-menu__btn pin-menu__btn--danger" onClick={applyPin}>{t('titleBld.unpin')}</button>
            ) : pinFull ? (
              <div className="pin-menu__hint pin-menu__hint--warn">{t('titleBld.full')}</div>
            ) : (
              <button className="pin-menu__btn pin-menu__btn--primary" onClick={applyPin}>{t('titleBld.pin')}</button>
            )}
            <button className="pin-menu__btn" onClick={() => setShowPinMenu(false)}>{t('common.cancel')}</button>
          </div>
        </div>, document.body, // внутри панели окно обрезалось
      )}
    </div>
  );
}

const WORKER_BUILDING_RES_KEY = { market: 'gold', mill: 'food', sawmill: 'wood', mine: 'ore' };

function WorkerPanel({ building, allBuildings, availableWorkers, onSetWorkers }) {
  const uiIcons = useUiIcons();
  const ri = getResIcons(uiIcons);
  const { t } = useT();
  const currentWorkers = building.workers || 0;
  const maxWorkers = building.maxWorkers || 0;
  const available = availableWorkers ?? 0;

  const otherWorkerBuildings = (allBuildings || [])
    .filter((b) => b.maxWorkers != null && b.id !== building.id)
    .map((b) => ({
      id: b.id,
      type: b.type,
      resKey: WORKER_BUILDING_RES_KEY[b.type],
      workers: b.workers || 0,
      maxWorkers: b.maxWorkers || 0,
      level: b.level || 1,
      prodPerWorker: b.realWorkerProdPerHour != null ? b.realWorkerProdPerHour : (b.workerProductionPerHour || b.level || 1),
    }));

  const totalUsed = currentWorkers + otherWorkerBuildings.reduce((s, b) => s + b.workers, 0);
  const totalPop = totalUsed + available;

  const handleChange = (buildingId, delta) => {
    if (!onSetWorkers) return;
    const target = buildingId === building.id
      ? building
      : (allBuildings || []).find((b) => b.id === buildingId);
    if (!target) return;
    const cur = target.workers || 0;
    const max = target.maxWorkers || 0;
    let next = cur + delta;
    if (next < 0) next = 0;
    if (next > max) next = max;
    if (delta > 0 && next - cur > available) next = cur + available;
    if (next !== cur) onSetWorkers(buildingId, next);
  };

  const handleMax = (buildingId) => {
    const target = buildingId === building.id
      ? building
      : (allBuildings || []).find((b) => b.id === buildingId);
    if (!target) return;
    const cur = target.workers || 0;
    const max = target.maxWorkers || 0;
    const next = Math.min(max, cur + available);
    if (next !== cur) onSetWorkers(buildingId, next);
  };

  const handleClear = (buildingId) => {
    onSetWorkers(buildingId, 0);
  };

  return (
    <div className="worker-panel">
      <div className="worker-panel__header">
        <span className="worker-panel__title"><UiIcon id="stat_population" size={18} /> {t('build.workers')}</span>
        <span className="worker-panel__total">
          {t('build.assigned')} {totalUsed} / {totalPop}
          {available > 0 && <span className="worker-panel__free"> ({available} {t('build.available')})</span>}
        </span>
      </div>

      {/* Current building (highlighted) */}
      <div className="worker-panel__row worker-panel__row--current">
        <div className="worker-panel__row-info">
          <span className="worker-panel__row-icon"><ResIcon res={WORKER_BUILDING_RES_KEY[building.type] || 'gold'} size={16} /></span>
          <span className="worker-panel__row-name">{t('bld.' + building.type)} {t('common.level')}{building.level}</span>
          <span className="worker-panel__row-count">{currentWorkers}/{maxWorkers}</span>
        </div>
        <div className="worker-panel__row-controls">
          <button className="worker-panel__btn" onClick={() => handleClear(building.id)} disabled={currentWorkers <= 0}>✕</button>
          <button className="worker-panel__btn" onClick={() => handleChange(building.id, -1)} disabled={currentWorkers <= 0}>−</button>
          <button className="worker-panel__btn" onClick={() => handleChange(building.id, 1)} disabled={currentWorkers >= maxWorkers || available <= 0}>+</button>
          <button className="worker-panel__btn worker-panel__btn--max" onClick={() => handleMax(building.id)} disabled={currentWorkers >= maxWorkers || available <= 0}>{t('common.max')}</button>
        </div>
        <div className="worker-panel__row-prod">
          +{formatNumber(currentWorkers * (building.realWorkerProdPerHour != null ? building.realWorkerProdPerHour : (building.workerProductionPerHour || building.level)))}{t('res.perHour')} {t('build.fromWorkers')}
        </div>
      </div>

      {/* Other resource buildings */}
      {otherWorkerBuildings.length > 0 && (
        <div className="worker-panel__others">
          <div className="worker-panel__others-title">{t('build.otherBuildings')}</div>
          {otherWorkerBuildings.map((ob) => (
            <div key={ob.id} className="worker-panel__row">
              <div className="worker-panel__row-info">
                <span className="worker-panel__row-icon">{ob.resKey ? <ResIcon res={ob.resKey} size={16} /> : '⚒️'}</span>
                <span className="worker-panel__row-name">{t('bld.' + ob.type)} {t('common.level')}{ob.level}</span>
                <span className="worker-panel__row-count">{ob.workers}/{ob.maxWorkers}</span>
              </div>
              <div className="worker-panel__row-controls">
                <button className="worker-panel__btn" onClick={() => handleClear(ob.id)} disabled={ob.workers <= 0}>✕</button>
                <button className="worker-panel__btn" onClick={() => handleChange(ob.id, -1)} disabled={ob.workers <= 0}>−</button>
                <button className="worker-panel__btn" onClick={() => handleChange(ob.id, 1)} disabled={ob.workers >= ob.maxWorkers || available <= 0}>+</button>
                <button className="worker-panel__btn worker-panel__btn--max" onClick={() => handleMax(ob.id)} disabled={ob.workers >= ob.maxWorkers || available <= 0}>{t('common.max')}</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
