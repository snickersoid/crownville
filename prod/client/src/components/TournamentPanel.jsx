import { trx, dloc } from '../i18n/tx.js';
import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  getTournamentState,
  getTournamentLeaderboard,
  tournamentOptIn,
  tournamentFindOpponent,
  tournamentAccept,
  tournamentReject,
  getTournamentHistory,
  tournamentBuyResourcePack,
  tournamentBuyTonPack,
  tournamentBuyPowerBoost,
} from '../api';
import { useT } from '../i18n';
import TournamentBattleReport, { normalizeTournamentReport } from './TournamentBattleReport';

const WIKI_LANGS = new Set(['ru', 'uk', 'es', 'pt', 'tr', 'ar']);
function wikiTournamentUrl(lang) {
  const prefix = WIKI_LANGS.has(lang) ? `${lang}/` : '';
  return `https://wiki.crownville.online/#/${prefix}tournament`;
}

function formatNumber(n) {
  if (n == null) return '—';
  const v = Number(n);
  if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(1) + 'M';
  if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  return (Math.round(v * 10) / 10).toString();
}

function formatDuration(sec, t) {
  const u = t
    ? { d: t('tpx.unitD'), h: t('tpx.unitH'), m: t('tpx.unitM'), s: t('tpx.unitS') }
    : { d: trx("д"), h: trx("ч"), m: trx("м"), s: trx("с") };
  if (sec <= 0) return `0${u.s}`;
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (d > 0) return `${d}${u.d} ${h}${u.h}`;
  if (h > 0) return `${h}${u.h} ${m}${u.m}`;
  if (m > 0) return `${m}${u.m} ${String(s).padStart(2, '0')}${u.s}`;
  return `${s}${u.s}`;
}

const MEDAL = ['🥇', '🥈', '🥉'];


