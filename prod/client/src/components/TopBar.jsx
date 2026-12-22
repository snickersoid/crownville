import { trx, dloc } from '../i18n/tx.js';
import { useState, useEffect, useCallback, useRef, memo } from 'react';
import { useTonConnectUI, useTonWallet, useIsConnectionRestored } from '@tonconnect/ui-react';
import { toUserFriendlyAddress } from '@tonconnect/sdk';
import { getServerNow } from '../hooks/useGame';
import { UiIcon, ResIcon } from '../contexts/UiIconsContext';
import GameIcon from './GameIcon';
import CityStatsDetail from './CityStatsDetail';
import TonConfirmDialog from './TonConfirmDialog';
import CrownPayoutHint from './CrownPayoutHint';
import { getGameWalletAddress, saveWalletAddress, requestWithdraw, getReferralBalance, getWalletHistory, getFinanceStats, getXferQuote, sendXfer, changeName, changeAvatar, changeReferrer } from '../api';
import { formatNumber } from '../utils';
import { beginCell } from '@ton/core';
import { useT, LANG_LIST } from '../i18n/index.jsx';
import { tTroopName, tBuildingName } from '../i18n/translate.js';
import { toggleBgMusic, updateMusicVolume } from '../utils/sound';

function shortAddr(addr) {
  if (!addr) return '';
  if (addr.length <= 12) return addr;
  return addr.slice(0, 6) + '…' + addr.slice(-4);
}

async function fetchTonBalance(address, network) {
  // Try TonAPI first (most reliable)
  const tonApiBase = network === 'mainnet' ? 'https://tonapi.io' : 'https://testnet.tonapi.io';
  try {
    const res = await fetch(`${tonApiBase}/v2/accounts/${encodeURIComponent(address)}`);
    if (res.ok) {
      const data = await res.json();
      if (data.balance != null) {
        return (Number(data.balance) / 1e9).toFixed(2);
      }
    }
  } catch {}

  // Fallback to toncenter
  const base = network === 'mainnet' ? 'https://toncenter.com' : 'https://testnet.toncenter.com';
  try {
    const res = await fetch(`${base}/api/v2/getAddressBalance?address=${address}`);
    const data = await res.json();
    if (data.ok && data.result) {
      return (parseInt(data.result, 10) / 1e9).toFixed(2);
    }
  } catch {}
  return null;
}

function getTgUser() {
  try {
    const u = window.Telegram?.WebApp?.initDataUnsafe?.user;
    if (u) return { photoUrl: u.photo_url || '', username: u.username || '' };
  } catch {}
  return { photoUrl: '', username: '' };
}

function loadSoundSetting(key, fallback) {
  try { const v = localStorage.getItem(key); return v !== null ? JSON.parse(v) : fallback; } catch { return fallback; }
}

