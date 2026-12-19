import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { formatNumber, timeAgo } from '../utils';
import { getMarketOrders, createMarketOrder, buyMarketOrder, cancelMarketOrder, getMarketHistory, getMarketStats, createBuyMarketOrder, fillBuyMarketOrder } from '../api';
import GameIcon from './GameIcon';
import TonConfirmDialog from './TonConfirmDialog';
import BuildPanel from './BuildPanel';
import AllChartsOverview, { SingleChart } from './MarketChart';
import ItemMarketPanel from './ItemMarketPanel';
import TonDisclaimer from './TonDisclaimer';
import { useUiIcons, getResIcons, UiIcon } from '../contexts/UiIconsContext';
import { useT } from '../i18n/index.jsx';
import { tBuildingName } from '../i18n/translate.js';

const PAIR_DEFS = [
  { id: 'food_gold', sell: 'food', quote: 'gold' },
  { id: 'wood_gold', sell: 'wood', quote: 'gold' },
  { id: 'ore_gold', sell: 'ore', quote: 'gold' },
  { id: 'gold_ton', sell: 'gold', quote: 'ton' },
  // Яйца Василиска (Olegka 2026-08-18): P2P за GRAM и за голд, жёсткий флор.
  { id: 'eggs_ton', sell: 'eggs', quote: 'ton', icon: '/assets/basilisk-egg.png' },
  { id: 'eggs_gold', sell: 'eggs', quote: 'gold', icon: '/assets/basilisk-egg.png' },
];

// Жёсткий флор яиц: Olegka 2026-08-21 вернул GRAM-флор к 0.00035 GRAM/яйцо —
// реальные сделки на рынке идут по ~0.00035, флор 0.0038 не давал продавать по
// рыночной цене; голд-флор 1499 голд/яйцо.
const EGG_FLOOR = { eggs_ton: 0.000002, eggs_gold: 1 }; // EGGPRICE-1212, Олег 13.12.2026 (было 0.000175 / 750)
// Потолок цены яиц (Olegka 2026-09-21 «неадекватные цены на яйца в Р2Р») —
// совпадает с сервером (routes/market.js EGG_CEIL). Продать дороже рынка можно,
// но не в тысячи раз (справедливая GRAM-цена ≈0.0018 → потолок 0.02 GRAM/яйцо).
const EGG_CEIL = { eggs_ton: 0.02, eggs_gold: 14990 };
// Хард-флор золота — совпадает с сервером (market-guard.js GOLD_TON_HARD_FLOOR):
// 0.9 GRAM за 1 млн голда = 9e-7 GRAM за 1 голд = дно коридора ММ (пол Биржи).
// Olegka 2026-08-28 опускал пол 9e-7→3e-7 под раздачу сундуков CS (флуд голды);
// раздача завершена → Olegka 2026-08-29 («синхронизируй рынок с биржей») вернул
// пол к 9e-7: ниже курса ММ голд выставлять нельзя, как на Бирже.
const GOLD_TON_HARD_FLOOR = 9e-7;
const EGG_MIN_LOT = 10;

function formatPpu(price) {
  const n = Number(price);
  if (!n || !Number.isFinite(n)) return '0';
  const decimals = n >= 0.01 ? 4 : n >= 0.0001 ? 6 : 7;
  return n.toFixed(decimals).replace(/0+$/, '').replace(/\.$/, '');
}


// ── Читаемые числа для UI рынка (08.12.2026, слабовидящие: «смущают нули, мелкие цифры»). ──
// Только отображение; поля ввода по-прежнему используют formatPpu (точка, без разделителей).
function _mpLang() {
  try { return (typeof document !== 'undefined' && document.documentElement.lang) || 'ru'; } catch { return 'ru'; }
}
function _mpLoc() {
  const l = _mpLang();
  return l === 'uk' ? 'uk-UA' : l === 'ru' ? 'ru-RU' : l;
}
function fmtFull(n, maxFrac = 0) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '0';
  try { return new Intl.NumberFormat(_mpLoc(), { maximumFractionDigits: maxFrac, minimumFractionDigits: 0 }).format(v); }
  catch { return String(v); }
}
// {short, full, abbr}: «1,1 млн» + «1 100 000». Без хвостовых нулей.
function fmtBig(n) {
  const v = Math.floor(Number(n) || 0);
  const a = Math.abs(v);
  const ru = /^(ru|uk|be|kk)/.test(_mpLang());
  const units = ru ? { b: ' млрд', m: ' млн', k: ' тыс' } : { b: 'B', m: 'M', k: 'k' };
  const full = fmtFull(v);
  if (a >= 1e9) return { short: fmtFull(v / 1e9, 2) + units.b, full, abbr: true };
  if (a >= 1e6) return { short: fmtFull(v / 1e6, 2) + units.m, full, abbr: true };
  if (a >= 1e4) return { short: fmtFull(v / 1e3, 1) + units.k, full, abbr: true };
  return { short: full, full, abbr: false };
}
// Цена за единицу для показа: разделители тысяч, без хвостовых нулей.
function fmtPpuView(price) {
  const n = Number(price);
  if (!n || !Number.isFinite(n)) return '0';
  const digits = n >= 1000 ? 0 : n >= 0.01 ? 4 : n >= 0.0001 ? 6 : 7;
  return fmtFull(n, digits);
}

// MARKETNUM-1212: поля ввода — обычный текст. type="number" на части телефонов терял запятую
// («0,0003» превращалось в 3), поэтому запятую и пробелы разбираем сами.
function cleanDec(v, prev) {
  const x = String(v).replace(/[\s\u00a0\u202f]/g, '').replace(/,/g, '.');
  return /^\d*(\.\d*)?$/.test(x) ? x : prev;
}
function cleanInt(v) { return String(v).replace(/\D/g, ''); }
function lotCheckText({ bid, amt, total, ppu, res, quote }) {
  const ru = /^(ru|uk|be|kk)/.test(_mpLang());
  const a = fmtFull(amt); const tt = fmtFull(total, total < 100 ? 7 : 2); const p = fmtPpuView(ppu);
  if (ru) return bid
    ? `Проверь: покупаешь ${a} ${res}, платишь за всё ${tt} ${quote} (за 1 — ${p} ${quote}). Нажми кнопку ещё раз.`
    : `Проверь: продаёшь ${a} ${res}, цена за всё ${tt} ${quote} (за 1 — ${p} ${quote}). Нажми кнопку ещё раз.`;
  return bid
    ? `Check: you buy ${a} ${res} and pay ${tt} ${quote} in total (${p} ${quote} each). Press the button again.`
    : `Check: you sell ${a} ${res} for ${tt} ${quote} in total (${p} ${quote} each). Press the button again.`;
}

// Итого из цены за 1 ед. (M I через Olegka 2026-10-26: вводить цену/шт, сумму считать от объёма).
function calcTotalFromPpu(ppu, amt) {
  const v = (Number(ppu) || 0) * (Math.floor(Number(amt)) || 0);
  return v > 0 ? String(+v.toFixed(9)) : '';
}

const PAGE_SIZE = 10;

