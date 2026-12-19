import { memo } from 'react';
import GameIcon from './GameIcon';
import { useUiIcons } from '../contexts/UiIconsContext';
import { useT } from '../i18n/index.jsx';

const NAV_ICON_MAP = {
  resources: 'nav_resources', barracks: 'nav_barracks', military: 'nav_military', upgrades: 'nav_upgrades',
  townhall: 'nav_townhall', hut: 'nav_hut', market: 'nav_market',
  forge: 'nav_forge', laboratory: 'nav_lab', herohouse: 'nav_hero', warehouse: 'nav_warehouse',
  mill: 'nav_mill', sawmill: 'nav_sawmill', mine: 'nav_mine',
  infantry: 'nav_infantry', archers: 'nav_archers', cavalry: 'nav_cavalry', catapults: 'nav_catapults',
  fortress: 'nav_fortress',
};

// ПЕРФ 2026-12-02: memo — App отдаёт стабильный onSelect (useCallback/ref),
// поэтому нижняя панель перерисовывается только при смене выбранного пункта/данных.
export default memo(BottomNav);

function BottomNav({ selectedType, onSelect, slotInfo, buildingTypes, navItems, visibleIds, arrowId }) {
  const uiIcons = useUiIcons();
  const { t } = useT();
  if (!navItems || !navItems.length) return null;

  // 2026-08-14 (Oleg): онбординг новичка — во время обучения показываем только
  // разрешённые пункты нижней панели (сначала Ратуша, потом + Хижина).
  const shownItems = (visibleIds && visibleIds.length)
    ? navItems.filter((it) => visibleIds.includes(it.id))
    : navItems;

  return (
    <nav className="bottom-nav">
      <div className="bottom-nav__row ui-jitter-nav-row">
        {shownItems.map((item) => {
          if (item.type === 'group') {
            const isActive = item.children.includes(selectedType);
            const totalCount = item.children.reduce((sum, childType) => {
              return sum + (slotInfo[childType]?.count || 0);
            }, 0);
            const totalActions = item.children.reduce((sum, childType) => {
              return sum + (slotInfo[childType]?.actionCount || 0);
            }, 0);

            return (
              <button
                key={item.id}
                className={`bottom-nav__item ${isActive ? 'bottom-nav__item--active' : ''} ${totalCount > 0 ? '' : 'bottom-nav__item--empty'}`}
                onClick={() => onSelect(item.id)}
              >
                <span className="bottom-nav__icon">
                  <GameIcon icon={uiIcons[NAV_ICON_MAP[item.id]] || item.icon} size={32} />
                </span>
                <span className="bottom-nav__label">{t('bld.' + item.id) || item.name}</span>
                {totalActions > 0 && (
                  <span className="bottom-nav__badge bottom-nav__badge--action">{totalActions}</span>
                )}
              </button>
            );
          }

          if (item.type === 'custom') {
            const isActive = selectedType === item.id;
            return (
              <button
                key={item.id}
                className={`bottom-nav__item ${isActive ? 'bottom-nav__item--active' : ''}`}
                onClick={() => onSelect(item.id)}
              >
                <span className="bottom-nav__icon">
                  {(uiIcons[NAV_ICON_MAP[item.id]] || (item.icon && (item.icon.startsWith('/') || item.icon.startsWith('http'))))
                    ? <GameIcon icon={uiIcons[NAV_ICON_MAP[item.id]] || item.icon} size={32} />
                    : <span style={{ display: 'grid', placeItems: 'center', width: 32, height: 32, fontSize: 26, lineHeight: 1 }}>{item.icon}</span>}
                </span>
                <span className="bottom-nav__label">{item.id === 'bank' ? t('bank.title') : (item.name || t('tab.' + item.id))}</span>
              </button>
            );
          }

          const bt = buildingTypes?.[item.id];
          if (!bt) return null;
          const info = slotInfo[item.id];
          const isActive = selectedType === item.id;
          const hasBuildings = info && info.count > 0;
          const actions = info?.actionCount || 0;

          return (
            <button
              key={item.id}
              className={`bottom-nav__item ${isActive ? 'bottom-nav__item--active' : ''} ${hasBuildings ? '' : 'bottom-nav__item--empty'}`}
              onClick={() => onSelect(item.id)}
            >
              <span className="bottom-nav__icon">
                <GameIcon icon={uiIcons[NAV_ICON_MAP[item.id]] || bt.icon} size={32} />
              </span>
              <span className="bottom-nav__label">{t('bld.' + item.id) || bt.name}</span>
              {actions > 0 && (
                <span className="bottom-nav__badge bottom-nav__badge--action">{actions}</span>
              )}
              {arrowId === item.id && <span className="bottom-nav__onboard-arrow" aria-hidden="true">👇</span>}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
