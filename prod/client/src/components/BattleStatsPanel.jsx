import { useState, useEffect } from 'react';
import { getBattleHistory } from '../api';
import { ResIcon } from '../contexts/UiIconsContext';
import GameIcon from './GameIcon';
import { formatNumber, timeAgo } from '../utils';
import { useT } from '../i18n/index.jsx';

const TROOP_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
const TROOP_EMOJI = { infantry: '/uploads/icon_troop_infantry.png', archers: '/uploads/icon_troop_archers.png', cavalry: '/uploads/icon_troop_cavalry.png', catapults: '/uploads/icon_troop_catapults.png' };
const RES_KEYS = ['gold', 'food', 'wood', 'ore'];

const C = {
  bg: '#0d0d1a',
  bgCard: '#1a1a2e',
  bgCardHover: '#252540',
  border: '#333355',
  text: '#e8e8f0',
  textDim: '#8888aa',
  gold: '#e8c44a',
  green: '#5aad4a',
  red: '#cc5555',
  pvp: '#ff7777',
};

function getTelegramId() {
  try { return String(window.Telegram?.WebApp?.initDataUnsafe?.user?.id || ''); }
  catch { return ''; }
}

function TroopLine({ type, count, loss, troopConfig }) {
  const { t } = useT();
  if (!count && !loss) return null;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '3px 0' }}>
      <GameIcon icon={troopConfig?.[type]?.icon || TROOP_EMOJI[type]} size={18} />
      <span style={{ flex: 1, fontSize: 12, color: C.text }}>{t('troops.' + type)}</span>
      <span style={{ fontSize: 12, fontWeight: 700, color: C.text }}>{formatNumber(count || 0)}</span>
      {loss > 0 && <span style={{ fontSize: 11, fontWeight: 700, color: C.red, marginLeft: 4 }}>−{formatNumber(loss)}</span>}
    </div>
  );
}

