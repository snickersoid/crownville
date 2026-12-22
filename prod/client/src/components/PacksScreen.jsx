import { trx } from '../i18n/tx.js';
import { useState, useEffect, useCallback } from 'react';
import { useTonConnectUI, useTonWallet } from '@tonconnect/ui-react';
import { beginCell, Address } from '@ton/core';
import { useT } from '../i18n';
import LangSelector from './LangSelector';
import { getGameWalletAddress, saveWalletAddress, buyPack } from '../api';
import { LAUNCH_TS, useCountdown as useLaunchCountdown } from './TownHallScreen';
import GameIcon from './GameIcon';

const RES_ICONS = { gold: '🪙', food: '🍖', wood: '🪵', ore: '⛏️' };

// Серия опроса /state после оплаты TON (perf 2026-12-02). На уровне модуля, чтобы
// пережить закрытие экрана: игрок должен увидеть покупку, даже уйдя с экрана.
const tonPoll = { iv: null, to: null };
function stopTonPoll() {
  if (tonPoll.iv) { clearInterval(tonPoll.iv); tonPoll.iv = null; }
  if (tonPoll.to) { clearTimeout(tonPoll.to); tonPoll.to = null; }
}

const LAUNCH_DATE = new Date('2026-03-24T20:00:00+03:00');
const MINT_DEADLINE = new Date('2026-03-27T20:00:00+03:00');

function formatNum(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(0) + 'K';
  return String(n);
}

function useCountdown(target) {
  const [remaining, setRemaining] = useState(() => Math.max(0, Math.floor((target.getTime() - Date.now()) / 1000)));
  useEffect(() => {
    if (remaining <= 0) return;
    const iv = setInterval(() => {
      const sec = Math.max(0, Math.floor((target.getTime() - Date.now()) / 1000));
      setRemaining(sec);
      if (sec <= 0) clearInterval(iv);
    }, 1000);
    return () => clearInterval(iv);
  }, [target]);
  return remaining;
}

function LaunchCountdown({ t }) {
  const sec = useCountdown(LAUNCH_DATE);
  if (sec <= 0) {
    return (
      <div className="ps-launch ps-launch--live">
        <div className="ps-launch__icon">🎮</div>
        <div className="ps-launch__text">{t('packs.launchLive') || 'Game is LIVE!'}</div>
      </div>
    );
  }
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n) => String(n).padStart(2, '0');

  return (
    <div className="ps-launch">
      <div className="ps-launch__icon">🚀</div>
      <div className="ps-launch__title">{t('packs.launchTitle') || 'Game launches in:'}</div>
      <div className="ps-launch__digits">
        {d > 0 && <><span className="ps-launch__num">{d}</span><span className="ps-launch__sep">{t('packs.launchDays') || 'd'}</span></>}
        <span className="ps-launch__num">{pad(h)}</span><span className="ps-launch__sep">:</span>
        <span className="ps-launch__num">{pad(m)}</span><span className="ps-launch__sep">:</span>
        <span className="ps-launch__num">{pad(s)}</span>
      </div>
      <div className="ps-launch__date">24.03.2026 — 20:00 MSK</div>
    </div>
  );
}

function getTelegramId() {
  try { return String(window.Telegram?.WebApp?.initDataUnsafe?.user?.id || ''); } catch { return ''; }
}

