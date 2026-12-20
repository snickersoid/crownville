import { useState, useEffect, useCallback, useRef } from 'react';
import * as api from '../api';
import { UiIcon, ResIcon } from '../contexts/UiIconsContext';
import { useT } from '../i18n/index.jsx';
import TonDisclaimer from './TonDisclaimer';
import { playSound } from '../utils/sound';
import './GamesPanel.css';

// Emoji fallbacks — used only inside toast strings (notify) where JSX can't go.
const CUR_ICON = { gold: '🪙', tons: '💎' };

// Visible currency icon — same custom art as the top resource bar.
// Картинки игр в стиле ярмарки (Flow, Олег 2026-12-19)
function FI({ n, size = 26 }) {
  return <img className="fx-gi" src={`/assets/fair/games/${n}.webp`} alt="" draggable="false" style={{ width: size, height: size, objectFit: 'contain' }} />;
}

function CurIcon({ cur, size = 14 }) {
  return cur === 'tons'
    ? <UiIcon id="currency_ton" size={size} />
    : <ResIcon res="gold" size={size} />;
}

// Потолок выплаты за раунд (MAX_WIN на сервере) — показываем игроку обрезанную сумму и метку «лимит»,
// чтобы ×25 при ставке 2 GRAM не обещал 50 GRAM (кейс Дмитрия 12.09.2026).
function capInfo(cur, n, cfg) {
  const cap = cfg?.maxWin?.[cur];
  if (cap && n > cap) return { amt: cap, capped: true, cap };
  return { amt: n, capped: false, cap };
}
function limitVars(cfg) {
  const lim = cfg?.betLimits?.tons || {};
  return { min: lim.min ?? 0.01, max: lim.max ?? 2, maxWin: cfg?.maxWin?.tons ?? 20, maxWinTon: cfg?.maxWin?.tons ?? 20,
    maxWinGold: (cfg?.maxWin?.gold ?? 5000000).toLocaleString('ru-RU'), daily: cfg?.dailyTonWagerCap ?? 100 };
}
function curName(cur, t) { return cur === 'tons' ? 'GRAM' : t('games.gold'); }

function fmt(cur, n) {
  n = Number(n) || 0;
  if (cur === 'tons') return (Math.round(n * 10000) / 10000).toString();
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return Math.floor(n).toString();
}

// Map a server error code to a localized message.
function errText(e, t) {
  const m = e?.message || e?.data?.error || '';
  if (m.startsWith('min_bet:')) return t('games.err.minBet', { n: m.split(':')[1] });
  if (m.startsWith('max_bet:')) return t('games.err.maxBet', { n: m.split(':')[1] });
  if (m.startsWith('daily_ton_cap:')) return t('games.err.dailyCap', { n: m.split(':')[1] });
  if (m.startsWith('group_ton_cap:')) return t('games.err.groupCap', { n: m.split(':')[1] });
  if (m.startsWith('ton_bet_too_fast:')) return t('games.err.tooFast');
  if (m === 'group_already_in_round') return t('games.err.groupInRound');
  if (m) {
    const key = `games.err.${m}`;
    const tr = t(key);
    if (tr !== key) return tr;
  }
  return m || t('games.err.generic');
}

function Hint({ id, cfg }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const rules = t(`games.hints.${id}.rules`);
  if (!Array.isArray(rules)) return null;
  return (
    <div className="cg-hint">
      <button className="cg-hint-toggle" onClick={() => setOpen(o => !o)}>
        <span>ℹ️ {t('games.howToPlay')}</span>
        <span>{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div className="cg-hint-body">
          <div className="cg-hint-title">{t(`games.hints.${id}.title`)}</div>
          <ul>{rules.map((r, i) => <li key={i}>{r}</li>)}<li className="cg-hint-limit">{t('games.hintLimit', limitVars(cfg))}</li></ul>
        </div>
      )}
    </div>
  );
}

// Casino mini-games rendered as an embedded section (used inside the Fair).
// `onReload` lets the host refresh its own balances after play.

