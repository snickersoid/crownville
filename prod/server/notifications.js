import sharp from 'sharp';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import db from './db.js';
import { tt } from './_ticktimer.js';
import { getWalletBalance, getAddressBalance } from './wallet.js';
import { PACK_CONFIG } from './packs.js';
import { getSimFeed } from './mm-market-sim.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const STATS_BOT_TOKEN = process.env.STATS_BOT_TOKEN || '';
const STATS_CHAT_IDS = (process.env.STATS_CHAT_IDS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

const LINKS_FOOTER = [
  ``,
  `📢 <a href="https://t.me/hificrownville">Channel</a>  |  💬 <a href="https://t.me/chathificrownville">Chat</a>  |  🎮 <a href="https://t.me/Crownvillebot?start=ref_440961021">Play</a>`,
].join('\n');

const PROMO_FOOTER = `\n\n🎮 <a href="https://t.me/Crownvillebot?start=ref_440961021">Play</a>  |  💬 <a href="https://t.me/chathificrownville">Chat</a>`;

const EXTRA_BOTS = (process.env.EXTRA_STATS_BOTS || '')
  .split(';')
  .map(s => s.trim())
  .filter(Boolean)
  .map(entry => {
    const [token, ...chatParts] = entry.split('|');
    const chats = chatParts.join('|').split(',').map(c => c.trim()).filter(Boolean);
    return { token, chats };
  })
  .filter(b => b.token && b.chats.length > 0);

const BG_PATH = join(__dirname, 'assets', 'notify-bg.png');
let bgBuffer = null;
try { bgBuffer = readFileSync(BG_PATH); } catch { console.warn('[notify] No background image at', BG_PATH); }

const STATS_BG_PATH = join(__dirname, 'assets', 'stats-bg.png');
let statsBgBuffer = null;
try { statsBgBuffer = readFileSync(STATS_BG_PATH); } catch { console.warn('[notify] No stats background at', STATS_BG_PATH); }

// ═══════════════════════════════════════════════════
// Persistence helpers
// ═══════════════════════════════════════════════════

function _loadPrevTonMinted() {
  const val = db.getSetting('prevTonMinted');
  return typeof val === 'number' ? val : null;
}
function _savePrevTonMinted(v) {
  db.setSetting('prevTonMinted', v);
}

function _loadPrevMarketStats() {
  return db.getSetting('prevMarketStats') || null;
}
function _savePrevMarketStats(v) {
  db.setSetting('prevMarketStats', v);
}

// ═══════════════════════════════════════════════════
// Pack / formatting helpers
// ═══════════════════════════════════════════════════

const PACK_EMOJI = {
  starter: '🏰', village: '🏘️', kingdom: '👑', empire: '🏛️', dynasty: '🌟',
  seed: '🌱', sprout: '🌿', harvest: '🌾', bloom: '🌸', cornucopia: '🎁',
  skirmish: '⚔️', raid: '🗡️', siege: '🔥', conquest: '🛡️', fortress_pack: '🏯',
};

function getPackEmoji(packId) {
  return PACK_EMOJI[packId] || '📦';
}
function getPackLabel(packId) {
  return PACK_CONFIG[packId]?.name || packId;
}
function getPackPrice(packId) {
  return PACK_CONFIG[packId]?.price || 0;
}

function maskName(name) {
  if (!name) return 'Anonymous';
  const chars = [...name];
  const len = chars.length;
  if (len <= 2) return chars[0] + '·';
  if (len <= 4) return chars.slice(0, 2).join('') + '·'.repeat(len - 2);
  if (len <= 7) return chars.slice(0, 3).join('') + '··' + chars[len - 1];
  return chars.slice(0, 4).join('') + '··' + chars.slice(-2).join('');
}

// Owner (@olegkotelegko) asked that his own deposit cards never expose his
// real handle — instead show a random masked-looking name each time.
const HIDDEN_DEPOSIT_HANDLES = new Set(['olegkotelegko', 'olegka', 'олегка', 'монтекристо']);
const RANDOM_DEPOSIT_NAMES = [
  'Alex', 'Maks', 'Igor', 'Denis', 'Roman', 'Sergey', 'Pavel', 'Andrey',
  'Nikita', 'Artem', 'Vlad', 'Dima', 'Kirill', 'Egor', 'Timur', 'Ruslan',
  'Ivan', 'Anton', 'Fedor', 'Gleb', 'Marat', 'Oskar', 'Damir', 'Yaroslav',
];

function normalizeHandle(name) {
  return String(name || '').trim().replace(/^@/, '').toLowerCase();
}

function isHiddenDepositHandle(name) {
  return HIDDEN_DEPOSIT_HANDLES.has(normalizeHandle(name));
}

function randomDepositName() {
  const base = RANDOM_DEPOSIT_NAMES[Math.floor(Math.random() * RANDOM_DEPOSIT_NAMES.length)];
  return maskName(base);
}

// Name shown on the public "Deposit" card. Owner's handle is swapped for a
// random masked name; everyone else is masked as usual.
function depositDisplayName(name) {
  return isHiddenDepositHandle(name) ? randomDepositName() : maskName(name);
}

function fmtNum(n) {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'K';
  return String(n);
}

// Compact price formatter. For tiny values (e.g. gold/TON ≈ 0.00000005) uses
// DEX-style zero-run subscript notation instead of collapsing to "0":
//   0.00000005 -> 0.0₇5   (7 zeros after the dot, then 5)
const SUB_DIGITS = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉' };
function toSubscript(n) {
  return String(n).split('').map(d => SUB_DIGITS[d] || d).join('');
}
function fmtMarketPrice(v) {
  const n = Number(v);
  if (!n || !Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1000) return fmtNum(Math.round(n));
  if (n >= 1) return String(+n.toFixed(4));
  if (n >= 0.0001) return String(+n.toFixed(6));
  // Very small — subscript zero-run notation, e.g. 0.00000005 -> 0.0₇5
  const exp = Math.floor(Math.log10(n));      // n=5e-8 -> exp=-8
  const zeros = -exp - 1;                       // zeros after the dot before first sig digit
  const mantissa = n / Math.pow(10, exp);       // in [1,10)
  const sig = (String(Math.round(mantissa * 100)).replace(/0+$/, '') || '1'); // up to 3 sig figs
  return `0.0${toSubscript(zeros)}${sig}`;
}

// Gold/TON floor is a per-1-gold price (~9e-7 TON), which fmtMarketPrice would
// render with confusing subscript notation (0.0₆9) that reads like a glitch.
// Everyone thinks of this rate per MILLION gold (~0.9 TON / 1M), so display it
// that way. Returns just the human number, e.g. "0.9" or "1.87".
function goldTonPer1M(v) {
  const per1m = Number(v) * 1_000_000;
  if (!per1m || !Number.isFinite(per1m) || per1m <= 0) return '0';
  return String(+per1m.toFixed(3));
}

// Per-pair price string for stats displays. Gold/TON is shown per 1M gold; all
// other pairs use the normal compact formatter.
function fmtPairPrice(pair, v) {
  return pair === 'gold_ton' ? `${goldTonPer1M(v)}/1M` : fmtMarketPrice(v);
}

function fmtTime() {
  return new Date().toLocaleString('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  }) + ' MSK';
}

// ═══════════════════════════════════════════════════
// Image generation
// ═══════════════════════════════════════════════════

async function generateImage(price, unit = 'GRAM') {
  if (!bgBuffer) return null;
  try {
    const meta = await sharp(bgBuffer).metadata();
    const w = meta.width || 1024;
    const h = meta.height || 576;

    const text = `${price} ${unit}`;
    const fontSize = Math.round(h * 0.14);
    const strokeW = Math.round(fontSize * 0.06);
    const y = Math.round(h * 0.82);

    const svg = `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <filter id="shadow" x="-10%" y="-10%" width="120%" height="120%">
          <feDropShadow dx="0" dy="4" stdDeviation="8" flood-color="#000" flood-opacity="0.7"/>
        </filter>
      </defs>
      <text x="${w / 2}" y="${y}"
        font-family="Arial, Helvetica, sans-serif"
        font-size="${fontSize}" font-weight="900"
        text-anchor="middle"
        fill="#FFD700"
        stroke="#1a0e00" stroke-width="${strokeW}"
        paint-order="stroke fill"
        filter="url(#shadow)"
      >${text}</text>
    </svg>`;

    return await sharp(bgBuffer)
      .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
      .png()
      .toBuffer();
  } catch (e) {
    console.error('[notify] Image generation failed:', e.message);
    return null;
  }
}

async function generateStatsImage(totalTon, deltaTon) {
  if (!statsBgBuffer) return null;
  try {
    const meta = await sharp(statsBgBuffer).metadata();
    const w = meta.width || 1024;
    const h = meta.height || 576;

    const mainSize = Math.round(h * 0.13);
    const subSize = Math.round(h * 0.065);
    const strokeMain = Math.round(mainSize * 0.05);
    const strokeSub = Math.round(subSize * 0.05);
    const mainY = Math.round(h * 0.48);
    const subY = Math.round(h * 0.60);

    const deltaStr = deltaTon > 0 ? `+${deltaTon} GRAM / hr` : '';

    const svg = `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <filter id="sh" x="-10%" y="-10%" width="120%" height="120%">
          <feDropShadow dx="0" dy="3" stdDeviation="6" flood-color="#000" flood-opacity="0.8"/>
        </filter>
      </defs>
      <text x="${w / 2}" y="${mainY}"
        font-family="Arial, Helvetica, sans-serif"
        font-size="${mainSize}" font-weight="900"
        text-anchor="middle"
        fill="#FFFFFF"
        stroke="#1a0e00" stroke-width="${strokeMain}"
        paint-order="stroke fill"
        filter="url(#sh)"
      >💰 ${totalTon} GRAM</text>
      ${deltaStr ? `<text x="${w / 2}" y="${subY}"
        font-family="Arial, Helvetica, sans-serif"
        font-size="${subSize}" font-weight="700"
        text-anchor="middle"
        fill="#7DF98C"
        stroke="#0a2e0a" stroke-width="${strokeSub}"
        paint-order="stroke fill"
        filter="url(#sh)"
      >${deltaStr}</text>` : ''}
    </svg>`;

    return await sharp(statsBgBuffer)
      .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
      .png()
      .toBuffer();
  } catch (e) {
    console.error('[notify] Stats image generation failed:', e.message);
    return null;
  }
}

// ─── Per-minute price sampler ───────────────────────────────────────────
// The sparkline used to be reconstructed only from *filled* orders, which is
// sparse (especially gold/TON) and made the chart jump between far-apart
// points. We now sample the live floor price of every pair once a minute into
// an in-memory ring buffer so the chart moves smoothly and tracks the market
// every minute instead of hopping between rare trades.
const PRICE_SAMPLE_INTERVAL_MS = 60 * 1000;
const PRICE_SAMPLE_MAX = 720; // ~12h of minute samples
const priceSamples = {};       // pair -> {t,p}[] (timestamp sec + floor price, oldest→newest)

function sampleMarketPrices() {
  try {
    const stats = getMarketStats();
    const now = Math.floor(Date.now() / 1000);
    for (const pair of MARKET_PAIRS) {
      const s = stats[pair];
      if (!s || !s.orders || !(s.floorPrice > 0)) continue;
      if (!priceSamples[pair]) priceSamples[pair] = [];
      const arr = priceSamples[pair];
      arr.push({ t: now, p: s.floorPrice });
      if (arr.length > PRICE_SAMPLE_MAX) arr.splice(0, arr.length - PRICE_SAMPLE_MAX);
    }
  } catch (e) {
    console.error('[notify] price sample failed:', e.message);
  }
}

// ─── Candlestick builders (10-minute timeframe) ─────────────────────────
// The channel charts are candlesticks: every 10-minute window is one candle
// with open/high/low/close. Built from the per-minute floor samples so the
// candles track the live market even for rarely-traded pairs.
const CANDLE_BUCKET_SEC = 600; // 10-minute timeframe
const CANDLE_COUNT = 12;       // show last N candles (~2h)

// Live-market chart (Olegka 2026-09-03 «график вообще не меняется»): the channel
// card used to draw candles off the order-book FLOOR (avg of the 10 cheapest asks)
// sampled per minute. That floor is sticky and its in-memory sample history resets
// on every restart → a dead, flat chart, and the headline number (raw floor) didn't
// even match the price players trade at in the Exchange/AMM. We now source the card
// from the SAME live feed the game shows players: getMarketMid() for the price and
// getSimFeed() for the moving candles. Falls back to the old floor candles if the
// sim state isn't ready yet.
const MARKET_IMG_SIM_TF = 900;   // 15-minute candles
const MARKET_IMG_SIM_COUNT = 12; // last ~3h

function candlesFromBuckets(buckets) {
  const keys = [...buckets.keys()].sort((a, b) => a - b).slice(-CANDLE_COUNT);
  return keys.map(k => {
    const ps = buckets.get(k);
    return { o: ps[0], h: Math.max(...ps), l: Math.min(...ps), c: ps[ps.length - 1] };
  });
}

function buildCandlesFromSamples(samples) {
  if (!samples || samples.length < 2) return [];
  const buckets = new Map();
  for (const s of samples) {
    const bk = Math.floor(s.t / CANDLE_BUCKET_SEC) * CANDLE_BUCKET_SEC;
    if (!buckets.has(bk)) buckets.set(bk, []);
    buckets.get(bk).push(s.p);
  }
  return candlesFromBuckets(buckets);
}

// Fallback for right after a restart (samples not built up yet): reconstruct
// 10-minute OHLC candles from filled orders.
function getCandlesFromOrders(pair, periodSec = 86400) {
  const allOrders = Object.values(db.data?.orders || {});
  const now = Math.floor(Date.now() / 1000);
  const cutoff = now - periodSec;
  const filled = allOrders
    .filter(o => o.pair === pair && o.status === 'filled' && o.playerId !== 'SYSTEM'
      && o.filledAt && o.filledAt >= cutoff)
    .sort((a, b) => a.filledAt - b.filledAt);
  if (!filled.length) return [];
  const buckets = new Map();
  for (const o of filled) {
    const bk = Math.floor(o.filledAt / CANDLE_BUCKET_SEC) * CANDLE_BUCKET_SEC;
    if (!buckets.has(bk)) buckets.set(bk, []);
    buckets.get(bk).push(o.pricePerUnit);
  }
  return candlesFromBuckets(buckets);
}

function buildCandlesSvg(candles, x, y, w, h, upColor, downColor) {
  if (!candles || candles.length < 1) return '';
  const highs = candles.map(c => c.h);
  const lows = candles.map(c => c.l);
  const max = Math.max(...highs);
  const min = Math.min(...lows);
  const range = (max - min) || Math.abs(max) || 1;
  const pad = 3;
  const innerH = h - pad * 2;
  const n = candles.length;
  const slot = w / n;
  const bodyW = Math.max(2, Math.min(slot * 0.6, 14));
  const yFor = v => y + pad + (1 - (v - min) / range) * innerH;

  let out = '';
  candles.forEach((c, i) => {
    const cx = x + slot * (i + 0.5);
    const up = c.c >= c.o;
    const col = up ? upColor : downColor;
    const yh = yFor(c.h), yl = yFor(c.l);
    const yo = yFor(c.o), yc = yFor(c.c);
    const top = Math.min(yo, yc);
    const bh = Math.max(1.5, Math.abs(yc - yo));
    out += `<line x1="${cx.toFixed(1)}" y1="${yh.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yl.toFixed(1)}" stroke="${col}" stroke-width="1.4"/>`;
    out += `<rect x="${(cx - bodyW / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${bh.toFixed(1)}" fill="${col}" rx="1"/>`;
  });
  return out;
}

export function startPriceSampler() {
  sampleMarketPrices();
  setInterval(() => tt('priceSample', sampleMarketPrices), PRICE_SAMPLE_INTERVAL_MS);
  console.log('[notify] Per-minute market price sampler started');
}

function getPriceHistory(pair, periodSec = 3600, bucketSec = 300) {
  const allOrders = Object.values(db.data?.orders || {});
  const now = Math.floor(Date.now() / 1000);
  const cutoff = now - periodSec;

  const filled = allOrders
    .filter(o => o.pair === pair && o.status === 'filled' && o.playerId !== 'SYSTEM'
      && o.filledAt && o.filledAt >= cutoff)
    .sort((a, b) => a.filledAt - b.filledAt);

  if (!filled.length) return [];

  const buckets = {};
  for (const o of filled) {
    const bk = Math.floor(o.filledAt / bucketSec) * bucketSec;
    if (!buckets[bk]) buckets[bk] = [];
    buckets[bk].push(o.pricePerUnit);
  }

  return Object.entries(buckets)
    .sort(([a], [b]) => a - b)
    .map(([, prices]) => +(prices.reduce((s, p) => s + p, 0) / prices.length).toFixed(6));
}

function buildSparklineSvg(pricePoints, x, y, w, h, color) {
  if (!pricePoints || pricePoints.length < 2) return '';

  const min = Math.min(...pricePoints);
  const max = Math.max(...pricePoints);
  const range = max - min || 1;
  const pad = 2;

  const points = pricePoints.map((val, i) => {
    const px = x + pad + (i / (pricePoints.length - 1)) * (w - pad * 2);
    const py = y + h - pad - ((val - min) / range) * (h - pad * 2);
    return `${px.toFixed(1)},${py.toFixed(1)}`;
  }).join(' ');

  const gradId = `grad_${x}_${y}`;
  const firstY = y + h - pad - ((pricePoints[0] - min) / range) * (h - pad * 2);
  const lastY = y + h - pad - ((pricePoints[pricePoints.length - 1] - min) / range) * (h - pad * 2);

  const fillPoints = `${x + pad},${y + h} ${points} ${x + w - pad},${y + h}`;

  return `
    <defs>
      <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${color}" stop-opacity="0.3"/>
        <stop offset="100%" stop-color="${color}" stop-opacity="0.02"/>
      </linearGradient>
    </defs>
    <polygon points="${fillPoints}" fill="url(#${gradId})"/>
    <polyline points="${points}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
}

async function generateMarketImage(marketStats, prevMarket) {
  const w = 700;
  const cardW = 320;
  const cardH = 160;
  const gap = 20;
  const startX = (w - cardW * 2 - gap) / 2;
  const startY = 50;
  const h = startY + 2 * cardH + gap + 20;

  const pairs = [
    { pair: 'food_gold', name: 'Food / Gold', color: '#FFB347' },
    { pair: 'wood_gold', name: 'Wood / Gold', color: '#77DD77' },
    { pair: 'ore_gold',  name: 'Ore / Gold',  color: '#AEC6CF' },
    { pair: 'gold_ton',  name: 'Gold / GRAM',  color: '#FFD700' },
  ];

  let cards = '';
  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i];
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = startX + col * (cardW + gap);
    const y = startY + row * (cardH + gap);

    const s = marketStats[p.pair] || { floorPrice: 0, orders: 0, totalListed: 0 };

    // Live candles from the same market sim the players see in the Exchange/AMM
    // (moves continuously, seeded so it's non-flat immediately after a restart).
    let candles = [];
    let feedPrice = null;
    try {
      const feed = getSimFeed(p.pair, MARKET_IMG_SIM_TF);
      if (feed && Array.isArray(feed.candles) && feed.candles.length) {
        candles = feed.candles.slice(-MARKET_IMG_SIM_COUNT).map(c => ({ o: c.o, h: c.h, l: c.l, c: c.c }));
        if (feed.price > 0) feedPrice = feed.price;
      }
    } catch (_) { candles = []; }
    // Fallback: old floor-sample / filled-order candles if the sim isn't ready.
    if (candles.length < 1) {
      const sampled = priceSamples[p.pair] || [];
      candles = buildCandlesFromSamples(sampled);
      if (candles.length < 1) candles = getCandlesFromOrders(p.pair);
    }
    // Headline price = the REAL order-book floor (avg of the 10 cheapest live player
    // asks) — the price players actually see and pay in the Рынок, the SAME number the
    // text lines below (buildMarketLines) print and the same market whose order count /
    // listed volume this very card shows. The sim/AMM feed we draw candles from is a
    // DIFFERENT venue that runs ~3× above the P2P floor, so pegging the big number to it
    // advertised prices that don't exist in the market — «нет таких цен» (Olegka
    // 2026-09-05, again). We keep the lively sim candles for movement but ANCHOR them to
    // the floor: rescale every candle by floor/lastClose so the chart shape and % stay
    // intact while its last close sits exactly on the headline number.
    let livePrice = null;
    const floor = s.floorPrice > 0 ? s.floorPrice : 0;
    const lastClose = candles.length ? candles[candles.length - 1].c : 0;
    if (floor > 0) {
      livePrice = floor;
      if (candles.length && lastClose > 0) {
        const scale = floor / lastClose;
        candles = candles.map(c => ({ o: c.o * scale, h: c.h * scale, l: c.l * scale, c: c.c * scale }));
      }
    } else if (lastClose > 0) {
      livePrice = lastClose;            // no live asks — fall back to the sim price
    } else if (feedPrice != null) {
      livePrice = feedPrice;
    }
    const priceVal = (livePrice != null && livePrice > 0) ? livePrice : s.floorPrice;
    const hasPrice = priceVal > 0;

    const sparkline = buildCandlesSvg(candles, x + 10, y + 72, cardW - 20, 55, '#3fb950', '#f85149');

    // % change straight off the drawn candles (first→last close) so the number
    // always matches the chart's movement.
    let pctChange = 0;
    if (candles.length >= 2) {
      const first = candles[0].c || candles[0].o;
      const last = candles[candles.length - 1].c;
      if (first > 0) pctChange = (last - first) / first * 100;
    }

    const changeColor = pctChange > 0.05 ? '#3fb950' : pctChange < -0.05 ? '#f85149' : '#8b949e';
    const arrow = pctChange > 0.05 ? '▲' : pctChange < -0.05 ? '▼' : '';
    const changeStr = Math.abs(pctChange) > 0.05
      ? `${arrow} ${Math.abs(pctChange).toFixed(1)}%`
      : '0.0%';

    const priceDisplay = !hasPrice ? 'N/A' : fmtPairPrice(p.pair, priceVal);
    const priceColor = !hasPrice ? '#4a5568' : p.color;
    const changeDisplay = !hasPrice ? '' : changeStr;
    const priceFontSize = String(priceDisplay).length > 8 ? 22 : 30;

    cards += `
      <rect x="${x}" y="${y}" width="${cardW}" height="${cardH}" rx="10" fill="#1c2333"/>
      <text x="${x + 15}" y="${y + 28}" font-family="Arial,sans-serif" font-size="14" fill="#8b949e">${p.name}</text>
      <text x="${x + 15}" y="${y + 62}" font-family="Arial,sans-serif" font-size="${priceFontSize}" font-weight="bold" fill="${priceColor}">${priceDisplay}</text>
      <text x="${x + cardW - 15}" y="${y + 62}" text-anchor="end" font-family="Arial,sans-serif" font-size="18" font-weight="bold" fill="${changeColor}">${changeDisplay}</text>
      ${sparkline}
      <text x="${x + 15}" y="${y + 148}" font-family="Arial,sans-serif" font-size="11" fill="#6e7681">${s.orders} orders | ${fmtNum(s.totalListed)} listed</text>`;
  }

  const svg = `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${w}" height="${h}" fill="#0f1923" rx="12"/>
    <text x="${w / 2}" y="22" text-anchor="middle" font-family="Arial,sans-serif" font-size="13" fill="#6e7681" font-weight="600" letter-spacing="2">MARKET PRICES</text>
    ${cards}
  </svg>`;

  try {
    return await sharp(Buffer.from(svg)).png().toBuffer();
  } catch (e) {
    console.error('[notify] Market image generation failed:', e.message);
    return null;
  }
}

// ═══════════════════════════════════════════════════
// Send helpers
// ═══════════════════════════════════════════════════

const TG_CAPTION_LIMIT = 1024;

async function sendPhotoToGroups(imageBuffer, caption) {
  if (!STATS_BOT_TOKEN || STATS_CHAT_IDS.length === 0) return;

  const captionFits = caption.length <= TG_CAPTION_LIMIT;

  for (const chatId of STATS_CHAT_IDS) {
    try {
      const form = new FormData();
      form.append('chat_id', chatId);
      if (captionFits) {
        form.append('caption', caption);
        form.append('parse_mode', 'HTML');
      }
      form.append('photo', new Blob([imageBuffer], { type: 'image/png' }), 'mint.png');

      const res = await fetch(`https://api.telegram.org/bot${STATS_BOT_TOKEN}/sendPhoto`, {
        method: 'POST',
        body: form,
      });
      const data = await res.json();
      if (!data.ok) console.error(`[notify] sendPhoto to ${chatId}:`, data.description);

      if (!captionFits && data.ok) {
        const textRes = await fetch(`https://api.telegram.org/bot${STATS_BOT_TOKEN}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, text: caption, parse_mode: 'HTML', disable_web_page_preview: true }),
        });
        const textData = await textRes.json();
        if (!textData.ok) console.error(`[notify] sendMessage (overflow) to ${chatId}:`, textData.description);
      }
    } catch (e) {
      console.error(`[notify] Error sending photo to ${chatId}:`, e.message);
    }
  }
}

async function sendTextToGroups(html) {
  if (!STATS_BOT_TOKEN || STATS_CHAT_IDS.length === 0) return;

  for (const chatId of STATS_CHAT_IDS) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${STATS_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: html, parse_mode: 'HTML', disable_web_page_preview: true }),
      });
      const data = await res.json();
      if (!data.ok) console.error(`[notify] sendMessage to ${chatId}:`, data.description);
    } catch (e) {
      console.error(`[notify] Error sending to ${chatId}:`, e.message);
    }
  }
}

async function sendPhotoToExtraBots(imageBuffer, caption, sentChats) {
  const withFooter = caption + PROMO_FOOTER;
  const captionFits = withFooter.length <= TG_CAPTION_LIMIT;
  for (const bot of EXTRA_BOTS) {
    for (const chatId of bot.chats) {
      if (sentChats.has(String(chatId))) continue;
      sentChats.add(String(chatId));
      try {
        const form = new FormData();
        form.append('chat_id', chatId);
        if (captionFits) {
          form.append('caption', withFooter);
          form.append('parse_mode', 'HTML');
        }
        form.append('photo', new Blob([imageBuffer], { type: 'image/png' }), 'mint.png');
        const res = await fetch(`https://api.telegram.org/bot${bot.token}/sendPhoto`, { method: 'POST', body: form });
        const data = await res.json();
        if (!data.ok) console.error(`[notify-extra] sendPhoto to ${chatId}:`, data.description);

        if (!captionFits && data.ok) {
          const textRes = await fetch(`https://api.telegram.org/bot${bot.token}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, text: withFooter, parse_mode: 'HTML', disable_web_page_preview: true }),
          });
          const textData = await textRes.json();
          if (!textData.ok) console.error(`[notify-extra] sendMessage (overflow) to ${chatId}:`, textData.description);
        }
      } catch (e) {
        console.error(`[notify-extra] Error photo to ${chatId}:`, e.message);
      }
    }
  }
}

async function sendTextToExtraBots(html, sentChats) {
  const withFooter = html + PROMO_FOOTER;
  for (const bot of EXTRA_BOTS) {
    for (const chatId of bot.chats) {
      if (sentChats.has(String(chatId))) continue;
      sentChats.add(String(chatId));
      try {
        const res = await fetch(`https://api.telegram.org/bot${bot.token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, text: withFooter, parse_mode: 'HTML', disable_web_page_preview: true }),
        });
        const data = await res.json();
        if (!data.ok) console.error(`[notify-extra] sendMessage to ${chatId}:`, data.description);
      } catch (e) {
        console.error(`[notify-extra] Error text to ${chatId}:`, e.message);
      }
    }
  }
}