// 2026-05-21 REWRITE: previous version (2026-05-20) had a critical UX bug —
// it printed "У противника на 21% больше Пехоты — это даёт ему преимущество"
// even when the player crushed the enemy with a 100x bigger army. The
// helper only looked at composition shares, ignoring power ratio and the
// actual battle result. Lulu and others reported this in chat with screens
// showing 1.1M power vs 9.8k enemy power yet "enemy has the advantage"
// insight at the top of the report.
//
// New rules (priority order):
//   a) FIRST consider the actual result + power ratio. If you stomped a much
//      weaker enemy → say so plainly, don't fabricate "enemy advantage".
//   b) Composition gap is shown ONLY when forces are roughly comparable
//      (power ratio between 0.6× and 1.7×) AND the gap is actually big AND
//      backed by absolute counts. Otherwise it's noise.
//   c) Fortifications insight stays — it's useful regardless of result.
//   d) Loss ratio insight stays — already correctly conditional on %.
//
// Returns array of { kind, icon, text }, caller renders top 3.
function buildBattleInsights(entry, t, isDefenderView) {
  if (!entry || !entry.playerTroops || !entry.opponentTroops) return [];
  const insights = [];

  const TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
  const meTroops = entry.playerTroops || {};
  const enemyTroops = entry.opponentTroops || {};
  const meTotal = TYPES.reduce((s, k) => s + (meTroops[k] || 0), 0);
  const enemyTotal = TYPES.reduce((s, k) => s + (enemyTroops[k] || 0), 0);

  const pPow = Number(entry.playerPower) || 0;
  const ePow = Number(entry.enemyPower) || 0;
  // powerRatio = my power / enemy power. >1 = I'm stronger.
  const powerRatio = ePow > 0 ? pPow / ePow : (pPow > 0 ? Infinity : 1);
  const won = entry.winner === 'player';

  // ── 1. Headline insight: explain the result by power ratio ─────────────
  // Most important — render first so it sets the tone of the explainer.
  if (powerRatio !== Infinity && Number.isFinite(powerRatio)) {
    if (won && powerRatio >= 3) {
      insights.push({
        kind: 'good',
        icon: '🦾',
        text: t('battle.insight.crushedWeak', { x: powerRatio >= 10 ? powerRatio.toFixed(0) : powerRatio.toFixed(1) }),
      });
    } else if (won && powerRatio >= 1.5) {
      insights.push({
        kind: 'good',
        icon: '💪',
        text: t('battle.insight.strongerWin', { x: powerRatio.toFixed(1) }),
      });
    } else if (!won && powerRatio <= 0.7) {
      // 2026-05-21: was <= 0.5, widened to <= 0.7. Player 7651364142
      // lost a defense at 0.59 ratio (1.0M vs 1.7M) — opponent was
      // 1.68× stronger — but got "composition was weaker" headline
      // instead of "you were outpowered". Now any defeat from a
      // ≥1.4× stronger opponent leads with the power gap.
      insights.push({
        kind: 'bad',
        icon: '🪨',
        text: t('battle.insight.outpowered', { x: (1 / powerRatio).toFixed(1) }),
      });
    } else if (won && powerRatio < 1) {
      // upset victory — counters / composition did the work
      insights.push({
        kind: 'good',
        icon: '🎯',
        text: t('battle.insight.upsetWin', { x: (1 / powerRatio).toFixed(1) }),
      });
    } else if (!won && powerRatio >= 1.2) {
      // tough loss — you were nominally stronger but lost; usually counter/fort
      insights.push({
        kind: 'bad',
        icon: '🤔',
        text: t('battle.insight.upsetLoss', { x: powerRatio.toFixed(1) }),
      });
    } else if (powerRatio >= 0.85 && powerRatio <= 1.15) {
      // 2026-05-21: close-fight insight. When two armies are within
      // 15% of each other in power, the simulation is essentially a
      // coin flip — fortifications and composition shave the edges but
      // the result is non-deterministic. Players reading the report
      // need to understand this so they don't blame the system for a
      // narrow loss with max fort (313953188 ticket). Losses are now
      // also softened toward symmetry server-side (closeFactor in
      // calculateLosses), so this label matches the new behaviour.
      insights.push({
        kind: won ? 'good' : 'neutral',
        icon: '🎲',
        text: won
          ? t('battle.insight.closeFightWin', { x: powerRatio.toFixed(2) })
          : t('battle.insight.closeFightLoss', { x: powerRatio.toFixed(2) }),
      });
    }
  }

  // ── 2. Composition gap (only when fight was actually close) ────────────
  // Skip composition insights entirely when one side outpowered the other
  // by more than ~70%. In that regime the composition didn't matter — the
  // sheer size of the army dictated the outcome. Showing "enemy has +5%
  // archers" in a 100× steamroll is misleading.
  const isCloseFight = powerRatio >= 0.6 && powerRatio <= 1.7;
  if (isCloseFight && meTotal > 0 && enemyTotal > 0) {
    let biggestGap = null;
    for (const k of TYPES) {
      const meShare = (meTroops[k] || 0) / meTotal;
      const enemyShare = (enemyTroops[k] || 0) / enemyTotal;
      const gap = enemyShare - meShare;
      // Require at least 15% share gap AND that the enemy actually has
      // a meaningful absolute count of that unit type (≥ 5% of MY army),
      // so a 3-archer NPC bot can't trigger "enemy is archer-heavy".
      const enemyAbs = enemyTroops[k] || 0;
      if (gap >= 0.15 && enemyAbs >= meTotal * 0.05 && (!biggestGap || gap > biggestGap.gap)) {
        biggestGap = { type: k, gap, enemyShare };
      }
    }
    if (biggestGap) {
      const pct = Math.round(biggestGap.gap * 100);
      insights.push({
        kind: won ? 'neutral' : 'bad',
        icon: '⚔️',
        text: t('battle.insight.enemyMore', {
          troop: t('troops.' + biggestGap.type),
          pct,
        }),
      });
    }
  }

  // ── 3. Defender fortifications snapshot (PvP only) ─────────────────────
  if (entry.isPvP && entry.defenderFortifications) {
    const fort = entry.defenderFortifications;
    const has = (fort.moat > 0) || (fort.spikes > 0) || (fort.towers > 0) || (fort.catapult_towers > 0) || (fort.logs > 0);
    if (!has) {
      insights.push({
        kind: 'bad',
        icon: '🏰',
        text: isDefenderView
          ? t('battle.insight.noFortYou')
          : t('battle.insight.noFortEnemy'),
      });
    } else {
      const built = [];
      if (fort.towers > 0)          built.push(t('battle.fort.towers') + ` ${fort.towers}`);
      if (fort.catapult_towers > 0) built.push(t('battle.fort.catapult_towers') + ` ${fort.catapult_towers}`);
      if (fort.moat > 0)            built.push(t('battle.fort.moat') + ` ${fort.moat}`);
      if (fort.spikes > 0)          built.push(t('battle.fort.spikes') + ` ${fort.spikes}`);
      if (fort.logs > 0)            built.push(t('battle.fort.logs') + ` ${fort.logs}`);
      insights.push({
        kind: 'neutral',
        icon: '🏰',
        text: (isDefenderView ? t('battle.insight.fortYou') : t('battle.insight.fortEnemy')) + ' ' + built.join(', '),
      });
    }
  }

  // ── 4. Loss ratio (one side bled disproportionately) ───────────────────
  const meLosses = TYPES.reduce((s, k) => s + (entry.losses?.[k] || 0), 0);
  const oppLosses = TYPES.reduce((s, k) => {
    const dl = entry.defenderLosses || entry.enemyLosses || {};
    return s + (dl[k] || 0);
  }, 0);
  if (meLosses > 0 || oppLosses > 0) {
    const meLossPct = meTotal > 0 ? (meLosses / meTotal) * 100 : 0;
    const oppLossPct = enemyTotal > 0 ? (oppLosses / enemyTotal) * 100 : 0;
    if (meLossPct >= 5 && meLossPct > oppLossPct * 1.5) {
      // 2026-05-21: pick the most accurate explanation for heavy
      // losses, in priority order:
      //   1) counterExploit — enemy brought a hard-counter to OUR
      //      biggest stack (we picked the wrong army).
      //   2) counterRightOutpowered — WE had the right counter to
      //      THEIR biggest stack, but they outpowered us. Loss was
      //      a numbers problem, not a composition problem.
      //   3) heavyLosses (generic fallback) — "composition or
      //      defenses were weaker". Avoid this when we know better,
      //      because it confuses players who have max defenses and
      //      a correct counter (7651364142 ticket).
      const exploit = !won ? detectCounterExploit(meTroops, enemyTroops) : null;
      const counterRight = !won && !exploit
        ? detectCounterCorrectButOverwhelmed(meTroops, enemyTroops, powerRatio)
        : null;
      if (exploit) {
        const pctBuff = Math.round((exploit.mult - 1) * 100);
        insights.push({
          kind: 'bad',
          icon: '🎯',
          text: t('battle.insight.counterExploit', {
            exploiter: t('troops.' + exploit.exploiterType),
            victim:    t('troops.' + exploit.victimType),
            pct: pctBuff,
            mePct: meLossPct.toFixed(0),
            enemyPct: oppLossPct.toFixed(0),
          }),
        });
      } else if (counterRight) {
        insights.push({
          kind: 'neutral',
          icon: '⚖️',
          text: t('battle.insight.counterRightOutpowered', {
            myUnit:    t('troops.' + counterRight.myUnit),
            theirUnit: t('troops.' + counterRight.theirUnit),
            x: (1 / powerRatio).toFixed(1),
          }),
        });
      } else if (!won && powerRatio < 0.15) {
        // Severely outpowered — outpowered headline already explains the loss;
        // "composition/defense weaker" misleads raiders vs whale garrisons.
      } else {
        insights.push({
          kind: 'bad',
          icon: '💀',
          text: t('battle.insight.heavyLosses', {
            mePct: meLossPct.toFixed(0),
            enemyPct: oppLossPct.toFixed(0),
          }),
        });
      }
    } else if (oppLossPct >= 5 && oppLossPct > meLossPct * 1.5) {
      if (won && meLosses > oppLosses && powerRatio >= 3) {
        insights.push({
          kind: 'neutral',
          icon: '📊',
          text: t('battle.insight.raidDefenseCost', {
            mePct: meLossPct.toFixed(0),
            enemyPct: oppLossPct.toFixed(0),
          }),
        });
      } else {
        insights.push({
          kind: 'good',
          icon: '🏆',
          text: t('battle.insight.lightLosses', {
            mePct: meLossPct.toFixed(0),
            enemyPct: oppLossPct.toFixed(0),
          }),
        });
      }
    }
  }

  return insights.slice(0, 3);
}

