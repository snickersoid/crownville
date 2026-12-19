// KINGFOLD-1912: сворачиваемый подраздел «Король» (казна, правитель, армия, осада) — как блок «Лампа джина» (Олег 19.12.2026).
// Свёрнут по умолчанию; выбор запоминается в localStorage. Оформление (ART-1912): тёплая рамка из Flow /assets/king/frame-w.webp,
// кнопка-медальон /assets/king/medal-n.webp, иконка короля игры /ui-icons/ic-king.png. Откат: убрать обёртку <KingFold> в KingPanel.jsx.
import { useState } from 'react';
import { useT } from '../i18n';

const TX = {
  ru: { title: 'Казна и армия короля', open: 'Подробнее', close: 'Свернуть', army: 'армия' },
  en: { title: "King's treasury & army", open: 'Details', close: 'Collapse', army: 'army' },
  uk: { title: 'Скарбниця й армія короля', open: 'Докладніше', close: 'Згорнути', army: 'армія' },
  es: { title: 'Tesoro y ejército del rey', open: 'Detalles', close: 'Ocultar', army: 'ejército' },
  pt: { title: 'Tesouro e exército do rei', open: 'Detalhes', close: 'Recolher', army: 'exército' },
  tr: { title: 'Kralın hazinesi ve ordusu', open: 'Ayrıntılar', close: 'Kapat', army: 'ordu' },
  ar: { title: 'خزينة الملك وجيشه', open: 'التفاصيل', close: 'إخفاء', army: 'الجيش' },
};
const KEY = 'kingFoldOpen';

export default function KingFold({ treasury, troops, children }) {
  const { lang } = useT();
  const L = TX[String(lang || 'ru').slice(0, 2)] || TX.en;
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } });
  const toggle = () => setOpen((v) => { try { localStorage.setItem(KEY, v ? '0' : '1'); } catch { /* приватный режим */ } return !v; });
  const gold = '#ffd77a';
  const ts = '0 1px 2px #000, 0 0 6px rgba(0,0,0,0.65)';
  const box = { margin: '12px 0', borderStyle: 'solid', borderWidth: 14, borderColor: 'transparent', borderImage: 'url(/assets/king/frame-w.webp) 32 / 14px round',
    background: 'radial-gradient(ellipse at 50% 25%, #4d2212 0%, #2c1009 55%, #1a0805 100%)', backgroundClip: 'padding-box', padding: '10px 10px', filter: 'drop-shadow(0 4px 10px rgba(0,0,0,0.55))' };
  return (
    <div style={box}>
      <div onClick={toggle} style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
        <img src="/ui-icons/ic-king.png" alt="" style={{ width: 48, height: 48, flex: '0 0 48px', borderRadius: '50%' }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ color: gold, fontWeight: 800, fontSize: 16, textShadow: ts, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{L.title}</div>
          <div style={{ fontSize: 12.5, color: '#f2e4c4', textShadow: ts }}>
            <b style={{ color: '#ffe08a' }}>{treasury == null ? '…' : Number(treasury).toLocaleString(lang === 'en' ? 'en-US' : 'ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b> GRAM · {L.army} {Number(troops || 0).toLocaleString('ru-RU')}
          </div>
        </div>
        <div style={{ position: 'relative', width: 30, height: 30, flex: '0 0 30px' }} aria-label={open ? L.close : L.open}>
          <img src="/assets/king/medal-n.webp" alt="" style={{ width: 30, height: 30, display: 'block' }} />
          <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: gold, fontSize: 12, textShadow: ts, }}>{open ? '▲' : '▼'}</span>
        </div>
      </div>
      {open && <div style={{ marginTop: 10 }}>{children}</div>}
    </div>
  );
}
