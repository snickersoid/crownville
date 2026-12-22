import { trx } from '../i18n/tx.js';
import { useState, useEffect, useCallback } from 'react';
import { useTonConnectUI, useTonWallet, useIsConnectionRestored } from '@tonconnect/ui-react';
import { toUserFriendlyAddress } from '@tonconnect/sdk';
import { beginCell } from '@ton/core';
import { useT } from '../i18n/index.jsx';
import { UiIcon, ResIcon } from '../contexts/UiIconsContext';
import { getGameWalletAddress, saveWalletAddress, requestWithdraw, getWalletHistory, getXferQuote, sendXfer, logClientError } from '../api';
import CrownPayoutHint from './CrownPayoutHint';
import MarketPanel from './MarketPanel';
import FairPanel from './FairPanel';
import TownHallScreen from './TownHallScreen';

function shortAddr(addr) {
  if (!addr || addr.length <= 12) return addr || '';
  return addr.slice(0, 6) + '…' + addr.slice(-4);
}

async function fetchTonBalance(address, network) {
  const base = network === 'mainnet' ? 'https://tonapi.io' : 'https://testnet.tonapi.io';
  try {
    const res = await fetch(`${base}/v2/accounts/${encodeURIComponent(address)}`);
    if (res.ok) {
      const data = await res.json();
      return (parseInt(data.balance || '0') / 1e9).toFixed(2);
    }
  } catch {}
  return null;
}

