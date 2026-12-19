import BuildPanel from './BuildPanel';
import GameIcon from './GameIcon';
import { useUiIcons } from '../contexts/UiIconsContext';
import { useT } from '../i18n/index.jsx';
import { tBuildingName } from '../i18n/translate.js';

const DEFAULT_CHILDREN = ['mill', 'sawmill', 'mine'];

const SUB_NAV_MAP = {
  mill: 'nav_mill', sawmill: 'nav_sawmill', mine: 'nav_mine',
  infantry: 'nav_infantry', archers: 'nav_archers', cavalry: 'nav_cavalry', catapults: 'nav_catapults',
  forge: 'nav_forge', laboratory: 'nav_lab',
};

export default function ResourceGroupPanel({
  subType,
  onSubTypeChange,
  buildingTypes,
  buildings,
  slotInfo,
  tons,
  resources,
  allBuildings,
  availableWorkers,
  onBuy,
  onUpgrade,
  onBoost,
  onCancelUpgrade,
  onSetWorkers,
  onClose,
  groupChildren,
  onNavigateTo,
  troops,
  training,
  troopConfig,
  onTrain,
  onTrainBoost,
  hideTabs,
  inventory,
  itemConfig,
  onUseOptimalBoost,
  speedupTimeSec = 0,
  onReload,
  autoTrain,
  onBuyAutoTrain,
  onToggleAutoTrain,
  onSetAutoTrainType,
  autoTrainBusy,
  stackAll,
  rebalance,
  autoExpandType = null,
  autoExpandSig = 0,
  goldPerTon,
}) {
  const uiIcons = useUiIcons();
  const { t } = useT();
  const children = groupChildren || DEFAULT_CHILDREN;
  const isBarracks = children.includes('infantry');
  const config = buildingTypes[subType];
  const subBuildings = (allBuildings || []).filter((b) => b.type === subType);

  // Unified troops screen (Oleg 2026-08-10): render every troop type as a
  // stacked section so the player sees all barracks/levels/training on one
  // screen instead of flipping between tabs.
  const renderBuildPanel = (type) => {
    const cfg = buildingTypes[type];
    if (!cfg) return null;
    return (
      <BuildPanel
        key={type}
        type={type}
        autoExpandType={autoExpandType}
        autoExpandSig={autoExpandSig}
        config={cfg}
        buildings={(allBuildings || []).filter((b) => b.type === type)}
        slotInfo={slotInfo}
        tons={tons}
        resources={resources}
        allBuildings={allBuildings}
        availableWorkers={availableWorkers}
        onBuy={onBuy}
        onUpgrade={onUpgrade}
        onBoost={onBoost}
        onCancelUpgrade={onCancelUpgrade}
        onSetWorkers={onSetWorkers}
        onClose={onClose}
        onNavigateTo={onNavigateTo}
        troops={troops}
        training={training}
        troopConfig={troopConfig}
        onTrain={onTrain}
        onTrainBoost={onTrainBoost}
        hideHeader={false}
        inventory={inventory}
        itemConfig={itemConfig}
        onUseOptimalBoost={onUseOptimalBoost}
        speedupTimeSec={speedupTimeSec}
        rebalance={rebalance}
        autoTrain={autoTrain}
        onSetAutoTrainType={onSetAutoTrainType}
        onToggleAutoTrain={onToggleAutoTrain}
        onBuyAutoTrain={onBuyAutoTrain}
        goldPerTon={goldPerTon}
      />
    );
  };

  return (
    <div className="resource-group">
      {!hideTabs && (
        <div className="resource-group__tabs ui-jitter-build">
          {children.map((type) => {
            const bt = buildingTypes[type];
            if (!bt) return null;
            return (
              <button
                key={type}
                className={`resource-group__tab ${subType === type ? 'resource-group__tab--active' : ''}`}
                onClick={() => onSubTypeChange(type)}
              >
                <GameIcon icon={uiIcons[SUB_NAV_MAP[type]] || bt.icon} size={20} />
                <span>{tBuildingName(type, bt, t)}</span>
              </button>
            );
          })}
        </div>
      )}
      {/* Old top "Авто-тренировка ▾" banner removed (Oleg 2026-08-10) — the
         new single 0.2-GRAM auto-training plate now lives inside BuildPanel,
         right under the barracks card. */}

      {stackAll ? (
        <div className="resource-group__stack">
          {children.map(renderBuildPanel)}
        </div>
      ) : config && (
        <BuildPanel
          type={subType}
          autoExpandType={autoExpandType}
          autoExpandSig={autoExpandSig}
          config={config}
          buildings={subBuildings}
          slotInfo={slotInfo}
          tons={tons}
          resources={resources}
          allBuildings={allBuildings}
          availableWorkers={availableWorkers}
          onBuy={onBuy}
          onUpgrade={onUpgrade}
          onBoost={onBoost}
          onCancelUpgrade={onCancelUpgrade}
          onSetWorkers={onSetWorkers}
          onClose={onClose}
          onNavigateTo={onNavigateTo}
          troops={troops}
          training={training}
          troopConfig={troopConfig}
          onTrain={onTrain}
          onTrainBoost={onTrainBoost}
          hideHeader={false}
          inventory={inventory}
          itemConfig={itemConfig}
          onUseOptimalBoost={onUseOptimalBoost}
          speedupTimeSec={speedupTimeSec}
          rebalance={rebalance}
          autoTrain={autoTrain}
          onSetAutoTrainType={onSetAutoTrainType}
          onToggleAutoTrain={onToggleAutoTrain}
          onBuyAutoTrain={onBuyAutoTrain}
          goldPerTon={goldPerTon}
        />
      )}
    </div>
  );
}
