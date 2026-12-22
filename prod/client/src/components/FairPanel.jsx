import { trx } from '../i18n/tx.js';
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import * as api from '../api';
import { useT } from '../i18n/index.jsx';
import { tItemName } from '../i18n/translate.js';
import { ResIcon, UiIcon } from '../contexts/UiIconsContext';
import GameIcon, { isImageUrl } from './GameIcon';
import { playSound, playMusic, stopMusic, duckMusic, updateMusicVolume } from '../utils/sound';
import FancyWheelVisual, { fancyWheelGeometry } from './FancyWheel';
import CasinoSection from './GamesPanel';
import './GamesPanel.css';
import './TarotPanel.css';

const FAIR_GIFT_NFT_URL = 'https://t.me/nft/ChillFlame-212707';
const GIFT_PROMO_COLLAPSED_KEY = 'fair_gift_promo_collapsed';

function readGiftPromoCollapsed() {
  try {
    return localStorage.getItem(GIFT_PROMO_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function setGiftPromoCollapsedStorage(collapsed) {
  try {
    localStorage.setItem(GIFT_PROMO_COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch { /* ignore */ }
}

function openExternalLink(url) {
  if (!url) return;
  const tg = window.Telegram?.WebApp;
  if (tg && typeof tg.openTelegramLink === 'function' && /^https?:\/\/t\.me\//i.test(url)) {
    tg.openTelegramLink(url);
    return;
  }
  if (tg && typeof tg.openLink === 'function') {
    tg.openLink(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

// ═══════════════════════════════════════
//  TRADER — unique merchant
// ═══════════════════════════════════════

// Экран-замок: развлечение нужно открыть за яйца Василиска. После оплаты
// доступно до конца текущей ярмарки.
function EntLockGate({ title, cost, eggs, busy, onUnlock }) {
  const { t } = useT();
  const enough = eggs >= cost;
  return (
    <div className="fair-entlock">
      <div className="fair-entlock__icon">🔒</div>
      <div className="fair-entlock__title">{title}</div>
      <div className="fair-entlock__desc">
        {t('fairx.entLockDesc', { cost })}
      </div>
      <div className="fair-entlock__bal">{t('fairx.entLockBal', { eggs: eggs.toLocaleString() })}</div>
      <button className="fair-entlock__btn" disabled={busy || !enough} onClick={onUnlock}>
        {busy ? '...' : enough ? t('fairx.entLockOpen', { cost }) : t('fairx.entLockNotEnough')}
      </button>
    </div>
  );
}

function TraderTab({ trader, gold, tons, onBuy, t }) {
  const refreshAt = trader?.refreshAt;
  const [countdown, setCountdown] = useState('');
  const [confirmItem, setConfirmItem] = useState(null);
  const [localBought, setLocalBought] = useState({});

  useEffect(() => {
    if (!refreshAt) return;
    const tick = () => {
      const diff = Math.max(0, refreshAt - Date.now());
      const h = Math.floor(diff / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      setCountdown(`${h}h ${m}m ${s}s`);
    };
    tick();
    const iv = setInterval(tick, 1000);
    return () => clearInterval(iv);
  }, [refreshAt]);

  useEffect(() => {
    setLocalBought({});
  }, [refreshAt]);

  if (!trader?.stock?.length) return <div className="fair-empty">{t('fair.traderAway')}</div>;

  const handleBuy = async (itemId) => {
    const result = await onBuy(itemId);
    if (result && !result.error) {
      setLocalBought(prev => ({ ...prev, [itemId]: (prev[itemId] || 0) + 1 }));
    }
  };

  return (
    <div className="fair-game">
      <div className="fair-game__title"><UiIcon id="fair_trader" size={20} /> {t('fair.traderTitle')}</div>
      <div className="fair-game__desc">{t('fair.traderDesc')} {countdown}</div>

      <div className="fair-trader-grid">
        {trader.stock.map(item => {
          const priceKey = Object.keys(item.traderPrice)[0];
          const priceVal = item.traderPrice[priceKey];
          const baseVal = item.basePrice[priceKey];
          const isTon = priceKey === 'tons';
          const canAfford = isTon ? tons >= priceVal : gold >= priceVal;
          const pct = Math.round((1 - item.discount) * 100);

          const boughtCount = (item.boughtCount || 0) + (localBought[item.itemId] || 0);
          const maxBuys = item.maxBuys || 3;
          const soldOut = boughtCount >= maxBuys;
          const remaining = maxBuys - boughtCount;

          return (
            <div key={item.itemId} className={`fair-trader-card ${item.tag} ${soldOut ? 'sold-out' : ''}`}>
              {item.tag === 'deal' && !soldOut && <span className="fair-trader-tag deal"><UiIcon id="roll_fire" size={12} /> {t('fair.deal')}</span>}
              {item.tag === 'overpriced' && !soldOut && <span className="fair-trader-tag overpriced">⚠️ {t('fair.pricey')}</span>}

              <div className="fair-trader-icon">{item.icon?.startsWith('/') ? <GameIcon icon={item.icon} size={28} /> : item.icon}</div>
              <div className="fair-trader-name">{item.itemId ? tItemName(item.itemId, item, t) : item.name}</div>

              <div className="fair-trader-stock">
                {soldOut
                  ? <span className="fair-trader-stock--empty">{t('fair.soldOut')}</span>
                  : <span className="fair-trader-stock--left">{t('fair.remaining', { n: remaining })}</span>
                }
              </div>

              <div className="fair-trader-prices">
                <span className="fair-trader-base">{baseVal} {isTon ? <UiIcon id="currency_ton" size={14} /> : <ResIcon res="gold" size={14} />}</span>
                <span className={`fair-trader-price ${item.tag}`}>
                  → {priceVal} {isTon ? <UiIcon id="currency_ton" size={14} /> : <ResIcon res="gold" size={14} />}
                </span>
                <span className={`fair-trader-pct ${item.tag}`}>
                  {pct < 100 ? `−${100 - pct}%` : `+${pct - 100}%`}
                </span>
              </div>

              <button
                className="fair-trader-buy"
                disabled={soldOut || !canAfford}
                onClick={() => {
                  if (soldOut) return;
                  if (isTon) { setConfirmItem(item); }
                  else { handleBuy(item.itemId); }
                }}
              >
                {soldOut ? t('fair.soldOut') : (canAfford ? t('fair.buy') : t('fair.notEnough'))}
              </button>
            </div>
          );
        })}
      </div>

      {confirmItem && (
        <div className="rolls-confirm-overlay" onClick={() => setConfirmItem(null)}>
          <div className="rolls-confirm-dialog" onClick={e => e.stopPropagation()}>
            <div className="rolls-confirm__icon">{confirmItem.icon?.startsWith('/') ? <GameIcon icon={confirmItem.icon} size={36} /> : confirmItem.icon}</div>
            <div className="rolls-confirm__title">{t('fair.confirmTonPurchase')}</div>
            <div className="rolls-confirm__desc">
              {confirmItem.itemId ? tItemName(confirmItem.itemId, confirmItem, t) : confirmItem.name}
            </div>
            <div className="rolls-confirm__amounts">
              <span><UiIcon id="currency_ton" size={16} /> {confirmItem.traderPrice?.tons}</span>
            </div>
            <div className="rolls-confirm__buttons">
              <button className="rolls-confirm__btn rolls-confirm__btn--cancel" onClick={() => setConfirmItem(null)}>{t('fair.cancel')}</button>
              <button className="rolls-confirm__btn rolls-confirm__btn--confirm" onClick={() => { handleBuy(confirmItem.itemId); setConfirmItem(null); }}>{t('fair.confirmBuy')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════
//  SPIN WHEEL (shared visual component)
// ═══════════════════════════════════════

const WHEEL_ICON_RADIUS = 96;
const WHEEL_ICON_SIZE = 28;
// Grand-prize icon is bigger than the rest but kept modest so it doesn't bleed
// into the neighbouring wedge (which made it look doubled next to a gold coin).
const WHEEL_GIFT_ICON_SIZE = 40;

function WheelSectorIcon({ sector, iconSize, isGift, positionStyle }) {
  const icon = sector.icon;
  const isImg = isImageUrl(icon);
  return (
    <span
      className={`pw-sector-icon${isGift ? ' pw-sector-icon--gift' : ''}${isImg ? ' pw-sector-icon--img' : ''}`}
      style={{
        ...(isImg ? { '--pw-icon-size': `${iconSize}px` } : null),
        ...positionStyle,
      }}
    >
      {isImg ? <GameIcon icon={icon} size={iconSize} /> : icon}
    </span>
  );
}

function SpinWheelVisual({ sectors, spinning, rotation, duration = 4000, weighted, showWin, showLose }) {
  const count = sectors.length || 1;
  let conicStops;
  const angles = [];
  if (weighted && sectors.some(s => s.weight > 0)) {
    const totalW = sectors.reduce((s, x) => s + (x.weight || 1), 0);
    let cum = 0;
    conicStops = sectors.map(s => {
      const start = cum;
      const w = ((s.weight || 1) / totalW) * 100;
      cum += w;
      angles.push(start + w / 2);
      return `${s.color} ${start.toFixed(2)}% ${cum.toFixed(2)}%`;
    }).join(', ');
  } else {
    conicStops = sectors.map((s, i) => {
      const start = (i / count * 100).toFixed(2);
      const end = ((i + 1) / count * 100).toFixed(2);
      angles.push((i / count + 0.5 / count) * 360);
      return `${s.color} ${start}% ${end}%`;
    }).join(', ');
  }
  const dur = (duration / 1000).toFixed(1);
  const cls = ['pw-container'];
  if (spinning) cls.push('pw-container--spinning');
  if (showWin) cls.push('pw-container--win');
  if (showLose) cls.push('pw-container--lose');

  return (
    <div className={cls.join(' ')}>
      <div className={`pw-pointer ${spinning ? 'pw-pointer--active' : ''}`}>▼</div>
      <div className="pw-ring" />
      <div
        className={`pw-wheel ${spinning ? 'pw-wheel--spinning' : ''}`}
        style={{
          background: `conic-gradient(${conicStops})`,
          transform: `rotate(${rotation}deg)`,
          transition: spinning
            ? `transform ${dur}s cubic-bezier(0.2, 0.8, 0.3, 1)`
            : 'transform 0.6s ease',
        }}
      >
        {sectors.map((s, i) => {
          const angle = weighted ? (angles[i] / 100 * 360) : (360 / count * i + 360 / count / 2);
          const isGift = s.grandPrize || s.isGift || (s.id || '').startsWith('fair_telegram_gift');
          const iconSize = isGift ? WHEEL_GIFT_ICON_SIZE : WHEEL_ICON_SIZE;
          const half = iconSize / 2;
          const positionStyle = {
            top: `${-(WHEEL_ICON_RADIUS + half)}px`,
            left: `${-half}px`,
          };
          return (
            <div key={s.id} className="pw-sector-label" style={{ transform: `rotate(${angle}deg)` }}>
              <WheelSectorIcon sector={s} iconSize={iconSize} isGift={isGift} positionStyle={positionStyle} />
            </div>
          );
        })}
      </div>
      {showWin && <div className="pw-confetti" aria-hidden="true">
        {Array.from({length: 24}, (_, i) => <span key={i} className="pw-confetti__piece" style={{'--i': i}} />)}
      </div>}
    </div>
  );
}

// ═══════════════════════════════════════
//  WHEEL TABS (free / resource / shop)
// ═══════════════════════════════════════

const MULTI_OPTS = [1, 3, 5, 10, 50, 100];
const SPIN_REQ_CAP = 10000;       // лимит сервера на один запрос (server/fair.js spinWheelMulti)

function summarizeResults(results) {
  const summary = {};
  for (const r of results) {
    // Artifact sectors are generic ("p_artC" = any common artifact) but
    // the reward.kind varies per spin. Grouping by sector.id alone made
    // two distinct artifacts of the same rarity collapse into one row,
    // labelled with the FIRST artifact's name and a count of N — players
    // saw "Lucky Coin x2" when they actually got Lucky Coin + something
    // else and assumed the second artifact was lost. Key by reward.kind
    // for artifacts so each distinct artifact gets its own row.
    const rw = r.reward || {};
    const key = rw.type === 'artifact' && rw.kind
      ? `${r.sector.id}__${rw.kind}`
      : r.sector.id;
    if (!summary[key]) summary[key] = { ...r.sector, id: key, count: 0, reward: r.reward };
    summary[key].count += r.n || 1; // сервер группирует спины (n) — Дрон 2026-11-15
  }
  return Object.values(summary).sort((a, b) => b.count - a.count);
}

function sectorLabel(s, t, rewardOverride) {
  const rw = rewardOverride || s.reward;
  if (!rw) return s.label;
  if (rw.grandPrize || rw.giftPrize || s.grandPrize) {
    if (rw.name) return rw.name;
    if (rw.kind) return t(`artifactNames.${rw.kind}`, { defaultValue: s.label });
    return trx("Паладин");
  }
  if (rw.type === 'resource') return `${rw.amount.toLocaleString()} ${t('res.' + rw.resource)}`;
  if (rw.type === 'tons') return `${rw.amount} GRAM`;
  if (rw.type === 'item') return tItemName(rw.itemId, {}, t);
  if (rw.type === 'freeSpin') return `+${rw.amount} ${t('fair.statBonusFreeShort')}`;
  if (rw.type === 'paidSpin') return `+${rw.amount} ${t('fair.statBonusPaidShort')}`;
  if (rw.type === 'artifact') {
    // After a spin the server fills in `name` (the rolled artifact name);
    // before the spin we only know the rarity, so the sector label
    // ("Common Artifact" / "Uncommon Artifact") is the right preview.
    if (rw.name) return rw.name;
    return s.label;
  }
  return s.label;
}

const SPIN_DUR_SINGLE = 4000;
const SPIN_DUR_FAST = 800;
const SPIN_PAUSE = 400;

function WheelTab({ wheel, resources, tons, onResult, onReload, t }) {
  const [sub, setSub] = useState('free');
  const [spinning, setSpinning] = useState(false);
  const [rotation, setRotation] = useState({ free: 0, paid: 0 });
  const [spinDuration, setSpinDuration] = useState(SPIN_DUR_SINGLE);
  const [prize, setPrize] = useState(null);
  const [multiResult, setMultiResult] = useState(null);
  const [currentPrize, setCurrentPrize] = useState(null);
  const [spinProgress, setSpinProgress] = useState(null);
  const [error, setError] = useState(null);
  const [buyMsg, setBuyMsg] = useState(null);
  const [multiCount, setMultiCount] = useState(1);
  const [payRes, setPayRes] = useState('gold');
  const [wheelWin, setWheelWin] = useState(false);
  const [giftPromoCollapsed, setGiftPromoCollapsed] = useState(readGiftPromoCollapsed);
  const prevRotRef = useRef({ free: 0, paid: 0 });

  const freeSectors = wheel?.freeSectors || [];
  const paidSectors = wheel?.paidSectors || [];
  const freeSpins = wheel?.freeSpins ?? 0;
  const paidSpins = wheel?.paidSpins ?? 0;
  const resCosts = wheel?.resSpinCosts || { gold: 2000, food: 2500, wood: 2000, ore: 1200 };
  const packs = wheel?.spinPacks || [];
  const isActivePlayer = wheel?.activePlayer !== false;
  const telegramGift = wheel?.telegramGift;

  const activeSectors = sub === 'free' ? freeSectors : paidSectors;
  const activeKey = sub === 'free' ? 'free' : 'paid';

  const toggleGiftPromoCollapsed = () => {
    setGiftPromoCollapsed((prev) => {
      const next = !prev;
      setGiftPromoCollapsedStorage(next);
      return next;
    });
  };

  const animateToSector = (sectorIndex, fast) => {
    // Новое колесо: клинья по реальному шансу — цель берём из той же геометрии.
    const wedge = fancyWheelGeometry(activeSectors).byIndex[sectorIndex];
    const jitter = wedge ? (Math.random() - 0.5) * (wedge.end - wedge.start) * 0.6 : 0;
    const targetAngle = wedge ? (360 - (wedge.mid + jitter)) % 360 : 0;
    const fullSpins = 360 * (fast ? (3 + Math.floor(Math.random() * 2)) : (8 + Math.floor(Math.random() * 4)));
    const prev = prevRotRef.current[activeKey] || 0;
    const finalRot = prev + fullSpins + targetAngle - (prev % 360);
    prevRotRef.current = { ...prevRotRef.current, [activeKey]: finalRot };
    setSpinDuration(fast ? SPIN_DUR_FAST : SPIN_DUR_SINGLE);
    setRotation(rot => ({ ...rot, [activeKey]: finalRot }));
    return finalRot;
  };

  // Recover a spin result from server fairHistory when the spin POST timed
  // out. The server processes the spin atomically (resources debited +
  // rewards credited + history entry pushed are all in the same synchronous
  // request handler). So if we see a wheel entry in history newer than the
  // moment we hit "spin", the spin DID succeed even though the network
  // response was lost — display its prizes instead of a scary error.
  const recoverSpinFromHistory = async (startedAt, wheelType, expectedCount) => {
    try {
      const info = await api.getFairInfo();
      const hist = Array.isArray(info?.history) ? info.history : [];
      // History is sorted oldest→newest by ts; the latest wheel entry should
      // be at the end. Allow ~5s slack on either side because client/server
      // clocks aren't perfectly aligned.
      const startTs = Math.floor(startedAt / 1000) - 5;
      for (let i = hist.length - 1; i >= 0; i--) {
        const h = hist[i];
        if (!h || h.game !== 'wheel') continue;
        const ts = Number(h.ts) || 0;
        if (ts < startTs) break;
        if (h.wheelType !== wheelType) continue;
        if ((h.count || 1) !== expectedCount) continue;
        return h; // { ts, game, wheelType, count, spent, prizes }
      }
    } catch { /* ignore — fall through to error */ }
    return null;
  };

  const doSpin = async (wheelType, payResource, count) => {
    if (spinning) return;
    setSpinning(true); setPrize(null); setMultiResult(null); setCurrentPrize(null); setSpinProgress(null); setError(null);
    playSound('spin');

    const startedAt = Date.now();

    try {
      if (count <= 1) {
        const r = await api.spinWheel(wheelType, payResource);
        if (r.error) { setError(r.error); setSpinning(false); return; }
        animateToSector(r.sectorIndex, false);
        const wTot = activeSectors.reduce((s, x) => s + Math.max(0, x.weight || 0), 0) || 1;
        const bigWin = !!r.reward?.grandPrize || ((activeSectors[r.sectorIndex]?.weight || 0) / wTot) < 0.06;
        setTimeout(() => {
          playSound(bigWin ? 'fanfare' : 'win');
          setWheelWin(true);
          setPrize(r);
          setSpinning(false);
          onResult?.(r);
          onReload?.();
          setTimeout(() => setWheelWin(false), 3000);
        }, SPIN_DUR_SINGLE + 200);
        return;
      }

      // Дрон 2026-11-15 «крутить по 100 млн»: сервер берёт до SPIN_REQ_CAP
      // спинов за запрос — большие прокруты шлём пачками и суммируем итог.
      let r = null;
      for (let left = count; left > 0;) {
        const chunk = Math.min(left, SPIN_REQ_CAP);
        let part;
        try {
          part = await api.spinWheelMulti(wheelType, payResource, chunk);
        } catch (e) {
          if (!r) throw e;
          part = { error: e.message };
        }
        if (part.error) {
          if (!r) { setError(part.error); setSpinning(false); return; }
          setError(part.error);
          break;
        }
        r = !r ? { ...part, results: [...(part.results || [])], spent: { ...(part.spent || {}) } } : {
          ...part,
          results: [...r.results, ...(part.results || [])],
          count: r.count + (part.count || 0),
          spent: Object.entries(part.spent || {}).reduce((acc, [k, v]) => ({ ...acc, [k]: (acc[k] || 0) + v }), r.spent),
        };
        if ((part.count || 0) < chunk) break; // ресурсы/спины кончились
        left -= chunk;
      }

      const results = r.results || [];
      const lastResult = results[results.length - 1];
      if (lastResult) {
        animateToSector(lastResult.sectorIndex, false);
        await new Promise(ok => setTimeout(ok, SPIN_DUR_SINGLE + 200));
      }

      setMultiResult(r);
      setSpinning(false);
      onResult?.(r);
      onReload?.();
    } catch (e) {
      // Network/timeout dropped the response. The server might have
      // processed the spin anyway — don't panic the player. Wait briefly
      // for any in-flight write to finish, then check fairHistory.
      await new Promise(ok => setTimeout(ok, 1500));
      const recovered = await recoverSpinFromHistory(startedAt, wheelType, Math.min(count, SPIN_REQ_CAP));
      if (recovered) {
        // Reconstruct a multi-result-shaped object so the existing UI can
        // display the prizes. We don't have sectorIndex per prize here, so
        // skip the wheel animation — refresh state and show prize summary.
        const reconstructed = {
          results: (recovered.prizes || []).map((reward) => ({ reward, sector: null, sectorIndex: -1 })),
          count: recovered.count || (recovered.prizes || []).length,
          recovered: true,
        };
        setMultiResult(reconstructed);
        setSpinning(false);
        onReload?.();
        return;
      }
      setError(e.message);
      setSpinning(false);
      // Also reload state so the player sees their actual current resources
      // — if the spin truly didn't go through, nothing changed; if it did
      // and we just couldn't find it in history, the resource counters will
      // at least reflect reality after the refresh.
      onReload?.();
    }
  };

  const [confirmPack, setConfirmPack] = useState(null);

  const executeBuyPack = async (packId) => {
    try {
      const r = await api.buySpinPack(packId);
      if (r.error) { setBuyMsg({ ok: false, text: r.error }); }
      else { setBuyMsg({ ok: true, text: `✅ +${r.pack.spins} ${t('fair.spins')}!` }); onResult?.(r); onReload?.(); }
      setTimeout(() => setBuyMsg(null), 2500);
    } catch (e) {
      setBuyMsg({ ok: false, text: e.message });
      setTimeout(() => setBuyMsg(null), 2500);
    }
  };

  const handleBuyPack = (pack) => {
    setConfirmPack(pack);
  };

  // Oleg 2026-08-14: порог минимума отменён — тратить можно в 0 (склад грабежа для PvP).
  const RES_MIN_FLOOR = 0;
  const spendable = (res) => Math.max(0, (resources?.[res] || 0) - RES_MIN_FLOOR);
  const canAffordPaid = paidSpins >= multiCount || spendable(payRes) >= (resCosts[payRes] || 0) * multiCount;

  // MAX button (owner 2026-08-08, Oleg): resolve the largest count spinnable
  // right now for the current mode, capped at the server per-request limit.
  // Дрон 2026-11-15: ×10 (было 1000); затем 100 000 — хватает на 100 млн
  // любого ресурса (руда 1000/спин), клиент шлёт пачками по SPIN_REQ_CAP.
  const SPIN_CAP = 100000;
  const maxCount = Math.max(1, Math.min(SPIN_CAP,
    sub === 'free'
      ? (freeSpins || 0)
      : paidSpins > 0
        ? paidSpins
        : Math.floor(spendable(payRes) / (resCosts[payRes] || 1))
  ));

  if (wheel?.stopped) {
    return (
      <div className="fair-game pw-root">
        <div style={{ textAlign: 'center', color: '#888', padding: 24, fontSize: 15 }}>
          {wheel?.stoppedMsg || t('fairx.wheelStopped')}
        </div>
      </div>
    );
  }

  return (
    <div className="fair-game pw-root">
      <div className="pw-sub-tabs">
        <button className={`pw-sub-tab ${sub === 'free' ? 'active' : ''}`} onClick={() => { if (!spinning) setSub('free'); }}>
          <img className="fx-ico" src="/assets/fair/ic-free.webp" alt="" /> {t('fair.freeTab')} ({freeSpins})
        </button>
        <button className={`pw-sub-tab ${sub === 'paid' ? 'active' : ''}`} onClick={() => { if (!spinning) setSub('paid'); }}>
          <img className="fx-ico" src="/assets/fair/ic-res.webp" alt="" /> {t('fair.resTab')}{paidSpins > 0 ? ` (${paidSpins})` : ''}
        </button>
        <button className={`pw-sub-tab ${sub === 'shop' ? 'active' : ''}`} onClick={() => { if (!spinning) setSub('shop'); }}>
          <img className="fx-ico" src="/assets/fair/ic-shop.webp" alt="" /> {t('fair.shopTab')}
        </button>
      </div>

      {sub === 'free' && !isActivePlayer && (
        <div className="pw-inactive-hint">{t('fair.inactivePlayerHint')}</div>
      )}

      {sub !== 'shop' && (
        <>
          {sub === 'paid' && telegramGift?.available && (
            <div className={`pw-gift-promo${giftPromoCollapsed ? ' pw-gift-promo--collapsed' : ''}`}>
              <button
                type="button"
                className="pw-gift-promo__toggle"
                onClick={toggleGiftPromoCollapsed}
                aria-label={giftPromoCollapsed ? t('fair.telegramGiftPromoExpand') : t('fair.telegramGiftPromoCollapse')}
              >
                {giftPromoCollapsed ? '▼' : '▲'}
              </button>
              {giftPromoCollapsed ? (
                <>
                  <button
                    type="button"
                    className="pw-gift-promo__compact"
                    onClick={toggleGiftPromoCollapsed}
                  >
                    <span className="pw-gift-promo__title">{t('fair.telegramGiftPromoTitle')}</span>
                    <span className="pw-gift-promo__name pw-gift-promo__name--inline">
                      {t('artifactNames.telegram_gift_blades')}
                    </span>
                  </button>
                </>
              ) : (
                <>
                  <div className="pw-gift-promo__body">
                    <div className="pw-gift-promo__title">{t('fair.telegramGiftPromoTitle')}</div>
                    <button
                      type="button"
                      className="pw-gift-promo__name"
                      onClick={() => openExternalLink(telegramGift.gifts?.[0]?.url || telegramGift.url || FAIR_GIFT_NFT_URL)}
                    >
                      {t('artifactNames.telegram_gift_blades')}
                    </button>
                    {/* По ссылке на каждый доступный NFT-гифт отдельно (Olegka
                        2026-08-14: «пусть будет 2е ссылки для их просмотра»). */}
                    {(telegramGift.gifts?.length ? telegramGift.gifts : [{ url: telegramGift.url || FAIR_GIFT_NFT_URL }]).map((g, i) => (
                      <button
                        key={g.giftId || i}
                        type="button"
                        className="pw-gift-promo__link"
                        onClick={() => openExternalLink(g.url || FAIR_GIFT_NFT_URL)}
                      >
                        {t('fair.telegramGiftPromoLink')} #{i + 1} ↗
                      </button>
                    ))}
                    <div className="pw-gift-promo__hint">{t('fair.telegramGiftPromoOnce')}</div>
                  </div>
                </>
              )}
            </div>
          )}

          <FancyWheelVisual
            sectors={activeSectors}
            spinning={spinning}
            rotation={rotation[activeKey] || 0}
            duration={spinDuration}
            showWin={wheelWin}
          />

          {prize && !multiResult && !spinning && (
            <div className={`pw-prize-popup ${prize.reward?.grandPrize ? 'pw-prize-popup--grand' : ''}`}>
              <div className="pw-prize-popup__icon">{prize.sector?.icon?.startsWith('/') ? <GameIcon icon={prize.sector.icon} size={prize.reward?.grandPrize ? 64 : 36} /> : prize.sector?.icon}</div>
              {prize.reward?.grandPrize ? (
                <>
                  <div className="pw-prize-popup__title">{t('fair.telegramGiftWinTitle')}</div>
                  <div className="pw-prize-popup__label">{sectorLabel({ ...prize.sector, reward: prize.reward }, t, prize.reward)}</div>
                  <div className="pw-prize-popup__gift-note">{t('fair.telegramGiftWinDesc')}</div>
                </>
              ) : (
                <div className="pw-prize-popup__label">{sectorLabel({ ...prize.sector, reward: prize.reward }, t, prize.reward)}</div>
              )}
              <button className="pw-prize-popup__ok" onClick={() => setPrize(null)}>{t('fair.ok')}</button>
            </div>
          )}

          {multiResult && !spinning && (
            <div className="pw-multi-result">
              {multiResult.recovered && (
                <div className="pw-multi-result__recovered">{t('fair.spinRecovered')}</div>
              )}
              <div className="pw-multi-result__title"><UiIcon id="win_celebrate" size={20} /> {multiResult.count}x {t('fair.spins')} — {t('fair.results')}:</div>
              <div className="pw-multi-result__list">
                {summarizeResults(multiResult.results).map(s => (
                  <div key={s.id} className="pw-multi-result__row">
                    <span>{s.icon?.startsWith('/') ? <GameIcon icon={s.icon} size={18} /> : s.icon} {sectorLabel(s, t)}</span>
                    <span className="pw-multi-result__cnt">×{s.count}</span>
                  </div>
                ))}
              </div>
              {multiResult.spent && Object.keys(multiResult.spent).length > 0 && (
                <div className="pw-multi-result__spent">
                  {t('fair.spent')}: {Object.entries(multiResult.spent).filter(([,v]) => v > 0).map(([r, v]) => (
                    <span key={r} style={{marginRight: 6}}><ResIcon res={r} size={13} /> {v.toLocaleString()}</span>
                  ))}
                </div>
              )}
              <button className="pw-prize-popup__ok" onClick={() => setMultiResult(null)}>{t('fair.ok')}</button>
            </div>
          )}

          {error && <div className="fair-result fair-result--lose">{error}</div>}

          <div className="pw-multi-row">
            {MULTI_OPTS.map(n => (
              <button
                key={n}
                className={`pw-multi-btn ${multiCount === n ? 'active' : ''}`}
                onClick={() => setMultiCount(n)}
                disabled={spinning}
              >
                {n}x
              </button>
            ))}
            <button
              className={`pw-multi-btn pw-multi-btn--max ${multiCount === maxCount ? 'active' : ''}`}
              onClick={() => setMultiCount(maxCount)}
              disabled={spinning || maxCount <= 1}
            >
              MAX
            </button>
          </div>

          {sub === 'free' && (
            <div className="pw-buttons">
              <button
                className="pw-spin-btn pw-spin-btn--free"
                disabled={spinning || freeSpins <= 0}
                onClick={() => doSpin('free', null, Math.min(multiCount, freeSpins))}
              >
                <UiIcon id="spin_free" size={18} /> {t('fair.spinFree')} ({Math.min(multiCount, freeSpins)})
              </button>
            </div>
          )}

          {sub === 'paid' && (
            <>
              {paidSpins > 0 ? (
                <div className="pw-buttons">
                  <button
                    className="pw-spin-btn pw-spin-btn--stored"
                    disabled={spinning || paidSpins <= 0}
                    onClick={() => doSpin('paid', null, Math.min(multiCount, paidSpins))}
                  >
                    <UiIcon id="spin_paid" size={18} /> {t('fair.useStored')} ({Math.min(multiCount, paidSpins)})
                  </button>
                </div>
              ) : (
                <>
                  <div className="pw-res-select">
                    {Object.entries(resCosts).map(([res, cost]) => (
                      <button
                        key={res}
                        className={`pw-res-btn ${payRes === res ? 'active' : ''}`}
                        onClick={() => setPayRes(res)}
                        disabled={spinning}
                      >
                        <ResIcon res={res} size={14} /> {cost.toLocaleString()}
                      </button>
                    ))}
                  </div>
                  <div className="pw-buttons">
                    <button
                      className={`pw-spin-btn pw-spin-btn--res-${payRes}`}
                      disabled={spinning || !canAffordPaid}
                      onClick={() => doSpin('paid', payRes, multiCount)}
                    >
                      <ResIcon res={payRes} size={14} /> {t('fair.spin')} {multiCount}x ({(resCosts[payRes] * multiCount).toLocaleString()})
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}

      {sub === 'shop' && (
        <div className="pw-shop">
          <div className="pw-shop__title"><UiIcon id="currency_ton" size={16} /> {t('fair.shopTitle')}</div>
          <div className="pw-shop__desc">{t('fair.shopDesc')}</div>
          {buyMsg && (
            <div className={`fair-result ${buyMsg.ok ? 'fair-result--win' : 'fair-result--lose'}`} style={{ marginBottom: 8 }}>
              {buyMsg.text}
            </div>
          )}
          <div className="pw-shop__packs">
            {packs.map(p => {
              const base = p.spins - (p.bonus || 0);
              const perSpin = (p.price / p.spins * 100).toFixed(1);
              const isBig = p.price >= 5;
              return (
                <div key={p.id} className={`pw-shop__pack ${isBig ? 'pw-shop__pack--premium' : ''}`}>
                  <div className="pw-shop__pack-info">
                    <span className="pw-shop__pack-spins"><UiIcon id="spin_paid" size={14} /> {p.spins} {t('fair.spins')}</span>
                    <span className="pw-shop__pack-label">
                      {p.bonus > 0
                        ? `${base} + ${p.bonus} ${t('fair.bonusSpins')}`
                        : `${p.spins} ${t('fair.spinsLabel')}`
                      }
                    </span>
                    <span className="pw-shop__pack-per">{perSpin} GRAM / 100 {t('fair.spins')}</span>
                  </div>
                  <button
                    className="pw-shop__buy-btn"
                    disabled={tons < p.price}
                    onClick={() => handleBuyPack(p)}
                  >
                    <UiIcon id="currency_ton" size={14} /> {p.price} GRAM
                  </button>
                </div>
              );
            })}
          </div>
          <div className="pw-shop__balance">
            <UiIcon id="currency_ton" size={14} /> {(+tons).toFixed(2)} GRAM &nbsp;|&nbsp; <UiIcon id="spin_paid" size={14} /> {t('fair.spins')}: {paidSpins}
          </div>
          <a className="pw-shop__tos" href={t('tos.link')} target="_blank" rel="noopener noreferrer">
            {t('fair.tosNotice')}
          </a>

          {confirmPack && (
            <div className="rolls-confirm-overlay" onClick={() => setConfirmPack(null)}>
              <div className="rolls-confirm-dialog" onClick={e => e.stopPropagation()}>
                <div className="rolls-confirm__icon"><UiIcon id="spin_paid" size={36} /></div>
                <div className="rolls-confirm__title">{t('fair.confirmTonPurchase')}</div>
                <div className="rolls-confirm__desc">
                  {confirmPack.bonus > 0
                    ? `${confirmPack.spins - confirmPack.bonus} + ${confirmPack.bonus} ${t('fair.bonusSpins')} = ${confirmPack.spins} ${t('fair.spins')}`
                    : `${confirmPack.spins} ${t('fair.spins')}`
                  }
                </div>
                <div className="rolls-confirm__amounts">
                  <span><UiIcon id="currency_ton" size={16} /> {confirmPack.price} GRAM</span>
                </div>
                <div className="rolls-confirm__buttons">
                  <button className="rolls-confirm__btn rolls-confirm__btn--cancel" onClick={() => setConfirmPack(null)}>{t('fair.cancel')}</button>
                  <button className="rolls-confirm__btn rolls-confirm__btn--confirm" onClick={() => { executeBuyPack(confirmPack.id); setConfirmPack(null); }}>{t('fair.confirmBuy')}</button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════
//  ROLLS — resource roulette
// ═══════════════════════════════════════

const PLAYER_COLORS = ['#f472b6','#60a5fa','#4ade80','#fbbf24','#a78bfa','#f87171','#34d399','#fb923c','#38bdf8','#e879f9'];

const ROLLS_PRESETS = [
  { res: 'gold', amount: '500', bet: { gold: 500, food: 0, wood: 0, ore: 0 } },
  { res: 'gold', amount: '2K',  bet: { gold: 2000, food: 0, wood: 0, ore: 0 } },
  { res: 'gold', amount: '5K',  bet: { gold: 5000, food: 0, wood: 0, ore: 0 } },
  { res: 'food', amount: '2K',  bet: { gold: 0, food: 2000, wood: 0, ore: 0 } },
  { res: 'wood', amount: '2K',  bet: { gold: 0, food: 0, wood: 2000, ore: 0 } },
  { res: 'ore',  amount: '1K',  bet: { gold: 0, food: 0, wood: 0, ore: 1000 } },
  { label: 'ALL-IN', allIn: true },
];

function RollsTab({ rolls, resources, onJoin, onRefresh, t }) {
  // Oleg 2026-08-14: порог минимума отменён — ставить можно в 0 (склад грабежа для PvP).
  const RES_MIN_FLOOR = 0;
  const spendable = (res) => Math.max(0, Math.floor((resources?.[res] || 0) - RES_MIN_FLOOR));
  const [bet, setBet] = useState({ gold: 0, food: 0, wood: 0, ore: 0 });
  const [spinning, setSpinning] = useState(false);
  const [preSpinReady, setPreSpinReady] = useState(false);
  const [showResult, setShowResult] = useState(null);
  const [frozenPlayers, setFrozenPlayers] = useState(null);
  const [rotation, setRotation] = useState(0);
  const [error, setError] = useState(null);
  const [showCustom, setShowCustom] = useState(false);
  const [confirmAllIn, setConfirmAllIn] = useState(false);
  const [joining, setJoining] = useState(false);
  const prevRotRef = useRef(0);
  const mountedAtRef = useRef(Date.now());
  const lastResultIdRef = useRef(rolls?.lastResult?.round?.id || null);

  const round = rolls?.round;
  const rates = rolls?.rates || { gold: 1, food: 0.5, wood: 0.8, ore: 1.5 };
  const lastResult = rolls?.lastResult;
  const maxPlayers = rolls?.maxPlayers || 10;
  const minEquiv = rolls?.minGoldEquiv || 100;

  const isIn = round?.players?.some(p => p.isYou);
  const players = round?.players || [];

  const betEquiv = Math.floor(
    (bet.gold || 0) + (bet.food || 0) * rates.food + (bet.wood || 0) * rates.wood + (bet.ore || 0) * rates.ore
  );

  // owner 2026-08-10 (Oleg): ставку можно покрыть только из «излишка» над порогом 50 000
  const canAffordBet = (b) =>
    (b.gold || 0) <= spendable('gold') && (b.food || 0) <= spendable('food') &&
    (b.wood || 0) <= spendable('wood') && (b.ore || 0) <= spendable('ore');

  const canBet = canAffordBet(bet) && betEquiv > 0 && round?.status === 'open';
  const canJoin = !isIn && canBet && betEquiv >= minEquiv && players.length < maxPlayers;
  const canAdd = isIn && canBet;

  useEffect(() => {
    if (spinning || preSpinReady || showResult) return;
    const iv = setInterval(() => { onRefresh?.(); }, 3000);
    return () => clearInterval(iv);
  }, [spinning, preSpinReady, showResult, onRefresh]);

  useEffect(() => {
    if (!showResult) return;
    const timer = setTimeout(() => { setShowResult(null); onRefresh?.(); }, 8000);
    return () => clearTimeout(timer);
  }, [showResult]);

  const [countdown, setCountdown] = useState('');
  const [cooldownCountdown, setCooldownCountdown] = useState('');
  const lastTickRef = useRef(0);
  useEffect(() => {
    if (!round?.endsAt) { setCountdown(''); return; }
    const tick = () => {
      const left = Math.max(0, round.endsAt - Date.now());
      if (left <= 0) { setCountdown('0s'); return; }
      const secs = Math.ceil(left / 1000);
      setCountdown(`${secs}s`);
      if (secs <= 5 && secs !== lastTickRef.current) {
        lastTickRef.current = secs;
        playSound('tick');
      }
    };
    tick();
    const iv = setInterval(tick, 500);
    return () => clearInterval(iv);
  }, [round?.endsAt]);

  const cdFiredRef = useRef(false);
  useEffect(() => {
    cdFiredRef.current = false;
  }, [rolls?.cooldownUntil]);

  useEffect(() => {
    const cdUntil = rolls?.cooldownUntil;
    if (!cdUntil || round) { setCooldownCountdown(''); return; }
    const tick = () => {
      const left = Math.max(0, cdUntil - Date.now() + 3000);
      if (left <= 0) {
        setCooldownCountdown('');
        if (!cdFiredRef.current) { cdFiredRef.current = true; onRefresh?.(); }
        return;
      }
      setCooldownCountdown(`${Math.ceil(left / 1000)}s`);
    };
    tick();
    const iv = setInterval(tick, 500);
    return () => clearInterval(iv);
  }, [rolls?.cooldownUntil, round]);

  // Phase 1: freeze players and show wheel when result arrives
  useEffect(() => {
    const rid = lastResult?.round?.id;
    if (!rid || rid === lastResultIdRef.current) return;
    if (!(lastResult?.finished || lastResult?.refunded) || showResult || spinning || preSpinReady) return;

    const resultAge = Date.now() - (lastResult.finishedAt || 0);
    if (resultAge > 60_000 || (lastResult.finishedAt && lastResult.finishedAt < mountedAtRef.current)) {
      lastResultIdRef.current = rid;
      return;
    }

    lastResultIdRef.current = rid;

    if (lastResult.refunded) {
      playSound('lose');
      setShowResult(lastResult);
      return;
    }

    const rPlayers = lastResult.round?.players || [];
    if (rPlayers.length > 1) {
      setFrozenPlayers(rPlayers);
      setPreSpinReady(true);
    } else {
      playSound('lose');
      setShowResult(lastResult);
    }
  }, [lastResult?.round?.id]);

  // Phase 2: once wheel is rendered with frozen players, start the spin
  useEffect(() => {
    if (!preSpinReady || !frozenPlayers?.length || !lastResult?.winner) return;

    const rPlayers = frozenPlayers;
    const winIdx = lastResult.winner.index ?? 0;

    const raf = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setSpinning(true);
        playSound('spin');
        const totalW = rPlayers.reduce((s, p) => s + (p.share || 1), 0);
        let cum = 0;
        for (let i = 0; i < winIdx; i++) cum += (rPlayers[i].share || 1);
        const winMid = cum + (rPlayers[winIdx]?.share || 1) / 2;
        const targetPct = winMid / totalW;
        const targetAngle = 360 - targetPct * 360;
        const fullSpins = 360 * (6 + Math.floor(Math.random() * 3));
        const prev = prevRotRef.current;
        const finalRot = prev + fullSpins + targetAngle - (prev % 360);
        prevRotRef.current = finalRot;
        setRotation(finalRot);
        setTimeout(() => {
          setSpinning(false);
          setPreSpinReady(false);
          setFrozenPlayers(null);
          playSound(lastResult.refunded ? 'lose' : 'win');
          setShowResult(lastResult);
        }, 4500);
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [preSpinReady]);

  const doJoin = async (b) => {
    if (joining) return;
    setJoining(true);
    setError(null);
    try {
      playSound('bet');
      const r = await onJoin(b.gold || 0, b.food || 0, b.wood || 0, b.ore || 0, 0);
      if (r?.error) { setError(r.error); return; }
      playSound('join');
      setBet({ gold: 0, food: 0, wood: 0, ore: 0 });
      if (!r?.added) setShowCustom(false);
    } catch (e) { setError(e.message); } finally { setJoining(false); }
  };

  const handlePreset = (p) => {
    if (joining) return;
    if (p.allIn) {
      setConfirmAllIn(true);
      return;
    }
    doJoin(p.bet);
  };

  const executeAllIn = () => {
    setConfirmAllIn(false);
    const b = {
      gold: spendable('gold'),
      food: spendable('food'),
      wood: spendable('wood'),
      ore: spendable('ore'),
    };
    doJoin(b);
  };

  const presetEquiv = (p) => {
    if (p.allIn) {
      return Math.floor(
        spendable('gold') + spendable('food') * rates.food +
        spendable('wood') * rates.wood + spendable('ore') * rates.ore
      );
    }
    const b = p.bet;
    return Math.floor((b.gold||0) + (b.food||0)*rates.food + (b.wood||0)*rates.wood + (b.ore||0)*rates.ore);
  };

  const setMax = (res) => setBet(prev => ({ ...prev, [res]: spendable(res) }));

  const buildSectors = (playerList) => {
    if (!playerList?.length) return [];
    return playerList.map((p, i) => ({
      id: p.id, label: p.name,
      icon: p.name?.charAt(0)?.toUpperCase() || '?',
      color: PLAYER_COLORS[i % PLAYER_COLORS.length],
      weight: p.share || 1,
    }));
  };

  const visiblePlayers = frozenPlayers || (spinning ? (lastResult?.round?.players || players) : players);
  const sectors = buildSectors(visiblePlayers.length > 0 ? visiblePlayers : players);

  const showingOldRound = spinning || preSpinReady || showResult;
  const resultRound = lastResult?.round;
  const displayPlayers = showingOldRound ? (frozenPlayers || resultRound?.players || players) : players;
  const displayPot = showingOldRound ? (resultRound?.pot || round?.pot || {}) : (round?.pot || {});
  const displayTotalEquiv = showingOldRound ? (resultRound?.totalGoldEquiv || round?.totalGoldEquiv || 0) : (round?.totalGoldEquiv || 0);

  const fmtR = (v) => Math.floor(v || 0).toLocaleString();

  const isWinner = showResult && !showResult.refunded && showResult.winner;
  const isLoser = showResult && !showResult.refunded && showResult.winner && !showResult.winner?.isYou;

  return (
    <div className={`fair-game rolls-wrap ${isWinner && showResult.winner?.isYou ? 'rolls-wrap--you-won' : ''} ${isLoser ? 'rolls-wrap--you-lost' : ''}`}>
      {confirmAllIn && (
        <div className="rolls-confirm-overlay" onClick={() => setConfirmAllIn(false)}>
          <div className="rolls-confirm-dialog" onClick={e => e.stopPropagation()}>
              <div className="rolls-confirm__icon"><UiIcon id="roll_fire" size={36} /></div>
            <div className="rolls-confirm__title">{t('fair.confirmAllIn')}</div>
            <div className="rolls-confirm__desc">
              {t('fair.confirmAllInDesc')}
            </div>
            <div className="rolls-confirm__amounts">
              {(resources?.gold || 0) > 0 && <span><ResIcon res="gold" size={14} /> {fmtR(resources.gold)}</span>}
              {(resources?.food || 0) > 0 && <span><ResIcon res="food" size={14} /> {fmtR(resources.food)}</span>}
              {(resources?.wood || 0) > 0 && <span><ResIcon res="wood" size={14} /> {fmtR(resources.wood)}</span>}
              {(resources?.ore || 0) > 0 && <span><ResIcon res="ore" size={14} /> {fmtR(resources.ore)}</span>}
            </div>
            <div className="rolls-confirm__equiv">≈ <ResIcon res="gold" size={14} /> {fmtR(presetEquiv({ allIn: true }))}</div>
            <div className="rolls-confirm__buttons">
              <button className="rolls-confirm__btn rolls-confirm__btn--cancel" onClick={() => setConfirmAllIn(false)}>{t('fair.cancel')}</button>
              <button className="rolls-confirm__btn rolls-confirm__btn--confirm" onClick={executeAllIn}>{t('fair.confirmAllInBtn')}</button>
            </div>
          </div>
        </div>
      )}

      <div className="fair-game__title"><UiIcon id="fair_rolls" size={20} /> {t('fair.rollsTitle')}</div>
      <div className="fair-game__desc">{t('fair.rollsDesc')}</div>

      {showResult && !spinning && (
        <div className={`rolls-result ${showResult.refunded ? 'rolls-result--refund' : (showResult.winner?.isYou ? 'rolls-result--you-win' : 'rolls-result--you-lose')}`}>
          {showResult.refunded ? (
            <>
              <div className="rolls-result__icon"><UiIcon id="roll_refund" size={56} /></div>
              <div className="rolls-result__title">{t('fair.rollsRefunded')}</div>
              <button className="rolls-dismiss" onClick={() => setShowResult(null)}>{t('fair.ok')}</button>
            </>
          ) : showResult.winner?.isYou ? (
            <>
              <div className="rolls-result__confetti" aria-hidden="true">
                {Array.from({length: 20}, (_, i) => <span key={i} className="pw-confetti__piece" style={{'--i': i}} />)}
              </div>
              <div className="rolls-result__icon rolls-result__icon--trophy"><UiIcon id="roll_trophy" size={56} /></div>
              <div className="rolls-result__title rolls-result__title--win">{t('fair.winner')}</div>
              <div className="rolls-result__winner">{showResult.winner?.name}</div>
              <div className="rolls-result__prize">
                {t('fair.rollsPrize')}:
                {showResult.prize?.gold > 0 && <span><ResIcon res="gold" size={14} /> {fmtR(showResult.prize.gold)}</span>}
                {showResult.prize?.food > 0 && <span><ResIcon res="food" size={14} /> {fmtR(showResult.prize.food)}</span>}
                {showResult.prize?.wood > 0 && <span><ResIcon res="wood" size={14} /> {fmtR(showResult.prize.wood)}</span>}
                {showResult.prize?.ore > 0 && <span><ResIcon res="ore" size={14} /> {fmtR(showResult.prize.ore)}</span>}
                {showResult.prize?.tons > 0 && <span><UiIcon id="currency_ton" size={14} /> {(+showResult.prize.tons).toFixed(2)}</span>}
              </div>
              <button className="rolls-dismiss rolls-dismiss--win" onClick={() => { setShowResult(null); onRefresh?.(); }}>{t('fair.ok')}</button>
            </>
          ) : (
            <>
              <div className="rolls-result__icon"><UiIcon id="roll_lose" size={56} /></div>
              <div className="rolls-result__title rolls-result__title--lose">{t('fair.winner')}</div>
              <div className="rolls-result__winner">{showResult.winner?.name}</div>
              <div className="rolls-result__prize">
                {t('fair.rollsPrize')}:
                {showResult.prize?.gold > 0 && <span><ResIcon res="gold" size={14} /> {fmtR(showResult.prize.gold)}</span>}
                {showResult.prize?.food > 0 && <span><ResIcon res="food" size={14} /> {fmtR(showResult.prize.food)}</span>}
                {showResult.prize?.wood > 0 && <span><ResIcon res="wood" size={14} /> {fmtR(showResult.prize.wood)}</span>}
                {showResult.prize?.ore > 0 && <span><ResIcon res="ore" size={14} /> {fmtR(showResult.prize.ore)}</span>}
                {showResult.prize?.tons > 0 && <span><UiIcon id="currency_ton" size={14} /> {(+showResult.prize.tons).toFixed(2)}</span>}
              </div>
              <button className="rolls-dismiss" onClick={() => { setShowResult(null); onRefresh?.(); }}>{t('fair.ok')}</button>
            </>
          )}
        </div>
      )}

      {sectors.length > 0 && (
        <SpinWheelVisual
          sectors={sectors}
          spinning={spinning}
          rotation={rotation}
          duration={4000}
          weighted
          showWin={showResult && !showResult.refunded && showResult.winner?.isYou}
          showLose={isLoser}
        />
      )}

      <div className="rolls-header">
        {round?.endsAt && countdown ? (
          <span className={`rolls-timer ${parseInt(countdown) <= 10 ? 'rolls-timer--urgent' : ''} ${parseInt(countdown) <= 5 ? 'rolls-timer--critical' : ''}`}><UiIcon id="roll_timer" size={13} /> {t('fair.rollsTimer')}: {countdown}</span>
        ) : <span />}
        <span style={{fontSize:12,color:'#888'}}>{displayPlayers.length}/{maxPlayers}</span>
      </div>

      {displayPlayers.length > 0 && (
        <>
          <div className="rolls-pot">
            {displayPot.gold > 0 && <span><ResIcon res="gold" size={14} /> {fmtR(displayPot.gold)}</span>}
            {displayPot.food > 0 && <span><ResIcon res="food" size={14} /> {fmtR(displayPot.food)}</span>}
            {displayPot.wood > 0 && <span><ResIcon res="wood" size={14} /> {fmtR(displayPot.wood)}</span>}
            {displayPot.ore > 0 && <span><ResIcon res="ore" size={14} /> {fmtR(displayPot.ore)}</span>}
            {displayPot.tons > 0 && <span><UiIcon id="currency_ton" size={14} /> {(+displayPot.tons).toFixed(2)}</span>}
            <span style={{color:'#fbbf24'}}>≈ <ResIcon res="gold" size={14} /> {fmtR(displayTotalEquiv)}</span>
          </div>
          <div className="rolls-players-list">
            {displayPlayers.map((p, i) => (
              <div key={p.id} className={`rolls-player-row ${p.isYou ? 'you' : ''}`}>
                <div className="rolls-player-dot" style={{background: PLAYER_COLORS[i % PLAYER_COLORS.length]}} />
                {p.avatarUrl ? (
                  <img src={p.avatarUrl} className="rolls-player-avatar" alt="" />
                ) : (
                  <span className="rolls-player-avatar-placeholder">{(p.name || '?').charAt(0).toUpperCase()}</span>
                )}
                <span className="rolls-player-name">{p.isYou ? <><UiIcon id="roll_you" size={13} /> {t('fair.you')}</> : p.name}</span>
                <span className="rolls-player-equiv"><ResIcon res="gold" size={12} /> {fmtR(p.goldEquiv)}</span>
                <span className="rolls-player-share">{p.share}%</span>
              </div>
            ))}
          </div>
        </>
      )}

      {round?.status === 'open' && !spinning && (
        <div className="rolls-bet-form">
          {error && <div style={{fontSize:12,color:'#f87171',textAlign:'center',marginBottom:6}}>{error}</div>}

          {isIn && (
            <div className="rolls-in-badge">{t('fair.rollsYouAreIn')}</div>
          )}

          {!isIn && (
            <div className="rolls-presets">
              {ROLLS_PRESETS.map((p, i) => {
                const eq = presetEquiv(p);
                const affordable = !joining && (p.allIn ? eq >= minEquiv : canAffordBet(p.bet) && eq >= minEquiv);
                return (
                  <button key={i} className={`rolls-preset ${p.allIn ? 'rolls-preset--allin' : ''}`}
                    disabled={!affordable} onClick={() => handlePreset(p)}>
                    <span className="rolls-preset__label">{p.res ? <><ResIcon res={p.res} size={14} /> {p.amount}</> : p.isTon ? <><UiIcon id="currency_ton" size={14} /> {p.amount}</> : p.label}</span>
                    <span className="rolls-preset__equiv">≈<ResIcon res="gold" size={11} />{eq >= 1000 ? (eq/1000).toFixed(1)+'K' : eq}</span>
                  </button>
                );
              })}
            </div>
          )}

          <button className="rolls-custom-toggle" onClick={() => setShowCustom(!showCustom)}>
            {showCustom ? '▲' : '▼'} {isIn ? t('fair.rollsAddMore') : t('fair.rollsContribute')}
          </button>

          {showCustom && (
            <>
              {[
                { res: 'gold', rate: 1 },
                { res: 'food', rate: rates.food },
                { res: 'wood', rate: rates.wood },
                { res: 'ore',  rate: rates.ore },
              ].map(({ res, rate }) => (
                <div key={res} className="rolls-bet-row">
                  <span className="rolls-bet-icon"><ResIcon res={res} size={16} /></span>
                  <input
                    type="number" className="rolls-bet-input" min={0}
                    max={spendable(res)}
                    value={bet[res] || ''} placeholder="0"
                    onChange={e => setBet(prev => ({ ...prev, [res]: Math.max(0, Math.min(Math.floor(+e.target.value || 0), spendable(res))) }))}
                  />
                  <button className="rolls-bet-max" onClick={() => setMax(res)}>MAX</button>
                  {res !== 'gold' && <span className="rolls-bet-rate">1={rate.toFixed(2)}<ResIcon res="gold" size={11} /></span>}
                </div>
              ))}
              <div className="rolls-bet-total">
                <span className="rolls-bet-total__label">{t('fair.rollsGoldEquiv')}:</span>
                <span className="rolls-bet-total__val"><ResIcon res="gold" size={14} /> {fmtR(betEquiv)}</span>
              </div>
              {!isIn && betEquiv > 0 && betEquiv < minEquiv && (
                <div style={{fontSize:11,color:'#f87171',textAlign:'center'}}>{t('fair.rollsMinBet')}</div>
              )}
              <button className="rolls-join-btn" disabled={joining || (isIn ? !canAdd : !canJoin)} onClick={() => doJoin(bet)}>
                {joining ? '⏳' : isIn ? <>➕ {t('fair.rollsAddMore')}</> : <><UiIcon id="fair_rolls" size={14} /> {t('fair.rollsJoin')}</>}
              </button>
            </>
          )}
        </div>
      )}

      {!round && !showResult && !spinning && !preSpinReady && !frozenPlayers && (
        <div className="rolls-waiting">
          {cooldownCountdown
            ? `⏳ ${t('fair.rollsNextIn')} ${cooldownCountdown}`
            : t('fair.rollsNextSoon')}
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════
//  GRAM ROLLS TAB
// ═══════════════════════════════════════

const TON_ROLLS_PRESETS = [
  { amount: 0.5, label: '0.5' },
  { amount: 1, label: '1' },
  { amount: 2, label: '2' },
  { amount: 5, label: '5' },
  { amount: 10, label: '10' },
  { label: 'ALL-IN', allIn: true },
];

function TonRollsTab({ tonRolls, playerTons, onJoin, onRefresh, t }) {
  const [betAmount, setBetAmount] = useState('');
  const [spinning, setSpinning] = useState(false);
  const [preSpinReady, setPreSpinReady] = useState(false);
  const [showResult, setShowResult] = useState(null);
  const [frozenPlayers, setFrozenPlayers] = useState(null);
  const [rotation, setRotation] = useState(0);
  const [error, setError] = useState(null);
  const [confirmBet, setConfirmBet] = useState(null);
  const [joining, setJoining] = useState(false);
  const prevRotRef = useRef(0);
  const mountedAtRef = useRef(Date.now());
  const lastResultIdRef = useRef(tonRolls?.lastResult?.round?.id || null);

  const round = tonRolls?.round;
  const lastResult = tonRolls?.lastResult;
  const maxPlayers = tonRolls?.maxPlayers || 10;
  const minBet = tonRolls?.minBet || 0.1;

  const isIn = round?.players?.some(p => p.isYou);
  const players = round?.players || [];
  const tons = Math.max(0, +(+betAmount || 0).toFixed(4));
  const canAfford = tons > 0 && tons <= (playerTons || 0);
  const canJoin = !isIn && canAfford && tons >= minBet && round?.status === 'open' && players.length < maxPlayers;
  const canAdd = isIn && canAfford && round?.status === 'open';

  useEffect(() => {
    if (spinning || preSpinReady || showResult) return;
    const iv = setInterval(() => { onRefresh?.(); }, 3000);
    return () => clearInterval(iv);
  }, [spinning, preSpinReady, showResult, onRefresh]);

  useEffect(() => {
    if (!showResult) return;
    const timer = setTimeout(() => { setShowResult(null); onRefresh?.(); }, 8000);
    return () => clearTimeout(timer);
  }, [showResult]);

  const [countdown, setCountdown] = useState('');
  const [cooldownCountdown, setCooldownCountdown] = useState('');
  const lastTickRef = useRef(0);

  useEffect(() => {
    if (!round?.endsAt) { setCountdown(''); return; }
    const tick = () => {
      const left = Math.max(0, round.endsAt - Date.now());
      if (left <= 0) { setCountdown('0s'); return; }
      const secs = Math.ceil(left / 1000);
      setCountdown(`${secs}s`);
      if (secs <= 5 && secs !== lastTickRef.current) { lastTickRef.current = secs; playSound('tick'); }
    };
    tick();
    const iv = setInterval(tick, 500);
    return () => clearInterval(iv);
  }, [round?.endsAt]);

  const cdFiredRef = useRef(false);
  useEffect(() => {
    cdFiredRef.current = false;
  }, [tonRolls?.cooldownUntil]);

  useEffect(() => {
    const cdUntil = tonRolls?.cooldownUntil;
    if (!cdUntil || round) { setCooldownCountdown(''); return; }
    const tick = () => {
      const left = Math.max(0, cdUntil - Date.now() + 3000);
      if (left <= 0) {
        setCooldownCountdown('');
        if (!cdFiredRef.current) { cdFiredRef.current = true; onRefresh?.(); }
        return;
      }
      setCooldownCountdown(`${Math.ceil(left / 1000)}s`);
    };
    tick();
    const iv = setInterval(tick, 500);
    return () => clearInterval(iv);
  }, [tonRolls?.cooldownUntil, round]);

  useEffect(() => {
    const rid = lastResult?.round?.id;
    if (!rid || rid === lastResultIdRef.current) return;
    if (!(lastResult?.finished || lastResult?.refunded) || showResult || spinning || preSpinReady) return;
    const resultAge = Date.now() - (lastResult.finishedAt || 0);
    if (resultAge > 60_000 || (lastResult.finishedAt && lastResult.finishedAt < mountedAtRef.current)) {
      lastResultIdRef.current = rid;
      return;
    }
    lastResultIdRef.current = rid;
    if (lastResult.refunded) { playSound('lose'); setShowResult(lastResult); return; }
    const rPlayers = lastResult.round?.players || [];
    if (rPlayers.length > 1) { setFrozenPlayers(rPlayers); setPreSpinReady(true); }
    else { playSound('lose'); setShowResult(lastResult); }
  }, [lastResult?.round?.id]);

  useEffect(() => {
    if (!preSpinReady || !frozenPlayers?.length || !lastResult?.winner) return;
    const rPlayers = frozenPlayers;
    const winIdx = lastResult.winner.index ?? 0;
    const raf = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setSpinning(true);
        playSound('spin');
        const totalW = rPlayers.reduce((s, p) => s + (p.share || 1), 0);
        let cum = 0;
        for (let i = 0; i < winIdx; i++) cum += (rPlayers[i].share || 1);
        const winMid = cum + (rPlayers[winIdx]?.share || 1) / 2;
        const targetPct = winMid / totalW;
        const targetAngle = 360 - targetPct * 360;
        const fullSpins = 360 * (6 + Math.floor(Math.random() * 3));
        const prev = prevRotRef.current;
        const finalRot = prev + fullSpins + targetAngle - (prev % 360);
        prevRotRef.current = finalRot;
        setRotation(finalRot);
        setTimeout(() => {
          setSpinning(false); setPreSpinReady(false); setFrozenPlayers(null);
          playSound(lastResult.refunded ? 'lose' : 'win');
          setShowResult(lastResult);
        }, 4500);
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [preSpinReady]);

  const doJoin = async (amount) => {
    if (joining) return;
    setJoining(true);
    setError(null);
    try {
      playSound('bet');
      const r = await onJoin(amount);
      if (r?.error) { setError(r.error); return; }
      playSound('join');
      setBetAmount('');
    } catch (e) { setError(e.message); } finally { setJoining(false); }
  };

  const handlePreset = (p) => {
    if (joining) return;
    if (p.allIn) {
      const allInAmount = +(playerTons || 0).toFixed(4);
      if (allInAmount >= minBet) setConfirmBet({ amount: allInAmount, isAllIn: true });
      return;
    }
    if (p.amount <= (playerTons || 0)) setConfirmBet({ amount: p.amount, isAllIn: false });
  };

  const executeConfirmedBet = () => {
    if (!confirmBet || joining) return;
    doJoin(confirmBet.amount);
    setConfirmBet(null);
  };

  const visiblePlayers = frozenPlayers || (spinning ? (lastResult?.round?.players || players) : players);
  const sectors = visiblePlayers.length > 0
    ? visiblePlayers.map((p, i) => ({ id: p.id, label: p.name, icon: p.name?.charAt(0)?.toUpperCase() || '?', color: PLAYER_COLORS[i % PLAYER_COLORS.length], weight: p.share || 1 }))
    : [];

  const showingOldRound = spinning || preSpinReady || showResult;
  const resultRound = lastResult?.round;
  const displayPlayers = showingOldRound ? (frozenPlayers || resultRound?.players || players) : players;
  const displayPot = showingOldRound ? (resultRound?.pot ?? round?.pot ?? 0) : (round?.pot ?? 0);

  const isWinner = showResult && !showResult.refunded && showResult.winner;
  const isLoser = showResult && !showResult.refunded && showResult.winner && !showResult.winner?.isYou;

  return (
    <div className={`fair-game rolls-wrap ${isWinner && showResult.winner?.isYou ? 'rolls-wrap--you-won' : ''} ${isLoser ? 'rolls-wrap--you-lost' : ''}`}>
      {confirmBet && (
        <div className="rolls-confirm-overlay" onClick={() => setConfirmBet(null)}>
          <div className="rolls-confirm-dialog" onClick={e => e.stopPropagation()}>
            <div className="rolls-confirm__icon">{confirmBet.isAllIn ? <UiIcon id="roll_fire" size={36} /> : <UiIcon id="currency_ton" size={36} />}</div>
            <div className="rolls-confirm__title">
              {confirmBet.isAllIn ? t('fair.confirmAllIn') : t('fair.confirmTonBet')}
            </div>
            <div className="rolls-confirm__desc">
              {confirmBet.isAllIn ? t('fair.confirmAllInDesc') : t('fair.confirmTonBetDesc')}
            </div>
            <div className="rolls-confirm__amounts">
              <span><UiIcon id="currency_ton" size={16} /> {(+confirmBet.amount).toFixed(2)}</span>
            </div>
            <div className="rolls-confirm__buttons">
              <button className="rolls-confirm__btn rolls-confirm__btn--cancel" onClick={() => setConfirmBet(null)}>{t('fair.cancel')}</button>
              <button className="rolls-confirm__btn rolls-confirm__btn--confirm" onClick={executeConfirmedBet}>
                {confirmBet.isAllIn ? t('fair.confirmAllInBtn') : t('fair.confirmBet')}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="fair-game__title">💎 {t('fair.tonRollsTitle')}</div>
      <div className="fair-game__desc">{t('fair.tonRollsDesc')}</div>

      {showResult && !spinning && (
        <div className={`rolls-result ${showResult.refunded ? 'rolls-result--refund' : (showResult.winner?.isYou ? 'rolls-result--you-win' : 'rolls-result--you-lose')}`}>
          {showResult.refunded ? (
            <>
              <div className="rolls-result__icon"><UiIcon id="roll_refund" size={56} /></div>
              <div className="rolls-result__title">{t('fair.rollsRefunded')}</div>
              <button className="rolls-dismiss" onClick={() => setShowResult(null)}>{t('fair.ok')}</button>
            </>
          ) : showResult.winner?.isYou ? (
            <>
              <div className="rolls-result__confetti" aria-hidden="true">
                {Array.from({length: 20}, (_, i) => <span key={i} className="pw-confetti__piece" style={{'--i': i}} />)}
              </div>
              <div className="rolls-result__icon rolls-result__icon--trophy"><UiIcon id="roll_trophy" size={56} /></div>
              <div className="rolls-result__title rolls-result__title--win">{t('fair.winner')}</div>
              <div className="rolls-result__winner">{showResult.winner?.name}</div>
              <div className="rolls-result__prize">
                {t('fair.rollsPrize')}: <UiIcon id="currency_ton" size={14} /> {(+showResult.prize).toFixed(2)}
              </div>
              <button className="rolls-dismiss rolls-dismiss--win" onClick={() => { setShowResult(null); onRefresh?.(); }}>{t('fair.ok')}</button>
            </>
          ) : (
            <>
              <div className="rolls-result__icon"><UiIcon id="roll_lose" size={56} /></div>
              <div className="rolls-result__title rolls-result__title--lose">{t('fair.winner')}</div>
              <div className="rolls-result__winner">{showResult.winner?.name}</div>
              <div className="rolls-result__prize">
                {t('fair.rollsPrize')}: <UiIcon id="currency_ton" size={14} /> {(+showResult.prize).toFixed(2)}
              </div>
              <button className="rolls-dismiss" onClick={() => { setShowResult(null); onRefresh?.(); }}>{t('fair.ok')}</button>
            </>
          )}
        </div>
      )}

      {sectors.length > 0 && (
        <SpinWheelVisual sectors={sectors} spinning={spinning} rotation={rotation} duration={4000} weighted
          showWin={showResult && !showResult.refunded && showResult.winner?.isYou} showLose={isLoser} />
      )}

      <div className="rolls-header">
        {round?.endsAt && countdown ? (
          <span className={`rolls-timer ${parseInt(countdown) <= 10 ? 'rolls-timer--urgent' : ''} ${parseInt(countdown) <= 5 ? 'rolls-timer--critical' : ''}`}><UiIcon id="roll_timer" size={13} /> {t('fair.rollsTimer')}: {countdown}</span>
        ) : <span />}
        <span style={{fontSize:12,color:'#888'}}>{displayPlayers.length}/{maxPlayers}</span>
      </div>

      {displayPlayers.length > 0 && (
        <>
          <div className="rolls-pot">
            <span><UiIcon id="currency_ton" size={16} /> {(+displayPot).toFixed(2)}</span>
          </div>
          <div className="rolls-players-list">
            {displayPlayers.map((p, i) => (
              <div key={p.id} className={`rolls-player-row ${p.isYou ? 'you' : ''}`}>
                <div className="rolls-player-dot" style={{background: PLAYER_COLORS[i % PLAYER_COLORS.length]}} />
                {p.avatarUrl ? (
                  <img src={p.avatarUrl} className="rolls-player-avatar" alt="" />
                ) : (
                  <span className="rolls-player-avatar-placeholder">{(p.name || '?').charAt(0).toUpperCase()}</span>
                )}
                <span className="rolls-player-name">{p.isYou ? <><UiIcon id="roll_you" size={13} /> {t('fair.you')}</> : p.name}</span>
                <span className="rolls-player-equiv"><UiIcon id="currency_ton" size={12} /> {(+p.contributed).toFixed(2)}</span>
                <span className="rolls-player-share">{p.share}%</span>
              </div>
            ))}
          </div>
        </>
      )}

      {round?.status === 'open' && !spinning && (
        <div className="rolls-bet-form">
          {error && <div style={{fontSize:12,color:'#f87171',textAlign:'center',marginBottom:6}}>{error}</div>}

          {isIn && <div className="rolls-in-badge">{t('fair.rollsYouAreIn')}</div>}

          {!isIn && (
            <div className="rolls-presets">
              {TON_ROLLS_PRESETS.map((p, i) => {
                const affordable = !joining && (p.allIn ? (playerTons || 0) >= minBet : (playerTons || 0) >= p.amount);
                return (
                  <button key={i} className={`rolls-preset ${p.allIn ? 'rolls-preset--allin' : ''}`}
                    disabled={!affordable} onClick={() => handlePreset(p)}>
                    <span className="rolls-preset__label">
                      {p.allIn ? p.label : <><UiIcon id="currency_ton" size={14} /> {p.label}</>}
                    </span>
                    {p.allIn && <span className="rolls-preset__equiv"><UiIcon id="roll_fire" size={14} /></span>}
                  </button>
                );
              })}
            </div>
          )}

          <div className="rolls-bet-row" style={{marginTop: 8}}>
            <span className="rolls-bet-icon"><UiIcon id="currency_ton" size={16} /></span>
            <input
              type="number" className="rolls-bet-input" min={0} step={0.01}
              max={+(playerTons || 0).toFixed(2)}
              value={betAmount} placeholder={`${t('fair.tonRollsEnterAmount')} (min ${minBet})`}
              onChange={e => {
                const v = e.target.value;
                if (v === '' || v === '0' || v === '0.') { setBetAmount(v); return; }
                setBetAmount(Math.max(0, Math.min(+(+v || 0), +(playerTons || 0).toFixed(4))).toString());
              }}
            />
            <button className="rolls-bet-max" onClick={() => setBetAmount((+(playerTons || 0).toFixed(4)).toString())}>MAX</button>
          </div>

          <div style={{fontSize:11, color:'#888', textAlign:'center', margin:'4px 0'}}>
            {t('fair.yourBalance')}: <UiIcon id="currency_ton" size={11} /> {(+(playerTons || 0)).toFixed(2)}
          </div>

          <button className="rolls-join-btn" disabled={joining || (isIn ? !canAdd : !canJoin)} onClick={() => setConfirmBet({ amount: tons, isAllIn: false })}>
            {joining ? '⏳' : isIn ? <>➕ {t('fair.rollsAddMore')}</> : <><UiIcon id="fair_rolls" size={14} /> {t('fair.rollsJoin')}</>}
          </button>
        </div>
      )}

      {!round && !showResult && !spinning && !preSpinReady && !frozenPlayers && (
        <div className="rolls-waiting">
          {cooldownCountdown
            ? `⏳ ${t('fair.rollsNextIn')} ${cooldownCountdown}`
            : t('fair.rollsNextSoon')}
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════
//  AMBASSADOR ROLLS ROOM
// ═══════════════════════════════════════

function AmbRollsRoom({ roomId, isAmbassador, telegramId, onBack, t }) {
  const [room, setRoom] = useState(null);
  const [error, setError] = useState(null);
  const [joining, setJoining] = useState(false);
  const [bet, setBet] = useState({ gold: 0, food: 0, wood: 0, ore: 0, tons: 0 });
  const [resources, setResources] = useState({ gold: 0, food: 0, wood: 0, ore: 0 });
  const [tons, setTons] = useState(0);
  const [showResult, setShowResult] = useState(null);
  const [copied, setCopied] = useState(false);
  const [countdown, setCountdown] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [createType, setCreateType] = useState('resources');
  const [createMax, setCreateMax] = useState(5);
  const [createTimer, setCreateTimer] = useState(60);
  const [editMax, setEditMax] = useState(5);
  const [editTimer, setEditTimer] = useState(60);
  const [showSettings, setShowSettings] = useState(false);
  const [confirmTonJoin, setConfirmTonJoin] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const [wheelRotation, setWheelRotation] = useState(0);
  const [frozenPlayers, setFrozenPlayers] = useState(null);
  const prevRotRef = useRef(0);
  const lastRoundIdRef = useRef(null);
  const mountedRef = useRef(Date.now());

  const loadRoom = useCallback(async () => {
    try {
      let data;
      if (roomId) {
        data = await api.getAmbRoom(roomId);
      } else {
        data = await api.getMyAmbRoom();
      }
      if (data.room) {
        setRoom(data.room);
        if (data.room.config) {
          setEditMax(data.room.config.maxPlayers);
          setEditTimer(data.room.config.timerSec);
        }
      } else {
        setRoom(null);
      }
      if (data.resources) setResources(data.resources);
      if (data.tons != null) setTons(data.tons);
    } catch (e) { setError(e.message); }
  }, [roomId]);

  useEffect(() => {
    if (spinning) return;
    loadRoom();
    const iv = setInterval(loadRoom, 3000);
    return () => clearInterval(iv);
  }, [loadRoom, spinning]);

  useEffect(() => {
    const round = room?.round;
    if (!round?.endsAt) { setCountdown(''); return; }
    const tick = () => {
      const left = Math.max(0, round.endsAt - Date.now());
      setCountdown(left > 0 ? `${Math.ceil(left / 1000)}s` : '0s');
    };
    tick();
    const iv = setInterval(tick, 500);
    return () => clearInterval(iv);
  }, [room?.round?.endsAt]);

  useEffect(() => {
    const round = room?.round;
    if (!round || round.status !== 'finished' || !round.winner) return;
    if (round.id === lastRoundIdRef.current) return;
    if (round.finishedAt && round.finishedAt < mountedRef.current) {
      lastRoundIdRef.current = round.id;
      return;
    }
    lastRoundIdRef.current = round.id;

    const rPlayers = round.players || [];
    if (rPlayers.length > 1 && round.winner) {
      setFrozenPlayers(rPlayers);
      const winIdx = rPlayers.findIndex(p => p.id === round.winner.id);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setSpinning(true);
          playSound('spin');
          const totalW = rPlayers.reduce((s, p) => s + (p.share || 1), 0);
          let cum = 0;
          for (let i = 0; i < winIdx; i++) cum += (rPlayers[i].share || 1);
          const winMid = cum + (rPlayers[winIdx]?.share || 1) / 2;
          const targetPct = winMid / totalW;
          const targetAngle = 360 - targetPct * 360;
          const fullSpins = 360 * (6 + Math.floor(Math.random() * 3));
          const prev = prevRotRef.current;
          const finalRot = prev + fullSpins + targetAngle - (prev % 360);
          prevRotRef.current = finalRot;
          setWheelRotation(finalRot);
          setTimeout(() => {
            setSpinning(false);
            setFrozenPlayers(null);
            playSound(round.winner.isYou ? 'win' : 'lose');
            setShowResult(round);
            setTimeout(() => setShowResult(null), 5000);
          }, 4500);
        });
      });
    } else {
      setShowResult(round);
      setTimeout(() => setShowResult(null), 5000);
    }
  }, [room?.round?.id, room?.round?.status]);

  const handleCreate = async () => {
    setError(null);
    try {
      const data = await api.createAmbRoom(createType, createMax, createTimer);
      if (data.error) { setError(data.error); return; }
      setRoom(data.room);
      setShowCreate(false);
    } catch (e) { setError(e.message); }
  };

  const handleJoin = async () => {
    if (!room?.round || room.round.status !== 'open') return;
    setJoining(true);
    setError(null);
    try {
      const data = await api.joinAmbRoom(room.id, room.type === 'ton' ? { tons: +bet.tons || 0 } : bet);
      if (data.error) { setError(data.error); setJoining(false); return; }
      if (data.room) setRoom(data.room);
      if (data.resources) setResources(data.resources);
      if (data.tons != null) setTons(data.tons);
      setBet({ gold: 0, food: 0, wood: 0, ore: 0, tons: 0 });
    } catch (e) { setError(e.message); }
    setJoining(false);
  };

  const handleStop = async () => {
    try {
      const data = await api.stopAmbRoom();
      if (data.error) { setError(data.error); return; }
      setRoom(data.room);
    } catch (e) { setError(e.message); }
  };

  const handleUpdate = async () => {
    try {
      const data = await api.updateAmbRoom(editMax, editTimer);
      if (data.error) { setError(data.error); return; }
      setRoom(data.room);
      setShowSettings(false);
    } catch (e) { setError(e.message); }
  };

  const copyLink = () => {
    if (!room) return;
    const link = `https://t.me/crownvillebot?startapp=rolls_${room.id}`;
    navigator.clipboard.writeText(link).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => {});
  };

  const round = room?.round;
  const players = round?.players || [];
  const isOwner = room?.ownerId && room?.ownerId === String(telegramId);
  const isIn = players.some(p => p.isYou);
  const fmtR = (v) => Math.floor(v || 0).toLocaleString();

  const displayPlayers = frozenPlayers || players;
  const buildAmbSectors = (pList) => {
    if (!pList?.length) return [];
    return pList.map((p, i) => ({
      id: p.id, label: p.name,
      icon: p.name?.charAt(0)?.toUpperCase() || '?',
      color: PLAYER_COLORS[i % PLAYER_COLORS.length],
      weight: p.share || 1,
    }));
  };
  const ambSectors = buildAmbSectors(displayPlayers.length > 0 ? displayPlayers : players);

  if (!room && !roomId && isAmbassador) {
    return (
      <div className="amb-room">
        <button className="amb-room__back" onClick={onBack}>← {t('fair.rollsTab')}</button>
        {error && <div className="amb-room__error">{error}</div>}
        {!showCreate ? (
          <div className="amb-room__empty">
            <div style={{fontSize:14,color:'#aaa',textAlign:'center',marginBottom:12}}>{t('ambRolls.noRoom')}</div>
            <button className="amb-room__create-btn" onClick={() => setShowCreate(true)}>
              + {t('ambRolls.createRoom')}
            </button>
          </div>
        ) : (
          <div className="amb-room__create-form">
            <div className="amb-room__field">
              <label>{t('ambRolls.roomType')}</label>
              <div className="amb-room__type-btns">
                <button className={createType === 'resources' ? 'active' : ''} onClick={() => setCreateType('resources')}>
                  <UiIcon id="roll_resources" size={16} /> {t('ambRolls.resources')}
                </button>
                <button className={createType === 'ton' ? 'active' : ''} onClick={() => setCreateType('ton')}>
                  <UiIcon id="currency_ton" size={16} /> {t('ambRolls.ton')}
                </button>
              </div>
            </div>
            <div className="amb-room__field">
              <label>{t('ambRolls.maxPlayers')}: {createMax}</label>
              <input type="range" min={2} max={10} value={createMax} onChange={e => setCreateMax(+e.target.value)} />
            </div>
            <div className="amb-room__field">
              <label>{t('ambRolls.timer')}: {createTimer}{t('ambRolls.seconds')}</label>
              <input type="range" min={30} max={600} step={30} value={createTimer} onChange={e => setCreateTimer(+e.target.value)} />
            </div>
            <button className="amb-room__create-btn" onClick={handleCreate}>{t('ambRolls.create')}</button>
          </div>
        )}
      </div>
    );
  }

  if (!room && roomId) {
    return (
      <div className="amb-room">
        <button className="amb-room__back" onClick={onBack}>← {t('fair.rollsTab')}</button>
        <div style={{textAlign:'center',color:'#888',padding:20}}>{t('ambRolls.roomClosed')}</div>
      </div>
    );
  }

  if (!room && !isAmbassador) {
    return (
      <div className="amb-room">
        <button className="amb-room__back" onClick={onBack}>← {t('fair.rollsTab')}</button>
        <div style={{textAlign:'center',color:'#888',padding:20}}>{t('ambRolls.onlyAmb')}</div>
      </div>
    );
  }

  return (
    <div className="amb-room">
      <button className="amb-room__back" onClick={onBack}>← {t('fair.rollsTab')}</button>

      <div className="amb-room__header">
        <div className="amb-room__title">
          {room.type === 'ton' ? <UiIcon id="currency_ton" size={18} /> : <UiIcon id="roll_resources" size={18} />} {t('ambRolls.roomBy')} {room.ownerName}
        </div>
        <div className="amb-room__meta">
          {room.type === 'ton' ? 'GRAM' : t('ambRolls.resources')} · {room.config.maxPlayers} {t('ambRolls.playersIn')} · {room.config.timerSec}{t('ambRolls.seconds')}
        </div>
      </div>

      {error && <div className="amb-room__error">{error}</div>}

      {showResult && showResult.winner && !spinning && (
        <div className={`rolls-result ${showResult.winner.isYou ? 'rolls-result--you-win' : 'rolls-result--you-lose'}`}>
          {showResult.winner.isYou && (
            <div className="rolls-result__confetti" aria-hidden="true">
              {Array.from({length: 20}, (_, i) => <span key={i} className="pw-confetti__piece" style={{'--i': i}} />)}
            </div>
          )}
          <div className="rolls-result__icon">{showResult.winner.isYou ? <UiIcon id="roll_trophy" size={56} /> : <UiIcon id="roll_lose" size={56} />}</div>
          <div className="rolls-result__title">{t('fair.winner')}</div>
          <div className="rolls-result__winner">{showResult.winner.name}</div>
          {showResult.prize && (
            <div className="rolls-result__prize">
              {showResult.prize.tons > 0 && <span>💎 {(+showResult.prize.tons).toFixed(2)} GRAM</span>}
              {showResult.prize.gold > 0 && <span><ResIcon res="gold" size={14} /> {fmtR(showResult.prize.gold)}</span>}
              {showResult.prize.food > 0 && <span><ResIcon res="food" size={14} /> {fmtR(showResult.prize.food)}</span>}
              {showResult.prize.wood > 0 && <span><ResIcon res="wood" size={14} /> {fmtR(showResult.prize.wood)}</span>}
              {showResult.prize.ore > 0 && <span><ResIcon res="ore" size={14} /> {fmtR(showResult.prize.ore)}</span>}
            </div>
          )}
        </div>
      )}

      {ambSectors.length > 0 && (
        <SpinWheelVisual
          sectors={ambSectors}
          spinning={spinning}
          rotation={wheelRotation}
          duration={4000}
          weighted
          showWin={showResult && !spinning && showResult.winner?.isYou}
          showLose={showResult && !spinning && !showResult.winner?.isYou}
        />
      )}

      {round && round.status === 'open' && !spinning && (
        <div className="amb-room__round">
          <div className="rolls-header">
            {round.endsAt && countdown ? (
              <span className="rolls-timer"><UiIcon id="roll_timer" size={13} /> {t('ambRolls.roundEndsIn')} {countdown}</span>
            ) : (
              <span style={{fontSize:12,color:'#888'}}>{t('ambRolls.waitingPlayers')}</span>
            )}
            <span style={{fontSize:12,color:'#888'}}>{displayPlayers.length}/{room.config.maxPlayers}</span>
          </div>

          <div className="rolls-pot">
            {room.type === 'ton' ? (
              <span>💎 {(+round.pot.tons).toFixed(2)} GRAM</span>
            ) : (
              <>
                <span><ResIcon res="gold" size={14} /> {fmtR(round.pot.gold)}</span>
                <span><ResIcon res="food" size={14} /> {fmtR(round.pot.food)}</span>
                <span><ResIcon res="wood" size={14} /> {fmtR(round.pot.wood)}</span>
                <span><ResIcon res="ore" size={14} /> {fmtR(round.pot.ore)}</span>
              </>
            )}
          </div>

          <div className="rolls-players-list">
            {displayPlayers.map((p, i) => (
              <div key={p.id} className={`rolls-player-row ${p.isYou ? 'you' : ''}`}>
                <div className="rolls-player-dot" style={{background: PLAYER_COLORS[i % PLAYER_COLORS.length]}} />
                {p.avatarUrl ? (
                  <img src={p.avatarUrl} className="rolls-player-avatar" alt="" />
                ) : (
                  <span className="rolls-player-avatar-placeholder">{(p.name || '?').charAt(0).toUpperCase()}</span>
                )}
                <span className="rolls-player-name">{p.isYou ? <><UiIcon id="roll_you" size={13} /> {t('fair.you')}</> : p.name}</span>
                {room.type === 'ton' ? (
                  <span className="rolls-player-equiv">💎 {(+p.tonAmount).toFixed(2)}</span>
                ) : (
                  <span className="rolls-player-equiv"><ResIcon res="gold" size={12} /> {fmtR(p.goldEquiv)}</span>
                )}
                <span className="rolls-player-share">{p.share}%</span>
              </div>
            ))}
          </div>

          {isIn && (
            <div className="rolls-in-badge">{t('fair.rollsYouAreIn')}</div>
          )}

          <div className="amb-room__bet-form">
            {error && <div style={{fontSize:12,color:'#f87171',textAlign:'center',marginBottom:6}}>{error}</div>}
            <div className="amb-preset-row">
              {room.type === 'ton' ? (
                <>
                  {[0.1, 0.5, 1].map(v => (
                    <button key={v} className="amb-preset-btn" onClick={() => setBet(prev => ({...prev, tons: String(Math.min(v, tons || 0))}))}>{v} 💎</button>
                  ))}
                  <button className="amb-preset-btn amb-preset-btn--max" onClick={() => setBet(prev => ({...prev, tons: String(+(tons || 0).toFixed(2))}))}>{trx('ALL')}</button>
                </>
              ) : (
                <>
                  {[0.25, 0.5, 1].map(pct => (
                    <button key={pct} className="amb-preset-btn" onClick={() => setBet({
                      gold: Math.floor((resources?.gold || 0) * pct),
                      food: Math.floor((resources?.food || 0) * pct),
                      wood: Math.floor((resources?.wood || 0) * pct),
                      ore: Math.floor((resources?.ore || 0) * pct),
                      tons: 0,
                    })}>{pct === 1 ? 'ALL' : `${pct * 100}%`}</button>
                  ))}
                </>
              )}
            </div>
            {room.type === 'ton' ? (
              <div className="rolls-bet-row">
                <span className="rolls-bet-icon">💎</span>
                <input type="number" className="rolls-bet-input" min={0.1} step={0.1}
                  value={bet.tons || ''} placeholder="0.1"
                  onChange={e => setBet(prev => ({ ...prev, tons: e.target.value }))} />
                <span style={{fontSize:11,color:'#888'}}>{trx('bal: {0}', [(tons || 0).toFixed(2)])}</span>
              </div>
            ) : (
              ['gold', 'food', 'wood', 'ore'].map(res => (
                <div key={res} className="rolls-bet-row">
                  <span className="rolls-bet-icon"><ResIcon res={res} size={16} /></span>
                  <input type="number" className="rolls-bet-input" min={0}
                    max={Math.floor(resources?.[res] || 0)}
                    value={bet[res] || ''} placeholder="0"
                    onChange={e => setBet(prev => ({ ...prev, [res]: Math.max(0, Math.min(Math.floor(+e.target.value || 0), Math.floor(resources?.[res] || 0))) }))} />
                  <button className="rolls-bet-max" onClick={() => setBet(prev => ({...prev, [res]: Math.floor(resources?.[res] || 0)}))}>MAX</button>
                </div>
              ))
            )}
            <button className="rolls-join-btn" disabled={joining || (room.type === 'ton' ? (+bet.tons || 0) <= 0 : (bet.gold + bet.food + bet.wood + bet.ore) <= 0)} onClick={() => {
              if (room?.type === 'ton' && (+bet.tons || 0) > 0) { setConfirmTonJoin(true); }
              else { handleJoin(); }
            }}>
              {joining ? '⏳' : isIn ? '➕' : <UiIcon id="fair_rolls" size={14} />} {joining ? t('ambRolls.joining') : isIn ? t('fair.rollsAddMore') : t('fair.rollsJoin')}
            </button>
            {confirmTonJoin && (
              <div className="rolls-confirm-overlay" onClick={() => setConfirmTonJoin(false)}>
                <div className="rolls-confirm-dialog" onClick={e => e.stopPropagation()}>
                  <div className="rolls-confirm-title">{t('fair.confirmTonBet')}</div>
                  <div className="rolls-confirm-desc">{t('fair.confirmTonBetDesc')} <b>{(+bet.tons || 0).toFixed(2)} GRAM</b></div>
                  <div className="rolls-confirm-buttons">
                    <button className="rolls-confirm-cancel" onClick={() => setConfirmTonJoin(false)}>{t('fair.cancel')}</button>
                    <button className="rolls-confirm-ok" onClick={() => { setConfirmTonJoin(false); handleJoin(); }}>{t('fair.confirmBet')}</button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {round && round.status !== 'open' && !showResult && (
        <div className="rolls-waiting">{t('fair.rollsNextSoon')}</div>
      )}

      {!round && room.active && (
        <div className="rolls-waiting">{t('fair.rollsNextSoon')}</div>
      )}

      {!room.active && (
        <div style={{textAlign:'center',color:'#888',padding:12}}>{t('ambRolls.roomStopped')}</div>
      )}

      <div className="amb-room__actions">
        <button className="amb-room__link-btn" onClick={copyLink}>
          {copied ? `✅ ${t('ambRolls.copied')}` : `🔗 ${t('ambRolls.copy')}`}
        </button>

        {isOwner && room.active && (
          <>
            <button className="amb-room__settings-btn" onClick={() => setShowSettings(!showSettings)}>
              ⚙️ {t('ambRolls.settings')}
            </button>
            <button className="amb-room__stop-btn" onClick={handleStop}>
              ⛔ {t('ambRolls.stopRoom')}
            </button>
          </>
        )}
      </div>

      {showSettings && isOwner && (
        <div className="amb-room__settings">
          <div className="amb-room__field">
            <label>{t('ambRolls.maxPlayers')}: {editMax}</label>
            <input type="range" min={2} max={10} value={editMax} onChange={e => setEditMax(+e.target.value)} />
          </div>
          <div className="amb-room__field">
            <label>{t('ambRolls.timer')}: {editTimer}{t('ambRolls.seconds')}</label>
            <input type="range" min={30} max={600} step={30} value={editTimer} onChange={e => setEditTimer(+e.target.value)} />
          </div>
          <button className="amb-room__create-btn" onClick={handleUpdate}>{t('ambRolls.save')}</button>
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════
//  STATS TAB (detailed breakdown)
// ═══════════════════════════════════════

const ITEM_ICONS = {
  boost_all_5m: 'boost_speed', boost_all_1h: 'boost_speed', boost_construction_10m: 'boost_build',
  boost_construction_3h: 'boost_build', boost_research_30m: 'boost_research', boost_research_3h: 'boost_research',
  boost_training_30m: 'boost_training', boost_training_1h: 'boost_training',
  dome_4h: 'boost_dome', dome_8h: 'boost_dome', dome_12h: 'boost_dome', dome_24h: 'boost_dome',
};

function ItemIcon({ id, size = 14 }) {
  return <UiIcon id={ITEM_ICONS[id] || 'item_default'} size={size} />;
}


function fmtNum(n) { return n ? Math.floor(n).toLocaleString() : '0'; }
function fmtTon(n) { return n ? (+n).toFixed(2) : '0.00'; }

function ResRow({ icon, label, val, color, isTon }) {
  if (!val || val <= 0) return null;
  return (
    <div className="fs-row">
      <span>{icon} {label}</span>
      <span className="fs-val" style={{ color }}>{isTon ? fmtTon(val) : fmtNum(val)}</span>
    </div>
  );
}

function SpentBlock({ spent, t }) {
  if (!spent || Object.values(spent).every(v => !v)) return null;
  return (
    <>
      <ResRow icon={<ResIcon res="gold" size={14} />} label={t('res.gold')} val={spent.gold} color="#f87171" />
      <ResRow icon={<ResIcon res="food" size={14} />} label={t('res.food')} val={spent.food} color="#f87171" />
      <ResRow icon={<ResIcon res="wood" size={14} />} label={t('res.wood')} val={spent.wood} color="#f87171" />
      <ResRow icon={<ResIcon res="ore" size={14} />} label={t('res.ore')} val={spent.ore} color="#f87171" />
      <ResRow icon={<UiIcon id="currency_ton" size={14} />} label="GRAM" val={spent.tons} color="#f87171" isTon />
    </>
  );
}

function WonBlock({ won, t }) {
  if (!won) return null;
  const r = won.resources || {};
  const items = won.items || {};
  return (
    <>
      <ResRow icon={<ResIcon res="gold" size={14} />} label={t('res.gold')} val={r.gold} color="#4ade80" />
      <ResRow icon={<ResIcon res="food" size={14} />} label={t('res.food')} val={r.food} color="#4ade80" />
      <ResRow icon={<ResIcon res="wood" size={14} />} label={t('res.wood')} val={r.wood} color="#4ade80" />
      <ResRow icon={<ResIcon res="ore" size={14} />} label={t('res.ore')} val={r.ore} color="#4ade80" />
      <ResRow icon={<UiIcon id="currency_ton" size={14} />} label="GRAM" val={won.tons} color="#7c3aed" isTon />
      {Object.entries(items).map(([id, cnt]) => (
        <div key={id} className="fs-row">
          <span><ItemIcon id={id} size={14} /> {tItemName(id, {}, t)}</span>
          <span className="fs-val" style={{ color: '#4ade80' }}>×{cnt}</span>
        </div>
      ))}
      {won.freeSpins > 0 && <div className="fs-row"><span><UiIcon id="spin_free" size={14} /> {t('fair.statBonusFreeShort')}</span><span className="fs-val" style={{color:'#4ade80'}}>+{won.freeSpins}</span></div>}
      {won.paidSpins > 0 && <div className="fs-row"><span><UiIcon id="spin_paid" size={14} /> {t('fair.statBonusPaidShort')}</span><span className="fs-val" style={{color:'#4ade80'}}>+{won.paidSpins}</span></div>}
    </>
  );
}

function FairStatsTab({ stats, history, t }) {
  const s = stats || {};
  const w = s.wheel || {};
  const r = s.rolls || {};
  const pk = s.packs || {};
  const tr = s.trader || {};
  const tot = s.totals || {};

  const gameIcon = (h) => {
    if (h.game === 'wheel') return <UiIcon id={h.wheelType === 'free' ? 'spin_free' : 'spin_paid'} size={14} />;
    if (h.game === 'rolls' || h.game === 'ton_rolls') return <UiIcon id="fair_rolls" size={14} />;
    if (h.game === 'pack') return <UiIcon id="currency_ton" size={14} />;
    if (h.game === 'trader') return <UiIcon id="fair_trader" size={14} />;
    return <UiIcon id="spin_paid" size={14} />;
  };

  const gameLabel = (h) => {
    if (h.game === 'wheel') return h.wheelType === 'free' ? t('fair.statFree') : `${t('fair.statPaid')}${h.count > 1 ? ' ×' + h.count : ''}`;
    if (h.game === 'rolls') return t('fair.statRolls');
    if (h.game === 'ton_rolls') return `${t('fair.statRolls')} GRAM`;
    if (h.game === 'pack') return t('fair.statPack');
    if (h.game === 'trader') return t('fair.statTrader');
    return '?';
  };

  const fmtPrizes = (prizes) => {
    if (!prizes?.length) return '—';
    return prizes.map((p, i) => {
      const sep = i > 0 ? ', ' : '';
      if (p.type === 'resource') return <span key={i}>{sep}<ResIcon res={p.resource} size={12} />{fmtNum(p.amount)}</span>;
      if (p.type === 'tons') return <span key={i}>{sep}<UiIcon id="currency_ton" size={12} />{fmtTon(p.amount)}</span>;
      if (p.type === 'item') return <span key={i}>{sep}<ItemIcon id={p.itemId} size={12} />{tItemName(p.itemId, {}, t)}{p.n > 1 ? ` ×${p.n}` : ''}</span>;
      if (p.type === 'freeSpin') return <span key={i}>{sep}<UiIcon id="spin_free" size={12} />+{p.amount}</span>;
      if (p.type === 'paidSpin') return <span key={i}>{sep}<UiIcon id="spin_paid" size={12} />+{p.amount}</span>;
      if (p.type === 'artifact') return <span key={i}>{sep}<UiIcon id="item_artifact" size={12} />{p.name || p.kind || (p.rarity ? `${p.rarity} artifact` : 'artifact')}</span>;
      return <span key={i}>{sep}?</span>;
    });
  };

  const fmtSpent = (h) => {
    if (!h.spent) return h.bet > 0 ? <span>−<ResIcon res="gold" size={12} />{fmtNum(h.bet)}</span> : '';
    if (h.spent.resource) return <span>−<ResIcon res={h.spent.resource} size={12} />{fmtNum(h.spent.amount)}</span>;
    const entries = Object.entries(h.spent).filter(([,v]) => v > 0);
    if (!entries.length) return '';
    return entries.map(([k,v], i) => (
      <span key={k}>{i > 0 ? ' ' : ''}−{k === 'tons' ? <UiIcon id="currency_ton" size={12} /> : <ResIcon res={k} size={12} />}{k === 'tons' ? fmtTon(v) : fmtNum(v)}</span>
    ));
  };

  return (
    <div className="fair-stats">
      <div className="fair-stats__title">📊 {t('fair.statsTitle')}</div>

      {/* WHEEL section */}
      <div className="fs-section">
        <div className="fs-section__title"><UiIcon id="fair_wheel" size={16} /> {t('fair.wheelTab')}</div>
        <div className="fs-row"><span>{t('fair.statSpins')}</span><span className="fs-val">{w.total || 0}</span></div>
        <div className="fs-row fs-row--sub"><span><UiIcon id="spin_free" size={14} /> {t('fair.statFree')}</span><span className="fs-val">{w.free || 0}</span></div>
        <div className="fs-row fs-row--sub"><span><UiIcon id="spin_paid" size={14} /> {t('fair.statPaidRes')}</span><span className="fs-val">{(w.paid || 0) - (w.storedUsed || 0)}</span></div>
        <div className="fs-row fs-row--sub"><span><UiIcon id="spin_paid" size={14} /> {t('fair.statPaidStored')}</span><span className="fs-val">{w.storedUsed || 0}</span></div>
        {Object.values(w.spent || {}).some(v => v > 0) && (
          <>
            <div className="fs-row fs-row--header" style={{color:'#f87171'}}>{t('fair.statSpentOn')}:</div>
            <SpentBlock spent={w.spent} t={t} />
          </>
        )}
        {w.won && (
          <>
            <div className="fs-row fs-row--header" style={{color:'#4ade80'}}>{t('fair.statWonFrom')}:</div>
            <WonBlock won={w.won} t={t} />
          </>
        )}
      </div>

      {/* PACKS section */}
      {pk.bought > 0 && (
        <div className="fs-section">
          <div className="fs-section__title"><UiIcon id="currency_ton" size={16} /> {t('fair.statPacks')}</div>
          <div className="fs-row"><span>{t('fair.statPacksBought')}</span><span className="fs-val">{pk.bought}</span></div>
          <div className="fs-row"><span><UiIcon id="currency_ton" size={14} /> {t('fair.statTonSpent')}</span><span className="fs-val" style={{color:'#f87171'}}>−{fmtTon(pk.spentTons)}</span></div>
          <div className="fs-row"><span><UiIcon id="spin_paid" size={14} /> {t('fair.statSpinsGot')}</span><span className="fs-val" style={{color:'#4ade80'}}>+{pk.spinsReceived}</span></div>
        </div>
      )}

      {/* ROLLS section */}
      {r.played > 0 && (
        <div className="fs-section">
          <div className="fs-section__title"><UiIcon id="fair_rolls" size={16} /> {t('fair.statRolls')}</div>
          <div className="fs-row"><span>{t('fair.statPlayed')}</span><span className="fs-val">{r.played}</span></div>
          <div className="fs-row"><span>{t('fair.statWins')}</span><span className="fs-val" style={{color:'#4ade80'}}>{r.won}</span></div>
          <div className="fs-row fs-row--header" style={{color:'#f87171'}}>{t('fair.statSpent')}:</div>
          <SpentBlock spent={r.spent} t={t} />
          {(r.wonResources?.gold > 0 || r.wonResources?.food > 0 || r.wonResources?.wood > 0 || r.wonResources?.ore > 0 || r.wonResources?.tons > 0) && (
            <>
              <div className="fs-row fs-row--header" style={{color:'#4ade80'}}>{t('fair.statWon')}:</div>
              <ResRow icon={<ResIcon res="gold" size={14} />} label={t('res.gold')} val={r.wonResources?.gold} color="#4ade80" />
              <ResRow icon={<ResIcon res="food" size={14} />} label={t('res.food')} val={r.wonResources?.food} color="#4ade80" />
              <ResRow icon={<ResIcon res="wood" size={14} />} label={t('res.wood')} val={r.wonResources?.wood} color="#4ade80" />
              <ResRow icon={<ResIcon res="ore" size={14} />} label={t('res.ore')} val={r.wonResources?.ore} color="#4ade80" />
              <ResRow icon={<UiIcon id="currency_ton" size={14} />} label="GRAM" val={r.wonResources?.tons} color="#7c3aed" isTon />
            </>
          )}
        </div>
      )}

      {/* TRADER section */}
      {tr.bought > 0 && (
        <div className="fs-section">
          <div className="fs-section__title"><UiIcon id="fair_trader" size={16} /> {t('fair.traderTab')}</div>
          <div className="fs-row"><span>{t('fair.statItemsBought')}</span><span className="fs-val">{tr.bought}</span></div>
          {tr.spent?.gold > 0 && <div className="fs-row"><span><ResIcon res="gold" size={14} /> {t('fair.statGoldSpent')}</span><span className="fs-val" style={{color:'#f87171'}}>−{fmtNum(tr.spent.gold)}</span></div>}
          {tr.spent?.tons > 0 && <div className="fs-row"><span><UiIcon id="currency_ton" size={14} /> {t('fair.statTonSpent')}</span><span className="fs-val" style={{color:'#f87171'}}>−{fmtTon(tr.spent.tons)}</span></div>}
          {Object.entries(tr.items || {}).map(([id, cnt]) => (
            <div key={id} className="fs-row"><span><ItemIcon id={id} size={14} /> {tItemName(id, {}, t)}</span><span className="fs-val" style={{color:'#4ade80'}}>×{cnt}</span></div>
          ))}
        </div>
      )}

      {/* TOTALS section */}
      <div className="fs-section" style={{borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 12}}>
        <div className="fs-section__title">📋 {t('fair.statTotals')}</div>
        <div className="fs-row fs-row--header" style={{color:'#f87171'}}>{t('fair.statAllSpent')}:</div>
        <SpentBlock spent={tot.spent} t={t} />
        <div className="fs-row fs-row--header" style={{color:'#4ade80', marginTop: 6}}>{t('fair.statAllWon')}:</div>
        <WonBlock won={tot.won} t={t} />
      </div>

      {/* HISTORY section */}
      {history?.length > 0 && (
        <div className="fs-section">
          <div className="fs-section__title">📜 {t('fair.recentGames')} ({history.length})</div>
          <div className="fs-history">
            {history.slice().reverse().map((h, i) => (
              <div key={i} className="fs-history__row">
                <span className="fs-history__icon">{gameIcon(h)}</span>
                <span className="fs-history__label">{gameLabel(h)}</span>
                <span className="fs-history__prizes">{h.prizes ? fmtPrizes(h.prizes) : (h.delta !== undefined ? (h.delta >= 0 ? `+${fmtNum(h.delta)}` : fmtNum(h.delta)) : '—')}</span>
                {fmtSpent(h) && <span className="fs-history__spent">{fmtSpent(h)}</span>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════
//  ГАДАЛКА (Таро)
// ═══════════════════════════════════════

const TAROT_DECK_SIZE = 13; // (старое) малый расклад

// Голос гадалки (ElevenLabs, Олег 2026-12-19): приветствие при входе, затем
// «Ну-ка, посмотрим…» и толкование каждой открытой карты. Слушается тумблера звуков.
const TAROT_VOICE_DIR = '/assets/fair/voice/';
function makeTarotVoice() {
  let audio = null; let queue = []; let gen = 0;
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } };
  const vol = () => Math.min(1, (lsGet('cv_vol', 20) / 100) * 3.5);
  const stop = () => {
    gen++; queue = [];
    if (audio) { try { audio.pause(); } catch { /* */ } audio = null; }
    duckMusic(false);
  };
  const play = (names) => {
    stop();
    if (!lsGet('cv_sfx', true)) return;
    const my = gen; queue = [...names];
    duckMusic(true);
    const next = () => {
      if (my !== gen) return;
      const n = queue.shift();
      if (!n) { audio = null; duckMusic(false); return; }
      audio = new Audio(`${TAROT_VOICE_DIR}${n}.mp3`);
      audio.volume = vol();
      // кусочки толкования (t/…) идут подряд почти без паузы, отдельные фразы — с паузой
      audio.onended = () => setTimeout(next, n.startsWith('t/') ? (queue[0] && queue[0].startsWith('t/m-') ? 60 : 220) : 450);
      audio.onerror = () => next();
      audio.play().catch(() => next());
    };
    next();
  };
  return { play, stop };
}

// Расклады (Олег 20.12): «на удачу» — первый за день бесплатно (повезёт ли сегодня на ярмарке),
// малый «на день» — 3 карты, большой «Кельтский крест» — 10 карт. Цены в GRAM, голдой — по курсу.
// Толкование всего расклада и порядок голосовых кусочков собирает сервер (composeTarotReading).
const TAROT_SPREAD_I18N = {
  luck: ['fairx.tarotLuck', 'fairx.tarotLuckSub'],
  small: ['fairx.tarotSmall', 'fairx.tarotSmallSub'],
  big: ['fairx.tarotBig', 'fairx.tarotBigSub'],
};
const TAROT_SPREADS_FALLBACK = [
  { id: 'small', get title() { return trx("Малый расклад"); }, get sub() { return trx("на день"); }, emoji: '🌙', cards: 3, gram: 0.1, gold: 0, freeToday: false },
  { id: 'big', get title() { return trx("Большой расклад"); }, get sub() { return trx("Кельтский крест"); }, emoji: '🔮', cards: 10, gram: 10, gold: 0, freeToday: false },
];

function TarotTab({ gold, tons = 0, onResult, onRefresh, t, tarotState }) {
  const voice = useMemo(makeTarotVoice, []);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const tm = setTimeout(() => voice.play([`greet-${1 + Math.floor(Math.random() * 3)}`]), 600);
    return () => { alive.current = false; clearTimeout(tm); voice.stop(); };
  }, [voice]);
  const [usedFree, setUsedFree] = useState(false);
  const spreads = ((tarotState?.spreads && tarotState.spreads.length) ? tarotState.spreads : TAROT_SPREADS_FALLBACK)
    .filter(s => s.id !== 'luck' || (s.freeToday && !usedFree));
  const gramStub = !!tarotState?.gramStub; // стейдж: GRAM не списывается (Олег 20.12)
  const [spreadId, setSpreadId] = useState('luck');
  const sp = spreads.find(s => s.id === spreadId) || spreads[0];
  const free = !!sp.freeToday && !usedFree;
  const [payWith, setPayWith] = useState('gold');
  const need = sp.cards || 3;
  const cost = free ? 0 : (payWith === 'ton' ? sp.gram : sp.gold);
  const deckSize = need > 3 ? 21 : 13;
  const [picked, setPicked] = useState([]);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  const reset = useCallback(() => {
    voice.stop();
    setPicked([]);
    setResult(null);
    setErr('');
  }, [voice]);

  const chooseSpread = (id) => {
    if (loading || id === spreadId) return;
    playSound('tab');
    reset();
    setSpreadId(id);
  };

  const doDraw = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      // Оплата всегда явная: бесплатный — 'free', иначе выбранная валюта (сервер без неё не списывает).
      const pw = free ? 'free' : payWith;
      const r = await api.drawTarot(sp.id, pw, gramStub && pw === 'ton');
      if (!alive.current) return;
      if (r?.error) {
        setErr(r.error === 'free_used' || r.error === 'choose_payment' ? t('fairx.tarotPayWith') : r.error);
        if (r.error === 'free_used') { setUsedFree(true); onRefresh?.(); }
        setPicked([]);
        setLoading(false);
        return;
      }
      setResult(r);
      if (r.free) setUsedFree(true);
      if (r.gold != null) onResult?.({ gold: r.gold });
      onRefresh?.(); // свежие tarotState (бесплатный уже потрачен) и балансы с сервера
      playSound('win');
      // Голос: гадалка проговаривает всё толкование целиком — кусочки в том же порядке, что и текст.
      voice.play(Array.isArray(r.voice) && r.voice.length ? r.voice.map(k => `t/${k}`) : ['look']);
    } catch (e) {
      if (!alive.current) return;
      setErr(e.message || t('fairx.errGeneric'));
      setPicked([]);
    }
    setLoading(false);
  }, [onResult, onRefresh, t, voice, payWith, free, sp.id, gramStub]);

  const handlePick = (idx) => {
    if (result || loading) return;
    if (picked.includes(idx)) return;
    if (picked.length >= need) return;
    if (picked.length === 0) {
      // С включённым CrownPay (кошелёк) баланс не нужен — счёт выставит окно оплаты.
      if (cost > 0 && payWith === 'ton' && !gramStub && tons < cost && !api.crownPayEnabled?.()) {
        setErr(t('fairx.tarotNeedGram', { n: cost }));
        return;
      }
      if (!free && payWith !== 'ton' && !(sp.gold > 0)) {
        setErr(t('fairx.errGeneric'));
        return;
      }
      if (cost > 0 && payWith !== 'ton' && gold < cost) {
        setErr(t('fairx.tarotNeedGold', { n: cost.toLocaleString() }));
        return;
      }
    }
    playSound('tab');
    const next = [...picked, idx];
    setPicked(next);
    if (next.length === need) doDraw();
  };

  const big = result && result.cards && result.cards.length > 3;

  return (
    <div className="tarot">
      <video className="tarot__video" src="/assets/tarot-video.mp4" autoPlay loop muted playsInline />

      <div className="tarot__title"><img className="fx-ico" src="/assets/fair/ic-tarot.webp" alt="" /> {t('fairx.tarotTitle')}</div>

      {!result && (
        <div className="tarot__spreads2">
          {spreads.map(s => {
            const sFree = !!s.freeToday && !usedFree;
            return (
              <button key={s.id} className={`tarot-sp ${s.id === sp.id ? 'on' : ''}`} disabled={loading || (picked.length > 0 && s.id !== sp.id)} onClick={() => chooseSpread(s.id)}>
                <span className="tarot-sp__emoji">{s.emoji}</span>
                <span className="tarot-sp__name">{t((TAROT_SPREAD_I18N[s.id] || TAROT_SPREAD_I18N.small)[0])}</span>
                <span className="tarot-sp__sub">{t((TAROT_SPREAD_I18N[s.id] || TAROT_SPREAD_I18N.small)[1], { n: s.cards })}</span>
                <span className={`tarot-sp__price ${sFree ? 'free' : ''}`}>{sFree ? t('fairx.tarotFree') : `💎 ${s.gram} GRAM`}</span>
              </button>
            );
          })}
        </div>
      )}

      {!result && !free && (
        <div className="tarot__offer">
          <span className="tarot__offer-name">{t('fairx.tarotPayWith')}</span>
          <span className="tarot__pay">
            <button className={`tarot__pay-btn ${payWith === 'gold' ? 'on' : ''}`} disabled={picked.length > 0} onClick={() => { playSound('tab'); setPayWith('gold'); setErr(''); }}><ResIcon res="gold" size={12} /> {(sp.gold || 0).toLocaleString()}</button>
            <button className={`tarot__pay-btn ${payWith === 'ton' ? 'on' : ''}`} disabled={picked.length > 0} onClick={() => { playSound('tab'); setPayWith('ton'); setErr(''); }}>💎 {sp.gram} GRAM{gramStub && <span className="tarot__pay-stub">{trx("тест")}</span>}</button>
          </span>
        </div>
      )}

      {!result && (
        <>
          <div className="tarot__hint">
            {loading ? t('fairx.tarotRevealing') : t('fairx.tarotPickN', { n: picked.length, need })}
          </div>
          <div className={`tarot__deck ${need > 3 ? 'tarot__deck--big' : ''}`}>
            {Array.from({ length: deckSize }).map((_, i) => (
              <div
                key={i}
                className={`tarot-card ${picked.includes(i) ? 'selected' : ''} ${(picked.length >= need && !picked.includes(i)) ? 'disabled' : ''}`}
                style={{ animationDelay: `${i * 0.04}s` }}
                onClick={() => handlePick(i)}
              >
                <div className="tarot-card__back fx-tback"><img src="/assets/fair/tarot/back.webp" alt="" draggable="false" /></div>
              </div>
            ))}
          </div>
        </>
      )}

      {err && <div className="tarot__err">{err}</div>}

      {result && (
        <div className="tarot__result">
          <div className={`tarot__result-cards ${big ? 'tarot__result-cards--big' : ''}`}>
            {result.cards.map((c, i) => (
              <div key={c.id} className="tarot-face" style={{ animationDelay: `${i * (big ? 0.18 : 0.35)}s` }}>
                {c.posName && <div className="tarot-face__pos">{c.posName}</div>}
                <div className="tarot-face__art"><img src={`/assets/fair/tarot/${c.id}.webp`} alt={c.name} onError={(ev) => { ev.currentTarget.replaceWith(document.createTextNode(c.emoji || '')); }} /></div>
                <div className="tarot-face__name">{c.name}</div>
                {!big && <div className="tarot-face__meaning">{c.meaning}</div>}
              </div>
            ))}
          </div>
          <div className="tarot__reading">
            <div className="tarot__reading-title">🔮 {t('fairx.tarotReading')}</div>
            {(result.reading?.paragraphs || []).map((txt, i) => (
              <p key={i} className="tarot__reading-text">{txt}</p>
            ))}
          </div>
          <div className="tarot__actions">
            <button className="tarot-btn" onClick={() => { playSound('tab'); reset(); }}>
              🔮 {t('fairx.tarotAgain')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
// ═══════════════════════════════════════
//  MAIN PANEL
// ═══════════════════════════════════════


export default function FairPanel({ onClose, onReload, embedded, initialRoomId, gamesEnabled }) {
  const { t } = useT();
  // Гадалка первой (Олег 20.12): зашёл — погадал на удачу — пошёл играть.
  const [tab, setTab] = useState(initialRoomId ? 'ambRoom' : 'tarot');
  const [rollsSub, setRollsSub] = useState('res');
  const [ambRoomId, setAmbRoomId] = useState(initialRoomId || null);
  const [info, setInfo] = useState(null);
  const [resources, setResources] = useState({ gold: 0, food: 0, wood: 0, ore: 0 });
  const [tons, setTons] = useState(0);
  const [msg, setMsg] = useState(null);
  const [buyingPass, setBuyingPass] = useState(false);
  const [unlockingEnt, setUnlockingEnt] = useState(null);

  const [loadError, setLoadError] = useState(false);
  const load = useCallback(async () => {
    try {
      const data = await api.getFairInfo();
      setInfo(data);
      setResources({ gold: data.gold || 0, food: data.food || 0, wood: data.wood || 0, ore: data.ore || 0 });
      setTons(data.tons || 0);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Обновить и ярмарку, и основной баланс города (золото/ресурсы/TON) —
  // после казино/рулетки/розыгрышей топбар города должен показывать свежие
  // цифры без перезагрузки приложения (Олег 20.12.2026).
  const reloadAll = useCallback(() => { load(); onReload?.(); }, [load, onReload]);

  // При закрытии ярмарки подтягиваем основной баланс города: после игры
  // (казино, рулетка, розыгрыши) топбар не должен оставаться со старыми
  // числами — иначе игрок перезагружает приложение (Олег 20.12.2026).
  useEffect(() => () => { onReload?.(); }, [onReload]);

  useEffect(() => {
    playMusic('/sounds/fair-music.mp3'); // Flow Music «Twilight Market», было fair-bg.wav
    return () => stopMusic();
  }, []);

  const switchTab = (newTab) => {
    if (newTab !== tab) { playSound('tab'); setTab(newTab); }
  };

  const handleResult = (r) => {
    if (r.resources) setResources(prev => ({ ...prev, ...r.resources }));
    if (r.gold != null) setResources(prev => ({ ...prev, gold: r.gold }));
    if (r.tons != null) setTons(r.tons);
    onReload?.();
  };

  const entUnlocks = info?.fairEntUnlocks || {};
  const entCost = info?.entUnlockEggCost || 100;
  const entCosts = info?.entUnlockEggCosts || {};
  const costFor = (id) => entCosts[id] || entCost;
  const myEggs = Math.floor(info?.basiliskEggs || 0);
  // Ярмарка бесплатная: развлечения всегда открыты, без гейта за яйца.
  const isEntUnlocked = () => true;

  const handleUnlockEnt = async (entId) => {
    setUnlockingEnt(entId);
    try {
      const r = await api.unlockFairEntertainment(entId);
      if (r.error) {
        const text = r.error === 'not_enough_eggs'
          ? t('fairx.unlockNeedEggs', { need: r.need, have: r.have })
          : r.error === 'fair_closed' ? t('fairx.fairClosed') : r.error;
        setMsg({ type: 'lose', text });
      } else {
        setMsg({ type: 'win', text: r.already ? t('fairx.alreadyOpen') : t('fairx.openedForEggs', { cost: r.cost }) });
        await load();
        onReload?.();
      }
    } catch (e) {
      setMsg({ type: 'lose', text: e.message });
    }
    setUnlockingEnt(null);
    setTimeout(() => setMsg(null), 2500);
  };

  const handleTraderBuy = async (itemId) => {
    try {
      const r = await api.buyFromTrader(itemId);
      if (r.error) {
        setMsg({ type: 'lose', text: r.error });
        setTimeout(() => setMsg(null), 2500);
        return { error: r.error };
      }
      if (r.gold != null) setResources(prev => ({ ...prev, gold: r.gold }));
      if (r.tons != null) setTons(r.tons);
      playSound('trader-buy');
      const itemName = r.item?.itemId ? tItemName(r.item.itemId, r.item, t) : r.item?.name;
      const left = (r.maxBuys || 3) - (r.boughtCount || 0);
      setMsg({ type: 'win', text: `✅ ${t('fair.purchased')} ${itemName} (${left} ${t('fair.left')})` });
      onReload?.();
      setTimeout(() => setMsg(null), 2500);
      return r;
    } catch (e) {
      setMsg({ type: 'lose', text: e.message });
      setTimeout(() => setMsg(null), 2500);
      return { error: e.message };
    }
  };

  const handleRollsJoin = async (gold, food, wood, ore, betTons = 0) => {
    try {
      const r = await api.joinRolls(gold, food, wood, ore, betTons);
      if (r.error) { setMsg({ type: 'lose', text: r.error }); setTimeout(() => setMsg(null), 2500); return r; }
      if (r.tons != null) setTons(r.tons);
      if (r.resources) setResources(prev => ({ ...prev, ...r.resources }));
      if (r.added) {
        setMsg({ type: 'win', text: `✅ ${t('fair.rollsBetAdded')}` });
        setTimeout(() => setMsg(null), 2000);
      }
      onReload?.();
      await load();
      return r;
    } catch (e) {
      setMsg({ type: 'lose', text: e.message });
      setTimeout(() => setMsg(null), 2500);
      return { error: e.message };
    }
  };

  const handleTonRollsJoin = async (betTons) => {
    try {
      const r = await api.joinTonRolls(betTons);
      if (r.error) { setMsg({ type: 'lose', text: r.error }); setTimeout(() => setMsg(null), 2500); return r; }
      if (r.tons != null) setTons(r.tons);
      if (r.added) {
        setMsg({ type: 'win', text: `✅ ${t('fair.rollsBetAdded')}` });
        setTimeout(() => setMsg(null), 2000);
      }
      onReload?.();
      await load();
      return r;
    } catch (e) {
      setMsg({ type: 'lose', text: e.message });
      setTimeout(() => setMsg(null), 2500);
      return { error: e.message };
    }
  };

  const openAmbRoom = (roomId) => {
    setAmbRoomId(roomId || null);
    setTab('ambRoom');
  };

  const isAmbassador = !!info?.isAmbassador;
  const stats = info?.stats || {};

  const endsAt = info?.config?.endsAt || 0;
  const reopensAt = info?.config?.reopensAt || 0;
  const [countdown, setCountdown] = useState('');
  const [reopenCountdown, setReopenCountdown] = useState('');
  useEffect(() => {
    if (!endsAt) return;
    const tick = () => {
      const left = Math.max(0, endsAt - Date.now());
      if (left <= 0) {
        const reopened = reopensAt && Date.now() >= reopensAt;
        setCountdown(reopened ? '' : t('fair.ended'));
        return;
      }
      const d = Math.floor(left / 86400000);
      const h = Math.floor((left % 86400000) / 3600000);
      const m = Math.floor((left % 3600000) / 60000);
      const s = Math.floor((left % 60000) / 1000);
      setCountdown(
        d > 0 ? `${d}${t('fair.dayShort')} ${h}${t('fair.hourShort')} ${m}${t('fair.minShort')}`
               : `${h}${t('fair.hourShort')} ${m}${t('fair.minShort')} ${s}${t('fair.secShort')}`
      );
    };
    tick();
    const iv = setInterval(tick, 1000);
    return () => clearInterval(iv);
  }, [endsAt, reopensAt, t]);

  useEffect(() => {
    if (!reopensAt) return;
    const tick = () => {
      const left = Math.max(0, reopensAt - Date.now());
      if (left <= 0) { setReopenCountdown(''); return; }
      const d = Math.floor(left / 86400000);
      const h = Math.floor((left % 86400000) / 3600000);
      const m = Math.floor((left % 3600000) / 60000);
      setReopenCountdown(`${d}${t('fair.dayShort')} ${h}${t('fair.hourShort')} ${m}${t('fair.minShort')}`);
    };
    tick();
    const iv = setInterval(tick, 60000);
    return () => clearInterval(iv);
  }, [reopensAt, t]);

  // Игрок мог купить платный вход за яйца Василиска — тогда сервер отдаёт полную
  // ярмарку (info.closed отсутствует) даже после сезонного endsAt (в прошлом).
  // Без этой проверки клиент считал ярмарку «просроченной» по старому endsAt и
  // показывал экран закрытия — человек платил яйца, а внутрь не попадал.
  const hasActivePass = (info?.fairPassUntil || 0) > Date.now() || !!info?.hasFairPass;
  const fairExpired = endsAt > 0 && Date.now() >= endsAt && !hasActivePass;
  if (info?.closed || fairExpired) {
    const passEggCost = info?.config?.passEggCost || 1000;
    const passHours = info?.config?.passDurationHours || 24;
    const eggBal = Math.floor(info?.basiliskEggs || 0);
    const canPay = eggBal >= passEggCost;
    const buyPass = async () => {
      if (buyingPass) return;
      setBuyingPass(true);
      try {
        const r = await api.buyFairPass();
        if (r?.error) {
          const em = r.error === 'not_enough_eggs'
            ? (t('fair.passNoEggs') || trx("Нужно {0} 🥚 (у вас {1})", [passEggCost, r.have ?? eggBal]))
            : (r.message || r.error);
          setMsg({ type: 'lose', text: em });
          setTimeout(() => setMsg(null), 2800);
        } else {
          setMsg({ type: 'win', text: trx("✅ {0} {1}ч", [t('fair.passBought') || trx("Вход открыт на"), passHours]) });
          onReload?.();
          await load();
          setTimeout(() => setMsg(null), 2500);
        }
      } catch (e) {
        setMsg({ type: 'lose', text: e.message });
        setTimeout(() => setMsg(null), 2800);
      } finally {
        setBuyingPass(false);
      }
    };
    const closedContent = (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: 300, textAlign: 'center', padding: 24 }}>
        <div style={{ marginBottom: 16 }}><UiIcon id="fair_logo" size={72} /></div>
        <div style={{ fontSize: 22, fontWeight: 800, background: 'linear-gradient(135deg, #f472b6, #fbbf24)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', marginBottom: 12 }}>
          {t('fair.closedTitle') || 'The Fair is closed'}
        </div>
        <div style={{ fontSize: 14, color: '#aaa', marginBottom: 20, lineHeight: 1.5 }}>
          {t('fair.closedDesc') || 'The traders have packed up. A new Fair will open soon!'}
        </div>
        {msg && (
          <div className={`fair-result ${msg.type === 'win' ? 'fair-result--win' : 'fair-result--lose'}`} style={{ marginBottom: 14 }}>
            {msg.text}
          </div>
        )}
        {/* Платный вход за яйца Василиска — когда ярмарка не приехала от игры.
            Продажа выключена сервером (config.passSaleEnabled=false): ярмарка
            бесплатная, каждое воскресенье. */}
        {info?.config?.passSaleEnabled && <div style={{ background: 'rgba(106,170,64,0.12)', border: '1px solid rgba(106,170,64,0.4)', borderRadius: 14, padding: '16px 20px', marginBottom: 16, width: '100%', maxWidth: 340 }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: '#cde9a6', marginBottom: 6 }}>
            🥚 {t('fair.passTitle') || trx("Открыть ярмарку сейчас")}
          </div>
          <div style={{ fontSize: 13, color: '#aaa', marginBottom: 12, lineHeight: 1.4 }}>
            {(t('fair.passDesc') || trx("Вход на {h} ч за {n} яиц Василиска")).replace('{h}', passHours).replace('{n}', passEggCost.toLocaleString())}
          </div>
          <div style={{ fontSize: 12, color: canPay ? '#8fce55' : '#e08a8a', marginBottom: 12 }}>
            {t('fair.passBalance') || trx("У вас")}: {eggBal.toLocaleString()} 🥚
          </div>
          <button
            onClick={buyPass}
            disabled={buyingPass || !canPay}
            style={{ width: '100%', padding: '12px 20px', borderRadius: 12, border: 'none', background: canPay ? 'linear-gradient(135deg,#6aaa40,#8fce55)' : 'rgba(255,255,255,0.08)', color: canPay ? '#12240a' : '#888', fontSize: 15, fontWeight: 800, cursor: canPay && !buyingPass ? 'pointer' : 'not-allowed' }}
          >
            {buyingPass ? '…' : `${t('fair.passBuy') || trx("Войти")} · ${passEggCost.toLocaleString()} 🥚`}
          </button>
        </div>}
        {reopenCountdown && (
          <div style={{ background: 'rgba(251,191,36,0.1)', border: '1px solid rgba(251,191,36,0.3)', borderRadius: 12, padding: '14px 24px', marginBottom: 16 }}>
            <div style={{ fontSize: 12, color: '#fbbf24', marginBottom: 4 }}>{t('fair.reopensIn') || 'Reopens in'}</div>
            <div style={{ fontSize: 28, fontWeight: 800, color: '#fff', letterSpacing: 1 }}>{reopenCountdown}</div>
          </div>
        )}
        <button className="fair-panel__close-btn" onClick={onClose} style={{ marginTop: 12, padding: '10px 32px', borderRadius: 10, border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.08)', color: '#fff', fontSize: 14, cursor: 'pointer' }}>
          {t('common.close') || 'Close'}
        </button>
      </div>
    );
    if (embedded) return <div className="fair-panel fair-panel--embedded">{closedContent}</div>;
    return (
      <div className="fair-overlay" onClick={onClose}>
        <div className="fair-panel" onClick={e => e.stopPropagation()}>
          <button className="fair-panel__close" onClick={onClose}>✕</button>
          {closedContent}
        </div>
      </div>
    );
  }

  const content = (
    <>
      {!embedded && (
        <div className="fair-panel__header">
          <div className="fair-panel__title">
            <img className="fx-tent" src="/assets/fair/ic-tent.webp" alt="" /> <span className="fx-title-txt">{t('fair.title')}</span>
            {countdown && !info?.config?.forceOpen && <span className="fair-countdown">⏳ {countdown}</span>}
          </div>
          <div className="fair-panel__balance">
            <span><ResIcon res="gold" size={14} /> {Math.floor(resources.gold).toLocaleString()}</span>
            <span><ResIcon res="food" size={14} /> {Math.floor(resources.food).toLocaleString()}</span>
            <span><ResIcon res="wood" size={14} /> {Math.floor(resources.wood).toLocaleString()}</span>
            <span><ResIcon res="ore" size={14} /> {Math.floor(resources.ore).toLocaleString()}</span>
            <span><UiIcon id="currency_ton" size={14} /> {(+tons).toFixed(2)}</span>
          </div>
        </div>
      )}

      {msg && (
        <div className={`fair-result ${msg.type === 'win' ? 'fair-result--win' : 'fair-result--lose'}`} style={{marginBottom: 8}}>
          {msg.text}
        </div>
      )}

      {tab !== 'ambRoom' && (
        <div className="fair-tabs">
          <button className={`fair-tab ${tab === 'tarot' ? 'active' : ''}`} onClick={() => switchTab('tarot')}><img className="fx-tab-ico" src="/assets/fair/ic-tarot.webp" alt="" /><span className="fair-tab__lbl">{t('fairx.tarotTab')}{!isEntUnlocked('tarot') && <span className="fair-tab__lock">🔒</span>}</span></button>
          <button className={`fair-tab ${tab === 'roulette' ? 'active' : ''}`} onClick={() => switchTab('roulette')}><img className="fx-tab-ico" src="/assets/fair/ic-wheel.webp" alt="" /><span className="fair-tab__lbl">{t('fair.wheelTab')}{!isEntUnlocked('roulette') && <span className="fair-tab__lock">🔒</span>}</span></button>
          {gamesEnabled && (
            <button className={`fair-tab ${tab === 'casino' ? 'active' : ''}`} onClick={() => switchTab('casino')}><img className="fx-tab-ico" src="/assets/fair/ic-games.webp" alt="" /><span className="fair-tab__lbl">{t('fairx.gamesTab')}{!isEntUnlocked('casino') && <span className="fair-tab__lock">🔒</span>}</span></button>
          )}
          <button className={`fair-tab ${tab === 'stats' ? 'active' : ''}`} onClick={() => switchTab('stats')}><img className="fx-tab-ico" src="/assets/fair/ic-stats.webp" alt="" /><span className="fair-tab__lbl">{t('fairx.statsTab')}</span></button>
        </div>
      )}

      <div className="fair-content">
        {false && tab === 'trader' && (
          <TraderTab trader={info?.trader} gold={resources.gold} tons={tons} onBuy={handleTraderBuy} t={t} />
        )}
        {tab === 'roulette' && (
          isEntUnlocked('roulette')
            ? <WheelTab wheel={info?.wheel} resources={resources} tons={tons} onResult={handleResult} onReload={load} t={t} />
            : <EntLockGate title={t('fair.wheelTab')} cost={entCost} eggs={myEggs} busy={unlockingEnt === 'roulette'} onUnlock={() => handleUnlockEnt('roulette')} />
        )}
        {tab === 'ambRoom' && (
          <AmbRollsRoom
            roomId={ambRoomId}
            isAmbassador={isAmbassador}
            telegramId={window.Telegram?.WebApp?.initDataUnsafe?.user?.id}
            onBack={() => { setAmbRoomId(null); switchTab('tarot'); }}
            t={t}
          />
        )}
        {tab === 'casino' && gamesEnabled && (
          isEntUnlocked('casino')
            ? <CasinoSection onReload={reloadAll} />
            : <EntLockGate title={t('fairx.gamesTab')} cost={entCost} eggs={myEggs} busy={unlockingEnt === 'casino'} onUnlock={() => handleUnlockEnt('casino')} />
        )}
        {tab === 'tarot' && (
          isEntUnlocked('tarot')
            ? <TarotTab gold={resources.gold} tons={tons} onResult={handleResult} onRefresh={load} t={t} tarotState={info?.tarot} />
            : <EntLockGate title={`🔮 ${t('fairx.tarotTitle')}`} cost={costFor('tarot')} eggs={myEggs} busy={unlockingEnt === 'tarot'} onUnlock={() => handleUnlockEnt('tarot')} />
        )}
        {tab === 'stats' && (
          <FairStatsTab stats={stats} history={info?.history} t={t} />
        )}
      </div>
    </>
  );

  if (embedded) {
    return <div className="fair-panel fair-panel--embedded">{content}</div>;
  }

  return (
    <div className="fair-overlay" onClick={onClose}>
      <div className="fair-panel" onClick={e => e.stopPropagation()}>
        <FairSoundSettings t={t} />
        <button className="fair-panel__close" onClick={onClose}>✕</button>
        {content}
      </div>
    </div>
  );
}

// Шестерёнка настроек звука рядом с крестиком (Олег 2026-12-20). Те же ключи,
// что в профиле игрока (cv_music / cv_sfx / cv_vol), поэтому всё совпадает.
function FairSoundSettings({ t }) {
  const ls = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } };
  const [open, setOpen] = useState(false);
  const [music, setMusic] = useState(() => ls('cv_music', true));
  const [sfx, setSfx] = useState(() => ls('cv_sfx', true));
  const [vol, setVol] = useState(() => ls('cv_vol', 20));
  const onMusic = (on) => {
    setMusic(on); save('cv_music', on);
    if (on) playMusic('/sounds/fair-music.mp3'); else stopMusic();
  };
  const onSfx = (on) => { setSfx(on); save('cv_sfx', on); if (on) playSound('tab'); };
  const onVol = (v) => { setVol(v); save('cv_vol', v); updateMusicVolume(); };
  return (
    <>
      <button type="button" className={`fair-panel__gear ${open ? 'active' : ''}`} onClick={() => setOpen(o => !o)} aria-label={t('topbar.sound')}>⚙</button>
      {open && (
        <div className="fair-sound" onClick={e => e.stopPropagation()}>
          <div className="fair-sound__title">{t('topbar.sound')}</div>
          <label className="fair-sound__row">
            <span>{t('topbar.music')}</span>
            <input type="checkbox" checked={music} onChange={e => onMusic(e.target.checked)} />
            <span className="fair-sound__switch" />
          </label>
          <label className="fair-sound__row">
            <span>{t('topbar.sfx')}</span>
            <input type="checkbox" checked={sfx} onChange={e => onSfx(e.target.checked)} />
            <span className="fair-sound__switch" />
          </label>
          <input className="fair-sound__vol" type="range" min="0" max="100" step="5" value={vol} onChange={e => onVol(+e.target.value)} />
        </div>
      )}
    </>
  );
}
