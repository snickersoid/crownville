import { trx } from '../i18n/tx.js';
import { useState, useEffect, useCallback, useRef } from 'react';
import {
  getArtifactRentalState,
  offerArtifactRental,
  cancelArtifactRental,
  rentArtifact,
  getReliktSaleState,
  offerReliktSale,
  cancelReliktSale,
  buyReliktSale,
} from '../api';
import { useT } from '../i18n/index.jsx';
import TonDisclaimer from './TonDisclaimer';

const SALE_STATUS_KEY = {
  pending: 'saleStatusPending',
  approved: 'saleStatusApproved',
  rejected: 'saleStatusRejected',
  cancelled: 'saleStatusCancelled',
};

const SUB_IDS = [
  { id: 'give', labelKey: 'subGive', icon: '📤' },
  { id: 'take', labelKey: 'subTake', icon: '📥' },
  { id: 'sell', labelKey: 'subSell', icon: '💰' },
];

// Обратный отсчёт «Xд Xч Xм Xс» до момента ts (сек, серверная шкала).
function fmtLeft(secLeft, u) {
  if (secLeft == null) return '';
  const ud = u?.d ?? trx("д"), uh = u?.h ?? trx("ч"), um = u?.m ?? trx("м"), us = u?.s ?? trx("с");
  let s = Math.max(0, Math.floor(secLeft));
  const d = Math.floor(s / 86400); s -= d * 86400;
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  if (d > 0) return `${d}${ud} ${h}${uh} ${m}${um}`;
  if (h > 0) return `${h}${uh} ${m}${um} ${s}${us}`;
  return `${m}${um} ${s}${us}`;
}

function ArtCard({ art, children }) {
  return (
    <div className="wh-rental__card">
      <div className="wh-rental__card-art">
        {art.img
          ? <img className="wh-rental__card-img" src={art.img} alt={art.name} draggable="false" />
          : <span className="wh-stub__slot-empty">?</span>}
      </div>
      <div className="wh-rental__card-body">{children}</div>
    </div>
  );
}