// ═══════════════════════════════════════════════════
// Pack purchase notification
// ═══════════════════════════════════════════════════

export async function notifyPackPurchase({ username, packId, price, isEarly }) {
  console.log(`[notify] Pack purchase: ${username} bought ${packId} for ${price} TON`);
  const icon = getPackEmoji(packId);
  const label = getPackLabel(packId);
  const name = maskName(username);
  const pack = PACK_CONFIG[packId];
  const category = pack?.category || 'other';

  let caption;
  if (packId === 'starter') {
    caption = [
      `🏰 <b>New player joined!</b>`,
      ``,
      `🎉 <b>${name}</b> founded a kingdom`,
      `💰 Price: <b>${price} GRAM</b>`,
      ``,
      `👑 Crownville is growing!`,
    ].join('\n');
  } else if (category === 'starter') {
    caption = [
      `${icon} <b>New starter pack!</b>`,
      ``,
      `🎉 <b>${name}</b> purchased <b>"${label}"</b>`,
      `💰 Price: <b>${price} GRAM</b>`,
      ``,
      `👑 Crownville is growing!`,
    ].join('\n');
  } else if (category === 'resource') {
    caption = [
      `${icon} <b>Resource subscription!</b>`,
      ``,
      `📦 <b>${name}</b> activated <b>"${label}"</b>`,
      `💰 Price: <b>${price} GRAM</b>`,
      `📅 Duration: <b>${pack?.durationDays || '?'} days</b>`,
    ].join('\n');
  } else if (category === 'battle') {
    caption = [
      `${icon} <b>Battle subscription!</b>`,
      ``,
      `⚔️ <b>${name}</b> activated <b>"${label}"</b>`,
      `💰 Price: <b>${price} GRAM</b>`,
      `📅 Duration: <b>${pack?.durationDays || '?'} days</b>`,
    ].join('\n');
  } else {
    caption = [
      `${icon} <b>New purchase!</b>`,
      ``,
      `🎉 <b>${name}</b> purchased <b>"${label}"</b>`,
      `💰 Price: <b>${price} GRAM</b>`,
    ].join('\n');
  }

  caption += LINKS_FOOTER;

  const sentChats = new Set();
  const img = await generateImage(price);
  if (img) {
    await sendPhotoToGroups(img, caption);
    STATS_CHAT_IDS.forEach(id => sentChats.add(String(id)));
    await sendPhotoToExtraBots(img, caption, sentChats);
  } else {
    await sendTextToGroups(caption);
    STATS_CHAT_IDS.forEach(id => sentChats.add(String(id)));
    await sendTextToExtraBots(caption, sentChats);
  }
}

