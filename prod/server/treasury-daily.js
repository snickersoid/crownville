import db from './db.js';
import { tt } from './_ticktimer.js';

// ─── Дневной срез казны игры (SYSTEM) + Бинарки — только для владельца ───
// SYSTEM-аккаунт («🏛️ Рынок») копит ВСЕ игровые стоки: постройки, апгрейды,
// исследования, бусты, комиссии рынка, магазин, VIP, крутки колеса, ставки
// казино (crash/mines/plinko/ladder) и т.д. Казино-выплаты его дебетуют.
// Бинарка ОТ казны отдельная (свой счётчик binaryFlow, золото-эмиссия).
//
// SYSTEM — накопительный баланс без разбивки по дням, поэтому «за сегодня»
// из него не вытащить. Тут мы раз в N минут пишем срез (open — первый за день,
// close — последний). Дневная дельта = close − open = сколько золота/ресурсов
// казна вобрала за день (= сколько люди заплатили игре минус выплаты казино).
const KEY = 'treasuryDailySnaps';
const MAX_DAYS = 45;
const SNAP_INTERVAL_MS = 5 * 60 * 1000;

function dayKey(ms) {
  return new Date(ms).toISOString().slice(0, 10); // YYYY-MM-DD (UTC)
}

function currentSnap(nowMs) {
  const sys = db.getPlayer('SYSTEM');
  const r = (sys && sys.resources) || {};
  const bf = db.getSetting('binaryFlow') || {};
  return {
    at: nowMs,
    gold: Math.round(r.gold || 0),
    food: Math.round(r.food || 0),
    wood: Math.round(r.wood || 0),
    ore: Math.round(r.ore || 0),
    tons: +(((sys && sys.tons) || 0)).toFixed(2),
    binBet: bf.totalBetGold || 0,
    binPayout: bf.totalPayoutGold || 0,
    binBetCount: bf.betCount || 0,
    binWinCount: bf.winCount || 0,
  };
}

// Записать срез. open фиксируется первым за день, close перезаписывается.
// Пропускаем, пока казна не загружена в память (иначе open=нули и дневная
// дельта ошибочно = всему накопленному балансу).
export function snapshotTreasury(nowMs = Date.now()) {
  try {
    const sys = db.getPlayer('SYSTEM');
    if (!sys || !sys.resources || !((sys.resources.gold || 0) > 0 || (sys.tons || 0) > 0)) {
      return db.getSetting(KEY) || {};
    }
    const snap = currentSnap(nowMs);
    const all = db.getSetting(KEY) || {};
    const dk = dayKey(nowMs);
    if (!all[dk]) all[dk] = { open: snap, close: snap };
    else all[dk].close = snap;
    const days = Object.keys(all).sort();
    while (days.length > MAX_DAYS) delete all[days.shift()];
    db.setSetting(KEY, all);
    return all;
  } catch (e) {
    console.error('[treasury-daily] snapshot error:', e.message);
    return db.getSetting(KEY) || {};
  }
}

// Дневная дельта (по умолчанию — сегодня, UTC).
export function getTreasuryDaily(dk = dayKey(Date.now())) {
  const all = db.getSetting(KEY) || {};
  const d = all[dk];
  if (!d) return { day: dk, hasData: false };
  const o = d.open, c = d.close;
  const bet = (c.binBet || 0) - (o.binBet || 0);
  const payout = (c.binPayout || 0) - (o.binPayout || 0);
  return {
    day: dk,
    hasData: true,
    // Приток в казну за день (сколько люди заплатили игре − выплаты казино):
    sinks: {
      gold: (c.gold || 0) - (o.gold || 0),
      food: (c.food || 0) - (o.food || 0),
      wood: (c.wood || 0) - (o.wood || 0),
      ore: (c.ore || 0) - (o.ore || 0),
      tons: +(((c.tons || 0) - (o.tons || 0))).toFixed(2),
    },
    // Бинарка ОТС за день (золото): net<0 = игра доплатила игрокам (эмиссия).
    binary: {
      bet, payout, net: bet - payout,
      betCount: (c.binBetCount || 0) - (o.binBetCount || 0),
      winCount: (c.binWinCount || 0) - (o.binWinCount || 0),
    },
    // Текущий полный баланс казны (накопительный, с начала игры).
    balanceNow: { gold: c.gold, food: c.food, wood: c.wood, ore: c.ore, tons: c.tons },
  };
}

// Стартуем периодический срез (open за день фиксируется у первого тика).
snapshotTreasury();
setInterval(() => tt('treasurySnapshot', () => snapshotTreasury()), SNAP_INTERVAL_MS).unref();