function MiniPackCard({ pack, onBuy, onBuyFromBalance, t, disabled, paymentStatus, tons }) {
  const [confirming, setConfirming] = useState(false);
  const [confirmBalance, setConfirmBalance] = useState(false);
  const price = pack.discountPrice != null ? pack.discountPrice : pack.price;
  const isBuying = paymentStatus === pack.id;
  const isPending = paymentStatus === pack.id + '_pending';
  const isBuyingBalance = paymentStatus === pack.id + '_balance';
  const canBuy = !pack.purchased || pack.repeatable;
  const isAmbStarter = pack.id === 'starter' && pack.ambassadorReferred && pack.discountPrice != null;
  const canAffordFromBalance = (tons || 0) >= price;

  const handleBuy = () => {
    if (disabled || isBuying || isPending || isBuyingBalance || !canBuy) return;
    if (!confirming) { setConfirming(true); setConfirmBalance(false); return; }
    onBuy(pack.id, price);
    setConfirming(false);
  };

  const handleBuyBalance = () => {
    if (isBuying || isPending || isBuyingBalance || !canBuy || !canAffordFromBalance) return;
    if (!confirmBalance) { setConfirmBalance(true); setConfirming(false); return; }
    onBuyFromBalance(pack.id);
    setConfirmBalance(false);
  };

  const tier = isAmbStarter ? 'amb' : pack.id === 'vip' ? 'vip' : pack.id === 'empire' ? 'epic' : pack.id === 'growth' ? 'rare' : '';
  const hasItems = Object.keys(pack.items || {}).length > 0;

  return (
    <div className={`ps-card ps-card--${tier} ${pack.purchased ? 'ps-card--bought' : ''}`}>
      {isAmbStarter && (
        <div className="ps-card__amb-ribbon">⭐ {t('packs.ambExclusive') || 'Ambassador Exclusive'}</div>
      )}
      <div className="ps-card__top">
        <span className="ps-card__icon">{isAmbStarter ? '🎁' : (pack.icon?.startsWith('/') ? <GameIcon icon={pack.icon} size={36} /> : pack.icon)}</span>
        <div className="ps-card__info">
          <span className="ps-card__name">{isAmbStarter ? (t('packs.ambStarterName') || 'Ambassador Pack') : (t('packs.name_' + pack.id) || pack.name)}</span>
          <span className="ps-card__price-row">
            {pack.discountPrice != null && <s className="ps-card__old">{pack.price}</s>}
            <b>{price} GRAM</b>
          </span>
          {pack.discountPrice != null && (
            <span className="ps-card__discount-label">
              {isAmbStarter ? (t('packs.ambDiscount') || 'Ambassador bonus') : t('packs.earlyDiscount')}
            </span>
          )}
        </div>
        {pack.purchased && <span className="ps-card__check">✅</span>}
      </div>

      <div className="ps-card__body">
        {isAmbStarter && (
          <div className="ps-card__row">
            <span className="ps-tag ps-tag--amb">🦸 {t('ref.ambBonusHero') || 'Hero: Harvest Keeper'}</span>
            <span className="ps-tag ps-tag--amb">🏠 {t('ref.ambBonusHouse') || 'Hero House'}</span>
          </div>
        )}
        {pack.buildings.length > 0 && (
          <div className="ps-card__row">
            {pack.buildings.map((b, i) => (
              <span key={i} className="ps-tag ps-tag--bld">
                {t('bld.' + b.type)} L{b.level}{b.count > 1 ? `×${b.count}` : ''}
              </span>
            ))}
          </div>
        )}
        <div className="ps-card__row">
          {Object.entries(pack.resources).map(([r, v]) => (
            <span key={r} className="ps-tag ps-tag--res">{RES_ICONS[r]}{formatNum(v)}</span>
          ))}
        </div>
        {isAmbStarter && (
          <div className="ps-card__row ps-card__row--bonus">
            <span className="ps-tag ps-tag--bonus">🪙 +200</span>
            <span className="ps-tag ps-tag--bonus">🍖 +500</span>
            <span className="ps-tag ps-tag--bonus">🪵 +300</span>
            <span className="ps-tag ps-tag--bonus">⛏️ +200</span>
          </div>
        )}
        {pack.specialEffects?.productionBoost && (
          <div className="ps-card__row">
            <span className="ps-tag ps-tag--fx">🚀 {t('packs.prodBoost', { mult: pack.specialEffects.productionBoost.multiplier })}</span>
          </div>
        )}
        {hasItems && (
          <div className="ps-card__row">
            <span className="ps-tag ps-tag--itm">
              🛡️ {Object.entries(pack.items).filter(([k]) => k.startsWith('dome')).reduce((s, [, v]) => s + v, 0)} {t('packs.shields')}
            </span>
            <span className="ps-tag ps-tag--itm">
              ⚡ {Object.entries(pack.items).filter(([k]) => k.startsWith('boost')).reduce((s, [, v]) => s + v, 0)} {t('packs.boosts')}
            </span>
          </div>
        )}
      </div>

      <div className="ps-card__deadline">⏰ {t('packs.mintDeadline') || 'Available until 27.03 20:00 MSK'}</div>

      {canBuy ? (
        <div className="ps-card__buttons">
          <button
            className={`ps-card__btn ${disabled ? 'ps-card__btn--off' : ''} ${confirming ? 'ps-card__btn--yes' : ''} ${isPending ? 'ps-card__btn--pending' : ''} ${isAmbStarter && !confirming && !isBuying && !isPending ? 'ps-card__btn--amb-cta' : ''}`}
            onClick={handleBuy}
            disabled={disabled || isBuying || isPending || isBuyingBalance}
            onBlur={() => setConfirming(false)}
          >
            {isBuying ? '⏳ ...' : isPending ? '⏳ ✓ ' + t('packs.waitConfirm') : confirming ? t('packs.confirmBtn', { price }) : isAmbStarter ? (t('packs.ambBuyBtn', { price }) || `🎁 Buy for ${price} GRAM`) : ('💎 ' + (t('packs.buyWallet') || 'Pay from wallet'))}
          </button>
          {canAffordFromBalance && (
            <button
              className={`ps-card__btn ps-card__btn--balance ${confirmBalance ? 'ps-card__btn--yes' : ''}`}
              onClick={handleBuyBalance}
              disabled={isBuying || isPending || isBuyingBalance}
              onBlur={() => setConfirmBalance(false)}
            >
              {isBuyingBalance ? '⏳ ...' : confirmBalance ? (t('packs.confirmBalance', { price }) || `Confirm ${price} GRAM?`) : ('🏦 ' + (t('packs.buyBalance') || `Buy from balance (${price} GRAM)`))}
            </button>
          )}
        </div>
      ) : (
        <div className="ps-card__done">{t('packs.bought')}</div>
      )}
    </div>
  );
}