// ═══════════════════════════════════════════════════
// Deposit notification (with image)
// ═══════════════════════════════════════════════════

export async function notifyDeposit({ username, amount, source, displayName, unit }) {
  // displayName: literal name override (bypasses the random-mask). Used for one-off
  // owner grants that must show a real handle (Olegka 2026-09-15). unit: currency
  // label on the card, default 'TON'. Neither is set on the normal deposit path,
  // so all other deposits keep masked names + TON as before.
  const name = displayName || depositDisplayName(username);
  const cur = unit || 'GRAM';
  const lines = [
    `💳 <b>Deposit</b>`,
    ``,
    `<b>${name}</b> deposited <b>${amount} ${cur}</b>`,
  ];
  // Пометка источника для внутренних переводов (напр. из Basilisk), чтобы
  // отличать их от обычных пополнений кошелька (Олег 2026-08-25).
  if (source) lines.push(`— перевод из ${source}`);
  const text = lines.join('\n') + LINKS_FOOTER;

  const sentChats = new Set();
  // Для внутренних переводов (из Basilisk) число НА КАРТИНКЕ округляем вверх
  // (Олег 2026-08-27): напр. 4.95 TON → «5 TON». Текст-подпись остаётся точным.
  const numAmount = Number(amount);
  const imageAmount = (source && Number.isFinite(numAmount)) ? Math.ceil(numAmount) : amount;
  const img = await generateImage(imageAmount, cur);
  if (img) {
    await sendPhotoToGroups(img, text);
    STATS_CHAT_IDS.forEach(id => sentChats.add(String(id)));
    await sendPhotoToExtraBots(img, text, sentChats);
  } else {
    await sendTextToGroups(text);
    STATS_CHAT_IDS.forEach(id => sentChats.add(String(id)));
    await sendTextToExtraBots(text, sentChats);
  }
}

