// Платные бусты Royal Tap (клиент, 12.12.2026): витрина во вкладке «Бусты», значки на экране тапа,
// поток оплаты через окно CrownPay (window.__crownpay). Сервер: server/tapper-boosts.js.
// Всё лежит в отдельном файле, чтобы не толкаться с правками TapperModal.jsx.
import { useEffect, useState, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import './tapper-boosts.css';

export const BOOST_TXT = {
  ru: {
    bsTitle: 'Усиления за GRAM', bsSoon: 'скоро', bsSoonNote: 'Покупка откроется позже',
    bsBuy: 'Купить', bsOk: 'Готово: усиление выдано', bsWait: 'Сеть ещё не подтвердила оплату, повторно платить не нужно. Если после подтверждения усиление не появится, разберём вручную.',
    bsPaidNot: 'Оплата получена, но усиление не выдано. Администратору отправлено уведомление, разберём вручную. Повторно не платите.',
    bsE_payment_pending: 'Оплата этого усиления уже отправлена, ждём сеть. Повторно платить не нужно',
    bsCancel: 'Оплата отменена в кошельке', bsNoPay: 'Окно оплаты недоступно', bsErr: 'Не удалось оформить покупку',
    bsOfDouble: 'Двойной удар', bsDoubleD: 'Очки за тапы ×2. Срок можно продлевать.',
    bsH1: '1 ч', bsH24: '24 ч', bsH7: '7 дн',
    bsTea: 'Чай', bsTeaD: '+5 «Полных запасов»: энергия до краёв, когда нужно',
    bsSalute: 'Салют', bsSaluteD: '+5 ракет: ×5 очков за тапы на время ракеты',
    bsShield: 'Страховка', bsShieldD: '24 часа: если шар разобьётся, очки в шаре не сгорят', bsShieldTerm: '24 часа',
    bsNight: 'Ночной слуга', bsNightD: '7 дней: слуга копит до 8 часов, пока вас нет', bsNightTerm: '7 дней',
    bsStarter: 'Стартовый набор', bsStarterD: 'Слуга и уровни тапа и энергии до 5. Один раз', bsStarterTerm: 'один раз',
    bsRoyal: 'Королевский набор', bsRoyalD: 'Двойной удар и страховка на 24 часа, +5 запасов и +5 ракет', bsRoyalTerm: '24 часа',
    bsPass: 'Сезонный пропуск', bsPassD: 'До конца сезона: +25% к очкам за тапы, ночной слуга, ежедневно запасы и ракеты в подарок', bsPassTerm: 'до конца сезона',
    bsPrice: '{g} GRAM', bsApprox: '≈ {c} CROWN',
    bsr_season_warning: 'Срок выходит за конец сезона', bsr_starter_used: 'Уже получено', bsr_nothing_to_give: 'Нечего выдавать: у вас уже всё есть',
    bsr_already_active: 'Уже действует', bsr_stock_full: 'Запас полон', bsr_season_over: 'Сезон завершён', bsr_unknown_offer: 'Недоступно сейчас',
    bsWarnT: 'Срок выходит за конец сезона', bsWarnD: 'Усиление действует только до конца сезона: {n} ч из купленного пропадёт. Всё равно купить?',
    bsWarnYes: 'Купить', bsWarnNo: 'Отмена',
    bsQty: 'Количество', bsQtyGot: 'Получите: {n} {u}', bsUnitFill: 'запасов', bsUnitRockets: 'ракет', bsE_bad_qty: 'Укажите количество от 1 до 1000',
    bsPayNote: 'Усиление выдаётся автоматически, как только сеть подтвердит оплату. Оплата с кошелька.',
    bsE_sale_off: 'Продажа пока закрыта', bsE_rate_moved: 'Курс изменился, обновили цены. Попробуйте ещё раз', bsE_no_rate: 'Курс CROWN сейчас недоступен, оплатите в GRAM',
    bsE_season_warning: 'Нужно подтверждение: срок выходит за конец сезона',
    badgeDouble: 'Двойной удар ×2', badgeShield: 'Страховка', badgeNight: 'Ночной слуга', badgePass: 'Пропуск',
    bsInsured: 'Страховка: очки целы', bsDays: 'д', bsHours: 'ч', bsMin: 'м', bsSeason: 'сезон',
  },
  en: {
    bsTitle: 'Boosts for GRAM', bsSoon: 'soon', bsSoonNote: 'Purchases open later',
    bsBuy: 'Buy', bsOk: 'Done: boost granted', bsWait: 'The network has not confirmed the payment yet, do not pay again. If the boost does not appear after confirmation, we will sort it out manually.',
    bsPaidNot: 'Payment received, but the boost was not granted. The administrator has been notified and will sort it out manually. Do not pay again.',
    bsE_payment_pending: 'Payment for this boost has already been sent, waiting for the network. Do not pay again',
    bsCancel: 'Payment cancelled in the wallet', bsNoPay: 'Payment window is unavailable', bsErr: 'Could not create the purchase',
    bsOfDouble: 'Double Strike', bsDoubleD: 'Points per tap ×2. Time can be extended.',
    bsH1: '1 h', bsH24: '24 h', bsH7: '7 d',
    bsTea: 'Tea', bsTeaD: '+5 “Full tank” refills: energy to the brim when you need it',
    bsSalute: 'Salute', bsSaluteD: '+5 rockets: ×5 points per tap while a rocket burns',
    bsShield: 'Insurance', bsShieldD: '24 hours: if the object breaks, the points inside are not lost', bsShieldTerm: '24 hours',
    bsNight: 'Night servant', bsNightD: '7 days: the servant saves up to 8 hours while you are away', bsNightTerm: '7 days',
    bsStarter: 'Starter pack', bsStarterD: 'A servant and tap and energy levels up to 5. One time only', bsStarterTerm: 'one time',
    bsRoyal: 'Royal pack', bsRoyalD: 'Double Strike and Insurance for 24 hours, +5 refills and +5 rockets', bsRoyalTerm: '24 hours',
    bsPass: 'Season pass', bsPassD: 'Until the season ends: +25% points per tap, night servant, daily refills and rockets as a gift', bsPassTerm: 'until season end',
    bsPrice: '{g} GRAM', bsApprox: '≈ {c} CROWN',
    bsr_season_warning: 'Runs past the end of the season', bsr_starter_used: 'Already received', bsr_nothing_to_give: 'Nothing to give: you already have it all',
    bsr_already_active: 'Already active', bsr_stock_full: 'Stock is full', bsr_season_over: 'Season is over', bsr_unknown_offer: 'Not available now',
    bsWarnT: 'Runs past the end of the season', bsWarnD: 'The boost works only until the season ends: {n} h of what you buy will be lost. Buy anyway?',
    bsWarnYes: 'Buy', bsWarnNo: 'Cancel',
    bsQty: 'Quantity', bsQtyGot: 'You get: {n} {u}', bsUnitFill: 'refills', bsUnitRockets: 'rockets', bsE_bad_qty: 'Enter a quantity from 1 to 1000',
    bsPayNote: 'The boost is granted automatically as soon as the network confirms the payment. Paid from your wallet.',
    bsE_sale_off: 'Sales are closed for now', bsE_rate_moved: 'The rate changed, prices updated. Try again', bsE_no_rate: 'CROWN rate is unavailable, pay in GRAM',
    bsE_season_warning: 'Confirmation needed: the term runs past the end of the season',
    badgeDouble: 'Double Strike ×2', badgeShield: 'Insurance', badgeNight: 'Night servant', badgePass: 'Pass',
    bsInsured: 'Insurance: points are safe', bsDays: 'd', bsHours: 'h', bsMin: 'm', bsSeason: 'season',
  },
};

// ── Оформление под скин: рамка, свечение, акцент ──
const THEMES = {
  classic: { bd: '#f2c14e', glow: 'rgba(242,193,78,.55)', ac: '#ffd76a', bg: 'rgba(60,40,8,.88)' },
  ice: { bd: '#8fd8ff', glow: 'rgba(143,216,255,.6)', ac: '#bfe9ff', bg: 'rgba(12,40,70,.88)' },
  goth: { bd: '#b3245f', glow: 'rgba(179,36,95,.6)', ac: '#e3a6ff', bg: 'rgba(30,10,32,.88)' },
  cyber: { bd: '#19f0ff', glow: 'rgba(25,240,255,.6)', ac: '#ff5be3', bg: 'rgba(8,16,40,.88)' },
  zone: { bd: '#9bb24a', glow: 'rgba(155,178,74,.55)', ac: '#d3e07a', bg: 'rgba(28,32,16,.88)' },
  atlantis: { bd: '#2fe0c0', glow: 'rgba(47,224,192,.55)', ac: '#8ffbe6', bg: 'rgba(6,36,48,.88)' },
  coast: { bd: '#ff9a5c', glow: 'rgba(255,154,92,.55)', ac: '#ffd0a8', bg: 'rgba(56,28,16,.88)' },
  istanbul: { bd: '#e0485a', glow: 'rgba(224,72,90,.55)', ac: '#ffd36a', bg: 'rgba(48,14,30,.88)' },
};
export const boostTheme = (id) => THEMES[id] || THEMES.classic;
const themeStyle = (id) => { const t = boostTheme(id); return { '--bd': t.bd, '--glow': t.glow, '--ac': t.ac, '--cbg': t.bg }; };

// ── Картинки: map.json {art:{тема:файл}, fallback}; нет файла — classic, нет и его — эмодзи ──
const EMOJI = { double: '⚡', tea: '🍵', salute: '🎆', shield: '🛡', night: '🌙', starter: '🎁', royal: '👑', pass: '🎫' };
const BASE = '/assets/tapper/boost/';
let mapP = null;
const loadMap = () => {
  if (!mapP) mapP = fetch(BASE + 'map.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((m) => (m && typeof m === 'object' ? m : {}));
  return mapP;
};
function BoostImg({ art, skin, cls = '' }) {
  const [map, setMap] = useState(null);
  const [stage, setStage] = useState(0);
  useEffect(() => { let on = true; loadMap().then((m) => { if (on) setMap(m); }); return () => { on = false; }; }, []);
  useEffect(() => { setStage(0); }, [art, skin]);
  const emo = <span className={`tpb-emo ${cls}`} aria-hidden="true">{EMOJI[art] || '✨'}</span>;
  if (map === null || stage >= 2) return emo;
  const file = stage === 0
    ? ((map[art] && map[art][skin]) || `boost-${art}-${skin}.webp`)
    : ((map[art] && map[art].classic) || `boost-${art}-classic.webp`);
  return <img className={`tpb-img ${cls}`} src={BASE + file} alt="" draggable={false} onError={() => setStage((x) => (x === 0 && skin !== 'classic' ? 1 : 2))} />;
}

// ── Форматы ──
const fmtG = (n) => { const v = Number(n) || 0; return (+v.toFixed(4)).toString().replace('.', ','); };
const fmtC = (n) => Math.round(Number(n) || 0).toLocaleString('ru-RU');
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => (v[k] ?? ''));
function fmtShort(ms, T) {
  const m = Math.max(0, Math.ceil(ms / 60000));
  if (m >= 1440) return `${Math.floor(m / 1440)}${T.bsDays}`;
  if (m >= 60) return `${Math.floor(m / 60)}${T.bsHours}`;
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function fmtLeft(ms, T) {
  const m = Math.max(0, Math.ceil(ms / 60000));
  if (m >= 1440) return `${Math.floor(m / 1440)}${T.bsDays} ${Math.floor((m % 1440) / 60)}${T.bsHours}`;
  if (m >= 60) return `${Math.floor(m / 60)}${T.bsHours} ${m % 60}${T.bsMin}`;
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// остаток мс с поправкой на время, прошедшее с ответа сервера
export const boostLeft = (s, key, sAt) => {
  const ms = s && s.boosts && s.boosts[key];
  return ms > 0 ? ms - (Date.now() - (sAt || Date.now())) : 0;
};

// ── Значки активных бустов на экране тапа ──
export function BoostBadges({ s, sAt, skin, T, dock, lift }) {
  const [, tick] = useState(0);
  const any = !!(s && s.boosts && (s.boosts.doubleMs > 0 || s.boosts.shieldMs > 0 || s.boosts.nightMs > 0 || s.boosts.passMs > 0));
  useEffect(() => { if (!any) return undefined; const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, [any]);
  if (!any) return null;
  const list = [
    ['doubleMs', 'double', T.badgeDouble, '×2'],
    ['shieldMs', 'shield', T.badgeShield, ''],
    ['nightMs', 'night', T.badgeNight, ''],
    ['passMs', 'pass', T.badgePass, ''],
  ].map(([k, art, name, x]) => ({ k, art, name, x, left: boostLeft(s, k, sAt) })).filter((b) => b.left > 0);
  if (!list.length) return null;
  return (
    <div className={`tpb-badges ${dock ? 'tpb-badges--dock' : ''} ${dock && lift ? 'tpb-badges--lift' : ''}`} style={themeStyle(skin)} aria-live="off">
      {list.map((b) => (
        <div key={b.k} className={`tpb-badge tpb-badge--${b.art}`} title={`${b.name}: ${fmtLeft(b.left, T)}`}>
          <span className="tpb-badge-ic">{EMOJI[b.art]}</span>
          <span className="tpb-badge-t">{b.x}{b.x ? ' ' : ''}{b.k === 'passMs' ? T.bsSeason : fmtShort(b.left, T)}</span>
        </div>
      ))}
    </div>
  );
}

// кольцо страховки вокруг шара (кладётся внутрь .tp-kick)
export const ShieldRing = ({ on, skin }) => (on ? <span className="tpb-ring" style={themeStyle(skin)} aria-hidden="true" /> : null);

// ── Витрина ──
const OFFER_TXT = {
  tea: ['bsTea', 'bsTeaD', null], salute: ['bsSalute', 'bsSaluteD', null], shield24h: ['bsShield', 'bsShieldD', 'bsShieldTerm'],
  night7d: ['bsNight', 'bsNightD', 'bsNightTerm'], starter: ['bsStarter', 'bsStarterD', 'bsStarterTerm'],
  royal24h: ['bsRoyal', 'bsRoyalD', 'bsRoyalTerm'], pass: ['bsPass', 'bsPassD', 'bsPassTerm'],
};
const DOUBLE_IDS = [['double1h', 'bsH1'], ['double24h', 'bsH24'], ['double7d', 'bsH7']];
const ORDER = ['royal24h', 'double', 'shield24h', 'night7d', 'tea', 'salute', 'starter', 'pass'];

export function BoostShop({ api, skin, T, say, onGranted }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(null);
  const [qtys, setQtys] = useState({});
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const load = useCallback(() => api('/boost/offers').then((j) => { if (alive.current && j && j.ok) setData(j); return j; }).catch(() => null), [api]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);

  const reasonText = (o) => (o.reason ? (T['bsr_' + o.reason] || T.bsr_unknown_offer) : '');
  const maxOf = (o) => Math.max(1, Math.min(o.maxQty || 1, 1000));
  const qOf = (o) => { if (!o.multi) return 1; const v = parseInt(qtys[o.id], 10); return Math.max(1, Math.min(maxOf(o), Number.isFinite(v) ? v : 1)); };
  const setQ = (o, v) => setQtys((m) => ({ ...m, [o.id]: String(Math.max(1, Math.min(maxOf(o), v))) }));

  const run = async (o, confirm) => {
    if (busy || !data) return;
    const host = window.__crownpay;
    if (!host) { say(T.bsNoPay, 'bad'); return; }
    const nameOf = (id) => (id.startsWith('double') ? `${T.bsOfDouble} ${T[(DOUBLE_IDS.find((d) => d[0] === id) || [])[1]] || ''}` : T[(OFFER_TXT[id] || [])[0]] || id);
    const qty = qOf(o);
    const title = nameOf(o.id) + (qty > 1 ? ` ×${qty}` : '');
    setBusy(true);
    try {
      const crownOk = data.pay && data.pay.crown && o.crown > 0;
      const choice = await host.prompt({
        title, gram: data.pay && data.pay.gram ? +(o.gram * qty).toFixed(9) : 0, crown: crownOk ? o.crown * qty : 0,
        rate: data.rate ? data.rate.crownPerGram : 0, note: T.bsPayNote,
      });
      if (!choice) return;
      const wallet = host.wallet();
      if (!wallet) { host.needWallet(); return; }
      const q = await api('/boost/quote', { offer: o.id, pay: choice, wallet, confirm: !!confirm, theme: skin || 'classic', qty });
      if (!q || q.ok === false) {
        host.done(false, T['bsE_' + (q && q.error)] || T['bsr_' + (q && q.error)] || T.bsErr);
        load();
        return;
      }
      const qq = { ...q, pay: choice, title };
      try { await host.send(qq); } catch { host.done(false, T.bsCancel); return; }
      host.waiting(qq);
      host.onWaitClose = () => { if (alive.current) setBusy(false); };   // окно закрыли: витрина снова доступна, выдача придёт сама
      await api('/boost/sent', { qid: q.qid }).catch(() => null); // пока платёж в сети, второй счёт на это усиление не выдаётся
      const t0 = Date.now();
      let granted = false, paidNot = false;
      while (alive.current && Date.now() - t0 < 600000) {
        await new Promise((r) => setTimeout(r, 2500));
        const st = await api('/boost/status/' + q.qid).catch(() => null);
        if (st && st.ok && (st.status === 'granted')) { granted = true; break; }
        if (st && st.ok && String(st.status).startsWith('paid_')) { paidNot = true; break; }
      }
      host.onWaitClose = null;
      if (granted) { host.done(true, T.bsOk); haptic(); setQtys({}); if (onGranted) onGranted(); }
      else if (paidNot || (host.isOpen && host.isOpen())) host.done(false, paidNot ? T.bsPaidNot : T.bsWait);
      load();
    } catch (e) {
      host.done(false, T.bsErr);
    } finally { if (alive.current) setBusy(false); }
  };
  const buy = (o) => {
    if (o.warn && o.warn.lostHours > 0 && o.reason === 'season_warning') { setAsk({ o, hours: o.warn.lostHours }); return; }
    run(o, false);
  };

  if (!data) return null;
  const byId = Object.fromEntries((data.offers || []).map((o) => [o.id, o]));
  const sale = !!data.sale;
  const priceEl = (o, n = 1) => (
    <span className="tpb-price"><b>{fill(T.bsPrice, { g: fmtG(o.gram * n) })}</b>{data.pay && data.pay.crown && o.crown > 0 && <small>{fill(T.bsApprox, { c: fmtC(o.crown * n) })}</small>}</span>
  );
  const canBuy = (o) => sale && o && (o.sellable || o.reason === 'season_warning') && !busy;
  const cards = ORDER.map((key) => {
    if (key === 'double') {
      const list = DOUBLE_IDS.map(([id, tk]) => [byId[id], tk]).filter(([o]) => o);
      if (!list.length) return null;
      const anyOk = list.some(([o]) => o.sellable || o.reason === 'season_warning');
      const reasonAll = !anyOk ? reasonText(list[0][0]) : '';
      return (
        <div key={key} className={`tpb-card tpb-card--group ${!anyOk ? 'tpb-card--off' : ''}`} style={themeStyle(skin)}>
          <BoostImg art="double" skin={skin} />
          <div className="tpb-body"><b>{T.bsOfDouble}</b><small>{T.bsDoubleD}</small>{reasonAll && <em className="tpb-reason">{reasonAll}</em>}</div>
          <div className="tpb-terms">
            {list.map(([o, tk]) => (
              <button key={o.id} type="button" className="tpb-term" disabled={!canBuy(o)} onClick={() => buy(o)}>
                <span className="tpb-term-n">{T[tk]}</span>{priceEl(o)}
                {o.reason === 'season_warning' && <i className="tpb-warn">!</i>}
              </button>
            ))}
          </div>
        </div>
      );
    }
    const o = byId[key];
    if (!o) return null;
    const [nk, dk, tk] = OFFER_TXT[key];
    const off = !(o.sellable || o.reason === 'season_warning');
    const q = qOf(o);
    const got = o.multi ? ((o.effects && (o.effects.rockets || o.effects.fill)) || 0) * q : 0;
    return (
      <div key={key} className={`tpb-card ${off ? 'tpb-card--off' : ''} ${o.multi ? 'tpb-card--multi' : ''}`} style={themeStyle(skin)}>
        <BoostImg art={o.art} skin={skin} />
        <div className="tpb-body">
          <b>{T[nk]}{tk && <span className="tpb-term-tag">{T[tk]}</span>}</b>
          <small>{T[dk]}</small>
          {o.multi && <small className="tpb-got">{fill(T.bsQtyGot, { n: got, u: o.effects && o.effects.rockets ? T.bsUnitRockets : T.bsUnitFill })}</small>}
          {o.reason && <em className="tpb-reason">{reasonText(o)}</em>}
        </div>
        {o.multi && (
          <div className="tpb-qty">
            <button type="button" className="tpb-q-b" disabled={!canBuy(o) || q <= 1} onClick={() => setQ(o, q - 1)} aria-label="-">−</button>
            <input className="tpb-q-in" inputMode="numeric" pattern="[0-9]*" maxLength={4} aria-label={T.bsQty} disabled={!canBuy(o)} value={qtys[o.id] ?? '1'}
              onChange={(e) => setQtys((m) => ({ ...m, [o.id]: e.target.value.replace(/\D/g, '').slice(0, 4) }))} onBlur={() => setQ(o, q)} />
            <button type="button" className="tpb-q-b" disabled={!canBuy(o) || q >= maxOf(o)} onClick={() => setQ(o, q + 1)} aria-label="+">+</button>
            {[5, 10, 50].map((n) => <button key={n} type="button" className="tpb-q-chip" disabled={!canBuy(o) || n > maxOf(o)} onClick={() => setQ(o, n)}>{n}</button>)}
          </div>
        )}
        <button type="button" className="tpb-buy" disabled={!canBuy(o)} onClick={() => buy(o)}>
          {sale ? priceEl(o, q) : <span className="tpb-price"><b>{T.bsSoon}</b></span>}
        </button>
      </div>
    );
  });
  return (
    <section className="tpb-shop" style={themeStyle(skin)}>
      <h3 className="tp-h tp-h--row"><span>{T.bsTitle}</span>{!sale && <small>{T.bsSoon}</small>}</h3>
      {!sale && <div className="tpb-soon">{T.bsSoonNote}</div>}
      <div className="tpb-list">{cards}</div>
      {ask && createPortal(
        <div className="tpb-ask" onClick={() => setAsk(null)}>
          <div className="tpb-ask-box" style={themeStyle(skin)} onClick={(e) => e.stopPropagation()}>
            <b>{T.bsWarnT}</b>
            <p>{fill(T.bsWarnD, { n: ask.hours })}</p>
            <div className="tpb-ask-btns">
              <button type="button" onClick={() => setAsk(null)}>{T.bsWarnNo}</button>
              <button type="button" className="tpb-ask-yes" onClick={() => { const o = ask.o; setAsk(null); run(o, true); }}>{T.bsWarnYes}</button>
            </div>
          </div>
        </div>, document.body)}
    </section>
  );
}
function haptic() { try { window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('success'); } catch { /* */ } }
