import { useState, useEffect, useRef, useCallback } from 'react';
import { useT } from '../i18n';
import { formatNumber } from '../utils';
import { getSiegePool, contributeSiegePool, withdrawSiegePool, getSiegeROI, startSiegeAttack, getKingBattleReplay, getKingReinforcements, contributeReinforcements, withdrawReinforcements } from '../api';
import GameIcon from './GameIcon';
import LampFund from './LampFund'; // LAMPFUND-1912
import KingFold from './KingFold'; // KINGFOLD-1912

const TROOP_EMOJI = { infantry: '/uploads/icon_troop_infantry.png', archers: '/uploads/icon_troop_archers.png', cavalry: '/uploads/icon_troop_cavalry.png', catapults: '/uploads/icon_troop_catapults.png' };
const TROOP_KEYS = ['infantry', 'archers', 'cavalry', 'catapults'];

function padZero(n) { return n < 10 ? '0' + n : '' + n; }

function formatCountdown(sec) {
  if (sec <= 0) return '00:00:00:00';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${padZero(d)}d ${padZero(h)}:${padZero(m)}:${padZero(s)}`;
}


export default function KingPanel({ kingStatus, onClose, onAttack, onWatchReplay, serverTime, playerTroops, telegramId, clanInfo, onReload }) {
  const { t } = useT();
  const [remaining, setRemaining] = useState(kingStatus?.remainingSec || 0);
  const [treasuryBalance, setTreasuryBalance] = useState(null);
  const [loadingBalance, setLoadingBalance] = useState(false);
  const timerRef = useRef(null);

  const [pool, setPool] = useState(null);
  const [sendAmounts, setSendAmounts] = useState({ infantry: 0, archers: 0, cavalry: 0, catapults: 0 });
  const [roi, setRoi] = useState(null);
  const [contributing, setContributing] = useState(false);
  const [showPool, setShowPool] = useState(false);
  const [poolError, setPoolError] = useState('');
  const [attacking, setAttacking] = useState(false);

  const [reinPool, setReinPool] = useState(null);
  const [reinAmounts, setReinAmounts] = useState({ infantry: 0, archers: 0, cavalry: 0, catapults: 0 });
  const [reinContributing, setReinContributing] = useState(false);
  const [reinError, setReinError] = useState('');
  const [showReinforce, setShowReinforce] = useState(false);
  const [poolContribsExpanded, setPoolContribsExpanded] = useState(false);
  const [reinContribsExpanded, setReinContribsExpanded] = useState(false);

  const clan = clanInfo?.clan;
  const myRole = clanInfo?.myRole;
  const isLeader = myRole === 'leader' || myRole === 'r1';
  const inClan = !!clan;

  useEffect(() => {
    const offset = Math.floor(Date.now() / 1000) - (serverTime || Math.floor(Date.now() / 1000));
    const attackAt = kingStatus?.attackAt || 0;
    function tick() {
      const now = Math.floor(Date.now() / 1000) - offset;
      setRemaining(Math.max(0, attackAt - now));
    }
    tick();
    timerRef.current = setInterval(tick, 1000);
    return () => clearInterval(timerRef.current);
  }, [kingStatus?.attackAt, serverTime]);

  useEffect(() => {
    setLoadingBalance(true);
    const initData = window.Telegram?.WebApp?.initData || '';
    fetch(`/api/game/king/treasury`, { headers: { 'x-telegram-init-data': initData } })
      .then(r => r.json())
      .then(d => { setTreasuryBalance(d.balance || 0); setLoadingBalance(false); })
      .catch(() => setLoadingBalance(false));
  }, []);

  const loadPool = useCallback(() => {
    if (!inClan) return;
    getSiegePool().then(d => setPool(d)).catch(() => {});
  }, [inClan]);

  useEffect(() => { loadPool(); }, [loadPool]);

  const loadReinforcements = useCallback(() => {
    getKingReinforcements().then(d => setReinPool(d)).catch(() => {});
  }, []);

  useEffect(() => { loadReinforcements(); }, [loadReinforcements]);

  useEffect(() => {
    const id = setInterval(() => { loadPool(); loadReinforcements(); }, 30_000);
    return () => clearInterval(id);
  }, [loadPool, loadReinforcements]);

  // Map server error codes to friendlier, localized messages where we have
  // them. Falls back to the raw code so unknown errors still surface.
  const formatPoolError = (err) => {
    if (!err) return '';
    if (err === 'army_cap_enforced') return t('armyCap.contributeLocked');
    return err;
  };

  const handleReinContribute = async () => {
    setReinContributing(true);
    setReinError('');
    try {
      const res = await contributeReinforcements(reinAmounts);
      if (res.error) { setReinError(formatPoolError(res.error)); }
      else { setReinPool(res.pool); setReinAmounts({ infantry: 0, archers: 0, cavalry: 0, catapults: 0 }); if (onReload) onReload(); }
    } catch (e) {
      // apiRequest throws with `e.message = data.error` for non-2xx responses,
      // so raw codes like "army_cap_enforced" leak into the UI unless we run
      // them through formatPoolError too. (BelugaBloxxer, msg_176718.)
      setReinError(formatPoolError(e.message));
    }
    setReinContributing(false);
  };

  const handleReinWithdraw = async () => {
    setReinError('');
    try {
      const res = await withdrawReinforcements();
      if (res.error) { setReinError(formatPoolError(res.error)); }
      else { setReinPool(res.pool); if (onReload) onReload(); }
    } catch (e) { setReinError(formatPoolError(e.message)); }
  };

  const setReinMax = (type) => {
    setReinAmounts(prev => ({ ...prev, [type]: playerTroops?.[type] || 0 }));
  };

  const setReinAllMax = () => {
    const max = {};
    for (const type of TROOP_KEYS) max[type] = playerTroops?.[type] || 0;
    setReinAmounts(max);
  };

  const updateROI = useCallback(() => {
    if (!inClan) return;
    const total = TROOP_KEYS.reduce((s, k) => s + (sendAmounts[k] || 0), 0);
    if (total > 0) {
      getSiegeROI(sendAmounts).then(d => setRoi(d)).catch(() => {});
    } else {
      setRoi(null);
    }
  }, [sendAmounts, inClan]);

  useEffect(() => {
    const timer = setTimeout(updateROI, 300);
    return () => clearTimeout(timer);
  }, [updateROI]);

  const handleContribute = async () => {
    setContributing(true);
    setPoolError('');
    try {
      const res = await contributeSiegePool(telegramId, sendAmounts);
      if (res.error) { setPoolError(formatPoolError(res.error)); }
      else { setPool(res.pool); setSendAmounts({ infantry: 0, archers: 0, cavalry: 0, catapults: 0 }); if (onReload) onReload(); }
    } catch (e) { setPoolError(formatPoolError(e.message)); }
    setContributing(false);
  };

  const handleWithdraw = async () => {
    setPoolError('');
    try {
      const res = await withdrawSiegePool(telegramId);
      if (res.error) { setPoolError(formatPoolError(res.error)); }
      else { setPool(res.pool); if (onReload) onReload(); }
    } catch (e) { setPoolError(formatPoolError(e.message)); }
  };

  const handleSiegeAttack = async () => {
    setAttacking(true);
    setPoolError('');
    try {
      const res = await startSiegeAttack(telegramId);
      if (res.error) { setPoolError(res.error); setAttacking(false); return; }
      onAttack(res);
    } catch (e) { setPoolError(e.message); setAttacking(false); }
  };

  const setMax = (type) => {
    setSendAmounts(prev => ({ ...prev, [type]: playerTroops?.[type] || 0 }));
  };

  const setAllMax = () => {
    const max = {};
    for (const type of TROOP_KEYS) max[type] = playerTroops?.[type] || 0;
    setSendAmounts(max);
  };

  if (!kingStatus) return null;

  const totalTroops = kingStatus.totalTroops || 40000;
  const canAttack = remaining <= 0;
  const reigning = kingStatus.reigningKing;
  const sendTotal = TROOP_KEYS.reduce((s, k) => s + (sendAmounts[k] || 0), 0);

  const isMyKingClan = reigning?.active && reigning?.clanId && clan && reigning.clanId === clan.id;
  const reinSendTotal = TROOP_KEYS.reduce((s, k) => s + (reinAmounts[k] || 0), 0);
  const myReinContribution = reinPool?.contributors?.find(c => String(c.telegramId) === String(telegramId));
  const shieldBlocks = reigning?.shieldActive;
  const globalCooldown = kingStatus.globalCooldown;
  const attackBlocked = !!kingStatus.attackDisabled || isMyKingClan || shieldBlocks || kingStatus.battleInProgress || !!globalCooldown;

  const myPoolContribution = pool?.contributors?.find(c => String(c.telegramId) === String(telegramId));

  return (
    <div className="king-overlay" onClick={onClose}>
      <div className="king-panel" onClick={e => e.stopPropagation()}>
        <button className="king-panel__close" onClick={onClose}>✕</button>

        <div className="king-panel__header">
          <div className="king-panel__crown"><img src="/ui-icons/ic-king.png" alt="" style={{ width: 64, height: 64, borderRadius: '50%', filter: 'drop-shadow(0 0 8px rgba(255,190,60,0.5))' }} /></div>{/* ART-1912 */}
          <h2 className="king-panel__title">{kingStatus.name}</h2>
          <div className="king-panel__subtitle">{t('king.treasury')}</div>
        </div>
        <LampFund /> {/* LAMPFUND-1912 */}
        <KingFold treasury={treasuryBalance} troops={totalTroops}> {/* KINGFOLD-1912 */}

        {reigning && reigning.active && (
          <div className="king-panel__reigning">
            <div className="king-panel__reigning-badge">👑 {t('king.currentKing')}</div>
            <div className="king-panel__reigning-name">{reigning.playerName}</div>
            <div className="king-panel__reigning-info">
              <span>💰 {t('king.commissionRate')}: 10%</span>
              <span>📊 {t('king.earned')}: {(reigning.commissionsEarned || 0).toFixed(2)} GRAM</span>
            </div>
            <div className="king-panel__reigning-timer">
              ⏳ {t('king.reignEnds')}: {formatCountdown(reigning.remainingSec || 0)}
            </div>
          </div>
        )}

        <div className="king-panel__treasury">
          <div className="king-panel__treasury-icon">💎</div>
          <div className="king-panel__treasury-info">
            <div className="king-panel__treasury-label">{t('king.treasuryLabel')}</div>
            <div className="king-panel__treasury-value">
              {loadingBalance ? '...' : treasuryBalance !== null ? `${treasuryBalance.toFixed(2)} GRAM` : '—'}
            </div>
            {treasuryBalance > 0 && (
              <div style={{ fontSize: 11, color: '#4caf50' }}>
                🏆 {t('king.winnerGets')}: {(treasuryBalance * 0.2).toFixed(2)} GRAM (20%) → {t('king.clanTreasury')}
              </div>
            )}
          </div>
        </div>

        <div className="king-panel__troops">
          <div className="king-panel__troops-title">{t('king.army')} ({formatNumber(totalTroops)})</div>
          <div className="king-panel__troops-list">
            {Object.entries(kingStatus.troops || {}).map(([type, count]) => {
              const base = kingStatus.baseTroops?.[type] || 0;
              const reinf = kingStatus.reinforcements?.totalTroops?.[type] || 0;
              return (
                <div className="king-panel__troop" key={type}>
                  <span className="king-panel__troop-emoji"><GameIcon icon={TROOP_EMOJI[type] || '⚔️'} size={18} /></span>
                  <span className="king-panel__troop-name">{t('troops.' + type) || type}</span>
                  <span className="king-panel__troop-count">
                    {formatNumber(count)}
                    {reinf > 0 && <span style={{ fontSize: 10, color: '#7cb3ff', marginLeft: 3 }}>(+{formatNumber(reinf)})</span>}
                  </span>
                </div>
              );
            })}
          </div>
          {kingStatus.reinforcements?.totalCount > 0 && (
            <div style={{ fontSize: 11, color: '#7cb3ff', textAlign: 'center', marginTop: 4 }}>
              🛡️ +{formatNumber(kingStatus.reinforcements.totalCount)} {t('king.reinforcements') || 'reinforcements'} ({kingStatus.reinforcements.contributorCount} {t('king.clanContributors') || 'contributors'})
            </div>
          )}
        </div>

        {/* Reinforcement section — only for King's clan */}
        {isMyKingClan && (
          <div className="king-panel__pool-section">
            <div className="king-panel__pool-header" onClick={() => setShowReinforce(!showReinforce)}>
              <span>🛡️ {t('king.reinforce') || 'Reinforce King'} — {clan.name}</span>
              <span style={{ fontSize: 12 }}>{showReinforce ? '▲' : '▼'}</span>
            </div>

            {reinPool && reinPool.totalCount > 0 && (
              <div style={{ textAlign: 'center', fontSize: 12, color: '#7cb3ff', padding: '4px 0' }}>
                🪖 {formatNumber(reinPool.totalCount)} {t('king.troops') || 'troops'} {t('king.reinforcing') || 'reinforcing'}
              </div>
            )}

            {/* Prominent withdraw banner for reinforcements */}
            {myReinContribution && (
              <div style={{
                padding: '10px 14px', margin: '6px 0', borderRadius: 10,
                background: 'linear-gradient(135deg, rgba(124,179,255,0.15), rgba(124,179,255,0.05))',
                border: '1px solid rgba(124,179,255,0.35)',
                display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10,
              }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#7cb3ff' }}>
                    🛡️ {t('king.yourReinforcements') || 'Your reinforcements'}
                  </div>
                  <div style={{ fontSize: 12, color: '#ccc', marginTop: 2, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    {Object.entries(myReinContribution.troops || {}).filter(([,v]) => v > 0).map(([type, count]) => (
                      <span key={type} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}><GameIcon icon={TROOP_EMOJI[type]} size={16} /> {formatNumber(count)}</span>
                    ))}
                    {' '}= <b>{formatNumber(myReinContribution.totalTroops)}</b>
                  </div>
                </div>
                <button onClick={handleReinWithdraw} style={{
                  padding: '8px 16px', borderRadius: 8, border: '1px solid rgba(124,179,255,0.4)',
                  background: 'linear-gradient(135deg, #1a3a5c, #1a5276)',
                  color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap',
                }}>↩ {t('king.withdraw') || 'Return'}</button>
              </div>
            )}

            {showReinforce && (
              <div className="king-panel__pool-details">
                {reinPool && reinPool.contributors.length > 0 && (
                  <div className="king-panel__pool-contribs">
                    <div style={{ fontSize: 12, color: '#aaa', marginBottom: 4 }}>
                      👥 {t('king.clanContributors') || 'Contributors'} ({reinPool.contributorCount})
                    </div>
                    {(reinContribsExpanded ? reinPool.contributors : reinPool.contributors.slice(0, 15)).map((c, i) => (
                      <div key={c.telegramId} className="king-panel__pool-contrib-row">
                        <span>{i + 1}. {c.playerName}</span>
                        <span>{formatNumber(c.totalTroops)}</span>
                      </div>
                    ))}
                    {reinPool.contributors.length > 15 && (
                      <button onClick={() => setReinContribsExpanded(!reinContribsExpanded)} style={{ marginTop: 4, background: 'none', border: 'none', color: '#7cb3ff', fontSize: 12, cursor: 'pointer', padding: '4px 0' }}>
                        {reinContribsExpanded ? (t('clan.showLess') || 'Show less') : `${t('clan.showAll') || 'Show all'} (${reinPool.contributors.length})`}
                      </button>
                    )}
                  </div>
                )}

                <div className="king-panel__send-section">
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#ddd', marginBottom: 6 }}>🛡️ {t('king.sendReinforce') || 'Send reinforcements'}</div>
                  {TROOP_KEYS.map(type => (
                    <div key={type} className="king-panel__send-row">
                      <span className="king-panel__send-icon"><GameIcon icon={TROOP_EMOJI[type]} size={20} /></span>
                      <span className="king-panel__send-label">{t('troops.' + type)}</span>
                      <span className="king-panel__send-available">({playerTroops?.[type] || 0})</span>
                      <input
                        type="number"
                        inputMode="numeric"
                        className="king-panel__send-input"
                        value={reinAmounts[type] || ''}
                        min={0}
                        max={playerTroops?.[type] || 0}
                        onFocus={e => e.target.select()}
                        onChange={e => {
                          const v = Math.min(Math.max(0, parseInt(e.target.value) || 0), playerTroops?.[type] || 0);
                          setReinAmounts(prev => ({ ...prev, [type]: v }));
                        }}
                        placeholder="0"
                      />
                      <button className="king-panel__send-max" onClick={() => setReinMax(type)}>MAX</button>
                    </div>
                  ))}
                  <div className="king-panel__pct-row">
                    {[25, 50, 75, 100].map(pct => (
                      <button key={pct} className="king-panel__pct-btn" onClick={() => {
                        const next = {};
                        for (const type of TROOP_KEYS) next[type] = Math.floor((playerTroops?.[type] || 0) * pct / 100);
                        setReinAmounts(next);
                      }}>{pct}%</button>
                    ))}
                  </div>
                </div>

                {reinError && <div style={{ color: '#f44336', fontSize: 12, textAlign: 'center', marginTop: 6 }}>{reinError}</div>}

                {reinSendTotal > 0 && (
                  <button className="king-panel__contribute-btn" style={{ background: 'linear-gradient(135deg, #1a5276, #2471a3)' }} onClick={handleReinContribute} disabled={reinContributing}>
                    {reinContributing ? '...' : `🛡️ ${t('king.reinforce') || 'Reinforce'} ${formatNumber(reinSendTotal)} ${t('king.troops') || 'troops'}`}
                  </button>
                )}

                <div style={{ fontSize: 11, color: '#888', textAlign: 'center', marginTop: 6, padding: '0 8px' }}>
                  {t('king.reinforceHint') || 'Troops will defend the King from attacks. Returned when reign ends or losses are distributed on defeat.'}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Shield */}
        {reigning?.shieldActive && (
          <div className="king-panel__shield">
            🛡️ {t('king.shieldActive')} — {formatCountdown(reigning.shieldRemainingSec || 0)}
          </div>
        )}

        {/* Battle in progress lock */}
        {kingStatus.battleInProgress && (
          <div style={{
            padding: '8px 12px', margin: '8px 0', borderRadius: 8,
            background: 'rgba(255,165,0,0.12)', border: '1px solid rgba(255,165,0,0.3)',
            textAlign: 'center', fontSize: 13, color: '#ffa500',
          }}>
            ⚔️ {t('king.battleInProgress', { clan: kingStatus.battleLockClan || '?' })}
          </div>
        )}

        {/* Last siege result banner */}
        {inClan && pool?.lastSiegeResult && (Date.now() / 1000 - pool.lastSiegeResult.at < 86400) && (
          <div className="king-panel__siege-result" style={{
            padding: '8px 12px', margin: '8px 0', borderRadius: 8,
            background: pool.lastSiegeResult.winner === 'player' ? 'rgba(76,175,80,0.15)' : 'rgba(244,67,54,0.15)',
            border: `1px solid ${pool.lastSiegeResult.winner === 'player' ? '#4caf5066' : '#f4433666'}`,
            fontSize: 13, textAlign: 'center',
          }}>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>
              <GameIcon icon={pool.lastSiegeResult.winner === 'player' ? '/uploads/icon_trophy.png' : '/uploads/icon_skull.png'} size={16} /> {t('king.siegeResult')} — {pool.lastSiegeResult.winner === 'player' ? t('king.victory') : t('king.defeat')}
            </div>
            <div style={{ fontSize: 12, color: '#ccc' }}>
              {pool.lastSiegeResult.initiator} | ⚔️ {formatNumber(pool.lastSiegeResult.troopsSent)} → 💀 {formatNumber(pool.lastSiegeResult.troopsLost)}
            </div>
            {pool.lastSiegeResult.crowned && (
              <div style={{ marginTop: 4, color: '#ffd700', fontWeight: 700 }}>👑 {pool.lastSiegeResult.initiator} {t('king.crowned')}! +{pool.lastSiegeResult.treasuryReward} GRAM</div>
            )}
          </div>
        )}

        {kingStatus.activeBattle && onWatchReplay && (
          <button onClick={() => { onClose(); setTimeout(onWatchReplay, 100); }} style={{
            width: '100%', padding: '10px', margin: '4px 0 8px', borderRadius: 8,
            background: 'linear-gradient(135deg, #1a237e, #283593)', border: '1px solid rgba(255,255,255,0.15)',
            color: '#fff', fontSize: 14, fontWeight: 700, cursor: 'pointer',
          }}>
            👁️ {t('king.watchReplay')}
          </button>
        )}

        {/* Siege Pool — for clan members (contribute troops before timer, attack after) */}
        {inClan && (
          <div className="king-panel__pool-section">
            <div className="king-panel__pool-header" onClick={() => setShowPool(!showPool)}>
              <span>🏰 {t('king.clanSiege')} — {clan.name}</span>
              <span style={{ fontSize: 12 }}>{showPool ? '▲' : '▼'}</span>
            </div>

            {pool && (
              <div style={{ textAlign: 'center', fontSize: 12, color: '#aaa', padding: '4px 0' }}>
                🪖 {formatNumber(pool.totalCount)} {t('king.troops')} {t('king.inPool')}
              </div>
            )}

            {/* Prominent withdraw banner — always visible when player has troops */}
            {myPoolContribution && (
              <div style={{
                padding: '10px 14px', margin: '6px 0', borderRadius: 10,
                background: 'linear-gradient(135deg, rgba(251,191,36,0.15), rgba(251,191,36,0.05))',
                border: '1px solid rgba(251,191,36,0.35)',
                display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10,
              }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#fbbf24' }}>
                    🪖 {t('king.yourTroopsInPool') || 'Your troops in pool'}
                  </div>
                  <div style={{ fontSize: 12, color: '#ccc', marginTop: 2, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    {Object.entries(myPoolContribution.troops || {}).filter(([,v]) => v > 0).map(([type, count]) => (
                      <span key={type} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}><GameIcon icon={TROOP_EMOJI[type]} size={16} /> {formatNumber(count)}</span>
                    ))}
                    {' '}= <b>{formatNumber(myPoolContribution.totalTroops)}</b>
                  </div>
                </div>
                <button onClick={handleWithdraw} style={{
                  padding: '8px 16px', borderRadius: 8, border: '1px solid rgba(251,191,36,0.4)',
                  background: 'linear-gradient(135deg, #92400e, #b45309)',
                  color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap',
                }}>↩ {t('king.withdraw')}</button>
              </div>
            )}

            {showPool && (
              <div className="king-panel__pool-details">
                {pool && pool.contributors.length > 0 && (
                  <div className="king-panel__pool-contribs">
                    <div style={{ fontSize: 12, color: '#aaa', marginBottom: 4 }}>
                      👥 {t('king.clanContributors')} ({pool.contributorCount})
                    </div>
                    {(poolContribsExpanded ? pool.contributors : pool.contributors.slice(0, 15)).map((c, i) => (
                      <div key={c.telegramId} className="king-panel__pool-contrib-row">
                        <span>{i + 1}. {c.playerName}</span>
                        <span>{formatNumber(c.totalTroops)}</span>
                      </div>
                    ))}
                    {pool.contributors.length > 15 && (
                      <button onClick={() => setPoolContribsExpanded(!poolContribsExpanded)} style={{ marginTop: 4, background: 'none', border: 'none', color: '#7cb3ff', fontSize: 12, cursor: 'pointer', padding: '4px 0' }}>
                        {poolContribsExpanded ? (t('clan.showLess') || 'Show less') : `${t('clan.showAll') || 'Show all'} (${pool.contributors.length})`}
                      </button>
                    )}
                  </div>
                )}

                {!isMyKingClan && (
                <div className="king-panel__send-section">
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#ddd', marginBottom: 6 }}>🪖 {t('king.sendTroops')}</div>
                  {TROOP_KEYS.map(type => (
                    <div key={type} className="king-panel__send-row">
                      <span className="king-panel__send-icon"><GameIcon icon={TROOP_EMOJI[type]} size={20} /></span>
                      <span className="king-panel__send-label">{t('troops.' + type)}</span>
                      <span className="king-panel__send-available">({playerTroops?.[type] || 0})</span>
                      <input
                        type="number"
                        inputMode="numeric"
                        className="king-panel__send-input"
                        value={sendAmounts[type] || ''}
                        min={0}
                        max={playerTroops?.[type] || 0}
                        onFocus={e => e.target.select()}
                        onChange={e => {
                          const v = Math.min(Math.max(0, parseInt(e.target.value) || 0), playerTroops?.[type] || 0);
                          setSendAmounts(prev => ({ ...prev, [type]: v }));
                        }}
                        placeholder="0"
                      />
                      <button className="king-panel__send-max" onClick={() => setMax(type)}>MAX</button>
                    </div>
                  ))}
                  <div className="king-panel__pct-row">
                    {[25, 50, 75, 100].map(pct => (
                      <button key={pct} className="king-panel__pct-btn" onClick={() => {
                        const next = {};
                        for (const type of TROOP_KEYS) next[type] = Math.floor((playerTroops?.[type] || 0) * pct / 100);
                        setSendAmounts(next);
                      }}>{pct}%</button>
                    ))}
                  </div>
                </div>
                )}

                {roi && (
                  <div className="king-panel__roi">
                    <div className="king-panel__roi-title">📊 {t('king.roiEstimate')}</div>
                    <div className="king-panel__roi-row">
                      <span>{t('king.winChance')}:</span>
                      <span style={{ color: roi.winChance >= 80 ? '#4caf50' : roi.winChance >= 40 ? '#ff9800' : '#f44336', fontWeight: 700 }}>~{roi.winChance}%</span>
                    </div>
                    <div className="king-panel__roi-row" style={{ color: '#4caf50' }}>
                      <span>💰 {t('king.clanReward')}:</span>
                      <span style={{ fontWeight: 700 }}>{roi.clanReward} GRAM</span>
                    </div>
                    <div className="king-panel__roi-row">
                      <span>💎 {t('king.troopsTonValue')}:</span>
                      <span style={{ fontWeight: 700 }}>{roi.totalTonCost} GRAM</span>
                    </div>
                    <div className="king-panel__roi-row" style={{ color: '#f44336' }}>
                      <span>💀 {t('king.estimatedLoss')} (~{roi.estimatedLossPct}%):</span>
                      <span>~{formatNumber(roi.estimatedLostTroops)} {t('king.troops')} ≈ {roi.lostTonCost} GRAM</span>
                    </div>
                    <div className="king-panel__roi-row" style={{ color: '#aaa', fontSize: 11 }}>
                      <span>📦 {t('king.resourceCost')}:</span>
                      <span>🌾{formatNumber(roi.lostResourceCost?.food || 0)} 🪵{formatNumber(roi.lostResourceCost?.wood || 0)} ⛏{formatNumber(roi.lostResourceCost?.ore || 0)} 🪙{formatNumber(roi.lostResourceCost?.gold || 0)}</span>
                    </div>
                    <div className="king-panel__roi-summary" style={{ color: roi.profitable ? '#4caf50' : '#f44336' }}>
                      {roi.profitable
                        ? `✅ ${t('king.profitableSiege')}: +${(roi.clanReward - roi.lostTonCost).toFixed(2)} GRAM`
                        : `⚠️ ${t('king.unprofitableSiege')}: -${(roi.lostTonCost - roi.clanReward).toFixed(2)} GRAM`
                      }
                    </div>
                    <div style={{ textAlign: 'center', fontSize: 10, color: '#888', marginTop: 2 }}>
                      + 10% {t('king.commissions3days')} → {t('king.clanTreasury')}
                    </div>
                  </div>
                )}

                {poolError && <div style={{ color: '#f44336', fontSize: 12, textAlign: 'center', marginTop: 6 }}>{poolError}</div>}

                {sendTotal > 0 && !isMyKingClan && (
                  <button className="king-panel__contribute-btn" onClick={handleContribute} disabled={contributing}>
                    {contributing ? '...' : `🪖 ${t('king.contribute')} ${formatNumber(sendTotal)} ${t('king.troops')}`}
                  </button>
                )}

                {attackBlocked && (
                  <div className="king-panel__leader-hint" style={{ background: 'rgba(244,67,54,0.12)', border: '1px solid rgba(244,67,54,0.3)', borderRadius: 8, padding: '8px 12px', textAlign: 'center' }}>
                    {isMyKingClan ? `👑 ${t('king.youAreKing')}` :
                     shieldBlocks ? `🛡️ ${t('king.shieldActive')}` :
                     kingStatus.battleInProgress ? `⚔️ ${t('king.battleInProgress')}` :
                     globalCooldown ? `⏳ ${t('king.globalCooldown') || 'Cooldown after last siege'}: ${formatCountdown(globalCooldown.remainingSec)}` :
                     `🚫 ${t('king.attacksDisabled')}`}
                  </div>
                )}

                {!attackBlocked && canAttack && isLeader && pool && pool.totalCount >= 1000 && (
                  <button className="king-panel__siege-attack-btn" onClick={handleSiegeAttack} disabled={attacking}>
                    {attacking ? '⏳...' : `⚔️ ${t('king.launchSiege')} (${formatNumber(pool.totalCount)})`}
                  </button>
                )}

                {!attackBlocked && canAttack && !isLeader && pool && pool.totalCount >= 1000 && (
                  <div className="king-panel__leader-hint">
                    👑 {t('king.leaderLaunches')}
                  </div>
                )}

                {!attackBlocked && !canAttack && (
                  <div className="king-panel__leader-hint">
                    ⏳ {t('king.contributeBeforeTimer')}
                  </div>
                )}

                {!isLeader && !(pool && pool.totalCount >= 1000) && (
                  <div className="king-panel__leader-hint">
                    🪖 {t('king.contributeTroopsHint')}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Not in clan hint */}
        {!inClan && (
          <div className="king-panel__no-clan-hint">
            🏰 {t('king.joinClanToSiege')}
          </div>
        )}

        {remaining > 0 ? (
          // 2026-04-29: hide the precise countdown until king attacks are
          // actually open. Players were timing the dome around the visible
          // ETA and pouncing the moment it lapsed — and overall we don't
          // want to commit publicly to an exact opening time. Just show
          // "СКОРО!" until the server flips `attackAt` into the past.
          <div className="king-panel__soon-banner">
            <span className="king-panel__soon-text">{t('king.comingSoon')}</span>
            <span className="king-panel__soon-sub">{t('king.prepareArmy')}</span>
            <div className="king-panel__soon-about">
              <div className="king-panel__soon-about-line">👑 {t('king.aboutKing')}</div>
              <div className="king-panel__soon-about-line">⚔️ {t('king.soonJackpot')}</div>
            </div>
          </div>
        ) : reigning && reigning.active ? (
          <div className="king-panel__defeated-banner">
            👑 {t('king.newKingReigns', { name: reigning.playerName })}
          </div>
        ) : null}

        <div className="king-panel__power-section" style={{
          background: 'rgba(218,165,32,0.08)', borderRadius: 10, padding: '10px 14px', margin: '10px 0 6px',
          border: '1px solid rgba(218,165,32,0.2)',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: 13, color: '#daa520', fontWeight: 700 }}>👑 {t('king.kingArmyPower')}</span>
            <span style={{ fontSize: 16, fontWeight: 800, color: '#ffd700' }}>{formatNumber(kingStatus.armyPower || 0)}</span>
          </div>
          {inClan && pool && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontSize: 13, color: '#7cb3ff', fontWeight: 700 }}>🏰 {t('king.yourPoolPower')}</span>
                <span style={{ fontSize: 16, fontWeight: 800, color: pool.poolPower >= (kingStatus.armyPower || 0) ? '#4caf50' : '#f44336' }}>
                  {formatNumber(pool.poolPower || 0)}
                </span>
              </div>
              <div style={{ width: '100%', height: 8, background: 'rgba(255,255,255,0.08)', borderRadius: 4, overflow: 'hidden', marginBottom: 4 }}>
                <div style={{
                  width: `${Math.min(100, (kingStatus.armyPower || 0) > 0 ? ((pool.poolPower || 0) / (kingStatus.armyPower || 1)) * 100 : 0)}%`,
                  height: '100%',
                  background: (pool.poolPower || 0) >= (kingStatus.armyPower || 0) ? '#4caf50' : (pool.poolPower || 0) >= (kingStatus.armyPower || 0) * 0.5 ? '#ff9800' : '#f44336',
                  borderRadius: 4,
                  transition: 'width 0.5s',
                }} />
              </div>
              <div style={{ textAlign: 'center', fontSize: 11, color: (pool.poolPower || 0) >= (kingStatus.armyPower || 0) ? '#4caf50' : '#ff9800' }}>
                {`${Math.round(((pool.poolPower || 0) / Math.max(1, kingStatus.armyPower || 0)) * 100)}% ${t('king.ofKingPower')}`}
              </div>
            </>
          )}
          {!inClan && (
            <div style={{ fontSize: 12, color: '#aaa', textAlign: 'center' }}>
              🏰 {t('king.joinClanToSiege')}
            </div>
          )}
        </div>
        </KingFold> {/* KINGFOLD-1912 */}
      </div>
    </div>
  );
}
