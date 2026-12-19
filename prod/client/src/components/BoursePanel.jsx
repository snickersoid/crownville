import { useState, useEffect, useCallback, useRef } from 'react';
import * as api from '../api';
import { ConductorBanner } from './AmmPanel';
import PairPicker from './PairPicker';
import { useT } from '../i18n/index.jsx';

// Биржа — стакан/order-book (задача Олега, voice 2026-08-24). Отдельный отдел
// банка: вход 5 GRAM, ставишь лимитные заявки в СТАКАН по выбранной цене. Чем
// ближе цена заявки к спреду (mid) — тем выше доход. Оферта — это игра.

const fmt = (n, d = 0) => {
  const v = Number(n) || 0;
  return d > 0 ? v.toLocaleString('ru-RU', { maximumFractionDigits: d }) : Math.floor(v).toLocaleString('ru-RU');
};
const fmtPrice = (n, pair) => {
  const v = Number(n) || 0;
  return v.toLocaleString('ru-RU', { maximumFractionDigits: pair === 'gold_ton' ? 10 : 4 });
};

function Aferta({ text }) {
  return (
    <div style={{ marginTop: 10, padding: '8px 10px', borderRadius: 8, fontSize: 11, lineHeight: 1.4,
      color: '#b9a15f', background: 'rgba(180,150,60,.08)', border: '1px solid rgba(180,150,60,.25)' }}>
      ⚠️ {text}
    </div>
  );
}

