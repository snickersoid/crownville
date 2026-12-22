import { trx } from '../i18n/tx.js';
import { useState, useEffect, useRef, useCallback } from 'react';
import * as api from '../api';
import { useT } from '../i18n/index.jsx';
import './BinaryOptionsPanel.css';

// Бинарка ОТС — мини-биржа бинарных опционов (пара GOLD/GRAM, ставки в GOLD).
// Владелец Олег (<ADMIN_TG_ID>), 2026-08-13. Только СТЕЙДЖ.
// График «от балды» (случайное блуждание, у каждого игрока свой), исход считает сервер.
// Можно держать НЕСКОЛЬКО ставок одновременно — новую разрешено делать в любой момент,
// не дожидаясь завершения предыдущих.

// Таймер ставки — сколько идёт раунд до подсчёта исхода.
// Olegka 2026-08-31: короткие 5/10 сек убраны (легко «поймать» цену при малой ликвидности),
// минимальная ставка — 15 сек.
const DURATIONS = [
  { sec: 15, get label() { return trx("15 сек"); }, tk: 'tf15s' },
  { sec: 30, get label() { return trx("30 сек"); }, tk: 'tf30s' },
  { sec: 60, get label() { return trx("1 мин"); }, tk: 'tf1m' },
];
// Таймфрейм свечи — какой отрезок времени умещается в ОДНУ свечу графика.
// Свеча теперь закрывается по РЕАЛЬНОМУ времени: 5 сек → каждые 5 сек, 1 мин → раз в минуту.
const CANDLE_TFS = [
  { sec: 5, get label() { return trx("5 сек"); }, tk: 'tf5s' },
  { sec: 15, get label() { return trx("15 сек"); }, tk: 'tf15s' },
  { sec: 30, get label() { return trx("30 сек"); }, tk: 'tf30s' },
  { sec: 60, get label() { return trx("1 мин"); }, tk: 'tf1m' },
  { sec: 180, get label() { return trx("3 мин"); }, tk: 'tf3m' },
  { sec: 900, get label() { return trx("15 мин"); }, tk: 'tf15m' },
  { sec: 1800, get label() { return trx("30 мин"); }, tk: 'tf30m' },
  { sec: 3600, get label() { return trx("1 час"); }, tk: 'tf1h' },
];
const GREEN = '#26a69a';
const RED = '#ef5350';

// Пары Бинарки (Olegka 2026-08-22): ВСЕ торгуемые пары, КРОМЕ яиц.
// Olegka 2026-09-02: «котировки от балды, пусть двигаются как заблагорассудится,
// никакой логики, просто в рамках приблизительных наших цен» — график берётся из
// ОТДЕЛЬНОГО «от балды»-фида сервера (/api/market/pricefeed?binary=1): чистое
// случайное блуждание в рамках коридора наших цен, отвязанное от реального рынка.
// Исход ставки сервер считает по ТОМУ ЖЕ фиду (WYSIWYG, подделать нельзя).
// dec — знаков после запятой на осях/ценнике (GOLD/GRAM ~1e-6 → нужно 8).
// Пара GOLD/GRAM доступна с 1-го тира отдела, ресурс-пары — с 2-го (pairsUnlocked).
const PAIRS = [
  { key: 'gold_ton', get label() { return trx("Голд / GRAM"); }, sim: true, dec: 8 },
  { key: 'wood_gold', get label() { return trx("Дерево / Голд") + ' 🪵'; }, sim: true, dec: 4 },
  { key: 'food_gold', get label() { return trx("Еда / Голд") + ' 🍖'; }, sim: true, dec: 4 },
  { key: 'ore_gold', get label() { return trx("Руда / Голд") + ' ⛏️'; }, sim: true, dec: 4 },
];
const FLOOR = 0; // Olegka 2026-08-14: минимум-остаток снят, можно ставить в 0
const MAX_CANDLES = 46;
const MIN_ZOOM = 8;   // минимум видимых свечей (макс. приближение)
const STEP_MS = 130;

function fmt(n) { return Math.floor(n).toLocaleString('ru-RU'); }
// Формат GRAM: до 4 знаков, без лишних нулей.
function fmtTon(n) { return (Math.round((Number(n) || 0) * 1e4) / 1e4).toLocaleString('ru-RU', { maximumFractionDigits: 4 }); }
function now() { return Date.now(); }
// Начало текущей свечи по РЕАЛЬНЫМ часам: выровнено по сетке таймфрейма.
// 1 мин → свеча всегда стартует на :00 минуты; 5 сек → на :00/:05/:10 и т.д.
// Таймер привязан к реальному времени, а не к моменту открытия панели.
function candleStart(tfSec) { const ms = tfSec * 1000; return Math.floor(now() / ms) * ms; }