function formatDate(ts) {
  const d = new Date(ts * 1000);
  return d.toLocaleDateString('en-US', { day: '2-digit', month: '2-digit' }) + ' ' +
    d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

function LanguageSwitcher() {
  const { lang, setLang, t } = useT();
  return (
    <div className="profile-panel__section">
      <div className="profile-panel__section-title">🌐 {t('topbar.language')}</div>
      <div className="profile-panel__lang-grid">
        {LANG_LIST.map((l) => (
          <button
            key={l.code}
            className={`profile-panel__lang-btn${l.code === lang ? ' profile-panel__lang-btn--active' : ''}`}
            onClick={() => setLang(l.code)}
          >
            <span className="profile-panel__lang-flag">{l.flag}</span>
            <span className="profile-panel__lang-name">{l.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const SRC_ICONS = { research: '🔬', hero: '🦸', artifacts: '🎖️', clan: '🏰' };
const SRC_LABELS = { research: 'boost.srcResearch', hero: 'boost.srcHero', artifacts: 'boost.srcArtifacts', clan: 'boost.srcClan' };

function ProfileBonusBreakdown({ productionBonusPct, productionBonusBreakdown, resEmoji, t }) {
  const [expanded, setExpanded] = useState(false);
  const hasBreakdown = productionBonusBreakdown && Object.values(productionBonusBreakdown).some(arr => arr?.length > 1);
  return (
    <div className="profile-panel__boost-row" style={{ borderColor: '#7b8aff', cursor: hasBreakdown ? 'pointer' : 'default' }} onClick={() => hasBreakdown && setExpanded(v => !v)}>
      <span className="profile-panel__boost-icon">📚</span>
      <div className="profile-panel__boost-info">
        <div className="profile-panel__boost-name">{t('boost.researchBonus')} {hasBreakdown && <span style={{ fontSize: 10, color: '#8888aa' }}>{expanded ? '▲' : '▼'}</span>}</div>
        <div className="profile-panel__boost-desc">{hasBreakdown ? t('boost.tapToExpand') : t('boost.researchBonusDesc')}</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 3, fontSize: 11 }}>
          {['gold', 'food', 'wood', 'ore'].map(res => {
            const pct = productionBonusPct[res] || 0;
            if (pct <= 0) return null;
            return <span key={res} style={{ color: '#b0b8ff' }}>{resEmoji[res]}+{pct}%</span>;
          })}
        </div>
        {expanded && (
          <div style={{ marginTop: 6, borderTop: '1px solid rgba(120,130,255,0.2)', paddingTop: 6 }}>
            {['gold', 'food', 'wood', 'ore'].map(res => {
              const sources = productionBonusBreakdown?.[res] || [];
              if (sources.length <= 1) return null;
              return (
                <div key={res} style={{ marginBottom: 4 }}>
                  <div style={{ fontSize: 10, fontWeight: 700, color: '#b0b8ff' }}>{resEmoji[res]} {t('res.' + res)}</div>
                  {sources.map(s => (
                    <div key={s.source} style={{ display: 'flex', justifyContent: 'space-between', paddingLeft: 14, fontSize: 10, color: '#c8c8e0' }}>
                      <span>{SRC_ICONS[s.source] || '•'} {t(SRC_LABELS[s.source] || s.source)}</span>
                      <span style={{ fontWeight: 600 }}>+{s.pct}%</span>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function TopBar({ tons, username, displayName, avatarUrl, eliteFrame, shieldFrame, nameChanges, totalPopulation, maxPopulation, cityCurrentHp, cityMaxHp, cityDefense, damageReduction, damagePenalty, repairCost, repairing, onRepair, onRepairBoost, telegramId, referralInfo, troops, troopConfig, armyPower, armyPowerBreakdown, buildings, workerDetails, availableWorkers, usedWorkers, resources, playerPower, productionBoost, permanentProductionBoost, productionPerMinute, productionBonusPct, productionBonusBreakdown, onReload, inventory, itemConfig, onUseOptimalBoost, speedupTimeSec = 0, onOpenRankings, onOverlayChange, rebalance, compensationTons = 0 }) {
  // Компенсационный GRAM-пул (Olegka 2026-08-16): часть player.tons, которой можно
  // платить в игре, но НЕЛЬЗЯ вывести. Olegka: «не начисляй на главный ТОН, сделай
  // отдельный Пул». Поэтому ГЛАВНЫЙ баланс GRAM (заголовок/кошелёк/вывод) показываем
  // БЕЗ пула = tons − compensationTons; сам пул отображаем отдельной строкой/картой.
  // В игре тратится по-прежнему из полного player.tons (пул спишется последним).
  const compPool = Math.max(0, Number(compensationTons) || 0);
  const withdrawTons = Math.max(0, Math.floor((tons - compPool) * 100) / 100);
  const [tonConnectUI] = useTonConnectUI();
  const wallet = useTonWallet();
  const connectionRestored = useIsConnectionRestored();
  const { t } = useT();
  const [walletBalance, setWalletBalance] = useState(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [walletPopupOpen, setWalletPopupOpen] = useState(false);

  const [musicOn, setMusicOn] = useState(() => loadSoundSetting('cv_music', true));
  const [sfxOn, setSfxOn] = useState(() => loadSoundSetting('cv_sfx', true));
  const [volume, setVolume] = useState(() => loadSoundSetting('cv_vol', 20));
  const [copied, setCopied] = useState(false);
  const [armyOpen, setArmyOpen] = useState(false);
  const [cityStatsOpen, setCityStatsOpen] = useState(false);
  const [workersOpen, setWorkersOpen] = useState(false);

  const [depositAmount, setDepositAmount] = useState('');
  const [depositStatus, setDepositStatus] = useState(null);
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawStatus, setWithdrawStatus] = useState(null);
  const [xferAmount, setXferAmount] = useState('');
  const [xferStatus, setXferStatus] = useState(null);
  const [xferCfg, setXferCfg] = useState(null);
  const [refWithdrawAmount, setRefWithdrawAmount] = useState('');
  const [refWithdrawStatus, setRefWithdrawStatus] = useState(null);
  const [refBalance, setRefBalance] = useState(null);
  const [gameWalletAddr, setGameWalletAddr] = useState(null);
  const [walletNetwork, setWalletNetwork] = useState(null);
  const [explorerBase, setExplorerBase] = useState('https://testnet.tonviewer.com');
  const [txHistory, setTxHistory] = useState([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [financeStats, setFinanceStats] = useState(null);

  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [nameStatus, setNameStatus] = useState(null);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [tonConfirm, setTonConfirm] = useState(null);

  const [refChangeOpen, setRefChangeOpen] = useState(false);
  const [refChangeStep, setRefChangeStep] = useState('input');
  const [refChangeLink, setRefChangeLink] = useState('');
  const [refChangeError, setRefChangeError] = useState('');
  const [refChangeBusy, setRefChangeBusy] = useState(false);

  const refLinkPreviewId = (() => {
    const m = (refChangeLink || '').match(/ref_([0-9]{4,15})/i);
    return m ? m[1] : null;
  })();

  const submitRefChange = async () => {
    setRefChangeError('');
    const link = refChangeLink.trim();
    if (!link) { setRefChangeError(t('ref.change.errEmpty') || 'Paste the referral link'); return; }
    if (!/ref_[0-9]{4,15}/i.test(link)) {
      setRefChangeError(t('ref.change.errInvalidLink') || 'This does not look like a referral link');
      return;
    }
    setRefChangeBusy(true);
    try {
      await changeReferrer(link);
      setRefChangeStep('done');
      onReload?.();
    } catch (e) {
      const code = e?.data?.error;
      const codeKey = code ? `ref.change.err_${code}` : null;
      const localised = codeKey ? t(codeKey) : null;
      const msg = (localised && localised !== codeKey)
        ? localised
        : (e?.data?.message || e?.message || (t('ref.change.errFail') || 'Could not change referrer'));
      setRefChangeError(msg);
    } finally {
      setRefChangeBusy(false);
    }
  };

  const closeRefChange = () => {
    setRefChangeOpen(false);
    setRefChangeStep('input');
    setRefChangeLink('');
    setRefChangeError('');
    setRefChangeBusy(false);
  };

  const doSaveName = async () => {
    if (!nameInput.trim()) return;
    setNameStatus('saving');
    try {
      await changeName(telegramId, nameInput.trim());
      setEditingName(false);
      setNameStatus(null);
      onReload?.();
    } catch (e) {
      setNameStatus(e.message);
    }
  };

  const handleSaveName = () => {
    if (!nameInput.trim()) return;
    if ((nameChanges || 0) > 0) {
      setTonConfirm({ title: t('tonConfirm.nameTitle') || t('profile.changeName'), desc: nameInput.trim(), cost: 1, action: doSaveName });
    } else {
      doSaveName();
    }
  };

  const handleAvatarChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarUploading(true);
    try {
      await changeAvatar(telegramId, file);
      onReload?.();
    } catch (err) {
      alert(err.message);
    } finally {
      setAvatarUploading(false);
    }
  };

  const tg = getTgUser();
  const connected = !!wallet;
  const rawAddress = wallet?.account?.address || '';
  const walletImage = wallet?.imageUrl || null;

  let friendlyAddr = '';
  if (rawAddress) {
    try { friendlyAddr = toUserFriendlyAddress(rawAddress); } catch { friendlyAddr = rawAddress; }
  }

  const refreshBalance = useCallback(async () => {
    if (!friendlyAddr || !walletNetwork) { setWalletBalance(null); return; }
    const bal = await fetchTonBalance(friendlyAddr, walletNetwork);
    setWalletBalance(bal);
  }, [friendlyAddr, walletNetwork]);

  useEffect(() => {
    refreshBalance();
    if (!friendlyAddr) return;
    const iv = setInterval(refreshBalance, 30000);
    return () => clearInterval(iv);
  }, [friendlyAddr, refreshBalance]);

  useEffect(() => {
    if (friendlyAddr) {
      saveWalletAddress(friendlyAddr).catch(() => {});
    }
  }, [friendlyAddr]);

  useEffect(() => {
    getGameWalletAddress().then((d) => {
      setGameWalletAddr(d.address);
      setWalletNetwork(d.network || 'testnet');
      setExplorerBase(d.explorer || 'https://testnet.tonviewer.com');
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (walletPopupOpen) {
      getFinanceStats().then(setFinanceStats).catch(() => {});
    }
  }, [walletPopupOpen]);

  // 2026-08-14 (Oleg): при нехватке GRAM диалог подтверждения шлёт это событие →
  // открываем кошелёк на пополнении (страничка пополнения).
  useEffect(() => {
    const open = () => setWalletPopupOpen(true);
    window.addEventListener('crownville:open-wallet', open);
    return () => window.removeEventListener('crownville:open-wallet', open);
  }, []);

  // Tell App when any of TopBar's full-screen overlays is open so it can hide
  // the body-portaled float rails + Basilisk banner (they'd otherwise paint on
  // top of these popups — Oleg photo 2026-08-08, "Сила игрока" panel).
  useEffect(() => {
    const anyOpen = profileOpen || walletPopupOpen || armyOpen || cityStatsOpen || workersOpen;
    onOverlayChange?.(anyOpen);
  }, [profileOpen, walletPopupOpen, armyOpen, cityStatsOpen, workersOpen]);

  useEffect(() => { try { localStorage.setItem('cv_music', JSON.stringify(musicOn)); } catch {} toggleBgMusic(musicOn); }, [musicOn]);
  useEffect(() => { try { localStorage.setItem('cv_sfx', JSON.stringify(sfxOn)); } catch {} }, [sfxOn]);
  useEffect(() => { try { localStorage.setItem('cv_vol', JSON.stringify(volume)); } catch {} updateMusicVolume(); }, [volume]);

  const hpPct = cityMaxHp > 0 ? Math.round(cityCurrentHp / cityMaxHp * 100) : 100;
  const damaged = cityMaxHp > 0 && cityCurrentHp < cityMaxHp;
  const defPct = Math.min(damageReduction || 0, 100);
  const isRepairing = !!(repairing && repairing.finishAt);

  const [repairRemaining, setRepairRemaining] = useState(0);
  // ПЕРФ 2026-12-02: после окончания ремонта onReload() раньше дёргался КАЖДУЮ
  // секунду, пока не придёт новый state (шквал /state). Теперь — один вызов на
  // одно значение finishAt, и повтор не чаще раза в 10 с, если state так и не сменился.
  const repairReloadRef = useRef({ finishAt: null, at: 0 });
  useEffect(() => {
    if (!isRepairing) { setRepairRemaining(0); return; }
    const tick = () => {
      const rem = Math.max(0, repairing.finishAt - getServerNow());
      setRepairRemaining(rem);
      if (rem <= 0) {
        const r = repairReloadRef.current;
        const now = Date.now();
        if (r.finishAt !== repairing.finishAt || now - r.at >= 10000) {
          repairReloadRef.current = { finishAt: repairing.finishAt, at: now };
          onReload?.();
        }
      }
    };
    tick();
    const iv = setInterval(tick, 1000);
    return () => clearInterval(iv);
  }, [isRepairing, repairing?.finishAt]);

  const totalTroops = troops ? Object.values(troops).reduce((s, v) => s + v, 0) : 0;

  const refLink = telegramId ? `https://t.me/Crownvillebot?start=ref_${telegramId}` : '';
  const copyRef = async () => {
    try { await navigator.clipboard.writeText(refLink); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch {}
  };

  const handleExit = () => { try { window.Telegram?.WebApp?.close(); } catch {} };

  const handleDeposit = async () => {
    const amt = parseFloat(depositAmount);
    if (!amt || amt < 0.1 || !gameWalletAddr || !connected) return;
    if (!telegramId) {
      setDepositStatus('error');
      setTimeout(() => setDepositStatus(null), 3000);
      return;
    }
    setDepositStatus('sending');
    try {
      const nanoAmount = BigInt(Math.round(amt * 1e9)).toString();
      const comment = `Crownville deposit #${telegramId}`;
      const body = beginCell()
        .storeUint(0, 32)
        .storeStringTail(comment)
        .endCell();
      const payload = body.toBoc().toString('base64');

      await tonConnectUI.sendTransaction({
        validUntil: Math.floor(Date.now() / 1000) + 300,
        messages: [{
          address: gameWalletAddr,
          amount: nanoAmount,
          payload,
        }],
      });
      setDepositStatus('pending');
      setDepositAmount('');
      setTimeout(() => { onReload?.(); setDepositStatus(null); }, 20000);
    } catch (err) {
      setDepositStatus('error');
      setTimeout(() => setDepositStatus(null), 3000);
    }
  };

  const handleWithdraw = async () => {
    const amt = parseFloat(withdrawAmount);
    const availTons = withdrawTons;
    if (!amt || amt < 1 || amt > availTons) return;
    setWithdrawStatus('sending');
    try {
      const result = await requestWithdraw(amt, 'player');
      setWithdrawStatus(result.status === 'completed' ? 'completed' : 'pending');
      setWithdrawAmount('');
      onReload?.();
      setTimeout(() => setWithdrawStatus(null), 5000);
    } catch (err) {
      setWithdrawStatus('error: ' + err.message);
      setTimeout(() => setWithdrawStatus(null), 5000);
    }
  };

  useEffect(() => { getXferQuote().then(setXferCfg).catch(() => {}); }, []);
  const handleXfer = async () => {
    const amt = parseFloat(xferAmount);
    const availTons = withdrawTons;
    const min = xferCfg?.min ?? 0.1, max = xferCfg?.max ?? 500;
    if (!amt || amt < min || amt > max || amt > availTons) return;
    setXferStatus('sending');
    try {
      const r = await sendXfer(amt);
      setXferStatus(r.status === 'completed' ? 'completed' : 'pending');
      setXferAmount('');
      onReload?.();
      setTimeout(() => setXferStatus(null), 5000);
    } catch (err) {
      setXferStatus('error: ' + err.message);
      setTimeout(() => setXferStatus(null), 6000);
    }
  };

  const loadRefBalance = useCallback(async () => {
    try {
      const data = await getReferralBalance();
      setRefBalance(data);
    } catch {}
  }, []);

  const handleRefWithdraw = async () => {
    if (!refBalance) return;
    const amt = parseFloat(refWithdrawAmount);
    if (!amt || amt < (refBalance.minWithdraw || 1) || amt > refBalance.referralWithdrawable) return;
    setRefWithdrawStatus('sending');
    try {
      const result = await requestWithdraw(amt, 'referral');
      setRefWithdrawStatus(result.status === 'completed' ? 'completed' : 'pending');
      setRefWithdrawAmount('');
      onReload?.();
      loadRefBalance();
      setTimeout(() => setRefWithdrawStatus(null), 5000);
    } catch (err) {
      setRefWithdrawStatus('error: ' + err.message);
      setTimeout(() => setRefWithdrawStatus(null), 5000);
    }
  };

  const loadHistory = async () => {
    try {
      const data = await getWalletHistory();
      setTxHistory(data.history || []);
    } catch {}
    setHistoryOpen(true);
  };

  return (
    <>
      {cityMaxHp > 0 && (
        <div className={`city-bar${hpPct <= 30 ? ' city-bar--low' : ''}`} onClick={() => setCityStatsOpen(true)} style={{ cursor: 'pointer' }}>
          <div className="city-bar__half city-bar__half--def">
            <div className="city-bar__fill" style={{ width: defPct + '%' }} />
            <span className="city-bar__label">🛡 DEF {cityDefense} ({t('topbar.defLabel', { pct: damageReduction })})</span>
          </div>
          <div className="city-bar__half city-bar__half--hp">
            <div className="city-bar__fill" style={{ width: hpPct + '%' }} />
            <span className="city-bar__label">
              ❤️ {formatNumber(cityCurrentHp)}/{formatNumber(cityMaxHp)}
              {damaged && damagePenalty > 0 && !isRepairing && (
                <span className="city-bar__penalty"> ⚠️ −{damagePenalty}%</span>
              )}
              {isRepairing && repairRemaining > 0 && (
                <span className="city-bar__repairing"> 🔧 {Math.floor(repairRemaining / 60)}:{String(repairRemaining % 60).padStart(2, '0')}</span>
              )}
              {isRepairing && onRepairBoost && (
                <button className="city-bar__repair" onClick={(e) => {
                  e.stopPropagation();
                  const boostCost = +(Math.max(1, Math.ceil(repairRemaining / 3600)) / 100).toFixed(2);
                  setTonConfirm({ title: t('tonConfirm.boostTitle'), desc: `🔧 ${t('city.repair')}`, cost: boostCost, action: onRepairBoost });
                }}>⚡</button>
              )}
              {damaged && !isRepairing && onRepair && (
                <button className="city-bar__repair" onClick={(e) => { e.stopPropagation(); setCityStatsOpen(true); }}>🔧</button>
              )}
            </span>
          </div>
        </div>
      )}

      <header className="top-bar">
        <div className="top-bar__left">
          <div className="top-bar__avatar-btn" onClick={() => setProfileOpen(true)}>
            {(avatarUrl || tg.photoUrl) ? (
              (eliteFrame || shieldFrame) ? (
                <span className={`elite-frame${shieldFrame && !eliteFrame ? ' elite-frame--silver' : ''}`}><img src={avatarUrl || tg.photoUrl} className="top-bar__tg-avatar" alt="" /></span>
              ) : (
                <img src={avatarUrl || tg.photoUrl} className="top-bar__tg-avatar" alt="" />
              )
            ) : (
              <div className="top-bar__tg-avatar top-bar__tg-avatar--placeholder">👤</div>
            )}
            {armyPower > 0 && <span className="top-bar__power" title={(t('topbar.armyPowerTip') || 'Army power') + (armyPowerBreakdown ? `: ${formatNumber(armyPowerBreakdown.base || 0)} + ${formatNumber(armyPowerBreakdown.fromResearch || 0)} + ${formatNumber(armyPowerBreakdown.fromHeroes || 0)} + ${formatNumber(armyPowerBreakdown.fromClan || 0)}` : '')} onClick={() => setArmyOpen((v) => !v)}>⚡{formatNumber(armyPower)} <small style={{ opacity: .7, fontSize: '9px', fontWeight: 700 }}>{t('topbar.armyShort') || 'army'}</small></span>}
          </div>
        </div>

        <div className="top-bar__army" title={t('topbar.army')} onClick={() => setArmyOpen((v) => !v)}>
          <span className="top-bar__army-icon">⚔️</span>
          <span className="top-bar__army-count">{formatNumber(totalTroops)}</span>
        </div>

        <div className="top-bar__rankings" title={t('rankings.title')} onClick={onOpenRankings}>
          <span className="top-bar__rankings-icon">🏆</span>
        </div>

        <div className="top-bar__center">
          {totalPopulation != null && (
            <span className="top-bar__pop" title={t('topbar.workers')} onClick={() => setWorkersOpen(true)} style={{ cursor: 'pointer' }}>
              <UiIcon id="stat_population" size={13} /> {totalPopulation}/{maxPopulation || 0}
            </span>
          )}
          <span className="top-bar__ton-icon"><UiIcon id="currency_ton" size={14} /></span>
          <span className="top-bar__tons" title={t('topbar.wallet')} onClick={() => setWalletPopupOpen(true)} style={{ cursor: 'pointer' }}>{withdrawTons.toFixed(1)} GRAM</span>
        </div>

        <div className="top-bar__wallet">
          {!connected ? (
            <button className="top-bar__wallet-btn" title={t('topbar.wallet')} onClick={() => (window.__cvExplicitConnectAt = Date.now(), tonConnectUI.openModal())}>
              {t('topbar.wallet')}
            </button>
          ) : (
            <div className="top-bar__wallet-info" title={t('topbar.wallet')} onClick={() => setWalletPopupOpen(true)} style={{ cursor: 'pointer' }}>
              {walletImage ? (
                <img src={walletImage} alt="" className="top-bar__wallet-avatar" />
              ) : (
                <span className="top-bar__wallet-avatar top-bar__wallet-avatar--default">💎</span>
              )}
              <div className="top-bar__wallet-details">
                <span className="top-bar__wallet-addr">{shortAddr(friendlyAddr)}</span>
                <span className="top-bar__wallet-bal">
                  {walletBalance !== null ? `${walletBalance} GRAM` : '...'}
                </span>
              </div>
            </div>
          )}
        </div>
      </header>

      {walletPopupOpen && (
        <div className="wallet-popup-overlay" onClick={() => setWalletPopupOpen(false)}>
          <div className="wallet-popup" onClick={e => e.stopPropagation()}>
            <button className="wallet-popup__close" onClick={() => setWalletPopupOpen(false)}>✕</button>
            <div className="wallet-popup__header">
              <div className="wallet-popup__title">{t('topbar.wallet')}</div>
              <div className="wallet-popup__balances">
                <div className="wallet-popup__bal">
                  <span className="wallet-popup__bal-label">{t('topbar.gameBalance')}</span>
                  <span className="wallet-popup__bal-value">{withdrawTons.toFixed(2)} GRAM</span>
                </div>
                {compPool > 0 && (
                  <div className="wallet-popup__bal">
                    <span className="wallet-popup__bal-label">💎 {t('tbx.compensationPool')}</span>
                    <span className="wallet-popup__bal-value" style={{ color: '#6fdc96' }}>{compPool.toFixed(2)} GRAM</span>
                  </div>
                )}
                {connected && walletBalance !== null && (
                  <div className="wallet-popup__bal">
                    <span className="wallet-popup__bal-label">{t('topbar.wallet')}</span>
                    <span className="wallet-popup__bal-value wallet-popup__bal-value--wallet">{walletBalance} GRAM</span>
                  </div>
                )}
              </div>
            </div>

            {financeStats && (
              <div className="wallet-popup__section" style={{ borderBottom: '1px solid rgba(255,255,255,0.08)', paddingBottom: 10, marginBottom: 6 }}>
                <div className="wallet-popup__section-title">{t('topbar.financeTitle')}</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '4px 8px', fontSize: 12, lineHeight: '20px' }}>
                  <span style={{ color: 'rgba(255,255,255,0.55)' }}>{t('topbar.finDeposited')}</span>
                  <span style={{ textAlign: 'right', color: '#4ecdc4', fontWeight: 600 }}>+{financeStats.totalDeposited.toFixed(2)} GRAM</span>

                  {financeStats.totalPacks > 0 && <>
                    <span style={{ color: 'rgba(255,255,255,0.55)' }}>{t('topbar.finPacks')}</span>
                    <span style={{ textAlign: 'right', color: '#4ecdc4', fontWeight: 600 }}>+{financeStats.totalPacks.toFixed(2)} GRAM</span>
                  </>}

                  {financeStats.totalReferralBonus > 0 && <>
                    <span style={{ color: 'rgba(255,255,255,0.55)' }}>{t('topbar.finReferral')}</span>
                    <span style={{ textAlign: 'right', color: '#4ecdc4', fontWeight: 600 }}>+{financeStats.totalReferralBonus.toFixed(2)} GRAM</span>
                  </>}

                  <span style={{ color: 'rgba(255,255,255,0.75)', fontWeight: 600, borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 4, marginTop: 2 }}>{t('topbar.finTotalIn')}</span>
                  <span style={{ textAlign: 'right', color: '#4ecdc4', fontWeight: 700, borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 4, marginTop: 2 }}>{financeStats.totalIn.toFixed(2)} GRAM</span>

                  <span style={{ color: 'rgba(255,255,255,0.55)', marginTop: 4 }}>{t('topbar.finWithdrawn')}</span>
                  <span style={{ textAlign: 'right', color: '#ff6b6b', fontWeight: 600, marginTop: 4 }}>−{financeStats.totalWithdrawn.toFixed(2)} GRAM</span>

                  {financeStats.totalPendingWithdraw > 0 && <>
                    <span style={{ color: 'rgba(255,255,255,0.55)' }}>{t('topbar.finPending')}</span>
                    <span style={{ textAlign: 'right', color: '#ffa726', fontWeight: 600 }}>⏳ {financeStats.totalPendingWithdraw.toFixed(2)} GRAM</span>
                  </>}

                  {financeStats.totalSpentInGame > 0 && <>
                    <span style={{ color: 'rgba(255,255,255,0.55)' }}>{t('topbar.finSpent')}</span>
                    <span style={{ textAlign: 'right', color: '#ff6b6b', fontWeight: 600 }}>−{financeStats.totalSpentInGame.toFixed(2)} GRAM</span>
                  </>}

                  <span style={{ color: 'rgba(255,255,255,0.75)', fontWeight: 600, borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 4, marginTop: 2 }}>{t('topbar.finBalance')}</span>
                  <span style={{ textAlign: 'right', color: '#fff', fontWeight: 700, borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 4, marginTop: 2 }}>{financeStats.gameBalance.toFixed(2)} GRAM</span>
                </div>
                <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.35)', textAlign: 'center', marginTop: 6 }}>🔗 {t('topbar.finVerified')}</div>
              </div>
            )}

            {!connected ? (
              <div className="wallet-popup__connect">
                <p className="wallet-popup__hint">{t('topbar.connectHint')}</p>
                <button className="wallet-popup__btn wallet-popup__btn--connect" onClick={() => { (window.__cvExplicitConnectAt = Date.now(), tonConnectUI.openModal()); setWalletPopupOpen(false); }}>
                  {t('topbar.connectWallet')}
                </button>
              </div>
            ) : (
              <>
                <div className="wallet-popup__section">
                  <div className="wallet-popup__section-title">{t('topbar.deposit')}</div>
                  <div className="wallet-popup__quick">
                    {[0.5, 1, 5, 10, 50].map(v => (
                      <button key={v} className={`wallet-popup__quick-btn ${depositAmount === String(v) ? 'wallet-popup__quick-btn--active' : ''}`} onClick={() => setDepositAmount(String(v))}>
                        {v}
                      </button>
                    ))}
                  </div>
                  <div className="wallet-popup__row">
                    <input
                      className="wallet-popup__input"
                      type="number"
                      inputMode="decimal"
                      min="0.1"
                      step="0.1"
                      placeholder={t('topbar.amountPlaceholder')}
                      value={depositAmount}
                      onChange={e => setDepositAmount(e.target.value)}
                    />
                    <button
                      className="wallet-popup__btn wallet-popup__btn--deposit"
                      disabled={!depositAmount || parseFloat(depositAmount) < 0.1 || depositStatus === 'sending'}
                      onClick={handleDeposit}
                    >
                      {depositStatus === 'sending' ? '⏳' : depositStatus === 'pending' ? t('topbar.depositWait') : t('topbar.depositBtn')}
                    </button>
                  </div>
                  {depositStatus === 'pending' && <p className="wallet-popup__status wallet-popup__status--ok">{t('topbar.depositPending')}</p>}
                  {depositStatus === 'error' && <p className="wallet-popup__status wallet-popup__status--err">{t('topbar.depositError')}</p>}
                  <p className="wallet-popup__terms">
                    {t('tos.accept')}{' '}
                    <a href={t('tos.link')} target="_blank" rel="noopener noreferrer">{t('tos.title')}</a>
                  </p>
                </div>

                <div className="wallet-popup__section">
                  <div className="wallet-popup__section-title">{t('topbar.withdrawBtn')}</div>
                  <div className="wallet-popup__row">
                    <input
                      className="wallet-popup__input"
                      type="number"
                      inputMode="decimal"
                      min="1"
                      step="0.1"
                      placeholder={t('topbar.withdrawPlaceholder')}
                      value={withdrawAmount}
                      onChange={e => setWithdrawAmount(e.target.value)}
                    />
                    <button
                      className="wallet-popup__btn wallet-popup__btn--withdraw"
                      disabled={!withdrawAmount || parseFloat(withdrawAmount) < 1 || parseFloat(withdrawAmount) > withdrawTons || withdrawStatus === 'sending'}
                      onClick={handleWithdraw}
                    >
                      {withdrawStatus === 'sending' ? '⏳' : t('topbar.withdrawBtn')}
                    </button>
                  </div>
                  <CrownPayoutHint amount={withdrawAmount} />
                  {withdrawStatus === 'completed' && <p className="wallet-popup__status wallet-popup__status--ok">{t('topbar.withdrawDone')}</p>}
                  {withdrawStatus === 'pending' && <p className="wallet-popup__status wallet-popup__status--ok">{t('topbar.withdrawPending')}</p>}
                  {withdrawStatus && withdrawStatus.startsWith('error') && <p className="wallet-popup__status wallet-popup__status--err">{withdrawStatus.replace('error: ', '')}</p>}
                </div>

                {xferCfg?.enabled && (
                  <div className="wallet-popup__section">
                    <div className="wallet-popup__section-title">{trx('🔄 Transfer to Basilisk')}</div>
                    <div className="wallet-popup__row">
                      <input className="wallet-popup__input" type="number" inputMode="decimal" min={xferCfg.min} step="0.1"
                        placeholder={`${xferCfg.min}\u2013${xferCfg.max} GRAM`} value={xferAmount} onChange={e => setXferAmount(e.target.value)} />
                      <button className="wallet-popup__btn wallet-popup__btn--withdraw"
                        disabled={!xferAmount || parseFloat(xferAmount) < xferCfg.min || parseFloat(xferAmount) > xferCfg.max || parseFloat(xferAmount) > withdrawTons || xferStatus === 'sending'}
                        onClick={handleXfer}>
                        {xferStatus === 'sending' ? '⏳' : 'Transfer'}
                      </button>
                    </div>
                    {parseFloat(xferAmount) > 0 && (
                      <p className="wallet-popup__terms">{trx('Fee {0}% · Basilisk gets {1} GRAM', [Math.round((xferCfg.feePct || 0.01) * 100), (parseFloat(xferAmount) * (1 - (xferCfg.feePct || 0.01))).toFixed(3)])}</p>
                    )}
                    {parseFloat(xferAmount) > withdrawTons && (
                      <p className="wallet-popup__status wallet-popup__status--err">{trx('⚠️ Not enough GRAM — your balance is {0} GRAM', [(withdrawTons).toFixed(2)])}</p>
                    )}
                    {xferStatus === 'completed' && <p className="wallet-popup__status wallet-popup__status--ok">{trx('Sent to Basilisk ✅')}</p>}
                    {xferStatus === 'pending' && <p className="wallet-popup__status wallet-popup__status--ok">{trx('Processing…')}</p>}
                    {xferStatus && xferStatus.startsWith('error') && <p className="wallet-popup__status wallet-popup__status--err">{xferStatus.replace('error: ', '')}</p>}
                  </div>
                )}

                <button className="wallet-popup__disconnect" onClick={() => { tonConnectUI.disconnect(); setWalletPopupOpen(false); }}>
                  {t('topbar.disconnect')}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {armyOpen && (
        <div className="army-overlay" onClick={() => setArmyOpen(false)}>
          <div className="army-panel" onClick={(e) => e.stopPropagation()}>
            <button className="army-panel__close" onClick={() => setArmyOpen(false)}>✕</button>
            <h3 className="army-panel__title">{t('topbar.army')}</h3>
            <div className="army-panel__list">
              {['infantry', 'archers', 'cavalry', 'catapults'].map((type) => {
                const cfg = troopConfig?.[type];
                const count = troops?.[type] || 0;
                if (!cfg) return null;
                const stats = cfg.stats || {};
                return (
                  <div key={type} className="army-panel__row">
                    <span className="army-panel__row-icon">{cfg.icon?.startsWith('/') ? <GameIcon icon={cfg.icon} size={22} /> : cfg.icon}</span>
                    <span className="army-panel__row-name">{tTroopName(type, t)}</span>
                    <span className="army-panel__row-count">{count}</span>
                    <div className="army-panel__row-stats">
                      <span>⚔️ {stats.atk}</span>
                      <span>❤️ {stats.hp}</span>
                      <span>🛡️ {stats.def}</span>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="army-panel__total">
              {t('topbar.totalArmy')} <b>{totalTroops}</b> | {t('topbar.power')} <b>{formatNumber(armyPower)}</b>
            </div>

            {armyPowerBreakdown && armyPowerBreakdown.total > 0 && (
              (() => {
                const b = armyPowerBreakdown;
                const pct = (v) => b.total > 0 ? Math.round((v / b.total) * 100) : 0;
                const rows = [
                  { key: 'base',     label: t('topbar.powerBase')     || 'Base troops',          val: b.base,         color: '#888',    tip: t('topbar.powerTipBase') },
                  { key: 'research', label: t('topbar.powerResearch') || 'Research',             val: b.fromResearch, color: '#4ae8e0', tip: t('topbar.powerTipResearch') },
                  { key: 'heroes',   label: t('topbar.powerHeroes')   || 'Heroes + artifacts',   val: b.fromHeroes,   color: '#e8c44a', tip: t('topbar.powerTipHeroes') },
                  { key: 'clan',     label: t('topbar.powerClan')     || 'Clan bonus',           val: b.fromClan,     color: '#a4c7ff', tip: t('topbar.powerTipClan') },
                ].filter(r => r.val > 0);
                if (rows.length <= 1) return null;
                return (
                  <div className="army-power-breakdown">
                    <div className="army-power-breakdown__title">
                      {t('topbar.powerBreakdownTitle') || 'Power breakdown'}
                    </div>
                    <div className="army-power-breakdown__bar">
                      {rows.map(r => (
                        <div
                          key={r.key}
                          className="army-power-breakdown__bar-seg"
                          style={{ width: `${pct(r.val)}%`, background: r.color }}
                          title={`${r.label}: +${formatNumber(r.val)} (${pct(r.val)}%)`}
                        />
                      ))}
                    </div>
                    <div className="army-power-breakdown__rows">
                      {rows.map(r => (
                        <div key={r.key} className="army-power-breakdown__row" title={r.tip || ''}>
                          <span className="army-power-breakdown__dot" style={{ background: r.color }} />
                          <span className="army-power-breakdown__label">{r.label}</span>
                          <span className="army-power-breakdown__val">+{formatNumber(r.val)}</span>
                          <span className="army-power-breakdown__pct">{pct(r.val)}%</span>
                        </div>
                      ))}
                    </div>
                    <div className="army-power-breakdown__hint">
                      {t('topbar.powerHint') || ''}
                    </div>
                  </div>
                );
              })()
            )}

            {rebalance?.upkeepPerHour && Object.values(rebalance.upkeepPerHour).some(v => v > 0) && (() => {
              const deployed = rebalance.deployedTroops;
              const penaltyPct = Math.round((rebalance.penaltyMultiplier ?? 1) * 100);
              const hasPenalty = penaltyPct > 0 && penaltyPct < 100;
              const rawTotal = rebalance.rawUpkeepPerHour || rebalance.upkeepPerHour;
              return (
              <div className="army-upkeep-block">
                <div className="army-upkeep-block__title">🍽️ {t('rebalance.armyUpkeep') || 'Army upkeep'}</div>
                <div className="army-upkeep-block__subtitle">{t('rebalance.upkeepDesc') || 'Troops consume resources every hour'}</div>

                {rebalance.upkeepRates && ['infantry', 'archers', 'cavalry', 'catapults'].map(type => {
                  const homeCount = troops?.[type] || 0;
                  const depCount = deployed?.[type] || 0;
                  const totalCount = homeCount + depCount;
                  if (totalCount <= 0) return null;
                  const rates = rebalance.upkeepRates[type];
                  if (!rates) return null;
                  const cfg = troopConfig?.[type];
                  return (
                    <div key={type} className="army-upkeep-block__row">
                      <span className="army-upkeep-block__unit">
                        {cfg?.icon?.startsWith('/') ? <GameIcon icon={cfg.icon} size={16} /> : cfg?.icon} {tTroopName(type, t)} ×{totalCount}
                        {depCount > 0 && <span style={{ fontSize: 10, color: '#7cb3ff', marginLeft: 3 }}>(🛡️{depCount})</span>}
                      </span>
                      <span className="army-upkeep-block__costs">
                        {Object.entries(rates).map(([res, rate]) => (
                          <span key={res} className="army-upkeep-block__cost">
                            <ResIcon res={res} size={13} /> -{formatNumber(Math.round(totalCount * rate))}
                          </span>
                        ))}
                      </span>
                    </div>
                  );
                })}

                <div className="army-upkeep-block__total-row">
                  <span className="army-upkeep-block__total-label">{t('rebalance.baseUpkeep') || 'Base upkeep'}:</span>
                  <span className="army-upkeep-block__costs">
                    {['food', 'gold', 'wood', 'ore'].map(res => {
                      const val = rawTotal[res];
                      if (!val || val <= 0) return null;
                      return (
                        <span key={res} className="army-upkeep-block__cost army-upkeep-block__cost--total">
                          <ResIcon res={res} size={13} /> -{formatNumber(Math.round(val))}
                        </span>
                      );
                    })}
                  </span>
                </div>

                {hasPenalty && (
                  <div className="army-upkeep-block__penalty-row">
                    <span style={{ fontSize: 11, color: '#86efac' }}>
                      ⏳ {t('rebalance.graceReduction') || 'Grace period'}: ×{(rebalance.penaltyMultiplier ?? 1).toFixed(2)}
                    </span>
                    <span className="army-upkeep-block__costs">
                      {['food', 'gold', 'wood', 'ore'].map(res => {
                        const val = rebalance.upkeepPerHour[res];
                        if (!val || val <= 0) return null;
                        return (
                          <span key={res} className="army-upkeep-block__cost" style={{ color: '#86efac' }}>
                            <ResIcon res={res} size={13} /> -{formatNumber(Math.round(val))}
                          </span>
                        );
                      })}
                    </span>
                  </div>
                )}

                {!hasPenalty && (
                  <div className="army-upkeep-block__total-row">
                    <span className="army-upkeep-block__total-label">{t('rebalance.totalPerHour') || 'Total per hour'}:</span>
                    <span className="army-upkeep-block__costs">
                      {['food', 'gold', 'wood', 'ore'].map(res => {
                        const val = rebalance.upkeepPerHour[res];
                        if (!val || val <= 0) return null;
                        return (
                          <span key={res} className="army-upkeep-block__cost army-upkeep-block__cost--total">
                            <ResIcon res={res} size={13} /> -{formatNumber(Math.round(val))}
                          </span>
                        );
                      })}
                    </span>
                  </div>
                )}

                {rebalance.garrisonInfo && (
                  <div className="army-upkeep-block__garrison">
                    🏰 {t('rebalance.garrison') || 'Garrison'}: {rebalance.garrisonInfo.current}/{rebalance.garrisonInfo.required}
                    {(rebalance.garrisonInfo.effectiveMultiplier ?? rebalance.garrisonInfo.multiplier) < 0.99 && (
                      <span className="army-upkeep-block__garrison-warn"> — {t('rebalance.garrisonLow') || 'production reduced'} ({Math.round((rebalance.garrisonInfo.effectiveMultiplier ?? rebalance.garrisonInfo.multiplier) * 100)}%)</span>
                    )}
                  </div>
                )}
              </div>
              );
            })()}
          </div>
        </div>
      )}

      {cityStatsOpen && (
        <CityStatsDetail
          buildings={buildings}
          cityCurrentHp={cityCurrentHp}
          cityMaxHp={cityMaxHp}
          cityDefense={cityDefense}
          damageReduction={damageReduction}
          damagePenalty={damagePenalty}
          repairCost={repairCost}
          repairing={repairing}
          repairRemaining={repairRemaining}
          onRepair={damaged && !isRepairing && onRepair ? onRepair : null}
          onRepairBoost={isRepairing && onRepairBoost ? onRepairBoost : null}
          onClose={() => setCityStatsOpen(false)}
          resources={resources}
          inventory={inventory}
          itemConfig={itemConfig}
          onUseOptimalBoost={onUseOptimalBoost}
          speedupTimeSec={speedupTimeSec}
          tons={tons}
        />
      )}

      {workersOpen && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 99998,
          background: 'rgba(0,0,0,0.7)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }} onClick={() => setWorkersOpen(false)}>
          <div style={{
            background: '#0d0d1a', borderRadius: 14,
            border: '1px solid #333355',
            width: '90%', maxWidth: 360, maxHeight: '70vh',
            overflow: 'hidden', display: 'flex', flexDirection: 'column',
          }} onClick={e => e.stopPropagation()}>
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '12px 16px', borderBottom: '1px solid #333355',
            }}>
              <span style={{ fontSize: 16, fontWeight: 700, color: '#e8e8f0' }}>{t('topbar.workers')}</span>
              <button onClick={() => setWorkersOpen(false)} style={{ background: 'none', border: 'none', color: '#8888aa', fontSize: 20, cursor: 'pointer' }}>✕</button>
            </div>

            <div style={{ overflowY: 'auto', padding: '8px 12px', flex: 1, WebkitOverflowScrolling: 'touch' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginBottom: 12 }}>
                <div style={{ background: '#1a1a2e', borderRadius: 10, border: '1px solid #333355', padding: '8px 10px', textAlign: 'center' }}>
                  <div style={{ fontSize: 18, fontWeight: 800, color: '#e8e8f0' }}>{totalPopulation || 0}</div>
                  <div style={{ fontSize: 10, color: '#8888aa' }}>{t('topbar.popTotal')}</div>
                </div>
                <div style={{ background: '#1a1a2e', borderRadius: 10, border: '1px solid #333355', padding: '8px 10px', textAlign: 'center' }}>
                  <div style={{ fontSize: 18, fontWeight: 800, color: '#cc5555' }}>{usedWorkers || 0}</div>
                  <div style={{ fontSize: 10, color: '#8888aa' }}>{t('topbar.popBusy')}</div>
                </div>
                <div style={{ background: '#1a1a2e', borderRadius: 10, border: '1px solid #333355', padding: '8px 10px', textAlign: 'center' }}>
                  <div style={{ fontSize: 18, fontWeight: 800, color: '#5aad4a' }}>{availableWorkers || 0}</div>
                  <div style={{ fontSize: 10, color: '#8888aa' }}>{t('topbar.popFree')}</div>
                </div>
              </div>

              <div style={{ fontSize: 12, fontWeight: 700, color: '#e8e8f0', marginBottom: 6 }}>{t('topbar.popSources')}</div>
              {(() => {
                const popBuildings = (buildings || []).filter(b => b.type === 'hut' || b.type === 'townhall');
                if (popBuildings.length === 0) return null;
                return (
                  <div style={{ marginBottom: 10 }}>
                    {popBuildings.map((b, i) => (
                      <div key={i} style={{
                        display: 'flex', alignItems: 'center', gap: 8,
                        padding: '4px 10px', marginBottom: 3,
                        background: '#1a1a2e', borderRadius: 8,
                        border: '1px solid #222244', fontSize: 12,
                      }}>
                        {typeof GameIcon === 'function' ? <GameIcon icon={b.icon} size={22} /> : <span style={{ fontSize: 16 }}>{b.icon || '🏠'}</span>}
                        <span style={{ color: '#e8e8f0', flex: 1 }}>
                          {b.type === 'townhall' ? t('bld.townhall') : t('bld.hut')} {t('common.level')}{b.level}
                        </span>
                        <span style={{ color: '#5aad4a', fontWeight: 600 }}>
                          {b.population || 0}/{b.maxPopulation || 0}
                        </span>
                      </div>
                    ))}
                    <div style={{ fontSize: 11, color: '#8888aa', marginTop: 4, textAlign: 'right' }}>
                      {t('topbar.popTotal')}: {totalPopulation || 0} / {maxPopulation || 0} ({t('common.max')})
                    </div>
                  </div>
                );
              })()}

              <div style={{ fontSize: 12, fontWeight: 700, color: '#e8e8f0', marginBottom: 6 }}>{t('topbar.workerDistrib')}</div>

              {(!workerDetails || workerDetails.length === 0) && (
                <div style={{ textAlign: 'center', padding: 16, color: '#8888aa', fontSize: 13 }}>
                  {t('topbar.noWorkers')}
                </div>
              )}

              {(workerDetails || []).some(w => w.starter) && (
                <div style={{ fontSize: 11, lineHeight: 1.4, color: '#8888aa', marginBottom: 8 }}>{t('res.starterNote')}</div>
              )}

              {(workerDetails || []).map((w, i) => {
                const resNames = { food: t('res.food'), wood: t('res.wood'), ore: t('res.ore') };
                return (
                  <div key={i} style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '8px 10px', marginBottom: 6,
                    background: '#1a1a2e', borderRadius: 10,
                    border: '1px solid #333355',
                  }}>
                    {typeof GameIcon === 'function' ? <GameIcon icon={w.icon} size={28} /> : <span style={{ fontSize: 20 }}>{w.icon || '🏭'}</span>}
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: '#e8e8f0' }}>
                        {tBuildingName(w.buildingType, { name: w.buildingName }, t)}
                        <span style={{ fontSize: 11, color: '#8888aa', marginLeft: 4 }}>{t('common.level')} {w.level}</span>
                      </div>
                      <div style={{ fontSize: 11, color: '#8888aa' }}>
                        👷 {w.workers}/{w.capacity} {t('topbar.workerCount')} → {resNames[w.resource] || w.resource}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      {w.starter ? (
                        <div style={{ fontSize: 14, fontWeight: 700, color: '#8888aa' }}>—</div>
                      ) : (<>
                        <div style={{ fontSize: 14, fontWeight: 700, color: '#5aad4a' }}>+{formatNumber(w.productionPerMin)}{t('res.perMin')}</div>
                        <div style={{ fontSize: 10, color: '#8888aa' }}>+{formatNumber(+(w.productionPerMin * 60).toFixed(1))}{t('res.perHour')}</div>
                      </>)}
                    </div>
                  </div>
                );
              })}

              <div style={{ fontSize: 11, color: '#8888aa', marginTop: 8, padding: '4px 0' }}>
                {t('topbar.popHint')}
              </div>
            </div>
          </div>
        </div>
      )}

      {profileOpen && (
        <div className="profile-overlay" onClick={() => setProfileOpen(false)}>
          <div className="profile-panel" onClick={(e) => e.stopPropagation()}>
            <button className="profile-panel__close" onClick={() => setProfileOpen(false)}>✕</button>

            <div className="profile-panel__avatar-wrap">
              <label className="profile-panel__avatar-label">
                {(avatarUrl || tg.photoUrl) ? (
                  (eliteFrame || shieldFrame) ? (
                    <span className={`elite-frame${shieldFrame && !eliteFrame ? ' elite-frame--silver' : ''}`}>
                      <img src={avatarUrl || tg.photoUrl} className="profile-panel__avatar" alt="" />
                    </span>
                  ) : (
                    <img src={avatarUrl || tg.photoUrl} className="profile-panel__avatar" alt="" />
                  )
                ) : (
                  <div className="profile-panel__avatar profile-panel__avatar--placeholder">👤</div>
                )}
                <span className="profile-panel__avatar-edit">{avatarUploading ? '⏳' : '📷'}</span>
                <input type="file" accept="image/*" hidden onChange={handleAvatarChange} disabled={avatarUploading} />
              </label>
            </div>

            {!editingName ? (
              <div className="profile-panel__name-row">
                <h3 className="profile-panel__name">{displayName ? displayName : tg.username ? `@${tg.username}` : username || t('topbar.traveler')}</h3>
                <button className="profile-panel__name-edit-btn" onClick={() => { setNameInput(displayName || tg.username || username || ''); setEditingName(true); setNameStatus(null); }}>✏️</button>
              </div>
            ) : (
              <div className="profile-panel__name-edit">
                <input
                  className="profile-panel__name-input"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  maxLength={12}
                  placeholder={t('topbar.yourName')}
                  autoFocus
                />
                <div className="profile-panel__name-edit-actions">
                  <button className="profile-panel__name-save" disabled={nameStatus === 'saving'} onClick={handleSaveName}>
                    {nameStatus === 'saving' ? '⏳' : t('topbar.saveName')}
                  </button>
                  <button className="profile-panel__name-cancel" onClick={() => { setEditingName(false); setNameStatus(null); }}>{t('common.cancel')}</button>
                </div>
                <p className="profile-panel__name-hint">
                  {(nameChanges || 0) === 0 ? t('topbar.firstFree') : t('topbar.namePrice')}
                </p>
                {nameStatus && nameStatus !== 'saving' && (
                  <p className="profile-panel__status profile-panel__status--err">{nameStatus}</p>
                )}
              </div>
            )}

            <div className="profile-panel__game-balance">
              <span className="profile-panel__game-balance-label">{t('topbar.gameBalance')}</span>
              <span className="profile-panel__game-balance-val">{(withdrawTons).toFixed(2)} GRAM</span>
            </div>

            {/* Power Rating */}
            {playerPower && (
              <div className="profile-panel__section">
                <div className="profile-panel__section-title">{t('topbar.playerPower')}</div>
                <div className="profile-panel__power-total">⚡ {formatNumber(playerPower.total)}</div>
                <p className="profile-panel__power-hint">{t('topbar.powerRatingHint')}</p>
                <div className="profile-panel__power-breakdown">
                  {[
                    { key: 'army', label: t('topbar.pwrArmy'), formula: 'qty × (atk+def+hp)' },
                    { key: 'fortress', label: t('topbar.pwrFortress'), formula: t('tbx.formulaFortress') },
                  ].filter(({ key }) => key !== 'garrison' && (playerPower.breakdown?.[key] || 0) >= 0).map(({ key, label, formula }) => {
                    const val = playerPower.breakdown?.[key] || 0;
                    const base = (playerPower.breakdown?.army || 0) + (playerPower.breakdown?.fortress || 0);   // доли: армия vs крепость (крепость не в сумме)
                    const pct = base > 0 ? Math.round(val / base * 100) : 0;
                    return (
                      <div key={key} className="profile-panel__power-row">
                        <span className="profile-panel__power-label">{label}</span>
                        <span className="profile-panel__power-val">{formatNumber(val)}</span>
                        <span className="profile-panel__power-pct">{pct}%</span>
                        <div className="profile-panel__power-bar">
                          <div className="profile-panel__power-bar-fill" style={{ width: pct + '%' }} />
                        </div>
                        <span className="profile-panel__power-formula">{formula}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Production Multipliers */}
            {(() => {
              const hasBonusPct = productionBonusPct && Object.values(productionBonusPct).some(v => v > 0);
              const hasBoosts = productionBoost || permanentProductionBoost || damagePenalty > 0 || hasBonusPct;
              let netMult = 1;
              if (permanentProductionBoost?.multiplier > 1) netMult *= permanentProductionBoost.multiplier;
              if (productionBoost?.multiplier > 1) netMult *= productionBoost.multiplier;
              if (damagePenalty > 0) netMult *= (1 - damagePenalty / 100);
              const resEmoji = { gold: '🪙', food: '🍖', wood: '🪵', ore: '⛏️' };
              return (
                <div className="profile-panel__section">
                  <div className="profile-panel__section-title">{t('boost.profileTitle')}</div>
                  {!hasBoosts ? (
                    <p className="profile-panel__hint">{t('boost.noBoosts')}</p>
                  ) : (
                    <div className="profile-panel__boosts">
                      {hasBonusPct && <ProfileBonusBreakdown productionBonusPct={productionBonusPct} productionBonusBreakdown={productionBonusBreakdown} resEmoji={resEmoji} t={t} />}
                      {permanentProductionBoost && (
                        <div className="profile-panel__boost-row" style={{ borderColor: '#e8c44a' }}>
                          <span className="profile-panel__boost-icon">⭐</span>
                          <div className="profile-panel__boost-info">
                            <div className="profile-panel__boost-name">{t('boost.earlyMinter')}</div>
                            <div className="profile-panel__boost-desc">{t('boost.earlyMinterDesc')}</div>
                          </div>
                          <span className="profile-panel__boost-val" style={{ color: '#e8c44a' }}>×{permanentProductionBoost.multiplier}</span>
                        </div>
                      )}
                      {productionBoost && (
                        <div className="profile-panel__boost-row" style={{ borderColor: '#5aad4a' }}>
                          <span className="profile-panel__boost-icon">🚀</span>
                          <div className="profile-panel__boost-info">
                            <div className="profile-panel__boost-name">{t('boost.vipProd')}</div>
                            <div className="profile-panel__boost-desc">⏳ {(() => {
                              const sec = productionBoost.remainingSec || 0;
                              const d = Math.floor(sec / 86400);
                              const h = Math.floor((sec % 86400) / 3600);
                              const du = t('common.day');
                              const hu = t('common.hour');
                              const mu = t('common.min');
                              return d > 0 ? `${d}${du} ${h}${hu}` : `${h}${hu} ${Math.floor((sec % 3600) / 60)}${mu}`;
                            })()}</div>
                          </div>
                          <span className="profile-panel__boost-val" style={{ color: '#5aad4a' }}>×{productionBoost.multiplier}</span>
                        </div>
                      )}
                      {damagePenalty > 0 && (
                        <div className="profile-panel__boost-row" style={{ borderColor: '#cc4444' }}>
                          <span className="profile-panel__boost-icon">💔</span>
                          <div className="profile-panel__boost-info">
                            <div className="profile-panel__boost-name">{t('boost.damagePenalty')}</div>
                            <div className="profile-panel__boost-desc">{t('boost.damagePenaltyDesc')}</div>
                          </div>
                          <span className="profile-panel__boost-val" style={{ color: '#cc4444' }}>−{damagePenalty}%</span>
                        </div>
                      )}
                      <div className="profile-panel__boost-total">
                        <span>{t('boost.netMultiplier')}:</span>
                        <span style={{ color: netMult >= 1 ? '#5aad4a' : '#cc4444', fontWeight: 800 }}>×{netMult.toFixed(2)}</span>
                      </div>
                      {productionPerMinute && (
                        <div className="profile-panel__boost-rates">
                          {['gold', 'food', 'wood', 'ore'].map(res => {
                            const val = productionPerMinute[res] || 0;
                            if (val <= 0) return null;
                            return (
                              <span key={res} className="profile-panel__boost-rate">
                                {resEmoji[res]}
                                +{formatNumber(+(val * 60).toFixed(1))}{t('res.perHour')}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Wallet */}
            <div className="profile-panel__section">
              <div className="profile-panel__section-title">{t('topbar.tonWallet')}</div>
              {connected ? (
                <div className="profile-panel__wallet-block">
                  <span className="profile-panel__wallet-addr">{shortAddr(friendlyAddr)}</span>
                  <span className="profile-panel__wallet-bal">
                    {walletBalance !== null ? `${walletBalance} GRAM` : '...'}
                  </span>
                  <button className="profile-panel__disconnect" onClick={() => tonConnectUI.disconnect()}>
                    {t('topbar.disconnect')}
                  </button>
                </div>
              ) : (
                <button className="profile-panel__connect-btn" onClick={() => (window.__cvExplicitConnectAt = Date.now(), tonConnectUI.openModal())}>
                  {t('topbar.connectWallet')}
                </button>
              )}
            </div>

            {/* Deposit */}
            {connected && gameWalletAddr && (
              <div className="profile-panel__section">
                <div className="profile-panel__section-title">{t('topbar.deposit')}</div>
                <div className="profile-panel__deposit-quick">
                  {[0.5, 1, 5, 10, 50].map((v) => (
                    <button key={v} className={`profile-panel__dep-btn ${depositAmount === String(v) ? 'profile-panel__dep-btn--active' : ''}`} onClick={() => setDepositAmount(String(v))}>
                      {v}
                    </button>
                  ))}
                </div>
                <div className="profile-panel__deposit-row">
                  <input
                    className="profile-panel__dep-input"
                    type="number"
                    inputMode="decimal"
                    min="0.1"
                    step="0.1"
                    placeholder={t('topbar.amountPlaceholder')}
                    value={depositAmount}
                    onChange={(e) => setDepositAmount(e.target.value)}
                  />
                  <button
                    className="profile-panel__dep-send"
                    disabled={!depositAmount || parseFloat(depositAmount) < 0.1 || depositStatus === 'sending'}
                    onClick={handleDeposit}
                  >
                    {depositStatus === 'sending' ? '⏳' : depositStatus === 'pending' ? t('topbar.depositWait') : t('topbar.depositBtn')}
                  </button>
                </div>
                {depositStatus === 'pending' && (
                  <p className="profile-panel__status profile-panel__status--ok">{t('topbar.depositPending')}</p>
                )}
                {depositStatus === 'error' && (
                  <p className="profile-panel__status profile-panel__status--err">{t('topbar.depositError')}</p>
                )}
                <p className="wallet-popup__terms">
                  {t('tos.accept')}{' '}
                  <a href={t('tos.link')} target="_blank" rel="noopener noreferrer">{t('tos.title')}</a>
                </p>
              </div>
            )}

            {/* Withdraw */}
            {!connected && !connectionRestored && (
              <div className="profile-panel__section">
                <div className="profile-panel__section-title">{t('topbar.withdraw')}</div>
                <p className="profile-panel__hint">⏳ {t('topbar.walletLoading') || 'Loading wallet...'}</p>
              </div>
            )}
            {connected && (
              <div className="profile-panel__section">
                <div className="profile-panel__section-title">{t('topbar.withdraw')}</div>
                <div className="profile-panel__deposit-row">
                  <input
                    className="profile-panel__dep-input"
                    type="number"
                    inputMode="decimal"
                    min="1"
                    step="0.1"
                    placeholder={t('topbar.withdrawPlaceholder')}
                    value={withdrawAmount}
                    onChange={(e) => setWithdrawAmount(e.target.value)}
                  />
                  <button
                    className="profile-panel__dep-send profile-panel__dep-send--withdraw"
                    disabled={!withdrawAmount || parseFloat(withdrawAmount) < 1 || parseFloat(withdrawAmount) > withdrawTons || withdrawStatus === 'sending'}
                    onClick={handleWithdraw}
                  >
                    {withdrawStatus === 'sending' ? '⏳' : t('topbar.withdrawBtn')}
                  </button>
                </div>
                <CrownPayoutHint amount={withdrawAmount} />
                <p className="profile-panel__hint">{t('topbar.withdrawHint')}</p>
                {withdrawStatus === 'completed' && (
                  <p className="profile-panel__status profile-panel__status--ok">{t('topbar.withdrawDone')}</p>
                )}
                {withdrawStatus === 'pending' && (
                  <p className="profile-panel__status profile-panel__status--ok">{t('topbar.withdrawPending')}</p>
                )}
                {withdrawStatus && withdrawStatus.startsWith('error') && (
                  <p className="profile-panel__status profile-panel__status--err">{withdrawStatus.replace('error: ', '')}</p>
                )}
              </div>
            )}

            {/* Referral Withdraw */}
            {connected && (
              <div className="profile-panel__section">
                <div className="profile-panel__section-title" style={{ cursor: 'pointer' }} onClick={loadRefBalance}>
                  {t('topbar.refWithdraw')} {refBalance ? '▾' : '▸'}
                </div>
                {refBalance && (
                  <>
                    <div className="profile-panel__hint" style={{ marginBottom: 6 }}>
                      {t('topbar.refEarned')}: <b>{refBalance.referralTonEarned} GRAM</b> &nbsp;|&nbsp; {t('topbar.refAvailable')}: <b>{refBalance.referralWithdrawable} GRAM</b>
                    </div>
                    {refBalance.enabled && refBalance.referralWithdrawable > 0 && (
                      <>
                        <div className="profile-panel__deposit-row">
                          <input
                            className="profile-panel__dep-input"
                            type="number"
                            inputMode="decimal"
                            min={refBalance.minWithdraw || 1}
                            step="0.1"
                            placeholder={`${t('topbar.withdrawPlaceholder')} (${t('topbar.refLabel')})`}
                            value={refWithdrawAmount}
                            onChange={(e) => setRefWithdrawAmount(e.target.value)}
                          />
                          <button
                            className="profile-panel__dep-send profile-panel__dep-send--withdraw"
                            disabled={!refWithdrawAmount || parseFloat(refWithdrawAmount) < (refBalance.minWithdraw || 1) || parseFloat(refWithdrawAmount) > refBalance.referralWithdrawable || refWithdrawStatus === 'sending'}
                            onClick={handleRefWithdraw}
                          >
                            {refWithdrawStatus === 'sending' ? '⏳' : t('topbar.withdrawBtn')}
                          </button>
                        </div>
                        <CrownPayoutHint amount={refWithdrawAmount} type="referral" />
                        <p className="profile-panel__hint">{t('topbar.withdrawHint')}</p>
                      </>
                    )}
                    {!refBalance.enabled && (
                      <p className="profile-panel__hint">{t('topbar.refDisabled')}</p>
                    )}
                    {refWithdrawStatus === 'pending' && (
                      <p className="profile-panel__status profile-panel__status--ok">{t('topbar.withdrawPending')}</p>
                    )}
                    {refWithdrawStatus && refWithdrawStatus.startsWith('error') && (
                      <p className="profile-panel__status profile-panel__status--err">{refWithdrawStatus.replace('error: ', '')}</p>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Transaction history */}
            <div className="profile-panel__section">
              <div className="profile-panel__section-title" style={{ cursor: 'pointer' }} onClick={loadHistory}>
                {t('topbar.txHistory')} {historyOpen ? '▾' : '▸'}
              </div>
              {historyOpen && (
                <div className="profile-panel__history">
                  {txHistory.length === 0 && <p className="profile-panel__hint">{t('topbar.noTx')}</p>}
                  {txHistory.slice(0, 50).map((tx, i) => {
                    const isIncoming = ['deposit', 'pack_purchase', 'market_sell', 'referral_bonus', 'admin_credit', 'bank_withdrawal', 'bank_withdraw', 'fair_win', 'clan_receive', 'hydra_crown_refund', 'gift_in'].includes(tx.type);
                    const typeLabel = t('tx.' + tx.type) || tx.type;
                    // Currency of `amount`: explicit field on new entries; for legacy
                    // bank entries (before 2026-08-14) infer the resource from the note
                    // ("... (ore)", "7d ore matured"). Otherwise it's GRAM. Without this,
                    // resource bank deposits were rendered as "GRAM" (Olegka: "Что это у людей?").
                    let cur = tx.currency;
                    if (!cur) {
                      const bankish = /^bank_/.test(tx.type) || tx.type === 'reinvest_burn';
                      const m = bankish && typeof tx.note === 'string' && tx.note.match(/\b(gold|food|wood|ore)\b/);
                      cur = m ? m[1] : 'tons';
                    }
                    const isTonCur = cur === 'tons';
                    return (
                    <div key={i} className={`profile-panel__tx ${isIncoming ? 'profile-panel__tx--dep' : 'profile-panel__tx--wd'}`}>
                      <div className="profile-panel__tx-left">
                        <span className="profile-panel__tx-icon">{isIncoming ? '📥' : '📤'}</span>
                        <div className="profile-panel__tx-info">
                          <span className="profile-panel__tx-type">{typeLabel}</span>
                          {tx.note && <span className="profile-panel__tx-note">{String(tx.note).replace(/\bTON\b/g, 'GRAM')}</span>}
                        </div>
                      </div>
                      <div className="profile-panel__tx-right">
                        <span className="profile-panel__tx-amount">{cur === 'crown' && tx.crownAmount ? <>−{tx.crownAmount} CROWN</> : <>{isIncoming ? '+' : '−'}{tx.amount}{isTonCur ? ' GRAM' : <> <ResIcon res={cur} size={12} /></>}</>}</span>
                        <span className="profile-panel__tx-date">{formatDate(tx.timestamp)}
                          {tx.status === 'pending' && ' ⏳'}
                          {tx.status === 'rejected' && ' ✗'}
                          {tx.txHash && (
                            <a className="profile-panel__tx-link" href={`${explorerBase}/transaction/${tx.txHash}`} target="_blank" rel="noopener noreferrer"> ↗</a>
                          )}
                        </span>
                      </div>
                    </div>
                  );})}
                </div>
              )}
            </div>

            {/* Referral */}
            <div className="profile-panel__section">
              <div className="profile-panel__section-title">{t('topbar.referral')}</div>
              {referralInfo?.ambassador && (
                <div className="amb-badge">
                  <div className="amb-badge__icon">⭐</div>
                  <div className="amb-badge__body">
                    <div className="amb-badge__title">{t('ref.ambassadorBadge') || 'Ambassador'}</div>
                    <div className="amb-badge__sub">{t('ref.ambHint') || 'Earn 10% from every GRAM your referrals spend'}</div>
                  </div>
                  <div className="amb-badge__rate">10%</div>
                </div>
              )}
              {!referralInfo?.ambassador && (
                <p className="profile-panel__hint">{t('topbar.refHint')}</p>
              )}
              {connected && refLink ? (
                <div className="profile-panel__ref-row">
                  <input className="profile-panel__ref-input" value={refLink} readOnly />
                  <button className="profile-panel__ref-copy" onClick={copyRef}>
                    {copied ? '✓' : '📋'}
                  </button>
                </div>
              ) : !connected && (
                <p className="profile-panel__hint" style={{ color: '#d4a017', fontWeight: 600 }}>
                  {t('topbar.refConnect')}
                </p>
              )}
              {referralInfo && (
                <>
                  <div className="ref-mine">
                    <div className="ref-mine__row">
                      <span className="ref-mine__label">{t('ref.myReferrer') || 'Your referrer'}:</span>
                      <span className="ref-mine__name">
                        {referralInfo.referrer
                          ? (referralInfo.referrer.name || 'User') + (referralInfo.referrer.ambassador ? ' ⭐' : '')
                          : '— ' + (t('ref.none') || 'none') + ' —'}
                      </span>
                    </div>
                    {referralInfo.referrerChangeLocked ? (
                      <div className="ref-mine__hint">
                        🔒 {t('ref.lockedAmb') || 'Referrer is an Ambassador and cannot be changed.'}
                      </div>
                    ) : (
                      <>
                        <button
                          className="ref-mine__btn"
                          onClick={() => { setRefChangeOpen(true); setRefChangeStep('input'); setRefChangeUsername(''); setRefChangeError(''); }}
                          disabled={!referralInfo.canChangeReferrer}
                        >
                          {t('ref.change.btn') || 'Change referrer'}
                        </button>
                        {!referralInfo.canChangeReferrer && referralInfo.referrerChangeCooldownUntil > Date.now() && (
                          <div className="ref-mine__hint">
                            ⏳ {t('ref.cooldownHint') || 'Available again on'}{' '}
                            {new Date(referralInfo.referrerChangeCooldownUntil).toLocaleDateString(dloc())}
                          </div>
                        )}
                        {referralInfo.canChangeReferrer && (
                          <div className="ref-mine__hint">
                            {t('ref.change.weeklyHint') || 'You can change your referrer once a week.'}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                  <div className="amb-stats">
                    <div className="amb-stats__cell">
                      <div className="amb-stats__num">{referralInfo.count || 0}</div>
                      <div className="amb-stats__lbl">{t('topbar.refCount') || 'Referrals'}</div>
                    </div>
                    <div className="amb-stats__cell">
                      <div className="amb-stats__num">{(referralInfo.tonEarned || 0).toFixed(2)}</div>
                      <div className="amb-stats__lbl">{t('topbar.refEarned') || 'Earned'} GRAM</div>
                    </div>
                    {referralInfo.ambassador && (
                      <div className="amb-stats__cell">
                        <div className="amb-stats__num">{(referralInfo.ambassadorTotalPaid || 0).toFixed(2)}</div>
                        <div className="amb-stats__lbl">{t('ref.paidOut') || 'Paid out'} GRAM</div>
                      </div>
                    )}
                  </div>
                  {referralInfo.details && referralInfo.details.length > 0 && (
                    <div className="ref-cards">
                      {referralInfo.details.map((r, i) => {
                        const e = r.earned || {};
                        const hasEarnings = (e.food || 0) + (e.wood || 0) + (e.ore || 0) + (e.gold || 0) + (e.tons || 0) > 0;
                        const initial = (r.name || '?').trim().charAt(0).toUpperCase();
                        return (
                          <div key={i} className="ref-card">
                            <div className="ref-card__avatar">
                              {r.avatarUrl
                                ? <img src={r.avatarUrl} alt="" onError={(ev) => { ev.currentTarget.style.display = 'none'; }} />
                                : <span className="ref-card__avatar-fallback">{initial}</span>}
                            </div>
                            <div className="ref-card__body">
                              <div className="ref-card__name">{r.name || '???'}</div>
                              <div className="ref-card__date">
                                {r.date ? new Date(r.date * 1000).toLocaleDateString(dloc(), { day: '2-digit', month: 'short', year: '2-digit' }) : '—'}
                              </div>
                            </div>
                            <div className="ref-card__earnings">
                              {hasEarnings ? (
                                <>
                                  {e.tons > 0 && <span className="ref-card__tag ref-card__tag--ton">💎 {e.tons.toFixed(2)}</span>}
                                  {e.gold > 0 && <span className="ref-card__tag"><ResIcon res="gold" size={12} /> {Math.floor(e.gold)}</span>}
                                  {e.food > 0 && <span className="ref-card__tag"><ResIcon res="food" size={12} /> {Math.floor(e.food)}</span>}
                                  {e.wood > 0 && <span className="ref-card__tag"><ResIcon res="wood" size={12} /> {Math.floor(e.wood)}</span>}
                                  {e.ore > 0 && <span className="ref-card__tag"><ResIcon res="ore" size={12} /> {Math.floor(e.ore)}</span>}
                                </>
                              ) : (
                                <span className="ref-card__empty">—</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Sound */}
            <div className="profile-panel__section">
              <div className="profile-panel__section-title">{t('topbar.sound')}</div>
              <label className="profile-panel__toggle">
                <span>{t('topbar.music')}</span>
                <input type="checkbox" checked={musicOn} onChange={(e) => setMusicOn(e.target.checked)} />
                <span className="profile-panel__switch" />
              </label>
              <label className="profile-panel__toggle">
                <span>{t('topbar.sfx')}</span>
                <input type="checkbox" checked={sfxOn} onChange={(e) => setSfxOn(e.target.checked)} />
                <span className="profile-panel__switch" />
              </label>
              <label className="profile-panel__volume">
                <span>{t('topbar.volume')}</span>
                <input type="range" min="0" max="100" value={volume} onChange={(e) => setVolume(+e.target.value)} />
                <span className="profile-panel__vol-val">{volume}%</span>
              </label>
            </div>

            {/* Language */}
            <LanguageSwitcher />

            <button className="profile-panel__exit" onClick={handleExit}>
              {t('topbar.exit')}
            </button>
          </div>
        </div>
      )}
      {tonConfirm && (
        <TonConfirmDialog
          title={tonConfirm.title}
          description={tonConfirm.desc}
          tonCost={tonConfirm.cost}
          currentTons={tons || 0}
          onConfirm={() => { tonConfirm.action(); setTonConfirm(null); }}
          onCancel={() => setTonConfirm(null)}
        />
      )}
      {refChangeOpen && (
        <div className="ref-change-modal" onClick={closeRefChange}>
          <div className="ref-change-modal__box" onClick={(e) => e.stopPropagation()}>
            {refChangeStep === 'input' && (
              <>
                <div className="ref-change-modal__title">{t('ref.change.title') || 'Change referrer'}</div>
                <div className="ref-change-modal__hint">
                  {t('ref.change.hint') || 'Paste your new referrer\'s referral link (it looks like https://t.me/Crownvillebot?start=ref_…). They can copy it from the "Invite a friend" panel in their profile. You can change this once a week.'}
                </div>
                <input
                  className="ref-change-modal__input"
                  type="text"
                  placeholder="https://t.me/Crownvillebot?start=ref_..."
                  value={refChangeLink}
                  onChange={(e) => setRefChangeLink(e.target.value)}
                  autoFocus
                />
                {refLinkPreviewId && (
                  <div className="ref-change-modal__hint" style={{ color: '#a8e0a0' }}>
                    {(t('ref.change.detectedId') || 'Referrer ID detected:')}{' '}<b>{refLinkPreviewId}</b>
                  </div>
                )}
                {refChangeError && <div className="ref-change-modal__error">{refChangeError}</div>}
                <div className="ref-change-modal__actions">
                  <button className="ref-change-modal__btn ref-change-modal__btn--ghost" onClick={closeRefChange}>
                    {t('ref.change.cancel') || 'Cancel'}
                  </button>
                  <button
                    className="ref-change-modal__btn ref-change-modal__btn--primary"
                    disabled={!refLinkPreviewId || refChangeBusy}
                    onClick={() => { setRefChangeError(''); setRefChangeStep('confirm'); }}
                  >
                    {t('ref.change.next') || 'Next'}
                  </button>
                </div>
              </>
            )}
            {refChangeStep === 'confirm' && (
              <>
                <div className="ref-change-modal__title">{t('ref.change.confirmTitle') || 'Confirm change'}</div>
                <div className="ref-change-modal__hint">
                  {t('ref.change.confirmHint') || 'Are you sure you want to switch your referrer to the player with ID'}{' '}
                  <b>{refLinkPreviewId}</b>?{' '}
                  {t('ref.change.confirmCooldown') || 'You will only be able to change again in 7 days.'}
                </div>
                {refChangeError && <div className="ref-change-modal__error">{refChangeError}</div>}
                <div className="ref-change-modal__actions">
                  <button
                    className="ref-change-modal__btn ref-change-modal__btn--ghost"
                    onClick={() => { setRefChangeStep('input'); setRefChangeError(''); }}
                    disabled={refChangeBusy}
                  >
                    {t('ref.change.back') || 'Back'}
                  </button>
                  <button
                    className="ref-change-modal__btn ref-change-modal__btn--primary"
                    onClick={submitRefChange}
                    disabled={refChangeBusy}
                  >
                    {refChangeBusy ? '⏳' : (t('ref.change.confirm') || 'Confirm')}
                  </button>
                </div>
              </>
            )}
            {refChangeStep === 'done' && (
              <>
                <div className="ref-change-modal__title">{t('ref.change.doneTitle') || 'Done!'}</div>
                <div className="ref-change-modal__hint">
                  {t('ref.change.doneHint') || 'Your referrer has been updated.'}
                </div>
                <div className="ref-change-modal__actions">
                  <button className="ref-change-modal__btn ref-change-modal__btn--primary" onClick={closeRefChange}>
                    {t('common.close') || 'Close'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

// ПЕРФ 2026-12-02: memo — обработчики из App стабильные, поэтому шапка не
// перерисовывается на каждый рендер App (тосты, открытие панелей, тик курса).
export default memo(TopBar);
