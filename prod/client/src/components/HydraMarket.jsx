import { trx } from '../i18n/tx.js';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useTonConnectUI, useTonWallet } from '@tonconnect/ui-react';
import {
  getHydraMarketListings, getMyHydraListings, listHydraNft, buyHydraListing, cancelHydraListing,
  getArtifactRentalState, offerArtifactRental, cancelArtifactRental, rentArtifact,
} from '../api';

const COLLECTION = 'EQBANB_ReZ0yim_7Otwio7Ut6s-3tP9GBG6SadLpC9j1QHGZ';
const now = () => Math.floor(Date.now() / 1000);

// Обратный отсчёт «Xд Xч Xм» до момента ts (сек, серверная шкала).
function fmtLeft(secLeft) {
  if (secLeft == null) return '';
  let s = Math.max(0, Math.floor(secLeft));
  const d = Math.floor(s / 86400); s -= d * 86400;
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  if (d > 0) return trx("{0}д {1}ч {2}м", [d, h, m]);
  if (h > 0) return trx("{0}ч {1}м {2}с", [h, m, s]);
  return trx("{0}м {1}с", [m, s]);
}

export default function HydraMarket() {
  const [tonConnectUI] = useTonConnectUI();
  const wallet = useTonWallet();
  const addr = wallet?.account?.address || null;

  const [tab, setTab] = useState('buy');
  const [listings, setListings] = useState([]);
  const [mine, setMine] = useState([]);
  const [myNfts, setMyNfts] = useState([]);
  const [prices, setPrices] = useState({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  // ── Аренда HydraNFT (в игровом TON, не вывод) — перенесено из ArtifactRental
  //    в под-вкладку HydraNFT по задаче Дрона 2026-09-22. Только hydra-лоты. ──
  const [rental, setRental] = useState(null);
  const [rentPrices, setRentPrices] = useState({});
  const [rentDays, setRentDays] = useState({});
  const [confirmRent, setConfirmRent] = useState(null);
  const baseRef = useRef({ serverNow: 0, atMs: 0 });
  const [, forceTick] = useState(0);

  const loadListings = useCallback(() => {
    getHydraMarketListings().then((d) => setListings(d.listings || [])).catch(() => {});
    getMyHydraListings().then((d) => setMine(d.listings || [])).catch(() => {});
  }, []);

  const loadMyNfts = useCallback(() => {
    if (!addr) { setMyNfts([]); return; }
    fetch(`https://tonapi.io/v2/accounts/${addr}/nfts?collection=${COLLECTION}&limit=100&indirect_ownership=false`)
      .then((r) => r.json()).then((d) => setMyNfts(d.nft_items || [])).catch(() => setMyNfts([]));
  }, [addr]);

  const loadRental = useCallback(() => {
    getArtifactRentalState().then((s) => {
      setRental(s);
      baseRef.current = { serverNow: s.now || Math.floor(Date.now() / 1000), atMs: Date.now() };
    }).catch(() => {});
  }, []);

  useEffect(() => { loadListings(); }, [loadListings]);
  useEffect(() => { if (tab === 'sell') loadMyNfts(); }, [tab, loadMyNfts]);
  useEffect(() => { if (tab === 'take' || tab === 'give') loadRental(); }, [tab, loadRental]);

  // Живой таймер, пока открыта вкладка аренды и есть активные аренды.
  useEffect(() => {
    if (tab !== 'take' && tab !== 'give') return undefined;
    const id = setInterval(() => forceTick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, [tab]);

  const nowSec = () => baseRef.current.serverNow + Math.floor((Date.now() - baseRef.current.atMs) / 1000);
  const leftSec = (until) => (until ? until - nowSec() : null);

  // hydra-лоты аренды (реликтовые остаются в под-вкладке NFT Relikt).
  const onlyHydra = (arr) => (arr || []).filter((a) => a && a.artType === 'hydra');
  const rMine = onlyHydra(rental?.mine);
  const rMyOffers = onlyHydra(rental?.myOffers);
  const rMyRentedOut = onlyHydra(rental?.myRentedOut);
  const rMyRentedIn = onlyHydra(rental?.myRentedIn);
  const rMarket = onlyHydra(rental?.market);

  const needWallet = async () => {
    if (addr) return true;
    setMsg(trx("Подключи GRAM-кошелёк"));
    try { await tonConnectUI.openModal(); } catch { /* ignore */ }
    return false;
  };

  const doList = async (nft) => {
    if (busy) return;
    if (!(await needWallet())) return;
    const price = Number(prices[nft.address]);
    if (!(price >= 5)) { setMsg(trx("Минимальная цена 5 GRAM")); return; }
    setBusy(true); setMsg('');
    try {
      const d = await listHydraNft({ nftAddr: nft.address, index: nft.index, priceTon: price, sellerWallet: addr });
      if (!d.ok || !d.deposit) { setMsg(d.error || trx("Ошибка выставления")); setBusy(false); return; }
      await tonConnectUI.sendTransaction({
        validUntil: now() + 300,
        messages: [{ address: d.deposit.address, amount: String(d.deposit.amountNano), payload: d.deposit.payloadB64 }],
      });
      setMsg(trx("NFT уходит на эскроу — лот появится через ~минуту."));
      setTimeout(() => { loadListings(); loadMyNfts(); }, 8000);
    } catch (e) { setMsg(trx("Отменено")); }
    setBusy(false);
  };

  const doBuy = async (l) => {
    if (busy) return;
    if (!(await needWallet())) return;
    setBusy(true); setMsg('');
    try {
      const d = await buyHydraListing({ listingId: l.id, buyerWallet: addr });
      if (!d.ok || !d.payloadB64) { setMsg(d.error || trx("Ошибка покупки")); setBusy(false); return; }
      await tonConnectUI.sendTransaction({
        validUntil: now() + 300,
        messages: [{ address: d.address, amount: String(d.amountNano), payload: d.payloadB64 }],
      });
      setMsg(trx("Оплата отправлена — NFT придёт на кошелёк за ~минуту."));
      setTimeout(loadListings, 8000);
    } catch (e) { setMsg(trx("Отменено")); }
    setBusy(false);
  };

  const doCancel = async (l) => {
    if (busy) return;
    setBusy(true); setMsg('');
    try {
      const d = await cancelHydraListing(l.id);
      if (!d.ok) setMsg(d.error || trx("Ошибка")); else { setMsg(trx("Лот снят, NFT вернётся на кошелёк.")); setTimeout(loadListings, 6000); }
    } catch (e) { setMsg(trx("Ошибка")); }
    setBusy(false);
  };

  // ── Аренда: сдать свою HydraNFT ──────────────────────────────────────────
  const doOffer = async (art) => {
    if (busy) return;
    const key = art.instanceId;
    const price = Number(rentPrices[key]);
    const dys = Math.floor(Number(rentDays[key]));
    if (!(price > 0)) { setMsg(trx("Укажи цену в GRAM")); return; }
    if (!(dys > 0)) { setMsg(trx("Укажи срок в сутках")); return; }
    if (dys > 30) { setMsg(trx("Срок аренды — до 30 суток")); return; }
    setBusy(true); setMsg('');
    try {
      await offerArtifactRental('hydra', art.instanceId, price, dys);
      setMsg(trx("HydraNFT выставлена в аренду."));
      setRentPrices((p) => ({ ...p, [key]: '' }));
      setRentDays((p) => ({ ...p, [key]: '' }));
      loadRental();
    } catch (e) { setMsg(e.message || trx("Ошибка выставления")); }
    setBusy(false);
  };

  // ── Аренда: снять свой лот ───────────────────────────────────────────────
  const doCancelRental = async (l) => {
    if (busy) return;
    setBusy(true); setMsg('');
    try { await cancelArtifactRental(l.id); setMsg(trx("Лот аренды снят.")); loadRental(); }
    catch (e) { setMsg(e.message || trx("Ошибка")); }
    setBusy(false);
  };

  // ── Аренда: взять чужой лот (оплата игровым TON) ─────────────────────────
  const doRent = async (l) => {
    if (busy) return;
    setBusy(true); setMsg('');
    try {
      await rentArtifact(l.id);
      setConfirmRent(null);
      setMsg(trx("HydraNFT арендована — появилась в складе героев."));
      loadRental();
    } catch (e) { setMsg(e.message || trx("Ошибка аренды")); }
    setBusy(false);
  };

  const card = (img, title, sub, children) => (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', background: 'rgba(10,14,24,0.5)', border: '1px solid #2a3550', borderRadius: 10, padding: 8, marginBottom: 8 }}>
      {img ? <img src={img} alt="" draggable="false" style={{ width: 52, height: 52, objectFit: 'cover', borderRadius: 8, flex: '0 0 auto' }} onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
        : <div style={{ width: 52, height: 52, borderRadius: 8, background: '#1a2338', flex: '0 0 auto' }} />}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, color: '#eef3fd', fontSize: 14 }}>{title}</div>
        <div style={{ color: '#8fa0bf', fontSize: 12 }}>{sub}</div>
      </div>
      <div style={{ flex: '0 0 auto' }}>{children}</div>
    </div>
  );

  const btn = (label, onClick, kind) => (
    <button disabled={busy} onClick={onClick}
      style={{ padding: '7px 12px', borderRadius: 8, border: 'none', fontWeight: 700, cursor: busy ? 'default' : 'pointer',
        background: kind === 'danger' ? '#7a2f2f' : kind === 'ghost' ? '#26314c' : '#7b4dff', color: '#fff', opacity: busy ? 0.6 : 1 }}>
      {label}
    </button>
  );

  const TABS = [['buy', trx("🛒 Купить")], ['sell', trx("💰 Продать")], ['mine', trx("📋 Мои лоты")]];
  const RENT_TABS = [['take', trx("🔑 Взять в аренду")], ['give', trx("📤 Сдать в аренду")]];

  const tabBtn = ([id, label]) => (
    <button key={id} onClick={() => { setTab(id); setMsg(''); }}
      style={{ flex: 1, padding: '7px 4px', borderRadius: 8, border: '1px solid #2a3550', cursor: 'pointer',
        background: tab === id ? '#7b4dff' : '#141c2e', color: '#fff', fontWeight: 700, fontSize: 13 }}>
      {label}
    </button>
  );

  return (
    <div className="hydra-market" style={{ marginTop: 12 }}>
      <div style={{ fontWeight: 800, color: '#eef3fd', marginBottom: 8 }}>{trx("🐉 Магазин HydraNFT")}</div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
        {TABS.map(tabBtn)}
      </div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
        {RENT_TABS.map(tabBtn)}
      </div>

      {msg && <div style={{ background: 'rgba(123,77,255,0.15)', border: '1px solid #4b3a8a', borderRadius: 8, padding: '7px 10px', color: '#cdbcff', fontSize: 13, marginBottom: 10 }}>{msg}</div>}

      {tab === 'buy' && (
        <div>
          {listings.length === 0 && <div style={{ color: '#8fa0bf', fontSize: 13, padding: 6 }}>{trx("Пока нет лотов на продаже.")}</div>}
          {listings.map((l) => card(l.image, l.name || l.gradation, trx("{0} GRAM · комиссия {1}%", [l.priceTon, l.commissionPct]),
            btn(trx("Купить"), () => doBuy(l))))}
        </div>
      )}

      {tab === 'sell' && (
        <div>
          {!addr && <div style={{ color: '#8fa0bf', fontSize: 13, padding: 6 }}>{trx("Подключи GRAM-кошелёк, чтобы увидеть свои HydraNFT.")}</div>}
          {addr && myNfts.length === 0 && <div style={{ color: '#8fa0bf', fontSize: 13, padding: 6 }}>{trx("На кошельке нет HydraNFT для продажи.")}</div>}
          {myNfts.map((n) => card((n.metadata || {}).image, (n.metadata || {}).name || `HydraNFT #${(n.index ?? 0) + 1}`, trx("на продажу за GRAM"),
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="number" min="5" step="0.5" placeholder="≥5 GRAM" value={prices[n.address] || ''}
                onChange={(e) => setPrices((p) => ({ ...p, [n.address]: e.target.value }))}
                style={{ width: 66, padding: '6px 6px', borderRadius: 7, border: '1px solid #2a3550', background: '#0c111c', color: '#fff' }} />
              {btn(trx("Выставить"), () => doList(n))}
            </div>
          ))}
        </div>
      )}

      {tab === 'mine' && (
        <div>
          {mine.length === 0 && <div style={{ color: '#8fa0bf', fontSize: 13, padding: 6 }}>{trx("У тебя нет активных лотов.")}</div>}
          {mine.map((l) => card(l.gradation ? `https://nft.crownville.online/api/nft/hydra/img/${l.gradation}.png` : null,
            l.gradation || 'HydraNFT', `${l.priceTon} GRAM · ${l.status === 'pending_deposit' ? trx("ждёт депозит") : l.status === 'active' ? trx("на продаже") : l.status}`,
            btn(trx("Снять"), () => doCancel(l), 'danger')))}
        </div>
      )}

      {/* ── Взять в аренду (только HydraNFT-лоты) ── */}
      {tab === 'take' && (
        <div>
          {/* Мои текущие аренды — таймер до возврата */}
          {rMyRentedIn.map((l) => card(l.img, l.name, trx("Арендуешь у {0} · осталось {1}", [l.ownerName, fmtLeft(leftSec(l.rentedUntil))]), null))}
          {rMarket.length === 0 && rMyRentedIn.length === 0 && (
            <div style={{ color: '#8fa0bf', fontSize: 13, padding: 6 }}>{trx("Пока нет HydraNFT в аренду.")}</div>
          )}
          {rMarket.map((l) => card(l.img, l.name, trx("{0} GRAM · {1} сут. · от {2}", [l.priceTon, l.days, l.ownerName]),
            btn(trx("Взять"), () => { setMsg(''); setConfirmRent(l); })))}
          <div style={{ color: '#6b7a99', fontSize: 11, marginTop: 8, lineHeight: 1.4 }}>{trx("Оплата аренды идёт игровым GRAM (не вывод). Арендованная HydraNFT появится в складе героев на срок аренды.")}</div>
        </div>
      )}

      {/* ── Сдать в аренду (только HydraNFT) ── */}
      {tab === 'give' && (
        <div>
          {/* Мои заявки на аренду — ждут арендатора */}
          {rMyOffers.map((l) => card(l.img, l.name, trx("Выставлена: {0} GRAM · {1} сут.", [l.priceTon, l.days]),
            btn(trx("Снять"), () => doCancelRental(l), 'ghost')))}
          {/* Уже сданные — таймер до возврата */}
          {rMyRentedOut.map((l) => card(l.img, l.name, trx("У {0} · вернётся через {1}", [l.rentedByName || '—', fmtLeft(leftSec(l.rentedUntil))]), null))}
          {/* Свободные HydraNFT — можно сдать */}
          {rMine.map((art) => card(art.img, art.name, trx("{0}сдать за GRAM", [rental?.commissionPct ? (trx("комиссия {0}% ·", [rental.commissionPct]) + " ") : '']),
            <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <input type="number" min="1" step="0.5" placeholder="GRAM" value={rentPrices[art.instanceId] || ''}
                onChange={(e) => setRentPrices((p) => ({ ...p, [art.instanceId]: e.target.value }))}
                style={{ width: 48, padding: '6px 5px', borderRadius: 7, border: '1px solid #2a3550', background: '#0c111c', color: '#fff', boxSizing: 'border-box' }} />
              <input type="number" min="1" step="1" placeholder={trx("сут.")} value={rentDays[art.instanceId] || ''}
                onChange={(e) => setRentDays((p) => ({ ...p, [art.instanceId]: e.target.value }))}
                style={{ width: 40, padding: '6px 5px', borderRadius: 7, border: '1px solid #2a3550', background: '#0c111c', color: '#fff', boxSizing: 'border-box' }} />
              <button disabled={busy} onClick={() => doOffer(art)}
                style={{ padding: '7px 9px', borderRadius: 8, border: 'none', fontWeight: 700, fontSize: 13, cursor: busy ? 'default' : 'pointer', background: '#7b4dff', color: '#fff', opacity: busy ? 0.6 : 1 }}>{trx("Сдать")}</button>
            </div>
          ))}
          {rMyOffers.length === 0 && rMyRentedOut.length === 0 && rMine.length === 0 && (
            <div style={{ color: '#8fa0bf', fontSize: 13, padding: 6 }}>{trx("Нет свободных HydraNFT для сдачи в аренду.")}</div>
          )}
          <div style={{ color: '#6b7a99', fontSize: 11, marginTop: 8, lineHeight: 1.4 }}>{trx("Сдаёшь свою HydraNFT в аренду за игровой GRAM. На срок аренды она уходит арендатору, потом возвращается к тебе.")}</div>
        </div>
      )}

      {/* Подтверждение аренды */}
      {confirmRent && (
        <div onClick={() => !busy && setConfirmRent(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.72)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#141a24', border: '1px solid #3a4658', borderRadius: 14, padding: 18, maxWidth: 300, textAlign: 'center', color: '#eaf2ff' }}>
            <div style={{ fontWeight: 800, fontSize: 16 }}>{confirmRent.name}</div>
            <div style={{ marginTop: 8, fontSize: 14 }}>{trx("{0} GRAM за {1} сут. · от {2}", [confirmRent.priceTon, confirmRent.days, confirmRent.ownerName])}</div>
            <div style={{ marginTop: 6, fontSize: 12, color: '#8fa0bf' }}>{trx("Доступно игрового GRAM: {0}", [(rental?.availTon ?? rental?.tons ?? 0).toFixed ? (rental?.availTon ?? rental?.tons ?? 0).toFixed(2) : (rental?.availTon ?? rental?.tons ?? 0)])}</div>
            <div style={{ display: 'flex', gap: 8, marginTop: 14, justifyContent: 'center' }}>
              {btn(trx("Отмена"), () => setConfirmRent(null), 'ghost')}
              {btn(trx("Оплатить {0}", [confirmRent.priceTon]), () => doRent(confirmRent))}
            </div>
          </div>
        </div>
      )}

      <div style={{ color: '#6b7a99', fontSize: 11, marginTop: 8, lineHeight: 1.4 }}>{trx("Продажа P2P: выставляешь свою NFT за свою цену, покупатель платит через кошелёк, NFT переходит ему, деньги тебе минус комиссия.")}</div>
    </div>
  );
}
