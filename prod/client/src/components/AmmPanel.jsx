import { useState, useEffect, useCallback, useRef } from 'react';
import * as api from '../api';
import PairPicker from './PairPicker';
import { useT } from '../i18n/index.jsx';

// AMM — автоматический маркет-мейкер (задача Олега, 2026-08-24). Отдельный отдел
// банка: вход 5 GRAM, кладёшь ликвидность в любую пару по рыночной цене и смотришь,
// как твой автоматический ММ потихоньку прибавляет тебе голд/GRAM. Оферта — это игра.

const fmt = (n, d = 0) => {
  const v = Number(n) || 0;
  return d > 0 ? v.toLocaleString('ru-RU', { maximumFractionDigits: d }) : Math.floor(v).toLocaleString('ru-RU');
};

// Плашка «дирижёра» — показывает, что AMM/Биржа/Рынок это одно управляемое целое,
// и что курс золота медленно пушится вверх (задача Олега 2026-08-24).
export function ConductorBanner({ hub }) {
  const { t } = useT();
  if (!hub) return null;
  const gp = hub.goldPush || {};
  const gt = hub.market?.pairs?.gold_ton?.price;
  return (
    <div style={{ marginBottom: 10, padding: '8px 11px', borderRadius: 12,
      border: '1px solid rgba(244,182,44,.35)', background: 'linear-gradient(180deg, rgba(244,182,44,.12), rgba(244,182,44,.04))' }}>
      <div style={{ fontSize: 12.5, fontWeight: 800, color: '#f4b62c', display: 'flex', alignItems: 'center', gap: 6 }}>
        🎼 {t('ammx.conductorTitle')}
      </div>
      <div style={{ fontSize: 11, lineHeight: 1.45, color: '#cbb98a', marginTop: 3 }}>
        {t('ammx.conductorBody')}
        {gp.pct != null && <> — {t('ammx.conductorAlready')} <b style={{ color: '#f4d27a' }}>+{gp.pct}%</b> (≈{t('ammx.conductorRate', { rate: gp.ratePerDayPct })})</>}
        {gt ? <> · {t('ammx.conductorGt')} <b style={{ color: '#f4d27a' }}>{Number(gt).toFixed(8)}</b></> : null}.
      </div>
    </div>
  );
}

function Aferta({ text }) {
  return (
    <div style={{ marginTop: 10, padding: '8px 10px', borderRadius: 8, fontSize: 11, lineHeight: 1.4,
      color: '#b9a15f', background: 'rgba(180,150,60,.08)', border: '1px solid rgba(180,150,60,.25)' }}>
      ⚠️ {text}
    </div>
  );
}

