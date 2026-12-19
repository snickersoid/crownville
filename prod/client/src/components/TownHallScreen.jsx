import { useState, useEffect, useCallback } from 'react';
import { useTonConnectUI, useTonWallet } from '@tonconnect/ui-react';
import { beginCell, Address } from '@ton/core';
import { useT } from '../i18n';
import LangSelector from './LangSelector';
import TonConfirmDialog from './TonConfirmDialog';
import { getGameWalletAddress, saveWalletAddress } from '../api';

const LAUNCH_TS = 1774890000000; // 2026-03-30T17:00:00Z (20:00 MSK)

function useCountdown(targetMs) {
  const [left, setLeft] = useState(() => Math.max(0, targetMs - Date.now()));
  useEffect(() => {
    const iv = setInterval(() => {
      const remaining = Math.max(0, targetMs - Date.now());
      setLeft(remaining);
      if (remaining <= 0) clearInterval(iv);
    }, 1000);
    return () => clearInterval(iv);
  }, [targetMs]);
  const s = Math.floor(left / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return { d, h, m, s: sec, total: left };
}

export { LAUNCH_TS, useCountdown };

// Серия опроса /state после оплаты TON (perf 2026-12-02): на уровне модуля,
// чтобы пережить закрытие экрана; новая покупка снимает старую серию.
const tonPoll = { iv: null, to: null };
function stopTonPoll() {
  if (tonPoll.iv) { clearInterval(tonPoll.iv); tonPoll.iv = null; }
  if (tonPoll.to) { clearTimeout(tonPoll.to); tonPoll.to = null; }
}

function getTelegramId() {
  try { return String(window.Telegram?.WebApp?.initDataUnsafe?.user?.id || ''); } catch { return ''; }
}

export default function TownHallScreen({ tons, onBuyPack, telegramId, onReload }) {
  const { t } = useT();
  const [tonConnectUI] = useTonConnectUI();
  const wallet = useTonWallet();
  const [gameWalletAddr, setGameWalletAddr] = useState(null);
  const [status, setStatus] = useState(null);
  const [tonConfirm, setTonConfirm] = useState(false);

  const connected = !!wallet;
  const price = 2;
  const canAfford = (tons || 0) >= price;

  const friendlyAddr = (() => {
    try {
      if (!wallet?.account?.address) return null;
      return Address.parse(wallet.account.address).toString({ bounceable: false });
    } catch { return wallet?.account?.address || null; }
  })();

  useEffect(() => {
    if (friendlyAddr) saveWalletAddress(friendlyAddr).catch(() => {});
  }, [friendlyAddr]);

  useEffect(() => {
    getGameWalletAddress().then(d => setGameWalletAddr(d.address)).catch(() => {});
  }, []);

  const handleTonConnect = useCallback(async () => {
    if (!connected) { tonConnectUI.openModal(); return; }
    if (!gameWalletAddr) return;
    const tid = getTelegramId();
    if (!tid) return;

    setStatus('sending');
    try {
      const nanoAmount = BigInt(Math.round(price * 1e9)).toString();
      const comment = `Crownville: starter pack · pack_starter_${tid}`;
      const body = beginCell().storeUint(0, 32).storeStringTail(comment).endCell();
      const payload = body.toBoc().toString('base64');

      await tonConnectUI.sendTransaction({
        validUntil: Math.floor(Date.now() / 1000) + 300,
        messages: [{ address: gameWalletAddr, amount: nanoAmount, payload }],
      });

      setStatus('pending');
      // perf 2026-12-02: серия на уровне модуля — переживает закрытие экрана
      // (onReload = reload из useGame), новая покупка снимает старую серию.
      stopTonPoll();
      tonPoll.iv = setInterval(() => { onReload?.(); }, 10000);
      tonPoll.to = setTimeout(() => { stopTonPoll(); setStatus(null); }, 60000);
    } catch {
      setStatus(null);
    }
  }, [connected, tonConnectUI, gameWalletAddr, onReload]);

  const handleBalance = useCallback(async () => {
    if (!canAfford) return;
    setStatus('balance');
    try {
      await onBuyPack();
      onReload?.();
    } catch (err) {
      try { window.Telegram?.WebApp?.showAlert?.(err.message || 'Error'); } catch {}
    }
    setStatus(null);
  }, [canAfford, onBuyPack, onReload]);

  return (
    <div className="starter-screen">
      <div className="starter-screen__content">
        <div style={{ position: 'absolute', top: 12, right: 12 }}><LangSelector /></div>

        <h1 className="starter-screen__title">Crownville</h1>
        <div style={{ fontSize: 48, margin: '12px 0 8px' }}>🏰</div>

        <p style={{ fontSize: 18, fontWeight: 600, color: '#f5e6c8', textAlign: 'center', margin: '0 0 6px' }}>
          {t('starter.title') || 'Start Your Kingdom'}
        </p>
        <p style={{ color: '#b8a57a', fontSize: 13, textAlign: 'center', marginBottom: 16, lineHeight: 1.5 }}>
          {t('starter.desc') || 'Buy the starter pack to begin building your empire!'}
        </p>

        <div style={{
          background: 'rgba(0,0,0,0.3)', borderRadius: 12, padding: '14px 16px', marginBottom: 16, width: '100%',
        }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center', marginBottom: 10 }}>
            <span style={tagStyle}>🏛️ {t('bld.townhall') || 'Town Hall'}</span>
            <span style={tagStyle}>🏠 {t('bld.hut') || 'House'}</span>
            <span style={tagStyle}>🏪 {t('bld.market') || 'Market'}</span>
            <span style={tagStyle}>🦸 {t('starter.hero') || 'Hero'}</span>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center' }}>
            <span style={resStyle}>🪙 500</span>
            <span style={resStyle}>🍖 2000</span>
            <span style={resStyle}>🪵 1200</span>
            <span style={resStyle}>⛏️ 800</span>
          </div>
        </div>

        <div style={{ fontSize: 22, fontWeight: 700, color: '#f5c842', marginBottom: 16, fontFamily: 'var(--font-title)' }}>
          💎 {price} GRAM
        </div>

        {!connected ? (
          <button className="starter-screen__btn" onClick={() => tonConnectUI.openModal()}>
            💎 {t('packs.connectWallet') || 'Connect Wallet'}
          </button>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
            <div style={{ textAlign: 'center', fontSize: 12, color: '#8a8060' }}>
              💎 {(() => {
                try {
                  const f = Address.parse(wallet.account.address).toString({ bounceable: false });
                  return f.slice(0, 4) + '...' + f.slice(-4);
                } catch { return '...'; }
              })()}
              <button
                onClick={() => tonConnectUI.disconnect()}
                style={{ marginLeft: 8, background: 'none', border: 'none', color: '#b8a57a', cursor: 'pointer', fontSize: 11, textDecoration: 'underline' }}
              >
                {t('packs.disconnectWallet') || 'Disconnect'}
              </button>
            </div>

            <button
              className="starter-screen__btn"
              onClick={handleTonConnect}
              disabled={status === 'sending' || status === 'pending'}
            >
              {status === 'sending' ? '⏳...' : status === 'pending' ? ('✓ ' + (t('starter.pending') || 'Processing...')) : (`💎 ${t('starter.payWallet', { price }) || `Pay ${price} GRAM`}`)}
            </button>

            {canAfford && (
              <button
                className="starter-screen__btn starter-screen__btn--secondary"
                onClick={() => setTonConfirm(true)}
                disabled={status === 'balance'}
              >
                {status === 'balance' ? '⏳...' : (t('starter.payBalance') || `Pay from balance (${tons?.toFixed(2)} GRAM)`)}
              </button>
            )}
          </div>
        )}
      </div>
      {tonConfirm && (
        <TonConfirmDialog
          title={t('starter.payBalance') || 'Pay from balance'}
          description={t('starter.desc') || 'Buy the starter pack to begin building your empire!'}
          tonCost={price}
          currentTons={tons ?? 0}
          onConfirm={() => { setTonConfirm(false); void handleBalance(); }}
          onCancel={() => setTonConfirm(false)}
        />
      )}
    </div>
  );
}

const tagStyle = {
  background: 'rgba(245,200,66,0.15)', color: '#f5e6c8', padding: '4px 10px',
  borderRadius: 6, fontSize: 12, fontWeight: 600,
};

const resStyle = {
  background: 'rgba(255,255,255,0.08)', color: '#b8a57a', padding: '3px 8px',
  borderRadius: 6, fontSize: 12,
};