function MarketHistory({ telegramId, PAIRS }) {
  const { t } = useT();
  const uiIcons = useUiIcons();
  const ri = getResIcons(uiIcons);
  const tonIcon = uiIcons.currency_ton || '💎';
  const [historyData, setHistoryData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [filterPair, setFilterPair] = useState('all');
  const [filterStatus, setFilterStatus] = useState('all');

  useEffect(() => {
    setLoading(true);
    getMarketHistory(telegramId, filterPair === 'all' ? null : filterPair)
      .then(setHistoryData)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [telegramId, filterPair]);

  if (loading) return <div className="mh-loading">{t('market.loadingHistory')}</div>;
  if (!historyData) return <div className="mh-loading">{t('common.noData')}</div>;

  const { history, totals } = historyData;
  const filtered = filterStatus === 'all' ? history : history.filter(tx => tx.status === filterStatus);

  const netGold = Math.floor(totals.totalEarned.gold) - Math.floor(totals.totalSpent.gold);
  const netTon = +(totals.totalEarned.ton - totals.totalSpent.ton).toFixed(4);

  return (
    <div className="mh-container">
      <div className="mh-period-label">
        {t('market.historyPeriod') || 'All time — your last 50 trades'}
      </div>

      <div className="mh-section-header">{t('market.historyDeals') || 'Deals'}</div>
      <div className="mh-totals">
        <div className="mh-total-card">
          <div className="mh-total-card__icon">📤</div>
          <div className="mh-total-card__body">
            <div className="mh-total-card__val">{totals.sold}</div>
            <div className="mh-total-card__label">{t('market.histSoldOrders') || 'Orders sold'}</div>
          </div>
        </div>
        <div className="mh-total-card">
          <div className="mh-total-card__icon">📥</div>
          <div className="mh-total-card__body">
            <div className="mh-total-card__val">{totals.bought}</div>
            <div className="mh-total-card__label">{t('market.histBoughtOrders') || 'Orders bought'}</div>
          </div>
        </div>
      </div>

      <div className="mh-section-header">🪙 {t('res.gold')}</div>
      <div className="mh-section-hint">{t('market.goldHint') || 'Gold from selling food/wood/ore & buying them'}</div>
      <div className="mh-totals">
        <div className="mh-total-card">
          <div className="mh-total-card__icon">📤</div>
          <div className="mh-total-card__body">
            <div className="mh-total-card__val mh-total-card__val--green">+{formatNumber(Math.floor(totals.totalEarned.gold))}</div>
            <div className="mh-total-card__label">{t('market.histGoldIn') || 'Received for selling'}</div>
          </div>
        </div>
        <div className="mh-total-card">
          <div className="mh-total-card__icon">📥</div>
          <div className="mh-total-card__body">
            <div className="mh-total-card__val mh-total-card__val--red">−{formatNumber(Math.floor(totals.totalSpent.gold))}</div>
            <div className="mh-total-card__label">{t('market.histGoldOut') || 'Spent on buying'}</div>
          </div>
        </div>
      </div>
      <div className={`mh-net-result ${netGold >= 0 ? 'mh-net-result--positive' : 'mh-net-result--negative'}`}>
        {t('market.histNet') || 'Net'}: {netGold >= 0 ? '+' : ''}{formatNumber(netGold)} 🪙
      </div>

      {(totals.totalEarned.ton > 0 || totals.totalSpent.ton > 0) && (
        <>
          <div className="mh-section-header">💎 GRAM</div>
          <div className="mh-section-hint">{t('market.tonHint') || 'GRAM from selling gold & buying gold'}</div>
          <div className="mh-totals mh-totals--ton">
            <div className="mh-total-card">
              <div className="mh-total-card__icon">📤</div>
              <div className="mh-total-card__body">
                <div className="mh-total-card__val mh-total-card__val--green">+{totals.totalEarned.ton.toFixed(4)}</div>
                <div className="mh-total-card__label">{t('market.histTonIn') || 'Received for selling gold'}</div>
              </div>
            </div>
            <div className="mh-total-card">
              <div className="mh-total-card__icon">📥</div>
              <div className="mh-total-card__body">
                <div className="mh-total-card__val mh-total-card__val--red">−{totals.totalSpent.ton.toFixed(4)}</div>
                <div className="mh-total-card__label">{t('market.histTonOut') || 'Spent on buying gold'}</div>
              </div>
            </div>
          </div>
          <div className={`mh-net-result ${netTon >= 0 ? 'mh-net-result--positive' : 'mh-net-result--negative'}`}>
            {t('market.histNet') || 'Net'}: {netTon >= 0 ? '+' : ''}{netTon.toFixed(4)} 💎
          </div>
        </>
      )}

      <div className="mh-commission-total">
        {t('market.histFees') || 'Market fees (included above)'}:&nbsp;
        🪙 {formatNumber(Math.floor(totals.totalCommission.gold))}
        {totals.totalCommission.ton > 0 && <> &nbsp;/ 💎 {totals.totalCommission.ton.toFixed(4)}</>}
      </div>

      <div className="mh-filters">
        <select className="mh-filter-select" value={filterPair} onChange={e => setFilterPair(e.target.value)}>
          <option value="all">{t('market.allPairs')}</option>
          {PAIRS.map(p => <option key={p.id} value={p.id}>{p.sellName}/{p.quoteName}</option>)}
        </select>
        <select className="mh-filter-select" value={filterStatus} onChange={e => setFilterStatus(e.target.value)}>
          <option value="all">{t('market.all')}</option>
          <option value="filled">{t('market.executed')}</option>
          <option value="cancelled">{t('market.cancelled')}</option>
        </select>
      </div>

      {filtered.length === 0 && <div className="mh-empty">{t('market.noOps')}</div>}

      <div className="mh-list">
        {filtered.map(tx => {
          const isFilled = tx.status === 'filled';
          const isSeller = tx.role === 'seller';
          const pairDef = PAIRS.find(p => p.id === tx.pair);
          const meta = tx.pairMeta || {};
          const sellName = pairDef?.sellName || (meta.sell ? t(`res.${meta.sell}`) : meta.sellName) || '?';
          const sellIcon = pairDef?.sellIcon || meta.sellIcon || '❓';
          const quoteName = pairDef?.quoteName || (meta.quote === 'ton' ? 'GRAM' : meta.quote ? t(`res.${meta.quote}`) : 'Gold');
          const quoteIcon = pairDef?.quoteIcon || meta.quoteIcon || (meta.quote === 'ton' ? tonIcon : ri.gold) || '❓';

          return (
            <div key={tx.id} className={`mh-entry ${isFilled ? 'mh-entry--filled' : 'mh-entry--cancelled'}`}>
              <div className="mh-entry__header">
                <span className={`mh-entry__status ${isFilled ? 'mh-entry__status--filled' : 'mh-entry__status--cancelled'}`}>
                  {isFilled ? (isSeller ? `📤 ${t('market.sold')}` : `📥 ${t('market.bought')}`) : `❌ ${t('market.cancelled')}`}
                </span>
                <span className="mh-entry__time">{timeAgo(tx.completedAt)}</span>
              </div>

              <div className="mh-entry__pair">
                <GameIcon icon={sellIcon} size={16} />
                <strong>{sellName}</strong>
                <span className="mh-entry__arrow">→</span>
                <GameIcon icon={quoteIcon} size={16} />
                <strong>{quoteName}</strong>
              </div>

              <div className="mh-entry__details">
                <div className="mh-entry__detail">
                  <span className="mh-entry__detail-label">{t('market.amount')}</span>
                  <span className="mh-entry__detail-val">{formatNumber(tx.amount)}</span>
                </div>
                <div className="mh-entry__detail">
                  <span className="mh-entry__detail-label">{t('market.pricePerUnit')}</span>
                  <span className="mh-entry__detail-val">{fmtPpuView(tx.pricePerUnit)}</span>
                </div>
                <div className="mh-entry__detail">
                  <span className="mh-entry__detail-label">{t('market.totalPrice')}</span>
                  <span className="mh-entry__detail-val">
                    {(tx.pair === 'gold_ton' || tx.pair === 'eggs_ton') ? tx.totalCost.toFixed(4) : formatNumber(Math.floor(tx.totalCost))} {quoteName}
                  </span>
                </div>
                {isFilled && (
                  <>
                    <div className="mh-entry__detail">
                      <span className="mh-entry__detail-label">{t('market.fee')}</span>
                      <span className="mh-entry__detail-val mh-entry__detail-val--dim">
                        {(tx.pair === 'gold_ton' || tx.pair === 'eggs_ton') ? (tx.commission || 0).toFixed(4) : formatNumber(Math.floor(tx.commission || 0))}
                      </span>
                    </div>
                    <div className="mh-entry__detail">
                      <span className="mh-entry__detail-label">{t('market.counterparty')}</span>
                      <span className="mh-entry__detail-val">{tx.counterparty}</span>
                    </div>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function fmtStatPrice(v) {
  if (!v || v === 0) return '—';
  if (v >= 1000) return formatNumber(Math.round(v));
  if (v >= 1) return v.toFixed(2).replace(/\.?0+$/, '');
  const decimals = v >= 0.01 ? 4 : v >= 0.0001 ? 6 : 7;
  return v.toFixed(decimals).replace(/0+$/, '').replace(/\.$/, '');
}

function MarketStatsTab({ PAIRS }) {
  const { t } = useT();
  const [statsData, setStatsData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activePair, setActivePair] = useState('all');

  useEffect(() => {
    setLoading(true);
    getMarketStats()
      .then(setStatsData)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="mst-loading">{t('common.loading')}</div>;
  if (!statsData) return <div className="mst-loading">{t('common.noData')}</div>;

  const { pairs, global } = statsData;
  const curPairDef = PAIRS.find(p => p.id === activePair);

  return (
    <div className="mst-container">
      <div className="mst-tabs">
        <button className={`mst-tab ${activePair === 'all' ? 'mst-tab--active' : ''}`} onClick={() => setActivePair('all')}>
          {t('market.all')}
        </button>
        {PAIRS.map(p => (
          <button
            key={p.id}
            className={`mst-tab ${activePair === p.id ? 'mst-tab--active' : ''}`}
            onClick={() => setActivePair(p.id)}
          >
            <GameIcon icon={p.sellIcon} size={14} /> {p.sellName}
          </button>
        ))}
      </div>

      {activePair === 'all' ? (
        <div className="mst-global">
          <div className="mst-grid">
            <div className="mst-card">
              <div className="mst-card__val">{global.activeOrders}</div>
              <div className="mst-card__label">{t('market.activeOrders')}</div>
            </div>
            <div className="mst-card">
              <div className="mst-card__val">{global.filledToday}</div>
              <div className="mst-card__label">{t('market.tradesToday')}</div>
            </div>
            <div className="mst-card">
              <div className="mst-card__val">{global.uniqueSellers}</div>
              <div className="mst-card__label">{t('market.uniqueSellers')}</div>
            </div>
          </div>

          <AllChartsOverview PAIRS={PAIRS} />
        </div>
      ) : (
        (() => {
          const s = pairs[activePair];
          if (!s) return <div className="mst-loading">{t('common.noData')}</div>;
          return (
            <div className="mst-pair-detail">
              <div className="mst-grid">
                <div className="mst-card">
                  <div className="mst-card__val">{s.orderCount}</div>
                  <div className="mst-card__label">{t('market.orders')}</div>
                </div>
                <div className="mst-card">
                  <div className="mst-card__val">{fmtStatPrice(s.floorPrice)}</div>
                  <div className="mst-card__label">{t('market.floorPrice')}</div>
                </div>
                <div className="mst-card">
                  <div className="mst-card__val">{s.filledToday}</div>
                  <div className="mst-card__label">{t('market.tradesToday')}</div>
                </div>
              </div>

              <SingleChart pair={activePair} pairMeta={curPairDef} />
            </div>
          );
        })()
      )}
    </div>
  );
}

function getSortLabel(sortBy, pairInfo, t) {
  const resName = pairInfo?.sellName || t('market.qty');
  switch (sortBy) {
    case 'amount': return resName;
    case 'value': return t('market.price');
    case 'date': return t('market.byDate') || 'По дате';
    case 'ppu': return `${t('market.price')}/${resName}`;
    default: return `${t('market.price')}/${resName}`;
  }
}


export default function MarketPanel({
  type, config, buildings, slotInfo, tons, resources,
  allBuildings, telegramId, forceBuildingTab, eggMarketSig,
  availableWorkers, onSetWorkers,
  onBuy, onUpgrade, onBoost, onCancelUpgrade, onClose, onReload, onNavigateTo,
  embedded,
  inventory, itemConfig, onUseOptimalBoost, speedupTimeSec = 0,
  itemMarketEnabled, artifactsEnabled,
  basiliskEggs = 0,
}) {
  const { t } = useT();
  const uiIcons = useUiIcons();
  const ri = getResIcons(uiIcons);
  const tonIcon = uiIcons.currency_ton || '💎';

  const PAIRS = useMemo(() => PAIR_DEFS.map(p => ({
    ...p,
    sellName: p.sell === 'eggs' ? t('mktx.eggsPair', { quote: p.quote === 'ton' ? 'GRAM' : t('res.gold') }) : t(`res.${p.sell}`),
    quoteName: p.quote === 'ton' ? 'GRAM' : t(`res.${p.quote}`),
    sellIcon: p.icon ? p.icon : (p.sell === 'ton' ? tonIcon : ri[p.sell] || '❓'),
    quoteIcon: p.quote === 'ton' ? tonIcon : ri[p.quote] || '❓',
  })), [ri, tonIcon, t]);

  // Дрон 2026-09-22: рынок открывается сразу на вкладке «Биржа» (валютно-ресурсная
  // торговля) — она первая по умолчанию.
  const [mainTab, setMainTab] = useState('trade');
  const [viewTab, setViewTab] = useState('all');

  useEffect(() => {
    if (forceBuildingTab) setMainTab('building');
  }, [forceBuildingTab]);
  const [pair, setPair] = useState('food_gold');
  // ❄️ Зима (Олег 2026-08-23): переход из очага «купить яйца» открывает рынок
  // сразу на вкладке торговли парой яйца→GRAM, чтобы холодное королевство могло
  // купить яйца и разжечь очаг.
  useEffect(() => {
    if (eggMarketSig) { setMainTab('trade'); setPair('eggs_ton'); setViewTab('all'); }
  }, [eggMarketSig]);
  const [sortBy, setSortBy] = useState('ppu');
  const [sortDir, setSortDir] = useState('asc');
  const [showSortMenu, setShowSortMenu] = useState(false);
  const [orders, setOrders] = useState([]);
  const [myOrders, setMyOrders] = useState([]);
  const [myOrdersTotal, setMyOrdersTotal] = useState(0);
  const [stats, setStats] = useState({});
  const [hasMore, setHasMore] = useState(false);
  const [commissionRate, setCommissionRate] = useState(0.10);
  const [tradeVolumePct, setTradeVolumePct] = useState(0);
  const [marketLevel, setMarketLevel] = useState(1);
  const [goldListFee, setGoldListFee] = useState(0); // разовая плата за продажу голды; 0 — уже оплачено
  const EGG_MIN_MARKET_LEVEL = 5;
  const [loadingMore, setLoadingMore] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [amount, setAmount] = useState('');
  const [totalPrice, setTotalPrice] = useState('');
  const [loading, setLoading] = useState(false);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [error, setError] = useState(null);
  const [buyingIds, setBuyingIds] = useState(new Set());
  // Мультивыбор лотов (Olegka 2026-08-26): галочки → купить несколько разом.
  const [selectedBuy, setSelectedBuy] = useState(() => new Set());
  const [batchBuy, setBatchBuy] = useState(null); // aggregate confirm
  const [batchBusy, setBatchBusy] = useState(false);
  const [tonConfirm, setTonConfirm] = useState(null);
  const [cancelChoice, setCancelChoice] = useState(null);
  const [buyOrders, setBuyOrders] = useState([]);
  const [showBidModal, setShowBidModal] = useState(false);
  const [bidAmount, setBidAmount] = useState('');
  const [bidTotal, setBidTotal] = useState('');
  // Поле «Цена за 1 ед.»: режим ppu=true → Итого пересчитывается от объёма.
  const [lotCheck, setLotCheck] = useState({ key: '', text: '' });
  const [sellPpuIn, setSellPpuIn] = useState('');
  const [sellPpuMode, setSellPpuMode] = useState(false);
  const [bidPpuIn, setBidPpuIn] = useState('');
  const [bidPpuMode, setBidPpuMode] = useState(false);
  const [fillingIds, setFillingIds] = useState(new Set());
  const sentinelRef = useRef(null);
  const CANCEL_FEE_GOLD = 3000;

  const hasMarket = buildings.length > 0 || embedded;
  const pairInfo = PAIRS.find((p) => p.id === pair);

  const ordersLenRef = useRef(0);
  ordersLenRef.current = orders.length;
  const pairGenRef = useRef(0);

  const loadOrders = useCallback(async (append = false, offset = 0, silent = false, refresh = false) => {
    if (!hasMarket) return;
    const gen = pairGenRef.current;
    if (!append && !silent) setOrdersLoading(true);
    try {
      const limit = (silent || refresh) ? Math.max(PAGE_SIZE, ordersLenRef.current) : PAGE_SIZE;
      const data = await getMarketOrders(telegramId, pair, { sortBy, sortDir, limit, offset });
      if (pairGenRef.current !== gen) return;
      const fresh = data.orders || [];
      if (append) {
        setOrders(prev => [...prev, ...fresh]);
      } else {
        setOrders(fresh);
      }
      setMyOrders(data.myOrders || []);
      setBuyOrders(data.buyOrders || []);
      setMyOrdersTotal(data.myOrdersTotal || 0);
      setStats(data.stats || {});
      setHasMore(data.hasMore || false);
      if (data.commissionRate != null) setCommissionRate(data.commissionRate);
      if (data.tradeVolumePct != null) setTradeVolumePct(data.tradeVolumePct);
      if (data.marketLevel != null) setMarketLevel(data.marketLevel);
      if (data.goldListFee != null) setGoldListFee(data.goldListFee);
    } catch (e) {
      if (pairGenRef.current !== gen) return;
      if (!silent) {
        console.error('[market] loadOrders error', e);
        setError(e.message || 'Failed to load orders');
      }
    } finally {
      if (pairGenRef.current === gen && !silent) setOrdersLoading(false);
    }
  }, [telegramId, pair, sortBy, sortDir, hasMarket]);

  useEffect(() => { loadOrders(false, 0); }, [loadOrders]);

  // Сброс мультивыбора при смене пары/вкладки — id лотов меняются.
  useEffect(() => { setSelectedBuy(new Set()); }, [pair, viewTab]);

  useEffect(() => {
    if (!sentinelRef.current || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasMore && !loadingMore) {
          setLoadingMore(true);
          loadOrders(true, orders.length).finally(() => setLoadingMore(false));
        }
      },
      { rootMargin: '200px' }
    );
    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, orders.length, loadOrders]);

  useEffect(() => {
    if (!hasMarket) return;
    const iv = setInterval(() => loadOrders(false, 0, true), 15000);
    return () => clearInterval(iv);
  }, [hasMarket, loadOrders]);

  const pairStats = stats[pair] || { totalListed: 0, orderCount: 0, floorPrice: 0 };

  const isEggPair = pairInfo?.sell === 'eggs';
  const eggLevelLocked = isEggPair && marketLevel < EGG_MIN_MARKET_LEVEL;
  const eggLevelMsg = t('mktx.eggLevelMsg', { lvl: EGG_MIN_MARKET_LEVEL });
  const eggFloor = EGG_FLOOR[pair];
  const eggCeil = EGG_CEIL[pair];
  const lotStep = isEggPair ? EGG_MIN_LOT : 100;

  const sellBalance = useMemo(() => {
    if (!pairInfo) return 0;
    if (pairInfo.sell === 'eggs') return Math.floor(basiliskEggs || 0);
    return pairInfo.sell === 'gold' ? (resources?.gold || 0) : (resources?.[pairInfo.sell] || 0);
  }, [pairInfo, resources, basiliskEggs]);

  const pricePerUnit = useMemo(() => {
    const amt = Number(amount) || 0;
    const total = Number(totalPrice) || 0;
    return amt > 0 ? total / amt : 0;
  }, [amount, totalPrice]);

  const commPct = Math.round(commissionRate * 100 * 100) / 100;
  const sellerFee = useMemo(() => (Number(totalPrice) || 0) * commissionRate, [totalPrice, commissionRate]);
  const youReceive = useMemo(() => (Number(totalPrice) || 0) - sellerFee, [totalPrice, sellerFee]);

  // Buy order (bid) derived values.
  const bidPpu = useMemo(() => {
    const amt = Number(bidAmount) || 0;
    const total = Number(bidTotal) || 0;
    return amt > 0 ? total / amt : 0;
  }, [bidAmount, bidTotal]);
  const bidQuoteIsTon = pairInfo?.quote === 'ton';
  const bidQuoteBalance = bidQuoteIsTon ? (Number(tons) || 0) : (resources?.gold || 0);
  const bidEscrow = Number(bidTotal) || 0;

  useEffect(() => {
    if (sellPpuMode) setTotalPrice(calcTotalFromPpu(sellPpuIn, amount));
  }, [sellPpuMode, sellPpuIn, amount]);
  useEffect(() => {
    if (bidPpuMode) setBidTotal(calcTotalFromPpu(bidPpuIn, bidAmount));
  }, [bidPpuMode, bidPpuIn, bidAmount]);
  const resetPpuInputs = () => {
    setSellPpuIn(''); setSellPpuMode(false);
    setBidPpuIn(''); setBidPpuMode(false);
    setLotCheck({ key: '', text: '' });
  };

  const tradeVolumeBonus = tradeVolumePct / 100;
  const actualCost = useMemo(() => {
    const amt = Math.floor(Number(amount) || 0);
    return tradeVolumeBonus > 0 ? Math.ceil(amt / (1 + tradeVolumeBonus)) : amt;
  }, [amount, tradeVolumeBonus]);
  const savedAmount = Math.floor(Number(amount) || 0) - actualCost;

  const isSeverelyUnderpriced = useMemo(() => {
    if (!pricePerUnit || !pairStats.floorPrice || pairStats.floorPrice <= 0) return false;
    return pricePerUnit < pairStats.floorPrice * 0.5;
  }, [pricePerUnit, pairStats.floorPrice]);
  const [underpricedConfirmed, setUnderpricedConfirmed] = useState(false);

  // Сброс черновиков ордера при смене пары. Жалоба Дмитрия (2026-09-21):
  // «поставил 1000 еды за 1300 золото», а лот вышел ~360k еды по ~0 цене.
  // Причина: поля «Итого» (totalPrice/bidTotal) НЕ очищались при переключении
  // пары — крошечная сумма в TON из черновика gold_ton утекала на food_gold, а
  // объём брался кнопкой %/МАКС с баланса еды → цена/шт = total/amount ≈ 0.0000018.
  // Чистим все поля при любой смене пары, чтобы цена одной пары не применялась к другой.
  useEffect(() => {
    setAmount('');
    setTotalPrice('');
    setBidAmount('');
    setBidTotal('');
    resetPpuInputs();
    setUnderpricedConfirmed(false);
  }, [pair]);

  const setAmountPercent = (pct) => {
    const clamped = Math.max(0, Math.floor(Math.floor(sellBalance * pct / 100) / lotStep) * lotStep);
    setAmount(String(clamped));
  };

  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    setRefreshing(true);
    setError(null);
    pairGenRef.current++;
    try {
      if (onReload) onReload().catch(() => {});
      await loadOrders(false, 0, false, true);
    } catch (_) {}
    setRefreshing(false);
  };

  const handleCreate = async () => {
    if (eggLevelLocked) return setError(eggLevelMsg);
    const amt = Math.floor(Number(amount));
    // Цену считаем ровно так, как её отправим на сервер (та же 7-знач. точность),
    // чтобы валидация флора совпадала с реально выставляемой ценой.
    const ppu = +pricePerUnit.toFixed(7);
    const minLot = isEggPair ? EGG_MIN_LOT : 100;
    if (!amt || amt < minLot) return setError(isEggPair ? t('mktx.minEggs', { n: minLot }) : t('market.minUnits'));
    if (!ppu || ppu <= 0) return setError(t('market.enterPrice'));
    // Olegka 2026-08-29: ценовой коридор отпущен — фикс-флор золота убран, продавец
    // волен выставить лот по любой цене (>0). Флор яиц (P2P) оставлен как отдельный.
    if (eggFloor && ppu < eggFloor) {
      return setError(t('mktx.eggFloorErr', { floor: eggFloor, quote: pairInfo?.quoteName }));
    }
    if (eggCeil && ppu > eggCeil) {
      return setError(t('mktx.eggCeilErr', { max: eggCeil, quote: pairInfo?.quoteName, defaultValue: `Потолок цены яиц: максимум ${eggCeil} ${pairInfo?.quoteName} за яйцо` }));
    }
    if (isSeverelyUnderpriced && !underpricedConfirmed) {
      setUnderpricedConfirmed(true);
      return;
    }
    const checkKey = `sell|${pair}|${amt}|${ppu}`;
    if (lotCheck.key !== checkKey) {
      setError(null);
      setLotCheck({ key: checkKey, text: lotCheckText({ bid: false, amt, total: +(amt * ppu).toFixed(7), ppu, res: pairInfo?.sellName || '', quote: quoteLabel }) });
      return;
    }
    setLotCheck({ key: '', text: '' });
    setError(null);
    setUnderpricedConfirmed(false);
    setLoading(true);
    try {
      await createMarketOrder(telegramId, pair, amt, ppu);
      setAmount('');
      setTotalPrice('');
      resetPpuInputs();
      setShowCreateModal(false);
      await loadOrders(false, 0);
      if (onReload) onReload();
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const [buySuccess, setBuySuccess] = useState(null);

  const handleCreateBid = async () => {
    // Покупка (ордер на покупку) яиц разрешена при любом уровне Рынка (Oleg 2026-08-18).
    const amt = Math.floor(Number(bidAmount));
    const total = Number(bidTotal) || 0;
    const minLot = isEggPair ? EGG_MIN_LOT : 100;
    if (!amt || amt < minLot) return setError(isEggPair ? t('mktx.minEggs', { n: minLot }) : t('market.minUnits'));
    if (!total || total <= 0) return setError(t('market.enterPrice'));
    if (total > bidQuoteBalance) return setError(t('market.bidNotEnough') || 'Not enough balance to place the bid');
    const ppu = +(total / amt).toFixed(7);
    if (!ppu || ppu <= 0) return setError(t('market.enterPrice'));
    // Olegka 2026-08-29: коридор отпущен — фикс-флор золота убран и на заявке-покупке.
    if (eggFloor && ppu < eggFloor) {
      return setError(t('mktx.eggFloorErr', { floor: eggFloor, quote: pairInfo?.quoteName }));
    }
    if (eggCeil && ppu > eggCeil) {
      return setError(t('mktx.eggCeilErr', { max: eggCeil, quote: pairInfo?.quoteName, defaultValue: `Потолок цены яиц: максимум ${eggCeil} ${pairInfo?.quoteName} за яйцо` }));
    }
    const checkKey = `bid|${pair}|${amt}|${ppu}`;
    if (lotCheck.key !== checkKey) {
      setError(null);
      setLotCheck({ key: checkKey, text: lotCheckText({ bid: true, amt, total: +(amt * ppu).toFixed(7), ppu, res: pairInfo?.sellName || '', quote: quoteLabel }) });
      return;
    }
    setLotCheck({ key: '', text: '' });
    setError(null);
    setLoading(true);
    try {
      await createBuyMarketOrder(telegramId, pair, amt, ppu);
      setBidAmount('');
      setBidTotal('');
      resetPpuInputs();
      setShowBidModal(false);
      await loadOrders(false, 0);
      if (onReload) onReload();
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const handleFillBid = async (order, sendAmount) => {
    if (eggLevelLocked) return setError(eggLevelMsg);
    if (fillingIds.has(order.id)) return;
    setFillingIds(prev => new Set(prev).add(order.id));
    setError(null);
    setBuySuccess(null);
    try {
      await fillBuyMarketOrder(telegramId, order.id, sendAmount);
      setBuySuccess(t('market.bidFilled') || '✅');
      setTimeout(() => setBuySuccess(null), 2500);
      await loadOrders(false, 0, true);
      if (onReload) onReload().catch(() => {});
    } catch (e) {
      if (e?.message) setError(e.message);
      loadOrders(false, 0, true);
      if (onReload) onReload().catch(() => {});
    } finally {
      setFillingIds(prev => { const s = new Set(prev); s.delete(order.id); return s; });
    }
  };

  const handleBuy = async (orderId) => {
    // Покупка яиц из ордера разрешена при любом уровне Рынка (Oleg 2026-08-18).
    if (buyingIds.has(orderId)) return;
    setBuyingIds(prev => new Set(prev).add(orderId));
    setError(null);
    setBuySuccess(null);
    try {
      await buyMarketOrder(telegramId, orderId);
      setOrders(prev => prev.filter(o => o.id !== orderId));
      setBuySuccess(t('market.buySuccess') || '✅');
      setTimeout(() => setBuySuccess(null), 2500);
      loadOrders(false, 0, true);
      if (onReload) onReload().catch(() => {});
    } catch (e) {
      const msg = e?.message || '';
      // 2026-05-24: stale-state cleanup. Whatever the failure reason
      // (already taken, not enough GRAM/gold, warehouse full, network),
      // always refresh both orders list and player wallet so the user
      // sees the current truth instead of a confusing snapshot.
      const isStale = /not found|already (filled|bought|taken)|already bought by/i.test(msg);
      if (isStale) {
        setOrders(prev => prev.filter(o => o.id !== orderId));
      }
      loadOrders(false, 0, true);
      if (onReload) onReload().catch(() => {});
      if (msg) setError(msg);
    } finally {
      setBuyingIds(prev => { const s = new Set(prev); s.delete(orderId); return s; });
    }
  };

  const toggleSelectBuy = (id) => setSelectedBuy((prev) => {
    const s = new Set(prev);
    if (s.has(id)) s.delete(id); else s.add(id);
    return s;
  });

  // Массовая покупка выбранных лотов: по очереди дёргаем обычный buy.
  const handleBatchBuy = async () => {
    const ids = Array.from(selectedBuy);
    if (ids.length === 0) return;
    setBatchBuy(null); setBatchBusy(true); setError(null); setBuySuccess(null);
    let ok = 0, fail = 0;
    for (const id of ids) {
      try {
        await buyMarketOrder(telegramId, id);
        setOrders(prev => prev.filter(o => o.id !== id));
        ok++;
      } catch (_) { fail++; }
    }
    setBatchBusy(false);
    setSelectedBuy(new Set());
    setBuySuccess(fail === 0 ? `✅ ${ok}` : `✅ ${ok} / ❌ ${fail}`);
    setTimeout(() => setBuySuccess(null), 2500);
    loadOrders(false, 0, true);
    if (onReload) onReload().catch(() => {});
  };

  const handleCancel = async (orderId, payCurrency = 'ton') => {
    setError(null);
    setLoading(true);
    try {
      await cancelMarketOrder(telegramId, orderId, payCurrency);
      await loadOrders(false, 0);
      if (onReload) onReload().catch(() => {});
    } catch (e) {
      setError(e.message);
      // 2026-05-24: even on error refresh both orders and wallet so the
      // user can see whether the cancellation actually went through.
      // (Network glitch can hide a successful cancel; this exposes it.)
      loadOrders(false, 0, true).catch(() => {});
      if (onReload) onReload().catch(() => {});
    } finally {
      setLoading(false);
    }
  };

  const changePair = (id) => {
    pairGenRef.current++;
    setPair(id);
    setOrders([]);
    // 2026-05-24: do NOT reset myOrders/myOrdersTotal on pair change.
    // Server now returns *all* my orders (across all pairs), so keeping the
    // previous snapshot here means the "My (N)" badge stays accurate during
    // the brief reload — and switching to "Мои" tab right after browsing
    // another pair shows the list immediately, instead of an empty card.
    // The next loadOrders() call refreshes myOrders with up-to-date data.
    setOrdersLoading(true);
    setError(null);
    setBuySuccess(null);
    setBuyingIds(new Set());
  };

  const changeSortBy = (val) => {
    pairGenRef.current++;
    setSortBy(val);
    setShowSortMenu(false);
  };

  const toggleSortDir = () => {
    pairGenRef.current++;
    setSortDir((d) => d === 'asc' ? 'desc' : 'asc');
  };

  if (!hasMarket) {
    return (
      <BuildPanel
        type={type} config={config} buildings={buildings} slotInfo={slotInfo}
        tons={tons} resources={resources} allBuildings={allBuildings}
        availableWorkers={availableWorkers} onSetWorkers={onSetWorkers}
        onBuy={onBuy} onUpgrade={onUpgrade} onBoost={onBoost} onCancelUpgrade={onCancelUpgrade} onClose={onClose}
        onNavigateTo={onNavigateTo}
        inventory={inventory} itemConfig={itemConfig} onUseOptimalBoost={onUseOptimalBoost}
        speedupTimeSec={speedupTimeSec}
      />
    );
  }

  const building = buildings[0] || { icon: '📊', level: 1, type: 'market' };
  const visibleOrders = viewTab === 'yours'
    ? myOrders
    : viewTab === 'bids'
    // Задача Олега 2026-08-14: ордера на покупку — от более выгодного к менее
    // выгодному (для продавца выгодно = больше GRAM за единицу), лучшие вверху.
    ? [...buyOrders].sort((a, b) => (b.pricePerUnit - a.pricePerUnit) || (b.amount - a.amount))
    : orders;
  const quoteLabel = pairInfo?.quoteName || 'GRAM';

  // Мультивыбор доступен только для обычных лотов на продажу (вкладка «Все»,
  // не свои, не заявки). Считаем итог по выбранным.
  const canMultiBuy = viewTab === 'all';
  const selectedOrders = canMultiBuy
    ? visibleOrders.filter(o => selectedBuy.has(o.id) && !(o.own || o.playerId === telegramId) && o.side !== 'buy')
    : [];
  const batchTotal = selectedOrders.reduce((sum, o) => sum + (Number(o.amount) * Number(o.pricePerUnit)), 0);
  const batchQuoteIsTon = pairInfo?.quote === 'ton';

  const sortOptions = [
    { id: 'amount', label: pairInfo?.sellName || t('market.qty') },
    { id: 'value', label: t('market.price') },
    { id: 'ppu', label: `${t('market.price')}/${pairInfo?.sellName || t('market.qty')}` },
    { id: 'date', label: t('market.byDate') || 'По дате' },
  ];

  return (
    <div className={`market-panel ${embedded ? 'market-panel--embedded' : ''}`}>
      {!embedded && (
        <div className="mp-header">
          <span className="mp-header__icon"><GameIcon icon={building.icon || config.icon} size={36} /></span>
          <h3 className="mp-header__title">{tBuildingName('market', config, t)}</h3>
          <button className="mp-header__close" onClick={onClose}>✕</button>
        </div>
      )}

      <div className="mp-main-tabs">
        <button className={`mp-main-tab ${mainTab === 'trade' ? 'mp-main-tab--active' : ''}`} onClick={() => { setMainTab('trade'); setError(null); setBuySuccess(null); }}>{t('market.exchangeTab') || 'Биржа'}</button>
        {itemMarketEnabled && <button className={`mp-main-tab ${mainTab === 'items' ? 'mp-main-tab--active' : ''}`} onClick={() => { setMainTab('items'); setError(null); setBuySuccess(null); }}>{t('market.itemsTab')}</button>}
        <button className={`mp-main-tab ${mainTab === 'stats' ? 'mp-main-tab--active' : ''}`} onClick={() => { setMainTab('stats'); setError(null); setBuySuccess(null); }}>{t('market.statsTab')}</button>
        <button className={`mp-main-tab ${mainTab === 'history' ? 'mp-main-tab--active' : ''}`} onClick={() => { setMainTab('history'); setError(null); setBuySuccess(null); }}>{t('market.history')}</button>
        {!embedded && <button className={`mp-main-tab ${mainTab === 'building' ? 'mp-main-tab--active' : ''}`} onClick={() => { setMainTab('building'); setError(null); setBuySuccess(null); }}>{t('market.building')}</button>}
      </div>

      {/* Памятка про GRAM: рынок торгует и за GRAM (пара gold_ton, яйца). */}
      {mainTab !== 'building' && <TonDisclaimer compact />}

      {mainTab === 'building' && (
        <BuildPanel
          type={type} config={config} buildings={buildings} slotInfo={slotInfo}
          tons={tons} resources={resources} allBuildings={allBuildings}
          availableWorkers={availableWorkers} onSetWorkers={onSetWorkers}
          onBuy={onBuy} onUpgrade={onUpgrade} onBoost={onBoost} onCancelUpgrade={onCancelUpgrade} onClose={onClose}
          onNavigateTo={onNavigateTo}
          inventory={inventory} itemConfig={itemConfig} onUseOptimalBoost={onUseOptimalBoost}
          speedupTimeSec={speedupTimeSec}
        />
      )}

      {mainTab === 'trade' && (
        <div className="mp-trade">
          <div className="mp-pairs">
            {PAIRS.map((p) => (
              <button key={p.id} className={`mp-pair-btn ${pair === p.id ? 'mp-pair-btn--active' : ''}`} onClick={() => changePair(p.id)}>
                <span className="mp-pair-btn__icon"><GameIcon icon={p.sellIcon} size={16} /></span>
                <span className="mp-pair-btn__name">{p.sellName}</span>
              </button>
            ))}
          </div>

          <div className="mp-stats">
            {pairStats.mmPrice > 0 && (
              <div className="mp-stat" title={pairStats.mmBandMin > 0 ? `${fmtPpuView(pairStats.mmBandMin)} – ${fmtPpuView(pairStats.mmBandMax)}` : undefined}>
                <span className="mp-stat__label">{t('market.mmRate') || 'Курс ММ'}</span>
                <span className="mp-stat__value">{fmtPpuView(pairStats.mmPrice)}</span>
              </div>
            )}
            <div className="mp-stat">
              <span className="mp-stat__label">{t('market.orders')}</span>
              <span className="mp-stat__value">{fmtFull(pairStats.orderCount)}</span>
            </div>
            <div className="mp-stat">
              <span className="mp-stat__label">{t('market.placed')}</span>
              <span className="mp-stat__value" title={fmtFull(pairStats.totalListed)}>{fmtBig(pairStats.totalListed).short}</span>
            </div>
            <div className="mp-stat">
              <span className="mp-stat__label">{t('market.floorPrice')}</span>
              <span className="mp-stat__value">{pairStats.floorPrice > 0 ? fmtPpuView(pairStats.floorPrice) : '—'}</span>
            </div>
            <div className="mp-stat">
              <span className="mp-stat__label">{t('market.fee')}</span>
              <span className="mp-stat__value mp-stat__value--commission">{commPct}%</span>
            </div>
            {pairStats.minPrice > 0 && (
              <div className="mp-stat">
                <span className="mp-stat__label">{t('market.minPrice')}</span>
                <span className="mp-stat__value">{fmtPpuView(pairStats.minPrice)}</span>
              </div>
            )}
            {pairStats.maxPrice > 0 && (
              <div className="mp-stat">
                <span className="mp-stat__label">{t('market.maxPrice')}</span>
                <span className="mp-stat__value">{fmtPpuView(pairStats.maxPrice)}</span>
              </div>
            )}
          </div>

          {eggLevelLocked && (
            <div className="mp-egg-lock">🔒 {eggLevelMsg}. {t('mktx.yourMarketLvl', { lvl: marketLevel })}</div>
          )}

          <div className="mp-filter-bar">
            <div className="mp-view-tabs">
              <button className={`mp-view-tab ${viewTab === 'all' ? 'mp-view-tab--active' : ''}`} onClick={() => setViewTab('all')}>{t('market.all')}</button>
              <button className={`mp-view-tab ${viewTab === 'bids' ? 'mp-view-tab--active' : ''}`} onClick={() => setViewTab('bids')}>{t('market.bidsTab') || 'Ордеры'}{buyOrders.length > 0 && ` (${buyOrders.length})`}</button>
              <button className={`mp-view-tab ${viewTab === 'yours' ? 'mp-view-tab--active' : ''}`} onClick={() => setViewTab('yours')}>{t('market.myOrders')}{myOrdersTotal > 0 && ` (${myOrdersTotal})`}</button>
            </div>

            <div className="mp-sort-area">
              <div className="mp-sort-wrap">
                <button className="mp-sort-btn" onClick={() => setShowSortMenu(!showSortMenu)}>
                  {getSortLabel(sortBy, pairInfo, t)} ▾
                </button>
                {showSortMenu && (
                  <div className="mp-sort-dropdown">
                    {sortOptions.map((s) => (
                      <button key={s.id} className={`mp-sort-option ${sortBy === s.id ? 'mp-sort-option--active' : ''}`}
                        onClick={() => changeSortBy(s.id)}>
                        {s.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button className="mp-dir-btn" onClick={toggleSortDir} title={sortDir === 'asc' ? t('market.asc') : t('market.desc')}>
                {sortDir === 'asc' ? '▲' : '▼'}
              </button>
            </div>
          </div>

          <div className="mp-action-row">
            <button className="mp-bid-btn" onClick={() => { setError(null); setBidAmount(''); setBidTotal(''); resetPpuInputs(); setShowBidModal(true); }}>
              {t('market.createBid') || 'Ордер'}
            </button>
            <button className="mp-create-btn" onClick={() => { setError(null); setAmount(''); setTotalPrice(''); resetPpuInputs(); setUnderpricedConfirmed(false); setShowCreateModal(true); }}>
              {t('market.createOrder')}
            </button>
            <button className="mp-refresh-btn" onClick={handleRefresh} disabled={refreshing || loading} title={t('common.refresh') || 'Refresh'}>
              <span className={refreshing ? 'mp-refresh-spin' : ''}>🔄</span>
            </button>
          </div>

          {buySuccess && <div className="mp-success">{buySuccess}</div>}
          {error && <div className="mp-error">{error}</div>}

          <div className="mp-orders-grid">
            {ordersLoading && visibleOrders.length === 0 && (
              <div className="mp-empty">{t('common.loading') || '...'}</div>
            )}
            {!ordersLoading && visibleOrders.length === 0 && !loadingMore && (
              <div className="mp-empty">{t('market.noOrders')}</div>
            )}
            {visibleOrders.map((o) => {
              const orderPairInfo = PAIRS.find(p => p.id === o.pair) || pairInfo;
              const total = +(o.amount * o.pricePerUnit).toFixed(4);
              const isOwn = o.own || o.playerId === telegramId;
              const oQuote = orderPairInfo?.quote;
              const isBid = o.side === 'buy';

              // For a bid the viewer is a potential SELLER: they need the
              // resource, not the quote currency. sendable = how much they can
              // deliver right now (clamped to what the buyer still wants).
              const sellRes = orderPairInfo?.sell;
              const availToSell = sellRes === 'eggs'
                ? Math.floor(basiliskEggs || 0)
                : Math.floor(Number(resources?.[sellRes]) || 0);
              const sendable = isBid ? Math.min(o.amount, availToSell) : 0;
              const canFill = sendable >= 1;
              const canAfford = oQuote === 'ton'
                ? tons >= total
                : (resources?.gold || 0) >= total;

              const selectable = canMultiBuy && !isOwn && !isBid;
              const isChecked = selectable && selectedBuy.has(o.id);

              return (
                <div key={o.id} className={`mp-card ${isOwn ? 'mp-card--own' : ''} ${isBid ? 'mp-card--bid' : ''} ${isChecked ? 'mp-card--checked' : ''}`}>
                  {selectable && (
                    <label className="mp-card__check" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={isChecked} onChange={() => toggleSelectBuy(o.id)} />
                    </label>
                  )}
                  {isBid && <div className="mp-card__bid-badge">{t('market.bidBadge') || '📥 ЗАЯВКА'}</div>}
                  <div className="mp-card__res-row">
                    <span className="mp-card__res-label">{orderPairInfo?.sellName?.toUpperCase()}</span>
                  </div>
                  {(() => {
                    const amtP = fmtBig(o.amount);
                    const payP = oQuote === 'ton' ? { short: fmtFull(total, 4), full: '', abbr: false } : fmtBig(total);
                    return (
                      <>
                        <div className="mp-card__amount">
                          <div className="mp-card__amount-main">
                            <span className="mp-card__amount-icon"><GameIcon icon={orderPairInfo?.sellIcon} size={22} /></span>
                            <span className="mp-card__amount-val">{amtP.short}</span>
                          </div>
                          {amtP.abbr && <div className="mp-card__full">{amtP.full}</div>}
                        </div>
                        <div className="mp-card__price-row">
                          <span className="mp-card__price-label">{(isBid ? (t('market.bidPays') || 'ПЛАТИТ') : t('market.price')).toUpperCase()}</span>
                        </div>
                        <div className="mp-card__price">
                          <div className="mp-card__price-main">
                            <span className="mp-card__price-icon"><GameIcon icon={orderPairInfo?.quoteIcon} size={20} /></span>
                            <span className="mp-card__price-val">{payP.short}</span>
                          </div>
                          {payP.abbr && <div className="mp-card__full">{payP.full}</div>}
                        </div>
                        <div className="mp-card__ppu" title={`${fmtPpuView(o.pricePerUnit)} ${orderPairInfo?.quoteName}/${orderPairInfo?.sellName}`}>
                          <span className="mp-card__ppu-val">{fmtPpuView(o.pricePerUnit)}</span>
                          <GameIcon icon={orderPairInfo?.quoteIcon} size={18} />
                          <span className="mp-card__ppu-per">{_mpLang().startsWith('ru') || _mpLang() === 'uk' ? 'за 1' : 'per 1'}</span>
                          <GameIcon icon={orderPairInfo?.sellIcon} size={18} />
                        </div>
                      </>
                    );
                  })()}
                  {isOwn ? (
                    <button
                      className="mp-card__cancel-btn"
                      onClick={() => {
                        const isGoldTon = (o.pair || pair) === 'gold_ton';
                        // Bids are always free to cancel (escrow refunded).
                        if (!isBid && isGoldTon && String(telegramId) !== '<ADMIN_TG_ID>') {
                          setCancelChoice({ orderId: o.id });
                        } else {
                          handleCancel(o.id);
                        }
                      }}
                      disabled={loading}
                    >
                      {t('market.cancelOrder')}
                    </button>
                  ) : isBid ? (
                    <button
                      className={`mp-card__sell-btn ${canFill && !fillingIds.has(o.id) ? '' : 'mp-card__buy-btn--disabled'}`}
                      onClick={() => handleFillBid(o, sendable)}
                      disabled={!canFill || fillingIds.has(o.id)}
                      title={canFill ? '' : (t('market.bidNoResource') || 'Not enough resource to sell')}
                    >
                      {fillingIds.has(o.id) ? '⏳' : `${t('market.sellToBid') || 'Продать'}${canFill && sendable < o.amount ? ` ${fmtBig(sendable).short}` : ''}`}
                    </button>
                  ) : (
                    <button
                      className={`mp-card__buy-btn ${canAfford && !buyingIds.has(o.id) ? '' : 'mp-card__buy-btn--disabled'}`}
                      onClick={() => {
                        if (oQuote === 'ton' && String(telegramId) !== '<ADMIN_TG_ID>') {
                          setTonConfirm({
                            title: t('tonConfirm.buyTitle'),
                            desc: `${formatNumber(o.amount)} ${orderPairInfo?.sellName || ''}`,
                            cost: total,
                            action: () => handleBuy(o.id),
                          });
                        } else {
                          handleBuy(o.id);
                        }
                      }}
                      disabled={!canAfford || buyingIds.has(o.id)}
                    >
                      {buyingIds.has(o.id) ? '⏳' : t('market.buyOrder')}
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {viewTab === 'all' && hasMore && (
            <div ref={sentinelRef} className="mp-load-more">
              {loadingMore ? t('common.loading') : ''}
            </div>
          )}

          {selectedOrders.length > 0 && (
            <div className="mp-batchbar">
              <div className="mp-batchbar__info">
                <span className="mp-batchbar__count">{t('market.selectedN', { defaultValue: `Выбрано: ${selectedOrders.length}`, n: selectedOrders.length })}</span>
                <span className="mp-batchbar__total">
                  <GameIcon icon={pairInfo?.quoteIcon} size={14} /> {batchQuoteIsTon ? batchTotal.toFixed(4) : formatNumber(Math.floor(batchTotal))}
                </span>
              </div>
              <div className="mp-batchbar__actions">
                <button className="mp-batchbar__clear" onClick={() => setSelectedBuy(new Set())} disabled={batchBusy}>✕</button>
                <button
                  className="mp-card__buy-btn"
                  disabled={batchBusy}
                  onClick={() => {
                    if (batchQuoteIsTon && String(telegramId) !== '<ADMIN_TG_ID>') {
                      setBatchBuy({
                        title: t('tonConfirm.buyTitle'),
                        desc: t('market.selectedN', { defaultValue: `Выбрано: ${selectedOrders.length}`, n: selectedOrders.length }),
                        cost: +batchTotal.toFixed(4),
                      });
                    } else {
                      handleBatchBuy();
                    }
                  }}
                >
                  {batchBusy ? '⏳' : t('market.buySelected', { defaultValue: 'Купить выбранное' })}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {mainTab === 'stats' && (
        <MarketStatsTab PAIRS={PAIRS} />
      )}

      {mainTab === 'history' && (
        <MarketHistory telegramId={telegramId} PAIRS={PAIRS} />
      )}

      {mainTab === 'items' && itemMarketEnabled && (
        <ItemMarketPanel
          telegramId={telegramId}
          tons={tons}
          gold={resources?.gold || 0}
          itemConfig={itemConfig}
          artifactsEnabled={artifactsEnabled}
          onReload={onReload}
        />
      )}

      {showCreateModal && (
        <div className="mp-modal-overlay" onClick={() => { setShowCreateModal(false); setUnderpricedConfirmed(false); }}>
          <div className="mp-modal" onClick={(e) => e.stopPropagation()}>
            <div className="mp-modal__header">
              <h4 className="mp-modal__title">{t('market.createTitle')}</h4>
              <button className="mp-modal__close" onClick={() => { setShowCreateModal(false); setUnderpricedConfirmed(false); }}>✕</button>
            </div>

            <div className="mp-modal__pair-info">
              <GameIcon icon={pairInfo?.sellIcon} size={16} /> {pairInfo?.sellName} → <GameIcon icon={pairInfo?.quoteIcon} size={16} /> {quoteLabel}
            </div>

            {eggFloor && (
              <div className="mp-modal__hint-note">🔒 {t('mktx.eggFloorNote', { floor: eggFloor, quote: quoteLabel })}</div>
            )}

            <div className="mp-modal__field">
              <div className="mp-modal__field-header">
                <span className="mp-modal__field-label">{t('market.qty')} {pairInfo?.sellName}</span>
                <span className="mp-modal__field-hint">{isEggPair ? t('mktx.minShort', { n: EGG_MIN_LOT }) : t('market.min100')}</span>
              </div>
              <input
                type="text"
                inputMode="numeric"
                className="mp-modal__input"
                placeholder={t('market.enterQty')}
                value={amount}
                onChange={(e) => setAmount(cleanInt(e.target.value))}
                onFocus={(e) => setTimeout(() => e.target.scrollIntoView({ behavior: 'smooth', block: 'center' }), 300)}
                min={100}
              />
              <div className="mp-modal__pct-row">
                {[25, 50, 75].map((pct) => (
                  <button key={pct} className="mp-modal__pct-btn" onClick={() => setAmountPercent(pct)}>{pct}%</button>
                ))}
                <button className="mp-modal__pct-btn mp-modal__pct-btn--max" onClick={() => setAmountPercent(100)}>{t('common.max').toUpperCase()}</button>
              </div>
              <div className="mp-modal__available">
                {t('market.available')} {formatNumber(Math.floor(sellBalance))} <GameIcon icon={pairInfo?.sellIcon} size={14} />
              </div>
            </div>

            <div className="mp-modal__field">
              <div className="mp-modal__field-header">
                <span className="mp-modal__field-label">{t('market.priceFor1')} ({quoteLabel})</span>
              </div>
              <input
                type="text"
                inputMode="decimal"
                className="mp-modal__input"
                placeholder={`${t('market.priceFor1')} (${quoteLabel})`}
                value={sellPpuMode ? sellPpuIn : (pricePerUnit > 0 ? formatPpu(pricePerUnit) : '')}
                onChange={(e) => { setSellPpuMode(true); setSellPpuIn(cleanDec(e.target.value, sellPpuIn || '')); }}
                onFocus={(e) => setTimeout(() => e.target.scrollIntoView({ behavior: 'smooth', block: 'center' }), 300)}
                min={0}
                step="any"
              />
            </div>

            <div className="mp-modal__field">
              <div className="mp-modal__field-header">
                <span className="mp-modal__field-label">{t('market.totalIn')} ({quoteLabel})</span>
              </div>
              <input
                type="text"
                inputMode="decimal"
                className="mp-modal__input"
                placeholder={`${t('market.totalInPlaceholder')} ${quoteLabel}`}
                value={totalPrice}
                onChange={(e) => { setSellPpuMode(false); setTotalPrice(cleanDec(e.target.value, totalPrice)); }}
                onFocus={(e) => setTimeout(() => e.target.scrollIntoView({ behavior: 'smooth', block: 'center' }), 300)}
                min={0}
                step="any"
              />
            </div>

            <div className="mp-modal__summary">
              <div className="mp-modal__summary-row">
                <span>{t('market.sellerFee')} ({commPct}%)</span>
                <span>{sellerFee > 0 ? (pairInfo?.quote === 'ton' ? sellerFee.toFixed(4) : formatNumber(Math.floor(sellerFee))) : '—'}</span>
              </div>
              
              {pair === 'gold_ton' && goldListFee > 0 && (
                <div className="mp-modal__summary-row" data-gold-fee="1">
                  <span>{t('market.goldListFee')}</span>
                  <span style={{ color: '#ffd46a', fontWeight: 800 }}>{goldListFee} GRAM</span>
                </div>
              )}
              <div className="mp-modal__summary-row mp-modal__summary-row--highlight">
                <span>{t('market.youGet')}</span>
                <span>{youReceive > 0 ? (pairInfo?.quote === 'ton' ? youReceive.toFixed(4) : formatNumber(Math.floor(youReceive))) : '—'}</span>
              </div>
            </div>

            {isSeverelyUnderpriced && (
              <div className="mp-warning">
                ⚠️ {t('market.underpricedWarning', { floor: fmtPpuView(pairStats.floorPrice), ppu: fmtPpuView(pricePerUnit) })}
              </div>
            )}

            {error && <div className="mp-error">{error}</div>}

            {lotCheck.key.startsWith('sell|') && <div className="mp-error">⚠️ {lotCheck.text}</div>}
            <button className="mp-modal__submit" onClick={handleCreate} disabled={loading}>
              {underpricedConfirmed ? t('market.confirmUnderpriced') : t('market.createTitle')}
            </button>
          </div>
        </div>
      )}

      {showBidModal && (
        <div className="mp-modal-overlay" onClick={() => setShowBidModal(false)}>
          <div className="mp-modal" onClick={(e) => e.stopPropagation()}>
            <div className="mp-modal__header">
              <h4 className="mp-modal__title">{t('market.bidTitle') || 'Ордер на покупку'}</h4>
              <button className="mp-modal__close" onClick={() => setShowBidModal(false)}>✕</button>
            </div>

            <div className="mp-modal__pair-info">
              <GameIcon icon={pairInfo?.quoteIcon} size={16} /> {quoteLabel} → <GameIcon icon={pairInfo?.sellIcon} size={16} /> {pairInfo?.sellName}
            </div>

            {eggFloor && (
              <div className="mp-modal__hint-note">🔒 {t('mktx.eggFloorNote', { floor: eggFloor, quote: quoteLabel })}</div>
            )}

            <div className="mp-modal__field">
              <div className="mp-modal__field-header">
                <span className="mp-modal__field-label">{t('market.bidWantQty') || 'Хочу купить'} {pairInfo?.sellName}</span>
                <span className="mp-modal__field-hint">{t('market.min100')}</span>
              </div>
              <input
                type="text"
                inputMode="numeric"
                className="mp-modal__input"
                placeholder={t('market.enterQty')}
                value={bidAmount}
                onChange={(e) => setBidAmount(cleanInt(e.target.value))}
                onFocus={(e) => setTimeout(() => e.target.scrollIntoView({ behavior: 'smooth', block: 'center' }), 300)}
                min={100}
              />
            </div>

            <div className="mp-modal__field">
              <div className="mp-modal__field-header">
                <span className="mp-modal__field-label">{t('market.priceFor1')} ({quoteLabel})</span>
              </div>
              <input
                type="text"
                inputMode="decimal"
                className="mp-modal__input"
                placeholder={`${t('market.priceFor1')} (${quoteLabel})`}
                value={bidPpuMode ? bidPpuIn : (bidPpu > 0 ? formatPpu(bidPpu) : '')}
                onChange={(e) => { setBidPpuMode(true); setBidPpuIn(cleanDec(e.target.value, bidPpuIn || '')); }}
                onFocus={(e) => setTimeout(() => e.target.scrollIntoView({ behavior: 'smooth', block: 'center' }), 300)}
                min={0}
                step="any"
              />
            </div>

            <div className="mp-modal__field">
              <div className="mp-modal__field-header">
                <span className="mp-modal__field-label">{t('market.bidPayTotal') || 'Готов заплатить'} ({quoteLabel})</span>
              </div>
              <input
                type="text"
                inputMode="decimal"
                className="mp-modal__input"
                placeholder={`${t('market.totalInPlaceholder')} ${quoteLabel}`}
                value={bidTotal}
                onChange={(e) => { setBidPpuMode(false); setBidTotal(cleanDec(e.target.value, bidTotal)); }}
                onFocus={(e) => setTimeout(() => e.target.scrollIntoView({ behavior: 'smooth', block: 'center' }), 300)}
                min={0}
                step="any"
              />
              <div className="mp-modal__available">
                {t('market.available')} {bidQuoteIsTon ? (Number(tons) || 0).toFixed(4) : formatNumber(Math.floor(bidQuoteBalance))} <GameIcon icon={pairInfo?.quoteIcon} size={14} />
              </div>
            </div>

            <div className="mp-modal__summary">
              <div className="mp-modal__summary-row mp-modal__summary-row--highlight">
                <span>{t('market.bidEscrowLabel') || 'Заморозим'}</span>
                <span>{bidEscrow > 0 ? (bidQuoteIsTon ? bidEscrow.toFixed(4) : formatNumber(Math.floor(bidEscrow))) : '—'} {quoteLabel}</span>
              </div>
            </div>

            <div className="mp-modal__hint-note">
              {t('market.bidHint') || 'Оплата замораживается. Когда продавцы выполнят ордер — вы получите ресурс. Ордер можно отменить в любой момент (возврат остатка).'}
            </div>

            {error && <div className="mp-error">{error}</div>}

            {lotCheck.key.startsWith('bid|') && <div className="mp-error">⚠️ {lotCheck.text}</div>}
            <button className="mp-modal__submit" onClick={handleCreateBid} disabled={loading}>
              {t('market.bidTitle') || 'Создать ордер'}
            </button>
          </div>
        </div>
      )}

      {tonConfirm && (
        <TonConfirmDialog
          title={tonConfirm.title}
          description={tonConfirm.desc}
          tonCost={tonConfirm.cost}
          currentTons={Number(tons) || 0}
          onConfirm={() => { tonConfirm.action(); setTonConfirm(null); }}
          onCancel={() => setTonConfirm(null)}
        />
      )}

      {batchBuy && (
        <TonConfirmDialog
          title={batchBuy.title}
          description={batchBuy.desc}
          tonCost={batchBuy.cost}
          currentTons={Number(tons) || 0}
          onConfirm={() => { setBatchBuy(null); handleBatchBuy(); }}
          onCancel={() => setBatchBuy(null)}
        />
      )}

      {cancelChoice && (() => {
        const goldNow = Math.floor(Number(resources?.gold) || 0);
        const tonsNow = Number(tons) || 0;
        const canPayTon = tonsNow >= 0.1;
        const canPayGold = goldNow >= CANCEL_FEE_GOLD;
        return (
          <div className="ton-confirm-overlay" onClick={() => setCancelChoice(null)}>
            <div className="ton-confirm" onClick={e => e.stopPropagation()}>
              <div className="ton-confirm__title">{t('market.cancelOrder')}</div>
              <div className="ton-confirm__desc">{t('market.cancelChoiceDesc')}</div>

              <div className="mp-cancel-choice">
                <button
                  type="button"
                  className={`mp-cancel-choice__btn${canPayTon ? '' : ' mp-cancel-choice__btn--disabled'}`}
                  onClick={() => {
                    if (!canPayTon) return;
                    handleCancel(cancelChoice.orderId, 'ton');
                    setCancelChoice(null);
                  }}
                  disabled={!canPayTon}
                >
                  <div className="mp-cancel-choice__label">{t('market.payTon')}</div>
                  <div className="mp-cancel-choice__cost">
                    <UiIcon id="currency_ton" size={18} />
                    <span>0.1 GRAM</span>
                  </div>
                  <div className={`mp-cancel-choice__balance${canPayTon ? '' : ' mp-cancel-choice__balance--lack'}`}>
                    {tonsNow.toFixed(2)} GRAM
                  </div>
                </button>

                <button
                  type="button"
                  className={`mp-cancel-choice__btn${canPayGold ? '' : ' mp-cancel-choice__btn--disabled'}`}
                  onClick={() => {
                    if (!canPayGold) return;
                    handleCancel(cancelChoice.orderId, 'gold');
                    setCancelChoice(null);
                  }}
                  disabled={!canPayGold}
                >
                  <div className="mp-cancel-choice__label">{t('market.payGold')}</div>
                  <div className="mp-cancel-choice__cost">
                    <GameIcon icon="gold" size={18} />
                    <span>{formatNumber(CANCEL_FEE_GOLD)}</span>
                  </div>
                  <div className={`mp-cancel-choice__balance${canPayGold ? '' : ' mp-cancel-choice__balance--lack'}`}>
                    {formatNumber(goldNow)}
                  </div>
                </button>
              </div>

              <div className="ton-confirm__buttons">
                <button className="ton-confirm__btn ton-confirm__btn--cancel" onClick={() => setCancelChoice(null)}>
                  {t('tonConfirm.cancel')}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