export default function BinaryOptionsPanel({ player, onClose, onReload }) {
  const { t } = useT();
  const canvasRef = useRef(null);
  const candlesRef = useRef([]);     // закрытые свечи {o,h,l,c}
  const formingRef = useRef(null);   // формирующаяся свеча {o,h,l,c,ticks,startedAt}
  const priceRef = useRef(1.0);
  const zoomRef = useRef(MAX_CANDLES); // сколько свечей видно по ширине (щипок пальцами)
  const betsRef = useRef([]);        // активные ставки (для отрисовки линий входа)
  const settlingRef = useRef(new Set()); // id ставок, которые сейчас закрываем
  const onReloadRef = useRef(onReload);
  useEffect(() => { onReloadRef.current = onReload; }, [onReload]);

  // Пока открыта Бинарка — прячем нижнюю навигацию, чтобы был виден только клиент биржи
  // (задача Олега 2026-08-13). Класс на <body>, снимается при закрытии панели.
  useEffect(() => {
    document.body.classList.add('binary-open');
    return () => document.body.classList.remove('binary-open');
  }, []);

  const [durationSec, setDurationSec] = useState(15);
  const [candleTfSec, setCandleTfSec] = useState(5);
  const [amount, setAmount] = useState('');
  const [gold, setGold] = useState(Math.floor(player?.resources?.gold || 0));
  const [bets, setBets] = useState([]);      // [{id,direction,amount,entryPrice,settleAt,durationSec}]
  const [results, setResults] = useState([]); // [{id,win,payout,amount}]
  const [error, setError] = useState(null);
  const [padOpen, setPadOpen] = useState(false); // компактная встроенная цифровая клавиатура
  const [lockedUntil, setLockedUntil] = useState(0); // мс: до какого времени Бинарка закрыта (дневной лимит выигрыша)
  const [, setNowTick] = useState(0);        // форсирует перерисовку отсчётов
  const [selectedPair, setSelectedPair] = useState('gold_ton');
  const [pairMenuOpen, setPairMenuOpen] = useState(false);
  // Тир отдела «Бинарка» (Olegka 2026-08-21): 10 — только GOLD/GRAM, 20 — все пары, 30 — +история.
  const [binTier, setBinTier] = useState(null); // null = ещё грузим
  const [pairsUnlocked, setPairsUnlocked] = useState(false);
  const [historyUnlocked, setHistoryUnlocked] = useState(false);
  // Процент выигрыша (payout) — сколько прибавляется к ставке при победе.
  // GOLD/GRAM = +90%, ресурс-пары = +93% (Olegka 2026-08-22, показать в шапке).
  const [payoutGoldTon, setPayoutGoldTon] = useState(0.9);
  const [payoutResource, setPayoutResource] = useState(0.93);
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState([]);
  // Ставки в GRAM (Olegka 2026-08-24): валюта ставки + баланс/лимиты GRAM.
  const [currency, setCurrency] = useState('gold'); // 'gold' | 'ton'
  const [tons, setTons] = useState(+(((player?.tons || 0) - Math.max(0, player?.lockedTons || 0))).toFixed(4));
  const [tonUnlocked, setTonUnlocked] = useState(false);
  const [tonLockedUntil, setTonLockedUntil] = useState(0);
  const [tonUnlocking, setTonUnlocking] = useState(false);
  const [tonCfg, setTonCfg] = useState({ unlockFee: 1, minBet: 0.1, maxBet: 5, payout: 0.9, dailyWinCap: 10 });
  // Лимиты для голд-режима — чтобы показать игроку ЗАРАНЕЕ (а не только после блокировки).
  const [goldWinCap, setGoldWinCap] = useState(1_000_000); // дневной потолок выигрыша, голд
  const [maxConcurrent, setMaxConcurrent] = useState(25);  // сколько ставок можно держать разом
  const isTon = currency === 'ton';
  const pairCfg = PAIRS.find(p => p.key === selectedPair) || PAIRS[0];
  const simRef = useRef(false);
  useEffect(() => { simRef.current = pairCfg.sim; }, [pairCfg.sim]);
  // Знаков после запятой для осей/ценника текущей пары (GOLD/GRAM ~1e-6 → 8).
  const decRef = useRef(4);
  useEffect(() => { decRef.current = pairCfg.dec || 4; }, [pairCfg.dec]);

  const candleTfRef = useRef(candleTfSec);
  useEffect(() => { candleTfRef.current = candleTfSec; }, [candleTfSec]);
  useEffect(() => { betsRef.current = bets; }, [bets]);

  // ── Генерация исторических свечей под таймфрейм (крупнее ТФ → крупнее свечи) ──
  const buildSeed = useCallback((tf, anchor) => {
    // Волатильность растёт с таймфреймом (крупнее свечи), но с потолком — иначе на 30мин
    // цена улетала бы в минус. Клемпим множитель до 6× и держим цену ≥ 0.2.
    const vol = 0.012 * Math.min(6, Math.sqrt(tf / 5));
    let p = anchor;
    const arr = [];
    for (let i = 0; i < MAX_CANDLES; i++) {
      const o = p; let hi = o, lo = o;
      for (let k = 0; k < 6; k++) {
        p += (Math.random() - 0.5) * vol;
        if (p < 0.2) p = 0.2;
        hi = Math.max(hi, p); lo = Math.min(lo, p);
      }
      arr.push({ o, h: hi, l: lo, c: p });
    }
    // сдвигаем весь блок так, чтобы последняя цена совпала с якорем (плавный переход ТФ)
    const shift = anchor - p;
    for (const c of arr) { c.o += shift; c.h += shift; c.l += shift; c.c += shift; }
    return arr;
  }, []);

  // Пересобрать график при смене таймфрейма/пары (и на старте) — визуально разный на каждом ТФ.
  // Для ресурс-пар график берётся с сервера (фид MM) — локальный сид не строим,
  // его перезапишет опрос фида (см. эффект ниже).
  useEffect(() => {
    if (pairCfg.sim) { candlesRef.current = []; formingRef.current = null; return; }
    const anchor = (priceRef.current && priceRef.current > 0.2 && priceRef.current < 5) ? priceRef.current : 1.0;
    candlesRef.current = buildSeed(candleTfSec, anchor);
    priceRef.current = anchor;
    formingRef.current = { o: anchor, h: anchor, l: anchor, c: anchor, ticks: 0, startedAt: candleStart(candleTfSec) };
  }, [candleTfSec, buildSeed, selectedPair, pairCfg.sim]);

  // ── Отрисовка ──
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    const padR = 54, padB = 4, padT = 6, padL = 4;
    const plotW = W - padR - padL, plotH = H - padB - padT;

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#0e1524';
    ctx.fillRect(0, 0, W, H);

    const all = candlesRef.current.concat(formingRef.current ? [formingRef.current] : []);
    const visN = Math.max(MIN_ZOOM, Math.min(MAX_CANDLES, Math.round(zoomRef.current)));
    const view = all.slice(-visN);
    let min = Infinity, max = -Infinity;
    for (const c of view) { min = Math.min(min, c.l); max = Math.max(max, c.h); }
    for (const b of betsRef.current) { if (b.entryPrice != null) { min = Math.min(min, b.entryPrice); max = Math.max(max, b.entryPrice); } }
    if (!isFinite(min) || !isFinite(max) || min === max) { min -= 0.05; max += 0.05; }
    const span = (max - min) || 1;
    const pad = span * 0.12;
    min -= pad; max += pad;
    const yOf = v => padT + plotH - ((v - min) / (max - min)) * plotH;

    // сетка
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1;
    ctx.font = '9px monospace';
    ctx.textBaseline = 'middle';
    for (let g = 0; g <= 4; g++) {
      const yy = padT + (plotH / 4) * g;
      ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(padL + plotW, yy); ctx.stroke();
      const val = max - (span + 2 * pad) * (g / 4);
      ctx.fillText(val.toFixed(decRef.current), padL + plotW + 6, yy);
    }

    // свечи
    const n = view.length;
    const cw = plotW / n;
    const bw = Math.max(2, cw * 0.62);
    view.forEach((c, i) => {
      const cx = padL + cw * i + cw / 2;
      const up = c.c >= c.o;
      const col = up ? GREEN : RED;
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(cx, yOf(c.h)); ctx.lineTo(cx, yOf(c.l)); ctx.stroke();
      const yo = yOf(c.o), yc = yOf(c.c);
      const top = Math.min(yo, yc);
      const hgt = Math.max(1.5, Math.abs(yc - yo));
      ctx.fillRect(cx - bw / 2, top, bw, hgt);
    });

    // линии входа активных ставок (зелёная — BUY, красная — SELL)
    for (const b of betsRef.current) {
      if (b.entryPrice == null) continue;
      const y = yOf(b.entryPrice);
      ctx.strokeStyle = b.direction === 'sell' ? 'rgba(239,83,80,0.85)' : 'rgba(75,224,138,0.85)';
      ctx.setLineDash([5, 4]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
      ctx.setLineDash([]);
    }

    // текущая цена
    const yp = yOf(priceRef.current);
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.setLineDash([2, 3]);
    ctx.beginPath(); ctx.moveTo(padL, yp); ctx.lineTo(padL + plotW, yp); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffd76a';
    ctx.fillRect(padL + plotW, yp - 8, padR - 4, 16);
    ctx.fillStyle = '#0e1524'; ctx.font = 'bold 9px monospace';
    ctx.fillText(priceRef.current.toFixed(decRef.current), padL + plotW + 4, yp);

    // Обратный отсчёт до закрытия текущей свечи — тикает по выбранному таймфрейму
    // (5 сек / 15 сек / … / 1 час). Плашка прямо под ценником, «плавает» вместе с ценой.
    const f = formingRef.current;
    if (f) {
      const tf = candleTfRef.current;
      const leftMs = Math.max(0, f.startedAt + tf * 1000 - now());
      const leftS = Math.ceil(leftMs / 1000);
      const cdTxt = leftS >= 60
        ? `${Math.floor(leftS / 60)}:${String(leftS % 60).padStart(2, '0')}`
        : `${leftS}s`;
      const cdY = yp + 8;
      ctx.fillStyle = 'rgba(255,215,106,0.16)';
      ctx.fillRect(padL + plotW, cdY, padR - 4, 14);
      ctx.strokeStyle = 'rgba(255,215,106,0.55)'; ctx.lineWidth = 1;
      ctx.strokeRect(padL + plotW + 0.5, cdY + 0.5, padR - 5, 13);
      ctx.fillStyle = '#ffd76a'; ctx.font = 'bold 9px monospace';
      ctx.fillText(cdTxt, padL + plotW + 5, cdY + 7);
    }
  }, []);

  // ── Опрос живого фида MM для ресурс-пар (график «привязан» к маркет-мейкерам) ──
  useEffect(() => {
    if (!pairCfg.sim) return;
    let stopped = false;
    const pull = async () => {
      try {
        const d = await api.marketPriceFeed(selectedPair, candleTfSec, true);
        if (stopped || !d || !Array.isArray(d.candles) || !d.candles.length) return;
        const cs = d.candles;
        const last = cs[cs.length - 1];
        candlesRef.current = cs.slice(0, -1).map(c => ({ o: c.o, h: c.h, l: c.l, c: c.c }));
        formingRef.current = { o: last.o, h: last.h, l: last.l, c: last.c, ticks: 0, startedAt: last.t };
        priceRef.current = d.price;
        draw();
      } catch (e) { /* ignore */ }
    };
    pull();
    const id = setInterval(pull, 1200);
    return () => { stopped = true; clearInterval(id); };
  }, [selectedPair, candleTfSec, pairCfg.sim, draw]);

  // ── Тик рынка: свободное случайное блуждание, свеча закрывается по РЕАЛЬНОМУ времени ──
  // Для ресурс-пар цену/свечи задаёт сервер (фид MM) — тут только перерисовка.
  useEffect(() => {
    const id = setInterval(() => {
      if (simRef.current) { draw(); return; }
      let p = priceRef.current + (Math.random() - 0.5) * 0.008;
      if (p < 0.2) p = 0.2;
      priceRef.current = p;

      const f = formingRef.current;
      if (f) {
        f.c = p; f.h = Math.max(f.h, p); f.l = Math.min(f.l, p); f.ticks++;
        // свеча закрывается по РЕАЛЬНЫМ часам (сетка таймфрейма), а не от момента открытия:
        // 1мин → каждая свеча на границе минуты, 5сек → на :00/:05/:10 и т.д.
        if (now() - f.startedAt >= candleTfRef.current * 1000) {
          candlesRef.current.push({ o: f.o, h: f.h, l: f.l, c: f.c });
          if (candlesRef.current.length > MAX_CANDLES) candlesRef.current.shift();
          formingRef.current = { o: p, h: p, l: p, c: p, ticks: 0, startedAt: candleStart(candleTfRef.current) };
        }
      }
      draw();
    }, STEP_MS);
    return () => clearInterval(id);
  }, [draw]);

  // ── Щипок пальцами: приблизить/отдалить график (меняем число видимых свечей) ──
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let pinch = null;
    const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onStart = (e) => {
      if (e.touches.length === 2) { pinch = { d: dist(e.touches), z: zoomRef.current }; }
    };
    const onMove = (e) => {
      if (e.touches.length === 2 && pinch) {
        e.preventDefault();
        const d = dist(e.touches);
        if (d > 0) {
          const ratio = d / pinch.d;         // развели пальцы (ratio>1) → приблизить → меньше свечей
          let z = pinch.z / ratio;
          z = Math.max(MIN_ZOOM, Math.min(MAX_CANDLES, z));
          zoomRef.current = z;
          draw();
        }
      }
    };
    const onEnd = (e) => { if (e.touches.length < 2) pinch = null; };
    canvas.addEventListener('touchstart', onStart, { passive: false });
    canvas.addEventListener('touchmove', onMove, { passive: false });
    canvas.addEventListener('touchend', onEnd);
    canvas.addEventListener('touchcancel', onEnd);
    return () => {
      canvas.removeEventListener('touchstart', onStart);
      canvas.removeEventListener('touchmove', onMove);
      canvas.removeEventListener('touchend', onEnd);
      canvas.removeEventListener('touchcancel', onEnd);
    };
  }, [draw]);

  // ── Менеджер закрытия ставок: как только у ставки вышел таймер — закрываем на сервере ──
  useEffect(() => {
    const settleOne = async (b) => {
      // exitPrice = видимая цена графика в момент закрытия свечи ставки.
      // Сервер сравнит её со входом → исход совпадает с тем, что видит игрок.
      const exitPrice = priceRef.current;
      let settled;
      try { settled = await api.binarySettle(b.id, exitPrice); }
      catch (e) {
        await new Promise(r => setTimeout(r, 600));
        try { settled = await api.binarySettle(b.id, exitPrice); } catch (e2) { settled = null; }
      }
      settlingRef.current.delete(b.id);
      setBets(prev => prev.filter(x => x.id !== b.id));
      if (settled && settled.bet) {
        if (typeof settled.gold === 'number') setGold(settled.gold);
        if (typeof settled.tons === 'number') setTons(settled.tons);
        if (settled.lockedUntil) setLockedUntil(settled.lockedUntil);
        if (settled.tonLockedUntil) setTonLockedUntil(settled.tonLockedUntil);
        const won = settled.bet.win;
        const push = !!settled.bet.push; // откат ровно на отметку входа = возврат ставки
        const payout = settled.bet.payout || 0;
        setResults(prev => [...prev, { id: b.id, win: won, push, payout, amount: b.amount, currency: b.currency || 'gold' }].slice(-4));
        onReloadRef.current?.();
        setTimeout(() => setResults(prev => prev.filter(r => r.id !== b.id)), 3500);
      }
    };
    const id = setInterval(() => {
      setNowTick(t => (t + 1) & 0xffff); // перерисовать отсчёты
      const t = now();
      for (const b of betsRef.current) {
        if (b.confirmed === false) continue; // ещё не подтверждена сервером — реальный id не пришёл
        if (t >= b.settleAt && !settlingRef.current.has(b.id)) {
          settlingRef.current.add(b.id);
          settleOne(b);
        }
      }
    }, 250);
    return () => clearInterval(id);
  }, []);

  // синхронизация баланса с сервером на открытии
  useEffect(() => {
    (async () => {
      try {
        const d = await api.binaryInfo();
        if (d && typeof d.gold === 'number') setGold(d.gold);
        if (d && typeof d.tons === 'number') setTons(d.tons);
        if (d && typeof d.tonUnlocked === 'boolean') setTonUnlocked(d.tonUnlocked);
        if (d && d.lockedUntil) setLockedUntil(d.lockedUntil);
        if (d && d.tonLockedUntil) setTonLockedUntil(d.tonLockedUntil);
        if (d && d.config) {
          setBinTier(d.config.tier ?? 1);
          setPairsUnlocked(!!d.config.pairsUnlocked);
          setHistoryUnlocked(!!d.config.historyUnlocked);
          if (typeof d.config.dailyWinCap === 'number') setGoldWinCap(d.config.dailyWinCap);
          if (typeof d.config.maxConcurrent === 'number') setMaxConcurrent(d.config.maxConcurrent);
          if (typeof d.config.payout === 'number') setPayoutGoldTon(d.config.payout);
          if (typeof d.config.payoutResource === 'number') setPayoutResource(d.config.payoutResource);
          setTonCfg({
            unlockFee: d.config.tonUnlockFee ?? 1,
            minBet: d.config.tonMinBet ?? 0.1,
            maxBet: d.config.tonMaxBet ?? 5,
            payout: d.config.tonPayout ?? 0.9,
            dailyWinCap: d.config.tonDailyWinCap ?? 10,
            disabledTon: !!d.config.tonDisabled,
          });
          if (d.config.tonDisabled) setCurrency('gold');
        }
      }
      catch (e) { /* ignore */ }
    })();
  }, []);

  // Реальные котировки наших ММ уже идут на все торгуемые пары (Olegka 2026-08-22) —
  // ресурс-пары доступны при тире 2+ отдела «Бинарка», GOLD/GRAM всегда (тир 1).
  const multiPairs = pairsUnlocked;
  const visiblePairs = multiPairs ? PAIRS : PAIRS.filter(p => p.key === 'gold_ton');
  // Если ресурс-пара недоступна (не хватает штата) — вернуться на GOLD/GRAM.
  useEffect(() => {
    if (!pairsUnlocked && selectedPair !== 'gold_ton') setSelectedPair('gold_ton');
  }, [pairsUnlocked, selectedPair]);

  const loadHistory = async () => {
    try {
      const d = await api.binaryHistory();
      setHistory(d.history || []);
      setShowHistory(true);
    } catch (e) { setError(e?.data?.error || e.message || t('binx.errLoadHistory')); }
  };

  const surplus = isTon ? tons : Math.max(0, gold - FLOOR);
  const minBet = isTon ? tonCfg.minBet : 100;

  const unlockTon = async () => {
    setError(null);
    setTonUnlocking(true);
    try {
      const r = await api.binaryTonUnlock();
      if (typeof r?.tons === 'number') setTons(r.tons);
      setTonUnlocked(true);
    } catch (e) {
      setError(e?.data?.error || e.message || t('binx.errUnlockTon'));
    } finally { setTonUnlocking(false); }
  };

  const placeBet = async (direction) => {
    setError(null);
    // GRAM-ставки закрыты, пока не оплачена разблокировка.
    if (isTon && !tonUnlocked) { setError(t('binx.errUnlockTonFee', { fee: fmtTon(tonCfg.unlockFee) })); return; }
    const amt = isTon ? +(+amount).toFixed(4) : Math.floor(+amount);
    if (!(amt >= minBet)) { setError(isTon ? t('binx.errMinBetTon', { min: fmtTon(tonCfg.minBet) }) : t('binx.errMinBet')); return; }
    if (isTon && amt > tonCfg.maxBet) { setError(t('binx.errMaxBetTon', { max: fmtTon(tonCfg.maxBet) })); return; }
    if (isTon ? (tons - amt < 0) : (gold - amt < FLOOR)) {
      setError(isTon ? t('binx.errNoTon') : t('binx.errMinBalance', { amount: fmt(FLOOR) }));
      return;
    }

    // Фиксируем вход по видимой цене графика и шлём её серверу — по ней и входу
    // будет считаться исход (совпадает с линией входа на графике).
    const entryPrice = priceRef.current;
    const startAt = now();
    const betCurrency = currency;

    // Мгновенно показываем ставку и локально списываем баланс — без ожидания ответа сервера.
    // Реальный id придёт в фоне и подменит временный; пока confirmed:false — менеджер её не закрывает.
    const tempId = `tmp-${direction}-${startAt}`;
    if (isTon) setTons(v => +(v - amt).toFixed(4)); else setGold(g => g - amt);
    setBets(prev => [...prev, {
      id: tempId,
      direction,
      amount: amt,
      currency: betCurrency,
      durationSec,
      entryPrice,
      settleAt: startAt + durationSec * 1000,
      confirmed: false,
    }]);

    // Подтверждаем ставку на сервере в фоне.
    try {
      const resp = await api.binaryPlace(direction, durationSec, amt, entryPrice, isTon ? 'gold_ton' : selectedPair, betCurrency);
      const b = resp.bet;
      if (typeof resp.gold === 'number') setGold(resp.gold);
      if (typeof resp.tons === 'number') setTons(resp.tons);
      setBets(prev => prev.map(x => x.id === tempId ? {
        ...x,
        id: b.id,
        amount: b.amount,
        currency: b.currency || betCurrency,
        durationSec: b.durationSec,
        settleAt: startAt + b.durationSec * 1000,
        confirmed: true,
      } : x));
    } catch (e) {
      // Ошибка — откатываем оптимистичную ставку и возвращаем баланс.
      setBets(prev => prev.filter(x => x.id !== tempId));
      if (isTon) setTons(v => +(v + amt).toFixed(4)); else setGold(g => g + amt);
      // Достигнут дневной лимит выигрыша → закрыто на 24 часа.
      if (e?.status === 423 && e?.data?.lockedUntil) { setLockedUntil(e.data.lockedUntil); return; }
      if (e?.status === 423 && e?.data?.tonLockedUntil) { setTonLockedUntil(e.data.tonLockedUntil); return; }
      if (e?.status === 423 && e?.data?.needUnlock) { setTonUnlocked(false); setError(e?.data?.error || t('binx.errUnlockTonShort')); return; }
      setError(e?.data?.error || e.message || t('binx.errPlaceBet'));
    }
  };

  // ✕2 — удвоить текущую ставку
  const doubleAmount = () => {
    if (isTon) {
      const cur = +amount || 0;
      let next = cur > 0 ? cur * 2 : tonCfg.minBet;
      next = Math.min(next, surplus, tonCfg.maxBet);
      setAmount(String(+next.toFixed(4)));
      return;
    }
    const cur = Math.floor(+amount) || 0;
    let next = cur > 0 ? cur * 2 : 1000;
    if (next > surplus) next = surplus;
    if (next < 100) next = Math.min(100, surplus);
    setAmount(String(Math.max(0, Math.floor(next))));
  };

  // −✕2 — уменьшить ставку вдвое
  const halveAmount = () => {
    if (isTon) {
      const next = (+amount || 0) / 2;
      setAmount(next >= tonCfg.minBet ? String(+next.toFixed(4)) : '');
      return;
    }
    const cur = Math.floor(+amount) || 0;
    const next = Math.floor(cur / 2);
    setAmount(next >= 100 ? String(next) : '');
  };

  // МАХ — поставить весь доступный баланс (для GRAM — не выше макс. ставки)
  const maxAmount = () => {
    if (isTon) { setAmount(String(+Math.min(surplus, tonCfg.maxBet).toFixed(4))); return; }
    setAmount(String(Math.max(0, Math.floor(surplus))));
  };

  // Компактная встроенная клавиатура (чтобы не открывалась системная и не перекрывала ввод нижней панелью)
  const padPress = (d) => {
    setAmount(prev => {
      // Десятичная точка — только для GRAM и только одна.
      if (d === '.') { if (!isTon || prev.includes('.')) return prev; return prev === '' ? '0.' : prev + '.'; }
      let next = (prev + String(d));
      if (!next.includes('.')) next = next.replace(/^0+(?=\d)/, '');
      // Ограничим до 4 знаков после точки для GRAM.
      if (isTon && next.includes('.')) { const [i, f] = next.split('.'); next = i + '.' + (f || '').slice(0, 4); }
      return next.length > 12 ? prev : next;
    });
  };
  const padBackspace = () => setAmount(prev => prev.slice(0, -1));
  const padClear = () => setAmount('');

  // Дневной лимит выигрыша: при достижении потолка прибыли Бинарка закрывается и идёт
  // обратный отсчёт 24 часа. Лимит раздельный: голд-лок не мешает ставкам в GRAM и наоборот.
  const activeLockUntil = isTon ? tonLockedUntil : lockedUntil;
  const isLocked = activeLockUntil > now();
  const lockLeftMs = Math.max(0, activeLockUntil - now());
  const lockLeft = () => {
    const s = Math.ceil(lockLeftMs / 1000);
    const hh = Math.floor(s / 3600);
    const mm = Math.floor((s % 3600) / 60);
    const ss = s % 60;
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  };

  if (isLocked) {
    return (
      <div className="bo-overlay" onClick={onClose}>
        <div className="bo-panel bo-panel--locked" onClick={e => e.stopPropagation()}>
          <button className="bo-close" onClick={onClose}>✕</button>
          <div className="bo-title">📈 {t('binx.title')}</div>
          <div className="bo-locked">
            <div className="bo-locked__icon">🔒</div>
            <div className="bo-locked__head">{t('binx.lockedHead')}</div>
            <div className="bo-locked__desc">
              {t('binx.lockedDesc', { amount: isTon ? `${fmtTon(tonCfg.dailyWinCap)} GRAM` : `${fmt(goldWinCap)} ${t('binx.goldUnit')}` })}
            </div>
            <div className="bo-locked__timer">{lockLeft()}</div>
            <div className="bo-locked__hint">{t('binx.lockedHint')}</div>
          </div>
        </div>
      </div>
    );
  }

  // Отдел «Бинарка» не укомплектован (тир 0) — торговля закрыта.
  if (binTier === 0) {
    return (
      <div className="bo-overlay" onClick={onClose}>
        <div className="bo-panel bo-panel--locked" onClick={e => e.stopPropagation()}>
          <button className="bo-close" onClick={onClose}>✕</button>
          <div className="bo-title">📈 {t('binx.title')}</div>
          <div className="bo-locked">
            <div className="bo-locked__icon">🔒</div>
            <div className="bo-locked__head">{t('binx.deptClosedHead')}</div>
            <div className="bo-locked__desc">
              {t('binx.deptClosedDesc1')} <b>10</b> {t('binx.deptClosedDesc2')} <b>{t('binx.deptStaffTab')}</b> {t('binx.deptClosedDesc3')}
            </div>
            <div className="bo-locked__hint">{t('binx.deptTiersHint')}</div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bo-overlay" onClick={onClose}>
      <div className="bo-panel" onClick={e => e.stopPropagation()}>
        <button className="bo-close" onClick={onClose}>✕</button>
        <div className="bo-title">📈 {t('binx.title')}</div>
        {showHistory && (
          <div className="bo-overlay" style={{ zIndex: 60 }} onClick={() => setShowHistory(false)}>
            <div className="bo-panel" onClick={e => e.stopPropagation()} style={{ maxHeight: '82vh', overflowY: 'auto' }}>
              <button className="bo-close" onClick={() => setShowHistory(false)}>✕</button>
              <div className="bo-title">📜 {t('binx.historyTitle')}</div>
              {history.length === 0 ? (
                <div style={{ textAlign: 'center', color: '#888', padding: 16, fontSize: 13 }}>{t('binx.historyEmpty')}</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '4px 2px' }}>
                  {history.map((h, i) => (
                    <div key={h.id || i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8,
                      padding: '8px 10px', borderRadius: 8,
                      border: `1px solid ${h.push ? 'rgba(158,158,158,.4)' : h.win ? 'rgba(38,166,154,.4)' : 'rgba(239,83,80,.4)'}`,
                      background: h.push ? 'rgba(158,158,158,.08)' : h.win ? 'rgba(38,166,154,.08)' : 'rgba(239,83,80,.08)' }}>
                      <span style={{ fontSize: 12, color: '#cfd6e0' }}>
                        {h.direction === 'sell' ? "▼ " + trx("ПРОДАТЬ") : "▲ " + trx("КУПИТЬ")} · {fmt(h.amount)} · {h.durationSec}{t('binx.secSuffix')}
                      </span>
                      <span style={{ fontSize: 13, fontWeight: 700, color: h.push ? '#b0b0b0' : h.win ? '#26a69a' : '#ef5350' }}>
                        {h.push ? `🔄 ±0 (${t('binx.pushLabel')})` : h.win ? `✅ +${fmt((h.payout || 0) - h.amount)}` : `❌ −${fmt(h.amount)}`}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
        <div className="bo-pair">
          {multiPairs && !isTon ? (
            <button
              className="bo-pair__name bo-pair__name--btn"
              onClick={() => setPairMenuOpen(v => !v)}
            >
              {pairCfg.label} <span className="bo-pair__caret">▾</span>
            </button>
          ) : (
            <span className="bo-pair__name">{trx("Голд / GRAM")}</span>
          )}
          <span className="bo-pair__bal">{isTon ? <>💎 {fmtTon(tons)}</> : <>💰 {fmt(gold)}</>}</span>
          {historyUnlocked && (
            <button type="button" className="bo-pair__name bo-pair__name--btn" style={{ marginLeft: 8, fontSize: 12 }} onClick={loadHistory}>
              📜 {t('binx.historyBtn')}
            </button>
          )}
          {multiPairs && !isTon && pairMenuOpen && (
            <div className="bo-pair__menu">
              {visiblePairs.map(p => {
                const pct = Math.round((p.key === 'gold_ton' ? payoutGoldTon : payoutResource) * 100);
                return (
                  <button
                    key={p.key}
                    className={`bo-pair__opt ${p.key === selectedPair ? 'active' : ''}`}
                    onClick={() => { setSelectedPair(p.key); setPairMenuOpen(false); }}
                  >
                    <span className="bo-pair__opt-label">{p.label}</span>
                    <span className="bo-pair__opt-pct">{t('binx.payoutLabel', { pct })}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Валюта ставки: GOLD / GRAM (Olegka 2026-08-24) */}
        <div className="bo-curr">
          <button
            type="button"
            className={`bo-curr__btn ${!isTon ? 'active' : ''}`}
            onClick={() => setCurrency('gold')}
          >💰 {trx("Голд")}</button>
          {/* Олег 09.12: ставки в GRAM убраны, бинарка только на голду (сервер отдаёт config.tonDisabled) */}
          {!tonCfg.disabledTon && (
          <button
            type="button"
            className={`bo-curr__btn bo-curr__btn--ton ${isTon ? 'active' : ''}`}
            onClick={() => { setCurrency('ton'); setSelectedPair('gold_ton'); setAmount(''); }}
          >💎 GRAM</button>
          )}
        </div>
        {isTon && !tonUnlocked && (
          <div className="bo-ton-unlock">
            <div className="bo-ton-unlock__desc">
              {t('binx.tonUnlockDesc', { fee: fmtTon(tonCfg.unlockFee), pct: Math.round(tonCfg.payout * 100), cap: fmtTon(tonCfg.dailyWinCap) })}
            </div>
            <button
              type="button"
              className="bo-ton-unlock__btn"
              disabled={tonUnlocking || tons < tonCfg.unlockFee}
              onClick={unlockTon}
            >
              {tonUnlocking ? '…' : t('binx.tonUnlockBtn', { fee: fmtTon(tonCfg.unlockFee) })}
            </button>
          </div>
        )}

        {/* Лимит выигрыша — показываем ЗАРАНЕЕ, чтобы игрок знал про потолок до блокировки. */}
        <div className="bo-caplimit">
          ℹ️ {t('binx.capNote', {
            cap: isTon ? `${fmtTon(tonCfg.dailyWinCap)} GRAM` : `${fmt(goldWinCap)} ${t('binx.goldUnit')}`,
            n: maxConcurrent,
          })}
        </div>

        <div className="bo-chart-wrap">
          <canvas ref={canvasRef} width={340} height={220} className="bo-canvas" />
          {bets.length > 0 && (
            <div className="bo-countdown">
              {bets.map(b => {
                const left = Math.max(0, Math.ceil((b.settleAt - now()) / 1000));
                return (
                  <div key={b.id} className={`bo-cd-badge bo-cd-badge--${b.direction}`}>
                    {b.direction === 'sell' ? '▼' : '▲'} {b.currency === 'ton' ? `${fmtTon(b.amount)} 💎` : fmt(b.amount)} · {left}s
                  </div>
                );
              })}
            </div>
          )}
          {results.length > 0 && (
            <div className="bo-toasts">
              {results.map(r => (
                <div key={r.id} className={`bo-toast bo-toast--${r.push ? 'push' : r.win ? 'win' : 'lose'}`}>
                  {r.push
                    ? <>🔄 {t('binx.pushToast')} · {r.currency === 'ton' ? <>{fmtTon(r.amount)} 💎 GRAM</> : <>{fmt(r.amount)} {t('binx.goldUnit')}</>}</>
                    : r.currency === 'ton'
                    ? (r.win
                        ? <>✅ +{fmtTon(r.payout - r.amount)} 💎 GRAM</>
                        : <>❌ −{fmtTon(r.amount)} 💎 GRAM</>)
                    : (r.win
                        ? <>✅ +{fmt(r.payout - r.amount)} {t('binx.goldUnit')}</>
                        : <>❌ −{fmt(r.amount)} {t('binx.goldUnit')}</>)}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bo-tf-label">🕯️ {t('binx.candleTfLabel')}</div>
        <div className="bo-tf">
          {CANDLE_TFS.map(d => (
            <button
              key={d.sec}
              className={`bo-tf__btn ${candleTfSec === d.sec ? 'active' : ''}`}
              onClick={() => setCandleTfSec(d.sec)}
            >{t(`binx.${d.tk}`)}</button>
          ))}
        </div>

        <div className="bo-tf-label">⏱️ {t('binx.betTimerLabel')}</div>
        <div className="bo-tf">
          {DURATIONS.map(d => (
            <button
              key={d.sec}
              className={`bo-tf__btn ${durationSec === d.sec ? 'active' : ''}`}
              onClick={() => setDurationSec(d.sec)}
            >{t(`binx.${d.tk}`)}</button>
          ))}
        </div>

        <div className="bo-amount">
          <input
            type="text" inputMode="none" readOnly
            value={amount}
            onFocus={e => e.target.blur()}
            onClick={() => setPadOpen(v => !v)}
            placeholder={isTon ? t('binx.betPlaceholderTon', { max: fmtTon(Math.min(surplus, tonCfg.maxBet)) }) : t('binx.betPlaceholder', { amount: fmt(surplus) })}
          />
          <button className="bo-max bo-max--half" onClick={halveAmount}>−✕2</button>
          <button className="bo-max" onClick={doubleAmount}>✕2</button>
          <button className="bo-max bo-max--full" onClick={maxAmount}>{t('binx.maxBtn')}</button>
        </div>

        {padOpen && (
          <div className="bo-pad">
            {/* Раскладка 5 в ряд: два ряда цифр + ряд функций — низкая клавиатура,
                чтобы кнопки SELL/BUY оставались видимыми над нижней панелью. */}
            {[1,2,3,4,5,6,7,8,9,0].map(d => (
              <button key={d} className="bo-pad__key" onClick={() => padPress(d)}>{d}</button>
            ))}
            {isTon && (
              <button className="bo-pad__key" onClick={() => padPress('.')}>.</button>
            )}
            <button className="bo-pad__key bo-pad__key--fn bo-pad__key--clear" onClick={padClear}>C</button>
            <button className="bo-pad__key bo-pad__key--fn bo-pad__key--back" onClick={padBackspace}>⌫ {t('binx.padErase')}</button>
          </div>
        )}

        {error && <div className="bo-error">{error}</div>}

        <div className="bo-actions">
          <button className="bo-btn bo-btn--sell" onClick={() => placeBet('sell')}>
            <span className="bo-btn__arrow">▼</span> {trx("ПРОДАТЬ")}
          </button>
          <button className="bo-btn bo-btn--buy" onClick={() => placeBet('buy')}>
            <span className="bo-btn__arrow">▲</span> {trx("КУПИТЬ")}
          </button>
        </div>
      </div>
    </div>
  );
}