export default function TournamentPanel({ onClose, telegramId }) {
  const { t, lang } = useT();
  const wikiUrl = useMemo(() => wikiTournamentUrl(lang), [lang]);
  const [state, setState] = useState(null);
  const [leaderboard, setLeaderboard] = useState([]);
  const [history, setHistory] = useState([]);
  const [battleHistory, setBattleHistory] = useState([]);
  const [tab, setTab] = useState('challenges');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [toast, setToast] = useState(null);
  const [resultDialog, setResultDialog] = useState(null);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [busy, setBusy] = useState(false);
  const [nowSec, setNowSec] = useState(Math.floor(Date.now() / 1000));

  useEffect(() => {
    const iv = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(iv);
  }, []);

  const loadAll = useCallback(async () => {
    try {
      setError(null);
      const [s, lb, h] = await Promise.all([
        getTournamentState(),
        getTournamentLeaderboard().catch(() => ({ leaderboard: [] })),
        getTournamentHistory().catch(() => ({ history: [] })),
      ]);
      setState(s);
      setLeaderboard(lb.leaderboard || []);
      setBattleHistory(h.history || []);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  useEffect(() => {
    const iv = setInterval(loadAll, 60000);
    return () => clearInterval(iv);
  }, [loadAll]);

  const showToast = (text) => {
    setToast(text);
    setTimeout(() => setToast(null), 3000);
  };

  const handleOptIn = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await tournamentOptIn();
      if (r.state) setState(r.state);
      showToast(t('tpx.toastOptedIn'));
      await loadAll();
    } catch (e) {
      showToast(e.message || t('tpx.error'));
    } finally {
      setBusy(false);
    }
  };

  const handleFind = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await tournamentFindOpponent();
      showToast(t('tpx.toastChallengeAdded'));
      await loadAll();
    } catch (e) {
      showToast(e.message || t('tpx.error'));
    } finally {
      setBusy(false);
    }
  };

  // Общий подтверждающий диалог для начала боя (accept/attack).
  // mode: 'accept' (я защитник) или 'attack' (я атакующий).
  // Ты атакующий → твой заряд тратится. Ты защитник → заряд атакующего-противника может быть истрачен.
  const openBattleConfirm = (ch, mode) => {
    const myPower = state?.me?.power || 0;
    const oppPower = ch.opponentPower || 0;
    const meIsAttacker = String(ch.fromId) === String(telegramId);
    const myPowerCharges = state?.me?.powerCharges || 0;
    const myBattleCharges = state?.me?.battleCharges || 0;
    const myCharges = myBattleCharges + myPowerCharges;
    const willUseCharge = myCharges > 0;
    const attackMul = myPowerCharges > 0
      ? (state?.packs?.powerBoost?.attackMul || 2)
      : (state?.packs?.chargeEffect?.attackMul || 1.5);
    const defenseMul = myPowerCharges > 0
      ? (state?.packs?.powerBoost?.defenseMul || 1)
      : (state?.packs?.chargeEffect?.defenseMul || 1.3);
    const packAttackPct = Math.round((attackMul - 1) * 100);
    const packDefensePct = Math.round((defenseMul - 1) * 100);
    const boostLabel = myPowerCharges > 0 ? `×${attackMul}` : `+${packAttackPct}%`;

    const myEffectivePower = willUseCharge
      ? Math.round(myPower * attackMul)
      : myPower;
    const weaker = myEffectivePower < oppPower;

    setConfirmDialog({
      kind: 'battle',
      mode,
      opponentName: ch.opponentName,
      opponentPower: oppPower,
      myPower,
      myEffectivePower,
      meIsAttacker,
      willUseCharge,
      myCharges,
      packAttackPct,
      packDefensePct,
      boostLabel,
      weaker,
      onConfirm: async () => {
        setConfirmDialog(null);
        setBusy(true);
        try {
          const r = await tournamentAccept(ch.id);
          setResultDialog(r.report || {
            won: r.myResult === 'win',
            opponentName: ch.opponentName,
            ratingDelta: r.myDelta,
            atkPower: r.atkPower,
            defPower: r.defPower,
            meIsAttacker: r.attackerId === telegramId,
            myLosses: r.myLosses || null,
            myLoot: r.myLoot || null,
            myResourceLost: r.myResourceLost || null,
            usedCharge: !!r.usedCharge,
            chargesAfter: r.chargesAfter,
          });
          await loadAll();
        } catch (e) {
          showToast(e.message || t('tpx.error'));
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleAccept = (ch) => {
    if (busy) return;
    openBattleConfirm(ch, 'accept');
  };

  const handleBuyResourcePack = (price, nextIdx) => {
    if (busy) return;
    setConfirmDialog({
      kind: 'resource',
      price,
      index: nextIdx,
      onConfirm: async () => {
        setConfirmDialog(null);
        setBusy(true);
        try {
          const r = await tournamentBuyResourcePack();
          showToast(t('tpx.toastResourcePackBought', { n: r.packNumber }));
          await loadAll();
        } catch (e) {
          showToast(e.message || t('tpx.error'));
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleBuyTonPack = (price, nextIdx) => {
    if (busy) return;
    const topPrize = state?.packs?.topPrize?.first || 0;
    setConfirmDialog({
      kind: 'ton',
      price,
      index: nextIdx,
      topPrize,
      warnExpensive: price > topPrize,
      onConfirm: async () => {
        setConfirmDialog(null);
        setBusy(true);
        try {
          const r = await tournamentBuyTonPack();
          showToast(t('tpx.toastTonPackBought', { n: r.packNumber }));
          await loadAll();
        } catch (e) {
          showToast(e.data?.code === 'COMP_TON_NOT_ALLOWED'
            ? t('tpx.realTonNeed', { need: e.data.need, have: e.data.have })
            : (e.message || t('tpx.error')));
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleBuyPowerBoost = (price, remainingToday) => {
    if (busy) return;
    if (remainingToday <= 0) {
      showToast(t('tpx.toastPowerBoostLimit'));
      return;
    }
    setConfirmDialog({
      kind: 'power',
      price,
      remainingToday,
      onConfirm: async () => {
        setConfirmDialog(null);
        setBusy(true);
        try {
          await tournamentBuyPowerBoost();
          showToast(t('tpx.toastPowerBoostBought', { left: remainingToday - 1 }));
          await loadAll();
        } catch (e) {
          showToast(e.data?.code === 'COMP_TON_NOT_ALLOWED'
            ? t('tpx.realTonNeed', { need: e.data.need, have: e.data.have })
            : (e.message || t('tpx.error')));
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleReject = (ch) => {
    if (busy) return;
    const incoming = ch.toId === telegramId || ch.role === 'incoming';
    setConfirmDialog({
      kind: 'reject',
      incoming,
      opponentName: ch.opponentName,
      onConfirm: async () => {
        setConfirmDialog(null);
        setBusy(true);
        try {
          const r = await tournamentReject(ch.id);
          if (incoming && r.report) {
            setResultDialog(r.report);
          } else {
            showToast(incoming ? t('tpx.toastChallengeRejected') : t('tpx.toastChallengeCancelled'));
          }
          await loadAll();
        } catch (e) {
          showToast(e.message || t('tpx.error'));
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const pendingIncoming = state?.incoming || [];
  const pendingOutgoing = state?.outgoing || [];
  const totalPending = pendingIncoming.length + pendingOutgoing.length;

  const remainingSec = state?.active ? Math.max(0, (state.endAt || 0) - nowSec) : 0;

  const myRow = useMemo(
    () => leaderboard.find(r => String(r.playerId) === String(telegramId)),
    [leaderboard, telegramId]
  );

  const charges = (state?.me?.battleCharges || 0) + (state?.me?.powerCharges || 0);
  const powerCharges = state?.me?.powerCharges || 0;
  const battleCharges = state?.me?.battleCharges || 0;
  const nextAttackMul = powerCharges > 0
    ? (state?.packs?.powerBoost?.attackMul || 2)
    : (state?.packs?.chargeEffect?.attackMul || 1.5);
  const nextDefenseMul = powerCharges > 0
    ? (state?.packs?.powerBoost?.defenseMul || 1)
    : (state?.packs?.chargeEffect?.defenseMul || 1.3);
  const nextAtkPct = Math.round((nextAttackMul - 1) * 100);
  const nextDefPct = Math.round((nextDefenseMul - 1) * 100);
  const chargedPower = state?.me?.chargedPower || state?.me?.power || 0;
  const rawPower = state?.me?.power || 0;

  return (
    <div className="tournament-overlay" onClick={onClose}>
      <div className="tournament-panel" onClick={(e) => e.stopPropagation()}>
        <button className="tournament-panel__close" onClick={onClose}>✕</button>

        <div className="tournament-panel__header">
          <div className="tournament-panel__title">🏆 {t('tpx.title')}</div>
          {state?.active ? (
            <>
              <div className="tournament-panel__subtitle">
                {t('tpx.untilEnd')} <b>{formatDuration(remainingSec, t)}</b> ·
                {' '}{t('tpx.participants')} <b>{state.participantCount}</b>
              </div>
              <PrizePoolLine
                prizeSum={state.prizeSum}
                pool={state.poolAccumulator}
              />
            </>
          ) : state?.announcement?.startsAt ? (
            <div className="tournament-panel__subtitle">
              {t('tpx.untilStart')} <b>{formatDuration(Math.max(0, state.announcement.startsAt - nowSec), t)}</b>
            </div>
          ) : state?.announcement ? (
            <div className="tournament-panel__subtitle">{t('tpx.soon')}</div>
          ) : (
            <div className="tournament-panel__subtitle">{t('tpx.notRunning')}</div>
          )}
          <a
            href={wikiUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="tournament-panel__wiki"
          >
            📖 {t('tpx.rulesWiki')}
          </a>
        </div>

        {loading && <div className="tournament-loading">{t('tpx.loading')}</div>}
        {error && <div className="tournament-error">⚠ {error}</div>}

        {!loading && state?.active && (
          <>
            <div className="tournament-summary">
              <div className="tournament-summary__row">
                <div className="tournament-summary__metric">
                  <div className="tournament-summary__label">{t('tpx.myRating')}</div>
                  <div className="tournament-summary__value">
                    {state.me?.rating || 0}
                  </div>
                </div>
                <div className="tournament-summary__metric">
                  <div className="tournament-summary__label">{t('tpx.rank')}</div>
                  <div className="tournament-summary__value">
                    {state.me?.rank ? `#${state.me.rank}` : '—'}
                  </div>
                </div>
                <div className="tournament-summary__metric">
                  <div className="tournament-summary__label" title={formatTournamentWl(state.me, t).title}>{t('tpx.battlesWl')}</div>
                  <div className="tournament-summary__value">
                    {(state.me?.wins || 0)} / {(state.me?.losses || 0)}
                    {(state.me?.walkovers || 0) > 0 && (
                      <span className="tournament-summary__walkovers" title={t('tpx.techWins')}> +{state.me.walkovers}T</span>
                    )}
                  </div>
                </div>
                <div className="tournament-summary__metric">
                  <div className="tournament-summary__label">
                    {charges > 0
                      ? (powerCharges > 0 ? t('tpx.powerWithBoost', { mul: nextAttackMul }) : t('tpx.powerWithCharge', { pct: nextAtkPct }))
                      : t('tpx.power')}
                  </div>
                  <div className="tournament-summary__value">
                    {formatNumber(charges > 0 ? chargedPower : rawPower)}
                  </div>
                </div>
              </div>
              {charges > 0 && (
                <div className="tournament-summary__charges">
                  ⚡ {t('tpx.youHave')} <b>{charges}</b> {charges === 1 ? t('tpx.chargeOne') : (charges < 5 ? t('tpx.chargeFew') : t('tpx.chargeMany'))}
                  {powerCharges > 0 && battleCharges > 0
                    ? <> {t('tpx.chargeMixed', { mul: nextAttackMul, pct: nextAtkPct })}</>
                    : powerCharges > 0
                      ? <> {t('tpx.chargePowerOnly1')}<b>×{nextAttackMul}</b>{t('tpx.chargePowerOnly2')}</>
                      : <> {t('tpx.chargePackOnly', { atk: nextAtkPct, def: nextDefPct })}</>}
                </div>
              )}
              {myRow?.prize > 0 && (
                <div className="tournament-summary__prize">
                  📦 {t('tpx.yourCurrentPrize')} <b>{myRow.prize} GRAM</b> ({t('tpx.placeShort')}#{myRow.rank})
                </div>
              )}
              {!state.me?.optedIn && state.eligible && (
                <div className="tournament-optin">
                  <p>{t('tpx.optinInfo1')}<b>{t('tpx.optinInfoNot')}</b>{t('tpx.optinInfo2')}</p>
                  <button
                    type="button"
                    className="tournament-btn tournament-btn--primary tournament-btn--optin"
                    onClick={handleOptIn}
                    disabled={busy}
                  >
                    ✅ {t('tpx.joinTournament')}
                  </button>
                </div>
              )}
              {state.me?.optedIn && (
                <div className="tournament-hint" style={{ marginTop: 6, fontSize: 12, opacity: 0.85 }}>
                  {t('tpx.optedInHint')}
                </div>
              )}
              {!state.eligible && (
                <div className="tournament-warn">
                  ⚠ {t('tpx.minArmyWarn', { n: state.minArmy })}
                </div>
              )}
              {state.me?.walkoversCap > 0 && (
                <div className="tournament-hint" style={{ marginTop: 6, fontSize: 12, opacity: 0.85 }}>
                  {t('tpx.walkoversHint', { today: state.me.walkoversToday || 0, cap: state.me.walkoversCap })}
                </div>
              )}
            </div>

            <div className="tournament-panel__tabs">
              <button
                className={`tournament-panel__tab${tab === 'challenges' ? ' tournament-panel__tab--active' : ''}`}
                onClick={() => setTab('challenges')}
              >
                ⚔️ {t('tpx.tabChallenges')} {totalPending > 0 && <span className="tournament-panel__tab-badge">{totalPending}</span>}
              </button>
              <button
                className={`tournament-panel__tab${tab === 'packs' ? ' tournament-panel__tab--active' : ''}`}
                onClick={() => setTab('packs')}
              >
                🎁 {t('tpx.tabPacks')}
              </button>
              <button
                className={`tournament-panel__tab${tab === 'leaderboard' ? ' tournament-panel__tab--active' : ''}`}
                onClick={() => setTab('leaderboard')}
              >
                🏅 {t('tpx.tabTop100')}
              </button>
              <button
                className={`tournament-panel__tab${tab === 'history' ? ' tournament-panel__tab--active' : ''}`}
                onClick={() => setTab('history')}
              >
                📜 {t('tpx.tabHistory')}
              </button>
            </div>

            {tab === 'challenges' && (
              <div className="tournament-section">
                <div className="tournament-section__header">
                  <div>
                    <div className="tournament-section__title">{t('tpx.incomingChallenges', { n: pendingIncoming.length })}</div>
                    <div className="tournament-section__hint">
                      {t('tpx.rulesLine1')}<br />
                      {t('tpx.rulesLine2a')}<b>{t('tpx.rulesLine2b')}</b>{t('tpx.rulesLine2c')}<br />
                      {t('tpx.rulesLine3a')}<b>{t('tpx.autoTag')}</b>{t('tpx.rulesLine3b')}<br />
                      {t('tpx.rulesLine4a')}<b>{t('tpx.rulesLine4b')}</b>{t('tpx.rulesLine4c')}<b>{t('tpx.rulesLine4d')}</b>{t('tpx.rulesLine4e')}<br />
                      {t('tpx.rulesLine5')}<br />
                      {t('tpx.rulesLine6')}<br />
                      {t('tpx.rulesLine7')}
                    </div>
                  </div>
                  <button
                    className="tournament-btn tournament-btn--primary"
                    onClick={handleFind}
                    disabled={busy || !state.me?.optedIn || totalPending >= (state.config?.maxPendingForMe || state.config?.maxPending || 10)}
                    title={!state.me?.optedIn ? t('tpx.joinFirst') : (totalPending >= (state.config?.maxPendingForMe || 10) ? t('tpx.challengeLimitReached') : '')}
                  >
                    🎯 {t('tpx.findOpponent')} ({totalPending}/{state.config?.maxPendingForMe || state.config?.maxPending || 10})
                  </button>
                </div>

                {pendingIncoming.length === 0 && (
                  <div className="tournament-empty">{t('tpx.noIncoming')}</div>
                )}
                {pendingIncoming.map(ch => (
                  <ChallengeRow
                    key={ch.id}
                    ch={ch}
                    direction="incoming"
                    onAccept={() => handleAccept(ch)}
                    onReject={() => handleReject(ch)}
                    nowSec={nowSec}
                    busy={busy}
                  />
                ))}

                <div className="tournament-section__hint">
                  {t('tpx.pairLimitHint', { n: state.config?.battle?.maxPairBattlesPerDay || 3 })}
                </div>

                <div className="tournament-section__title tournament-section__title--sub">
                  {t('tpx.outgoing', { n: pendingOutgoing.length })}
                </div>
                {pendingOutgoing.length === 0 && (
                  <div className="tournament-empty">{t('tpx.noOutgoing')}</div>
                )}
                {pendingOutgoing.map(ch => (
                  <ChallengeRow
                    key={ch.id}
                    ch={ch}
                    direction="outgoing"
                    onReject={() => handleReject(ch)}
                    nowSec={nowSec}
                    busy={busy}
                  />
                ))}
              </div>
            )}

            {tab === 'packs' && (
              <div className="tournament-section">
                <PacksTab
                  packs={state.packs}
                  poolAccumulator={state.poolAccumulator}
                  charges={charges}
                  powerCharges={powerCharges}
                  chargesUsed={(state.me?.chargesUsed || 0) + (state.me?.powerChargesUsed || 0)}
                  rawPower={rawPower}
                  chargedPower={chargedPower}
                  onBuyResource={handleBuyResourcePack}
                  onBuyTon={handleBuyTonPack}
                  onBuyPowerBoost={handleBuyPowerBoost}
                  busy={busy}
                />
              </div>
            )}

            {tab === 'leaderboard' && (
              <div className="tournament-section">
                <Leaderboard rows={leaderboard} telegramId={telegramId} />
              </div>
            )}

            {tab === 'history' && (
              <div className="tournament-section">
                <div className="tournament-lb-hint" style={{ marginBottom: 8 }}>
                  {t('tpx.historyTapHint')}
                </div>
                <TournamentHistory
                  rows={battleHistory}
                  onOpenReport={(h) => setResultDialog(h.report || h)}
                />
              </div>
            )}
          </>
        )}

        {!loading && !state?.active && (
          <div className="tournament-section">
            {state?.announcement?.startsAt ? (
              <div className="tournament-announce">
                <div className="tournament-announce__title">
                  🏆 {state.announcement.title || t('tpx.soonTournament')}
                </div>
                <div className="tournament-announce__countdown">
                  ⏳ {t('tpx.untilStart')} <b>{formatDuration(Math.max(0, state.announcement.startsAt - nowSec), t)}</b>
                </div>
                <div className="tournament-announce__message">
                  {state.announcement.message}
                </div>
                <div className="tournament-announce__hint">
                  {t('tpx.announceHintScheduled')}
                </div>
              </div>
            ) : state?.announcement ? (
              <div className="tournament-announce">
                <div className="tournament-announce__title">
                  🏆 {state.announcement.title || t('tpx.soonTournament')}
                </div>
                <div className="tournament-announce__countdown">
                  ⏳ {t('tpx.soon')}
                </div>
                {state.announcement.message && (
                  <div className="tournament-announce__message">
                    {state.announcement.message}
                  </div>
                )}
                <div className="tournament-announce__hint">
                  {t('tpx.announceHintNoDate')}
                </div>
              </div>
            ) : (
              <div className="tournament-empty">
                {t('tpx.notRunningAdmin')}
              </div>
            )}
            {history.length > 0 && (
              <>
                <div className="tournament-section__title">{t('tpx.pastTournaments')}</div>
                {history.map((h) => (
                  <div key={h.id} className="tournament-history-row">
                    <div className="tournament-history-row__title">
                      {new Date(h.startedAt * 1000).toLocaleDateString(dloc())} — {new Date(h.endedAt * 1000).toLocaleDateString(dloc())}
                    </div>
                    <div className="tournament-history-row__meta">
                      {t('tpx.participants')} {h.participantCount} · {t('tpx.prizePoolShort')} {h.prizeSum} GRAM
                    </div>
                    <div className="tournament-history-row__winners">
                      {h.winners.slice(0, 3).map((w, i) => (
                        <div key={w.playerId}>
                          {MEDAL[i]} {w.name} — {w.prize} GRAM ({trx('{0} rating', [w.rating])})
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        )}

        {toast && <div className="tournament-toast">{toast}</div>}
        {resultDialog && (
          <ResultDialog data={resultDialog} onClose={() => setResultDialog(null)} />
        )}
        {confirmDialog && (
          <ConfirmDialog data={confirmDialog} onCancel={() => setConfirmDialog(null)} />
        )}
      </div>
    </div>
  );
}

function PrizePoolLine({ prizeSum, pool }) {
  const { t } = useT();
  const bonusTons = +(pool?.tons || 0);
  const res = pool?.resources || {};
  const hasRes = (res.gold || 0) + (res.food || 0) + (res.wood || 0) + (res.ore || 0) > 0;
  return (
    <div className="tournament-panel__pool">
      <div className="tournament-panel__pool-line">
        💰 {t('tpx.prizePool')} <b>{prizeSum} GRAM</b>
        {bonusTons > 0 && <> <span className="tournament-panel__pool-plus">+{bonusTons.toFixed(2)} GRAM</span></>}
      </div>
      {hasRes && (
        <div className="tournament-panel__pool-line tournament-panel__pool-line--res">
          🏅 {t('tpx.fromPacksToPool')}
          {(res.gold || 0) > 0 && <> <span>🪙 {formatNumber(res.gold)}</span></>}
          {(res.food || 0) > 0 && <> <span>🍞 {formatNumber(res.food)}</span></>}
          {(res.wood || 0) > 0 && <> <span>🪵 {formatNumber(res.wood)}</span></>}
          {(res.ore || 0) > 0 && <> <span>⛏ {formatNumber(res.ore)}</span></>}
        </div>
      )}
      <div className="tournament-panel__pool-hint">
        {t('tpx.poolHint')}
      </div>
    </div>
  );
}

function ChallengeRow({ ch, direction, onAccept, onReject, nowSec, busy }) {
  const { t } = useT();
  const timeLeft = Math.max(0, (ch.expiresAt || 0) - nowSec);
  const timedOut = !!(ch.timedOut || timeLeft <= 0);
  let timerClass = 'tournament-challenge__timer';
  if (timedOut) timerClass += ' tournament-challenge__timer--expired';
  else if (timeLeft <= 60) timerClass += ' tournament-challenge__timer--critical';
  else if (timeLeft <= 600) timerClass += ' tournament-challenge__timer--urgent';
  else if (timeLeft <= 3600) timerClass += ' tournament-challenge__timer--soon';

  const timerLabel = timedOut
    ? (direction === 'outgoing' ? t('tpx.timerExpiredWalkover') : t('tpx.timerOut'))
    : formatDuration(timeLeft, t);

  const timerTitle = timedOut
    ? (direction === 'outgoing'
      ? t('tpx.timerTitleOutgoing')
      : t('tpx.timerTitleIncoming'))
    : t('tpx.timerTitleActive', { time: formatDuration(timeLeft, t) });

  return (
    <div className={`tournament-challenge${timedOut ? ' tournament-challenge--expired' : ''}`}>
      <div className="tournament-challenge__info">
        <div className="tournament-challenge__name">
          {direction === 'incoming' ? '↙' : '↗'} <b>{ch.opponentName}</b>
          {ch.auto && <span className="tournament-challenge__tag">{t('tpx.autoTag')}</span>}
        </div>
        <div className="tournament-challenge__stats">
          ⚡ {formatNumber(ch.opponentPower || 0)} · 👥 {ch.opponentTotalUnits || 0}
          <span className={timerClass} title={timerTitle}>
            ⏳ {timerLabel}
          </span>
        </div>
        {timedOut && (
          <div className="tournament-challenge__expired-hint">
            {direction === 'outgoing'
              ? t('tpx.expiredHintOutgoing')
              : t('tpx.expiredHintIncoming')}
          </div>
        )}
      </div>
      <div className="tournament-challenge__actions">
        {direction === 'incoming' ? (
          <button
            className="tournament-btn tournament-btn--accept"
            onClick={onAccept}
            disabled={busy}
          >
            ⚔️ {timedOut ? t('tpx.acceptUrgent') : t('tpx.accept')}
          </button>
        ) : (
          <span className={`tournament-challenge__waiting${timedOut ? ' tournament-challenge__waiting--done' : ''}`}>
            {timedOut ? t('tpx.waitingClose') : t('tpx.waitingReply')}
          </span>
        )}
        <button
          className="tournament-btn tournament-btn--reject"
          onClick={onReject}
          disabled={busy}
        >
          ✕ {direction === 'incoming' ? t('tpx.reject') : t('tpx.cancel')}
        </button>
      </div>
    </div>
  );
}

function formatTournamentWl(entry, t) {
  const wins = entry?.wins || 0;
  const walkovers = entry?.walkovers || 0;
  const losses = entry?.losses || 0;
  const title = t
    ? (walkovers > 0
      ? t('tpx.wlTitleWithWalkovers', { wins, walkovers, losses })
      : t('tpx.wlTitle', { wins, losses }))
    : (walkovers > 0
      ? trx("{0} побед в бою, {1} тех. (отказ/тайм-аут), {2} пораж.", [wins, walkovers, losses])
      : trx("{0} побед в бою · {1} пораж.", [wins, losses]));
  const label = walkovers > 0 ? `${wins}+${walkovers}T-${losses}` : `${wins}-${losses}`;
  return { label, title, wins, walkovers, losses };
}

function Leaderboard({ rows, telegramId }) {
  const { t } = useT();
  if (!rows.length) return <div className="tournament-empty">{t('tpx.empty')}</div>;
  return (
    <div className="tournament-leaderboard">
      <div className="tournament-lb-hint">
        {t('tpx.lbHint1')}<b>{t('tpx.lbHintReal')}</b>{t('tpx.lbHint2')}
      </div>
      {rows.map((r) => (
        <div
          key={r.playerId}
          className={`tournament-lb-row${String(r.playerId) === String(telegramId) ? ' tournament-lb-row--me' : ''}`}
        >
          <div className="tournament-lb-row__rank">
            {r.rank <= 3 ? MEDAL[r.rank - 1] : `#${r.rank}`}
          </div>
          <div className="tournament-lb-row__name">{r.name}</div>
          <div className="tournament-lb-row__stats">
            <span className="tournament-lb-row__rating">{r.rating}</span>
            {(() => {
              const wl = formatTournamentWl(r, t);
              return (
                <span className="tournament-lb-row__wl" title={wl.title}>
                  {wl.label}
                </span>
              );
            })()}
            {r.prize > 0 && <span className="tournament-lb-row__prize">{r.prize} GRAM</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

function TournamentHistory({ rows, onOpenReport }) {
  const { t } = useT();
  if (rows === null || rows === undefined) return <div className="tournament-loading">{t('tpx.loading')}</div>;
  if (!rows.length) return <div className="tournament-empty">{t('tpx.noBattlesYet')}</div>;
  return (
    <div className="tournament-history-list">
      {rows.map((h) => (
        <button
          type="button"
          key={`${h.id}-${h.timestamp || 0}`}
          className={`tournament-hist tournament-hist--btn${h.winner === 'me' ? ' tournament-hist--win' : ' tournament-hist--loss'}`}
          onClick={() => onOpenReport?.(h)}
        >
          <div className="tournament-hist__line">
            {h.winner === 'me' ? '🏆' : '💀'} <b>{h.opponent}</b>
            {h.forfeit ? <span className="tournament-hist__forfeit">{h.forfeitedBy === h.opponentId ? t('tpx.forfeitOpponent') : t('tpx.forfeitMine')}</span> : ''}
            {h.usedCharge ? <span className="tournament-hist__charge">{t('tpx.withCharge')}</span> : ''}
            <span className="tournament-hist__more"> ›</span>
          </div>
          <div className="tournament-hist__meta">
            {h.ratingDelta >= 0 ? '+' : ''}{h.ratingDelta} {t('tpx.ratingWord')} ·
            {h.ownPower != null && <> ⚡ {formatNumber(h.ownPower)} vs {formatNumber(h.enemyPower || 0)}</>}
          </div>
        </button>
      ))}
    </div>
  );
}

function PacksTab({ packs, poolAccumulator, charges, powerCharges, chargesUsed, rawPower, chargedPower, onBuyResource, onBuyTon, onBuyPowerBoost, busy }) {
  const { t } = useT();
  if (!packs) return <div className="tournament-empty">{t('tpx.noPacksData')}</div>;
  const pool = poolAccumulator || { tons: 0, resources: { gold: 0, food: 0, wood: 0, ore: 0 } };
  const poolRes = pool.resources || { gold: 0, food: 0, wood: 0, ore: 0 };
  const res = packs.resource;
  const ton = packs.ton;
  const pb = packs.powerBoost || {};
  const poolSharePct = Math.round((packs.poolShare || 0.5) * 100);
  const atkPct = Math.round((((packs.chargeEffect?.attackMul) || 1.5) - 1) * 100);
  const defPct = Math.round((((packs.chargeEffect?.defenseMul) || 1.3) - 1) * 100);
  const powerAtkPct = Math.round((((pb.attackMul) || 2) - 1) * 100);
  const topPrize = packs.topPrize?.first || 0;
  const tonPrice = Number(ton.nextPrice || 0);
  const tonWarn = tonPrice > topPrize && topPrize > 0;
  const powerRemaining = pb.remainingToday ?? Math.max(0, (pb.maxPerDay || 3) - (pb.boughtToday || 0));

  return (
    <div className="tournament-packs">
      <div className="tournament-packs__summary">
        <div className="tournament-packs__buff">
          <div className="tournament-packs__buff-label">{t('tpx.chargesLabel')}</div>
          <div className="tournament-packs__buff-value">⚡ {charges}</div>
          <div className="tournament-packs__buff-sub">
            {t('tpx.chargesSub', { power: powerCharges, used: chargesUsed })}
          </div>
        </div>
        <div className="tournament-packs__buff">
          <div className="tournament-packs__buff-label">{t('tpx.armyPower')}</div>
          <div className="tournament-packs__buff-value">
            {charges > 0
              ? <>{formatNumber(rawPower)} → <b>{formatNumber(chargedPower)}</b></>
              : formatNumber(rawPower)}
          </div>
          <div className="tournament-packs__buff-sub">
            {t('tpx.powerBoostSub', { mul: pb.attackMul || 2, atk: atkPct })}
          </div>
        </div>
      </div>

      <div className="tournament-packs__card tournament-packs__card--highlight">
        <div className="tournament-packs__card-header">
          <div>
            <div className="tournament-packs__card-title">⚡ Power-boost</div>
            <div className="tournament-packs__card-sub">
              {t('tpx.powerBoostCardSub', { n: pb.maxPerDay || 3 })}
            </div>
          </div>
          <button
            className="tournament-btn tournament-btn--primary"
            onClick={() => onBuyPowerBoost(pb.price || 1, powerRemaining)}
            disabled={busy || powerRemaining <= 0}
          >
            {powerRemaining > 0 ? t('tpx.buyTon', { price: pb.price || 1 }) : t('tpx.limitToday')}
          </button>
        </div>
        <div className="tournament-packs__price">
          <span className="tournament-packs__price-ton">💎 {pb.price || 1} GRAM</span>
          <span>+{powerAtkPct}% {t('tpx.powerWord')}</span>
        </div>
        <div className="tournament-packs__ownedline">{t('tpx.realTonHint')}</div>
        <div className="tournament-packs__ownedline">
          {t('tpx.leftTodayLabel')} <b>{powerRemaining}</b> · {t('tpx.inStockLabel')} <b>{pb.powerCharges || powerCharges}</b>
        </div>
      </div>

      <div className="tournament-packs__pool">
        <div className="tournament-packs__pool-title">🔥 {t('tpx.extraPoolTitle')}</div>
        <div className="tournament-packs__pool-row">
          <span>💎 {(+pool.tons || 0).toFixed(2)} GRAM</span>
          <span>🪙 {formatNumber(poolRes.gold)}</span>
          <span>🍖 {formatNumber(poolRes.food)}</span>
          <span>🪵 {formatNumber(poolRes.wood)}</span>
          <span>⛏ {formatNumber(poolRes.ore)}</span>
        </div>
        <div className="tournament-packs__pool-hint">
          {t('tpx.extraPoolHint', { pct: poolSharePct })}
        </div>
      </div>

      <div className="tournament-packs__card">
        <div className="tournament-packs__card-header">
          <div>
            <div className="tournament-packs__card-title">📦 {t('tpx.resourcePackTitle', { n: res.nextIndex })}</div>
            <div className="tournament-packs__card-sub">
              {t('tpx.chargeEffectSub', { atk: atkPct, def: defPct })}
            </div>
          </div>
          <button
            className="tournament-btn tournament-btn--primary"
            onClick={() => onBuyResource(res.nextPrice, res.nextIndex)}
            disabled={busy}
          >
            {t('tpx.buyIndex', { n: res.nextIndex })}
          </button>
        </div>
        <div className="tournament-packs__price">
          <span>🪙 {formatNumber(res.nextPrice.gold)}</span>
          <span>🍖 {formatNumber(res.nextPrice.food)}</span>
          <span>🪵 {formatNumber(res.nextPrice.wood)}</span>
          <span>⛏ {formatNumber(res.nextPrice.ore)}</span>
        </div>
        <div className="tournament-packs__ownedline">{t('tpx.bought')} <b>{res.owned}</b> · {t('tpx.priceGrows135')}</div>
      </div>

      <div className="tournament-packs__card">
        <div className="tournament-packs__card-header">
          <div>
            <div className="tournament-packs__card-title">💎 {t('tpx.tonPackTitle', { n: ton.nextIndex })}</div>
            <div className="tournament-packs__card-sub">
              {t('tpx.chargeEffectSub', { atk: atkPct, def: defPct })}
            </div>
          </div>
          <button
            className="tournament-btn tournament-btn--primary"
            onClick={() => onBuyTon(ton.nextPrice, ton.nextIndex)}
            disabled={busy}
          >
            {t('tpx.buyIndex', { n: ton.nextIndex })}
          </button>
        </div>
        <div className="tournament-packs__price">
          <span className="tournament-packs__price-ton">💎 {ton.nextPrice} GRAM</span>
        </div>
        <div className="tournament-packs__ownedline">{t('tpx.realTonHint')}</div>
        <div className="tournament-packs__ownedline">{t('tpx.bought')} <b>{ton.owned}</b> · {t('tpx.priceGrows15')}</div>
        {tonWarn && (
          <div className="tournament-packs__warn">
            ⚠ {t('tpx.tonPriceWarn', { price: tonPrice, top: topPrize })}
          </div>
        )}
      </div>

      <div className="tournament-packs__hint">
        {t('tpx.packsHint1')}<b>{t('tpx.packsHintCharge')}</b>{t('tpx.packsHint2', { atk: atkPct, def: defPct })}<b>{t('tpx.packsHintBoost')}</b>{t('tpx.packsHint3')}<b>{t('tpx.packsHintYouStart')}</b>{t('tpx.packsHint4')}
      </div>
    </div>
  );
}

function ConfirmDialog({ data, onCancel }) {
  const { t } = useT();
  if (!data) return null;

  if (data.kind === 'reject') {
    const title = data.incoming ? t('tpx.confirmRejectTitle') : t('tpx.confirmCancelTitle');
    const hint = data.incoming
      ? t('tpx.confirmRejectHint')
      : t('tpx.confirmCancelHint');
    return (
      <div className="tournament-result-overlay" onClick={onCancel}>
        <div className="tournament-result-dialog" onClick={(e) => e.stopPropagation()}>
          <div className="tournament-result-dialog__hero">{title}</div>
          <div className="tournament-result-dialog__meta">vs <b>{data.opponentName}</b></div>
          <div className="tournament-result-dialog__hint" style={{ marginTop: 8 }}>{hint}</div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12 }}>
            <button className="tournament-btn tournament-btn--reject" onClick={onCancel}>{t('tpx.cancelBtn')}</button>
            <button className="tournament-btn tournament-btn--primary" onClick={data.onConfirm}>
              {data.incoming ? t('tpx.rejectBtn') : t('tpx.cancelChallengeBtn')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Подтверждение боя (только accept — атака первым отключена).
  if (data.kind === 'battle') {
    const title = t('tpx.acceptChallengeTitle');
    return (
      <div className="tournament-result-overlay" onClick={onCancel}>
        <div className="tournament-result-dialog" onClick={(e) => e.stopPropagation()}>
          <div className="tournament-result-dialog__hero tournament-result-dialog__hero--win">
            {title}
          </div>
          <div className="tournament-result-dialog__meta">vs <b>{data.opponentName}</b></div>
          <div className="tournament-result-dialog__power">
            ⚡ {formatNumber(data.myEffectivePower)} vs {formatNumber(data.opponentPower)}
          </div>
          <div className="tournament-result-dialog__hint" style={{ marginTop: 8 }}>
            {t('tpx.battleConfirmHint')}
          </div>
          {data.willUseCharge && (
            <div className="tournament-result-dialog__charge">
              ⚡ {t('tpx.chargeWillUse1')}<b>{t('tpx.chargeWillUseOne')}</b>{t('tpx.chargeWillUse2', { atk: data.boostLabel || `+${data.packAttackPct}%`, def: data.packDefensePct })}<b>{data.myCharges - 1}</b>.
            </div>
          )}
          {!data.willUseCharge && (
            <div className="tournament-result-dialog__warn-soft">
              {t('tpx.noChargeWarn')}
            </div>
          )}
          {data.weaker && (
            <div className="tournament-result-dialog__warn">
              ⚠ {data.willUseCharge ? t('tpx.weakerEvenWithCharge') : t('tpx.weaker')}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12 }}>
            <button className="tournament-btn tournament-btn--reject" onClick={onCancel}>
              {t('tpx.cancelBtn')}
            </button>
            <button className="tournament-btn tournament-btn--primary" onClick={data.onConfirm}>
              {t('tpx.toBattle')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isTon = data.kind === 'ton';
  const isPower = data.kind === 'power';
  const title = isPower ? '⚡ Power-boost' : (isTon ? t('tpx.buyTonPackTitle') : t('tpx.buyResourcePackTitle'));
  const meta = isPower
    ? t('tpx.powerBoostMeta', { left: data.remainingToday })
    : (isTon ? t('tpx.tonPackMeta', { n: data.index }) : t('tpx.resourcePackMeta', { n: data.index }));
  if (isPower) {
    return (
      <div className="tournament-result-overlay" onClick={onCancel}>
        <div className="tournament-result-dialog" onClick={(e) => e.stopPropagation()}>
          <div className="tournament-result-dialog__hero tournament-result-dialog__hero--win">{title}</div>
          <div className="tournament-result-dialog__meta">{meta}</div>
          <div className="tournament-result-dialog__delta">-{data.price} GRAM</div>
          <div className="tournament-result-dialog__hint">
            {t('tpx.powerBoostConfirmHint1')}<b>{t('tpx.powerBoostConfirmHintX2')}</b>{t('tpx.powerBoostConfirmHint2')}
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
            <button className="tournament-btn tournament-btn--reject" onClick={onCancel}>{t('tpx.cancelBtn')}</button>
            <button className="tournament-btn tournament-btn--primary" onClick={data.onConfirm}>{t('tpx.confirmBtn')}</button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="tournament-result-overlay" onClick={onCancel}>
      <div className="tournament-result-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="tournament-result-dialog__hero tournament-result-dialog__hero--win">
          {title}
        </div>
        <div className="tournament-result-dialog__meta">{meta}</div>
        {isTon ? (
          <div className="tournament-result-dialog__delta">-{data.price} GRAM</div>
        ) : (
          <div className="tournament-result-dialog__summary" style={{ marginTop: 6 }}>
            <div className="tournament-result-dialog__block">
              <div className="tournament-result-dialog__block-title">{t('tpx.debit')}</div>
              <div className="tournament-result-dialog__row">
                <span className="tournament-result-dialog__chip tournament-result-dialog__chip--loss">🪙 {formatNumber(data.price?.gold || 0)}</span>
                <span className="tournament-result-dialog__chip tournament-result-dialog__chip--loss">🍖 {formatNumber(data.price?.food || 0)}</span>
                <span className="tournament-result-dialog__chip tournament-result-dialog__chip--loss">🪵 {formatNumber(data.price?.wood || 0)}</span>
                <span className="tournament-result-dialog__chip tournament-result-dialog__chip--loss">⛏ {formatNumber(data.price?.ore || 0)}</span>
              </div>
            </div>
          </div>
        )}
        <div className="tournament-result-dialog__hint">
          {t('tpx.packConfirmHint1')}<b>{t('tpx.packConfirmHintCharge')}</b>{t('tpx.packConfirmHint2', { kind: isTon ? t('tpx.tonWord') : t('tpx.resourcesWord') })}
        </div>
        {isTon && data.warnExpensive && (
          <div className="tournament-result-dialog__warn">
            ⚠ {t('tpx.tonPriceWarn', { price: data.price, top: data.topPrize })}
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
          <button className="tournament-btn tournament-btn--reject" onClick={onCancel}>
            {t('tpx.cancelBtn')}
          </button>
          <button className="tournament-btn tournament-btn--primary" onClick={data.onConfirm}>
            {t('tpx.confirmBtn')}
          </button>
        </div>
      </div>
    </div>
  );
}

function ResultDialog({ data, onClose }) {
  const report = normalizeTournamentReport(data);
  return (
    <div className="tournament-result-overlay" onClick={onClose}>
      <div className="tournament-result-dialog tournament-result-dialog--report" onClick={(e) => e.stopPropagation()}>
        <TournamentBattleReport report={report} />
        <button className="tournament-btn tournament-btn--primary tournament-result-dialog__ok" onClick={onClose}>
          OK
        </button>
      </div>
    </div>
  );
}