export default function ArtifactRental({ only = null }) {
  const { t } = useT();
  const SUBS = SUB_IDS.map((s) => ({ ...s, label: t(`arentx.${s.labelKey}`) }));
  const timeUnits = { d: t('arentx.unitD'), h: t('arentx.unitH'), m: t('arentx.unitM'), s: t('arentx.unitS') };
  // Активный таб (как у HydraNFT): список лотов сразу под табами — 'give' | 'take' | 'sell'
  const [openSub, setOpenSub] = useState('give');
  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  // «Дать в аренду»: артефакт, для которого открыта форма ввода (в модалке, чтобы
  // сетка не «прыгала» и NFT не пропадал из окна при нажатии «Сдать в аренду»).
  const [offerArt, setOfferArt] = useState(null);
  const [price, setPrice] = useState('');
  const [days, setDays] = useState('');

  // «Взять в аренду»: подтверждение оплаты
  const [confirmLot, setConfirmLot] = useState(null);

  // «Дать в аренду»: подтверждение выставления лота { art, price, days }
  const [confirmOffer, setConfirmOffer] = useState(null);

  // «Продать»: состояние продажи реликтов + ввод цены + подтверждение покупки
  const [sale, setSale] = useState(null);
  const [salePrice, setSalePrice] = useState('');
  const [saleFormOpen, setSaleFormOpen] = useState(false);
  const [confirmBuy, setConfirmBuy] = useState(null);

  // «Выставить на продажу»: подтверждение выставления { art, price }
  const [confirmSale, setConfirmSale] = useState(null);

  // Живой таймер: серверный now + локальный отсчёт от момента загрузки.
  const baseRef = useRef({ serverNow: 0, atMs: 0 });
  const [, forceTick] = useState(0);

  const load = useCallback(async () => {
    try {
      setErr('');
      const s = await getArtifactRentalState();
      setState(s);
      baseRef.current = { serverNow: s.now || Math.floor(Date.now() / 1000), atMs: Date.now() };
    } catch (e) {
      setErr(e.message || t('arentx.errLoad'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { load(); }, [load]);

  // Тикаем каждую секунду, пока есть активные аренды с таймером.
  useEffect(() => {
    const hasTimers = (state?.myRentedIn?.length || 0) + (state?.myRentedOut?.length || 0) > 0;
    if (!hasTimers) return undefined;
    const t = setInterval(() => forceTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [state]);

  const nowSec = () => baseRef.current.serverNow + Math.floor((Date.now() - baseRef.current.atMs) / 1000);
  const leftSec = (until) => (until ? until - nowSec() : null);

  // Валидация формы «Сдать в аренду» → открывает окно подтверждения.
  const askOffer = (art) => {
    const p = Number(price);
    const d = Math.floor(Number(days));
    if (!(p > 0)) { setErr(t('arentx.errPrice')); return; }
    if (!(d > 0)) { setErr(t('arentx.errDays')); return; }
    if (p < 1) { setErr(t('arentx.errMinPerDay', { days: d })); return; }   // 15.09: минимум 1 GRAM за весь срок, без дневного флора
    if (d > 30) { setErr(t('arentx.errMaxDays', { days: 30 })); return; }
    setErr('');
    setOfferArt(null);
    setConfirmOffer({ art, price: p, days: d });
  };

  const submitOffer = async () => {
    if (!confirmOffer) return;
    const { art, price: p, days: d } = confirmOffer;
    setBusy(true); setErr('');
    try {
      await offerArtifactRental(art.artType, art.instanceId, p, d);
      setConfirmOffer(null);
      setOfferArt(null); setPrice(''); setDays('');
      await load();
    } catch (e) {
      setErr(e.message || t('arentx.errOffer'));
    } finally { setBusy(false); }
  };

  const doCancel = async (id) => {
    setBusy(true); setErr('');
    try { await cancelArtifactRental(id); await load(); }
    catch (e) { setErr(e.message || t('arentx.errGeneric')); }
    finally { setBusy(false); }
  };

  const doRent = async (lot) => {
    setBusy(true); setErr('');
    try {
      await rentArtifact(lot.id);
      setConfirmLot(null);
      await load();
    } catch (e) {
      setErr(e.message || t('arentx.errRent'));
    } finally { setBusy(false); }
  };

  const loadSale = useCallback(async () => {
    try {
      setErr('');
      const s = await getReliktSaleState();
      setSale(s);
    } catch (e) {
      setErr(e.message || t('arentx.errLoadSale'));
    }
  }, [t]);

  // Валидация формы «Выставить на продажу» → открывает окно подтверждения.
  const askSale = (art) => {
    const p = Number(salePrice);
    if (!(p >= 0) || !Number.isFinite(p) || salePrice === '') { setErr(t('arentx.errSalePrice')); return; }
    setErr('');
    setConfirmSale({ art, price: p });
  };

  const submitSale = async () => {
    if (!confirmSale) return;
    const p = confirmSale.price;
    setBusy(true); setErr('');
    try {
      await offerReliktSale(p);
      setConfirmSale(null);
      setSaleFormOpen(false); setSalePrice('');
      await loadSale();
    } catch (e) { setErr(e.message || t('arentx.errOffer')); }
    finally { setBusy(false); }
  };

  const cancelSale = async (id) => {
    setBusy(true); setErr('');
    try { await cancelReliktSale(id); await loadSale(); }
    catch (e) { setErr(e.message || t('arentx.errGeneric')); }
    finally { setBusy(false); }
  };

  const submitBuy = async (lot) => {
    setBusy(true); setErr('');
    try {
      await buyReliktSale(lot.id);
      setConfirmBuy(null);
      await loadSale();
    } catch (e) { setErr(e.message || t('arentx.errRequest')); }
    finally { setBusy(false); }
  };

  // Фильтр по типу артефакта: relikt-вкладка показывает только реликты
  // (HydraNFT-лоты аренды перенесены в под-вкладку HydraNFT — Дрон 2026-09-22).
  const keep = (a) => !only || !a || a.artType === only;
  const mine = (state?.mine || []).filter(keep);
  const myOffers = (state?.myOffers || []).filter(keep);
  const myRentedOut = (state?.myRentedOut || []).filter(keep);
  const myRentedIn = (state?.myRentedIn || []).filter(keep);
  const market = (state?.market || []).filter(keep);

  // Купля-продажа реликтов: показываем только ДЕЙСТВУЮЩИЕ заявки (pending).
  // Завершённые (подтверждён/отклонён/отменён) — старые лоты, их не показываем,
  // чтобы после продажи/покупки не оставались неактивные карточки (Дрон 2026-09-22).
  const activeRequests = (sale?.myRequests || []).filter((q) => q.status === 'pending');

  const openSection = (id) => {
    setOpenSub(id); setErr(''); setOfferArt(null);
    setSaleFormOpen(false); setSalePrice('');
    if (id === 'sell') { setLoading(false); loadSale(); } else { load(); }
  };

  return (
    <div className="wh-rental">
      <div className="wh-rental__head">{t('arentx.head')}</div>

      {/* Памятка про GRAM: аренда/продажа NFT идёт за реальный GRAM. */}
      <TonDisclaimer compact />

      {/* Табы разделов — как у HydraNFT: список лотов сразу под табами (Дрон 2026-09-22) */}
      <div className="wh-artsub">
        {SUBS.map((s) => (
          <button
            key={s.id}
            className={`wh-artsub__btn${openSub === s.id ? ' wh-artsub__btn--active' : ''}`}
            onClick={() => openSection(s.id)}
          >
            {s.icon} {s.label}
          </button>
        ))}
      </div>

      {/* ── Содержимое активного таба (инлайн-список, без отдельного окна) ── */}
      <div className="wh-rental__tabbody">
        <div className="wh-rental__modal-hint">{t('arentx.modalHint')}</div>
        {err && <div className="wh-rental__err">{err}</div>}
        {loading && <div className="wh-rental__empty">{t('arentx.loading')}</div>}

      {/* ── Дать в аренду ─────────────────────────────────────────── */}
      {!loading && openSub === 'give' && (
        <div className="wh-rental__list">
          {/* Заявки на аренду — артефакт лежит в «слоте заявки», ждёт арендатора */}
          {myOffers.map((l) => (
            <ArtCard key={l.id} art={l}>
              <div className="wh-rental__card-name">{l.name}</div>
              <div className="wh-rental__card-sub">{t('arentx.offerLabel', { price: l.priceTon, days: l.days })}</div>
              <button className="wh-rental__btn wh-rental__btn--ghost" disabled={busy} onClick={() => doCancel(l.id)}>
                {t('arentx.cancelOffer')}
              </button>
            </ArtCard>
          ))}

          {/* Отдано в аренду — таймер до возврата */}
          {myRentedOut.map((l) => (
            <ArtCard key={l.id} art={l}>
              <div className="wh-rental__card-name">{l.name}</div>
              <div className="wh-rental__card-sub">{t('arentx.rentedBy', { name: l.rentedByName || '—' })}</div>
              <div className="wh-rental__timer">{t('arentx.returnsIn', { time: fmtLeft(leftSec(l.rentedUntil), timeUnits) })}</div>
            </ArtCard>
          ))}

          {/* Свободные — можно сдать. Форма цены/срока открывается в модалке (ниже),
              чтобы карточка не расширялась во всю ширину и сетка «замков» не прыгала. */}
          {mine.map((art) => {
            const key = `${art.artType}:${art.instanceId}`;
            return (
              <ArtCard key={key} art={art}>
                <div className="wh-rental__card-name">{art.name}</div>
                <button className="wh-rental__btn" disabled={busy} onClick={() => { setOfferArt(art); setPrice(''); setDays(''); setErr(''); }}>
                  {t('arentx.rentOut')}
                </button>
              </ArtCard>
            );
          })}

          {myOffers.length === 0 && myRentedOut.length === 0 && mine.length === 0 && (
            <div className="wh-rental__empty">{t('arentx.emptyGive')}</div>
          )}
        </div>
      )}

      {/* ── Взять в аренду ────────────────────────────────────────── */}
      {!loading && openSub === 'take' && (
        <div className="wh-rental__list">
          {/* Мои текущие аренды — артефакт у меня в складе, идёт таймер до возврата */}
          {myRentedIn.map((l) => (
            <ArtCard key={l.id} art={l}>
              <div className="wh-rental__card-name">{l.name}</div>
              <div className="wh-rental__card-sub">{t('arentx.rentedFrom', { name: l.ownerName })}</div>
              <div className="wh-rental__timer">{t('arentx.leftTime', { time: fmtLeft(leftSec(l.rentedUntil), timeUnits) })}</div>
            </ArtCard>
          ))}

          {market.length === 0 && (
            <div className="wh-rental__empty">{t('arentx.emptyTake')}</div>
          )}
          {market.map((lot) => (
            <ArtCard key={lot.id} art={lot}>
              <div className="wh-rental__card-name">{lot.name}</div>
              <div className="wh-rental__card-sub">{t('arentx.fromName', { name: lot.ownerName })}</div>
              <div className="wh-rental__price">{t('arentx.priceDays', { price: lot.priceTon, days: lot.days })}</div>
              <button className="wh-rental__btn" disabled={busy} onClick={() => { setErr(''); setConfirmLot(lot); }}>{t('arentx.take')}</button>
            </ArtCard>
          ))}
        </div>
      )}

      {/* ── Продать ───────────────────────────────────────────────── */}
      {!loading && openSub === 'sell' && (
        <div className="wh-rental__list">
          <div className="wh-rental__admin-note">
            {t('arentx.adminNote')}
          </div>
          <div className="wh-rental__modal-hint" style={{ marginTop: 0 }}>
            {t('arentx.sellHint')}
          </div>

          {/* Мой реликт — выставить на продажу */}
          {(sale?.mine || []).map((art) => (
            <ArtCard key={`sale-mine-${art.slug}`} art={art}>
              <div className="wh-rental__card-name">{art.name}</div>
              {saleFormOpen ? (
                <div className="wh-rental__form">
                  <div className="wh-rental__field">
                    <span className="wh-rental__field-lbl">{t('arentx.priceTon')}</span>
                    <input className="wh-rental__input" type="number" min="0.1" step="0.1"
                      value={salePrice} placeholder="1" onChange={(e) => setSalePrice(e.target.value)} />
                  </div>
                  <div className="wh-rental__minhint">
                    {t('arentx.saleFragmentHint')}
                  </div>
                  <div className="wh-rental__form-btns">
                    <button className="wh-rental__btn wh-rental__btn--ghost" disabled={busy} onClick={() => { setSaleFormOpen(false); setErr(''); }}>{t('arentx.cancel')}</button>
                    <button className="wh-rental__btn" disabled={busy} onClick={() => askSale(art)}>{t('arentx.submit')}</button>
                  </div>
                </div>
              ) : (
                <button className="wh-rental__btn" onClick={() => { setSaleFormOpen(true); setSalePrice(''); setErr(''); }}>
                  {t('arentx.listForSale')}
                </button>
              )}
            </ArtCard>
          ))}

          {/* Мои активные лоты на продажу */}
          {(sale?.myListings || []).map((l) => (
            <ArtCard key={`sale-lot-${l.id}`} art={l}>
              <div className="wh-rental__card-name">{l.name}</div>
              <div className="wh-rental__card-sub">{t('arentx.onSale', { price: l.priceTon })}</div>
              <button className="wh-rental__btn wh-rental__btn--ghost" disabled={busy} onClick={() => cancelSale(l.id)}>
                {t('arentx.removeFromSale')}
              </button>
            </ArtCard>
          ))}

          {/* Мои заявки на покупку — только действующие (pending) */}
          {activeRequests.map((q) => (
            <div key={`sale-req-${q.id}`} className="wh-rental__card">
              <div className="wh-rental__card-body">
                <div className="wh-rental__card-name">{q.name} · {t('arentx.fromName', { name: q.sellerName })}</div>
                <div className="wh-rental__card-sub">{q.priceTon} GRAM · {SALE_STATUS_KEY[q.status] ? t(`arentx.${SALE_STATUS_KEY[q.status]}`) : q.status}</div>
              </div>
            </div>
          ))}

          {/* Рынок — чужие реликты на продажу */}
          {(sale?.market || []).map((lot) => (
            <ArtCard key={`sale-mkt-${lot.id}`} art={lot}>
              <div className="wh-rental__card-name">{lot.name}</div>
              <div className="wh-rental__card-sub">{t('arentx.fromName', { name: lot.sellerName })}</div>
              <div className="wh-rental__price">{lot.priceTon} GRAM</div>
              {lot.myPending ? (
                <div className="wh-rental__card-sub">{t('arentx.requestSent')}</div>
              ) : (
                <button className="wh-rental__btn" disabled={busy} onClick={() => { setErr(''); setConfirmBuy(lot); }}>{t('arentx.buy')}</button>
              )}
            </ArtCard>
          ))}

          {(sale?.mine || []).length === 0
            && (sale?.myListings || []).length === 0
            && activeRequests.length === 0
            && (sale?.market || []).length === 0 && (
            <div className="wh-rental__empty">{t('arentx.emptySell')}</div>
          )}
        </div>
      )}
      </div>

      {/* Подтверждение заявки на покупку реликта */}
      {confirmBuy && (
        <div className="wh-egg-modal__overlay" onClick={() => !busy && setConfirmBuy(null)}>
          <div className="wh-egg-modal" onClick={(e) => e.stopPropagation()}>
            <div className="wh-egg-modal__header">
              <div className="wh-egg-modal__title">{t('arentx.buyRequestTitle')}</div>
              <button className="wh-egg-modal__close" onClick={() => setConfirmBuy(null)} disabled={busy}>✕</button>
            </div>
            <div className="wh-rental__confirm-art">{confirmBuy.name}</div>
            <div className="wh-egg-modal__balance">{confirmBuy.priceTon} GRAM · {t('arentx.fromName', { name: confirmBuy.sellerName })}</div>
            <div className="wh-egg-modal__hint">{t('arentx.dealAfterApproval')}</div>
            <div className="wh-egg-modal__hint">{t('arentx.arrangeDirectly')}</div>
            <div className="wh-rental__form-btns" style={{ width: '100%' }}>
              <button className="wh-rental__btn wh-rental__btn--ghost" disabled={busy} onClick={() => setConfirmBuy(null)}>{t('arentx.cancel')}</button>
              <button className="wh-egg-modal__send" disabled={busy} onClick={() => submitBuy(confirmBuy)}>
                {busy ? t('arentx.sending') : t('arentx.sendRequest')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Ввод цены/срока аренды — в модалке (список «замков» не двигается, NFT не пропадает) */}
      {offerArt && (
        <div className="wh-egg-modal__overlay" onClick={() => !busy && setOfferArt(null)}>
          <div className="wh-egg-modal" onClick={(e) => e.stopPropagation()}>
            <div className="wh-egg-modal__header">
              <div className="wh-egg-modal__title">{t('arentx.rentOut')}</div>
              <button className="wh-egg-modal__close" onClick={() => setOfferArt(null)} disabled={busy}>✕</button>
            </div>
            <div className="wh-rental__confirm-art">{offerArt.name}</div>
            <div className="wh-rental__form" style={{ width: '100%' }}>
              <div className="wh-rental__field">
                <span className="wh-rental__field-lbl">{t('arentx.priceTon')}</span>
                <input className="wh-rental__input" type="number" min="1" step="0.1"
                  value={price} placeholder="1" onChange={(e) => setPrice(e.target.value)} />
              </div>
              <div className="wh-rental__field">
                <span className="wh-rental__field-lbl">{t('arentx.termDays')}</span>
                <input className="wh-rental__input" type="number" min="1" step="1"
                  value={days} placeholder="1" onChange={(e) => setDays(e.target.value)} />
              </div>
              <div className="wh-rental__minhint">
                {t('arentx.minPerDay')}
                {state?.commissionPct > 0 && (() => {
                  const p = Number(price) || 0;
                  const net = +(p * (1 - state.commissionPct / 100)).toFixed(2);
                  return <> {t('arentx.commissionHint', { pct: state.commissionPct })}{p > 0 ? t('arentx.commissionNet', { net }) : ''}</>;
                })()}
              </div>
            </div>
            {err && <div className="wh-rental__err" style={{ width: '100%' }}>{err}</div>}
            <div className="wh-rental__form-btns" style={{ width: '100%' }}>
              <button className="wh-rental__btn wh-rental__btn--ghost" disabled={busy} onClick={() => { setOfferArt(null); setErr(''); }}>{t('arentx.cancel')}</button>
              <button className="wh-rental__btn" disabled={busy} onClick={() => askOffer(offerArt)}>{t('arentx.submit')}</button>
            </div>
          </div>
        </div>
      )}

      {/* Подтверждение выставления в аренду */}
      {confirmOffer && (
        <div className="wh-egg-modal__overlay" onClick={() => !busy && setConfirmOffer(null)}>
          <div className="wh-egg-modal" onClick={(e) => e.stopPropagation()}>
            <div className="wh-egg-modal__header">
              <div className="wh-egg-modal__title">{t('arentx.rentOut')}</div>
              <button className="wh-egg-modal__close" onClick={() => setConfirmOffer(null)} disabled={busy}>✕</button>
            </div>
            <div className="wh-rental__confirm-art">{confirmOffer.art?.name}</div>
            <div className="wh-egg-modal__balance">{t('arentx.priceForDays', { price: confirmOffer.price, days: confirmOffer.days })}</div>
            {state?.commissionPct > 0 && (
              <div className="wh-egg-modal__hint">
                {t('arentx.commissionFull', { pct: state.commissionPct, net: +(confirmOffer.price * (1 - state.commissionPct / 100)).toFixed(2) })}
              </div>
            )}
            <div className="wh-egg-modal__hint">{t('arentx.lockedDuringRent')}</div>
            <div className="wh-rental__form-btns" style={{ width: '100%' }}>
              <button className="wh-rental__btn wh-rental__btn--ghost" disabled={busy} onClick={() => setConfirmOffer(null)}>{t('arentx.cancel')}</button>
              <button className="wh-egg-modal__send" disabled={busy} onClick={submitOffer}>
                {busy ? t('arentx.submitting') : t('arentx.submit')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Подтверждение выставления на продажу */}
      {confirmSale && (
        <div className="wh-egg-modal__overlay" onClick={() => !busy && setConfirmSale(null)}>
          <div className="wh-egg-modal" onClick={(e) => e.stopPropagation()}>
            <div className="wh-egg-modal__header">
              <div className="wh-egg-modal__title">{t('arentx.listForSale')}</div>
              <button className="wh-egg-modal__close" onClick={() => setConfirmSale(null)} disabled={busy}>✕</button>
            </div>
            <div className="wh-rental__confirm-art">{confirmSale.art?.name}</div>
            <div className="wh-egg-modal__balance">{confirmSale.price} GRAM</div>
            <div className="wh-egg-modal__hint">{t('arentx.saleTransfersOwnership')}</div>
            <div className="wh-egg-modal__hint">{t('arentx.dealAfterApproval')}</div>
            <div className="wh-rental__form-btns" style={{ width: '100%' }}>
              <button className="wh-rental__btn wh-rental__btn--ghost" disabled={busy} onClick={() => setConfirmSale(null)}>{t('arentx.cancel')}</button>
              <button className="wh-egg-modal__send" disabled={busy} onClick={submitSale}>
                {busy ? t('arentx.submitting') : t('arentx.submit')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Подтверждение аренды */}
      {confirmLot && (
        <div className="wh-egg-modal__overlay" onClick={() => !busy && setConfirmLot(null)}>
          <div className="wh-egg-modal" onClick={(e) => e.stopPropagation()}>
            <div className="wh-egg-modal__header">
              <div className="wh-egg-modal__title">{t('arentx.payRentTitle')}</div>
              <button className="wh-egg-modal__close" onClick={() => setConfirmLot(null)} disabled={busy}>✕</button>
            </div>
            <div className="wh-rental__confirm-art">{confirmLot.name}</div>
            <div className="wh-egg-modal__balance">
              {t('arentx.priceForDaysFrom', { price: confirmLot.priceTon, days: confirmLot.days, name: confirmLot.ownerName })}
            </div>
            <div className="wh-egg-modal__hint">{t('arentx.availableReal', { amount: (state?.availTon ?? state?.tons ?? 0).toFixed?.(2) ?? (state?.availTon ?? state?.tons) })}</div>
            <div className="wh-egg-modal__hint">{t('arentx.realTonOnly')}</div>
            <div className="wh-egg-modal__hint">{t('arentx.appearsInHeroStore')}</div>
            <div className="wh-rental__form-btns" style={{ width: '100%' }}>
              <button className="wh-rental__btn wh-rental__btn--ghost" disabled={busy} onClick={() => setConfirmLot(null)}>{t('arentx.cancel')}</button>
              <button className="wh-egg-modal__send" disabled={busy} onClick={() => doRent(confirmLot)}>
                {busy ? t('arentx.paying') : t('arentx.payAmount', { amount: confirmLot.priceTon })}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
