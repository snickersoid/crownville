import { useState, useEffect, useCallback, useRef, useId } from 'react';
import { getMarketChart } from '../api';
import { useT } from '../i18n/index.jsx';
import { formatNumber } from '../utils';
import GameIcon from './GameIcon';

const PERIODS = [
  { id: '10m', label: '10m' },
  { id: '1h', label: '1h' },
  { id: '24h', label: '24h' },
];

function fmtPrice(v) {
  if (!v || v === 0) return '0';
  if (v >= 1000) return formatNumber(Math.round(v));
  if (v >= 1) return v.toFixed(2).replace(/\.?0+$/, '');
  const decimals = v >= 0.01 ? 4 : v >= 0.0001 ? 6 : 7;
  return v.toFixed(decimals).replace(/0+$/, '').replace(/\.$/, '');
}

function fmtTime(ts) {
  const d = new Date(ts * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

let miniLineCounter = 0;

function MiniLine({ points, width = 280, height = 80, color = '#c9952c' }) {
  const stableId = useRef(`mcf-${++miniLineCounter}`).current;

  if (!points || points.length === 0) {
    return <div className="mc-no-data">---</div>;
  }

  const vals = points.length === 1 ? [points[0].avg, points[0].avg] : points.map(p => p.avg);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const range = max - min || 1;
  const pad = 4;
  const w = width - pad * 2;
  const h = height - pad * 2;

  const pts = vals.map((v, i) => {
    const x = pad + (i / (vals.length - 1)) * w;
    const y = pad + h - ((v - min) / range) * h;
    return `${x},${y}`;
  });

  const isUp = vals[vals.length - 1] >= vals[0];
  const lineColor = isUp ? '#26a69a' : '#ef5350';
  const fillId = stableId;

  const lastPt = pts[pts.length - 1].split(',');
  const firstPt = pts[0].split(',');

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="mc-svg" preserveAspectRatio="xMidYMid meet">
      <defs>
        <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={lineColor} stopOpacity="0.25" />
          <stop offset="100%" stopColor={lineColor} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <polygon
        points={`${firstPt[0]},${height} ${pts.join(' ')} ${lastPt[0]},${height}`}
        fill={`url(#${fillId})`}
      />
      <polyline
        points={pts.join(' ')}
        fill="none"
        stroke={lineColor}
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={lastPt[0]} cy={lastPt[1]} r="3" fill={lineColor} />
    </svg>
  );
}

function PriceChange({ points }) {
  if (!points || points.length < 2) return null;
  const first = points[0].avg;
  const last = points[points.length - 1].avg;
  if (first === 0) return null;
  const pct = ((last - first) / first) * 100;
  const isUp = pct >= 0;
  return (
    <span className={`mc-change ${isUp ? 'mc-change--up' : 'mc-change--down'}`}>
      {isUp ? '+' : ''}{pct.toFixed(1)}%
    </span>
  );
}

export function SingleChart({ pair, pairMeta }) {
  const { t } = useT();
  const [period, setPeriod] = useState('10m');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await getMarketChart(pair, period)); }
    catch { setData(null); }
    setLoading(false);
  }, [pair, period]);

  useEffect(() => { load(); }, [load]);

  const meta = pairMeta || {};
  const points = data?.points || [];
  const lastPrice = points.length ? points[points.length - 1].avg : null;

  return (
    <div className="mc-single">
      <div className="mc-header">
        <div className="mc-header__left">
          <span className="mc-title">{meta.sellName || pair}</span>
          {lastPrice != null && <span className="mc-last-price">{fmtPrice(lastPrice)}</span>}
          <PriceChange points={points} />
        </div>
        <div className="mc-periods">
          {PERIODS.map(p => (
            <button key={p.id} className={`mc-period-btn ${period === p.id ? 'mc-period-btn--active' : ''}`} onClick={() => setPeriod(p.id)}>
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="mc-loading">{t('common.loading')}</div>
      ) : points.length === 0 ? (
        <div className="mc-empty">{t('market.noChartData')}</div>
      ) : (
        <MiniLine points={points} width={320} height={120} />
      )}

      {data?.trades?.length > 0 && (
        <div className="mc-trades">
          <div className="mc-trades__header">
            <span>{t('market.price')}</span>
            <span>{t('market.qty')}</span>
            <span>{t('market.totalPrice')}</span>
          </div>
          {data.trades.slice(-5).reverse().map((tr, i) => (
            <div key={i} className="mc-trade-row">
              <span className="mc-trade-row__price">{fmtPrice(tr.price)}</span>
              <span className="mc-trade-row__amount">{formatNumber(tr.amount)}</span>
              <span className="mc-trade-row__total">{fmtPrice(tr.total)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function AllChartsOverview({ PAIRS }) {
  const { t } = useT();
  const [period, setPeriod] = useState('10m');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await getMarketChart(null, period)); }
    catch { setData(null); }
    setLoading(false);
  }, [period]);

  useEffect(() => { load(); }, [load]);

  const allPoints = data?.allPoints || {};

  return (
    <div className="mc-overview">
      <div className="mc-header">
        <span className="mc-title">{t('market.priceChart')}</span>
        <div className="mc-periods">
          {PERIODS.map(p => (
            <button key={p.id} className={`mc-period-btn ${period === p.id ? 'mc-period-btn--active' : ''}`} onClick={() => setPeriod(p.id)}>
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="mc-loading">{t('common.loading')}</div>
      ) : (
        <div className="mc-overview-grid">
          {PAIRS.map(p => {
            const pts = allPoints[p.id] || [];
            const lastPrice = pts.length ? pts[pts.length - 1].avg : null;
            return (
              <div key={p.id} className="mc-overview-card">
                <div className="mc-overview-card__head">
                  <GameIcon icon={p.sellIcon} size={14} />
                  <span className="mc-overview-card__name">{p.sellName}</span>
                  {lastPrice != null && <span className="mc-overview-card__price">{fmtPrice(lastPrice)}</span>}
                  <PriceChange points={pts} />
                </div>
                <MiniLine points={pts} width={160} height={50} />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
