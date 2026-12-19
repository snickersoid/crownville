import { useState } from 'react';
import { useT } from '../i18n/index.jsx';

// Универсальная кнопка (i) в правом верхнем углу раздела (Oleg 2026-08-09).
// Клик открывает мини-инструкцию по разделу. Текст берётся из i18n:
//   info.<section>.title  — заголовок
//   info.<section>.body   — массив строк (пункты инструкции)
// Можно также передать title/items пропами напрямую. Стиль/позицию кнопки
// можно переопределить через prop `style` (например, { right: 12 }).
export default function InfoButton({ section, title, items, style }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);

  const resolvedTitle = title
    || t(`info.${section}.title`, { defaultValue: t('info.title', { defaultValue: 'Как это работает' }) });

  let body = items;
  if (!body) {
    const b = t(`info.${section}.body`);
    body = Array.isArray(b) ? b : (typeof b === 'string' ? [b] : []);
  }

  const btnStyle = {
    position: 'absolute', top: 10, right: 46, zIndex: 60,
    width: 26, height: 26, borderRadius: '50%',
    border: '1px solid rgba(255,255,255,0.45)',
    background: 'rgba(0,0,0,0.38)', color: '#fff',
    fontStyle: 'italic', fontWeight: 700, fontSize: 15, lineHeight: '24px',
    padding: 0, cursor: 'pointer', fontFamily: 'Georgia, "Times New Roman", serif',
    ...style,
  };

  return (
    <>
      <button type="button" aria-label="info" className="cv-info-btn"
        onClick={(e) => { e.stopPropagation(); setOpen(true); }} style={btnStyle}>i</button>
      {open && (
        <div onClick={() => setOpen(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.65)', zIndex: 100000,
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div onClick={(e) => e.stopPropagation()}
            style={{ background: '#1b2233', color: '#e8edf5', borderRadius: 14, maxWidth: 400, width: '100%',
              maxHeight: '80vh', overflowY: 'auto', padding: '18px 18px 14px',
              boxShadow: '0 10px 40px rgba(0,0,0,0.55)', border: '1px solid #2f3b52' }}>
            <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
              <span>ℹ️</span><span>{resolvedTitle}</span>
            </div>
            {body.length > 0 ? (
              <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.55, fontSize: 14 }}>
                {body.map((line, i) => <li key={i} style={{ marginBottom: 7 }}>{line}</li>)}
              </ul>
            ) : (
              <div style={{ fontSize: 14, opacity: 0.8 }}>{t('info.empty', { defaultValue: 'Описание скоро появится.' })}</div>
            )}
            <button onClick={() => setOpen(false)}
              style={{ marginTop: 16, width: '100%', padding: '10px 0', background: '#3a6df0', color: '#fff',
                border: 'none', borderRadius: 10, fontSize: 15, fontWeight: 600, cursor: 'pointer' }}>
              {t('info.ok', { defaultValue: 'Понятно' })}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
