import { useState } from 'react';
import HeroPanel from './HeroPanel';
import BuildPanel from './BuildPanel';
import { useT } from '../i18n/index.jsx';

export default function HeroHouseView({ state, selectedBuildings, selectedConfig, buy, upgrade, boost, cancelUpgrade, heroUpgrade, heroBoost, navigateTo, onClose, useOptimalBoost, onReload }) {
  const { t } = useT();
  const [viewMode, setViewMode] = useState('heroes');
  const herohouse = selectedBuildings[0];
  const herohouseLevel = herohouse?.level || 0;

  return (
    <div className="resource-group">
      <div className="resource-group__mode-tabs">
        <button className={`resource-group__mode-tab ${viewMode === 'heroes' ? 'resource-group__mode-tab--active' : ''}`} onClick={() => setViewMode('heroes')}>{t('hero.tabHeroes')}</button>
        <button className={`resource-group__mode-tab ${viewMode === 'building' ? 'resource-group__mode-tab--active' : ''}`} onClick={() => setViewMode('building')}>{t('hero.tabBuilding')}</button>
      </div>

      {viewMode === 'heroes' && (
        <HeroPanel
          heroConfig={state.heroConfig}
          heroes={state.heroes}
          herohouseLevel={herohouseLevel}
          resources={state.player.resources}
          tons={state.player.tons}
          onUpgrade={heroUpgrade}
          onBoost={heroBoost}
          onClose={onClose}
          inventory={state.inventory}
          itemConfig={state.itemConfig}
          onUseOptimalBoost={useOptimalBoost}
          speedupTimeSec={state.speedupTimeSec}
          goldPerTon={state.goldPerTon}
          nftReliktUrl={state.nftReliktUrl}
          reliktEquippedHero={state.reliktEquippedHero}
          reliktKinds={state.reliktKinds}
          onReload={onReload}
        />
      )}

      {viewMode === 'building' && (
        <BuildPanel
          type="herohouse"
          config={selectedConfig}
          buildings={selectedBuildings}
          slotInfo={state.slotInfo}
          tons={state.player.tons}
          resources={state.player.resources}
          allBuildings={state.buildings}
          availableWorkers={state.availableWorkers}
          onBuy={buy}
          onUpgrade={upgrade}
          onBoost={boost}
          onCancelUpgrade={cancelUpgrade}
          onClose={onClose}
          onNavigateTo={navigateTo}
          inventory={state.inventory}
          itemConfig={state.itemConfig}
          onUseOptimalBoost={useOptimalBoost}
          speedupTimeSec={state.speedupTimeSec}
          goldPerTon={state.goldPerTon}
        />
      )}
    </div>
  );
}
