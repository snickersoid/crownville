import { useState, useEffect, useCallback } from 'react';
import * as api from '../api';
import { useT } from '../i18n/index.jsx';

// Кредиты банка под залог NFTrelikt / HydraNFT (СТЕЙДЖ, задача Олега 2026-08-21).
// Всё внутри вкладки «Кредиты» банка. Везде висит оферта, что это игра.

const fmt = (n) => Math.floor(Number(n) || 0).toLocaleString('ru-RU');

function Aferta({ text }) {
  const { t } = useT();
  return (
    <div style={{ marginTop: 10, padding: '8px 10px', borderRadius: 8, fontSize: 11, lineHeight: 1.4,
      color: '#b9a15f', background: 'rgba(180,150,60,.08)', border: '1px solid rgba(180,150,60,.25)' }}>
      ⚠️ {text || t('credx.afertaDefault')}
    </div>
  );
}

// Выбор до 5 предметов в залог из доступных.
function CollateralPicker({ available, maxSlots, onConfirm, confirmLabel, busy, note }) {
  const { t } = useT();
  const [picked, setPicked] = useState([]);
  const keyOf = (a) => `${a.artType}:${a.instanceId}`;
  const toggle = (a) => {
    const k = keyOf(a);
    setPicked((p) => p.includes(k) ? p.filter((x) => x !== k) : (p.length >= maxSlots ? p : [...p, k]));
  };
  const chosen = available.filter((a) => picked.includes(keyOf(a)));
  const total = chosen.reduce((s, a) => s + (a.value || 0), 0);
  const slots = Array.from({ length: maxSlots });
  const canTake = !(busy || chosen.length < 1);

  // Крупная золотая кнопка «Взять кредит» — по просьбе Олега стоит НАД списком NFT.
  const takeBtn = (
    <>
      <div style={{ fontSize: 15, fontWeight: 800, margin: '4px 0 8px', textAlign: 'center' }}>
        {t('credx.loanAmount')} <span style={{ color: '#f4b62c' }}>{fmt(total)} 🪙</span>
      </div>
      <button type="button" disabled={!canTake}
        onClick={() => onConfirm(chosen.map((a) => ({ artType: a.artType, instanceId: a.instanceId })))}
        style={{
          width: '100%', boxSizing: 'border-box', padding: '18px 12px', marginBottom: 10,
          fontSize: 19, fontWeight: 900, letterSpacing: '.3px', borderRadius: 14,
          color: '#3a2a00', border: '2px solid #ffe9a3',
          background: 'linear-gradient(180deg, #ffe27a 0%, #f4b62c 55%, #d98a1a 100%)',
          boxShadow: '0 0 22px rgba(255,200,70,.7), 0 4px 12px rgba(0,0,0,.35)',
          textShadow: '0 1px 0 rgba(255,255,255,.4)',
          cursor: canTake ? 'pointer' : 'default', opacity: canTake ? 1 : 0.5 }}>
        {confirmLabel}
      </button>
    </>
  );

  return (
    <div>
      <div style={{ fontSize: 12, color: '#999', marginBottom: 6 }}>
        {t('credx.pledgeRange', { max: maxSlots, count: picked.length })}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${maxSlots}, 1fr)`, gap: 6, marginBottom: 8 }}>
        {slots.map((_, i) => {
          const a = chosen[i];
          return (
            <div key={i} style={{ aspectRatio: '1', borderRadius: 8, border: `1px dashed ${a ? 'rgba(76,175,80,.6)' : 'rgba(140,140,140,.4)'}`,
              display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
              background: a ? 'rgba(76,175,80,.08)' : 'rgba(140,140,140,.05)' }}>
              {a ? <img src={a.img} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span style={{ color: '#666', fontSize: 20 }}>+</span>}
            </div>
          );
        })}
      </div>
      {note}
      {takeBtn}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
        {available.length === 0 && <div style={{ color: '#888', fontSize: 12, textAlign: 'center', padding: 8 }}>{t('credx.noCollateralItems')}</div>}
        {available.map((a) => {
          const on = picked.includes(keyOf(a));
          return (
            <div key={keyOf(a)} onClick={() => !busy && toggle(a)}
              style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 6, borderRadius: 8, cursor: 'pointer',
                border: `1px solid ${on ? 'rgba(76,175,80,.6)' : 'rgba(140,140,140,.3)'}`,
                background: on ? 'rgba(76,175,80,.12)' : 'transparent' }}>
              <img src={a.img} alt="" style={{ width: 40, height: 40, borderRadius: 6, objectFit: 'cover' }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>{a.name}</div>
                <div style={{ fontSize: 12, color: '#c9a94a' }}>{t('credx.valuation', { sum: fmt(a.value) })} 🪙</div>
              </div>
              <span style={{ fontSize: 18 }}>{on ? '✅' : '⬜'}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Полоса слотов залога: открытые / занятые / закрытые (за GRAM) + кнопка открыть следующий.
function SlotsBar({ access, busy, run, confirm }) {
  const { t } = useT();
  const max = access.maxSlots || 5;
  const unlocked = access.unlockedSlots || 1;
  const used = access.pledgedCount || 0;
  const nextSlot = access.nextSlot;
  const nextTon = access.nextSlotTon;
  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontSize: 12, color: '#999', marginBottom: 6 }}>
        {t('credx.slotsUnlockedPre')}<b style={{ color: '#c9a94a' }}>{unlocked}</b>{t('credx.slotsOf', { max })}<b>{used}</b>{t('credx.slotsFirstFree')}
      </div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        {Array.from({ length: max }).map((_, i) => {
          const n = i + 1;
          const isOpen = n <= unlocked;
          const isUsed = n <= used;
          return (
            <div key={n} style={{ flex: 1, aspectRatio: '1', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 18, border: `1px solid ${isUsed ? 'rgba(224,122,95,.6)' : isOpen ? 'rgba(76,175,80,.5)' : 'rgba(140,140,140,.35)'}`,
              background: isUsed ? 'rgba(224,122,95,.12)' : isOpen ? 'rgba(76,175,80,.08)' : 'rgba(140,140,140,.05)',
              color: isUsed ? '#e07a5f' : isOpen ? '#4caf50' : '#777' }}>
              {isUsed ? '🔒' : isOpen ? '✓' : '➕'}
            </div>
          );
        })}
      </div>
      {nextSlot && (
        <button className="bank-deposit__btn" disabled={busy}
          style={{ background: 'linear-gradient(180deg, #ffe082 0%, #f6c945 55%, #e0a92e 100%)', color: '#3a2a08',
            fontWeight: 800, border: '1px solid #f6c945', boxShadow: '0 0 12px rgba(246,201,69,.55)' }}
          onClick={() => confirm(t('credx.unlockSlotConfirm', { slot: nextSlot, ton: nextTon }),
            () => run(() => api.creditUnlockSlot(), t('credx.slotOpened', { slot: nextSlot })))}>
          ➕ {t('credx.unlockSlotBtn', { slot: nextSlot, ton: nextTon })}
        </button>
      )}
    </div>
  );
}

function Countdown({ until }) {
  const { t } = useT();
  const [, setTick] = useState(0);
  useEffect(() => { const id = setInterval(() => setTick((x) => x + 1), 1000); return () => clearInterval(id); }, []);
  const left = Math.max(0, (until || 0) - Math.floor(Date.now() / 1000));
  const h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), s = left % 60;
  if (left <= 0) return <span>{t('credx.soon')}</span>;
  return <span>{h > 0 ? t('credx.cdHours', { h }) : ''}{t('credx.cdMinSec', { m, s })}</span>;
}

// Плашка частичного/авто-погашения: долю тела выбираешь НАЖАТИЕМ (не сразу списывает),
// потом либо гасишь выбранное разово, либо включаешь тумблер «Списывать автоматически».
function AutoRepayPlate({ loan, busy, run, confirm, partialApi = api.creditBankPartialRepay, autoApi = api.creditBankAutoRepay }) {
  const { t } = useT();
  const [pct, setPct] = useState(loan.autoRepayPct || 0.01);
  const auto = !!loan.autoRepay;
  const bodyCut = Math.round(loan.principal * pct);
  const sum = loan.debtInterest + bodyCut;

  // Выбор доли: локально подсвечиваем; если авто уже включено — сразу сохраняем на сервере.
  const choose = (p) => {
    setPct(p);
    if (auto && !busy) run(() => autoApi(loan.id, true, p), t('credx.autoRepaySet', { pct: (p * 100).toFixed(0) }));
  };
  const toggleAuto = () => {
    if (busy) return;
    const next = !auto;
    run(() => autoApi(loan.id, next, pct),
      next ? t('credx.autoRepayOn', { pct: (pct * 100).toFixed(0) }) : t('credx.autoRepayOff'));
  };

  return (
    <div style={{ marginTop: 8, padding: '8px 10px', borderRadius: 10, background: 'rgba(76,175,80,.06)', border: '1px solid rgba(76,175,80,.3)' }}>
      <div style={{ fontSize: 12, color: '#9ccc9e', fontWeight: 600, marginBottom: 6 }}>
        ⚙️ {t('credx.repayInterestPlusBody')}
      </div>
      <div style={{ fontSize: 11, color: '#999', marginBottom: 8 }}>
        {t('credx.repayBodyHint', { interest: fmt(loan.debtInterest) })}
      </div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        {[0.01, 0.05, 0.10].map((p) => {
          const on = Math.abs(p - pct) < 1e-9;
          const s = loan.debtInterest + Math.round(loan.principal * p);
          return (
            <button key={p} type="button" disabled={busy} onClick={() => choose(p)}
              style={{ flex: 1, padding: '8px 2px', fontSize: 12, borderRadius: 8, cursor: 'pointer',
                border: `1px solid ${on ? '#c9a94a' : 'rgba(140,140,140,.35)'}`,
                background: on ? 'rgba(201,169,74,.18)' : 'transparent',
                color: on ? '#f0d98a' : 'inherit', fontWeight: on ? 700 : 500 }}>
              {(p * 100).toFixed(0)}%<br /><span style={{ fontSize: 10, color: '#bbb' }}>{fmt(s)} 🪙</span>
            </button>
          );
        })}
      </div>
      <button className="bank-deposit__btn" disabled={busy || sum <= 0}
        onClick={() => confirm(t('credx.partialRepayConfirm', { interest: fmt(loan.debtInterest), pct: (pct * 100).toFixed(0), body: fmt(bodyCut), sum: fmt(sum) }),
          () => run(() => partialApi(loan.id, pct), t('credx.partialRepayOk', { sum: fmt(sum) })))}>
        💰 {t('credx.repaySelected', { sum: fmt(sum) })}
      </button>

      {/* Тумблер авто-списания */}
      <div onClick={toggleAuto}
        style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8, padding: '8px 10px', borderRadius: 10, cursor: busy ? 'default' : 'pointer',
          border: `1px solid ${auto ? 'rgba(76,175,80,.6)' : 'rgba(140,140,140,.3)'}`, background: auto ? 'rgba(76,175,80,.12)' : 'transparent' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: auto ? '#9ccc9e' : '#ddd' }}>🔁 {t('credx.autoRepayToggle')}</div>
          <div style={{ fontSize: 11, color: '#999' }}>{t('credx.autoRepayToggleHint', { pct: (pct * 100).toFixed(0) })}</div>
        </div>
        <div style={{ width: 42, height: 24, borderRadius: 12, flexShrink: 0, position: 'relative', transition: 'background .15s',
          background: auto ? '#4caf50' : 'rgba(140,140,140,.45)' }}>
          <div style={{ position: 'absolute', top: 2, left: auto ? 20 : 2, width: 20, height: 20, borderRadius: '50%', background: '#fff', transition: 'left .15s' }} />
        </div>
      </div>
    </div>
  );
}

export default function CreditPanel({ onReload, setError, setSuccess, creditTier = 0 }) {
  const { t } = useT();
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState('home'); // home | bank | private
  const [showTerms, setShowTerms] = useState(false);
  const [privTab, setPrivTab] = useState('take'); // take | give
  const [mineTab, setMineTab] = useState('taken'); // taken (взял кредит) | given (дал кредит)
  const [takeOffer, setTakeOffer] = useState(null); // offer being taken (collateral picker)
  const [offerForm, setOfferForm] = useState({ collType: 'relikt', amount: '', ratePerDay: '1', termDays: '7' });
  const [bankTermDays, setBankTermDays] = useState(30); // срок кредита банка, выбирает заёмщик (Olegka 21.08)

  const load = useCallback(async () => {
    try { const d = await api.getCreditState(); setState(d); }
    catch (e) { setError?.(e.message); }
  }, [setError]);
  useEffect(() => { load(); }, [load]);

  const run = async (fn, okMsg) => {
    setBusy(true); setError?.(null); setSuccess?.(null);
    try {
      await fn();
      if (okMsg) { setSuccess?.(okMsg); setTimeout(() => setSuccess?.(null), 2500); }
      await load(); onReload?.();
    } catch (e) { setError?.(e.data?.error || e.message); }
    finally { setBusy(false); }
  };

  const confirm = (msg, cb) => {
    const tg = typeof window !== 'undefined' ? window.Telegram?.WebApp : null;
    if (tg?.showConfirm) { tg.showConfirm(msg, (ok) => ok && cb()); return; }
    if (typeof window !== 'undefined' && window.confirm(msg)) cb();
  };

  // ── Карточки кредитов (переиспользуются в разделе «Мои кредиты») ──
  const renderBankLoanCard = (l) => (
    <div key={l.id} style={{ border: '1px solid rgba(140,140,140,.3)', borderRadius: 10, padding: 10, marginBottom: 8 }}>
      <div style={{ fontSize: 11, color: '#c9a94a', fontWeight: 700, marginBottom: 4 }}>🏦 {t('credx.bankLoan')}</div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
        {l.collateral.map((c, i) => <img key={i} src={c.img} alt="" style={{ width: 34, height: 34, borderRadius: 6, objectFit: 'cover' }} />)}
      </div>
      <div style={{ fontSize: 13 }}>{t('credx.principalRate', { sum: fmt(l.principal), rate: (l.ratePerDay * 100).toFixed(1) })}{l.termDays ? t('credx.termSuffix', { days: l.termDays }) : ''}</div>
      {!l.repaidAt ? (
        <>
          <div style={{ fontSize: 13, margin: '4px 0' }}>{t('credx.dueNow')} <b style={{ color: '#e07a5f' }}>{fmt(l.debtTotal)} 🪙</b> <span style={{ color: '#999', fontSize: 12 }}>{t('credx.interestPart', { sum: fmt(l.debtInterest) })}</span></div>
          {l.dueAt && !l.overdue && (
            <div style={{ fontSize: 12, color: '#b9a15f', marginBottom: 4 }}>⏳ {t('credx.dueInPre')}<Countdown until={l.dueAt} />{t('credx.dueBankOwnsSuffix')}</div>
          )}
          {l.overdue && (
            <div style={{ fontSize: 12, color: '#e07a5f', marginBottom: 4 }}>⚠️ {t('credx.overdueBankOwns')}</div>
          )}
          <button className="bank-deposit__btn bank-deposit__btn--mature" disabled={busy || l.overdue}
            onClick={() => confirm(t('credx.repayLoanConfirm', { sum: fmt(l.debtTotal) }), () => run(() => api.creditBankRepay(l.id), t('credx.bankRepaid')))}>
            💰 {t('credx.repay', { sum: fmt(l.debtTotal) })}
          </button>
          {!l.overdue && <AutoRepayPlate loan={l} busy={busy} run={run} confirm={confirm} />}
        </>
      ) : (
        <div style={{ fontSize: 12, color: '#4caf50', marginTop: 4 }}>
          ✅ {t('credx.repaidReturnPre')}<Countdown until={l.returnDueAt} />{t('credx.repaidReturnSuffix')}
        </div>
      )}
    </div>
  );

  const renderPrivateLoanCard = (o) => (
    <div key={o.id} style={{ border: '1px solid rgba(140,140,140,.3)', borderRadius: 10, padding: 10, marginBottom: 8 }}>
      <div style={{ fontSize: 11, color: '#c9a94a', fontWeight: 700, marginBottom: 4 }}>🤝 {t('credx.privateLoan')}</div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
        {(o.collateral || []).map((c, i) => <img key={i} src={c.img} alt="" style={{ width: 34, height: 34, borderRadius: 6, objectFit: 'cover' }} />)}
      </div>
      <div style={{ fontSize: 13 }}>{t('credx.takenFrom', { sum: fmt(o.amount), rate: (o.ratePerDay * 100).toFixed(2), lender: o.lenderName })}</div>
      <div style={{ fontSize: 13, margin: '4px 0' }}>{t('credx.toReturn')} <b style={{ color: '#e07a5f' }}>{fmt(o.debtTotal)} 🪙</b> {o.overdue && <span style={{ color: '#e07a5f' }}>{t('credx.overdueDot')}</span>}</div>
      {o.dueAt && !o.overdue && (
        <div style={{ fontSize: 12, color: '#b9a15f', marginBottom: 4 }}>⏳ {t('credx.dueInPre')}<Countdown until={o.dueAt} />{t('credx.dueLenderGetsSuffix')}</div>
      )}
      {o.overdue && (
        <div style={{ fontSize: 12, color: '#e07a5f', marginBottom: 4 }}>⚠️ {t('credx.overdueLenderGets')}</div>
      )}
      <button className="bank-deposit__btn bank-deposit__btn--mature" disabled={busy || o.overdue}
        onClick={() => confirm(t('credx.repayLoanConfirm', { sum: fmt(o.debtTotal) }), () => run(() => api.creditPrivateRepay(o.id), t('credx.privateRepaid')))}>
        💰 {t('credx.repay', { sum: fmt(o.debtTotal) })}
      </button>
      {!o.overdue && (
        <AutoRepayPlate loan={{ ...o, principal: o.amount }} busy={busy} run={run} confirm={confirm}
          partialApi={api.creditPrivatePartialRepay} autoApi={api.creditPrivateAutoRepay} />
      )}
    </div>
  );

  const renderMyOfferCard = (o) => (
    <div key={o.id} style={{ border: '1px solid rgba(140,140,140,.3)', borderRadius: 10, padding: 10, marginBottom: 8 }}>
      <div style={{ fontSize: 13 }}>💰 {t('credx.offerLine', { sum: fmt(o.amount), rate: (o.ratePerDay * 100).toFixed(2), days: o.termDays })}</div>
      {!o.takenBy ? (
        <button className="bank-deposit__btn" disabled={busy} style={{ marginTop: 6 }}
          onClick={() => run(() => api.creditPrivateCancel(o.id), t('credx.offerCancelled'))}>{t('credx.cancelOffer')}</button>
      ) : (
        <div style={{ fontSize: 12, marginTop: 4 }}>
          {t('credx.issuedTo', { name: o.takenByName })} {t('credx.toReturn')} <b style={{ color: '#4caf50' }}>{fmt(o.debtTotal)} 🪙</b>. {o.overdue && <span style={{ color: '#e07a5f' }}>{t('credx.overdueBang')}</span>}
          {o.overdue && <button className="bank-deposit__btn bank-deposit__btn--mature" disabled={busy} style={{ marginTop: 6 }}
            onClick={() => confirm(t('credx.claimCollateralConfirm'), () => run(() => api.creditPrivateClaim(o.id), t('credx.collateralClaimed')))}>{t('credx.claimCollateral')}</button>}
        </div>
      )}
    </div>
  );

  if (!state) return <div style={{ textAlign: 'center', color: '#888', padding: 16 }}>{t('credx.loading')}</div>;
  const bank = state.bank || {};
  const priv = state.private || {};
  const access = bank.access || priv.access || {};

  // Гейт по штату кредитного отдела (Olegka 2026-08-21): 10 — кредит у банка,
  // 20 — +кредит у людей, 30 — +давать в кредит. Тир 0 — отдел закрыт.
  if ((creditTier || 0) < 1) {
    return (
      <div>
        <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8, color: '#c9a94a' }}>📜 {t('credx.deptTitle')}</div>
        <div style={{ textAlign: 'center', fontSize: 13, lineHeight: 1.5, padding: '12px 10px', borderRadius: 10, color: '#e0b050', background: 'rgba(224,176,80,.08)', border: '1px solid rgba(224,176,80,.3)' }}>
          🔒 {t('credx.deptClosedPre')}<b>≥10</b>{t('credx.deptClosedMid')}<b>{t('credx.deptStaffTab')}</b>{t('credx.deptClosedSuffix')}
          <div style={{ marginTop: 8, fontSize: 12, color: '#bbb' }}>
            {t('credx.deptTiers')}
          </div>
        </div>
      </div>
    );
  }

  // ── Вход в кредитный отдел за 0.1 GRAM (одноразово) ──
  if (!access.entryPaid) {
    return (
      <div>
        <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8, color: '#c9a94a' }}>🏦 {t('credx.deptTitleBank')}</div>
        <div style={{ fontSize: 13, color: '#bbb', lineHeight: 1.5, marginBottom: 12 }}>
          {t('credx.entryIntroPre')}<b>NFT Relikt</b>, <b>HydraNFT</b>{t('credx.entryIntroOr')}<b>{t('credx.legendaryArtifactGen')}</b>{t('credx.entryIntroMid')}<b style={{ color: '#4fc3f7' }}>{t('credx.tonAmount', { ton: access.entryTon ?? 0.1 })}</b>{t('credx.entryIntroSuffix')}
        </div>
        <div style={{ fontSize: 12, color: '#999', marginBottom: 12 }}>
          {t('credx.entryBalancePre')}<b style={{ color: '#4fc3f7' }}>{t('credx.tonAmount', { ton: (access.tons ?? 0).toFixed(2) })}</b>{t('credx.entryBalanceSuffix')}
        </div>
        <button className="bank-deposit__btn bank-deposit__btn--mature" disabled={busy}
          onClick={() => confirm(t('credx.entryConfirm', { ton: access.entryTon ?? 0.1 }),
            () => run(() => api.creditEnter(), t('credx.entryPaid')))}>
          💳 {t('credx.enterFor', { ton: access.entryTon ?? 0.1 })}
        </button>
        <Aferta text={bank.aferta} />
      </div>
    );
  }

  const TermsBtn = (
    <button type="button" onClick={() => setShowTerms(true)}
      style={{ background: 'none', border: '1px solid rgba(180,150,60,.4)', color: '#c9a94a', borderRadius: 8, padding: '6px 10px', fontSize: 12, cursor: 'pointer' }}>
      📜 {t('credx.termsBtn')}
    </button>
  );

  return (
    <div>
      {/* Хлебные крошки / назад */}
      {view !== 'home' && (
        <button type="button" onClick={() => { setView('home'); setTakeOffer(null); }}
          style={{ background: 'none', border: 'none', color: '#c9a94a', cursor: 'pointer', fontSize: 13, marginBottom: 6 }}>
          ← {t('credx.backToCredits')}
        </button>
      )}

      {/* ГЛАВНАЯ */}
      {view === 'home' && (
        <div>
          <div style={{ fontSize: 13, color: '#bbb', lineHeight: 1.5, marginBottom: 12 }}>
            {t('credx.homeIntroPre')}<b style={{ color: '#c9a94a' }}>{t('credx.rate2pct')}</b>{t('credx.homeIntroMid')}<b>NFT&nbsp;Relikt</b>, <b>HydraNFT</b>{t('credx.homeIntroOr')}<b>{t('credx.legendaryArtifact')}</b>{t('credx.homeIntroSuffix')}
          </div>
          {(() => {
            // Симметричные кнопки: банк — золотая, частное лицо — серебристая.
            const baseBtn = {
              width: '100%', boxSizing: 'border-box', padding: '14px 12px', marginBottom: 10,
              fontSize: 15, fontWeight: 800, letterSpacing: '.2px', borderRadius: 12,
              cursor: 'pointer', textShadow: '0 1px 0 rgba(255,255,255,.4)',
            };
            const goldBtn = {
              ...baseBtn, color: '#3a2a00', border: '2px solid #ffe9a3',
              background: 'linear-gradient(180deg, #ffdd66 0%, #f4b62c 55%, #d98a1a 100%)',
              boxShadow: '0 0 18px rgba(255,200,70,.6), 0 3px 10px rgba(0,0,0,.35)',
            };
            const silverBtn = {
              ...baseBtn, color: '#2a2f3a', border: '2px solid #eef2f7',
              background: 'linear-gradient(180deg, #f4f7fb 0%, #c7ced8 55%, #9aa4b2 100%)',
              boxShadow: '0 0 16px rgba(200,210,225,.55), 0 3px 10px rgba(0,0,0,.35)',
            };
            return (
              <>
                <button type="button" style={goldBtn} onClick={() => setView('bank')}>
                  🏦 {t('credx.homeBankBtn')}
                </button>
                <button type="button" style={silverBtn} onClick={() => setView('private')}>
                  🤝 {t('credx.homePrivateBtn')}
                </button>
                {(() => {
                  const cntTaken = (bank.loans?.length || 0) + (priv.myLoans?.length || 0);
                  const cntGiven = (priv.myOffers?.length || 0);
                  const total = cntTaken + cntGiven;
                  const mineBtn = {
                    ...baseBtn, color: '#e8e2cf', border: '2px solid rgba(201,169,74,.6)',
                    background: 'linear-gradient(180deg, #3a3320 0%, #2a2617 100%)',
                    boxShadow: '0 3px 10px rgba(0,0,0,.35)', textShadow: 'none',
                  };
                  return (
                    <button type="button" style={mineBtn} onClick={() => setView('mine')}>
                      📋 {t('credx.myLoans')}{total > 0 ? ` (${total})` : ''}
                    </button>
                  );
                })()}
              </>
            );
          })()}
          <div style={{ textAlign: 'center' }}>{TermsBtn}</div>
          <Aferta text={bank.aferta} />
        </div>
      )}

      {/* БАНК */}
      {view === 'bank' && (
        <div>
          <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 8 }}>🏦 {t('credx.bankViewTitle')}</div>

          {bank.loans?.length > 0 && (
            <div style={{ fontSize: 12, color: '#8fbf6f', marginBottom: 10, padding: '6px 8px', borderRadius: 8, background: 'rgba(76,175,80,.06)', border: '1px solid rgba(76,175,80,.25)' }}>
              📋 {t('credx.activeLoansHintPre')}<b>{t('credx.myLoansQuoted')}</b>{t('credx.activeLoansHintSuffix')}
            </div>
          )}

          <div className="bank-panel__section-title">{t('credx.takeNewLoan')}</div>
          <div style={{ fontSize: 12, color: '#999', marginBottom: 6 }}>
            {t('credx.bankValuations', { relikt: fmt(bank.values?.relikt), hydra: fmt(bank.values?.hydra), legendary: fmt(bank.values?.legendary) })}
          </div>
          <SlotsBar access={access} busy={busy} run={run} confirm={confirm} />
          {bank.takeCapacity <= 0 ? (
            <div style={{ fontSize: 12, color: '#e07a5f', textAlign: 'center', padding: 10, border: '1px solid rgba(224,122,95,.35)', borderRadius: 8 }}>
              {t('credx.allSlotsBusy')}
            </div>
          ) : (
          <>
          {/* Выбор срока кредита (до 1 месяца) — Olegka 21.08 */}
          <div style={{ marginBottom: 10 }}>
            <div style={{ fontSize: 12, color: '#c9a94a', marginBottom: 6 }}>{t('credx.loanTermQuestion')}</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {(bank.termOptions || [{ days: 1, label: t('credx.term1day') }, { days: 7, label: t('credx.term1week') }, { days: 14, label: t('credx.term2weeks') }, { days: 30, label: t('credx.term1month') }]).map((to) => {
                const active = bankTermDays === to.days;
                return (
                  <button key={to.days} type="button" onClick={() => setBankTermDays(to.days)}
                    style={{
                      flex: '1 1 40%', minWidth: 90, padding: '8px 6px', borderRadius: 8, cursor: 'pointer',
                      fontSize: 13, fontWeight: active ? 800 : 600,
                      color: active ? '#2a2416' : '#d8cfa8',
                      border: active ? '2px solid #ffd76b' : '1px solid rgba(180,150,60,.4)',
                      background: active ? 'linear-gradient(180deg,#ffe07a,#d3a63a)' : 'rgba(60,52,30,.35)',
                      boxShadow: active ? '0 0 12px rgba(255,200,70,.5)' : 'none',
                    }}>
                    {to.label}
                  </button>
                );
              })}
            </div>
            <div style={{ fontSize: 11, color: '#999', marginTop: 4 }}>{t('credx.lateBankOwns')}</div>
          </div>
          <CollateralPicker
            available={bank.available || []}
            maxSlots={Math.min(bank.takeCapacity ?? 1, bank.available?.length || 0) || 1}
            busy={busy}
            confirmLabel={t('credx.takeLoanFor', { term: (bank.termOptions || []).find((to) => to.days === bankTermDays)?.label || t('credx.daysShort', { days: bankTermDays }) })}
            onConfirm={(items) => confirm(t('credx.takeLoanConfirm', { term: (bank.termOptions || []).find((to) => to.days === bankTermDays)?.label || t('credx.daysShort', { days: bankTermDays }) }), () => run(() => api.creditBankTake(items, bankTermDays), t('credx.loanIssued')))}
          />
          </>
          )}
          <div style={{ textAlign: 'center', marginTop: 10 }}>{TermsBtn}</div>
          <Aferta text={bank.aferta} />
        </div>
      )}

      {/* ЧАСТНОЕ ЛИЦО */}
      {view === 'private' && (
        <div>
          <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 8 }}>🤝 {t('credx.privateViewTitle')}</div>
          <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
            {[['take', t('credx.tabTake')], ['give', t('credx.tabGive')]].map(([k, lbl]) => (
              <button key={k} type="button" onClick={() => { setPrivTab(k); setTakeOffer(null); }}
                style={{ flex: 1, padding: '6px 4px', borderRadius: 8, fontSize: 12, cursor: 'pointer',
                  border: `1px solid ${privTab === k ? '#c9a94a' : 'rgba(140,140,140,.3)'}`,
                  background: privTab === k ? 'rgba(201,169,74,.15)' : 'transparent', color: 'inherit' }}>
                {lbl}
              </button>
            ))}
          </div>

          {/* Гейт: брать кредит у людей — с 20 сотрудников кредитного отдела */}
          {privTab === 'take' && creditTier < 2 && (
            <div style={{ textAlign: 'center', fontSize: 13, lineHeight: 1.5, padding: '12px 10px', borderRadius: 10, color: '#e0b050', background: 'rgba(224,176,80,.08)', border: '1px solid rgba(224,176,80,.3)' }}>
              🔒 {t('credx.gateTakePeoplePre')}<b>20</b>{t('credx.gateTakePeopleSuffix')}
            </div>
          )}

          {/* ВЗЯТЬ: рынок оферт кредиторов */}
          {privTab === 'take' && creditTier >= 2 && !takeOffer && (
            <div>
              <div style={{ fontSize: 12, color: '#999', marginBottom: 6 }}>{t('credx.lendersOffer', { rate: (priv.minRate * 100).toFixed(1) })}</div>
              {(priv.market || []).length === 0 && <div style={{ color: '#888', fontSize: 12, textAlign: 'center', padding: 12 }}>{t('credx.noOffers')}</div>}
              {(priv.market || []).map((o) => (
                <div key={o.id} style={{ border: '1px solid rgba(140,140,140,.3)', borderRadius: 10, padding: 10, marginBottom: 8 }}>
                  <div style={{ fontSize: 13 }}>💰 <b>{fmt(o.amount)} 🪙</b> {t('credx.marketRatePre')}<b style={{ color: '#c9a94a' }}>{t('credx.ratePerDay', { rate: (o.ratePerDay * 100).toFixed(2) })}</b>{t('credx.marketDaysSuffix', { days: o.termDays })}</div>
                  <div style={{ fontSize: 12, color: '#999', margin: '2px 0 6px' }}>{t('credx.fromLenderCollateral', { lender: o.lenderName, collateral: o.collType === 'any' ? t('credx.collAny') : (o.collType === 'relikt' ? t('credx.collRelikt') : o.collType === 'hydra' ? t('credx.collHydra') : t('credx.collLegendary')) })}</div>
                  <button className="bank-deposit__btn bank-deposit__btn--mature" disabled={busy} onClick={() => setTakeOffer(o)}>{t('credx.takeThisLoan')}</button>
                </div>
              ))}
            </div>
          )}

          {/* ВЗЯТЬ: выбор залога под конкретную оферту */}
          {privTab === 'take' && creditTier >= 2 && takeOffer && (
            <div>
              <button type="button" onClick={() => setTakeOffer(null)} style={{ background: 'none', border: 'none', color: '#c9a94a', cursor: 'pointer', fontSize: 13, marginBottom: 6 }}>← {t('credx.backToOffers')}</button>
              <div style={{ fontSize: 13, marginBottom: 8 }}>{t('credx.offerSummary', { sum: fmt(takeOffer.amount), rate: (takeOffer.ratePerDay * 100).toFixed(2), days: takeOffer.termDays })}</div>
              <SlotsBar access={access} busy={busy} run={run} confirm={confirm} />
              <CollateralPicker
                available={(priv.available || []).filter((a) => takeOffer.collType === 'any' || a.artType === takeOffer.collType)}
                maxSlots={Math.max(1, priv.takeCapacity ?? 1)} busy={busy} confirmLabel={t('credx.pledgeAndTake')}
                note={<div style={{ fontSize: 11, color: '#b9a15f', marginBottom: 4 }}>{t('credx.pledgeNote')}</div>}
                onConfirm={(items) => confirm(t('credx.takePrivateConfirm'), () => run(() => api.creditPrivateTake(takeOffer.id, items).then(() => setTakeOffer(null)), t('credx.loanReceived')))}
              />
            </div>
          )}

          {/* Гейт: давать в кредит — с 30 сотрудников кредитного отдела */}
          {privTab === 'give' && creditTier < 3 && (
            <div style={{ textAlign: 'center', fontSize: 13, lineHeight: 1.5, padding: '12px 10px', borderRadius: 10, color: '#e0b050', background: 'rgba(224,176,80,.08)', border: '1px solid rgba(224,176,80,.3)' }}>
              🔒 {t('credx.gateGivePre')}<b>30</b>{t('credx.gateGiveSuffix')}
            </div>
          )}

          {/* ДАТЬ: форма + мои оферты */}
          {privTab === 'give' && creditTier >= 3 && (
            <div>
              <div style={{ fontSize: 12, color: '#999', marginBottom: 8 }}>{t('credx.giveIntro')}</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 10 }}>
                <div>
                  <div style={{ fontSize: 11, color: '#c9a94a', fontWeight: 600, marginBottom: 4 }}>{t('credx.collateralYouAccept')}</div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {[['relikt', t('credx.collReliktShort')], ['hydra', t('credx.collHydra')], ['legendary', t('credx.collLegendaryShort')], ['any', t('credx.collAnyShort')]].map(([k, lbl]) => (
                      <button key={k} type="button" onClick={() => setOfferForm((f) => ({ ...f, collType: k }))}
                        style={{ flex: 1, padding: '6px 2px', borderRadius: 8, fontSize: 11, cursor: 'pointer',
                          border: `1px solid ${offerForm.collType === k ? '#c9a94a' : 'rgba(140,140,140,.3)'}`,
                          background: offerForm.collType === k ? 'rgba(201,169,74,.15)' : 'transparent', color: 'inherit' }}>{lbl}</button>
                    ))}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 11, color: '#c9a94a', fontWeight: 600, marginBottom: 4 }}>💰 {t('credx.howMuchGold')}</div>
                  <input type="number" inputMode="numeric" placeholder={t('credx.amountPlaceholder')} value={offerForm.amount}
                    onChange={(e) => setOfferForm((f) => ({ ...f, amount: e.target.value }))}
                    style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 8, border: '1px solid rgba(140,140,140,.35)', background: 'transparent', color: 'inherit', fontSize: 13 }} />
                  <div style={{ fontSize: 11, color: '#8fbf6f', marginTop: 4 }}>💡 {t('credx.minAmountHint', { min: (priv.minAmount || 100000000).toLocaleString('ru-RU') })}</div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 11, color: '#c9a94a', fontWeight: 600, marginBottom: 4 }}>📈 {t('credx.rateLabel')}</div>
                    <input type="number" inputMode="decimal" placeholder={t('credx.ratePlaceholder')} value={offerForm.ratePerDay}
                      onChange={(e) => setOfferForm((f) => ({ ...f, ratePerDay: e.target.value }))}
                      style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 8, border: '1px solid rgba(140,140,140,.35)', background: 'transparent', color: 'inherit', fontSize: 13 }} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 11, color: '#c9a94a', fontWeight: 600, marginBottom: 4 }}>⏳ {t('credx.termLabel')}</div>
                    <input type="number" inputMode="numeric" placeholder={t('credx.termPlaceholder')} value={offerForm.termDays}
                      onChange={(e) => setOfferForm((f) => ({ ...f, termDays: e.target.value }))}
                      style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 8, border: '1px solid rgba(140,140,140,.35)', background: 'transparent', color: 'inherit', fontSize: 13 }} />
                  </div>
                </div>
                <button className="bank-deposit__btn" disabled={busy || !(+offerForm.amount >= (priv.minAmount || 100000000))}
                  style={{ width: '100%', padding: '15px 12px', fontSize: 17, fontWeight: 800, letterSpacing: '.3px',
                    color: '#3a2a00', border: '2px solid #ffe9a3', borderRadius: 12,
                    background: 'linear-gradient(180deg, #ffdd66 0%, #f4b62c 55%, #d98a1a 100%)',
                    boxShadow: '0 0 18px rgba(255,200,70,.75), 0 3px 10px rgba(0,0,0,.35)',
                    textShadow: '0 1px 0 rgba(255,255,255,.35)', cursor: busy ? 'default' : 'pointer' }}
                  onClick={() => run(() => api.creditPrivateOffer(offerForm.collType, +offerForm.amount, (+offerForm.ratePerDay) / 100, +offerForm.termDays), t('credx.offerPublished'))}>
                  📢 {t('credx.publishOffer')}
                </button>
              </div>
              {(priv.myOffers || []).length > 0 && (
                <div style={{ fontSize: 12, color: '#8fbf6f', padding: '6px 8px', borderRadius: 8, background: 'rgba(76,175,80,.06)', border: '1px solid rgba(76,175,80,.25)' }}>
                  📋 {t('credx.myOffersHintPre')}<b>{t('credx.myOffersHintPath')}</b>{t('credx.myOffersHintSuffix')}
                </div>
              )}
            </div>
          )}

          <div style={{ textAlign: 'center', marginTop: 10 }}>{TermsBtn}</div>
          <Aferta text={priv.aferta} />
        </div>
      )}

      {/* МОИ КРЕДИТЫ: взял / дал */}
      {view === 'mine' && (
        <div>
          <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 8 }}>📋 {t('credx.myLoans')}</div>
          <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
            {[['taken', t('credx.tabTaken')], ['given', t('credx.tabGiven')]].map(([k, lbl]) => (
              <button key={k} type="button" onClick={() => setMineTab(k)}
                style={{ flex: 1, padding: '8px 4px', borderRadius: 8, fontSize: 13, fontWeight: mineTab === k ? 700 : 500, cursor: 'pointer',
                  border: `1px solid ${mineTab === k ? '#c9a94a' : 'rgba(140,140,140,.3)'}`,
                  background: mineTab === k ? 'rgba(201,169,74,.15)' : 'transparent', color: 'inherit' }}>
                {lbl}
              </button>
            ))}
          </div>

          {/* ВЗЯЛ КРЕДИТ: кредиты банка + частные, где я заёмщик */}
          {mineTab === 'taken' && (
            <div>
              {(bank.loans || []).length === 0 && (priv.myLoans || []).length === 0 && (
                <div style={{ color: '#888', fontSize: 12, textAlign: 'center', padding: 12 }}>{t('credx.noTakenLoans')}</div>
              )}
              {(bank.loans || []).map(renderBankLoanCard)}
              {(priv.myLoans || []).map(renderPrivateLoanCard)}
            </div>
          )}

          {/* ДАЛ КРЕДИТ: мои оферты, где я кредитор */}
          {mineTab === 'given' && (
            <div>
              {(priv.myOffers || []).length === 0 && (
                <div style={{ color: '#888', fontSize: 12, textAlign: 'center', padding: 12 }}>{t('credx.noGivenLoans')}</div>
              )}
              {(priv.myOffers || []).map(renderMyOfferCard)}
            </div>
          )}

          <div style={{ textAlign: 'center', marginTop: 10 }}>{TermsBtn}</div>
          <Aferta text={priv.aferta} />
        </div>
      )}

      {/* Модалка условий */}
      {showTerms && (
        <div onClick={() => setShowTerms(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.7)', zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#1e1a14', border: '1px solid rgba(201,169,74,.4)', borderRadius: 14, padding: 18, maxWidth: 420, maxHeight: '80vh', overflowY: 'auto' }}>
            <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 10, color: '#c9a94a' }}>📜 {t('credx.termsBtn')}</div>
            <ul style={{ fontSize: 13, lineHeight: 1.6, paddingLeft: 18, margin: 0, color: '#ddd' }}>
              <li>{t('credx.termsEntryPre')}<b>0.1 GRAM</b>{t('credx.termsEntrySuffix')}</li>
              <li>{t('credx.termsAccrualPre')}<b>{t('credx.termsEvery24h')}</b>{t('credx.termsAccrualSuffix')}</li>
              <li>{t('credx.termsMaxPre')}<b>{t('credx.termsMax5Bold')}</b>{t('credx.termsMaxSuffix')}</li>
              <li>{t('credx.termsBankRatePre')}<b>{t('credx.rate2pct')}</b>{t('credx.termsBankRateSuffix')}</li>
              <li>{t('credx.termsValuationPre')}<b>200&nbsp;000&nbsp;000</b>{t('credx.termsValShield')}<b>150&nbsp;000&nbsp;000</b>{t('credx.termsValHydra')}<b>100&nbsp;000&nbsp;000</b>{t('credx.termsValLegend')}<b>70&nbsp;000</b>{t('credx.termsValMid')} <b>{t('credx.termsValChangeBold')}</b> {t('credx.termsValSuffix')}</li>
              <li>{t('credx.termsPledgedPre')}<b>{t('credx.termsPledgedBold')}</b>{t('credx.termsPledgedSuffix')}</li>
              <li>{t('credx.termsReturnPre')}<b>{t('credx.termsReturn25hBold')}</b>{t('credx.termsReturnSuffix')}</li>
              <li><b>{t('credx.termsTermChosenBold')}</b> {t('credx.termsTermMid')}<b>{t('credx.termsBankKeepsBold')}</b>.</li>
              <li>{t('credx.termsPrivatePre')}<b>{t('credx.termsMin1Bold')}</b>{t('credx.termsPrivateMid')}<b>{t('credx.termsAutoRepayBold')}</b>{t('credx.termsPrivateSuffix')}</li>
              <li><b>{t('credx.termsPrivateForfeitBold')}</b>{t('credx.termsPrivateForfeitSuffix')}</li>
              <li>{t('credx.termsFeePre')}<b>0.1%</b>{t('credx.termsFeeSuffix')}</li>
              <li style={{ color: '#b9a15f' }}>{t('credx.termsGameNotice')}</li>
            </ul>
            <button className="bank-deposit__btn" style={{ marginTop: 14 }} onClick={() => setShowTerms(false)}>{t('credx.gotIt')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
