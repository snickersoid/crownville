import { trx } from '../i18n/tx.js';
import { useState, useEffect, useCallback } from 'react';
import { formatNumber } from '../utils';
import {
  getItemMarketList, getItemMarketSellable,
  sellItemMarket, buyItemMarket, cancelItemMarket,
} from '../api';
import TonConfirmDialog from './TonConfirmDialog';
import { useT } from '../i18n/index.jsx';

const RARITY_COLORS = {
  common: '#9aa3ad', uncommon: '#5ad663', rare: '#5aa8ff', epic: '#c07cff', legendary: '#f4b942',
};

// Ниже эпического → золото, эпик+ → GRAM (Oleg 2026-08-09).
const RARITY_ORDER = { common: 1, uncommon: 2, rare: 3, epic: 4, legendary: 5 };
const ARTIFACT_LISTING_FEE_GOLD = 1000;
function artifactCurrency(rarity) {
  return (RARITY_ORDER[rarity] || 0) >= 4 ? 'ton' : 'gold';
}
// Валюта ордера с рынка: приоритет — поле currency от сервера, иначе по редкости.
function orderCurrency(o) {
  if (o?.currency) return o.currency;
  if (o?.category === 'artifact') return artifactCurrency(o?.meta?.rarity);
  return 'ton';
}
function curIcon(cur) { return cur === 'gold' ? '🪙' : '💎'; }

// Группировка ордеров-артефактов в подразделы по названию артефакта (Oleg 2026-08-21):
// «сделай подразделы по всем разным артефактам и сложи всё что есть».
function groupArtifactOrders(orders, cmp) {
  const map = new Map();
  for (const o of orders) {
    const m = o.meta || {};
    const key = m.name || o.itemId || 'artifact';
    if (!map.has(key)) {
      map.set(key, { key, name: m.name || o.itemId, icon: m.icon, rarity: m.rarity, orders: [] });
    }
    map.get(key).orders.push(o);
  }
  const groups = Array.from(map.values());
  // Внутри подраздела — по выбранной сортировке лотов (Olegka 2026-08-21);
  // сами подразделы — по лучшему лоту согласно той же сортировке.
  const byCmp = cmp || ((a, b) => (a.pricePerUnit || 0) - (b.pricePerUnit || 0));
  for (const g of groups) g.orders.sort(byCmp);
  groups.sort((a, b) => byCmp(a.orders[0], b.orders[0]));
  return groups;
}

// Компараторы лотов «по желанию» (Olegka 2026-08-21): новые/старые, дешёвые/дорогие.
const ITEM_SORTS = {
  new: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
  old: (a, b) => (a.createdAt || 0) - (b.createdAt || 0),
  cheap: (a, b) => (a.pricePerUnit || 0) - (b.pricePerUnit || 0),
  expensive: (a, b) => (b.pricePerUnit || 0) - (a.pricePerUnit || 0),
};

// Список редкостей, реально присутствующих среди ордеров-артефактов, по возрастанию.
function availableRarities(orders) {
  const set = new Set();
  for (const o of orders) {
    const r = o?.meta?.rarity;
    if (r) set.add(r);
  }
  return Array.from(set).sort((a, b) => (RARITY_ORDER[a] || 0) - (RARITY_ORDER[b] || 0));
}

function ItemIcon({ icon, size = 30 }) {
  if (!icon) return <span style={{ fontSize: size }}>📦</span>;
  if (typeof icon === 'string' && (icon.startsWith('/') || icon.startsWith('http'))) {
    return <img src={icon} alt="" width={size} height={size} style={{ objectFit: 'contain' }} />;
  }
  return <span style={{ fontSize: size }}>{icon}</span>;
}

function fmtPrice(n) {
  const v = Number(n);
  if (!v || !Number.isFinite(v)) return '0';
  return v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
}
// Форматирование цены с учётом валюты: золото — целое, GRAM — до 4 знаков.
function fmtCurPrice(n, cur) {
  return cur === 'gold' ? formatNumber(Math.round(Number(n) || 0)) : fmtPrice(n);
}