export default function BoursePanel({ onReload, setError, setSuccess }) {
  const { t } = useT();
  const [state, setState] = useState(null);
  const [hub, setHub] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pair, setPair] = useState('gold_ton');
  const [side, setSide] = useState('bid');
  const [price, setPrice] = useState('');
  const [size, setSize] = useState('');
  const pairRef = useRef(pair);
  const pollRef = useRef(null);

  const load = useCallback(async (silent, p) => {
    try {
      const r = await api.bourseState(p || pairRef.current);
      if (r && r.bourse) setState(r.bourse);
      if (r && r.hub) setHub(r.hub);
    } catch (e) {
      if (!silent) setError && setError(e.message || t('boux.errLoad'));
    } finally {
      setLoading(false);
    }
  }, [setError]);

  useEffect(() => { pairRef.current = pair; }, [pair]);

  useEffect(() => {
    load();
    pollRef.current = setInterval(() => load(true), 4000);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [load]);

  const curPair = state?.pairs?.find((p) => p.pair === pair) || null;

  // Смена пары/стороны: подстроить дефолты.
  const onPairChange = (val) => {
    setPair(val); pairRef.current = val;
    const cp = state?.pairs?.find((p) => p.pair === val);
    const sides = cp?.sides || ['bid'];
    if (!sides.includes(side)) setSide(sides[0]);
    setPrice(''); setSize('');
    load(true, val);
  };

  const enter = async () => {
    setBusy(true); setError && setError(null); setSuccess && setSuccess(null);
    try {
      const r = await api.bourseEnter();
      if (r?.error) { setError && setError(r.error); }
      else { setSuccess && setSuccess(t('boux.opened')); await load(); onReload && onReload(); }
    } catch (e) { setError && setError(e.message || t('boux.errPay')); }
    finally { setBusy(false); }
  };

  // «К спреду» — подставить цену у mid (максимальный доход).
  const setSpread = () => { if (curPair?.price != null) setPrice(String(curPair.price)); };

  const place = async () => {
    if (!curPair) return;
    setBusy(true); setError && setError(null); setSuccess && setSuccess(null);
    try {
      const r = await api.boursePlace(pair, side, Number(price) || 0, Number(size) || 0);
      if (r?.error) { setError && setError(r.error); }
      else { setSuccess && setSuccess(t('boux.orderPlaced', { yield: r.order?.yieldPct })); setPrice(''); setSize(''); await load(); onReload && onReload(); }
    } catch (e) { setError && setError(e.message || t('boux.errPlace')); }
    finally { setBusy(false); }
  };

  const cancel = async (id) => {
    setBusy(true); setError && setError(null); setSuccess && setSuccess(null);
    try {
      const r = await api.bourseCancel(id);
      if (r?.error) { setError && setError(r.error); }
      else {
        setSuccess && setSuccess(t('boux.orderCancelled', { amt: fmt(r.returnedAmt, 4), kind: r.returnedKind, earned: fmt(r.earnedQuote, 4), quote: r.quoteName }));
        await load(); onReload && onReload();
      }
    } catch (e) { setError && setError(e.message || t('boux.errCancel')); }
    finally { setBusy(false); }
  };

  if (loading && !state) return <div style={{ textAlign: 'center', padding: 20, color: '#aaa' }}>{t('boux.loading')}</div>;
  if (!state) return <div style={{ textAlign: 'center', padding: 20, color: '#e57373' }}>{t('boux.loadFail')}</div>;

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
          <div style={{ fontSize: 34, marginBottom: 6 }}>📊</div>
          <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 6 }}>{t('boux.title')}</div>
          <div style={{ fontSize: 12.5, lineHeight: 1.5, color: '#cbb98a' }}>
            {t('boux.intro1')} <b>{t('boux.introBook')}</b> {t('boux.intro2')}
            <b>{t('boux.introSpread')}</b>{t('boux.intro3', { mult: state.maxProxMult, base: state.baseYieldPct })}
          </div>
          <button type="button" disabled={busy} onClick={enter}
            style={{ marginTop: 12, width: '100%', padding: '14px 12px', fontSize: 17, fontWeight: 900, borderRadius: 12,
              color: '#3a2a00', border: '2px solid #ffe9a3', cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1,
              background: 'linear-gradient(180deg, #ffe27a 0%, #f4b62c 55%, #d98a1a 100%)',
              boxShadow: '0 0 18px rgba(255,200,70,.55)' }}>
            {t('boux.openBtn', { ton: state.entryTon })}
          </button>
          <div style={{ marginTop: 8, fontSize: 11.5, color: '#999' }}>
            {t('boux.youHave')} <b style={{ color: state.tons >= state.entryTon ? '#4caf50' : '#e57373' }}>{fmt(state.tons, 4)} 💎 GRAM</b>
          </div>
        </div>
        <Aferta text={state.aferta} />
      </div>
    );
  }

  const book = state.book;
  const sides = curPair?.sides || ['bid'];

  // ── Стакан ──
  const bookRow = (lvl, kind) => (
    <div key={kind + lvl.price} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5,
      padding: '2px 6px', borderRadius: 4,
      background: lvl.mine ? 'rgba(244,182,44,.18)' : 'transparent',
      color: kind === 'ask' ? '#e88' : '#8d8' }}>
      <span style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtPrice(lvl.price, pair)}</span>
      <span style={{ color: '#999', fontVariantNumeric: 'tabular-nums' }}>
        {lvl.mine ? '★ ' : ''}{fmt(lvl.size, curPair?.base === 'gold' ? 0 : 1)}
      </span>
    </div>
  );

  return (
    <div style={{ padding: '4px 2px' }}>
      <ConductorBanner hub={hub} />
      {/* Выбор пары */}
      <PairPicker pairs={state.pairs} value={pair} onChange={onPairChange} />

      {/* Стакан */}
      <div style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <b style={{ fontSize: 13 }}>📊 {t('boux.book')}</b>
          <span style={{ fontSize: 11, color: '#999' }}>{t('boux.corridor')} {book ? book.spreadPct : '—'}%</span>
        </div>
        {book ? (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: '#777', padding: '0 6px 3px' }}>
              <span>{t('boux.price')} ({curPair?.quoteName})</span><span>{t('boux.volume')} ({curPair?.baseName})</span>
            </div>
            {book.asks.map((l) => bookRow(l, 'ask'))}
            <div style={{ textAlign: 'center', fontSize: 12.5, fontWeight: 800, color: gold, padding: '4px 0', borderTop: '1px dashed rgba(140,140,140,.3)', borderBottom: '1px dashed rgba(140,140,140,.3)', margin: '3px 0' }}>
              {t('boux.spread')} · {fmtPrice(book.mid, pair)}
            </div>
            {book.bids.map((l) => bookRow(l, 'bid'))}
          </>
        ) : (
          <div style={{ textAlign: 'center', color: '#999', fontSize: 12, padding: '8px 0' }}>{t('boux.rateWarming')}</div>
        )}
      </div>

      {/* Новая заявка */}
      <div style={card}>
        <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 8 }}>➕ {t('boux.newOrder')}</div>

        <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
          {sides.includes('bid') && (
            <button type="button" onClick={() => setSide('bid')}
              style={{ flex: 1, padding: '8px', borderRadius: 8, fontWeight: 700, fontSize: 12.5, cursor: 'pointer',
                border: `1px solid ${side === 'bid' ? '#4caf50' : 'rgba(140,140,140,.4)'}`,
                background: side === 'bid' ? 'rgba(76,175,80,.18)' : 'rgba(255,255,255,.05)', color: 'inherit' }}>
              🟢 {t('boux.buyBid')}
            </button>
          )}
          {sides.includes('ask') && (
            <button type="button" onClick={() => setSide('ask')}
              style={{ flex: 1, padding: '8px', borderRadius: 8, fontWeight: 700, fontSize: 12.5, cursor: 'pointer',
                border: `1px solid ${side === 'ask' ? '#e57373' : 'rgba(140,140,140,.4)'}`,
                background: side === 'ask' ? 'rgba(229,115,115,.18)' : 'rgba(255,255,255,.05)', color: 'inherit' }}>
              🔴 {t('boux.sellAsk')}
            </button>
          )}
        </div>

        {curPair && (
          <>
            <div style={{ fontSize: 11, color: '#888', marginBottom: 6, textAlign: 'center' }}>
              {t('boux.corridorLabel')} {curPair.bandMin != null ? `${fmtPrice(curPair.bandMin, pair)} … ${fmtPrice(curPair.bandMax, pair)}` : '—'} {curPair.quoteName}
            </div>

            <div style={{ marginBottom: 6 }}>
              <div style={{ fontSize: 11.5, color: '#999', marginBottom: 3 }}>{t('boux.orderPrice', { quote: curPair.quoteName, base: curPair.baseName })}</div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input type="number" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0" style={inputStyle} />
                <button type="button" style={smallBtn} onClick={setSpread}>{t('boux.atSpread')}</button>
              </div>
            </div>

            <div style={{ marginBottom: 8 }}>
              <div style={{ fontSize: 11.5, color: '#999', marginBottom: 3 }}>
                {t('boux.volumeLabel', { icon: curPair.baseIcon, base: curPair.baseName })}
                <span style={{ color: '#777' }}> · {t('boux.have')} {side === 'bid' && curPair.quote === 'ton'
                  ? `${fmt(curPair.balQuote, 4)} ${curPair.quoteName}`
                  : `${fmt(side === 'bid' ? curPair.balQuote : curPair.balBase, 0)} ${side === 'bid' ? curPair.quoteName : curPair.baseName}`}</span>
              </div>
              <input type="number" inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} placeholder="0" style={inputStyle} />
            </div>

            <div style={{ fontSize: 11, color: '#888', marginBottom: 8 }}>
              {side === 'bid'
                ? <>{t('boux.reserves', { kind: curPair.quoteName })} <b>{fmt((Number(price) || 0) * (Number(size) || 0), curPair.quote === 'ton' ? 4 : 0)}</b>. </>
                : <>{t('boux.reserves', { kind: curPair.baseName })} <b>{fmt(Number(size) || 0, 0)}</b>. </>}
              {t('boux.reserveHint', { mult: state.maxProxMult })}
            </div>

            <button type="button" disabled={busy || curPair.price == null} onClick={place}
              style={{ width: '100%', padding: '12px', fontSize: 15, fontWeight: 800, borderRadius: 10,
                color: '#3a2a00', border: '2px solid #ffe9a3', cursor: busy ? 'default' : 'pointer', opacity: (busy || curPair.price == null) ? 0.55 : 1,
                background: 'linear-gradient(180deg, #ffe27a 0%, #f4b62c 55%, #d98a1a 100%)' }}>
              📊 {t('boux.placeBtn')}
            </button>
          </>
        )}
      </div>

      {/* Мои заявки */}
      <div style={{ fontSize: 13, fontWeight: 700, margin: '4px 2px 8px', color: '#cbb98a' }}>
        {t('boux.myOrders', { n: state.orders.length, max: state.maxOrders })}
      </div>
      {state.orders.length === 0 && (
        <div style={{ textAlign: 'center', fontSize: 12.5, color: '#999', padding: '10px 0' }}>
          {t('boux.noOrders')}
        </div>
      )}
      {state.orders.map((o) => (
        <div key={o.id} style={{ ...card, marginBottom: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <b style={{ fontSize: 13.5 }}>
              {o.side === 'bid' ? '🟢' : '🔴'} {o.baseIcon} {o.label}
            </b>
            <span style={{ fontSize: 12, color: '#4caf50' }}>+{fmt(o.earnedQuote, o.quoteName === 'GRAM' ? 4 : 0)} {o.quoteIcon}</span>
          </div>
          <div style={{ fontSize: 12, color: '#bbb', marginBottom: 6 }}>
            {o.side === 'bid' ? t('boux.buy') : t('boux.sell')} {fmt(o.baseSize, 0)} {o.baseIcon} @ {fmtPrice(o.price, o.pair)} {o.quoteIcon}
            <span style={{ color: '#f4b62c' }}> · {t('boux.perDay', { yield: o.yieldPct })}</span>
          </div>
          <button type="button" disabled={busy} onClick={() => cancel(o.id)}
            style={{ width: '100%', padding: '9px', fontSize: 13, fontWeight: 700, borderRadius: 8,
              color: 'inherit', border: '1px solid rgba(140,140,140,.4)', background: 'rgba(255,255,255,.05)', cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1 }}>
            {t('boux.cancelBtn')}
          </button>
        </div>
      ))}

      <Aferta text={state.aferta} />
    </div>
  );
}
