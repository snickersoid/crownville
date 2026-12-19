import { createContext, useContext } from 'react';
import GameIcon from '../components/GameIcon';
import { useSkin, skinUiIcons } from '../skins';

const DEFAULTS = {
  res_gold: '🪙',
  res_food: '🍖',
  res_ore: '⛏️',
  res_wood: '🪵',
  currency_ton: '💎',
  stat_population: '👤',
  nav_resources: '⚒️',
  nav_barracks: '⚔️',
  // Fair mini-games
  game_crash: '🐉',
  crash_boom: '💥',
  game_mines: '💣',
  mines_gem: '💎',
  game_plinko: '🎯',
  plinko_ball: '⚪',
  game_ladder: '🪜',
  ladder_door: '🚪',
  // Rolls
  roll_trophy: '🏆',
  roll_lose: '💀',
  roll_refund: '↩️',
  roll_fire: '🔥',
  roll_timer: '⏱',
  roll_you: '🙋',
  roll_room: '🏠',
  roll_resources: '📦',
  // Spins / win
  spin_free: '🎟️',
  spin_paid: '🎰',
  win_celebrate: '🎉',
  // Boosts / items
  boost_speed: '⚡',
  boost_build: '🏗️',
  boost_research: '🔬',
  boost_training: '⚔️',
  boost_dome: '🛡️',
  item_artifact: '🗡️',
  item_default: '📦',
};

const RES_KEY_MAP = { gold: 'res_gold', food: 'res_food', ore: 'res_ore', wood: 'res_wood' };

const UiIconsContext = createContext(DEFAULTS);

export function UiIconsProvider({ icons, children }) {
  // Скин (STAGE 2026-12-02): поверх state.uiIcons накладываем иконки скина
  // (раздел ui карты + подмена путей через skinAsset).
  useSkin();
  const merged = skinUiIcons({ ...DEFAULTS, ...(icons || {}) });
  return <UiIconsContext.Provider value={merged}>{children}</UiIconsContext.Provider>;
}

export function useUiIcons() {
  return useContext(UiIconsContext);
}

export function useResIcon(resKey) {
  const icons = useContext(UiIconsContext);
  return icons[RES_KEY_MAP[resKey]] || DEFAULTS[RES_KEY_MAP[resKey]] || '❓';
}

export function ResIcon({ res, size = 16, className = '' }) {
  const icons = useContext(UiIconsContext);
  const icon = icons[RES_KEY_MAP[res]] || DEFAULTS[RES_KEY_MAP[res]];
  return <GameIcon icon={icon} size={size} className={className} />;
}

export function UiIcon({ id, size = 16, className = '' }) {
  const icons = useContext(UiIconsContext);
  const icon = icons[id] || DEFAULTS[id] || '❓';
  return <GameIcon icon={icon} size={size} className={className} />;
}

export function getResIcons(uiIcons) {
  const i = { ...DEFAULTS, ...(uiIcons || {}) };
  return { gold: i.res_gold, food: i.res_food, ore: i.res_ore, wood: i.res_wood };
}