function ReferralSection({ referralInfo, telegramId, connected, t, botUsername }) {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const botName = botUsername || 'crownvillebot';
  const refLink = telegramId ? `https://t.me/${botName}?start=ref_${telegramId}` : '';

  const copyRef = async () => {
    try {
      await navigator.clipboard.writeText(refLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      try { window.Telegram?.WebApp?.showAlert?.(refLink); } catch {}
    }
  };

  const shareRef = () => {
    const text = t('ref.shareText') || 'Join Crownville!';
    const url = `https://t.me/share/url?url=${encodeURIComponent(refLink)}&text=${encodeURIComponent(text)}`;
    window.open(url, '_blank');
  };

  const count = referralInfo?.count || 0;
  const tonEarned = referralInfo?.tonEarned || 0;
  const details = referralInfo?.details || [];
  const isAmbassador = referralInfo?.ambassador;
  const isAmbReferred = referralInfo?.ambassadorReferred;
  const refRate = isAmbassador ? 10 : 5;
  const ambPaid = referralInfo?.ambassadorTotalPaid || 0;
  const referrer = referralInfo?.referrer;

  return (
    <div className="ps-ref">
      {referrer && (
        <div className={`ps-ref__referrer ${referrer.ambassador ? 'ps-ref__referrer--amb' : ''}`}>
          {referrer.ambassador ? '⭐' : '🤝'} {t('ref.invitedBy') || 'Invited by'}{' '}
          <strong>{referrer.name}</strong>
          {referrer.ambassador && <span className="ps-ref__referrer-tag">{t('ref.ambassadorBadge') || 'Ambassador'}</span>}
        </div>
      )}
      {isAmbassador && (
        <div className="ps-ref__amb-badge">
          ⭐ {t('ref.ambassadorBadge') || 'Ambassador'} — {refRate}%
        </div>
      )}
      {isAmbReferred && !isAmbassador && (
        <div className="ps-ref__amb-referred-badge">
          🎁 {t('ref.ambassadorReferred') || 'Invited by Ambassador — exclusive bonuses!'}
        </div>
      )}
      <div className="ps-ref__title">{t('ref.title')}</div>
      <p className="ps-ref__hint">{isAmbassador ? (t('ref.ambHint') || `You earn ${refRate}% from every referral purchase with auto-payout!`) : t('ref.hint')}</p>

      {connected && refLink ? (
        <div className="ps-ref__link-row">
          <input className="ps-ref__link-input" value={refLink} readOnly onClick={e => e.target.select()} />
          <button className="ps-ref__copy-btn" onClick={copyRef}>
            {copied ? '✓' : '📋'}
          </button>
          <button className="ps-ref__share-btn" onClick={shareRef}>
            📤
          </button>
        </div>
      ) : (
        <p className="ps-ref__connect-hint">{t('ref.connectHint')}</p>
      )}

      <div className="ps-ref__stats">
        <div className="ps-ref__stat">
          <span className="ps-ref__stat-val">{count}</span>
          <span className="ps-ref__stat-label">{t('ref.countLabel')}</span>
        </div>
        <div className="ps-ref__stat">
          <span className="ps-ref__stat-val">{tonEarned.toFixed(2)}</span>
          <span className="ps-ref__stat-label">{t('ref.earnedLabel')}</span>
        </div>
        {isAmbassador && ambPaid > 0 && (
          <div className="ps-ref__stat">
            <span className="ps-ref__stat-val">{ambPaid.toFixed(2)}</span>
            <span className="ps-ref__stat-label">{t('ref.paidOut') || 'Paid out'}</span>
          </div>
        )}
      </div>

      {details.length > 0 && (
        <>
          <button className="ps-ref__toggle" onClick={() => setExpanded(!expanded)}>
            {expanded ? t('ref.hideDetails') : t('ref.showDetails', { count: details.length })}
            <span className={`ps-ref__arrow ${expanded ? 'ps-ref__arrow--up' : ''}`}>▼</span>
          </button>
          {expanded && (
            <div className="ps-ref__table">
              <div className="ps-ref__table-head">
                <span className="ps-ref__col ps-ref__col--name">{t('ref.colPlayer')}</span>
                <span className="ps-ref__col ps-ref__col--date">{t('ref.colDate')}</span>
                <span className="ps-ref__col ps-ref__col--ton">{t('ref.colTon')}</span>
              </div>
              {details.map((r, i) => (
                <div key={i} className="ps-ref__table-row">
                  <span className="ps-ref__col ps-ref__col--name">{r.name || '???'}</span>
                  <span className="ps-ref__col ps-ref__col--date">
                    {r.date ? new Date(r.date * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' }) : '—'}
                  </span>
                  <span className="ps-ref__col ps-ref__col--ton">
                    {(r.earned?.tons || 0) > 0 ? `💎${r.earned.tons.toFixed(2)}` : '—'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function formatDuration(sec) {
  if (sec <= 0) return '';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function PacksCountdown() {
  const { t } = useT();
  const cd = useLaunchCountdown(LAUNCH_TS);
  return (
    <div style={{ textAlign: 'center', padding: '40px 20px' }}>
      <div style={{ fontSize: 48, marginBottom: 16 }}>🏗️</div>
      <div style={{ fontSize: 18, fontWeight: 600, color: '#f5e6c8', marginBottom: 8 }}>
        {t('packs.comingSoonTitle')}
      </div>
      <div style={{ fontSize: 14, color: '#b8a57a', marginBottom: 20 }}>
        {t('packs.comingSoonDesc')}
      </div>
      {cd.total > 0 && (
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
          {[
            { val: cd.d, label: t('countdown.days') || 'd' },
            { val: cd.h, label: t('countdown.hours') || 'h' },
            { val: cd.m, label: t('countdown.min') || 'm' },
            { val: cd.s, label: t('countdown.sec') || 's' },
          ].map((u, i) => (
            <div key={i} style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center',
              background: 'rgba(0,0,0,0.35)', borderRadius: 8, padding: '8px 12px', minWidth: 48,
            }}>
              <span style={{ fontSize: 22, fontWeight: 700, color: '#f5c842' }}>
                {String(u.val).padStart(2, '0')}
              </span>
              <span style={{ fontSize: 9, color: '#b8a57a', textTransform: 'uppercase', marginTop: 2 }}>
                {u.label}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}


export default function PacksScreen({ packs, tons, onReload, referralInfo, telegramId, botUsername, productionBoost }) {
  const { t } = useT();
  const [tosAccepted, setTosAccepted] = useState(true);
  const [tonConnectUI] = useTonConnectUI();
  const wallet = useTonWallet();
  const [gameWalletAddr, setGameWalletAddr] = useState(null);
  const [paymentStatus, setPaymentStatus] = useState(null);
  const [tab, setTab] = useState('packs');

  const connected = !!wallet;

  const friendlyAddr = (() => {
    try {
      if (!wallet?.account?.address) return null;
      return Address.parse(wallet.account.address).toString({ bounceable: false });
    } catch { return wallet?.account?.address || null; }
  })();

  useEffect(() => {
    if (friendlyAddr) {
      saveWalletAddress(friendlyAddr).catch(() => {});
    }
  }, [friendlyAddr]);

  useEffect(() => {
    getGameWalletAddress().then(d => setGameWalletAddr(d.address)).catch(() => {});
  }, []);

  const handleBuyPack = useCallback(async (packId, price) => {
    if (!connected) {
      (window.__cvExplicitConnectAt = Date.now(), tonConnectUI.openModal());
      return;
    }
    if (!gameWalletAddr) return;

    const tid = getTelegramId();
    if (!tid) return;

    setPaymentStatus(packId);
    try {
      const nanoAmount = BigInt(Math.round(price * 1e9)).toString();
      const comment = `Crownville: ${packId} pack · pack_${packId}_${tid}`;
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

      setPaymentStatus(packId + '_pending');
      // perf 2026-12-02: серия опроса живёт на уровне модуля — переживает закрытие
      // экрана (onReload = reload из useGame в App), но новая покупка снимает
      // старую серию, чтобы опросы не накладывались.
      stopTonPoll();
      tonPoll.iv = setInterval(() => { onReload?.(); }, 10000);
      tonPoll.to = setTimeout(() => { stopTonPoll(); setPaymentStatus(null); }, 60000);
    } catch (err) {
      console.error('[pack] Payment error:', err);
      setPaymentStatus(null);
    }
  }, [connected, tonConnectUI, gameWalletAddr, onReload]);

  const handleBuyFromBalance = useCallback(async (packId) => {
    setPaymentStatus(packId + '_balance');
    try {
      await buyPack(getTelegramId(), packId);
      onReload?.();
      setPaymentStatus(null);
    } catch (err) {
      console.error('[pack] Balance purchase error:', err);
      try { window.Telegram?.WebApp?.showAlert?.(err.message || 'Purchase failed'); } catch {}
      setPaymentStatus(null);
    }
  }, [onReload]);

  return (
    <div className="packs-screen" style={{ position: 'relative' }}>
      <div className="packs-screen__lang">
        <LangSelector />
      </div>
      <div className="packs-screen__header">
        <div className="packs-screen__crown">👑</div>
        <h1 className="packs-screen__title">Crownville</h1>
        <p className="packs-screen__sub">{t('packs.title')}</p>
      </div>

      <LaunchCountdown t={t} />

      {!connected ? (
        <button className="ps-connect-btn" onClick={async () => {
          const tgAlert = window.Telegram?.WebApp?.showAlert;
          try {
            if (!tonConnectUI) {
              tgAlert?.('TonConnect UI not initialized');
              return;
            }
            await (window.__cvExplicitConnectAt = Date.now(), tonConnectUI.openModal());
          } catch (e) {
            console.error('[tonconnect] openModal error:', e);
            tgAlert?.('Error: ' + (e?.message || String(e)));
          }
        }}>
          💎 {t('packs.connectWallet')}
        </button>
      ) : (
        <div className="ps-wallet-bar">
          <span className="ps-wallet-bar__addr">
            💎 {(() => { try { const f = Address.parse(wallet.account.address).toString({ bounceable: false }); return f.slice(0, 4) + '...' + f.slice(-4); } catch { return wallet.account.address.slice(0, 6) + '...' + wallet.account.address.slice(-4); } })()}
          </span>
          <button className="ps-wallet-bar__disconnect" onClick={async () => {
            try { await tonConnectUI.disconnect(); } catch (e) { console.error('[tonconnect] disconnect error:', e); }
          }}>
            {t('packs.disconnectWallet')}
          </button>
        </div>
      )}

      <div className="ps-tabs">
        <button className={`ps-tabs__btn ${tab === 'packs' ? 'ps-tabs__btn--active' : ''}`} onClick={() => setTab('packs')}>
          🛒 {t('tab.packs')}
        </button>
        <button className={`ps-tabs__btn ${tab === 'referral' ? 'ps-tabs__btn--active' : ''}`} onClick={() => setTab('referral')}>
          👥 {t('tab.referral')}
          {(referralInfo?.count || 0) > 0 && <span className="ps-tabs__badge">{referralInfo.count}</span>}
        </button>
      </div>

      {tab === 'packs' && (
        <>
          {productionBoost && productionBoost.remainingSec > 0 && (
            <div className="ps-vip-boost">
              <div className="ps-vip-boost__icon">🚀</div>
              <div className="ps-vip-boost__content">
                <div className="ps-vip-boost__title">
                  VIP {t('packs.boostActive') || 'Active'} — ×{productionBoost.multiplier} {t('packs.prodLabel') || 'production'}
                </div>
                <div className="ps-vip-boost__time">
                  ⏳ {t('packs.boostRemaining') || 'Remaining'}: <b>{formatDuration(productionBoost.remainingSec)}</b>
                </div>
                <div className="ps-vip-boost__bar">
                  <div className="ps-vip-boost__bar-fill" style={{ width: `${Math.min(100, (productionBoost.remainingSec / (30 * 86400)) * 100)}%` }} />
                </div>
              </div>
            </div>
          )}
          {packs.length === 0 ? (
            <PacksCountdown />
          ) : (
            <>
              {packs.some(p => p.ambassadorReferred) && (() => {
                const starterAmb = packs.find(p => p.id === 'starter' && p.ambassadorReferred);
                const ambPrice = starterAmb ? (starterAmb.discountPrice ?? starterAmb.price ?? 2) : 2;
                return (
                <div className="ps-amb-welcome">
                  <div className="ps-amb-welcome__icon">🎁</div>
                  <div className="ps-amb-welcome__title">{t('ref.ambWelcomeTitle') || 'Ambassador Bonus!'}</div>
                  <div className="ps-amb-welcome__text">{t('ref.ambWelcomeText', { price: ambPrice }) || `You were invited by an Ambassador! Buy the starter pack for ${ambPrice} GRAM and get:`}</div>
                  <div className="ps-amb-welcome__rewards">
                    <span className="ps-amb-welcome__tag">🦸 {t('ref.ambBonusHero') || 'Hero: Harvest Keeper'}</span>
                    <span className="ps-amb-welcome__tag">🏠 {t('ref.ambBonusHouse') || 'Hero House'}</span>
                    <span className="ps-amb-welcome__tag">{trx('🪙 +200 Gold')}</span>
                    <span className="ps-amb-welcome__tag">{trx('🍖 +500 Food')}</span>
                    <span className="ps-amb-welcome__tag">{trx('🪵 +300 Wood')}</span>
                    <span className="ps-amb-welcome__tag">{trx('⛏️ +200 Ore')}</span>
                    <span className="ps-amb-welcome__tag">{trx('🛡️ ×2 Dome')}</span>
                    <span className="ps-amb-welcome__tag">{trx('⚡ ×3 Boost')}</span>
                  </div>
                  <div className="ps-amb-welcome__cta">👇 {t('ref.ambBuyCta', { price: ambPrice }) || `Connect wallet and buy the Starter Pack below for ${ambPrice} GRAM — all bonuses are granted right after purchase!`}</div>
                </div>
                );
              })()}
              <div className="packs-screen__list">
                {packs.map(p => (
                  <MiniPackCard
                    key={p.id}
                    pack={p}
                    onBuy={handleBuyPack}
                    onBuyFromBalance={handleBuyFromBalance}
                    t={t}
                    disabled={!tosAccepted || !connected}
                    paymentStatus={paymentStatus}
                    tons={tons}
                  />
                ))}
              </div>
            </>
          )}

          <div className="packs-screen__tos">
            <label className="packs-screen__tos-check">
              <input
                type="checkbox"
                checked={tosAccepted}
                onChange={e => setTosAccepted(e.target.checked)}
              />
              <span className="packs-screen__tos-checkmark" />
              <span className="packs-screen__tos-label">
                {t('tos.accept')}{' '}
                <a
                  href={t('tos.link')}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="packs-screen__tos-link"
                  onClick={e => e.stopPropagation()}
                >
                  {t('tos.title')}
                </a>
              </span>
            </label>
          </div>

          <div className="ps-community">
            <a href={referralInfo?.communityLinks?.channelLink || 'https://t.me/hificrownville'} target="_blank" rel="noopener noreferrer" className="ps-community__link">
              📢 {t('community.channel') || 'Channel'}
            </a>
            <a href={referralInfo?.communityLinks?.chatLink || 'https://t.me/chathificrownville'} target="_blank" rel="noopener noreferrer" className="ps-community__link ps-community__link--chat">
              💬 {t('community.chat') || 'Chat'}
            </a>
          </div>
        </>
      )}

      {tab === 'referral' && (
        <ReferralSection
          referralInfo={referralInfo}
          telegramId={telegramId}
          connected={connected}
          t={t}
          botUsername={botUsername}
        />
      )}
    </div>
  );
}
