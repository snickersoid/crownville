import { useState, useEffect, useCallback } from 'react';
import { useT } from '../i18n/index.jsx';
import { tItemName } from '../i18n/translate.js';
import * as api from '../api';
import TonConfirmDialog from './TonConfirmDialog';
import GameIcon from './GameIcon';

function formatNum(v) {
  if (v >= 1000000) return (v / 1000000).toFixed(1) + 'M';
  if (v >= 1000) return (v / 1000).toFixed(0) + 'K';
  return v.toString();
}

const RES_ICONS = { gold: '🪙', food: '🍖', wood: '🪵', ore: '⛏️' };

function formatDuration(days, t) {
  const du = t?.('common.day') ?? 'd';
  if (days === 1) return `1 ${du}`;
  return `${days} ${du}`;
}

function canAffordItem(price, resources, tons) {
  for (const r of ['gold', 'food', 'wood', 'ore']) {
    if (price[r] && (resources?.[r] || 0) < price[r]) return false;
  }
  if (price.tons && (tons || 0) < price.tons) return false;
  return true;
}

function maxAffordableQty(price, resources, tons, hardCap = 100) {
  let cap = hardCap;
  for (const r of ['gold', 'food', 'wood', 'ore']) {
    if (price[r]) {
      const have = resources?.[r] || 0;
      cap = Math.min(cap, Math.floor(have / price[r]));
    }
  }
  if (price.tons) {
    const have = tons || 0;
    cap = Math.min(cap, Math.floor(have / price.tons));
  }
  return Math.max(0, cap);
}

