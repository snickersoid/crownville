import { useState, useEffect } from 'react';
import { useT } from '../i18n/index.jsx';
import { computeSiegeTiming, fmtClock } from './siegeTiming';
import { useSkin, skinAsset } from '../skins';

// Баннер на титульной, когда Ходоки приближаются / идёт осада (задача Olegka
// 2026-09-16, п.2). Виден только зимой (окно прихода Ходоков) и во время осады.
// Любой игрок может нажать и попасть на страницу события / посмотреть битву.
export default function SiegeBanner({ data, onOpen }) {
  const { t } = useT();
  useSkin();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const { siege, approaching, walkersArriveMsLeft } = computeSiegeTiming(data, now);
  if (!approaching) return null;

  return (
    <button className={`siege-banner ${siege ? 'siege-banner--now' : ''}`} onClick={onOpen} type="button">
      <span className="siege-banner__img" style={{ backgroundImage: `url(${skinAsset('/assets/drakaris-amulet-prize.jpg')})` }} />
      <span className="siege-banner__body">
        <span className="siege-banner__title">{t('siege.bannerTitle')}</span>
        <span className="siege-banner__sub">
          {siege
            ? t('siege.bannerNow')
            : t('siege.bannerArrive', { time: fmtClock(walkersArriveMsLeft) })}
        </span>
      </span>
      <span className="siege-banner__cta">{t('siege.bannerCta')}</span>
    </button>
  );
}