// ═══════════════════════════════════════════════════
// Market stats
// ═══════════════════════════════════════════════════

const MARKET_PAIRS = ['food_gold', 'wood_gold', 'ore_gold', 'gold_ton'];
const PAIR_LABELS = {
  food_gold: { icon: '🍖', name: 'Food / Gold' },
  wood_gold: { icon: '🪵', name: 'Wood / Gold' },
  ore_gold:  { icon: '⛏️', name: 'Ore / Gold' },
  gold_ton:  { icon: '🪙', name: 'Gold / GRAM' },
};

function getMarketStats() {
  const stats = {};
  for (const pair of MARKET_PAIRS) {
    const orders = db.getActiveOrders(pair).filter(o =>
      o.playerId !== 'SYSTEM' && !String(o.playerId).startsWith('npc_') && !String(o.playerId).startsWith('bot_')
    );
    if (orders.length === 0) {
      stats[pair] = { orders: 0, floorPrice: 0, totalListed: 0, totalValue: 0 };
      continue;
    }
    const sorted = [...orders].sort((a, b) => a.pricePerUnit - b.pricePerUnit);
    // Floor = avg of the cheapest asks, but only those within 2× of the very cheapest:
    // on a thin book (≈10 lots) the top-10 swallowed absurd asks (1111, 2500 gold per
    // food) and the headline showed 131 while food really traded at 5-8 (Olegka 2026-10-07).
    const minPrice = sorted[0].pricePerUnit;
    const cheapest = sorted.slice(0, 10).filter(o => o.pricePerUnit <= minPrice * 2);
    const floor = cheapest.reduce((s, o) => s + o.pricePerUnit, 0) / cheapest.length;
    const totalListed = orders.reduce((s, o) => s + o.amount, 0);
    const totalValue = orders.reduce((s, o) => s + o.amount * o.pricePerUnit, 0);
    const decimals = pair === 'gold_ton' ? 12 : 4;
    stats[pair] = {
      orders: orders.length,
      floorPrice: +floor.toFixed(decimals),
      totalListed,
      totalValue: +totalValue.toFixed(4),
    };
  }
  return stats;
}

