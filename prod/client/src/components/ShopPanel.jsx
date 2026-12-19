import { useState } from 'react';
import { useT } from '../i18n';
import TonDisclaimer from './TonDisclaimer';

// Ключи имён зданий — сами подписи берутся из перевода shopx.bld.* внутри компонента.
const BUILDING_KEYS = {
  townhall: 'bldTownhall', hut: 'bldHut', mill: 'bldMill', sawmill: 'bldSawmill',
  mine: 'bldMine', warehouse: 'bldWarehouse',
};

// Ключи подписей предметов (эмодзи + длительность) — переводятся в shopx.item.*
const ITEM_KEYS = {
  dome_4h: 'itemDome4h', dome_8h: 'itemDome8h', dome_12h: 'itemDome12h',
  dome_24h: 'itemDome24h', dome_3d: 'itemDome3d', dome_7d: 'itemDome7d',
  boost_all_5m: 'itemAll5m', boost_all_15m: 'itemAll15m',
  boost_all_30m: 'itemAll30m', boost_all_1h: 'itemAll1h',
  boost_all_3h: 'itemAll3h',
  boost_construction_10m: 'itemBuild10m', boost_construction_30m: 'itemBuild30m',
  boost_construction_1h: 'itemBuild1h', boost_construction_3h: 'itemBuild3h',
  boost_production_15m: 'itemProd15m', boost_production_1h: 'itemProd1h',
  boost_production_3h: 'itemProd3h',
  boost_research_1h: 'itemResearch1h', boost_training_1h: 'itemTraining1h',
};

const RES_ICONS = { gold: '🪙', food: '🍖', wood: '🪵', ore: '⛏️' };

function formatNum(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(0) + 'K';
  return n.toString();
}

function PackCard({ pack, tons, onBuy }) {
  const { t } = useT();
  const [confirming, setConfirming] = useState(false);
  const [buying, setBuying] = useState(false);
  const price = pack.discountPrice != null ? pack.discountPrice : pack.price;
  const canAfford = tons >= price;

  const bldName = (type) => (BUILDING_KEYS[type] ? t(`shopx.${BUILDING_KEYS[type]}`) : type);
  const itemLabel = (id) => (ITEM_KEYS[id] ? t(`shopx.${ITEM_KEYS[id]}`) : id);

  const handleBuy = async () => {
    if (!confirming) { setConfirming(true); return; }
    setBuying(true);
    try {
      await onBuy(pack.id);
    } finally {
      setBuying(false);
      setConfirming(false);
    }
  };

  const tierClass = pack.id === 'vip' ? 'shop-card--vip' : pack.id === 'empire' ? 'shop-card--epic' : pack.id === 'growth' ? 'shop-card--rare' : '';

  return (
    <div className={`shop-card ${tierClass} ${pack.purchased ? 'shop-card--purchased' : ''}`}>
      <div className="shop-card__header">
        <span className="shop-card__icon">{pack.icon}</span>
        <div className="shop-card__title-block">
          <span className="shop-card__name">{pack.name}</span>
          <div className="shop-card__price-row">
            {pack.discountPrice != null && (
              <span className="shop-card__old-price">{pack.price} GRAM</span>
            )}
            <span className="shop-card__price">{price} GRAM</span>
          </div>
        </div>
        {pack.purchased && <span className="shop-card__check">✅</span>}
      </div>

      <div className="shop-card__contents">
        {pack.buildings.length > 0 && (
          <div className="shop-card__section">
            <span className="shop-card__section-title">🏗️ {t('shopx.secBuildings')}</span>
            <div className="shop-card__items">
              {pack.buildings.map((b, i) => (
                <span key={i} className="shop-card__tag shop-card__tag--building">
                  {bldName(b.type)} L{b.level}{b.count > 1 ? ` ×${b.count}` : ''}
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="shop-card__section">
          <span className="shop-card__section-title">📦 {t('shopx.secResources')}</span>
          <div className="shop-card__items">
            {Object.entries(pack.resources).map(([res, amount]) => (
              <span key={res} className="shop-card__tag shop-card__tag--resource">
                {RES_ICONS[res]} {formatNum(amount)}
              </span>
            ))}
          </div>
        </div>

        <div className="shop-card__section">
          <span className="shop-card__section-title">🎒 {t('shopx.secItems')}</span>
          <div className="shop-card__items">
            {Object.entries(pack.items).map(([itemId, qty]) => (
              <span key={itemId} className="shop-card__tag shop-card__tag--item">
                {itemLabel(itemId)} ×{qty}
              </span>
            ))}
          </div>
        </div>

        {pack.specialEffects?.productionBoost && (
          <div className="shop-card__section">
            <span className="shop-card__section-title">🚀 {t('shopx.secBonus')}</span>
            <div className="shop-card__items">
              <span className="shop-card__tag shop-card__tag--special">
                {t('shopx.prodBoost', { mult: pack.specialEffects.productionBoost.multiplier })}
              </span>
            </div>
          </div>
        )}
      </div>

      {!pack.purchased && (
        <button
          className={`shop-card__buy-btn ${!canAfford ? 'shop-card__buy-btn--disabled' : ''} ${confirming ? 'shop-card__buy-btn--confirm' : ''}`}
          onClick={handleBuy}
          disabled={!canAfford || buying}
          onBlur={() => setConfirming(false)}
        >
          {buying ? t('shopx.buying') : confirming ? t('shopx.confirmBuy', { price }) : t('shopx.buyFor', { price })}
        </button>
      )}

      {pack.purchased && (
        <div className="shop-card__purchased-label">{t('shopx.purchased')}</div>
      )}
    </div>
  );
}

export default function ShopPanel({ packs, tons, onBuyPack, onClose }) {
  const { t } = useT();
  if (!packs || !packs.length) return null;

  return (
    <div className="shop-panel">
      <div className="shop-panel__header">
        <span className="shop-panel__title">🛒 {t('shopx.title')}</span>
        <button className="shop-panel__close" onClick={onClose}>✕</button>
      </div>
      {/* Памятка про GRAM: пакеты покупаются за реальный GRAM. */}
      <div style={{ padding: '0 12px' }}><TonDisclaimer compact /></div>
      <div className="shop-panel__list">
        {packs.map(pack => (
          <PackCard key={pack.id} pack={pack} tons={tons} onBuy={onBuyPack} />
        ))}
      </div>
    </div>
  );
}