function CatalogItemCard({ item, onBuy, onTonBuyItem, onGoldBuyItem, goldForTon, loading, t, resources, tons }) {
  const affordable = canAffordItem(item.price, resources, tons);
  const itemName = tItemName(item.itemId, {}, t) || item.name;
  const isTariff = !!item.tariff;
  const isOwned = !!(item.oneTimePerUser && item.purchased);
  const isOneTime = !!(item.oneTimePerUser);
  const isTonItem = !!item.price.tons;
  // Bulk-buy supported only for resource-priced consumable items.
  // Tariffs / one-time / GRAM-priced items intentionally stay 1-per-action.
  const allowBulk = !isTariff && !isOneTime && !isTonItem;
  // Почасовые купола/ускорения (Oleg 2026-08-07): игрок сам ставит часы, но
  // не больше недельного остатка (100 ч/нед на SKU) — приходит с сервера.
  const isPoolItem = !!item.poolGrant;
  // Безлим-SKU (ускорения, Oleg 2026-08-10): без недельного лимита — потолок
  // покупки только по наличию золота.
  const isUnlimited = !!item.unlimited;
  const weeklyRemaining = isPoolItem && Number.isFinite(item.weeklyRemaining)
    ? item.weeklyRemaining : 100;
  const hardCap = isUnlimited ? 1000000 : (isPoolItem ? weeklyRemaining : 100);
  const maxQty = allowBulk ? maxAffordableQty(item.price, resources, tons, hardCap) : 1;
  const presets = allowBulk
    ? [1, 10, 25, 50, 100].filter(q => q <= Math.max(1, maxQty))
    : [1];
  const [qty, setQty] = useState(1);
  useEffect(() => {
    if (qty > Math.max(1, maxQty)) setQty(Math.max(1, maxQty));
  }, [maxQty, qty]);
  const effectiveQty = Math.max(1, Math.min(qty, Math.max(1, maxQty)));
  const totalPrice = {};
  for (const r of ['gold', 'food', 'wood', 'ore']) {
    if (item.price[r]) totalPrice[r] = item.price[r] * effectiveQty;
  }
  if (item.price.tons) totalPrice.tons = item.price.tons * effectiveQty;

  const goldPrice = item.price.tons ? (goldForTon ? goldForTon(item.price.tons) : 0) : 0;
  const canAffordGold = goldPrice > 0 && (resources?.gold || 0) >= goldPrice;

  if (isTariff) {
    const days = item.tariff.days;
    const mult = item.tariff.multiplier || 2;
    const tariffName = t('shop.tariff_' + days + 'd') || `${days} ${t('common.day')}`;
    return (
      <div className={`shop-item shop-item--tariff ${isOwned ? 'shop-item--owned' : ''}`}>
        <span className="shop-item__icon" style={{ fontSize: 32 }}>{item.icon}</span>
        <div className="shop-item__info">
          <div className="shop-item__name" style={{ fontSize: 15, fontWeight: 700 }}>{tariffName}</div>
          <div className="shop-item__grant" style={{ color: '#10b981', fontWeight: 600 }}>
            ⚡ ×{mult} {t('shop.tariffProd') || t('ishx.tariffProd')}
          </div>
          <div className="shop-item__grant" style={{ fontSize: 12, opacity: 0.8 }}>
            ⏱ {days} {t('common.day') || 'd'}
          </div>
          <div className="shop-item__price">
            <span style={{ color: (tons || 0) < item.price.tons ? '#ff6655' : undefined, fontWeight: 700 }}>💎 {item.price.tons} GRAM</span>
            {goldPrice > 0 && (
              <span style={{ marginLeft: 8, color: canAffordGold ? '#f5c542' : '#ff6655', fontWeight: 700 }}>
                🪙 {formatNum(goldPrice)}
              </span>
            )}
          </div>
        </div>
        <div className="shop-item__actions" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <button
            className="shop-item__buy"
            onClick={() => onTonBuyItem(item)}
            disabled={loading || !affordable || isOwned}
          >
            {isOwned ? `✓ ${t('shop.tariffOwned') || t('ishx.owned')}` : `💎 ${t('shop.buy') || 'Buy'}`}
          </button>
          {goldPrice > 0 && !isOwned && (
            <button
              className="shop-item__buy shop-item__buy--gold"
              onClick={() => onGoldBuyItem(item, 1)}
              disabled={loading || !canAffordGold}
              style={{ background: 'linear-gradient(180deg,#f5c542,#c9971f)', color: '#3a2b00' }}
            >
              🪙 {t('shop.buy') || 'Buy'}
            </button>
          )}
        </div>
      </div>
    );
  }

  const presetBtnStyle = {
    minWidth: 28,
    padding: '2px 6px',
    fontSize: 11,
    borderRadius: 4,
    border: '1px solid rgba(255,255,255,0.18)',
    background: 'rgba(255,255,255,0.04)',
    color: '#cfd6e1',
    cursor: 'pointer',
  };
  const presetBtnActive = {
    ...presetBtnStyle,
    background: 'rgba(76,175,80,0.22)',
    borderColor: 'rgba(76,175,80,0.55)',
    color: '#fff',
    fontWeight: 700,
  };

  return (
    <div className="shop-item">
      <span className="shop-item__icon">{item.icon?.startsWith('/') ? <GameIcon icon={item.icon} size={28} /> : item.icon}</span>
      <div className="shop-item__info">
        <div className="shop-item__name">
          {itemName}
          {allowBulk && effectiveQty > 1 && (
            <span style={{ marginLeft: 6, color: '#10b981', fontWeight: 600 }}>×{effectiveQty}</span>
          )}
        </div>
        {item.grant && (
          <div className="shop-item__grant">
            {Object.entries(item.grant).map(([r, v]) => (
              <span key={r} style={{ marginRight: 6 }}>{RES_ICONS[r]} +{formatNum(v * effectiveQty)}</span>
            ))}
          </div>
        )}
        <div className="shop-item__price">
          {['gold', 'food', 'wood', 'ore'].filter(r => totalPrice[r]).map(r => (
            <span key={r} style={{ marginRight: 6, color: (resources?.[r] || 0) < totalPrice[r] ? '#ff6655' : undefined }}>{RES_ICONS[r]} {formatNum(totalPrice[r])}</span>
          ))}
          {totalPrice.tons && <span style={{ color: (tons || 0) < totalPrice.tons ? '#ff6655' : undefined }}>💎 {totalPrice.tons} GRAM</span>}
        </div>
        {allowBulk && (maxQty > 1 || isPoolItem) && (
          <div style={{ display: 'flex', gap: 4, marginTop: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: 10, color: '#888', marginRight: 2 }}>
              {isPoolItem ? (t('shop.hours') || t('ishx.hours')) : (t('shop.qty') || 'Qty')}:
            </span>
            {presets.map(p => (
              <button
                key={p}
                type="button"
                style={effectiveQty === p ? presetBtnActive : presetBtnStyle}
                onClick={() => setQty(p)}
                disabled={loading || p > maxQty}
              >
                {p}
              </button>
            ))}
            {maxQty > 1 && (
              <button
                type="button"
                style={effectiveQty === maxQty && !presets.includes(maxQty) ? presetBtnActive : presetBtnStyle}
                onClick={() => setQty(maxQty)}
                disabled={loading}
                title={`${t('shop.qtyMax') || 'Max'} ${maxQty}`}
              >
                {t('shop.qtyMax') || 'max'} ({maxQty})
              </button>
            )}
            {/* Своё окошко ввода — игрок сам ставит количество (часов) */}
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={Math.max(1, maxQty)}
              value={qty}
              onChange={e => {
                const raw = parseInt(e.target.value, 10);
                if (Number.isNaN(raw)) { setQty(1); return; }
                setQty(Math.max(1, Math.min(raw, Math.max(1, maxQty))));
              }}
              disabled={loading || maxQty < 1}
              style={{
                width: 56, padding: '2px 6px', fontSize: 12, borderRadius: 4,
                border: '1px solid rgba(255,255,255,0.18)',
                background: 'rgba(255,255,255,0.06)', color: '#fff',
              }}
            />
          </div>
        )}
        {isPoolItem && item.weeklyCap != null && (
          <div style={{ fontSize: 10, color: weeklyRemaining <= 0 ? '#ff6655' : '#888', marginTop: 3 }}>
            {(t('shop.weeklyLeft') || t('ishx.weeklyLeft'))}: {weeklyRemaining}/{item.weeklyCap} {t('shop.hoursShort') || t('ishx.hoursShort')}
          </div>
        )}
      </div>
      <div className="shop-item__actions" style={item.price.tons ? { display: 'flex', flexDirection: 'column', gap: 4 } : undefined}>
        <button
          className="shop-item__buy"
          onClick={() => (item.price.tons ? onTonBuyItem(item) : onBuy(item.itemId, effectiveQty))}
          disabled={loading || !affordable || effectiveQty < 1}
        >
          {item.price.tons ? `💎 ${t('shop.buy') || 'Buy'}` : (t('shop.buy') || 'Buy')}
          {allowBulk && effectiveQty > 1 && ` ×${effectiveQty}`}
        </button>
        {item.price.tons > 0 && (
          <button
            className="shop-item__buy shop-item__buy--gold"
            onClick={() => onGoldBuyItem(item, 1)}
            disabled={loading || !canAffordGold}
            style={{ background: 'linear-gradient(180deg,#f5c542,#c9971f)', color: '#3a2b00' }}
          >
            🪙 {formatNum(goldPrice)}
          </button>
        )}
      </div>
    </div>
  );
}