function buildMarketLines(marketStats, prevMarket) {
  const lines = [];
  let hasData = false;

  for (const pair of MARKET_PAIRS) {
    const s = marketStats[pair];
    const prev = prevMarket?.[pair];
    const meta = PAIR_LABELS[pair];
    if (s.orders === 0 && (!prev || prev.orders === 0)) continue;

    hasData = true;
    const priceStr = pair === 'gold_ton'
      ? `${goldTonPer1M(s.floorPrice)} GRAM / 1M gold`
      : `${fmtMarketPrice(s.floorPrice)} gold`;

    let line = `  ${meta.icon} ${meta.name}: <b>${priceStr}</b>`;
    line += ` · ${fmtNum(s.totalListed)} listed · ${s.orders} orders`;

    const deltas = [];
    if (prev && prev.floorPrice > 0) {
      const priceDelta = s.floorPrice - prev.floorPrice;
      if (priceDelta !== 0) {
        const sign = priceDelta > 0 ? '+' : '';
        const pct = ((priceDelta / prev.floorPrice) * 100).toFixed(1);
        deltas.push(`price ${sign}${pct}%`);
      }
    }
    if (prev) {
      const volDelta = s.totalListed - prev.totalListed;
      if (volDelta !== 0) {
        const sign = volDelta > 0 ? '+' : '';
        deltas.push(`vol ${sign}${fmtNum(volDelta)}`);
      }
    }

    if (deltas.length > 0) {
      line += `\n    ↳ ${deltas.join(' | ')}`;
    }
    lines.push(line);
  }

  return { lines, hasData };
}