// 2026-05-21: counter matrix used purely to enrich battle insights with
// "their archers hit your infantry with +60%" hints. Kept in lockstep
// with COUNTER_MATRIX in server/battle.js. If the server matrix changes,
// update this too — the client copy is for explanation only, the server
// remains the source of truth for damage calculation.
const COUNTER_MATRIX_UI = {
  infantry:  { infantry: 1.0, archers: 1.0, cavalry: 2.2, catapults: 1.0 },
  archers:   { infantry: 1.9, archers: 1.0, cavalry: 0.3, catapults: 2.3 },
  cavalry:   { infantry: 0.45, archers: 3.0, cavalry: 1.0, catapults: 3.0 },
  catapults: { infantry: 1.4, archers: 0.5, cavalry: 0.15, catapults: 1.0 },
};

// Detect the single most punishing counter-matchup in the fight: did
// the enemy bring a unit type that hard-counters our biggest stack?
// Returns { exploiterType, victimType, mult } when there's a clear
// exploit (mult >= 1.5) backed by meaningful unit counts on both sides,
// otherwise null. Used by buildBattleInsights() to print a specific
// "their X hit your Y with +Z%" message instead of the generic "your
// composition was weaker" line — which feels wrong to a player with
// max defenses who lost to a counter.
function detectCounterExploit(meTroops, enemyTroops) {
  if (!meTroops || !enemyTroops) return null;
  const TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
  const meTotal = TYPES.reduce((s, k) => s + (meTroops[k] || 0), 0);
  const enemyTotal = TYPES.reduce((s, k) => s + (enemyTroops[k] || 0), 0);
  if (meTotal < 50 || enemyTotal < 50) return null;

  // My biggest stack: the unit type that makes up the largest share of
  // MY army. If they brought a counter to it (mult >= 1.5) AND that
  // counter is at least 15% of THEIR army, the exploit is real.
  let myBiggest = null;
  for (const k of TYPES) {
    const share = (meTroops[k] || 0) / meTotal;
    if (!myBiggest || share > myBiggest.share) myBiggest = { type: k, share };
  }
  if (!myBiggest || myBiggest.share < 0.35) return null;

  let best = null;
  for (const eType of TYPES) {
    const eShare = (enemyTroops[eType] || 0) / enemyTotal;
    if (eShare < 0.15) continue;
    const mult = COUNTER_MATRIX_UI[eType]?.[myBiggest.type] ?? 1.0;
    if (mult < 1.5) continue;
    if (!best || mult > best.mult) {
      best = { exploiterType: eType, victimType: myBiggest.type, mult };
    }
  }
  return best;
}

