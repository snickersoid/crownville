import { trx } from '../i18n/tx.js';
import { useState, useEffect, useCallback } from 'react';
import { useT } from '../i18n/index.jsx';
import { formatNumber } from '../utils';
import * as api from '../api';
import { ResIcon, UiIcon } from '../contexts/UiIconsContext';
import BinaryOptionsPanel from './BinaryOptionsPanel';
import CreditPanel from './CreditPanel';
import AmmPanel from './AmmPanel';
import BoursePanel from './BoursePanel';
import TonDisclaimer from './TonDisclaimer';

const RES_KEYS = ['gold', 'food', 'wood', 'ore', 'tons'];

// TON-суммы дробные (вклад 3.89 TON) — formatNumber их ФЛОРИТ до 3 (Олег 2026-09-12
// «вложил 3,89 TON, показывает ровно 3»). Для TON показываем десятичные, для
// остальных ресурсов — прежний компактный формат.
function fmtAmt(res, val) {
  const n = Number(val) || 0;
  if (res === 'tons') return (+n.toFixed(4)).toString();
  return formatNumber(n);
}

// Оригинальные игровые иконки ресурсов (картинки из конфига), GRAM — валютная иконка
function ResourceIcon({ res, size = 22 }) {
  if (res === 'tons') return <UiIcon id="currency_ton" size={size} />;
  return <ResIcon res={res} size={size} />;
}

function formatTime(sec, t) {
  if (sec <= 0) return '✓';
  const du = t?.('common.day') ?? 'd';
  const hu = t?.('common.hour') ?? 'h';
  const mu = t?.('common.min') ?? 'm';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  if (d > 0) return `${d}${du} ${h}${hu}`;
  const m = Math.floor((sec % 3600) / 60);
  return h > 0 ? `${h}${hu} ${m}${mu}` : `${m}${mu}`;
}


// Отделы банка и что открывает каждый тир штата (10 / 20 / 30 жителей).
// Тексты (label/tiers) берутся из i18n по ключам — переведены на все языки.
const BANK_DEPT_META = [
  { key: 'deposit', labelKey: 'bank.deptDeposit', tiersKey: 'bank.deptDepositTiers', icon: '💰' },
  { key: 'credit', labelKey: 'bank.deptCredit', tiersKey: 'bank.deptCreditTiers', icon: '📜' },
  { key: 'binary', labelKey: 'bank.deptBinary', tiersKey: 'bank.deptBinaryTiers', icon: '📈' },
];

const tierOf = (n) => (n >= 30 ? 3 : n >= 20 ? 2 : n >= 10 ? 1 : 0);