// ═══════════════════════════════════════════════════
// Hourly stats
// ═══════════════════════════════════════════════════

const WALLET_NAMES = {
  'UQBSXCrHESNd_zk9vIGbhsunoFepd0dzzhOs1Y0uOi5VWov4': 'Deposits',
  'UQDRqWWcmPCveFBZdBV0UAAHIx5K-hS229NA6lCuOt5XYOeq': 'Team',
  'UQBK4ep5VZlaZpPftjUo3zuGSusDeCL0k6ZJWdn5lIUeRSc2': 'Referral',
  'UQDx7siRIdhwa5CCSemXcllLcoU6kblV7Z8tG_hXpB-F9QnW': 'Marketing',
  'UQDszrEa-bP6fjXYXJVIy4PU0t_ySETGishmwSrnfiTzMB-L': 'King',
  'UQBYjrRw7IZxriB9GUeVQHmiFnI1vyT_jAA9N6rjZsC-VeNs': 'Payouts',
};

const STARTER_PACKS = ['starter', 'village', 'kingdom', 'empire', 'dynasty'];
const RESOURCE_PACKS = ['seed', 'sprout', 'harvest', 'bloom', 'cornucopia'];
const BATTLE_PACKS = ['skirmish', 'raid', 'siege', 'conquest', 'fortress_pack'];

