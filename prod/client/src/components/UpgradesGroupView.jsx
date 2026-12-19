import { useState, useEffect } from 'react';
import ResearchPanel from './ResearchPanel';
import BuildPanel from './BuildPanel';
import GameIcon from './GameIcon';
import { useT } from '../i18n/index.jsx';
import { tBuildingName } from '../i18n/translate.js';

const UPGRADES_GROUP_CHILDREN = ['forge', 'laboratory'];

export default function UpgradesGroupView({
  upgradesSubType, setUpgradesSubType, state, selectedBuildings,
  buy, upgrade, boost, cancelUpgrade, startResearch, boostResearch, buySlot, navigateTo, buildingFocusAt = 0, onClose,
  inventory, itemConfig, onUseOptimalBoost, speedupTimeSec = 0, onReload,
  autoExpandType = null, autoExpandSig = 0,
}) {
  // Пришли по ссылке «Требуется: …» — сразу показываем здание, а не исследования (Олег 13.12.2026).
  const [viewMode, setViewMode] = useState(Date.now() - buildingFocusAt < 1500 ? 'building' : 'research');
  useEffect(() => { if (Date.now() - buildingFocusAt < 1500) setViewMode('building'); }, [buildingFocusAt]);
  const { t } = useT();

  const buildingType = upgradesSubType;
  const config = state.buildingTypes[buildingType];
  const subBuildings = (state.buildings || []).filter((b) => b.type === buildingType);
  const hasBuilding = subBuildings.length > 0;

  return (
    <div className="resource-group">
      <div className="resource-group__tabs">
        {UPGRADES_GROUP_CHILDREN.map((type) => {
          const bt = state.buildingTypes[type];
          if (!bt) return null;
          return (
            <button
              key={type}
              className={`resource-group__tab ${upgradesSubType === type ? 'resource-group__tab--active' : ''}`}
              onClick={() => setUpgradesSubType(type)}
            >
              <span>{tBuildingName(type, bt, t)}</span>
            </button>
          );
        })}
      </div>

      {hasBuilding && (
        <div className="resource-group__mode-tabs">
          <button
            className={`resource-group__mode-tab ${viewMode === 'research' ? 'resource-group__mode-tab--active' : ''}`}
            onClick={() => setViewMode('research')}
          >
            <GameIcon icon="/uploads/icon_nav_lab.png" size={18} /> {t('upgrades.research') || 'Research'}
          </button>
          <button
            className={`resource-group__mode-tab ${viewMode === 'building' ? 'resource-group__mode-tab--active' : ''}`}
            onClick={() => setViewMode('building')}
          >
            <GameIcon icon="/uploads/icon_nav_upgrades.png" size={18} /> {t('upgrades.building') || 'Building'}
          </button>
        </div>
      )}

      {(viewMode === 'research' && hasBuilding) ? (
        <ResearchPanel
          buildingType={buildingType}
          researchTree={state.researchTree}
          research={state.research || {}}
          researchSlots={state.researchSlots}
          activeResearch={state.activeResearch}
          slotCosts={state.slotCosts}
          tons={state.player.tons}
          resources={state.player.resources}
          allBuildings={state.buildings}
          onStartResearch={startResearch}
          onBoostResearch={boostResearch}
          onBuySlot={buySlot}
          onOpenBuilding={() => setViewMode('building')}
          onClose={onClose}
          inventory={inventory}
          itemConfig={itemConfig}
          onUseOptimalBoost={onUseOptimalBoost}
          speedupTimeSec={speedupTimeSec}
          goldPerTon={state.goldPerTon}
        />
      ) : (
        <BuildPanel
          type={buildingType}
          autoExpandType={autoExpandType}
          autoExpandSig={autoExpandSig}
          config={config}
          buildings={subBuildings}
          slotInfo={state.slotInfo}
          tons={state.player.tons}
          resources={state.player.resources}
          allBuildings={state.buildings}
          onBuy={buy}
          onUpgrade={upgrade}
          onBoost={boost}
          onCancelUpgrade={cancelUpgrade}
          onClose={onClose}
          onNavigateTo={navigateTo}
          inventory={inventory}
          itemConfig={itemConfig}
          onUseOptimalBoost={onUseOptimalBoost}
          speedupTimeSec={speedupTimeSec}
          onReload={onReload}
          goldPerTon={state.goldPerTon}
        />
      )}
    </div>
  );
}