export default function BankPanel({ player, onClose, onReload, initialSection, bankOpen, bankStaff, bankStaffPerDept = 30, availableWorkers = 0, totalPopulation = 0 }) {
  const { t } = useT();
  const [staffBusy, setStaffBusy] = useState(false);

  const staff = bankStaff || {};
  const perDept = bankStaffPerDept || 30;
  // Тиры отделов по числу назначенных жителей (Olegka 2026-08-21).
  const tiers = {
    deposit: tierOf(staff.deposit || 0),
    credit: tierOf(staff.credit || 0),
    binary: tierOf(staff.binary || 0),
  };
  // Какие ресурсы можно класть на вклад при текущем тире депозитного отдела.
  const depResAllowed = (k) => {
    const t = tiers.deposit;
    if (t < 1) return false;
    if (k === 'gold') return t >= 2; // BANKGOLD-1412: новое золото — во вклад; старое заперто в копилке ниже
    if (k === 'tons') return t >= 3;
    return true; // food / wood / ore
  };

  const setDept = async (dept, value) => {
    if (staffBusy) return;
    const next = Math.max(0, Math.min(perDept, Math.floor(value)));
    if (next === (staff[dept] || 0)) return;
    setStaffBusy(true);
    setError(null);
    try {
      await api.assignBankStaff(dept, next);
      onReload?.();
      await loadBank();
    } catch (e) { setError(e.message); }
    finally { setStaffBusy(false); }
  };

  const [rates, setRates] = useState([]);
  const [deposits, setDeposits] = useState([]);
  const [landAmt, setLandAmt] = useState('');   // копилка на землю (12.12)
  const [serverTime, setServerTime] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);

  const [selectedTerm, setSelectedTerm] = useState(1);
  const [selectedResource, setSelectedResource] = useState('food');
  const [amount, setAmount] = useState('');
  const [maxDeps, setMaxDeps] = useState(10);
  const [topup, setTopup] = useState({});
  const [section, setSection] = useState(initialSection || 'deposits'); // deposits | credits | binarka

  // Кредиты под залог HydraNFT — визуал-макет (без функционала). Задача Олега 2026-08-20.
  const CREDIT_MAX_SLOTS = 5;
  const [creditSlots, setCreditSlots] = useState([]); // индексы заполненных слотов (визуал)
  const [creditPicker, setCreditPicker] = useState(null); // индекс слота, для которого открыт выбор
  const fillCreditSlot = () => {
    setCreditPicker(null);
    setCreditSlots(prev => (prev.length >= CREDIT_MAX_SLOTS ? prev : [...prev, prev.length]));
  };

  const loadBank = useCallback(async () => {
    try {
      const data = await api.getBankInfo();
      setRates(data.rates || []);
      setDeposits(data.deposits || []);
      setServerTime(data.serverTime || Math.floor(Date.now() / 1000));
      setMaxDeps(data.maxDeposits || 10);
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => { loadBank(); }, [loadBank]);

  // Если выбранный для вклада ресурс закрыт по тиру депозитного отдела — переключаемся
  // на первый доступный (напр. с золота на еду, пока не нанято 20 сотрудников).
  useEffect(() => {
    if (!depResAllowed(selectedResource)) {
      const first = RES_KEYS.find(depResAllowed);
      if (first) setSelectedResource(first);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tiers.deposit]);

  const handleDeposit = async () => {
    setError(null); setSuccess(null); setLoading(true);
    try {
      await api.bankDeposit(selectedResource, +amount, selectedTerm);
      setSuccess(t('bank.depositCreated'));
      setAmount('');
      setTimeout(() => setSuccess(null), 2000);
      await loadBank();
      onReload?.();
    } catch (e) {
      const srv = e?.data?.message;
      if (e?.data?.error === 'min_balance' || e.message === 'min_balance') {
        setError(srv || t('bank.minBalanceDeposit'));
      } else {
        setError(e.message);
      }
    }
    finally { setLoading(false); }
  };

  const handleTopup = async (depositId) => {
    const amt = +(topup[depositId] || 0);
    if (!(amt > 0)) return;
    setError(null); setSuccess(null);
    // Olegka 2026-08-18 (v2): floor-гард пополнения убран — обычный баланс можно
    // сливать под ноль (от грабежа защищает Склад грабежа). Сервер тоже держит
    // порог 0, так что пополнять депозит можно вплоть до нуля основного баланса.
    setLoading(true);
    try {
      await api.bankTopup(depositId, amt);
      setTopup(s => ({ ...s, [depositId]: '' }));
      setSuccess(t('bank.topupSuccess'));
      setTimeout(() => setSuccess(null), 3000);
      await loadBank();
      onReload?.(); // пополнение списывает баланс — обновим ресурсы/GRAM
    } catch (e) {
      // Читаемое сообщение для серверного floor-отказа (было сырое 'min_balance').
      const srv = e?.data?.message;
      if (e?.data?.error === 'min_balance' || e.message === 'min_balance') {
        setError(srv || t('bank.minBalanceTopup'));
      } else {
        setError(e.message);
      }
    }
    finally { setLoading(false); }
  };

  const doReinvest = async (depositId, enabled) => {
    setError(null); setLoading(true);
    try {
      await api.bankReinvest(depositId, enabled);
      await loadBank();
      onReload?.(); // fee is charged from the deposit body → refresh deposits/balances
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  };

  const handleReinvest = (depositId, enabled) => {
    if (!enabled) { doReinvest(depositId, false); return; } // turning OFF is free
    // Turning ON costs 1% — списывается прямо с тела вклада. База: не оплаченная часть
    // тела (reinvestFeeBase) — весь вклад при первом включении или только последнее
    // пополнение, если реинвест перевключают после докидывания в депозит.
    const dep = deposits.find(d => d.id === depositId);
    if (!dep) return;
    const feeBase = (dep.reinvestFeeBase != null) ? dep.reinvestFeeBase : dep.amount;
    const fee = +(feeBase * 0.01).toFixed(dep.resource === 'tons' ? 4 : 1);
    const resName = dep.resource === 'tons' ? 'GRAM' : t('res.' + dep.resource);
    const msg = t('bank.reinvestConfirm', { fee, res: resName });
    const tg = typeof window !== 'undefined' ? window.Telegram?.WebApp : null;
    if (tg?.showConfirm) { tg.showConfirm(msg, (ok) => { if (ok) doReinvest(depositId, true); }); return; }
    if (typeof window !== 'undefined' && window.confirm(msg)) doReinvest(depositId, true);
  };

  const handleWithdraw = (depositId) => {
    const dep = deposits.find(d => d.id === depositId);
    const isMature = dep && (serverTime || Math.floor(Date.now() / 1000)) >= dep.maturesAt;
    const msg = isMature
      ? t('bank.withdrawMature')
      : t('bank.withdrawEarlyConfirm');
    const tg = typeof window !== 'undefined' ? window.Telegram?.WebApp : null;
    if (tg?.showConfirm) { tg.showConfirm(msg, (ok) => { if (ok) doWithdraw(depositId); }); return; }
    if (typeof window !== 'undefined' && window.confirm(msg)) doWithdraw(depositId);
  };

  const doWithdraw = async (depositId) => {
    setError(null); setSuccess(null); setLoading(true);
    try {
      const result = await api.bankWithdraw(depositId);
      setSuccess(result.early
        ? t('bank.earlyWithdraw', { amount: result.returned })
        : t('bank.fullWithdraw', { amount: result.returned, interest: result.interest })
      );
      setTimeout(() => setSuccess(null), 3000);
      await loadBank();
      onReload?.();
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  };

  // LANDCONFIRM-2512 (Олег): голду из копилки снять нельзя — перед взносом спрашиваем подтверждение с суммой.
  const handleLandSave = () => {
    const amt = Math.floor(+landAmt);
    if (!(amt > 0)) return;
    const msg = t('bank.landConfirm', { amount: amt.toLocaleString('en-US') });
    const tg = typeof window !== 'undefined' ? window.Telegram?.WebApp : null;
    if (tg?.showConfirm) { tg.showConfirm(msg, (ok) => { if (ok) doLandSave(); }); return; }
    if (typeof window !== 'undefined' && window.confirm(msg)) doLandSave();
  };
  const doLandSave = async () => {
    setError(null); setSuccess(null); setLoading(true);
    try { await api.bankLandSave(Math.floor(+landAmt)); setLandAmt(''); setSuccess(t('bank.landSaved')); setTimeout(() => setSuccess(null), 3000); await loadBank(); onReload?.(); }
    catch (e) { setError(e.message); } finally { setLoading(false); }
  };
  const openLands = () => { const u = 'https://t.me/NewCrownLandsBot?start=ref_393596785'; try { if (window.Telegram?.WebApp?.openTelegramLink) { window.Telegram.WebApp.openTelegramLink(u); return; } } catch { /* */ } window.open(u, '_blank'); };
  const landDep = deposits.find(d => d.locked);
  const listDeps = deposits.filter(d => !d.locked);
  const ratePct = (r, res) => (res === 'tons' ? r?.tonPctDaily : res === 'gold' ? r?.goldPctDaily : r?.resourcePctDaily);
  const now = serverTime || Math.floor(Date.now() / 1000);
  const availableBalance = selectedResource === 'tons'
    ? (player?.tons || 0)
    : (player?.resources?.[selectedResource] || 0);
  // Дрон 16.09: точный доступный остаток для кнопки MAX (GRAM до 0.001, ресурсы целыми)
  const balOf = (res) => res === 'tons' ? Math.max(0, Math.floor((player?.tons || 0) * 1000) / 1000) : Math.max(0, Math.floor(player?.resources?.[res] || 0));
  const maxBtnStyle = { flex: '0 0 auto', padding: '0 12px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.25)', background: 'rgba(255,255,255,0.1)', color: '#fff', fontWeight: 700, cursor: 'pointer' };

  return (
    <div className="bank-overlay" onClick={onClose}>
      <div className="bank-panel" onClick={e => e.stopPropagation()}>
        <button className="bank-panel__close" onClick={onClose}>✕</button>
        <div className="bank-panel__title">🏦 {t('bank.title')}</div>

        {/* Памятка про GRAM при входе в банк (Oleg 2026-08-24). */}
        <TonDisclaimer />

        {error && <div className="bank-panel__error">{error}</div>}
        {success && <div className="bank-panel__success">{success}</div>}

        {/* Разделы банка: Штат / Депозиты / Кредиты / Бинарка ОТС. Функции каждого
            отдела открываются по числу назначенных жителей (10 / 20 / 30). */}
        <div className="bank-tabs">
          <button
            type="button"
            className={`bank-tab ${section === 'staff' ? 'active' : ''}`}
            onClick={() => setSection('staff')}
          >
            🧑‍💼 {t('bank.tabStaff')}
          </button>
          <button
            type="button"
            className={`bank-tab ${section === 'deposits' ? 'active' : ''}`}
            onClick={() => setSection('deposits')}
          >
            💰 {t('bank.tabDeposits')}
          </button>
          <button
            type="button"
            className={`bank-tab ${section === 'credits' ? 'active' : ''}`}
            onClick={() => setSection('credits')}
          >
            📜 {t('bank.tabCredits')}
          </button>
          <button
            type="button"
            className={`bank-tab ${section === 'binarka' ? 'active' : ''}`}
            onClick={() => setSection('binarka')}
          >
            📈 {t('bank.tabBinarka')}<span className="bank-tab__soon bank-tab__beta">BETA</span>
          </button>
          <button
            type="button"
            className={`bank-tab ${section === 'amm' ? 'active' : ''}`}
            onClick={() => setSection('amm')}
          >
            🤖 AMM
          </button>
          <button
            type="button"
            className={`bank-tab ${section === 'bourse' ? 'active' : ''}`}
            onClick={() => setSection('bourse')}
          >
            📊 {t('bank.tabBourse')}
          </button>
        </div>

        {/* ─── ШТАТ БАНКА: назначение жителей по отделам, тиры 10/20/30 ─── */}
        {section === 'staff' && (() => {
          const btn = { flex: '1 1 auto', padding: '7px 0', borderRadius: 8, border: '1px solid rgba(140,140,140,.35)', background: 'rgba(255,255,255,.06)', color: 'inherit', fontSize: 13, cursor: 'pointer' };
          return (
            <div className="bank-staffing" style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '4px 2px' }}>
              <div style={{ textAlign: 'center', fontSize: 12.5, lineHeight: 1.45, color: '#cbb98a' }}>
                {t('bank.staffIntro')}
              </div>
              <div style={{ textAlign: 'center', fontSize: 12.5 }}>
                {t('bank.freeWorkers')} <b style={{ color: availableWorkers > 0 ? '#4caf50' : '#e57373' }}>{availableWorkers}</b>
                {totalPopulation > 0 && <span style={{ color: '#aaa' }}> {t('bank.ofTotal', { total: totalPopulation })}</span>}
              </div>
              {availableWorkers <= 0 && (
                <div style={{ textAlign: 'center', fontSize: 12, color: '#e57373' }}>
                  {t('bank.noFreeWorkers')}
                </div>
              )}
              {BANK_DEPT_META.map((d) => {
                const cur = staff[d.key] || 0;
                const tier = tierOf(cur);
                const dTiers = t(d.tiersKey);
                const tiersArr = Array.isArray(dTiers) ? dTiers : [];
                return (
                  <div key={d.key} style={{ padding: '8px 10px', borderRadius: 10, border: `1px solid ${tier > 0 ? 'rgba(76,175,80,.5)' : 'rgba(140,140,140,.3)'}`, background: tier > 0 ? 'rgba(76,175,80,.10)' : 'rgba(140,140,140,.06)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4, fontSize: 13.5 }}>
                      <span>{d.icon} {t(d.labelKey)}</span>
                      <b style={{ color: tier > 0 ? '#4caf50' : '#999' }}>{cur}/{perDept} · {t('bank.tierLabel')} {tier}</b>
                    </div>
                    <div style={{ display: 'flex', gap: 4, marginBottom: 6, fontSize: 10.5 }}>
                      {tiersArr.map((label, i) => {
                        const need = (i + 1) * 10;
                        const on = tier >= i + 1;
                        return (
                          <span key={i} style={{ flex: 1, textAlign: 'center', padding: '3px 2px', borderRadius: 6,
                            border: `1px solid ${on ? 'rgba(76,175,80,.5)' : 'rgba(140,140,140,.3)'}`,
                            background: on ? 'rgba(76,175,80,.14)' : 'transparent', color: on ? '#9ccc9e' : '#8a8a8a' }}>
                            {on ? '✅' : `🔒${need}`} {label}
                          </span>
                        );
                      })}
                    </div>
                    <div style={{ display: 'flex', gap: 5 }}>
                      <button type="button" style={btn} disabled={staffBusy || cur <= 0} onClick={() => setDept(d.key, cur - 10)}>−10</button>
                      <button type="button" style={btn} disabled={staffBusy || cur <= 0} onClick={() => setDept(d.key, cur - 1)}>−</button>
                      <button type="button" style={btn} disabled={staffBusy || cur >= perDept || availableWorkers <= 0} onClick={() => setDept(d.key, cur + 1)}>＋</button>
                      <button type="button" style={btn} disabled={staffBusy || cur >= perDept || availableWorkers <= 0} onClick={() => setDept(d.key, cur + 10)}>＋10</button>
                      <button type="button" style={btn} disabled={staffBusy || cur >= perDept || availableWorkers <= 0} onClick={() => setDept(d.key, perDept)}>{t('bank.upTo', { n: perDept })}</button>
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })()}

        {section === 'credits' && (
          <CreditPanel onReload={onReload} setError={setError} setSuccess={setSuccess} creditTier={tiers.credit} />
        )}

        {/* AMM — автоматический маркет-мейкер (задача Олега 2026-08-24) */}
        {section === 'amm' && (
          <AmmPanel onReload={onReload} setError={setError} setSuccess={setSuccess} />
        )}

        {/* Биржа — стакан/order-book (задача Олега 2026-08-24) */}
        {section === 'bourse' && (
          <BoursePanel onReload={onReload} setError={setError} setSuccess={setSuccess} />
        )}

        {/* Бинарка ОТС — мини-биржа бинарных опционов (стейдж, задача Олега 2026-08-13) */}
        {section === 'binarka' && (
          <BinaryOptionsPanel
            player={player}
            onClose={() => setSection('deposits')}
            onReload={onReload}
          />
        )}

        {section === 'deposits' && (<>
        {tiers.deposit === 0 ? (
          <div style={{ textAlign: 'center', fontSize: 13, lineHeight: 1.5, padding: '10px 8px', margin: '6px 0', borderRadius: 10, color: '#e0b050', background: 'rgba(224,176,80,.08)', border: '1px solid rgba(224,176,80,.3)' }}>
            {t('bank.depositClosed')}
          </div>
        ) : (
          <div style={{ textAlign: 'center', fontSize: 11.5, lineHeight: 1.45, padding: '7px 8px', margin: '6px 0', borderRadius: 8, color: '#9ab0c9', background: 'rgba(120,150,190,.08)', border: '1px solid rgba(120,150,190,.22)' }}>
            {t('bank.opened')} <b>{t('res.food')} / {t('res.wood')} / {t('res.ore')}</b>{tiers.deposit >= 2 ? ` · ${t('res.gold')}` : ` · 🔒${t('res.gold')} (20)`}{tiers.deposit >= 3 ? ' · GRAM' : ' · 🔒GRAM (30)'}
          </div>
        )}
        {(() => {
          const sm = rates.find(r => typeof r.seasonRateMult === 'number')?.seasonRateMult;
          if (sm == null || sm >= 1) return null;
          const cutPct = Math.round((1 - sm) * 100);
          return (
            <div style={{ textAlign: 'center', fontSize: 12, lineHeight: 1.5, padding: '9px 10px', margin: '8px 0', borderRadius: 10, color: '#bfe3b0', background: 'rgba(120,190,110,.10)', border: '1px solid rgba(120,190,110,.32)' }}>
              {t('bank.springThaw', { cut: cutPct })}
            </div>
          );
        })()}
        <div className="bank-panel__section-title">{t('bank.rates')}</div>
        <div className="bank-panel__rates">
          {rates.map(r => (
            <div
              key={r.termDays}
              className={`bank-rate ${selectedTerm === r.termDays ? 'selected' : ''}`}
              onClick={() => setSelectedTerm(r.termDays)}
            >
              <div className="bank-rate__term">{r.termDays}d</div>
              <div className="bank-rate__pct"><ResourceIcon res="gold" size={14} /> {r.goldPctDaily}</div>
              {r.resourceRate > 0 && <div className="bank-rate__pct">📦 {r.resourcePctDaily}</div>}
              <div className="bank-rate__ton">💎 {r.tonPctDaily}</div>
            </div>
          ))}
        </div>

        <div className="bank-panel__section-title">{t('bank.newDeposit')}</div>
        <div className="bank-gold-note" style={{ fontSize: 12, lineHeight: 1.45, padding: '8px 10px', margin: '0 0 8px', borderRadius: 8, color: '#e0b050', background: 'rgba(224,176,80,.08)', border: '1px solid rgba(224,176,80,.3)' }}>
          {t('bank.goldOnlyLand')}
        </div>
        <div className="bank-panel__form">
          <div className="bank-res-picker">
            {RES_KEYS.map(k => {
              const allowed = depResAllowed(k);
              const need = k === 'gold' ? 20 : k === 'tons' ? 30 : 10;
              return (
                <button
                  key={k}
                  type="button"
                  className={`bank-res-chip ${selectedResource === k ? 'selected' : ''}`}
                  onClick={() => { if (allowed) setSelectedResource(k); }}
                  disabled={!allowed}
                  title={allowed ? undefined : t('bank.chipLocked', { need })}
                  style={allowed ? undefined : { opacity: 0.4 }}
                >
                  <ResourceIcon res={k} size={24} />
                  <span className="bank-res-chip__label">{allowed ? t('res.' + k) : `🔒${need}`}</span>
                </button>
              );
            })}
          </div>
          {selectedResource === 'tons' && (
            <div className="bank-ton-sunset">{t('bank.tonSunset')}</div>
          )}
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="number"
              inputMode="decimal"
              step="any"
              value={amount}
              onChange={e => setAmount(e.target.value)}
              placeholder={`${t('bank.amount')} (${t('bank.available')}: ${selectedResource === 'tons' ? availableBalance.toFixed(2) : Math.floor(availableBalance).toLocaleString('en-US')})`}
              min={0}
              style={{ flex: 1, minWidth: 0 }}
            />
            <button type="button" style={maxBtnStyle} onClick={() => setAmount(String(balOf(selectedResource)))} disabled={loading || balOf(selectedResource) <= 0}>MAX</button>
          </div>
          <button
            onClick={handleDeposit}
            disabled={loading || !amount || +amount <= 0 || +amount > availableBalance || !depResAllowed(selectedResource)}
          >
            {t('bank.depositFor')} {selectedTerm}d ({ratePct(rates.find(r => r.termDays === selectedTerm), selectedResource)}{t('bank.perDay')})
          </button>
        </div>

        {listDeps.length > 0 && (
          <>
            <div className="bank-panel__section-title">{t('bank.myDeposits')} ({listDeps.length}/{maxDeps})</div>
            <div className="bank-panel__deposits">
              {listDeps.map(dep => {
                const isMature = now >= dep.maturesAt;
                const remaining = dep.maturesAt - now;
                return (
                  <div key={dep.id} className="bank-deposit">
                    <div className="bank-deposit__header">
                      <span className="bank-deposit__resource"><ResourceIcon res={dep.resource} size={18} /> {fmtAmt(dep.resource, dep.amount)} {t('res.' + dep.resource)}</span>
                      <span className={`bank-deposit__status ${isMature ? 'bank-deposit__status--mature' : 'bank-deposit__status--active'}`}>
                        {isMature ? `✅ ${t('bank.ready')}` : `⏳ ${formatTime(remaining, t)}`}
                      </span>
                    </div>
                    <div className="bank-deposit__details">
                      {t('bank.term')} {dep.termDays}{t('common.day')} • {t('bank.rate')} {+(dep.rate * 100).toFixed(4)}{trx("%/день")} •
                      {t('bank.accrued')} <span className="bank-deposit__interest">+{fmtAmt(dep.resource, dep.interest)}</span>
                    </div>
                    {(() => {
                      const on = dep.reinvest !== false;
                      return (
                        <div
                          role="switch"
                          aria-checked={on}
                          onClick={() => { if (!loading) handleReinvest(dep.id, !on); }}
                          title={on ? t('bank.reinvestOnTip') : t('bank.reinvestOffTip')}
                          style={{
                            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
                            width: '100%', marginTop: 6, padding: '8px 12px', borderRadius: 8,
                            cursor: loading ? 'default' : 'pointer', userSelect: 'none',
                            border: `1px solid ${on ? 'rgba(76,175,80,.5)' : 'rgba(140,140,140,.3)'}`,
                            background: on ? 'rgba(76,175,80,.14)' : 'rgba(140,140,140,.06)',
                            color: 'inherit', fontSize: 13, opacity: loading ? 0.6 : 1,
                          }}
                        >
                          <span>{t('bank.autoReinvest')}</span>
                          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <b style={{ color: on ? '#4caf50' : 'var(--text-dim,#999)', fontSize: 12 }}>
                              {on ? t('common.on') : t('common.off')}
                            </b>
                            {/* Перетягивающийся тумблер: наглядно видно, включён реинвест или нет */}
                            <span
                              style={{
                                position: 'relative', flex: '0 0 auto',
                                width: 44, height: 24, borderRadius: 999,
                                background: on ? '#4caf50' : 'rgba(140,140,140,.45)',
                                transition: 'background .2s ease',
                                boxShadow: 'inset 0 0 0 1px rgba(0,0,0,.15)',
                              }}
                            >
                              <span
                                style={{
                                  position: 'absolute', top: 2, left: on ? 22 : 2,
                                  width: 20, height: 20, borderRadius: '50%', background: '#fff',
                                  transition: 'left .2s ease',
                                  boxShadow: '0 1px 3px rgba(0,0,0,.35)',
                                }}
                              />
                            </span>
                          </span>
                        </div>
                      );
                    })()}
                    <button
                      className={`bank-deposit__btn ${isMature ? 'bank-deposit__btn--mature' : ''}`}
                      onClick={() => handleWithdraw(dep.id)}
                      disabled={loading}
                    >
                      {isMature ? `💰 ${t('bank.withdrawInterest')}` : `⚠️ ${t('bank.withdrawEarly')}`}
                    </button>
                    <div className="bank-deposit__topup" style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                      <input
                        type="number" min="1" inputMode="numeric"
                        placeholder={`${t('bank.topupPlaceholder')} (${dep.resource === 'tons' ? balOf('tons').toFixed(2) : balOf(dep.resource).toLocaleString('en-US')})`}
                        value={topup[dep.id] || ''}
                        onChange={e => setTopup(s => ({ ...s, [dep.id]: e.target.value }))}
                        style={{ flex: 1, minWidth: 0, padding: '8px 10px', borderRadius: 8, border: '1px solid rgba(140,140,140,.35)', background: 'transparent', color: 'inherit', fontSize: 13 }}
                      />
                      <button type="button" style={maxBtnStyle} onClick={() => setTopup(s => ({ ...s, [dep.id]: String(balOf(dep.resource)) }))} disabled={loading || balOf(dep.resource) <= 0}>MAX</button>
                      <button
                        className="bank-deposit__btn"
                        style={{ width: 'auto', flex: '0 0 auto', padding: '8px 14px' }}
                        onClick={() => handleTopup(dep.id)}
                        disabled={loading || !(+(topup[dep.id] || 0) > 0)}
                      >{t('bank.topupBtn')}</button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {listDeps.length === 0 && (
          <div style={{ textAlign: 'center', color: '#666', padding: 12, fontSize: 12 }}>
            {t('bank.noDeposits')}
          </div>
        )}

        {/* Копилка на землю Кроунвиль 2.0 (Олег 11.12): снять нельзя, только докладывать; тратится на владение/замок в Новых Землях.
            LANDCONFIRM-2512: блок ниже «Моих вкладов» (не рядом с формой вклада) + подтверждение суммы перед взносом. */}
        <div className="bank-land" style={{ margin: '10px 0', padding: 12, borderRadius: 12, border: '1px solid rgba(255,200,80,.45)', background: 'rgba(255,190,60,.08)' }}>
          <div style={{ fontWeight: 800, marginBottom: 4 }}>🏰 {t('bank.landTitle')}</div>
          <div style={{ fontSize: 13, marginBottom: 6 }}><ResourceIcon res="gold" size={16} /> {fmtAmt('gold', landDep ? landDep.amount : 0)}</div>
          <div style={{ fontSize: 11, opacity: .8, marginBottom: 8 }}>{t('bank.landHint')}</div>
          <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
            <input type="number" min="1" inputMode="numeric" value={landAmt} onChange={e => setLandAmt(e.target.value)}
              placeholder={`${t('bank.amount')} (${balOf('gold').toLocaleString('en-US')})`}
              style={{ flex: 1, minWidth: 0, padding: '8px 10px', borderRadius: 8, border: '1px solid rgba(140,140,140,.35)', background: 'transparent', color: 'inherit', fontSize: 13 }} />
            <button type="button" style={maxBtnStyle} onClick={() => setLandAmt(String(balOf('gold')))} disabled={loading || balOf('gold') <= 0}>MAX</button>
            <button type="button" className="bank-deposit__btn" style={{ width: 'auto', flex: '0 0 auto', padding: '8px 14px' }}
              onClick={handleLandSave} disabled={loading || !(+landAmt > 0) || +landAmt > balOf('gold')}>{t('bank.landSave')}</button>
          </div>
          <button type="button" className="bank-deposit__btn bank-deposit__btn--mature" onClick={openLands}>🗺 {t('bank.landBuy')}</button>
        </div>
        </>)}
      </div>
    </div>
  );
}
