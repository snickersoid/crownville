import { useState, useEffect, useCallback, useRef } from 'react';
import * as api from '../api';
import { UiIcon, ResIcon } from '../contexts/UiIconsContext';
import { useT } from '../i18n/index.jsx';
import TonDisclaimer from './TonDisclaimer';
import './GamesPanel.css';

// Emoji fallbacks — used only inside toast strings (notify) where JSX can't go.
const CUR_ICON = { gold: '🪙', tons: '💎' };

// Visible currency icon — same custom art as the top resource bar.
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
  return { min: lim.min ?? 0.1, max: lim.max ?? 2, maxWin: cfg?.maxWin?.tons ?? 20, maxWinTon: cfg?.maxWin?.tons ?? 20,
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

  useEffect(() => {
    const lim = overview?.config?.betLimits?.[currency];
    if (lim) setBet(currency === 'tons' ? 0.5 : 500);
  }, [currency]); // eslint-disable-line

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
        {[['crash', 'game_crash'], ['mines', 'game_mines'], ['plinko', 'game_plinko'], ['ladder', 'game_ladder']].map(([id, icon]) => (
          <button key={id} className={`cg-tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
            <UiIcon id={icon} size={26} />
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
            <div className="cg-win-coins"><CurIcon cur={win.currency} size={44} /></div>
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
  const step = currency === 'tons' ? 0.1 : 100;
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
        <div className="cg-crash-basilisk" style={{ transform: `translateY(${status === 'running' ? -Math.min(60, (mult - 1) * 12) : 0}px)` }}><UiIcon id="game_crash" size={48} /></div>
        <div className="cg-crash-mult">
          {crashed ? <span className="boom"><UiIcon id="crash_boom" size={26} /> ×{round.crashPoint}</span> : `×${mult.toFixed(2)}`}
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
          <button className="cg-btn big" disabled>{t('games.crash.betAcceptedWaiting')} <UiIcon id="game_crash" size={16} /></button>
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
              {opened ? <UiIcon id="mines_gem" size={26} /> : isBomb ? <UiIcon id="game_mines" size={26} /> : ''}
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
    let rights = 0;
    const pts = [{ left: 50, top: 1 }];
    for (let r = 0; r < ROWS; r++) {
      if (path[r]) rights++;
      const k = r + 1;
      const half = 2 * rights - k;            // -k..+k
      pts.push({ left: 50 + (half / ROWS) * 42, top: 1 + (k / ROWS) * 90 });
    }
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
        notify(delta >= 0 ? `${t('games.plinko.winToast', { m: r.mult, amount: fmt(currency, delta) })} ${CUR_ICON[currency]}` : t('games.plinko.multOnly', { m: r.mult }), delta >= 0 ? 'ok' : 'err');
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

      <div className="cg-plinko-board">
        {Array.from({ length: ROWS }).map((_, row) => (
          <div className="cg-pin-row" key={row}>
            {Array.from({ length: row + 2 }).map((__, c) => <span className="cg-pin" key={c} />)}
          </div>
        ))}
        {ball && <div className="cg-plinko-ball" style={{ left: `${ball.left}%`, top: `${ball.top}%` }} />}
      </div>

      <div className="cg-buckets">
        {table.map((m, i) => (
          <span key={i} className={`cg-bucket ${hitBucket === i ? 'hit' : ''} ${m >= 2 ? 'big' : m < 1 ? 'low' : ''}`}>×{m}</span>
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
                    {passed ? '✓' : isCurrent ? <UiIcon id="ladder_door" size={22} /> : ''}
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