function PackCard({ pack, onTonPackBuy, onGoldPackBuy, goldForTon, loading, t, tons, resources }) {
  const isSub = pack.packType === 'subscription';
  const isStarter = pack.packType === 'starter';
  const hasActiveSub = !!pack.activeSub;
  const overlap = pack.starterOverlap;
  const allOwned = overlap?.allOwned;
  const isOwnedPack = pack.purchased && !pack.repeatable;
  const goldPrice = goldForTon && !pack.tonOnly ? goldForTon(pack.price) : 0; // 11.12: паки «готовый город» — только TON
  const canAffordGold = goldPrice > 0 && (resources?.gold || 0) >= goldPrice;

  return (
    <div className={`shop-pack-card ${pack.purchased && !pack.repeatable ? 'shop-pack-card--owned' : ''} ${hasActiveSub ? 'shop-pack-card--active' : ''} ${allOwned ? 'shop-pack-card--overlap' : ''}`}>
      <div className="shop-pack-card__header">
        <span className="shop-pack-card__icon">{pack.icon?.startsWith('/') ? <GameIcon icon={pack.icon} size={32} /> : pack.icon}</span>
        <div>
          <div className="shop-pack-card__name">{t('packs.name_' + pack.id) || pack.name}</div>
          {isSub && (
            <div className="shop-pack-card__duration">{formatDuration(pack.durationDays, t)}</div>
          )}
          {(() => {
            const dk = 'packs.desc_' + pack.id;
            const dv = t(dk);
            return dv && dv !== dk ? <div className="shop-pack-card__desc">{dv}</div> : null;
          })()}
        </div>
      </div>

      <div className="shop-pack-card__content">
        {isStarter && overlap && (
          <div className={`shop-pack-card__overlap-warn ${allOwned ? 'shop-pack-card__overlap-warn--full' : ''}`}>
            ⚠️ {allOwned
              ? t('packs.overlapAll')
              : t('packs.overlapPartial', { owned: overlap.owned, total: overlap.total })}
          </div>
        )}

        {isSub && pack.dailyRewards && (
          <>
            <div className="shop-pack-card__section-label">{t('packs.perDay')}</div>
            {pack.dailyRewards.resources && Object.entries(pack.dailyRewards.resources).filter(([, v]) => v > 0).length > 0 && (
              <div className="shop-pack-card__resources">
                {Object.entries(pack.dailyRewards.resources).filter(([, v]) => v > 0).map(([r, v]) => (
                  <span key={r}>{RES_ICONS[r]} {formatNum(v)}</span>
                ))}
              </div>
            )}
            {pack.dailyRewards.items && Object.keys(pack.dailyRewards.items).length > 0 && (
              <div className="shop-pack-card__items">
                {Object.entries(pack.dailyRewards.items).map(([id, qty]) => (
                  <div key={id}>{qty}× {tItemName(id, {}, t)}</div>
                ))}
              </div>
            )}
          </>
        )}

        {isStarter && (
          <>
            {pack.buildings && pack.buildings.length > 0 && (
              <div className="shop-pack-card__buildings">
                🏗️ {pack.buildings.map(b => `${t('bld.' + b.type) || b.type} ${t('common.level')}${b.level}${b.count > 1 ? ` ×${b.count}` : ''}`).join(', ')}
              </div>
            )}
            {Object.entries(pack.resources || {}).filter(([, v]) => v > 0).length > 0 && (
              <div className="shop-pack-card__resources">
                {Object.entries(pack.resources).filter(([, v]) => v > 0).map(([r, v]) => (
                  <span key={r}>{RES_ICONS[r]} {formatNum(v)}</span>
                ))}
              </div>
            )}
            {pack.troops && Object.keys(pack.troops).length > 0 && (
              <div className="shop-pack-card__troops">
                <GameIcon icon="/uploads/icon_troop_infantry.png" size={14} /> {Object.entries(pack.troops).map(([tp, c]) => `${c} ${t('troops.' + tp) || tp}`).join(', ')}
              </div>
            )}
            {pack.items && Object.keys(pack.items).length > 0 && (
              <div className="shop-pack-card__items">
                {Object.entries(pack.items).map(([id, qty]) => (
                  <div key={id}>{qty}× {tItemName(id, {}, t)}</div>
                ))}
              </div>
            )}
          </>
        )}

        {hasActiveSub && (
          <div className="shop-pack-card__active-badge">
            ✅ {t('packs.active')} — {pack.activeSub.daysLeft} {t('common.day')} {t('packs.left')}
          </div>
        )}
      </div>

      <button
        className="shop-pack-card__buy"
        onClick={() => onTonPackBuy(pack)}
        disabled={loading || isOwnedPack || (tons || 0) < pack.price}
      >
        {isOwnedPack
          ? `✓ ${t('packs.bought')}`
          : isSub
            ? `💎 ${pack.price} GRAM / ${pack.durationDays} ${t('common.day')}`
            : `💎 ${pack.price} GRAM`}
      </button>
      {!isOwnedPack && goldPrice > 0 && (
        <button
          className="shop-pack-card__buy shop-pack-card__buy--gold"
          onClick={() => onGoldPackBuy(pack)}
          disabled={loading || !canAffordGold}
          style={{ marginTop: 4, background: 'linear-gradient(180deg,#f5c542,#c9971f)', color: '#3a2b00' }}
        >
          🪙 {formatNum(goldPrice)}
        </button>
      )}
    </div>
  );
}

