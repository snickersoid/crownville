import { useState } from 'react';
import { useT } from '../i18n/index.jsx';

// Единая памятка про GRAM (Oleg 2026-08-24): деньги/активы в игре — игровые,
// операции с GRAM — личное решение взрослого игрока, игра не инвестиция и не
// гарантирует доход, возможны потери, за них игра ответственности не несёт.
// Владелец: «везде что касается ТОН в игре должны быть подобные памятки».
// Olegka 2026-08-27: памятка «сворачивается в конверт» — по умолчанию показывается
// компактный «конверт» ✉️, по тапу раскрывается полный текст (tonNote.text).
export default function TonDisclaimer({ compact = false, style, defaultOpen = false }) {
  const { t } = useT();
  const [open, setOpen] = useState(defaultOpen);
  const label = t('tonNote.label');

  return (
    <div style={{ margin: compact ? '6px 0' : '8px 0 10px', ...style }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        style={{
          display: 'flex', alignItems: 'center', gap: 6, width: '100%',
          padding: '6px 10px', borderRadius: 8, cursor: 'pointer',
          fontSize: compact ? 10 : 11, lineHeight: 1.3, color: '#b9a15f',
          textAlign: 'left', fontWeight: 700,
          background: 'rgba(180,150,60,.08)', border: '1px solid rgba(180,150,60,.25)',
          borderBottomLeftRadius: open ? 0 : 8, borderBottomRightRadius: open ? 0 : 8,
        }}
      >
        <span style={{ fontSize: compact ? 13 : 14 }}>{open ? '📖' : '✉️'}</span>
        <span style={{ flex: 1 }}>⚠️ {label}</span>
        <span style={{ opacity: 0.7 }}>{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div style={{
          padding: '8px 10px', borderRadius: 8, borderTopLeftRadius: 0, borderTopRightRadius: 0,
          fontSize: compact ? 10 : 11, lineHeight: 1.4, color: '#b9a15f',
          background: 'rgba(180,150,60,.08)', borderLeft: '1px solid rgba(180,150,60,.25)',
          borderRight: '1px solid rgba(180,150,60,.25)', borderBottom: '1px solid rgba(180,150,60,.25)',
        }}>
          {t('tonNote.text')}
        </div>
      )}
    </div>
  );
}