// Detect the inverse case: I brought the RIGHT counter, the enemy's
// biggest stack should have melted, but I still lost because they
// outpowered me. Returns { myUnit, theirUnit, mult } when applicable,
// otherwise null. Used to tell players "your composition was right,
// but they were 1.7× stronger — you needed more troops, not different
// ones." This is the 7651364142 scenario: archers vs infantry-heavy
// at 0.59 power ratio.
function detectCounterCorrectButOverwhelmed(meTroops, enemyTroops, powerRatio) {
  if (!meTroops || !enemyTroops) return null;
  if (powerRatio > 0.75) return null; // only when meaningfully outpowered
  const TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
  const meTotal = TYPES.reduce((s, k) => s + (meTroops[k] || 0), 0);
  const enemyTotal = TYPES.reduce((s, k) => s + (enemyTroops[k] || 0), 0);
  if (meTotal < 50 || enemyTotal < 50) return null;

  let myBiggest = null;
  for (const k of TYPES) {
    const share = (meTroops[k] || 0) / meTotal;
    if (!myBiggest || share > myBiggest.share) myBiggest = { type: k, share };
  }
  let enemyBiggest = null;
  for (const k of TYPES) {
    const share = (enemyTroops[k] || 0) / enemyTotal;
    if (!enemyBiggest || share > enemyBiggest.share) enemyBiggest = { type: k, share };
  }
  if (!myBiggest || !enemyBiggest) return null;
  if (myBiggest.share < 0.4 || enemyBiggest.share < 0.4) return null;

  const mult = COUNTER_MATRIX_UI[myBiggest.type]?.[enemyBiggest.type] ?? 1.0;
  if (mult < 1.5) return null;
  return { myUnit: myBiggest.type, theirUnit: enemyBiggest.type, mult };
}

