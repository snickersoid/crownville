// Красивый выбор пары в стиле Crownville — вместо уродливого нативного <select>
// (задача Олега, 2026-08-24). Используется в Бирже и в AMM: плитки-«монеты»,
// выбранная светится золотом.
export default function PairPicker({ pairs, value, onChange, style }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8, ...style }}>
      {(pairs || []).map((p) => {
        const active = p.pair === value;
        return (
          <button
            key={p.pair}
            type="button"
            onClick={() => onChange(p.pair)}
            style={{
              flex: '1 1 calc(50% - 3px)',
              minWidth: 0,
              display: 'flex',
              alignItems: 'center',
              gap: 7,
              padding: '9px 11px',
              borderRadius: 11,
              fontSize: 13,
              fontWeight: 800,
              cursor: 'pointer',
              textAlign: 'left',
              color: active ? '#3a2a00' : '#e6dcc0',
              border: active ? '2px solid #ffe9a3' : '1px solid rgba(140,140,140,.3)',
              background: active
                ? 'linear-gradient(180deg, #ffe27a 0%, #f4b62c 55%, #d98a1a 100%)'
                : 'linear-gradient(180deg, rgba(255,255,255,.06), rgba(255,255,255,.02))',
              boxShadow: active ? '0 0 12px rgba(255,200,70,.5)' : 'none',
              transition: 'background .12s, box-shadow .12s, border-color .12s',
            }}
          >
            <span style={{ fontSize: 17, lineHeight: 1, flexShrink: 0 }}>{p.baseIcon}</span>
            <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.label}</span>
          </button>
        );
      })}
    </div>
  );
}
