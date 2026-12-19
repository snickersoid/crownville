import { useState, useRef, useEffect } from 'react';
import { useT, LANG_LIST } from '../i18n';

export default function LangSelector() {
  const { lang, setLang } = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', handler);
    return () => document.removeEventListener('pointerdown', handler);
  }, [open]);

  const current = LANG_LIST.find(l => l.code === lang) || LANG_LIST[0];

  return (
    <div className="lang-sel" ref={ref}>
      <button className="lang-sel__btn" onClick={() => setOpen(v => !v)}>
        {current.flag}
      </button>
      {open && (
        <div className="lang-sel__drop">
          {LANG_LIST.map(l => (
            <button
              key={l.code}
              className={`lang-sel__item ${l.code === lang ? 'lang-sel__item--active' : ''}`}
              onClick={() => { setLang(l.code); setOpen(false); }}
            >
              <span className="lang-sel__flag">{l.flag}</span>
              <span className="lang-sel__name">{l.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