export default function AmmPanel({ onReload, setError, setSuccess }) {
  const { t } = useT();
  const [state, setState] = useState(null);
  const [hub, setHub] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pair, setPair] = useState('gold_ton');
  const [baseAmt, setBaseAmt] = useState('');
  const [quoteAmt, setQuoteAmt] = useState('');
  const pollRef = useRef(null);
  const formRef = useRef(null);

  // «Добавить позицию» — прокрутить к форме открытия новой позиции и подсветить её.
  const scrollToForm = () => {
    const el = formRef.current;
    if (!el) return;
    try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) { el.scrollIntoView(); }
    el.style.transition = 'box-shadow .25s ease';
    el.style.boxShadow = '0 0 0 2px rgba(244,182,44,.7), 0 0 18px rgba(255,200,70,.5)';
    setTimeout(() => { if (formRef.current) formRef.current.style.boxShadow = 'none'; }, 1200);
  };

  const load = useCallback(async (silent) => {
    try {
      const r = await api.ammState();
      if (r && r.amm) setState(r.amm);
      if (r && r.hub) setHub(r.hub);
    } catch (e) {
      if (!silent) setError && setError(e.message || t('ammx.errLoad'));
    } finally {
      setLoading(false);
    }
  }, [setError]);

  useEffect(() => {
    load();
    // Живой поллинг — игрок «видит, как растёт» доход.
    pollRef.current = setInterval(() => load(true), 4000);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [load]);

  const curPair = state?.pairs?.find((p) => p.pair === pair) || null;

  const enter = async () => {
    setBusy(true); setError && setError(null); setSuccess && setSuccess(null);
    try {
      const r = await api.ammEnter();
      if (r?.error) { setError && setError(r.error); }
      else { setSuccess && setSuccess(t('ammx.connected')); await load(); onReload && onReload(); }
    } catch (e) { setError && setError(e.message || t('ammx.errPay')); }
    finally { setBusy(false); }
  };

  // Подставить «параллельную рынку» вторую сторону от введённой первой.
  const balanceFromBase = () => {
    if (!curPair || !curPair.price) return;
    const b = Number(baseAmt) || 0;
    if (b <= 0) return;
    const q = b * curPair.price;
    setQuoteAmt(curPair.quote === 'ton' ? q.toFixed(4) : String(Math.floor(q)));
  };
  const balanceFromQuote = () => {
    if (!curPair || !curPair.price) return;
    const q = Number(quoteAmt) || 0;
    if (q <= 0) return;
    const b = q / curPair.price;
    setBaseAmt(curPair.base === 'ton' ? b.toFixed(4) : String(Math.floor(b)));
  };

  // Живой ввод: печатаешь одну сторону — вторая сразу подставляется по курсу рынка.
  const onBaseInput = (val) => {
    setBaseAmt(val);
    if (!curPair || !curPair.price) return;
    const b = Number(val) || 0;
    if (val === '' || b <= 0) { setQuoteAmt(''); return; }
    const q = b * curPair.price;
    setQuoteAmt(curPair.quote === 'ton' ? q.toFixed(4) : String(Math.floor(q)));
  };
  const onQuoteInput = (val) => {
    setQuoteAmt(val);
    if (!curPair || !curPair.price) return;
    const q = Number(val) || 0;
    if (val === '' || q <= 0) { setBaseAmt(''); return; }
    const b = q / curPair.price;
    setBaseAmt(curPair.base === 'ton' ? b.toFixed(4) : String(Math.floor(b)));
  };

  const deposit = async () => {
    if (!curPair) return;
    setBusy(true); setError && setError(null); setSuccess && setSuccess(null);
    try {
      const r = await api.ammDeposit(pair, Number(baseAmt) || 0, Number(quoteAmt) || 0);
      if (r?.error) { setError && setError(r.error); }
      else { setSuccess && setSuccess(t('ammx.posOpened')); setBaseAmt(''); setQuoteAmt(''); await load(); onReload && onReload(); }
    } catch (e) { setError && setError(e.message || t('ammx.errOpen')); }
    finally { setBusy(false); }
  };

  const withdraw = async (id) => {
    setBusy(true); setError && setError(null); setSuccess && setSuccess(null);
    try {
      const r = await api.ammWithdraw(id);
      if (r?.error) { setError && setError(r.error); }
      else {
        setSuccess && setSuccess(t('ammx.posClosed', { earned: fmt(r.earnedQuote, 4), quote: r.quoteName }));
        await load(); onReload && onReload();
      }
    } catch (e) { setError && setError(e.message || t('ammx.errClose')); }
    finally { setBusy(false); }
  };

  if (loading && !state) return <div style={{ textAlign: 'center', padding: 20, color: '#aaa' }}>{t('ammx.loading')}</div>;
  if (!state) return <div style={{ textAlign: 'center', padding: 20, color: '#e57373' }}>{t('ammx.loadFail')}</div>;

  const gold = '#f4b62c';
  const card = { padding: '10px 12px', borderRadius: 12, border: '1px solid rgba(140,140,140,.28)', background: 'rgba(255,255,255,.04)', marginBottom: 10 };
  const inputStyle = { width: '100%', boxSizing: 'border-box', padding: '9px 10px', borderRadius: 8, border: '1px solid rgba(140,140,140,.4)', background: 'rgba(0,0,0,.25)', color: 'inherit', fontSize: 14 };
  const smallBtn = { padding: '6px 8px', borderRadius: 8, border: '1px solid rgba(140,140,140,.4)', background: 'rgba(255,255,255,.06)', color: 'inherit', fontSize: 11.5, cursor: 'pointer', whiteSpace: 'nowrap' };

  // ── Вход не оплачен ──
  if (!state.entryPaid) {
    return (
      <div style={{ padding: '4px 2px' }}>
        <ConductorBanner hub={hub} />
        <div style={{ ...card, textAlign: 'center', border: `1px solid ${gold}55`, background: 'rgba(244,182,44,.08)' }}>
          <div style={{ fontSize: 34, marginBottom: 6 }}>🤖</div>
          <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 6 }}>{t('ammx.title')}</div>
          <div style={{ fontSize: 12.5, lineHeight: 1.5, color: '#cbb98a' }}>
            {t('ammx.intro1')} <b>{t('ammx.introYour')}</b> {t('ammx.intro2')}
            <b>{t('ammx.introShare')}</b> {t('ammx.intro3', { pct: state.feeSharePct })}
          </div>
          <button type="button" disabled={busy} onClick={enter}
            style={{ marginTop: 12, width: '100%', padding: '14px 12px', fontSize: 17, fontWeight: 900, borderRadius: 12,
              color: '#3a2a00', border: '2px solid #ffe9a3', cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1,
              background: 'linear-gradient(180deg, #ffe27a 0%, #f4b62c 55%, #d98a1a 100%)',
              boxShadow: '0 0 18px rgba(255,200,70,.55)' }}>
            {t('ammx.connectBtn', { ton: state.entryTon })}
          </button>
          <div style={{ marginTop: 8, fontSize: 11.5, color: '#999' }}>
            {t('ammx.youHave')} <b style={{ color: state.tons >= state.entryTon ? '#4caf50' : '#e57373' }}>{fmt(state.tons, 4)} 💎 GRAM</b>
          </div>
        </div>
        <Aferta text={state.aferta} />
      </div>
    );
  }

  // ── Вход оплачен: открытие позиции + список позиций ──
  return (
    <div style={{ padding: '4px 2px' }}>
      <ConductorBanner hub={hub} />
      {/* Открыть позицию */}
      <div style={card} ref={formRef}>
        <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 8 }}>➕ {t('ammx.newPosition')}</div>
        <PairPicker pairs={state.pairs} value={pair}
          onChange={(val) => { setPair(val); setBaseAmt(''); setQuoteAmt(''); }} />

        {curPair && (
          <>
            <div style={{ fontSize: 12, color: '#bbb', marginBottom: 8, textAlign: 'center' }}>
              {t('ammx.marketRate')} <b style={{ color: gold }}>
                {curPair.price != null ? t('ammx.rateValue', { price: fmt(curPair.price, 10), quote: curPair.quoteName, base: curPair.baseName }) : t('ammx.rateWarming')}
              </b>
            </div>

            <div style={{ marginBottom: 6 }}>
              <div style={{ fontSize: 11.5, color: '#999', marginBottom: 3 }}>
                {curPair.baseIcon} {curPair.baseName} <span style={{ color: '#777' }}>· {t('ammx.have')} {fmt(curPair.balBase, curPair.base === 'ton' ? 4 : 0)}</span>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input type="number" inputMode="decimal" value={baseAmt} onChange={(e) => onBaseInput(e.target.value)}
                  placeholder="0" style={inputStyle} />
                <button type="button" style={smallBtn} onClick={balanceFromBase}>{t('ammx.toSecond')}</button>
              </div>
            </div>

            <div style={{ marginBottom: 8 }}>
              <div style={{ fontSize: 11.5, color: '#999', marginBottom: 3 }}>
                {curPair.quoteIcon} {curPair.quoteName} <span style={{ color: '#777' }}>· {t('ammx.have')} {fmt(curPair.balQuote, curPair.quote === 'ton' ? 4 : 0)}</span>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input type="number" inputMode="decimal" value={quoteAmt} onChange={(e) => onQuoteInput(e.target.value)}
                  placeholder="0" style={inputStyle} />
                <button type="button" style={smallBtn} onClick={balanceFromQuote}>{t('ammx.toFirst')}</button>
              </div>
            </div>

            <div style={{ fontSize: 11, color: '#888', marginBottom: 8 }}>
              {t('ammx.depositHint', { min: fmt(curPair.minValue, curPair.quote === 'ton' ? 2 : 0), max: fmt(curPair.maxValue), quote: curPair.quoteName })}
              {curPair.quote === 'ton' && <> {t('ammx.depositTon', { min: fmt(curPair.minValue, 2) })}</>}
            </div>

            <button type="button" disabled={busy || curPair.price == null} onClick={deposit}
              style={{ width: '100%', padding: '12px', fontSize: 15, fontWeight: 800, borderRadius: 10,
                color: '#3a2a00', border: '2px solid #ffe9a3', cursor: busy ? 'default' : 'pointer', opacity: (busy || curPair.price == null) ? 0.55 : 1,
                background: 'linear-gradient(180deg, #ffe27a 0%, #f4b62c 55%, #d98a1a 100%)' }}>
              🤖 {t('ammx.openBtn')}
            </button>
          </>
        )}
      </div>

      {/* Мои позиции */}
      <div style={{ fontSize: 13, fontWeight: 700, margin: '4px 2px 4px', color: '#cbb98a' }}>
        {t('ammx.myPositions', { n: state.positions.length, max: state.maxPositions })}
      </div>
      {state.positions.length > 0 && (
        <div style={{ fontSize: 11, color: '#8fa0b5', margin: '0 2px 8px', lineHeight: 1.4 }}>
          {t('ammx.spreadInfo')}
        </div>
      )}
      {state.positions.length === 0 && (
        <div style={{ textAlign: 'center', fontSize: 12.5, color: '#999', padding: '10px 0' }}>
          {t('ammx.noPositions')}
        </div>
      )}
      {state.positions.map((pos) => (
        <div key={pos.id} style={{ ...card, marginBottom: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <b style={{ fontSize: 13.5 }}>{pos.baseIcon} {pos.label}</b>
            <span style={{ fontSize: 12, color: '#4caf50' }}>
              +{fmt(pos.earnedQuote, pos.quoteName === 'GRAM' ? 4 : 0)} {pos.quoteIcon}
            </span>
          </div>
          <div style={{ fontSize: 12, color: '#bbb', marginBottom: 6 }}>
            {t('ammx.invested')} {fmt(pos.base, pos.baseName === 'GRAM' ? 4 : 0)} {pos.baseIcon} + {fmt(pos.quote, pos.quoteName === 'GRAM' ? 4 : 0)} {pos.quoteIcon}
            {pos.valueQuote != null && <span style={{ color: '#888' }}> · ≈ {fmt(pos.valueQuote, pos.quoteName === 'GRAM' ? 4 : 0)} {pos.quoteIcon}</span>}
          </div>
          {pos.spreadWeightPct != null && (
            <div style={{ fontSize: 11, marginBottom: 6, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <span style={{ color: pos.spreadWeightPct >= 66 ? '#4caf50' : pos.spreadWeightPct >= 33 ? '#f4b62c' : '#e57373' }}>
                🎯 {t('ammx.nearSpread', { pct: pos.spreadWeightPct })}
              </span>
              {pos.bots != null && <span style={{ color: '#7fb4ff' }}>🤖 {t('ammx.botsWorking', { n: pos.bots })}</span>}
            </div>
          )}
          <button type="button" disabled={busy} onClick={() => withdraw(pos.id)}
            style={{ width: '100%', padding: '9px', fontSize: 13, fontWeight: 700, borderRadius: 8,
              color: 'inherit', border: '1px solid rgba(140,140,140,.4)', background: 'rgba(255,255,255,.05)', cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1 }}>
            {t('ammx.closeBtn')}
          </button>
        </div>
      ))}

      {/* Добавить позицию — быстрый переход к форме открытия новой позиции. */}
      {state.positions.length > 0 && (
        <button type="button"
          disabled={state.positions.length >= state.maxPositions}
          onClick={scrollToForm}
          style={{ width: '100%', padding: '11px', fontSize: 14, fontWeight: 800, borderRadius: 10,
            color: state.positions.length >= state.maxPositions ? '#888' : '#3a2a00',
            border: `2px solid ${state.positions.length >= state.maxPositions ? 'rgba(140,140,140,.4)' : '#ffe9a3'}`,
            cursor: state.positions.length >= state.maxPositions ? 'default' : 'pointer',
            background: state.positions.length >= state.maxPositions
              ? 'rgba(255,255,255,.05)'
              : 'linear-gradient(180deg, #ffe27a 0%, #f4b62c 55%, #d98a1a 100%)',
            marginBottom: 8 }}>
          {state.positions.length >= state.maxPositions
            ? t('ammx.maxReached', { max: state.maxPositions })
            : t('ammx.addPosition')}
        </button>
      )}

      <Aferta text={state.aferta} />
    </div>
  );
}
