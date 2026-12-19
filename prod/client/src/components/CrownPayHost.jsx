// CrownPay — окно оплаты покупки с кошелька: «в GRAM» или «в CROWN» (TON Connect).
// Работает в паре с перехватчиком в api.js (crownPayFlow): api.js спрашивает цену,
// зовёт window.__crownpay.prompt(), потом send()/waiting()/done(). Показывается
// только тем, кому сервер вернул crownpay.enabled (пока владелец).
import React, { useEffect, useRef, useState } from 'react';
import { useTonConnectUI, useTonWallet } from '@tonconnect/ui-react';
import { useT } from '../i18n';
import { crownPayText } from './crownPayText';

const fmt = (n, d = 2) => {
  const v = Number(n) || 0;
  return v >= 1000 ? Math.round(v).toLocaleString('ru-RU') : (+v.toFixed(d)).toString();
};

export default function CrownPayHost() {
  const { lang } = useT();
  const X = crownPayText(lang);
  const xRef = useRef(X); xRef.current = X;
  const [tonConnectUI] = useTonConnectUI();
  const wallet = useTonWallet();
  const walletRef = useRef(wallet);
  walletRef.current = wallet;
  const [ui, setUi] = useState(null);
  const resolver = useRef(null);
  const uiRef = useRef(null);
  uiRef.current = ui;

  useEffect(() => {
    window.__crownpay = {
      prompt: (info) => new Promise((resolve) => { resolver.current = resolve; setUi({ mode: 'choose', ...info }); }),
      wallet: () => (walletRef.current && walletRef.current.account && walletRef.current.account.address) || '',
      needWallet: (msg) => {
        setUi({ mode: 'done', ok: false, msg: msg || xRef.current('need') });
        try { tonConnectUI.openModal(); } catch { /* ignore */ }
      },
      send: async (q) => {
        setUi({ mode: 'sending', gift: q.gift, gram: q.gram, crown: q.crown, pay: q.pay, title: q.title });
        await tonConnectUI.sendTransaction({
          validUntil: Math.floor(Date.now() / 1000) + 600,
          messages: [{ address: q.to, amount: q.amount, payload: q.payload }],
        });
      },
      waiting: (q) => setUi({ mode: 'waiting', gift: q.gift, gram: q.gram, crown: q.crown, pay: q.pay, title: q.title }),
      done: (ok, msg) => setUi({ mode: 'done', ok, msg }),
      isOpen: () => !!uiRef.current,
    };
    return () => { delete window.__crownpay; };
  }, [tonConnectUI]);

  useEffect(() => {
    if (ui && ui.mode === 'done' && ui.ok) { const t = setTimeout(() => setUi(null), 5000); return () => clearTimeout(t); }
    return undefined;
  }, [ui]);

  const pick = (choice) => {
    const r = resolver.current; resolver.current = null;
    if (!choice) setUi(null);
    if (r) r(choice);
  };

  if (!ui) return null;
  const S = {
    ov: { position: 'fixed', inset: 0, zIndex: 100001, background: 'rgba(4,8,16,.78)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 },
    box: { width: 'min(360px, 94vw)', background: 'linear-gradient(180deg,#1c2238,#0f1424)', border: '1px solid rgba(212,160,23,.55)', borderRadius: 16, padding: 18, color: '#e8ecf7', boxShadow: '0 18px 48px rgba(0,0,0,.6)', fontFamily: 'inherit' },
    h: { fontSize: 17, fontWeight: 800, textAlign: 'center', marginBottom: 6 },
    sub: { fontSize: 12.5, color: '#9aa3b8', textAlign: 'center', marginBottom: 14, lineHeight: 1.4 },
    btn: { display: 'block', width: '100%', padding: '13px 12px', borderRadius: 12, border: 'none', fontWeight: 800, fontSize: 15, marginBottom: 10, cursor: 'pointer' },
    gram: { background: 'linear-gradient(180deg,#3d8bff,#1f5fd6)', color: '#fff' },
    crown: { background: 'linear-gradient(180deg,#f2c94c,#c99a12)', color: '#1b1400' },
    cancel: { background: 'rgba(255,255,255,.08)', color: '#c9d0e0', marginBottom: 0 },
    small: { display: 'block', fontSize: 11.5, fontWeight: 600, opacity: .85, marginTop: 2 },
  };
  const title = ui.title || X('buy');
  return (
    <div style={S.ov} onClick={() => { if (ui.mode === 'choose') pick(null); if (ui.mode === 'done') setUi(null); }}>
      <div style={S.box} onClick={(e) => e.stopPropagation()}>
        {ui.mode === 'choose' && (
          <>
            <div style={S.h}>👑 {title}</div>
            <div style={S.sub}>{ui.note ? ui.note : X('sub')}{ui.rate > 0 && <><br />{X('rate', { r: fmt(ui.rate, 2) })}</>}</div>
            {!(ui.gram <= 0) && <button style={{ ...S.btn, ...S.gram }} onClick={() => pick('gram')}>{X('payG', { g: fmt(ui.gram, 4) })}<span style={S.small}>{X('fromG')}</span></button>}
            {!(ui.crown <= 0) && <button style={{ ...S.btn, ...S.crown }} onClick={() => pick('crown')}>{X('payC', { c: fmt(ui.crown, 0) })}<span style={S.small}>{X('fromC')}</span></button>}
            <button style={{ ...S.btn, ...S.cancel }} onClick={() => pick(null)}>{X('cancel')}</button>
          </>
        )}
        {ui.mode === 'sending' && (
          <>
            <div style={S.h}>{X('confirm')}</div>
            <div style={S.sub}>{title}<br />{ui.pay === 'crown' ? `${fmt(ui.crown, 0)} CROWN` : `${fmt(ui.gram, 4)} GRAM`}<br /><br />{X('confirmD')}</div>
            <button style={{ ...S.btn, ...S.cancel }} onClick={() => setUi(null)}>{X('close')}</button>
          </>
        )}
        {ui.mode === 'waiting' && (
          <>
            <div style={S.h}>⏳ {X('wait')}</div>
            <div style={S.sub}>{title}<br />{X(ui.gift ? 'waitGift' : 'waitBuy')}</div>
            <button style={{ ...S.btn, ...S.cancel }} onClick={() => { const h = window.__crownpay; if (h && h.onWaitClose) { const f = h.onWaitClose; h.onWaitClose = null; try { f(); } catch { /* */ } } setUi(null); }}>{X('close')}</button>
          </>
        )}
        {ui.mode === 'done' && (
          <>
            <div style={S.h}>{ui.ok ? '✅ ' + X('ok') : '⚠️ ' + X('warn')}</div>
            <div style={S.sub}>{ui.msg}</div>
            <button style={{ ...S.btn, ...S.cancel }} onClick={() => setUi(null)}>{X('okBtn')}</button>
          </>
        )}
      </div>
    </div>
  );
}