export async function sendHourlyStats() {
  console.log('[notify] Generating hourly stats...');
  try {
    const players = db.getAllPlayers().filter(p => !p.id?.startsWith('npc_') && !p.id?.startsWith('bot_'));
    const totalPlayers = players.length;
    const withWallets = players.filter(p => p.walletAddress && p.walletAddress !== 'null').length;

    const packCounts = {};
    let totalTonMinted = 0;
    let totalBuyers = 0;

    for (const p of players) {
      const packs = p.purchasedPacks || {};
      const bought = Object.keys(packs).filter(k => packs[k]);
      if (bought.length > 0) totalBuyers++;
      for (const packId of bought) {
        packCounts[packId] = (packCounts[packId] || 0) + 1;
        totalTonMinted += getPackPrice(packId);
      }
    }

    const prevMinted = _loadPrevTonMinted();
    const isFirstRun = prevMinted === null;
    const deltaTon = !isFirstRun ? totalTonMinted - prevMinted : 0;

    const lines = [
      `📊 <b>Crownville — Stats</b>`,
      ``,
      `👥 Players: <b>${totalPlayers}</b>`,
      `💳 With wallets: <b>${withWallets}</b>`,
      `🛒 Bought packs: <b>${totalBuyers}</b>`,
    ];

    // ─── Packs ───

    const starterCounts = STARTER_PACKS.filter(id => packCounts[id]);
    if (starterCounts.length > 0) {
      lines.push(``, `<b>Packs minted:</b>`);
      for (const id of STARTER_PACKS) {
        if (packCounts[id]) {
          lines.push(`  ${getPackEmoji(id)} ${getPackLabel(id)}: <b>${packCounts[id]}</b>`);
        }
      }
    }

    const resCounts = RESOURCE_PACKS.filter(id => packCounts[id]);
    if (resCounts.length > 0) {
      lines.push(``, `<b>Resource subs:</b>`);
      for (const id of RESOURCE_PACKS) {
        if (packCounts[id]) {
          lines.push(`  ${getPackEmoji(id)} ${getPackLabel(id)}: <b>${packCounts[id]}</b>`);
        }
      }
    }

    const btlCounts = BATTLE_PACKS.filter(id => packCounts[id]);
    if (btlCounts.length > 0) {
      lines.push(``, `<b>Battle subs:</b>`);
      for (const id of BATTLE_PACKS) {
        if (packCounts[id]) {
          lines.push(`  ${getPackEmoji(id)} ${getPackLabel(id)}: <b>${packCounts[id]}</b>`);
        }
      }
    }

    // ─── Minted (last hour only) ───

    lines.push(``);
    if (deltaTon > 0) {
      lines.push(`📈 Last hour: <b>+${deltaTon} GRAM</b>`);
    } else if (!isFirstRun) {
      lines.push(`📈 Last hour: <b>no new mints</b>`);
    }

    // ─── Payouts ───

    const allWithdrawals = db.getAllWithdrawals();
    const hourAgo = Math.floor(Date.now() / 1000) - 3600;

    const completedHour = allWithdrawals
      .filter(w => w.status === 'completed' && (w.approvedAt || 0) >= hourAgo);
    const totalPaidHour = completedHour.reduce((s, w) => s + (w.sendAmount || 0), 0);

    lines.push(``);
    if (totalPaidHour > 0) {
      lines.push(`💸 Payouts (1h): <b>${completedHour.length} withdrawals · ${totalPaidHour.toFixed(2)} GRAM</b>`);
    } else {
      lines.push(`💸 Payouts (1h): <b>none</b>`);
    }

    // ─── Market ───

    const marketStats = getMarketStats();
    const prevMarket = _loadPrevMarketStats();
    const { lines: marketLines, hasData: hasMarket } = buildMarketLines(marketStats, prevMarket);

    if (hasMarket) {
      lines.push(``, `<b>📈 Market:</b>`);
      lines.push(...marketLines);
    }

    // ─── Ambassadors ───

    const ambassadors = players.filter(p => p.ambassador);
    if (ambassadors.length > 0) {
      const totalAmbRefs = ambassadors.reduce((s, a) => s + (a.referralCount || 0), 0);
      const totalAmbEarned = ambassadors.reduce((s, a) => s + (a.referralTonEarned || 0), 0);
      const totalAmbPaid = ambassadors.reduce((s, a) => s + (a.ambassadorTotalPaid || 0), 0);
      lines.push(``, `⭐ <b>Ambassadors:</b> ${ambassadors.length}`);
      lines.push(`  Referred: <b>${totalAmbRefs}</b> refs | Earned: <b>${totalAmbEarned.toFixed(2)} GRAM</b>`);
      if (totalAmbPaid > 0) {
        lines.push(`  Paid to wallets: <b>${totalAmbPaid.toFixed(2)} GRAM</b>`);
      }
    }

    // ─── Top referrers ───

    const topRefs = players
      .filter(p => (p.referralCount || 0) > 0)
      .sort((a, b) => (b.referralCount || 0) - (a.referralCount || 0))
      .slice(0, 5);

    if (topRefs.length > 0) {
      lines.push(``, `<b>Top referrers:</b>`);
      for (const r of topRefs) {
        const ambTag = r.ambassador ? ' ⭐' : '';
        lines.push(`  ${maskName(r.username)}${ambTag} — <b>${r.referralCount}</b> refs`);
      }
    }

    // ─── Persist state ───

    _savePrevTonMinted(totalTonMinted);
    _savePrevMarketStats(marketStats);

    // Always send hourly stats regardless of mints

    // ─── Send single post: market image + stats text ───

    const marketImg = await generateMarketImage(marketStats, prevMarket);
    const text = lines.join('\n') + LINKS_FOOTER;

    const sentChats = new Set();
    if (marketImg) {
      await sendPhotoToGroups(marketImg, text);
      STATS_CHAT_IDS.forEach(id => sentChats.add(String(id)));
      await sendPhotoToExtraBots(marketImg, text, sentChats);
    } else {
      await sendTextToGroups(text);
      STATS_CHAT_IDS.forEach(id => sentChats.add(String(id)));
      await sendTextToExtraBots(text, sentChats);
    }

    console.log('[notify] Hourly stats sent (delta: +' + deltaTon + ' TON)');
  } catch (e) {
    console.error('[notify] Hourly stats error:', e.message);
  }
}

// ═══════════════════════════════════════════════════
// Startup notification (with stats image)
// ═══════════════════════════════════════════════════

