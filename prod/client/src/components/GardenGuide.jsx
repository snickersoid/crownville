// «Как украсить королевство» (Олег 13.12.2026): наглядная памятка — сценки с пальцем, а не стена текста.
// Открывается из сада, режима сада и «Моего королевства». Первый вход в режим сада открывает её сам.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';
import { SkinImg } from '../skins/SkinLayer';
import { GUIDE_STEPS, guideText } from './gardenGuideText';
import './garden-guide.css';

const HOUSE = '/assets/garden/garden-decor-cottage.png';
const BUILDING = '/assets/buildings/mill_render.png';
const GARDEN = '/assets/garden/garden-premium-arbor.png';
const Finger = ({ n = '' }) => (
  <svg className={`gg-finger gg-finger${n}`} viewBox="0 0 32 40" aria-hidden="true">
    <path d="M12 38c-3-5-8-9-9-14-.5-3 3-4 5-1l2 3V6c0-4 5-4 5 0v11c5-1 13 0 13 6 0 6-2 10-4 15z" fill="#fff6dc" stroke="#3a2a10" strokeWidth="2" strokeLinejoin="round" />
  </svg>
);

function Demo({ id }) {
  const garden = id === 'enter' || id === 'exit';
  return (
    <div className={`gg-demo gg-demo--${id}`} aria-hidden="true">
      {id === 'path' ? (
        <svg className="gg-path" viewBox="0 0 220 110"><path d="M15 92C60 92 60 40 110 46S160 84 208 26" /></svg>
      ) : id === 'build' ? (
        <>
          <div className="gg-card gg-card--bld"><SkinImg src={BUILDING} alt="" /></div>
          <span className="gg-obj gg-obj--land"><SkinImg src={BUILDING} alt="" /></span>
          <span className="gg-obj gg-obj--castle"><SkinImg src="/assets/castles/castle-3.webp" alt="" /></span>
        </>
      ) : id === 'place' ? (
        <div className="gg-card"><SkinImg src={HOUSE} alt="" /><i>＋</i></div>
      ) : (
        <span className={`gg-obj${garden ? ' gg-obj--btn' : ''}`}><SkinImg src={garden ? GARDEN : HOUSE} alt="" />{garden && <i className="gg-ring" />}</span>
      )}
      {id === 'remove' && <b className="gg-x">✕</b>}
      <Finger />
      {id === 'size' && <Finger n="2" />}
    </div>
  );
}

export default function GardenGuide({ onClose }) {
  const { t, lang } = useT();
  const G = guideText(lang);
  const [i, setI] = useState(0);
  const last = GUIDE_STEPS.length - 1; const id = GUIDE_STEPS[i];
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return createPortal(
    <div className="gg-wrap" role="dialog" aria-modal="true" aria-label={G.title} onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }}>
      <div className="gg-box">
        <div className="gg-head"><b>{G.title}</b><button type="button" className="gg-close" aria-label={G.close} onClick={onClose}>×</button></div>
        <Demo key={id} id={id} />
        <div className="gg-text" aria-live="polite"><b>{i + 1}. {G[id][0]}</b><p>{G[id][1].replace('{skins}', t('skins.tabSkins')).replace('{castles}', t('skins.tabCastles'))}</p></div>
        <div className="gg-dots">{GUIDE_STEPS.map((s, n) => <button key={s} type="button" className={n === i ? 'on' : ''} aria-label={G[s][0]} aria-current={n === i ? 'step' : undefined} onClick={() => setI(n)}><i /></button>)}</div>
        <div className="gg-nav">
          <button type="button" disabled={i === 0} onClick={() => setI(i - 1)}>{G.prev}</button>
          <button type="button" className="gg-next" onClick={() => (i === last ? onClose() : setI(i + 1))}>{i === last ? G.done : G.next}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}