export default function LitePanel({ state, onReload, onBuyPack, initialTab, initialRoomId }) {
  const { t } = useT();
  const [tonConnectUI] = useTonConnectUI();
  const wallet = useTonWallet();
  const connectionRestored = useIsConnectionRestored();

  const [tab, setTab] = useState(initialTab || 'fair');
  const [walletBalance, setWalletBalance] = useState(null);
  const [gameWalletAddr, setGameWalletAddr] = useState(null);
  const [walletNetwork, setWalletNetwork] = useState(null);
  const [depositAmount, setDepositAmount] = useState('');
  const [depositStatus, setDepositStatus] = useState(null);
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawStatus, setWithdrawStatus] = useState(null);
  const [xferAmount, setXferAmount] = useState('');
  const [xferStatus, setXferStatus] = useState(null);
  const [xferCfg, setXferCfg] = useState(null);
  const [txHistory, setTxHistory] = useState([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [showTownHall, setShowTownHall] = useState(false);

  const tons = state?.player?.tons || 0;
  const resources = state?.player?.resources || { gold: 0, food: 0, wood: 0, ore: 0 };
  const telegramId = state?.player?.telegramId;

  const connected = !!wallet;
  const rawAddress = wallet?.account?.address || '';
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
    if (friendlyAddr) saveWalletAddress(friendlyAddr).catch(() => {});
  }, [friendlyAddr]);

  useEffect(() => {
    getGameWalletAddress().then((d) => {
      setGameWalletAddr(d.address);
      setWalletNetwork(d.network || 'testnet');
    }).catch(() => {});
  }, []);

  const handleDeposit = async () => {
    const amt = parseFloat(depositAmount);
    if (!amt || amt < 0.1 || !gameWalletAddr || !connected) return;
    if (!telegramId) { setDepositStatus('error'); setTimeout(() => setDepositStatus(null), 3000); return; }
    setDepositStatus('sending');
    try {
      const nanoAmount = BigInt(Math.round(amt * 1e9)).toString();
      const body = beginCell().storeUint(0, 32).storeStringTail(`Crownville deposit #${telegramId}`).endCell();
      await tonConnectUI.sendTransaction({
        validUntil: Math.floor(Date.now() / 1000) + 300,
        messages: [{ address: gameWalletAddr, amount: nanoAmount, payload: body.toBoc().toString('base64') }],
      });
      setDepositStatus('pending');
      setDepositAmount('');
      setTimeout(() => { onReload?.(); setDepositStatus(null); }, 20000);
    } catch (e) {
      // Пополнение: настоящая ошибка отправки TON Connect раньше глушилась. Теперь шлём маячок
      // на сервер ([CLIENT-ERR] ctx=deposit_send в логе), чтобы точно назвать причину сбоя.
      try { logClientError({ context: 'deposit_send', targetId: gameWalletAddr || '', message: `amt=${amt} net=${walletNetwork}: ${(e && (e.message || String(e))) || 'unknown'}`, stack: (e && e.stack) || '' }); } catch { /* маячок best-effort */ }
      try { console.error('[deposit] sendTransaction failed:', e); } catch { /* ignore */ }
      setDepositStatus('error'); setTimeout(() => setDepositStatus(null), 3000);
    }
  };

  const handleWithdraw = async () => {
    const amt = parseFloat(withdrawAmount);
    const avail = Math.floor(tons * 100) / 100;
    if (!amt || amt < 1 || amt > avail) return;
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

  // Cross-game transfer config (enabled/fee/min/max) — loaded once.
  useEffect(() => { getXferQuote().then(setXferCfg).catch(() => {}); }, []);
  const handleXfer = async () => {
    const amt = parseFloat(xferAmount);
    const avail = Math.floor(tons * 100) / 100;
    const min = xferCfg?.min ?? 0.1, max = xferCfg?.max ?? 500;
    if (!amt || amt < min || amt > max || amt > avail) return;
    {
      const feePct = xferCfg?.feePct;
      const net = feePct ? (amt * (1 - feePct / 100)) : amt;
      const msg = t('litx.xferConfirm', { amt })
        + (feePct ? '\n' + t('litx.xferFeeLine', { feePct, net: net.toFixed(3) }) : '')
        + '\n\n' + t('litx.xferFooter');
      if (!window.confirm(msg)) return;
    }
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

  const loadHistory = async () => {
    try {
      const data = await getWalletHistory();
      setTxHistory(data.history || []);
    } catch {}
    setHistoryOpen(true);
  };

  if (showTownHall) {
    return <TownHallScreen tons={tons} onBuyPack={onBuyPack} telegramId={telegramId} onReload={onReload} />;
  }

  return (
    <div className="lite-panel">
      <div className="lite-panel__header">
        <div className="lite-panel__title">👑 Crownville</div>
        <div className="lite-panel__balances">
          <span className="lite-panel__ton" onClick={() => setTab('wallet')}>
            <UiIcon id="currency_ton" size={14} /> {tons.toFixed(2)} GRAM
          </span>
          <span><ResIcon res="gold" size={13} /> {Math.floor(resources.gold).toLocaleString()}</span>
          <span><ResIcon res="food" size={13} /> {Math.floor(resources.food).toLocaleString()}</span>
          <span><ResIcon res="wood" size={13} /> {Math.floor(resources.wood).toLocaleString()}</span>
          <span><ResIcon res="ore" size={13} /> {Math.floor(resources.ore).toLocaleString()}</span>
        </div>
      </div>

      <div className="lite-panel__tabs">
        <button className={`lite-panel__tab ${tab === 'fair' ? 'active' : ''}`} onClick={() => setTab('fair')}>🎪 {t('fair.title')}</button>
        <button className={`lite-panel__tab ${tab === 'market' ? 'active' : ''}`} onClick={() => setTab('market')}>📊 {t('bld.market')}</button>
        <button className={`lite-panel__tab ${tab === 'wallet' ? 'active' : ''}`} onClick={() => setTab('wallet')}>💰 {t('topbar.wallet')}</button>
      </div>

      <div className="lite-panel__content">
        {tab === 'fair' && (
          <FairPanel onClose={() => {}} onReload={onReload} embedded initialRoomId={initialRoomId} />
        )}

        {tab === 'market' && (
          <MarketPanel
            type="market" config={{}} buildings={[]} slotInfo={{}} tons={tons} resources={resources}
            allBuildings={[]} telegramId={telegramId} forceBuildingTab={0}
            availableWorkers={0} onSetWorkers={() => {}}
            onBuy={() => {}} onUpgrade={() => {}} onBoost={() => {}} onCancelUpgrade={() => {}}
            onClose={() => {}} onReload={onReload} onNavigateTo={() => {}}
            embedded
            basiliskEggs={state?.player?.basiliskEggs || 0}
          />
        )}

        {tab === 'wallet' && (
          <div className="lite-wallet">
            <div className="wallet-popup__header">
              <div className="wallet-popup__balances">
                <div className="wallet-popup__bal">
                  <span className="wallet-popup__bal-label">{t('topbar.gameBalance')}</span>
                  <span className="wallet-popup__bal-value">{(Math.floor(tons * 100) / 100).toFixed(2)} GRAM</span>
                </div>
                {connected && walletBalance !== null && (
                  <div className="wallet-popup__bal">
                    <span className="wallet-popup__bal-label">{t('topbar.wallet')}</span>
                    <span className="wallet-popup__bal-value wallet-popup__bal-value--wallet">{walletBalance} GRAM</span>
                  </div>
                )}
              </div>
            </div>

            {!connected ? (
              <div className="wallet-popup__connect">
                <p className="wallet-popup__hint">{t('topbar.connectHint')}</p>
                <button className="wallet-popup__btn wallet-popup__btn--connect" onClick={() => (window.__cvExplicitConnectAt = Date.now(), tonConnectUI.openModal())}>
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
                    <input className="wallet-popup__input" type="number" inputMode="decimal" min="0.1" step="0.1"
                      placeholder={t('topbar.amountPlaceholder')} value={depositAmount} onChange={e => setDepositAmount(e.target.value)} />
                    <button className="wallet-popup__btn wallet-popup__btn--deposit"
                      disabled={!depositAmount || parseFloat(depositAmount) < 0.1 || depositStatus === 'sending'}
                      onClick={handleDeposit}>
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
                    <input className="wallet-popup__input" type="number" inputMode="decimal" min="1" step="0.1"
                      placeholder={t('topbar.withdrawPlaceholder')} value={withdrawAmount} onChange={e => setWithdrawAmount(e.target.value)} />
                    <button className="wallet-popup__btn wallet-popup__btn--withdraw"
                      disabled={!withdrawAmount || parseFloat(withdrawAmount) < 1 || parseFloat(withdrawAmount) > Math.floor(tons * 100) / 100 || withdrawStatus === 'sending'}
                      onClick={handleWithdraw}>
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
                        disabled={!xferAmount || parseFloat(xferAmount) < xferCfg.min || parseFloat(xferAmount) > xferCfg.max || parseFloat(xferAmount) > Math.floor(tons * 100) / 100 || xferStatus === 'sending'}
                        onClick={handleXfer}>
                        {xferStatus === 'sending' ? '⏳' : 'Transfer'}
                      </button>
                    </div>
                    {parseFloat(xferAmount) > 0 && (
                      <p className="wallet-popup__terms">{trx('Fee {0}% · Basilisk gets {1} GRAM', [Math.round((xferCfg.feePct || 0.01) * 100), (parseFloat(xferAmount) * (1 - (xferCfg.feePct || 0.01))).toFixed(3)])}</p>
                    )}
                    {parseFloat(xferAmount) > Math.floor(tons * 100) / 100 && (
                      <p className="wallet-popup__status wallet-popup__status--err">{trx('⚠️ Not enough GRAM — your balance is {0} GRAM', [(Math.floor(tons * 100) / 100).toFixed(2)])}</p>
                    )}
                    {xferStatus === 'completed' && <p className="wallet-popup__status wallet-popup__status--ok">{trx('Sent to Basilisk ✅')}</p>}
                    {xferStatus === 'pending' && <p className="wallet-popup__status wallet-popup__status--ok">{trx('Processing…')}</p>}
                    {xferStatus && xferStatus.startsWith('error') && <p className="wallet-popup__status wallet-popup__status--err">{xferStatus.replace('error: ', '')}</p>}
                  </div>
                )}

                {!historyOpen && (
                  <button className="lite-wallet__history-btn" onClick={loadHistory}>📜 {t('topbar.history') || 'History'}</button>
                )}
                {historyOpen && txHistory.length > 0 && (
                  <div className="lite-wallet__history">
                    {txHistory.slice(0, 20).map((tx, i) => {
                      // Resource bank entries carry a currency (or infer from note); render
                      // the resource icon instead of "GRAM" (Olegka 2026-08-14).
                      let cur = tx.currency;
                      if (!cur) {
                        const bankish = /^bank_/.test(tx.type) || tx.type === 'reinvest_burn';
                        const m = bankish && typeof tx.note === 'string' && tx.note.match(/\b(gold|food|wood|ore)\b/);
                        cur = m ? m[1] : 'tons';
                      }
                      const isTonCur = cur === 'tons';
                      return (
                      <div key={i} className="lite-wallet__tx">
                        <span className="lite-wallet__tx-type">{tx.type}</span>
                        <span className="lite-wallet__tx-amount">{cur === 'crown' && tx.crownAmount ? <>−{tx.crownAmount} CROWN</> : <>{tx.amount > 0 ? '+' : ''}{tx.amount}{isTonCur ? ' GRAM' : <> <ResIcon res={cur} size={11} /></>}</>}</span>
                        <span className="lite-wallet__tx-status">{tx.status}</span>
                      </div>
                    );})}
                  </div>
                )}

                <button className="wallet-popup__disconnect" onClick={() => tonConnectUI.disconnect()}>
                  {t('topbar.disconnect')}
                </button>
              </>
            )}
          </div>
        )}
      </div>

      <div className="lite-panel__footer">
        <button className="lite-panel__city-btn" onClick={() => setShowTownHall(true)}>
          🏰 {t('lite.buildCity') || 'Build Your City'}
        </button>
      </div>
    </div>
  );
}
