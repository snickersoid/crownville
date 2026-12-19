import { useState, useEffect } from 'react';
import { useT } from '../i18n/index.jsx';
import { tItemName } from '../i18n/translate.js';
import GameIcon from './GameIcon';

function getTabHint(drops, t) {
  const types = new Set(drops.map(d => d.type).filter(Boolean));
  if (types.size !== 1) return null;
  const type = [...types][0];
  if (type === 'boost') return t('inventory.tabBoosts') || 'Boosts';
  if (type === 'dome') return t('inventory.tabDomes') || 'Domes';
  if (type === 'consumable') return t('inventory.tabItems') || 'Items';
  return null;
}

export default function LootNotification({ drops, onDone }) {
  const { t } = useT();
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    if (!drops || drops.length === 0) { onDone?.(); return; }
    const timer = setTimeout(() => { setVisible(false); setTimeout(() => onDone?.(), 400); }, 4000);
    return () => clearTimeout(timer);
  }, [drops]);

  if (!drops || drops.length === 0 || !visible) return null;

  const tabHint = getTabHint(drops, t);

  return (
    <div className={`loot-notif ${visible ? 'loot-notif--in' : 'loot-notif--out'}`} onClick={() => { setVisible(false); setTimeout(() => onDone?.(), 300); }}>
      <div className="loot-notif__title">{t('loot.found')}</div>
      <div className="loot-notif__items">
        {drops.map((d, i) => (
          <div key={i} className="loot-notif__item">
            <span className="loot-notif__icon">{d.icon?.startsWith('/') ? <GameIcon icon={d.icon} size={26} /> : d.icon}</span>
            <div className="loot-notif__info">
              <span className="loot-notif__name">{d.itemId ? tItemName(d.itemId, d, t) : d.name}</span>
              <span className="loot-notif__rarity" style={{ color: d.color }}>{d.rarityName}</span>
            </div>
          </div>
        ))}
      </div>
      {tabHint && <div className="loot-notif__hint">📦 {tabHint}</div>}
    </div>
  );
}