export async function sendStartupMessage() {
  if (process.env.STATS_HOURLY !== 'on') { console.log('[notify] Startup stats message OFF'); return; }
  if (!STATS_BOT_TOKEN || STATS_CHAT_IDS.length === 0) {
    console.log('[notify] Stats bot not configured, startup message skipped');
    return;
  }

  try {
    const players = db.getAllPlayers().filter(p => !p.id?.startsWith('npc_') && !p.id?.startsWith('bot_'));
    const totalPlayers = players.length;

    let totalTonMinted = 0;
    let totalBuyers = 0;
    for (const p of players) {
      const packs = p.purchasedPacks || {};
      const bought = Object.keys(packs).filter(k => packs[k]);
      if (bought.length > 0) totalBuyers++;
      for (const packId of bought) {
        totalTonMinted += getPackPrice(packId);
      }
    }

    const marketStats = getMarketStats();
    const { lines: marketLines, hasData: hasMarket } = buildMarketLines(marketStats, null);

    const allWithdrawals = db.getAllWithdrawals();
    const completedAll = allWithdrawals.filter(w => w.status === 'completed');
    const totalPaidAll = completedAll.reduce((s, w) => s + (w.sendAmount || 0), 0);
    const pendingNow = allWithdrawals.filter(w => w.status === 'pending' || w.status === 'queued' || w.status === 'processing');

    const lines = [
      `🚀 <b>Crownville Stats Bot started</b>`,
      ``,
      `👥 Players: <b>${totalPlayers}</b>`,
      `🛒 Pack buyers: <b>${totalBuyers}</b>`,
      `💰 Total minted: <b>${totalTonMinted} GRAM</b>`,
      `💸 Total paid out: <b>${completedAll.length} · ${totalPaidAll.toFixed(2)} GRAM</b>`,
    ];

    if (pendingNow.length > 0) {
      const pendingAmount = pendingNow.reduce((s, w) => s + (w.sendAmount || 0), 0);
      lines.push(`⏳ Pending: <b>${pendingNow.length} · ${pendingAmount.toFixed(2)} GRAM</b>`);
    }

    if (hasMarket) {
      lines.push(``, `<b>📈 Market:</b>`);
      lines.push(...marketLines);
    }

    lines.push(``, `⏰ ${fmtTime()}`);

    const marketImg = await generateMarketImage(marketStats, null);
    const text = lines.join('\n') + LINKS_FOOTER;

    if (marketImg) {
      await sendPhotoToGroups(marketImg, text);
    } else {
      await sendTextToGroups(text);
    }

    console.log('[notify] Startup message sent');
  } catch (e) {
    console.error('[notify] Startup message error:', e.message);
  }
}

// ═══════════════════════════════════════════════════
// Hourly timer
// ═══════════════════════════════════════════════════

const HOURLY_INTERVAL = 60 * 60 * 1000;

export function startHourlyStats() {
  // 05.12 (Олег): ежечасная статистика выключена — раз в сутки шлёт общая сводка по всем играм (89:/root/work/crown-daily, cron 21:00 МСК).
  if (process.env.STATS_HOURLY !== 'on') { console.log('[notify] Hourly stats OFF (daily summary instead)'); return; }
  if (!STATS_BOT_TOKEN || STATS_CHAT_IDS.length === 0) {
    console.log('[notify] Stats bot not configured, hourly stats disabled');
    return;
  }
  console.log('[notify] Hourly stats enabled');
  if (EXTRA_BOTS.length > 0) {
    console.log(`[notify] Extra bots configured: ${EXTRA_BOTS.length}`);
  }
  const now = new Date();
  const msUntilNextHour = (60 - now.getMinutes()) * 60_000 - now.getSeconds() * 1000;
  console.log(`[notify] First hourly stats in ${Math.round(msUntilNextHour / 60000)} min`);
  setTimeout(() => {
    sendHourlyStats().catch(e => console.error('[notify] Hourly stats error:', e.message));
    setInterval(() => sendHourlyStats(), HOURLY_INTERVAL);
  }, msUntilNextHour);
}

// ═══════════════════════════════════════════════════
// New King broadcast — sends to all players via game bot
// ═══════════════════════════════════════════════════

export async function broadcastNewKing(playerName, treasuryReward) {
  const botToken = process.env.BOT_TOKEN;
  if (!botToken) {
    console.log('[king-broadcast] BOT_TOKEN not set, skipping');
    return;
  }

  const textRu = [
    `👑 <b>Новый Король Crownville!</b>`,
    ``,
    `⚔️ <b>${playerName}</b> победил Короля и занял трон!`,
    `💰 Награда: <b>${treasuryReward.toFixed(2)} GRAM</b> из казны`,
    `📊 Новый Король получает <b>10%</b> от всех игровых комиссий в течение <b>3 дней</b>`,
    ``,
    `🏰 Готовьте армию — свергните Короля и займите трон!`,
  ].join('\n');

  const textEn = [
    `👑 <b>New King of Crownville!</b>`,
    ``,
    `⚔️ <b>${playerName}</b> defeated the King and claimed the throne!`,
    `💰 Reward: <b>${treasuryReward.toFixed(2)} GRAM</b> from the treasury`,
    `📊 The new King receives <b>10%</b> of all game commissions for <b>3 days</b>`,
    ``,
    `🏰 Prepare your army — dethrone the King and claim the throne!`,
  ].join('\n');

  const RU_LANGS = new Set(['ru', 'uk', 'be', 'kk', 'ky', 'tg', 'uz']);

  const players = Object.values(db.data.players).filter(
    p => p.telegramId && !p.isBot && !String(p.id).startsWith('npc_') && !String(p.id).startsWith('bot_') && String(p.id) !== 'SYSTEM'
  );

  let sent = 0, failed = 0;
  for (const p of players) {
    try {
      const lang = (p.languageCode || '').split('-')[0].toLowerCase();
      const isRu = RU_LANGS.has(lang) || /[а-яёА-ЯЁ]/.test(p.username || '');
      const text = isRu ? textRu : textEn;

      const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: p.telegramId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
      });
      const data = await res.json();
      if (data.ok) sent++;
      else failed++;
    } catch {
      failed++;
    }
    await new Promise(r => setTimeout(r, 40));
  }

  console.log(`[king-broadcast] New King "${playerName}": sent=${sent}, failed=${failed}, total=${players.length}`);

  await sendTextToGroups([
    `👑 <b>New King of Crownville!</b>`,
    ``,
    `⚔️ <b>${playerName}</b> defeated the King!`,
    `💰 Treasury reward (20%): <b>${treasuryReward.toFixed(2)} GRAM</b>`,
    `📊 Receives 10% game commissions for 3 days`,
    LINKS_FOOTER,
  ].join('\n'));
}

export async function broadcastSiegeStart(clanName, troopCount) {
  await sendTextToGroups([
    `⚔️ <b>Siege started!</b>`,
    ``,
    `🏰 <b>${clanName}</b> is attacking the King with <b>${troopCount.toLocaleString()}</b> troops!`,
    `👁️ Open the game to watch the battle replay`,
    LINKS_FOOTER,
  ].join('\n'));
}

export async function broadcastSiegeFailed(clanName) {
  await sendTextToGroups([
    `🛡️ <b>The King survived!</b>`,
    ``,
    `⚔️ <b>${clanName}</b> attacked the King but failed to take the throne.`,
    `🏰 The King restores troops and remains in power!`,
    `👁️ Watch the battle replay in the game`,
    LINKS_FOOTER,
  ].join('\n'));
}