// Oleg 2026-08-07: premium-вкладка убрана — GRAM-ускорения больше не продаются;
// в domes/boosts остался только единый почасовой SKU (1000 голды / час).
const ALL_TABS = ['tariffs', 'domes', 'boosts', 'packs'];


export default function ShopPanel({ onClose, onReload, tons, resources, goldPerTon }) {
  const { t } = useT();
  const goldRate = goldPerTon?.rate || 10_000_000;
  const goldForTon = (ton) => Math.ceil((ton || 0) * goldRate);
  const [data, setData] = useState(null);
  const [tab, setTab] = useState('tariffs');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);
  const [tonConfirm, setTonConfirm] = useState(null);

  useEffect(() => {
    api.getShopCatalog()
      .then(d => setData(d))
      .catch(e => setError(e.message));
  }, []);

  const showMsg = useCallback((msg, isErr = false) => {
    if (isErr) { setError(msg); setTimeout(() => setError(null), 3000); }
    else { setSuccess(msg); setTimeout(() => setSuccess(null), 3000); }
  }, []);

  const handlePackBuy = useCallback(async (packId, payWith = 'ton') => {
    setLoading(true);
    try {
      await api.buyShopPack(packId, payWith);
      showMsg(t('packs.bought') || 'Purchased!');
      onReload?.();
      const d = await api.getShopCatalog();
      setData(d);
    } catch (e) { showMsg(e.message, true); }
    finally { setLoading(false); }
  }, [onReload, showMsg, t]);

  const handleItemBuy = useCallback(async (itemId, qty, payWith = 'ton') => {
    setLoading(true);
    try {
      await api.buyShopItem(itemId, qty, payWith);
      showMsg(t('packs.bought') || 'Purchased!');
      onReload?.();
      const d = await api.getShopCatalog();
      setData(d);
    } catch (e) { showMsg(e.message, true); }
    finally { setLoading(false); }
  }, [onReload, showMsg, t]);

  const catalog = data?.catalog || [];
  const allPacks = data?.shopPacks || [];

  const tabLabels = {
    tariffs: `🎟️ ${t('shop.catTariffs') || t('ishx.catTariffs')}`,
    domes: `🛡️ ${t('shop.catDomes') || 'Domes'}`,
    boosts: `⚡ ${t('shop.catBoosts') || 'Boosts'}`,
    premium: `💎 ${t('shop.catPremium') || 'Premium'}`,
    packs: `📦 ${t('packs.shopTitle') || 'Packs'}`,
  };

  const isPacks = tab === 'packs';
  const catItems = !isPacks ? catalog.filter(i => i.category === tab) : [];

  return (
    <div className="shop-overlay" onClick={onClose}>
      <div className="shop-panel" onClick={e => e.stopPropagation()}>
        <button className="shop-panel__close" onClick={onClose}>✕</button>
        <div className="shop-panel__title">🛒 {t('shop.title') || 'Shop'}</div>
        <div className="shop-panel__balance">💎 {(tons || 0).toFixed(2)} GRAM</div>

        {error && <div className="shop-panel__error">{error}</div>}
        {success && <div className="shop-panel__success">{success}</div>}

        <div className="shop-panel__content">
          {!data ? (
            <div className="shop-panel__empty" style={{ padding: '40px 0' }}>⏳ {t('common.loading')}</div>
          ) : (<>

          <div className="shop-panel__tabs">
            {ALL_TABS.map(tb => (
              <button
                key={tb}
                className={`shop-panel__tab ${tab === tb ? 'active' : ''}`}
                onClick={() => setTab(tb)}
              >
                {tabLabels[tb]}
              </button>
            ))}
          </div>

          {!isPacks && (
            <div className="shop-panel__items">
              {catItems.length === 0 && <div className="shop-panel__empty">{t('shop.noPacks') || 'Nothing here'}</div>}
              {catItems.map(item => (
                <CatalogItemCard
                  key={item.itemId}
                  item={item}
                  onBuy={handleItemBuy}
                  onTonBuyItem={(item) => setTonConfirm({
                    title: t('shop.buy') || 'Buy',
                    desc: tItemName(item.itemId, {}, t) || item.name,
                    cost: item.price.tons,
                    action: () => handleItemBuy(item.itemId, 1),
                  })}
                  onGoldBuyItem={(item, qty) => handleItemBuy(item.itemId, qty || 1, 'gold')}
                  goldForTon={goldForTon}
                  loading={loading}
                  t={t}
                  resources={resources}
                  tons={tons}
                />
              ))}
            </div>
          )}

          {isPacks && (
            <div className="shop-packs-grid">
              {allPacks.length === 0 && <div className="shop-panel__empty">{t('packs.noPacks')}</div>}
              {allPacks.map(pack => (
                <PackCard
                  key={pack.id}
                  pack={pack}
                  onTonPackBuy={(pack) => setTonConfirm({
                    title: t('packs.shopTitle') || 'Packs',
                    desc: t('packs.name_' + pack.id) || pack.name,
                    cost: pack.price,
                    action: () => handlePackBuy(pack.id),
                  })}
                  onGoldPackBuy={(pack) => handlePackBuy(pack.id, 'gold')}
                  goldForTon={goldForTon}
                  loading={loading}
                  t={t}
                  resources={resources}
                  tons={tons}
                />
              ))}
            </div>
          )}

          </>)}

          <div className="shop-panel__tos">
            <a
              href={t('tos.link')}
              target="_blank"
              rel="noopener noreferrer"
              className="shop-panel__tos-link"
            >
              {t('tos.title')}
            </a>
          </div>
        </div>
      </div>
      {tonConfirm && (
        <TonConfirmDialog
          title={tonConfirm.title}
          description={tonConfirm.desc}
          tonCost={tonConfirm.cost}
          currentTons={tons ?? 0}
          onConfirm={() => { tonConfirm.action(); setTonConfirm(null); }}
          onCancel={() => setTonConfirm(null)}
        />
      )}
    </div>
  );
}
