import { formatNumber } from '../utils';
import { useUiIcons, getResIcons } from '../contexts/UiIconsContext';
import { useT } from '../i18n/index.jsx';
import GameIcon from './GameIcon';

export default function BottomBar({ pendingResources, onCollect }) {
  const { t } = useT();
  const uiIcons = useUiIcons();
  const ri = getResIcons(uiIcons);
  const total = Object.values(pendingResources).reduce((s, v) => s + v, 0);
  const hasResources = total >= 0.5;

  const parts = [];
  const RES_ORDER = ['gold', 'food', 'ore', 'wood'];
  for (const key of RES_ORDER) {
    if (pendingResources[key] >= 0.5) {
      parts.push({ key, icon: ri[key], val: formatNumber(Math.floor(pendingResources[key])) });
    }
  }

  return (
    <footer className="bottom-bar">
      <button
        className={`btn btn--collect ${hasResources ? 'btn--pulse' : 'btn--disabled'}`}
        onClick={hasResources ? onCollect : undefined}
        disabled={!hasResources}
      >
        <span className="btn__text">
          {hasResources ? (
            <>{t('common.collect')} {'  '}{parts.map(p => (
              <span key={p.key} style={{whiteSpace:'nowrap'}}><GameIcon icon={p.icon} size={14} />{p.val}{'  '}</span>
            ))}</>
          ) : t('common.accruing')}
        </span>
      </button>
    </footer>
  );
}