function BattleEntry({ entry, troopConfig }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const won = entry.winner === 'player';
  const borderColor = won ? C.green : C.red;
  // Olegka 2026-08-14: у нападения награда в entry.rewards, а у УСПЕШНОЙ ОБОРОНЫ
  // защитник забирает ресурсы проигравшего нападающего — они в entry.resourceGained.
  // Показываем защитнику, сколько он заработал на отбитой атаке.
  const rewardRes = (entry.rewards && Object.values(entry.rewards).some(v => v > 0))
    ? entry.rewards
    : (entry.resourceGained || null);
  const totalReward = won && rewardRes
    ? (rewardRes.gold || 0) + (rewardRes.food || 0) + (rewardRes.wood || 0) + (rewardRes.ore || 0)
    : 0;

  const pPow = entry.playerPower || 0;
  const ePow = entry.enemyPower || 0;
  const maxPow = Math.max(pPow, ePow, 1);
  const pTotalLoss = entry.losses ? TROOP_TYPES.reduce((s, t) => s + (entry.losses[t] || 0), 0) : 0;
  const dLoss = entry.defenderLosses || entry.enemyLosses;
  const dTotalLoss = dLoss ? TROOP_TYPES.reduce((s, t) => s + (dLoss[t] || 0), 0) : 0;
  const isDefenderView = entry.role === 'defender' || entry.wasDefender;
  const insights = buildBattleInsights(entry, t, isDefenderView);

  return (
    <div
      style={{
        background: C.bgCard,
        borderRadius: 10,
        border: `1px solid ${C.border}`,
        borderLeft: `4px solid ${borderColor}`,
        marginBottom: 8,
        overflow: 'hidden',
      }}
    >
      <div
        onClick={() => setOpen(!open)}
        style={{
          display: 'flex', alignItems: 'center', gap: 8,
          padding: '10px 12px', minHeight: 48, cursor: 'pointer',
        }}
      >
        <span style={{ fontSize: 22, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 2 }}>
          {won ? '🏆' : '💀'}
          {entry.eggHorse && (
            <img src="/uploads/icon_troop_cavalry.png" alt="" style={{ width: 22, height: 22, objectFit: 'contain' }} />
          )}
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 14, color: C.text, flexWrap: 'wrap' }}>
            {(entry.role === 'defender' || entry.wasDefender) ? (
              <span style={{
                fontSize: 9, fontWeight: 800, padding: '2px 6px', borderRadius: 4,
                background: 'rgba(100,150,255,0.25)', color: '#88bbff',
              }}>{t('battle.defRole')}</span>
            ) : (
              <span style={{
                fontSize: 9, fontWeight: 800, padding: '2px 6px', borderRadius: 4,
                background: 'rgba(255,180,50,0.25)', color: '#ffcc55',
              }}>{t('battle.atkRole')}</span>
            )}
            {entry.isPvP && (
              <span style={{
                fontSize: 9, fontWeight: 800, padding: '2px 6px', borderRadius: 4,
                background: 'rgba(255,100,100,0.3)', color: C.pvp,
              }}>PvP</span>
            )}
            <strong style={{ color: '#ffffff' }}>{entry.opponent || t('battle.unknown')}</strong>
          </div>
          <div style={{ fontSize: 11, color: C.textDim, marginTop: 2 }}>
            {timeAgo(entry.timestamp)}
          </div>
        </div>
        {totalReward > 0 && (
          <div style={{ fontSize: 13, color: C.green, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
            <ResIcon res="gold" size={14} /> +{formatNumber(totalReward)}
          </div>
        )}
        <span style={{ fontSize: 10, color: C.textDim, flexShrink: 0 }}>{open ? '▲' : '▼'}</span>
      </div>

      {open && (
        <div style={{ padding: '0 12px 10px', borderTop: `1px solid ${C.border}` }}>
          {entry.playerTroops && (
            <div style={{ padding: '6px 0' }}>
              <div style={{ fontSize: 11, color: C.textDim, marginBottom: 4 }}>{t('battle.sent')}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 13, color: C.text }}>
                {TROOP_TYPES.map(tp => (entry.playerTroops[tp] || 0) > 0 && (
                  <span key={tp} style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                    <GameIcon icon={troopConfig?.[tp]?.icon || TROOP_EMOJI[tp]} size={16} />
                    {formatNumber(entry.playerTroops[tp])}
                  </span>
                ))}
              </div>
            </div>
          )}

          {won && rewardRes && Object.values(rewardRes).some(v => v > 0) && (
            <div style={{ padding: '6px 0' }}>
              <div style={{ fontSize: 11, color: C.textDim, marginBottom: 4 }}>
                {entry.resourceGained ? t('battle.defLoot') : t('battle.reward')}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 13 }}>
                {RES_KEYS.map(r => (rewardRes[r] || 0) > 0 && (
                  <span key={r} style={{ display: 'flex', alignItems: 'center', gap: 3, color: C.green }}>
                    <ResIcon res={r} size={14} /> +{formatNumber(rewardRes[r])}
                  </span>
                ))}
              </div>
            </div>
          )}

          {!won && (entry.resourceLoss || entry.resourceLost) && Object.values(entry.resourceLoss || entry.resourceLost).some(v => v > 0) && (
            <div style={{ padding: '6px 0' }}>
              <div style={{ fontSize: 11, color: C.textDim, marginBottom: 4 }}>{t('battle.losses')}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 13 }}>
                {RES_KEYS.map(r => ((entry.resourceLoss || entry.resourceLost)?.[r] || 0) > 0 && (
                  <span key={r} style={{ display: 'flex', alignItems: 'center', gap: 3, color: C.red }}>
                    <ResIcon res={r} size={14} /> −{formatNumber((entry.resourceLoss || entry.resourceLost)[r])}
                  </span>
                ))}
              </div>
            </div>
          )}

          {entry.losses && Object.values(entry.losses).some(v => v > 0) && (
            <div style={{ padding: '6px 0' }}>
              <div style={{ fontSize: 11, color: C.textDim, marginBottom: 4 }}>{t('battle.troopLoss')}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 13 }}>
                {TROOP_TYPES.map(tp => (entry.losses[tp] || 0) > 0 && (
                  <span key={tp} style={{ display: 'flex', alignItems: 'center', gap: 3, color: C.red }}>
                    <GameIcon icon={troopConfig?.[tp]?.icon || TROOP_EMOJI[tp]} size={16} />
                    −{formatNumber(entry.losses[tp])}
                  </span>
                ))}
              </div>
            </div>
          )}

          {(pPow > 0 || ePow > 0) && (
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: C.textDim, padding: '4px 0' }}>
              <span>{t('battle.youLabel')}: ⚡{formatNumber(pPow)}</span>
              <span>{t('battle.enemyLabel')}: ⚡{formatNumber(ePow)}</span>
            </div>
          )}

          {/* Full report toggle */}
          <button
            onClick={(e) => { e.stopPropagation(); setShowReport(s => !s); }}
            style={{
              width: '100%', padding: '8px 0', marginTop: 6,
              background: 'rgba(74,159,212,0.12)', border: '1px solid rgba(74,159,212,0.3)',
              borderRadius: 8, color: '#90caf9', fontSize: 12, fontWeight: 700,
              cursor: 'pointer', touchAction: 'manipulation',
            }}
          >
            {showReport ? t('battle.hideReport') : t('battle.fullReport')}
          </button>

          {showReport && (
            <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {/* Battle analysis — auto-generated insights about why the
                  battle went this way. Rendered first so it's the most
                  visible part of the report. */}
              {insights.length > 0 && (
                <div style={{ background: 'rgba(232, 196, 74, 0.08)', borderRadius: 8, padding: 10, border: '1px solid rgba(232, 196, 74, 0.3)' }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: C.gold, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 4 }}>
                    🔍 {t('battle.analysis')}
                  </div>
                  {insights.map((ins, i) => (
                    <div
                      key={i}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 8,
                        padding: '6px 0',
                        borderTop: i > 0 ? '1px solid rgba(255,255,255,0.06)' : 'none',
                      }}
                    >
                      <span style={{ fontSize: 16, flexShrink: 0, lineHeight: 1.2 }}>{ins.icon}</span>
                      <span style={{
                        fontSize: 12,
                        lineHeight: 1.45,
                        color: ins.kind === 'bad' ? '#ef9a9a' : ins.kind === 'good' ? '#a5d6a7' : C.text,
                      }}>
                        {ins.text}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Power comparison */}
              {(pPow > 0 || ePow > 0) && (
                <div style={{ background: 'rgba(255,255,255,0.03)', borderRadius: 8, padding: 10, border: `1px solid rgba(255,255,255,0.06)` }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: C.text, marginBottom: 4 }}>{t('battle.comparison')}</div>
                  <div style={{ fontSize: 9, color: C.textDim, lineHeight: 1.35, marginBottom: 8 }}>{t('battle.comparisonHint')}</div>
                  {[
                    { label: t('battle.youLabel'), pow: pPow, color: '#42a5f5' },
                    { label: t('battle.enemyLabel'), pow: ePow, color: '#ef5350' },
                  ].map(s => (
                    <div key={s.label} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                      <span style={{ width: 30, fontSize: 10, color: C.textDim }}>{s.label}</span>
                      <div style={{ flex: 1, height: 8, background: 'rgba(255,255,255,0.05)', borderRadius: 4, overflow: 'hidden' }}>
                        <div style={{ height: '100%', borderRadius: 4, background: s.color, width: `${Math.round(s.pow / maxPow * 100)}%` }} />
                      </div>
                      <span style={{ fontSize: 11, fontWeight: 700, color: C.text, minWidth: 36, textAlign: 'right' }}>{formatNumber(s.pow)}</span>
                    </div>
                  ))}
                  {pPow > 0 && ePow > 0 && (
                    <div style={{ fontSize: 10, color: C.textDim, textAlign: 'center', marginTop: 2 }}>
                      {t('battle.ratio')} <strong style={{ color: C.text }}>{(pPow / ePow).toFixed(2)}x</strong>
                    </div>
                  )}
                </div>
              )}

              {/* Your troops with losses */}
              {entry.playerTroops && (
                <div style={{ background: 'rgba(255,255,255,0.03)', borderRadius: 8, padding: 10, border: `1px solid rgba(255,255,255,0.06)` }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: C.text, marginBottom: 6 }}>
                    {t('battle.yourTroops')}
                    {pTotalLoss > 0 && <span style={{ color: C.red, marginLeft: 6, fontWeight: 400 }}>−{formatNumber(pTotalLoss)}</span>}
                  </div>
                  {TROOP_TYPES.map(tp => (
                    <TroopLine key={tp} type={tp} count={entry.playerTroops[tp]} loss={entry.losses?.[tp]} troopConfig={troopConfig} />
                  ))}
                </div>
              )}

              {/* Enemy troops with losses */}
              {entry.opponentTroops && (
                <div style={{ background: 'rgba(255,255,255,0.03)', borderRadius: 8, padding: 10, border: `1px solid rgba(255,255,255,0.06)` }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: C.text, marginBottom: 6 }}>
                    {t('battle.enemyTroops')}
                    {dTotalLoss > 0 && <span style={{ color: '#81c784', marginLeft: 6, fontWeight: 400 }}>−{formatNumber(dTotalLoss)}</span>}
                  </div>
                  {TROOP_TYPES.map(tp => (
                    <TroopLine key={tp} type={tp} count={entry.opponentTroops[tp]} loss={dLoss?.[tp]} troopConfig={troopConfig} />
                  ))}
                  {entry.opponentGarrison && ((entry.opponentGarrison.archers || 0) + (entry.opponentGarrison.catapults || 0)) > 0 && (
                    <>
                      <div style={{ fontSize: 10, fontWeight: 700, color: C.textDim, margin: '6px 0 2px' }}>{t('battle.enemyGarrison')}</div>
                      {entry.opponentGarrison.archers > 0 && <TroopLine type="archers" count={entry.opponentGarrison.archers} troopConfig={troopConfig} />}
                      {entry.opponentGarrison.catapults > 0 && <TroopLine type="catapults" count={entry.opponentGarrison.catapults} troopConfig={troopConfig} />}
                    </>
                  )}
                </div>
              )}

              {/* Summary */}
              <div style={{ background: 'rgba(255,255,255,0.03)', borderRadius: 8, padding: 10, border: `1px solid rgba(255,255,255,0.06)` }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: C.text, marginBottom: 6 }}>{t('battle.summary')}</div>
                {[
                  { label: t('battle.result'), val: won ? t('battle.victoryLabel') : t('battle.defeatLabel'), color: won ? C.green : C.red },
                  pTotalLoss > 0 && { label: t('battle.yourLosses'), val: `${formatNumber(pTotalLoss)} ${t('battle.unitsLabel')}`, color: C.red },
                  dTotalLoss > 0 && { label: t('battle.enemyLosses'), val: `${formatNumber(dTotalLoss)} ${t('battle.unitsLabel')}`, color: C.green },
                  totalReward > 0 && { label: entry.resourceGained ? t('battle.defLoot') : t('battle.loot'), val: RES_KEYS.filter(r => rewardRes?.[r] > 0).map(r => `${formatNumber(rewardRes[r])} ${r}`).join(', '), color: C.green },
                ].filter(Boolean).map((r, i) => (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0', fontSize: 11 }}>
                    <span style={{ color: C.textDim }}>{r.label}</span>
                    <strong style={{ color: r.color || C.text }}>{r.val}</strong>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function BattleStatsPanel({ troopConfig, onClose }) {
  const { t } = useT();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('overview');

  useEffect(() => {
    getBattleHistory(getTelegramId())
      .then(setData)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const panelStyle = {
    position: 'fixed',
    top: 0, left: 0, right: 0, bottom: 0,
    zIndex: 99999,
    background: C.bg,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    color: C.text,
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  };

  const headerStyle = {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '12px 16px', background: C.bgCard,
    borderBottom: `1px solid ${C.border}`,
    fontWeight: 700, fontSize: 16, color: C.text,
    flexShrink: 0,
  };

  const tabBarStyle = {
    display: 'flex', borderBottom: `1px solid ${C.border}`,
    background: C.bgCard, flexShrink: 0,
  };

  const tabStyle = (active) => ({
    flex: 1, padding: '10px 6px', border: 'none', background: 'none',
    color: active ? C.gold : C.textDim,
    fontSize: 13, fontWeight: 600, cursor: 'pointer',
    borderBottom: active ? `2px solid ${C.gold}` : '2px solid transparent',
    WebkitTapHighlightColor: 'transparent',
  });

  const scrollStyle = {
    flex: 1, overflowY: 'auto', padding: '12px 14px',
    WebkitOverflowScrolling: 'touch',
  };

  if (loading) {
    return (
      <div style={panelStyle}>
        <div style={headerStyle}>
          <span>{t('battleStats.title')}</span>
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: C.textDim, fontSize: 20, cursor: 'pointer', padding: '4px 8px' }}>✕</button>
        </div>
        <div style={{ textAlign: 'center', padding: 40, color: C.textDim }}>{t('common.loading')}</div>
      </div>
    );
  }

  if (!data) return null;

  const { history, totals, totalRewards, totalLosses, totalResourceLost, winRate, streak } = data;

  const cardStyle = {
    display: 'flex', alignItems: 'center', gap: 10,
    padding: '10px 12px', background: C.bgCard, borderRadius: 10,
    border: `1px solid ${C.border}`,
  };

  return (
    <div style={panelStyle}>
      <div style={headerStyle}>
        <span>{t('battleStats.title')}</span>
        <button onClick={onClose} style={{ background: 'none', border: 'none', color: C.textDim, fontSize: 20, cursor: 'pointer', padding: '4px 8px' }}>✕</button>
      </div>

      <div style={tabBarStyle}>
        <button style={tabStyle(tab === 'overview')} onClick={() => setTab('overview')}>{t('battleStats.tabOverview')}</button>
        <button style={tabStyle(tab === 'history')} onClick={() => setTab('history')}>{t('battleStats.tabLog')}</button>
        <button style={tabStyle(tab === 'rewards')} onClick={() => setTab('rewards')}>{t('battleStats.tabResources')}</button>
      </div>

      <div style={scrollStyle}>
        {tab === 'overview' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'center', padding: '8px 0' }}>
              <div style={{ position: 'relative', width: 100, height: 100 }}>
                <svg viewBox="0 0 100 100" style={{ width: '100%', height: '100%', transform: 'rotate(-90deg)' }}>
                  <circle cx="50" cy="50" r="42" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="8" />
                  <circle cx="50" cy="50" r="42" fill="none" stroke={C.green} strokeWidth="8"
                    strokeDasharray={`${winRate * 2.64} ${264 - winRate * 2.64}`}
                    strokeDashoffset="66" strokeLinecap="round" />
                </svg>
                <div style={{
                  position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column',
                  alignItems: 'center', justifyContent: 'center',
                }}>
                  <span style={{ fontSize: 24, fontWeight: 800, color: C.green }}>{winRate}%</span>
                  <span style={{ fontSize: 11, color: C.textDim }}>{t('battleStats.wins')}</span>
                </div>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 10 }}>
              {[
                { icon: '⚔️', label: t('battleStats.totalBattles'), val: data.battlesTotal || history.length },
                { icon: '🏆', label: t('battleStats.totalWins'), val: totals.wins, color: C.green },
                { icon: '💀', label: t('battleStats.totalLosses'), val: totals.losses, color: C.red },
                { icon: '🔥', label: t('battleStats.streak'), val: `${streak.current} ${streak.currentType === 'win' ? '🏆' : '💀'}`, sub: `${t('battleStats.bestStreak')} ${streak.bestWinStreak}` },
              ].map((c, i) => (
                <div key={i} style={cardStyle}>
                  <span style={{ fontSize: 22, flexShrink: 0 }}>{c.icon}</span>
                  <div>
                    <div style={{ fontSize: 18, fontWeight: 800, color: c.color || C.text }}>{c.val}</div>
                    <div style={{ fontSize: 11, color: C.textDim }}>{c.label}</div>
                    {c.sub && <div style={{ fontSize: 10, color: C.textDim }}>{c.sub}</div>}
                  </div>
                </div>
              ))}
            </div>

            <div style={{ background: C.bgCard, borderRadius: 10, border: `1px solid ${C.border}`, padding: '10px 12px', marginBottom: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: C.text, marginBottom: 8 }}>{t('battleStats.byTypeRole')}</div>
              {[
                { label: t('battleStats.pvp'), w: totals.pvpWins, l: totals.pvpLosses },
                { label: t('battleStats.bots'), w: totals.botWins, l: totals.botLosses },
                { label: t('battleStats.attack'), w: totals.attackWins, l: totals.attackLosses },
                { label: t('battleStats.defense'), w: totals.defenseWins, l: totals.defenseLosses },
              ].map((r, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <span style={{ fontSize: 12, color: C.textDim, minWidth: 55 }}>{r.label}</span>
                  <div style={{ flex: 1, height: 10, background: 'rgba(204,85,85,0.25)', borderRadius: 5, overflow: 'hidden' }}>
                    <div style={{
                      height: '100%', borderRadius: 5,
                      background: `linear-gradient(90deg, ${C.green}, #7ec86a)`,
                      width: (r.w + r.l) > 0 ? `${r.w / (r.w + r.l) * 100}%` : '0%',
                    }} />
                  </div>
                  <span style={{ fontSize: 11, color: C.textDim, minWidth: 60, textAlign: 'right' }}>{r.w}W / {r.l}L</span>
                </div>
              ))}
            </div>

            <div style={{ background: C.bgCard, borderRadius: 10, border: `1px solid ${C.border}`, padding: '10px 12px' }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: C.text, marginBottom: 8 }}>{t('battleStats.troopLossTotal')}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 13 }}>
                {TROOP_TYPES.map(tp => (totalLosses[tp] || 0) > 0 && (
                  <span key={tp} style={{ display: 'flex', alignItems: 'center', gap: 3, color: C.red }}>
                    <GameIcon icon={troopConfig?.[tp]?.icon || TROOP_EMOJI[tp]} size={16} />
                    −{formatNumber(totalLosses[tp])}
                  </span>
                ))}
                {TROOP_TYPES.every(tp => !totalLosses[tp]) && <span style={{ color: C.textDim }}>{t('battleStats.noLosses')}</span>}
              </div>
            </div>
          </>
        )}

        {tab === 'history' && (
          <>
            {history.length === 0 && <div style={{ textAlign: 'center', padding: 40, color: C.textDim }}>{t('battleStats.noBattles')}</div>}
            {history.length > 0 && (
              <div style={{ fontSize: 11, color: C.textDim, textAlign: 'center', marginBottom: 8 }}>
                {t('battleStats.recent')} {history.length} {history.length === 30 ? '(max)' : ''} / {data.battlesTotal || history.length}
              </div>
            )}
            {history.map((entry, i) => (
              <BattleEntry key={i} entry={entry} troopConfig={troopConfig} />
            ))}
          </>
        )}

        {tab === 'rewards' && (
          <>
            {[
              { title: t('battleStats.looted'), data: totalRewards, prefix: '+', color: C.green },
              { title: t('battleStats.lostRes'), data: totalResourceLost, prefix: '−', color: C.red },
            ].map((sec, si) => (
              <div key={si} style={{ background: C.bgCard, borderRadius: 10, border: `1px solid ${C.border}`, padding: 12, marginBottom: 10 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: C.text, marginBottom: 10 }}>{sec.title}</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {RES_KEYS.map(r => (
                    <div key={r} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', background: 'rgba(255,255,255,0.05)', borderRadius: 8 }}>
                      <ResIcon res={r} size={22} />
                      <span style={{ fontSize: 15, fontWeight: 700, color: sec.color }}>{sec.prefix}{formatNumber(sec.data[r])}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}

            <div style={{ background: C.bgCard, borderRadius: 10, border: `1px solid ${C.border}`, padding: 12 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: C.text, marginBottom: 10 }}>{t('battleStats.netProfit')}</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                {RES_KEYS.map(r => {
                  const net = (totalRewards[r] || 0) - (totalResourceLost[r] || 0);
                  return (
                    <div key={r} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', background: 'rgba(255,255,255,0.05)', borderRadius: 8 }}>
                      <ResIcon res={r} size={22} />
                      <span style={{ fontSize: 15, fontWeight: 700, color: net >= 0 ? C.green : C.red }}>
                        {net >= 0 ? '+' : ''}{formatNumber(net)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
