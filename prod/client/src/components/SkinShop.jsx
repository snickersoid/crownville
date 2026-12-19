// Раздел «Skin» (Olegka 2026-08-28). Купленные скины падают в СЛОТЫ. По тапу на
// слот — меню: «Установить в Скинбокс» (надеть) → работает как скин в PvP.
// Один скин на аккаунт: пока есть скин, магазин закрыт (продай, чтобы сменить).
// Скины чисто косметические — в бою ничего не дают, только вид на карточке разведки.
import { useState, useEffect, useCallback } from 'react';
import { getSkinboxState, buySkin, sellSkin, equipSkin } from '../api';
import { formatNumber } from '../utils';
import { useT } from '../i18n/index.jsx';
import ImageLightbox from './ImageLightbox';

export default function SkinShop({ onChanged }) {
  const { t } = useT();
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(null); // slug текущей операции
  const [err, setErr] = useState('');
  const [menuSlug, setMenuSlug] = useState(null); // открытый слот (меню действий)
  const [zoom, setZoom] = useState(null); // { src, alt } — крупный просмотр скина по тапу

  const load = useCallback(async () => {
    try { setState(await getSkinboxState()); } catch (_) { /* тихо */ }
  }, []);
  useEffect(() => { load(); }, [load]);

  const act = async (fn, slug, ...extra) => {
    setErr(''); setBusy(slug || '_');
    try {
      const next = await fn(slug, ...extra);
      setState(next);
      setMenuSlug(null);
      if (onChanged) onChanged(next);
    } catch (e) {
      const code = e?.data?.error || e?.message || '';
      setErr(
        code === 'not_enough_gold' ? t('skinx.errNotEnoughGold')
        : code === 'not_enough_ton' ? t('skinx.errNotEnoughTon')
        : code === 'already_owned' ? t('skinx.errAlreadyOwned')
        : code === 'already_has_skin' ? t('skinx.errHasSkin')
        : t('skinx.errGeneric'));
    } finally { setBusy(null); }
  };

  if (!state) return <div className="skinshop skinshop--loading">{t('skinx.loading')}</div>;

  const ownedInfo = state.ownedInfo || [];
  const equipped = state.equipped || null;
  const catalog = state.catalog || [];
  // Купить можно много (Olegka 2026-08-28) — но по ОДНОМУ каждого. В магазине
  // показываем только те скины, которых у игрока ещё нет.
  const ownedSlugs = new Set(ownedInfo.map((s) => s.slug));
  const shopCatalog = catalog.filter((s) => !ownedSlugs.has(s.slug));
  const menuSkin = menuSlug ? ownedInfo.find((s) => s.slug === menuSlug) : null;

  return (
    <div className="skinshop">
      <div className="skinshop__hint">{t('skinx.openHint')}</div>
      <div className="skinshop__gold">🪙 {formatNumber(state.gold || 0)}</div>
      {err && <div className="skinshop__err">{err}</div>}

      {/* Слоты купленных скинов — по тапу открывается меню действий. */}
      <div className="skinshop__slots">
        {ownedInfo.map((s) => {
          const isEquipped = equipped === s.slug;
          return (
            <button key={s.slug} type="button"
                    className={`skinshop__slot${isEquipped ? ' skinshop__slot--on' : ''}`}
                    onClick={() => setMenuSlug(s.slug)}>
              <img className="skinshop__slot-img" src={s.img} alt={s.name} draggable="false"
                   onError={(e) => { e.currentTarget.style.opacity = 0.2; }} />
              {isEquipped && <span className="skinshop__badge">{t('skinx.equipped')}</span>}
              <span className="skinshop__slot-name">{s.name}</span>
            </button>
          );
        })}
        {/* пустой слот-плейсхолдер, когда скинов ещё нет */}
        {ownedInfo.length === 0 && (
          <div className="skinshop__slot skinshop__slot--empty"><span>?</span></div>
        )}
      </div>

      {/* Магазин: скины, которых ещё нет. Купить можно много — по одному каждого. */}
      {shopCatalog.length === 0 ? (
        <div className="skinshop__hint skinshop__hint--muted">{t('skinx.allOwned')}</div>
      ) : (
        <div className="skinshop__grid">
          {shopCatalog.map((s) => (
            <div key={s.slug} className="skinshop__card">
              <div className="skinshop__img-wrap" style={{ cursor: 'zoom-in' }}
                   onClick={() => setZoom({ src: s.img, alt: s.name, caption: s.name })}>
                <img className="skinshop__img" src={s.img} alt={s.name} draggable="false"
                     onError={(e) => { e.currentTarget.style.opacity = 0.2; }} />
              </div>
              <div className="skinshop__name">{s.name}</div>
              <div className="skinshop__buy-row">
                <button className="skinshop__btn skinshop__btn--buy" disabled={busy === s.slug}
                        onClick={() => act(buySkin, s.slug, 'gold')}>
                  {t('skinx.buy')} · 🪙{formatNumber(s.priceGold)}
                </button>
                {s.priceTon > 0 && (
                  <button className="skinshop__btn skinshop__btn--buy-ton" disabled={busy === s.slug}
                          onClick={() => act(buySkin, s.slug, 'ton')}>
                    {t('skinx.buy')} · 💎{s.priceTon} GRAM
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Меню действий со скином (по тапу на слот). */}
      {menuSkin && (
        <div className="skinshop__menu-overlay" onClick={() => setMenuSlug(null)}>
          <div className="skinshop__menu" onClick={(e) => e.stopPropagation()}>
            <div className="skinshop__menu-title">{menuSkin.name}</div>
            <img className="skinshop__menu-img" src={menuSkin.img} alt={menuSkin.name} draggable="false"
                 style={{ cursor: 'zoom-in' }}
                 onClick={() => setZoom({ src: menuSkin.img, alt: menuSkin.name, caption: menuSkin.name })} />
            {equipped === menuSkin.slug ? (
              <button className="skinshop__btn" disabled={busy != null}
                      onClick={() => act(equipSkin, null)}>{t('skinx.unequip')}</button>
            ) : (
              <button className="skinshop__btn skinshop__btn--on" disabled={busy != null}
                      onClick={() => act(equipSkin, menuSkin.slug)}>{t('skinx.install')}</button>
            )}
            {menuSkin.sellable && (
              <button className="skinshop__btn skinshop__btn--sell" disabled={busy != null}
                      onClick={() => act(sellSkin, menuSkin.slug)}>
                {t('skinx.sell')} · 🪙{formatNumber(menuSkin.sellGold)}
              </button>
            )}
            <button className="skinshop__btn skinshop__btn--close" onClick={() => setMenuSlug(null)}>
              {t('skinx.close')}
            </button>
          </div>
        </div>
      )}

      {/* Крупный просмотр скина по тапу (Olegka 2026-08-30). */}
      {zoom && (
        <ImageLightbox src={zoom.src} alt={zoom.alt} caption={zoom.caption} onClose={() => setZoom(null)} />
      )}
    </div>
  );
}