export default function ItemMarketPanel({ telegramId, tons, gold = 0, itemConfig, artifactsEnabled, onReload }) {
  const { t } = useT();
  const [tab, setTab] = useState('browse'); // browse | sell | mine
  const [sort, setSort] = useState('new'); // new | old | cheap | expensive
  const [category, setCategory] = useState('all');
  const [artRarity, setArtRarity] = useState('all'); // подраздел артефактов по редкости
  const [orders, setOrders] = useState([]);
  const [myOrders, setMyOrders] = useState([]);
  const [sellable, setSellable] = useState({ stackables: [], artifacts: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [confirm, setConfirm] = useState(null); // { order, amount, total }
  const [sellForm, setSellForm] = useState(null); // { kind, item }
  // Мультивыбор лотов (Olegka 2026-08-26): галочки на лотах → купить всё разом.
  const [selected, setSelected] = useState(() => new Set());
  const [batch, setBatch] = useState(null); // { count, totalGold, totalTon }
  const [batchBusy, setBatchBusy] = useState(false);

  const CATEGORIES = [
    { id: 'all', label: t('imx.catAll') },
    { id: 'boost', label: t('imx.catBoost') },
    { id: 'dome', label: t('imx.catDome') },
    // Билеты / Материалы / Сундуки убраны с рынка (Oleg 2026-08-08): билеты
    // возвращены игрокам в склад, материалы и сундуки сняты без возврата.
    ...(artifactsEnabled ? [{ id: 'artifact', label: t('imx.catArtifact') }] : []),
  ];

  const loadList = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const res = await getItemMarketList(category === 'all' ? null : category);
      setOrders(res.orders || []);
      setMyOrders(res.myOrders || []);
      setSelected(new Set());
    } catch (e) {
      setError(e?.data?.error || e?.message || 'error');
    } finally {
      setLoading(false);
    }
  }, [category]);

  const loadSellable = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const res = await getItemMarketSellable();
      setSellable({ stackables: res.stackables || [], artifacts: res.artifacts || [] });
    } catch (e) {
      setError(e?.data?.error || e?.message || 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'sell') loadSellable();
    else loadList();
  }, [tab, loadList, loadSellable]);

  // Текст причины отказа покупки (Olegka 11.11: «Куплено 0, не удалось 1» без причины).
  const buyErrText = (e) => {
    const d = e?.data || {};
    if (d.error === 'insufficient_tons' && d.code === 'COMP_TON_NOT_ALLOWED') {
      return t('itemMarket.err.insufficient_tons_comp', { need: d.need, have: d.have });
    }
    return d.message || t(`itemMarket.err.${d.error}`, { defaultValue: d.error || 'error' });
  };

  const handleBuyConfirm = async () => {
    if (!confirm) return;
    const { order, amount } = confirm;
    setConfirm(null); setError(null);
    try {
      await buyItemMarket(order.id, amount);
      setNotice(t('imx.bought'));
      await loadList();
      onReload && onReload();
    } catch (e) {
      setError(buyErrText(e));
    }
  };

  const toggleSelect = (id) => setSelected((prev) => {
    const s = new Set(prev);
    if (s.has(id)) s.delete(id); else s.add(id);
    return s;
  });

  // Итоги по выбранным лотам (для панели «Купить выбранное»).
  const selectedOrders = orders.filter((o) => selected.has(o.id));
  const batchTotals = selectedOrders.reduce((acc, o) => {
    const amt = o.category === 'artifact' ? 1 : o.amount;
    const cost = (Number(o.pricePerUnit) || 0) * amt;
    if (orderCurrency(o) === 'gold') acc.totalGold += cost; else acc.totalTon += cost;
    return acc;
  }, { totalGold: 0, totalTon: 0 });

  const handleBatchBuy = async () => {
    const list = orders.filter((o) => selected.has(o.id));
    if (list.length === 0) return;
    setBatch(null); setBatchBusy(true); setError(null);
    let ok = 0, fail = 0, firstErr = null;
    for (const o of list) {
      const amt = o.category === 'artifact' ? 1 : o.amount;
      try { await buyItemMarket(o.id, amt); ok++; } catch (e) { fail++; if (!firstErr) firstErr = e; }
    }
    if (firstErr) setError(buyErrText(firstErr));
    setBatchBusy(false);
    setSelected(new Set());
    setNotice(fail === 0
      ? t('imx.boughtN', { n: ok })
      : t('imx.boughtNPartial', { ok, fail }));
    await loadList();
    onReload && onReload();
  };

  const handleCancel = async (orderId) => {
    setError(null);
    try {
      await cancelItemMarket(orderId);
      await loadList();
      onReload && onReload();
    } catch (e) {
      setError(e?.data?.error || 'error');
    }
  };

  const handleSell = async ({ kind, item, amount, price }) => {
    setError(null);
    try {
      if (kind === 'artifact') {
        await sellItemMarket({ instanceId: item.instanceId, pricePerUnit: price });
      } else {
        await sellItemMarket({ itemId: item.itemId, amount, pricePerUnit: price });
      }
      setSellForm(null);
      setNotice(t('imx.listed'));
      await loadSellable();
      onReload && onReload();
    } catch (e) {
      setError(t(`imx.err.${e?.data?.error}`, { defaultValue: e?.data?.error || 'error' }));
    }
  };

  return (
    <div className="im-panel" style={{ position: 'relative' }}>
      <div className="im-tabs">
        <button className={`im-tab ${tab === 'browse' ? 'im-tab--active' : ''}`} onClick={() => setTab('browse')}>{t('imx.browse')}</button>
        <button className={`im-tab ${tab === 'sell' ? 'im-tab--active' : ''}`} onClick={() => setTab('sell')}>{t('imx.sell')}</button>
        <button className={`im-tab ${tab === 'mine' ? 'im-tab--active' : ''}`} onClick={() => setTab('mine')}>{t('imx.mine')}{myOrders.length > 0 && ` (${myOrders.length})`}</button>
      </div>

      <div className="im-hint">{t('imx.commissionHint')}</div>

      {/* Памятка про GRAM показывается один раз на уровне MarketPanel — дубликат убран (Oleg 2026-08-24). */}

      {error && <div className="im-error">{error}</div>}
      {notice && <div className="im-notice" onAnimationEnd={() => setNotice(null)}>{notice}</div>}

      {tab !== 'sell' && (
        <div className="im-cats">
          {CATEGORIES.map((c) => (
            <button key={c.id} className={`im-cat ${category === c.id ? 'im-cat--active' : ''}`} onClick={() => { setCategory(c.id); setArtRarity('all'); }}>{c.label}</button>
          ))}
        </div>
      )}

      {/* Подразделы артефактов по редкости (Oleg 2026-08-21): кнопки «эпики/легендарки…» */}
      {tab === 'browse' && !loading && category === 'artifact' && orders.length > 0 && (() => {
        const present = availableRarities(orders);
        if (present.length <= 1) return null;
        return (
          <div className="im-cats im-cats--rarity">
            <button className={`im-cat ${artRarity === 'all' ? 'im-cat--active' : ''}`} onClick={() => setArtRarity('all')}>{t('imx.catAll')}</button>
            {present.map((r) => (
              <button key={r} className={`im-cat ${artRarity === r ? 'im-cat--active' : ''}`}
                style={artRarity === r ? { color: RARITY_COLORS[r], borderColor: RARITY_COLORS[r] } : { color: RARITY_COLORS[r] }}
                onClick={() => setArtRarity(r)}>{t(`imx.rarity.${r}`, { defaultValue: r })}</button>
            ))}
          </div>
        );
      })()}

      {/* Сортировка лотов «по желанию» (Olegka 2026-08-21) */}
      {tab !== 'sell' && (
        <div className="im-cats im-cats--sort">
          {[
            { id: 'new', label: `🆕 ${t('imx.sortNew')}` },
            { id: 'old', label: t('imx.sortOld') },
            { id: 'cheap', label: `💰 ${t('imx.sortCheap')}` },
            { id: 'expensive', label: t('imx.sortExpensive') },
          ].map((s) => (
            <button key={s.id} className={`im-cat ${sort === s.id ? 'im-cat--active' : ''}`} onClick={() => setSort(s.id)}>{s.label}</button>
          ))}
        </div>
      )}

      {loading && <div className="im-loading">…</div>}

      {/* BROWSE */}
      {tab === 'browse' && !loading && (
        orders.length === 0
          ? <div className="im-empty">{t('imx.empty')}</div>
          : category === 'artifact'
            ? (() => {
              const groups = groupArtifactOrders(orders, ITEM_SORTS[sort])
                .filter((g) => artRarity === 'all' || g.rarity === artRarity);
              if (groups.length === 0) return <div className="im-empty">{t('imx.empty')}</div>;
              return <div className="im-list">
              {groups.map((g) => (
                <div key={g.key} className="im-artgroup">
                  <div className="im-artgroup__head">
                    <span className="im-artgroup__icon"><ItemIcon icon={g.icon} size={20} /></span>
                    <span className="im-artgroup__name">{g.name}</span>
                    {g.rarity && (
                      <span className="im-artgroup__rarity" style={{ color: RARITY_COLORS[g.rarity] || '#aaa' }}>{t(`imx.rarity.${g.rarity}`, { defaultValue: g.rarity })}</span>
                    )}
                    <span className="im-artgroup__count">{g.orders.length}</span>
                  </div>
                  {g.orders.map((o) => (
                    <OrderCard key={o.id} order={o} t={t}
                      selectable checked={selected.has(o.id)} onToggle={() => toggleSelect(o.id)}
                      onBuy={() => setConfirm({ order: o, amount: o.category === 'artifact' ? 1 : o.amount })} />
                  ))}
                </div>
              ))}
            </div>;
            })()
            : <div className="im-list">
              {[...orders].sort(ITEM_SORTS[sort]).map((o) => (
                <OrderCard key={o.id} order={o} t={t}
                  selectable checked={selected.has(o.id)} onToggle={() => toggleSelect(o.id)}
                  onBuy={() => setConfirm({ order: o, amount: o.category === 'artifact' ? 1 : o.amount })} />
              ))}
            </div>
      )}

      {/* MINE */}
      {tab === 'mine' && !loading && (
        myOrders.length === 0
          ? <div className="im-empty">{t('imx.noMine')}</div>
          : <div className="im-list">
            {[...myOrders].sort(ITEM_SORTS[sort]).map((o) => (
              <OrderCard key={o.id} order={o} t={t} mine
                onCancel={() => handleCancel(o.id)} />
            ))}
          </div>
      )}

      {/* SELL */}
      {tab === 'sell' && !loading && (
        <SellList sellable={sellable} artifactsEnabled={artifactsEnabled} t={t} itemConfig={itemConfig}
          onPick={(kind, item) => setSellForm({ kind, item })} />
      )}

      {sellForm && (
        <SellForm form={sellForm} t={t} onClose={() => setSellForm(null)} onSubmit={handleSell} />
      )}

      {confirm && orderCurrency(confirm.order) === 'gold' && (
        <GoldConfirmDialog
          title={t('imx.confirmTitle')}
          description={confirm.order.meta?.name || 'artifact'}
          goldCost={Math.round(confirm.order.pricePerUnit * confirm.amount)}
          currentGold={Math.floor(Number(gold) || 0)}
          t={t}
          onConfirm={handleBuyConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}
      {confirm && orderCurrency(confirm.order) !== 'gold' && (
        <TonConfirmDialog
          title={t('imx.confirmTitle')}
          description={confirm.order.category === 'artifact'
            ? (confirm.order.meta?.name || 'artifact')
            : `${confirm.amount}× ${confirm.order.meta?.name || confirm.order.itemId}`}
          tonCost={+(confirm.order.pricePerUnit * confirm.amount).toFixed(4)}
          currentTons={Number(tons) || 0}
          onConfirm={handleBuyConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}

      {/* Панель массовой покупки выбранных лотов (Olegka 2026-08-26). */}
      {tab === 'browse' && selected.size > 0 && (
        <div className="im-batchbar">
          <div className="im-batchbar__info">
            <span className="im-batchbar__count">{t('imx.selectedN', { n: selected.size })}</span>
            <span className="im-batchbar__total">
              {batchTotals.totalGold > 0 && <>🪙 {formatNumber(Math.round(batchTotals.totalGold))} </>}
              {batchTotals.totalTon > 0 && <>💎 {fmtPrice(batchTotals.totalTon)}</>}
            </span>
          </div>
          <div className="im-batchbar__actions">
            <button className="im-btn im-btn--cancel" onClick={() => setSelected(new Set())} disabled={batchBusy}>✕</button>
            <button className="im-btn im-btn--buy" onClick={() => setBatch({ count: selected.size, ...batchTotals })} disabled={batchBusy}>
              {batchBusy ? '⏳' : t('imx.buySelected')}
            </button>
          </div>
        </div>
      )}

      {batch && (
        <div className="ton-confirm-overlay" onClick={() => setBatch(null)}>
          <div className="ton-confirm" onClick={(e) => e.stopPropagation()}>
            <div className="ton-confirm__title">{t('imx.buySelected')}</div>
            <div className="ton-confirm__desc">{t('imx.selectedN', { n: batch.count })}</div>
            {batch.totalGold > 0 && (
              <div className="im-field__total">🪙 {formatNumber(Math.round(batch.totalGold))}
                <span className="im-field__fee"> ({t('imx.yourBalance')}: {formatNumber(Math.floor(Number(gold) || 0))})</span>
              </div>
            )}
            {batch.totalTon > 0 && (
              <div className="im-field__total">💎 {fmtPrice(batch.totalTon)} GRAM
                <span className="im-field__fee"> ({t('imx.yourBalance')}: {fmtPrice(Number(tons) || 0)})</span>
              </div>
            )}
            <div className="ton-confirm__buttons">
              <button className="ton-confirm__btn ton-confirm__btn--cancel" onClick={() => setBatch(null)}>{t('imx.cancel')}</button>
              <button className="ton-confirm__btn ton-confirm__btn--ok" onClick={handleBatchBuy}>{t('imx.buy')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function OrderCard({ order, t, mine, onBuy, onCancel, selectable, checked, onToggle }) {
  const isArtifact = order.category === 'artifact';
  const meta = order.meta || {};
  const cur = orderCurrency(order);
  const ic = curIcon(cur);
  const total = +(order.pricePerUnit * (isArtifact ? 1 : order.amount)).toFixed(4);
  return (
    <div className={`im-card ${checked ? 'im-card--checked' : ''}`}>
      {selectable && (
        <label className="im-card__check" onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" checked={!!checked} onChange={onToggle} />
        </label>
      )}
      <div className="im-card__icon"><ItemIcon icon={meta.icon} /></div>
      <div className="im-card__body">
        <div className="im-card__name">
          {meta.name || order.itemId}
          {isArtifact && meta.rarity && (
            <span className="im-card__rarity" style={{ color: RARITY_COLORS[meta.rarity] || '#aaa' }}> · {t(`imx.rarity.${meta.rarity}`, { defaultValue: meta.rarity })}</span>
          )}
        </div>
        {isArtifact && Array.isArray(meta.bonuses) && meta.bonuses.length > 0 && (
          <div className="im-card__bonuses">
            {meta.bonuses.map((b, i) => (
              <span key={i} className="im-card__bonus">+{b.value}% {t(`hero.effects.${b.type}`, { defaultValue: b.type })}</span>
            ))}
          </div>
        )}
        <div className="im-card__meta">
          {!isArtifact && <span className="im-card__qty">×{formatNumber(order.amount)}</span>}
          <span className="im-card__ppu">{ic} {fmtCurPrice(order.pricePerUnit, cur)}{!isArtifact ? `/${t('imx.unit')}` : ''}</span>
          {!isArtifact && <span className="im-card__total">= {ic} {fmtCurPrice(total, cur)}</span>}
        </div>
      </div>
      <div className="im-card__action">
        {mine
          ? <button className="im-btn im-btn--cancel" onClick={onCancel}>{t('imx.cancel')}</button>
          : <button className="im-btn im-btn--buy" onClick={onBuy}>{t('imx.buy')}</button>}
      </div>
    </div>
  );
}

function SellList({ sellable, artifactsEnabled, t, onPick }) {
  const { stackables = [], artifacts = [] } = sellable;
  const hasArtifacts = artifactsEnabled && artifacts.length > 0;
  if (stackables.length === 0 && !hasArtifacts) {
    return <div className="im-empty">{t('imx.nothingToSell')}</div>;
  }
  return (
    <div className="im-list">
      {stackables.map((it) => (
        <div key={it.itemId} className="im-card im-card--sell" onClick={() => onPick('stackable', it)}>
          <div className="im-card__icon"><ItemIcon icon={it.icon} /></div>
          <div className="im-card__body">
            <div className="im-card__name">{it.name}</div>
            <div className="im-card__meta"><span className="im-card__qty">{t('imx.owned')}: {formatNumber(it.count)}</span></div>
          </div>
          <div className="im-card__action"><button className="im-btn im-btn--buy">{t('imx.list')}</button></div>
        </div>
      ))}
      {hasArtifacts && artifacts.map((a) => (
        <div key={a.instanceId} className="im-card im-card--sell" onClick={() => onPick('artifact', a)}>
          <div className="im-card__icon"><ItemIcon icon={a.icon} /></div>
          <div className="im-card__body">
            <div className="im-card__name">{a.name}
              {a.rarity && <span className="im-card__rarity" style={{ color: RARITY_COLORS[a.rarity] || '#aaa' }}> · {t(`imx.rarity.${a.rarity}`, { defaultValue: a.rarity })}</span>}
            </div>
            {Array.isArray(a.bonuses) && a.bonuses.length > 0 && (
              <div className="im-card__bonuses">{a.bonuses.map((b, i) => <span key={i} className="im-card__bonus">+{b.value}% {t(`hero.effects.${b.type}`, { defaultValue: b.type })}</span>)}</div>
            )}
          </div>
          <div className="im-card__action"><button className="im-btn im-btn--buy">{t('imx.list')}</button></div>
        </div>
      ))}
    </div>
  );
}

function SellForm({ form, t, onClose, onSubmit }) {
  const { kind, item } = form;
  const isArtifact = kind === 'artifact';
  const maxAmount = isArtifact ? 1 : (item.count || 1);
  const cur = isArtifact ? artifactCurrency(item.rarity) : 'ton';
  const isGold = cur === 'gold';
  const minPrice = isGold ? 1 : 0.01;
  const [amount, setAmount] = useState(1);
  const [price, setPrice] = useState('');

  const priceNum = +Number(price);
  const valid = priceNum >= minPrice && (isArtifact || (amount >= 1 && amount <= maxAmount));
  const qty = isArtifact ? 1 : amount;
  const submitPrice = isGold ? Math.floor(priceNum) : +priceNum.toFixed(4);

  return (
    <div className="ton-confirm-overlay" onClick={onClose}>
      <div className="ton-confirm" onClick={(e) => e.stopPropagation()}>
        <div className="ton-confirm__title">{t('imx.listTitle')}</div>
        <div className="ton-confirm__desc">{item.name}</div>

        {!isArtifact && (
          <label className="im-field">
            <span>{t('imx.amount')} ({trx('max {0}', [maxAmount])})</span>
            <input type="number" min={1} max={maxAmount} value={amount}
              onChange={(e) => setAmount(Math.max(1, Math.min(maxAmount, Math.floor(Number(e.target.value) || 1))))} />
          </label>
        )}
        <label className="im-field">
          <span>{t('imx.pricePerUnit')} ({isGold ? t('imx.gold') : 'GRAM'})</span>
          <input type="number" min={minPrice} step={isGold ? 1 : 0.01} value={price} placeholder={isGold ? '0' : '0.00'}
            onChange={(e) => setPrice(e.target.value)} />
        </label>

        {valid && (
          <div className="im-field__total">
            {t('imx.youGet')}: {curIcon(cur)} {fmtCurPrice(submitPrice * qty * 0.9, cur)} <span className="im-field__fee">(−10%)</span>
          </div>
        )}

        {isArtifact && (
          <div className="im-field__fee-note">{t('imx.listFeeNote', { fee: ARTIFACT_LISTING_FEE_GOLD })}</div>
        )}

        <div className="ton-confirm__buttons">
          <button className="ton-confirm__btn ton-confirm__btn--cancel" onClick={onClose}>{t('imx.cancel')}</button>
          {valid && (
            <button className="ton-confirm__btn ton-confirm__btn--ok"
              onClick={() => onSubmit({ kind, item, amount, price: submitPrice })}>
              {t('imx.listConfirm')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// Простое подтверждение покупки за золото (для под-эпических артефактов).
function GoldConfirmDialog({ title, description, goldCost, currentGold, t, onConfirm, onCancel }) {
  const enough = currentGold >= goldCost;
  return (
    <div className="ton-confirm-overlay" onClick={onCancel}>
      <div className="ton-confirm" onClick={(e) => e.stopPropagation()}>
        <div className="ton-confirm__title">{title}</div>
        <div className="ton-confirm__desc">{description}</div>
        <div className="im-field__total">{t('imx.price')}: 🪙 {formatNumber(goldCost)}</div>
        <div className="im-field__fee">{t('imx.yourBalance')}: 🪙 {formatNumber(currentGold)}</div>
        <div className="ton-confirm__buttons">
          <button className="ton-confirm__btn ton-confirm__btn--cancel" onClick={onCancel}>{t('imx.cancel')}</button>
          {enough
            ? <button className="ton-confirm__btn ton-confirm__btn--ok" onClick={onConfirm}>{t('imx.buy')}</button>
            : <button className="ton-confirm__btn ton-confirm__btn--ok" disabled style={{ opacity: 0.5 }}>{t('imx.errInsufficientGold')}</button>}
        </div>
      </div>
    </div>
  );
}