export default function CasinoSection({ onReload }) {
  const { t } = useT();
  const [tab, setTab] = useState('crash');
  const [overview, setOverview] = useState(null);
  const [balances, setBalances] = useState({ gold: 0, tons: 0 });
  const [currency, setCurrency] = useState('gold');
  const [bet, setBet] = useState(500);
  const [toast, setToast] = useState(null);
  const [confirm, setConfirm] = useState(null); // { amount, onYes }
  const [win, setWin] = useState(null); // celebration popup { amount, currency, mult }

  const notify = useCallback((msg, kind = 'ok') => {
    setToast({ msg, kind, t: Date.now() });
    setTimeout(() => setToast(x => (x && Date.now() - x.t >= 2400 ? null : x)), 2500);
  }, []);

  // Win celebration overlay — triggered by any game on a payout.
  const celebrate = useCallback((payload) => {
    setWin({ ...payload, t: Date.now() });
    setTimeout(() => setWin(x => (x && Date.now() - x.t >= 1900 ? null : x)), 2000);
  }, []);

  const load = useCallback(async () => {
    try { const o = await api.getGamesOverview(); setOverview(o); setBalances(o.balances); }
    catch (e) { notify(errText(e, t), 'err'); }
  }, [notify, t]);

  useEffect(() => { load(); }, [load]);

  // Олег 20.12: ставка по умолчанию 0,1 GRAM, голдой — то же по курсу (min голды = 0,01 GRAM по курсу).
  const limMin = overview?.config?.betLimits?.[currency]?.min;
  useEffect(() => {
    if (limMin == null) return;
    setBet(currency === 'tons' ? 0.1 : Math.round(limMin * 10));
  }, [currency, limMin]); // eslint-disable-line

  // Stable: only updates local balances. It must NOT trigger a host reload —
  // doing so on every poll caused a render→re-poll feedback loop (rate-limit).
  const syncBalances = useCallback((r) => { if (r?.balances) setBalances(r.balances); }, []);

  // Refresh the host (Fair / main game) balances once, when leaving the casino.
  const onReloadRef = useRef(onReload);
  onReloadRef.current = onReload;
  useEffect(() => () => { onReloadRef.current?.(); }, []);

  // GRAM bets always go through a confirmation dialog.
  const guardTon = (amount, run) => {
    if (currency === 'tons') setConfirm({ amount, onYes: () => { setConfirm(null); run(); } });
    else run();
  };

  const limits = overview?.config?.betLimits?.[currency] || { min: 0, max: 1e9 };

  return (
    <div className="cg-section" style={{ position: 'relative' }}>
      <div className="cg-tabs">
        {[['crash', 'crash'], ['slots', 'slots/crown'], ['mines', 'keg'], ['plinko', 'plinko'], ['ladder', 'ladder']].map(([id, icon]) => (
          <button key={id} className={`cg-tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
            <FI n={icon} size={34} />
            <span className="cg-tab__lbl">{t(`games.tabs.${id}`)}</span>
          </button>
        ))}
      </div>

      <BetBar currency={currency} setCurrency={setCurrency} bet={bet} setBet={setBet} limits={limits} />

      {/* Памятка про GRAM: ставки в играх можно делать реальным GRAM. */}
      {currency === 'tons' && <TonDisclaimer compact />}
      {currency === 'tons' && (
        <div className="cg-ton-limits">
          <div className="cg-ton-limits__title">{t('games.limitsTitle')}</div>
          <div>{t('games.limitsTon', limitVars(overview?.config))}</div>
        </div>
      )}

      <div className="cg-body">
        {tab === 'crash' && <Crash currency={currency} bet={bet} guardTon={guardTon} notify={notify} syncBalances={syncBalances} celebrate={celebrate} overview={overview} />}
        {tab === 'mines' && <Mines currency={currency} bet={bet} guardTon={guardTon} notify={notify} syncBalances={syncBalances} celebrate={celebrate} overview={overview} reload={load} />}
        {tab === 'slots' && <Slots currency={currency} bet={bet} guardTon={guardTon} notify={notify} syncBalances={syncBalances} celebrate={celebrate} overview={overview} />}
        {tab === 'plinko' && <Plinko currency={currency} bet={bet} guardTon={guardTon} notify={notify} syncBalances={syncBalances} celebrate={celebrate} overview={overview} />}
        {tab === 'ladder' && <Ladder currency={currency} bet={bet} guardTon={guardTon} notify={notify} syncBalances={syncBalances} celebrate={celebrate} overview={overview} reload={load} />}
      </div>

      <div className="cg-fair-note">{t('games.fairNote', { pct: ((overview?.config?.houseEdge || 0.03) * 100).toFixed(0) })}</div>
      <div className="cg-fair-note" style={{ opacity: 0.75 }}>{t('games.abuseNote')}</div>

      {confirm && (
        <div className="cg-confirm-overlay" onClick={() => setConfirm(null)}>
          <div className="cg-confirm" onClick={e => e.stopPropagation()}>
            <div className="cg-confirm-icon"><CurIcon cur="tons" size={40} /></div>
            <div className="cg-confirm-title">{t('games.confirmTitle')}</div>
            <div className="cg-confirm-desc">{t('games.confirmDesc', { amount: `${fmt('tons', confirm.amount)} GRAM` })}</div>
            <div className="cg-confirm-btns">
              <button className="cg-btn ghost" onClick={() => setConfirm(null)}>{t('games.cancel')}</button>
              <button className="cg-btn primary" onClick={confirm.onYes}>{t('games.confirm')}</button>
            </div>
          </div>
        </div>
      )}

      {win && (
        <div className="cg-win-overlay">
          <div className="cg-win-pop">
            <div className="cg-win-coins"><FI n="coins" size={84} /></div>
            <div className="cg-win-amt">+{fmt(win.currency, win.amount)} <CurIcon cur={win.currency} size={18} /></div>
            {win.mult ? <div className="cg-win-mult">×{win.mult}</div> : null}
            {(() => { const cap = overview?.config?.maxWin?.[win.currency]; return cap && win.amount >= cap - 1e-9 ? <div className="cg-win-cap">{t('games.cappedWin', { maxWin: fmt(win.currency, cap) })}</div> : null; })()}
          </div>
        </div>
      )}

      {toast && <div className={`cg-toast ${toast.kind}`}>{toast.msg}</div>}
    </div>
  );
}

function BetBar({ currency, setCurrency, bet, setBet, limits }) {
  const { t } = useT();
  const step = currency === 'tons' ? 0.01 : Math.max(1, limits.min || 100); // шаг 0,01 GRAM или то же в голде
  const adj = (f) => setBet(v => {
    let n = currency === 'tons' ? +(+v * f).toFixed(4) : Math.floor(+v * f);
    n = Math.max(limits.min, Math.min(limits.max, n));
    return n;
  });
  return (
    <div className="cg-betbar">
      <div className="cg-cur-toggle">
        {['gold', 'tons'].map(c => (
          <button key={c} className={`cg-cur ${currency === c ? 'active' : ''}`} onClick={() => setCurrency(c)}>
            <CurIcon cur={c} size={15} /> {curName(c, t)}
          </button>
        ))}
      </div>
      <div className="cg-bet-input">
        <button className="cg-step" onClick={() => setBet(v => Math.max(limits.min, currency === 'tons' ? +(+v - step).toFixed(4) : +v - step))}>−</button>
        <input
          type="number"
          inputMode="decimal"
          min={limits.min}
          max={limits.max}
          value={bet}
          onChange={e => {
            const raw = e.target.value;
            if (raw === '') { setBet(''); return; }
            let n = +raw;
            if (isNaN(n)) return;
            if (n > limits.max) n = limits.max; // hard-cap at max while typing
            setBet(n);
          }}
          onBlur={e => {
            let n = +e.target.value;
            if (isNaN(n) || n < limits.min) n = limits.min;
            if (n > limits.max) n = limits.max;
            setBet(currency === 'tons' ? +n.toFixed(4) : Math.floor(n));
          }}
        />
        <button className="cg-step" onClick={() => setBet(v => Math.min(limits.max, currency === 'tons' ? +(+v + step).toFixed(4) : +v + step))}>+</button>
      </div>
      <div className="cg-quick">
        <button onClick={() => adj(0.5)}>½</button>
        <button onClick={() => adj(2)}>2×</button>
        <button onClick={() => setBet(limits.max)}>MAX</button>
      </div>
    </div>
  );
}

// ─────────────────────────── CRASH ───────────────────────────
// График полёта (Олег 2026-12-19): золотая кривая растёт от угла, василиск летит
// на её кончике; на обрыве — резкий красный срыв вниз, василиск падает, вспышка.
// Только рисунок: множитель и обрыв по-прежнему приходят с сервера.
const CC_W = 100; const CC_H = 60;
function CrashChart({ status, mult, growth }) {
  const running = status === 'running';
  const crashed = status === 'crashed';
  const m = Math.max(1, mult || 1);
  const g = growth > 0 ? growth : 0.06;
  const tNow = (running || crashed) ? Math.log(m) / g : 0;
  const xMax = Math.max(6, tNow * 1.18);
  const yMax = Math.max(1.6, 1 + (m - 1) * 1.12);
  const X = (t) => 4 + (t / xMax) * (CC_W - 14);
  const Y = (v) => CC_H - 4 - ((v - 1) / (yMax - 1)) * (CC_H - 14);
  const pts = [];
  const N = 48;
  for (let i = 0; i <= N; i++) {
    const t = (tNow * i) / N;
    pts.push([X(t), Y(Math.exp(g * t))]);
  }
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join(' ');
  const tip = pts[pts.length - 1];
  const prev = pts[Math.max(0, pts.length - 4)];
  const angle = Math.atan2(tip[1] - prev[1], tip[0] - prev[0]) * 180 / Math.PI; // отрицательный = вверх
  const show = running || crashed;
  return (
    <div className={`cg-cc ${crashed ? 'cg-cc--crashed' : ''}`}>
      <svg className="cg-cc__svg" viewBox={`0 0 ${CC_W} ${CC_H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="ccFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffd76b" stopOpacity="0.45" />
            <stop offset="1" stopColor="#ffd76b" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map(f => (
          <line key={f} x1="4" x2={CC_W - 4} y1={CC_H * f} y2={CC_H * f} className="cg-cc__grid" vectorEffect="non-scaling-stroke" />
        ))}
        {show && tNow > 0 && (
          <>
            <path d={`${line} L${tip[0].toFixed(2)} ${CC_H - 4} L4 ${CC_H - 4} Z`} fill="url(#ccFill)" className="cg-cc__area" />
            <path d={line} className="cg-cc__line" vectorEffect="non-scaling-stroke" />
            {crashed && <path d={`M${tip[0].toFixed(2)} ${tip[1].toFixed(2)} L${(tip[0] + 2).toFixed(2)} ${CC_H - 4}`} className="cg-cc__drop" vectorEffect="non-scaling-stroke" />}
          </>
        )}
      </svg>
      {show ? (
        <div className={`cg-cc__rider ${crashed ? 'cg-cc__rider--fall' : ''}`}
          style={{ left: `${(tip[0] / CC_W) * 100}%`, top: `${(tip[1] / CC_H) * 100}%`, '--a': `${Math.max(-70, Math.min(10, angle))}deg` }}>
          <div className="cg-dragon" style={{ '--fly': `${m < 2 ? 0.42 : m < 4 ? 0.34 : m < 8 ? 0.27 : 0.2}s` }} />
        </div>
      ) : (
        <div className="cg-cc__rider cg-cc__rider--idle" style={{ left: '12%', top: '84%', '--a': '-20deg' }}><div className="cg-dragon" style={{ '--fly': '0.6s' }} /></div>
      )}
      {crashed && (
        <div className="cg-cc__boom" style={{ left: `${(tip[0] / CC_W) * 100}%`, top: `${(tip[1] / CC_H) * 100}%` }}><FI n="boom" size={64} /></div>
      )}
    </div>
  );
}

function Crash({ currency, bet, guardTon, notify, syncBalances, celebrate, overview }) {
  const { t } = useT();
  const [state, setState] = useState(null);
  const [auto, setAuto] = useState('');
  const [busy, setBusy] = useState(false);
  const [dispMult, setDispMult] = useState(1);
  const poll = useRef(null);
  const raf = useRef(null);
  // Snapshot of the last poll so we can interpolate the multiplier locally.
  const snap = useRef({ elapsedMs: 0, growth: 0.06, at: 0, status: null });

  // The server is authoritative: it settles a cash-out at the multiplier of ITS clock when the
  // request lands, and it ends the round at the (secret) crash point. The client only interpolates
  // between polls. If a poll is slow or fails (common in the Telegram in-app browser), the old code
  // kept extrapolating forever and could draw 1.67x while the round had already crashed at 1.49x —
  // the player then "cashed out" into a lost round and it looked like the game cheated.
  // Guard: never extrapolate more than MAX_EXTRAP_MS past the last good snapshot, and stop growing
  // entirely once the snapshot is stale. This keeps the display at-or-behind the server curve, so a
  // player can never be paid LESS than the number they saw.
  // Sized just above the poll interval: in normal operation nothing changes (age < clamp), but a
  // stalled poll can now overshoot by at most e^(0.06*0.55) ≈ 3% instead of running away.
  // Poll cadence stays modest on purpose — /api/games is rate-limited to 600 req/min per IP and
  // mobile users share IPs behind CGNAT, so hammering it would cause the very stalls we're fixing.
  const MAX_EXTRAP_MS = 550;

  const refresh = useCallback(async () => {
    try {
      const s = await api.getCrashState();
      setState(s);
      if (s.balances) syncBalances(s);
      const r = s.round || {};
      snap.current = { elapsedMs: r.elapsedMs || 0, growth: r.growth || 0.06, at: Date.now(), status: r.status, stale: false };
    } catch {
      // Poll failed — freeze the multiplier instead of racing ahead of the server.
      snap.current = { ...snap.current, stale: true };
    }
  }, [syncBalances]);

  useEffect(() => {
    refresh();
    // 400ms: halves the blind window vs the old 600ms while staying well inside the
    // 600 req/min games limiter (150 req/min per player).
    poll.current = setInterval(refresh, 400);
    return () => clearInterval(poll.current);
  }, [refresh]);

  // Smoothly animate the multiplier between polls using the growth formula.
  useEffect(() => {
    const tick = () => {
      const p = snap.current;
      if (p.status === 'running') {
        // Clamp the extrapolation; if the snapshot went stale, hold the last known value.
        const age = p.stale ? 0 : Math.min(Date.now() - p.at, MAX_EXTRAP_MS);
        const ms = p.elapsedMs + age;
        setDispMult(Math.max(1, Math.exp(p.growth * (ms / 1000))));
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, []);

  const round = state?.round;
  const myBet = state?.myBet;
  const status = round?.status;
  const mult = status === 'running' ? dispMult : (status === 'crashed' ? (round?.crashPoint || 1) : (round?.currentMult || 1));

  const placeBet = () => guardTon(bet, async () => {
    setBusy(true);
    try { const r = await api.crashBet(currency, bet, +auto || 0); syncBalances(r.state); notify(t('games.crash.betAccepted')); refresh(); }
    catch (e) { notify(errText(e, t), 'err'); } finally { setBusy(false); }
  });
  const cashout = async () => {
    setBusy(true);
    try {
      const r = await api.crashCashout(); syncBalances(r.state);
      celebrate?.({ amount: r.win, currency: ((r.ladder||r.mines||{}).currency||r.currency||currency), mult: r.mult });
      notify(`${t('games.tookMult', { m: r.mult, amount: fmt(((r.ladder||r.mines||{}).currency||r.currency||currency), r.win) })} ${CUR_ICON[((r.ladder||r.mines||{}).currency||r.currency||currency)]}`);
      refresh();
    } catch (e) { notify(errText(e, t), 'err'); } finally { setBusy(false); }
  };

  const crashed = status === 'crashed';
  const canBet = status === 'betting' && !myBet;
  const canCash = status === 'running' && myBet && !myBet.cashed;
  const myCashed = myBet && myBet.cashed;
  const nextInS = crashed ? Math.ceil((round?.nextInMs || 0) / 1000) : 0;

  return (
    <div className="cg-crash">
      <Hint id="crash" cfg={overview?.config} />
      <div className={`cg-crash-screen ${crashed ? 'crashed' : status === 'running' ? 'running' : ''}`}>
        <CrashChart status={status} mult={mult} growth={round?.growth || snap.current.growth || 0.06} />
        <div className="cg-crash-mult">
          {crashed ? <span className="boom"><FI n="boom" size={34} /> ×{round.crashPoint}</span> : `×${mult.toFixed(2)}`}
        </div>
        <div className="cg-crash-sub">
          {status === 'betting' && t('games.crash.startsIn', { n: Math.ceil((round.startsInMs || 0) / 1000) })}
          {status === 'running' && (myCashed ? `${t('games.crash.cashedOut', { m: myBet.mult })} ✓` : t('games.crash.flying'))}
          {crashed && (nextInS > 0 ? t('games.crash.nextRoundIn', { n: nextInS }) : t('games.crash.crashedShort'))}
        </div>
      </div>

      <div className="cg-crash-actions">
        {canCash ? (
          <button className="cg-btn cashout big" disabled={busy} onClick={cashout}>
            {(() => { const ci = capInfo(currency, (currency === 'tons' ? +((myBet?.amount || bet) * mult).toFixed(4) : Math.floor((myBet?.amount || bet) * mult)), overview?.config); return <>{t('games.crash.cashoutBtn', { m: mult.toFixed(2), amount: fmt(currency, ci.amt) })}{ci.capped && <span className="cg-cap-tag">{t('games.capNote', { maxWin: ci.cap })}</span>}</>; })()}
          </button>
        ) : myCashed ? (
          <button className="cg-btn cashout big" disabled>{t('games.crash.cashedOut', { m: myBet.mult })} ✓</button>
        ) : status === 'running' ? (
          <button className="cg-btn big" disabled>{t('games.crash.roundRunning')}</button>
        ) : crashed ? (
          <button className="cg-btn big" disabled>{nextInS > 0 ? t('games.crash.newRoundIn', { n: nextInS }) : t('games.crash.preparing')}</button>
        ) : myBet ? (
          <button className="cg-btn big" disabled>{t('games.crash.betAcceptedWaiting')} <FI n="crash" size={18} /></button>
        ) : (
          <>
            <div className="cg-auto">
              <span>{t('games.crash.autoLabel')}</span>
              <input type="number" placeholder={t('games.crash.autoPlaceholder')} value={auto} onChange={e => setAuto(e.target.value)} />
            </div>
            <button className="cg-btn primary big" disabled={busy || !canBet} onClick={placeBet}>
              {t('games.placeBet', { amount: fmt(currency, bet) })} <CurIcon cur={currency} size={15} />
            </button>
          </>
        )}
      </div>

      <div className="cg-betlist">
        {(round?.bets || []).slice().sort((a, b) => (b.amount) - (a.amount)).slice(0, 12).map((b, i) => (
          <div key={b.id + i} className={`cg-betrow ${b.cashed ? 'cashed' : ''}`}>
            <span className="cg-betname">{b.name}</span>
            <span className="cg-betamt"><CurIcon cur={b.currency} size={13} /> {fmt(b.currency, b.amount)}</span>
            <span className="cg-betmult">{b.cashed ? `×${b.mult} ✓` : (b.auto ? t('games.crash.autoTag', { a: b.auto }) : '—')}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─────────────────────────── SLOTS («Однорукий бандит», Олег 2026-12-19) ───────────────────────────
const SLOT_IDS = ['crown', 'egg', 'ruby', 'emerald', 'coin', 'bell', 'horseshoe', 'grapes', 'potion'];
// Автомат без рычага + отдельный рычаг (Flow, Олег 20.12): рычаг анимируется при каждом вращении.
const SLOT_REEL_POS = [[24.6, 37.1], [39.3, 51.9], [54.2, 66.6]]; // окна барабанов на slot-machine-nolever.webp, % ширины
const SLOT_REEL_Y = [48.5, 64.0];                                  // % высоты
const SLOT_STRIP = 18;
const slotSrc = (id) => `/assets/fair/games/slots/${id}.webp`;

function Slots({ currency, bet, guardTon, notify, syncBalances, celebrate, overview }) {
  const { t } = useT();
  const table = overview?.slotsTable;
  const [busy, setBusy] = useState(false);
  const [strips, setStrips] = useState(() => [0, 1, 2].map(i => [SLOT_IDS[(i * 3) % 9]]));
  const [spinKey, setSpinKey] = useState(0);
  const [win, setWin] = useState(null);
  const [pull, setPull] = useState(0); // счётчик рывков рычага: новый ключ = анимация заново

  const spin = () => guardTon(bet, async () => {
    setBusy(true); setWin(null); setPull(p => p + 1);
    try {
      const r = await api.slotsSpin(currency, bet);
      if (r?.error) throw new Error(r.error);
      // полоса: текущий символ сверху, случайные, в конце — выпавший
      setStrips(prev => prev.map((s, i) => {
        const fill = Array.from({ length: SLOT_STRIP + i * 6 }, () => SLOT_IDS[Math.floor(Math.random() * 9)]);
        return [s[s.length - 1], ...fill, r.reels[i]];
      }));
      setSpinKey(k => k + 1);
      playSound('spin');
      [0, 1, 2].forEach(i => setTimeout(() => playSound('tick'), 1100 + i * 450));
      setTimeout(() => {
        syncBalances(r);
        const delta = r.win - bet;
        if (r.win > 0) {
          setWin(r);
          playSound('win');
          if (delta > 0) celebrate?.({ amount: delta, currency, mult: r.mult });
          notify(`${t('games.plinko.winToast', { m: r.mult, amount: fmt(currency, Math.max(0, delta)) })} ${CUR_ICON[currency]}`, 'ok');
        } else {
          notify(`${t('games.plinko.lossToast', { m: 0, amount: fmt(currency, bet) })} ${CUR_ICON[currency]}`, 'err');
        }
        setBusy(false);
      }, 1100 + 2 * 450 + 250);
    } catch (e) { notify(errText(e, t), 'err'); setBusy(false); }
  });

  return (
    <div className="cg-slots">
      <div className={`cg-slot-machine ${busy ? 'is-spinning' : ''} ${win ? 'is-win' : ''}`}>
        <img className="cg-slot-machine__art" src="/assets/fair/games/slot-machine-nolever.webp" alt="" draggable="false" />
        {SLOT_REEL_POS.map(([x0, x1], i) => (
          <div key={i} className="cg-reel" style={{ left: `${x0}%`, width: `${x1 - x0}%`, top: `${SLOT_REEL_Y[0]}%`, height: `${SLOT_REEL_Y[1] - SLOT_REEL_Y[0]}%` }}>
            <div key={`${spinKey}-${i}`} className="cg-reel__strip"
              style={{ '--n': strips[i].length - 1, '--d': `${1.1 + i * 0.45}s` }}>
              {strips[i].map((id, j) => <div key={j} className="cg-reel__cell"><img src={slotSrc(id)} alt="" draggable="false" /></div>)}
            </div>
          </div>
        ))}
        <button type="button" className="cg-slot-lever" disabled={busy} onClick={spin} aria-label="lever">
          <img key={pull} className={`cg-slot-lever__img ${pull ? 'is-pulled' : ''}`} src="/assets/fair/games/slot-lever.webp" alt="" draggable="false" />
        </button>
      </div>

      <button className="cg-btn primary big" disabled={busy} onClick={spin}>
        {t('games.slots.spinFor', { amount: fmt(currency, bet) })} <CurIcon cur={currency} size={15} />
      </button>

      {table && (
        <div className="cg-paytable">
          {SLOT_IDS.map(id => (
            <div key={id} className="cg-paytable__row">
              <img className="cg-paytable__one" src={slotSrc(id)} alt="" />
              <span className="cg-paytable__pay"><small>3×</small> ×{table.pay3?.[id]}</span>
              <span className="cg-paytable__pay cg-paytable__pay--two"><small>2×</small> ×{table.pay2?.[id]}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────── MINES ───────────────────────────
function Mines({ currency, bet, guardTon, notify, syncBalances, celebrate, overview, reload }) {
  const { t } = useT();
  const [game, setGame] = useState(null);
  const [bombs, setBombs] = useState(3);
  const [busy, setBusy] = useState(false);

  useEffect(() => { setGame(overview?.active?.mines || null); }, [overview]);

  const start = () => guardTon(bet, async () => {
    setBusy(true);
    try { const r = await api.minesStart(currency, bet, bombs); setGame(r.mines); syncBalances(r); }
    catch (e) { notify(errText(e, t), 'err'); } finally { setBusy(false); }
  });
  const reveal = async (tile) => {
    if (busy || !game || game.status !== 'active' || game.revealed.includes(tile)) return;
    setBusy(true);
    try {
      const r = await api.minesReveal(tile); setGame(r.mines); syncBalances(r);
      if (r.bust) notify(`💥 ${t('games.mines.boom')}`, 'err');
      else if (r.cashed) { celebrate?.({ amount: r.win, currency: ((r.ladder||r.mines||{}).currency||r.currency||currency), mult: r.mult }); notify(`${t('games.tookWin', { amount: fmt(((r.ladder||r.mines||{}).currency||r.currency||currency), r.win) })} ${CUR_ICON[((r.ladder||r.mines||{}).currency||r.currency||currency)]}`); }
    } catch (e) { notify(errText(e, t), 'err'); } finally { setBusy(false); }
  };
  const cashout = async () => {
    setBusy(true);
    try { const r = await api.minesCashout(); setGame(r.mines); syncBalances(r); celebrate?.({ amount: r.win, currency: ((r.ladder||r.mines||{}).currency||r.currency||currency), mult: r.mult }); notify(`${t('games.tookMult', { m: r.mult, amount: fmt(((r.ladder||r.mines||{}).currency||r.currency||currency), r.win) })} ${CUR_ICON[((r.ladder||r.mines||{}).currency||r.currency||currency)]}`); }
    catch (e) { notify(errText(e, t), 'err'); } finally { setBusy(false); }
  };

  const active = game?.status === 'active';
  const done = game && game.status !== 'active';
  const bombSet = new Set(game?.bombPositions || []);

  return (
    <div className="cg-mines">
      <Hint id="mines" cfg={overview?.config} />
      {!active && (
        <div className="cg-mines-setup">
          <div className="cg-row">
            <span>{t('games.mines.bombsLabel')}: <b>{bombs}</b></span>
            <input type="range" min="1" max="24" value={bombs} onChange={e => setBombs(+e.target.value)} />
          </div>
          <button className="cg-btn primary big" disabled={busy} onClick={start}>{t('games.startFor', { amount: fmt(currency, bet) })} <CurIcon cur={currency} size={15} /></button>
        </div>
      )}

      <div className="cg-grid">
        {Array.from({ length: 25 }).map((_, i) => {
          const opened = game?.revealed?.includes(i);
          const isBomb = done && bombSet.has(i);
          return (
            <button key={i}
              className={`cg-cell ${opened ? 'gem' : ''} ${isBomb ? 'bomb' : ''} ${done && !opened && !isBomb ? 'dim' : ''}`}
              disabled={!active || opened || busy}
              onClick={() => reveal(i)}>
              {opened ? <FI n="gem" size={30} /> : isBomb ? <FI n="keg" size={30} /> : ''}
            </button>
          );
        })}
      </div>

      {active && (
        <div className="cg-mines-foot">
          <div className="cg-mult-info">
            <span>{t('games.mines.current', { m: game.multiplier })}</span>
            <span className="next">{t('games.mines.next', { m: game.nextMultiplier })}</span>
          </div>
          <button className="cg-btn cashout big" disabled={busy || game.revealed.length === 0} onClick={cashout}>
            {(() => { const ci = capInfo(currency, (currency === 'tons' ? +(game.bet * game.multiplier).toFixed(4) : Math.floor(game.bet * game.multiplier)), overview?.config); return <>{t('games.cashoutFor', { amount: fmt(currency, ci.amt) })}{ci.capped && <span className="cg-cap-tag">{t('games.capNote', { maxWin: ci.cap })}</span>}</>; })()} <CurIcon cur={currency} size={15} />
          </button>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────── PLINKO ───────────────────────────
function Plinko({ currency, bet, guardTon, notify, syncBalances, celebrate, overview }) {
  const { t } = useT();
  const ROWS = overview?.config?.plinko?.rows || 12;
  const PS = 92 / (ROWS + 1);                  // шаг сетки, % ширины доски
  const pinTop = (r) => 6 + ((r + 1) / ROWS) * 86;
  const bucketLbl = (m) => (m >= 10 ? Math.round(m) : m >= 1 ? +m.toFixed(1) : +m.toFixed(1)).toString().replace(/^0\./, '0.');
  const bucketHeat = (m) => (m >= 10 ? 'hot' : m >= 2 ? 'warm' : m >= 1 ? 'even' : 'cold');
  const [risk, setRisk] = useState('medium');
  const [busy, setBusy] = useState(false);
  const [ball, setBall] = useState(null);     // { left, top } in %  (null = hidden)
  const [hitBucket, setHitBucket] = useState(null);
  const table = overview?.plinkoTable?.[risk] || [];
  const animRef = useRef(null);

  useEffect(() => () => clearInterval(animRef.current), []);

  // Convert the server-provided left/right path into screen positions so the
  // ball visibly bounces down the pyramid into its final bucket.
  const pathToPoints = (path) => {
    // Одна сетка со штырьками и корзинами (Олег 2026-12-19): шаг S% по ширине.
    let rights = 0;
    const pts = [{ left: 50, top: 0 }];
    for (let r = 0; r < ROWS; r++) {
      if (path[r]) rights++;
      const k = r + 1;
      const half = 2 * rights - k;            // -k..+k
      pts.push({ left: 50 + half * PS / 2, top: pinTop(r) - 4 });
    }
    pts.push({ left: pts[pts.length - 1].left, top: 100 });
    return pts;
  };

  const drop = () => guardTon(bet, async () => {
    setBusy(true); setHitBucket(null);
    try {
      const r = await api.plinkoDrop(currency, bet, risk);
      const pts = pathToPoints(r.path);
      let i = 0;
      setBall(pts[0]);
      clearInterval(animRef.current);
      animRef.current = setInterval(() => {
        i++;
        if (i < pts.length) { setBall(pts[i]); return; }
        clearInterval(animRef.current);
        setHitBucket(r.bucket);
        syncBalances(r);
        const delta = r.win - bet;
        if (delta > 0) celebrate?.({ amount: delta, currency, mult: r.mult });
        // Олег 2026-12-19: на ×0.5/×0.3 писать, сколько ушло в минус.
        notify(
          delta > 0 ? `${t('games.plinko.winToast', { m: r.mult, amount: fmt(currency, delta) })} ${CUR_ICON[currency]}`
            : delta < 0 ? `${t('games.plinko.lossToast', { m: r.mult, amount: fmt(currency, -delta) })} ${CUR_ICON[currency]}`
              : t('games.plinko.multOnly', { m: r.mult }),
          delta >= 0 ? 'ok' : 'err',
        );
        setTimeout(() => { setBall(null); setBusy(false); }, 1100);
      }, 110);
    } catch (e) { notify(errText(e, t), 'err'); setBall(null); setBusy(false); }
  });

  return (
    <div className="cg-plinko">
      <Hint id="plinko" cfg={overview?.config} />
      <div className="cg-risk">
        {['low', 'medium', 'high'].map((id) => (
          <button key={id} className={`cg-risk-btn ${risk === id ? 'active' : ''}`} disabled={busy} onClick={() => setRisk(id)}>{t(`games.plinko.risk.${id}`)}</button>
        ))}
      </div>

      <div className="cg-plinko-board cg-plinko-board--grid">
        {Array.from({ length: ROWS }).map((_, row) => (
          Array.from({ length: row + 2 }).map((__, c) => (
            <span className="cg-pin" key={`${row}-${c}`}
              style={{ left: `${50 + (2 * c - (row + 1)) * PS / 2}%`, top: `${pinTop(row)}%` }} />
          ))
        ))}
        {ball && <div className="cg-plinko-ball" style={{ left: `${ball.left}%`, top: `${ball.top}%` }} />}
      </div>

      <div className="cg-buckets cg-buckets--grid" style={{ width: `${PS * table.length}%` }}>
        {table.map((m, i) => (
          <span key={i} title={`×${m}`} className={`cg-bucket cg-bucket--${bucketHeat(m)} ${hitBucket === i ? 'hit' : ''}`}>
            <span className="cg-bucket__x">×</span>{bucketLbl(m)}
          </span>
        ))}
      </div>

      <button className="cg-btn primary big" disabled={busy} onClick={drop}>
        {busy ? t('games.plinko.dropping') : <>{t('games.plinko.dropFor', { amount: fmt(currency, bet) })} <CurIcon cur={currency} size={15} /></>}
      </button>
    </div>
  );
}

// ─────────────────────────── LADDER ───────────────────────────
function Ladder({ currency, bet, guardTon, notify, syncBalances, celebrate, overview, reload }) {
  const { t } = useT();
  const [game, setGame] = useState(null);
  const [difficulty, setDifficulty] = useState('medium');
  const [busy, setBusy] = useState(false);

  useEffect(() => { setGame(overview?.active?.ladder || null); }, [overview]);

  const start = () => guardTon(bet, async () => {
    setBusy(true);
    try { const r = await api.ladderStart(currency, bet, difficulty); setGame(r.ladder); syncBalances(r); }
    catch (e) { notify(errText(e, t), 'err'); } finally { setBusy(false); }
  });
  const pick = async (tile) => {
    if (busy || !game || game.status !== 'active') return;
    setBusy(true);
    try {
      const r = await api.ladderPick(tile); setGame(r.ladder); syncBalances(r);
      if (r.bust) notify(`💥 ${t('games.ladder.wrongDoor')}`, 'err');
      else if (r.cashed) { celebrate?.({ amount: r.win, currency: ((r.ladder||r.mines||{}).currency||r.currency||currency), mult: r.mult }); notify(`${t('games.ladder.summit', { amount: fmt(((r.ladder||r.mines||{}).currency||r.currency||currency), r.win) })} ${CUR_ICON[((r.ladder||r.mines||{}).currency||r.currency||currency)]}`); }
    } catch (e) { notify(errText(e, t), 'err'); } finally { setBusy(false); }
  };
  const cashout = async () => {
    setBusy(true);
    try { const r = await api.ladderCashout(); setGame(r.ladder); syncBalances(r); celebrate?.({ amount: r.win, currency: ((r.ladder||r.mines||{}).currency||r.currency||currency), mult: r.mult }); notify(`${t('games.tookMult', { m: r.mult, amount: fmt(((r.ladder||r.mines||{}).currency||r.currency||currency), r.win) })} ${CUR_ICON[((r.ladder||r.mines||{}).currency||r.currency||currency)]}`); }
    catch (e) { notify(errText(e, t), 'err'); } finally { setBusy(false); }
  };

  const active = game?.status === 'active';
  const tiles = game?.tiles || (overview?.config?.ladder?.difficulties?.[difficulty]?.tiles) || 3;
  const levels = overview?.config?.ladder?.levels || 8;

  return (
    <div className="cg-ladder">
      <Hint id="ladder" cfg={overview?.config} />
      {!active && (
        <div className="cg-ladder-setup">
          <div className="cg-diff">
            {['easy', 'medium', 'hard'].map((id) => (
              <button key={id} className={`cg-diff-btn ${difficulty === id ? 'active' : ''}`} onClick={() => setDifficulty(id)}>{t(`games.ladder.diff.${id}`)}</button>
            ))}
          </div>
          <button className="cg-btn primary big" disabled={busy} onClick={start}>{t('games.startFor', { amount: fmt(currency, bet) })} <CurIcon cur={currency} size={15} /></button>
        </div>
      )}

      <div className="cg-rungs">
        {Array.from({ length: levels }).map((_, idx) => {
          const lvl = levels - 1 - idx; // top = highest
          const isCurrent = active && lvl === game.step;
          const passed = active && lvl < game.step;
          return (
            <div key={lvl} className={`cg-rung ${isCurrent ? 'current' : ''} ${passed ? 'passed' : ''}`}>
              <span className="cg-rung-lbl">×{lvlMult(overview, game, difficulty, lvl + 1)}</span>
              <div className="cg-doors">
                {Array.from({ length: tiles }).map((__, d) => (
                  <button key={d} className="cg-door" disabled={!isCurrent || busy} onClick={() => pick(d)}>
                    {passed ? '✓' : isCurrent ? <FI n="door" size={26} /> : ''}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {active && game.step > 0 && (
        <button className="cg-btn cashout big" disabled={busy} onClick={cashout}>
          {(() => { const ci = capInfo(currency, (currency === 'tons' ? +(game.bet * game.multiplier).toFixed(4) : Math.floor(game.bet * game.multiplier)), overview?.config); return <>{t('games.ladder.cashoutBtn', { m: game.multiplier, amount: fmt(currency, ci.amt) })}{ci.capped && <span className="cg-cap-tag">{t('games.capNote', { maxWin: ci.cap })}</span>}</>; })()} <CurIcon cur={currency} size={15} />
        </button>
      )}
    </div>
  );
}

function lvlMult(overview, game, difficulty, step) {
  const diffs = overview?.config?.ladder?.difficulties;
  const edge = overview?.config?.houseEdge || 0.03;
  const d = (game?.difficulty) || difficulty;
  const cfg = diffs?.[d];
  if (!cfg) return '';
  const p = cfg.safe / cfg.tiles;
  return (Math.pow((1 - edge) / p, step)).toFixed(2);
}
