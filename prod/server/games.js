// ═══════════════════════════════════════════════════════════════════════════
//  CASINO MINI-GAMES — Crash / Mines / Plinko / Ladder
//
//  House-banked games (the SYSTEM treasury is the counterparty):
//   - On bet:    player -bet,  creditSystem(+bet)   — stake goes into treasury
//   - On payout: player +win,  debitSystem(+win)    — paid out of treasury
//  Net flow over time == house edge == a sink. No NPC/bot emission.
//
//  Provably-fair: every outcome derives from HMAC-SHA256(serverSeed, msg).
//   - Solo games (mines/ladder) commit a serverSeed HASH at start and REVEAL
//     the seed on bust/cash-out so the player can verify the board.
//   - Crash commits the round seed hash at the betting phase, reveals at crash.
//   - Plinko is instant: seed + hash are revealed with the result.
//
//  Feature-flagged: routes are mounted only when GAMES_ENABLED === 'true'
//  (stage on, prod off by default).
// ═══════════════════════════════════════════════════════════════════════════

import { getGoldPerTon } from './gold-pricing.js';
import crypto from 'crypto';
import db from './db.js';
import { creditSystem, debitSystem } from './system-treasury.js';

// ─── Config ────────────────────────────────────────────────────────────────

// 2026-09-08: поднято 5% -> 8% по решению владельца. Игры и на 5% были в минус
// для игрока (RTP 95%), но запас по дисперсии был мал: Crash на живых раундах
// уходил в минус для дома при математически верной модели. Восемь процентов
// сохраняют игру играбельной и делают просадку дома маловероятной.
// Меняется одной переменной окружения, если решим вернуть.
export const HOUSE_EDGE = Number(process.env.GAMES_HOUSE_EDGE ?? 0.10);

// Allowed bet currencies. Resources are the F2P/sink path; TON is the donate
// path. Extendable to food/wood/ore later without touching game logic.
export const CURRENCIES = ['gold', 'tons'];

// Олег 20.12: GRAM от 0,01 до 2; голда — те же суммы по курсу игры (getGoldPerTon, курс того сервера, где
// идёт игра). Лимиты голды и потолок выигрыша в голде считаются на каждый запрос (getBetLimits / getMaxWin).
export const TON_BET = { min: 0.01, max: 2 };
export const BET_LIMITS = {
  gold: { min: 100, max: 100000 }, // старые (до 20.12), не используются
  // TON max lowered 50 → 5 to cap single-payout variance (a ×166 plinko on a
  // 50 TON bet was an 8 320 TON swing; now bounded to ~830 TON).
  // 2026-09-08: 5 -> 2. Крупная ставка это не «интереснее», это шире качели.
  // На двойках тот же дневной оборот проходит вдвое большим числом раундов,
  // и преимущество дома успевает сработать, а не тонет в дисперсии.
  tons: { min: 0.1, max: 2 },
};
export function getBetLimits() {
  const g = getGoldPerTon();
  return { gold: { min: Math.ceil(TON_BET.min * g), max: Math.floor(TON_BET.max * g) }, tons: { ...TON_BET } };
}

// SECURITY — absolute payout ceiling per single game, independent of the
// multiplier. Bounds the real-money exposure of the payout wallet: even a
// max-bet × max-multiplier hit can never drain more than this in one go.
// (e.g. plinko ×166 on a 5 TON bet would be 830 TON → capped to 50.)
export function getMaxWin() { return { gold: Math.floor(MAX_WIN.tons * getGoldPerTon()), tons: MAX_WIN.tons }; }
export const MAX_WIN = {
  gold: 5_000_000,
  // 2026-09-08: 50 -> 20. Обрезаем хвост: один удачный раунд больше не даёт
  // выигрыш размером с суточный лимит ставок.
  tons: 20,
};

// SECURITY — circuit breaker: max TON a single player may wager per UTC day
// across all games combined. Stops a discovered edge (or a whale) from
// grinding unbounded volume through the treasury / payout wallet.
export const DAILY_TON_WAGER_CAP = 100;

// 2026-09-08 ОБЩИЙ лимит на связку аккаунтов. Персональный лимит обходится
// простым способом: завести шесть аккаунтов и получить шесть лимитов. Считаем
// оборот ещё и по «связке»: приглашённые одним человеком плюс он сам.
// Ставка засчитывается в ДВЕ корзины — в связку пригласившего и в собственную
// связку игрока (он ведь и сам может быть пригласившим). Превышение любой из
// них закрывает ставку.
export const DAILY_TON_GROUP_CAP = Number(process.env.GAMES_GROUP_TON_CAP ?? 150);

// Минимальный промежуток между TON-ставками одного игрока. В Бинарке пачку из
// двадцати пяти ставок клали за одну секунду: исход общий, поэтому выигрывала
// вся пачка разом. Полсекунды не мешают играть руками и делают пачку невозможной.
export const TON_BET_MIN_GAP_MS = Number(process.env.GAMES_TON_BET_GAP_MS ?? 500);

const CRASH_MAX = 144.0;          // cap multiplier to bound house exposure
const CRASH_BET_MS = 8000;        // betting window
const CRASH_RESULT_MS = 5000;     // show crash result before next round
// Slower curve so players have time to react & tap "Cash out". At 0.06:
// ×1.3 ≈ 4.4s, ×2 ≈ 11.6s, ×3 ≈ 18s. (Was 0.09 — felt impossible to cash.)
const CRASH_GROWTH = 0.06;        // mult(t) = e^(GROWTH * seconds)
const CRASH_TICK_MS = 100;
const CRASH_BOT_NAMES = [
  'Martin', 'Anya K.', 'Diego M.', 'Suki T.', 'Viktor N.', 'Lucia P.',
  'Omar A.', 'Mia Chen', 'Kerem S.', 'Naga Raj', 'Carla Vega', 'Fritz',
];
const BOT_AVATAR_COUNT = 35;

const MINES_TILES = 25;

const LADDER_LEVELS = 8;
const LADDER_DIFF = {
  easy:   { tiles: 4, safe: 3 }, // p = .75
  medium: { tiles: 3, safe: 2 }, // p = .667
  hard:   { tiles: 2, safe: 1 }, // p = .5
};

const PLINKO_ROWS = 12;
// Stake-style relative payout shapes (RTP ~ 0.99); scaled to RTP 0.97 below.
const PLINKO_SHAPE = {
  low:    [10, 3, 1.6, 1.4, 1.1, 1, 0.5, 1, 1.1, 1.4, 1.6, 3, 10],
  medium: [33, 11, 4, 2, 1.1, 0.6, 0.3, 0.6, 1.1, 2, 4, 11, 33],
  high:   [170, 24, 8.1, 2, 0.7, 0.2, 0.2, 0.2, 0.7, 2, 8.1, 24, 170],
};

// ─── Provably-fair helpers ──────────────────────────────────────────────────

function sha256(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function hmac(key, msg) { return crypto.createHmac('sha256', String(key)).update(String(msg)).digest('hex'); }

// Map a hash to a uniform float in [0,1) using 52 bits of entropy.
function hexToUnit(hex) {
  const sub = hex.slice(0, 13);
  return parseInt(sub, 16) / Math.pow(2, 52);
}
function floatAt(serverSeed, clientSeed, nonce, idx) {
  return hexToUnit(hmac(serverSeed, `${clientSeed}:${nonce}:${idx}`));
}
function newSeed() { return crypto.randomBytes(32).toString('hex'); }

// ─── Balance helpers ─────────────────────────────────────────────────────────

// Спендебельный (выводимый) TON = tons - lockedTons (как на рынке/в AMM/Бинарке).
// Olegka 2026-09-18: игровой/компенсационный TON (player.lockedTons — несъёмная
// бронь) НЕ участвует в Ярмарке. Иначе его можно «отмыть» в выводимый TON: ставка
// уменьшает tons (и db-кламп ужимает lockedTons), а выигрыш возвращается уже в
// свободный баланс — так несъёмная бронь утекала в выводимый TON.
function spendableTons(p) {
  const total = Math.max(0, Number(p?.tons) || 0);
  const locked = Math.max(0, Number(p?.lockedTons) || 0);
  return Math.max(0, +(total - locked).toFixed(4));
}

function readBal(p, cur) { return cur === 'tons' ? spendableTons(p) : (p.resources?.[cur] || 0); }

function balanceUpdates(p, cur, delta) {
  // Olegka 2026-08-14: выигрыши на ярмарке (казино) НЕ должны отдавать 20% в
  // «склад грабежа». Помечаем все балансовые апдейты казино флагом _noLootSkim
  // (на списаниях ставки ским и так не срабатывает — он только на приросте).
  if (cur === 'tons') return { tons: Math.max(0, +((p.tons || 0) + delta).toFixed(4)), _noLootSkim: true };
  const res = { ...(p.resources || {}) };
  res[cur] = Math.max(0, +((res[cur] || 0) + delta).toFixed(1));
  return { resources: res, _noLootSkim: true };
}

function validateBet(currency, amount) {
  if (!CURRENCIES.includes(currency)) return 'invalid_currency';
  const lim = getBetLimits()[currency];
  amount = currency === 'tons' ? +(+amount).toFixed(4) : Math.floor(+amount);
  if (!Number.isFinite(amount) || !(amount > 0)) return 'invalid_amount';
  if (amount < lim.min) return `min_bet:${lim.min}`;
  if (amount > lim.max) return `max_bet:${lim.max}`;
  return null;
}

// Clamp a payout to the absolute per-game ceiling. The multiplier already
// carries the house edge; this is a hard backstop on real-money exposure.
function capWin(currency, win) {
  const cap = getMaxWin()[currency];
  if (!cap) return win;
  return win > cap ? cap : win;
}

function utcDay() { return new Date().toISOString().slice(0, 10); }

// Circuit breaker: returns an error string if this TON bet would push the
// player past the daily TON wager cap; otherwise returns the updated
// per-day counter object to persist alongside the bet. No-op for non-TON.
// Корзины связки для игрока: кто его пригласил и он сам.
function groupKeys(player) {
  const own = String(player?.telegramId || player?.id || '');
  const ref = String(player?.referredBy || '');
  const out = [];
  if (own) out.push(own);
  if (ref && ref !== own) out.push(ref);
  return out;
}

const GROUP_DAY_KEY = 'gameDayTonGroups';

function readGroupDay() {
  const today = utcDay();
  let m = null;
  try { m = db.getSetting(GROUP_DAY_KEY); } catch (_) { m = null; }
  if (!m || typeof m !== 'object' || m.day !== today) m = { day: today, w: {} };
  if (!m.w || typeof m.w !== 'object') m.w = {};
  return m;
}

function checkDailyTonWager(player, currency, amount) {
  if (currency !== 'tons') return { counter: null };

  // Пачка ставок в один момент — приём из бинарки. Закрываем на входе.
  const lastAt = Number(player?.lastTonBetAt) || 0;
  if (Date.now() - lastAt < TON_BET_MIN_GAP_MS) {
    return { error: `ton_bet_too_fast:${TON_BET_MIN_GAP_MS}` };
  }

  const today = utcDay();
  const prev = player.gameDayTon && player.gameDayTon.day === today
    ? player.gameDayTon
    : { day: today, wagered: 0 };
  const wagered = +((prev.wagered || 0) + amount).toFixed(4);
  if (wagered > DAILY_TON_WAGER_CAP) return { error: `daily_ton_cap:${DAILY_TON_WAGER_CAP}` };

  // Общий лимит связки: шесть аккаумулятивных аккаунтов больше не дают шесть лимитов.
  const gm = readGroupDay();
  const keys = groupKeys(player);
  for (const k of keys) {
    const next = +((Number(gm.w[k]) || 0) + amount).toFixed(4);
    if (next > DAILY_TON_GROUP_CAP) {
      return { error: `group_ton_cap:${DAILY_TON_GROUP_CAP}` };
    }
  }
  for (const k of keys) gm.w[k] = +((Number(gm.w[k]) || 0) + amount).toFixed(4);
  try { db.setSetting(GROUP_DAY_KEY, gm); } catch (e) { console.error('[games] group cap save:', e.message); }

  return { counter: { day: today, wagered }, betAt: Date.now() };
}

// Net TON the player is "up" from games (won − staked), floored at 0. Mirrors
// freeSpinTonWon: the withdrawal layer gates auto-payout on it so house-money
// TON can never leave the payout wallet without a covering deposit + admin
// review. `net` is positive on a win settlement, negative on a loss.
function bumpGameTon(player, currency, net) {
  if (currency !== 'tons') return undefined;
  const cur = player.gameTonWon || 0;
  return Math.max(0, +(cur + net).toFixed(4));
}

function publicBalances(p) {
  // Показываем в интерфейсе Ярмарки только СПЕНДЕБЕЛЬНЫЙ TON — ровно то, чем можно
  // ставить (несъёмная бронь lockedTons в ставках не участвует).
  return { gold: p?.resources?.gold || 0, tons: spendableTons(p) };
}

// Record a finished game into the player's history (capped, season-agnostic).
function recordHistory(telegramId, entry) {
  const p = db.getPlayer(telegramId);
  if (!p) return;
  const h = p.gamesHistory || [];
  h.push({ ...entry, ts: Math.floor(Date.now() / 1000) });
  if (h.length > 50) h.splice(0, h.length - 50);
  db.updatePlayer(telegramId, { gamesHistory: h });
}

function getBotAvatarUrl(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
  return `/bot-avatars/${(Math.abs(hash) % BOT_AVATAR_COUNT) + 1}.jpg`;
}

export function gamesConfig() {
  return {
    houseEdge: HOUSE_EDGE,
    currencies: CURRENCIES,
    betLimits: getBetLimits(),
    maxWin: getMaxWin(),
    dailyTonWagerCap: DAILY_TON_WAGER_CAP,
    crash: { max: CRASH_MAX, betMs: CRASH_BET_MS, growth: CRASH_GROWTH },
    mines: { tiles: MINES_TILES },
    ladder: { levels: LADDER_LEVELS, difficulties: LADDER_DIFF },
    plinko: { rows: PLINKO_ROWS, risks: Object.keys(PLINKO_SHAPE) },
  };
}

// ═══════════════════════════════════════════════════════════════════════════
//  CRASH — «Полёт василиска» (live shared rounds)
// ═══════════════════════════════════════════════════════════════════════════

function crashPointFromSeed(serverSeed) {
  const u = hexToUnit(hmac(serverSeed, 'crash'));
  if (u < HOUSE_EDGE) return 1.0;
  let m = (1 - HOUSE_EDGE) / (1 - u);
  m = Math.floor(m * 100) / 100;
  return Math.min(Math.max(1.0, m), CRASH_MAX);
}

function multAtElapsed(ms) {
  return +Math.max(1, Math.exp(CRASH_GROWTH * (ms / 1000))).toFixed(2);
}

let crashRound = null;
let crashTick = null;
let crashLast = null;

function createCrashRound() {
  const serverSeed = newSeed();
  return {
    id: crypto.randomBytes(6).toString('hex'),
    serverSeed,
    serverSeedHash: sha256(serverSeed),
    crashPoint: crashPointFromSeed(serverSeed),
    status: 'betting',           // betting → running → crashed
    createdAt: Date.now(),
    startsAt: Date.now() + CRASH_BET_MS,
    runningAt: null,
    crashedAt: null,
    bets: [],                    // { id,name,isBot,currency,amount,auto,cashedAt?,mult?,win? }
  };
}

function seedCrashBots(round) {
  const n = 1 + Math.floor(Math.random() * 3);
  const names = [...CRASH_BOT_NAMES].sort(() => Math.random() - 0.5).slice(0, n);
  for (const name of names) {
    const currency = Math.random() < 0.5 ? 'gold' : 'tons';
    // Amount range must match the chosen currency, otherwise a TON bet can
    // show an absurd gold-sized value (e.g. "3181 TON").
    const amount = currency === 'gold'
      ? 200 + Math.floor(Math.random() * 4000)   // 200–4200 gold
      : +(0.1 + Math.random() * 2).toFixed(2);   // 0.10–2.10 TON
    round.bets.push({
      id: `cbot_${name}`, name, isBot: true,
      currency,
      amount,
      auto: +(1.2 + Math.random() * 6).toFixed(2),
      avatarUrl: getBotAvatarUrl(name),
    });
  }
}

function ensureCrashLoop() {
  if (crashTick) return;
  crashTick = setInterval(crashStep, CRASH_TICK_MS);
  crashTick.unref?.();
}

function crashStep() {
  const now = Date.now();
  if (!crashRound) { crashRound = createCrashRound(); seedCrashBots(crashRound); return; }
  const r = crashRound;

  if (r.status === 'betting') {
    if (now >= r.startsAt) {
      r.status = 'running';
      r.runningAt = now;
    }
    return;
  }

  if (r.status === 'running') {
    const elapsed = now - r.runningAt;
    const cur = multAtElapsed(elapsed);

    // Auto-cashouts (bots + players with auto set) that the rising curve reached.
    for (const b of r.bets) {
      if (b.cashedAt || !b.auto) continue;
      if (cur >= b.auto && b.auto <= r.crashPoint) {
        settleCrashCashout(b, b.auto);
      }
    }

    if (cur >= r.crashPoint) {
      r.status = 'crashed';
      r.crashedAt = now;
      // Anyone not cashed out by now loses (stake already in treasury).
      // Keep the net-TON-won counter honest: a lost TON stake reduces it.
      for (const b of r.bets) {
        if (b.isBot || b.cashedAt) continue;
        // 2026-09-08: проигранный раунд теперь ТОЖЕ попадает в историю. Раньше
        // писался только кэшаут, поэтому в истории Crash было 587 записей и ноль
        // проигрышей: и игрок видел одни победы, и любой аудит по этой истории
        // считал игру убыточной для дома, хотя ставки просто не записывались.
        const p = db.getPlayer(b.id);
        if (!p) continue;
        if (b.currency === 'tons') {
          db.updatePlayer(b.id, { gameTonWon: bumpGameTon(p, 'tons', -b.amount) });
        }
        recordHistory(b.id, {
          game: 'crash', currency: b.currency, bet: b.amount,
          mult: 0, win: 0, delta: -b.amount,
        });
      }
      crashLast = {
        id: r.id, crashPoint: r.crashPoint, serverSeed: r.serverSeed,
        serverSeedHash: r.serverSeedHash, finishedAt: now,
        bets: r.bets.map(publicBet),
      };
      setTimeout(() => {
        crashRound = createCrashRound();
        seedCrashBots(crashRound);
      }, CRASH_RESULT_MS);
    }
    return;
  }
}

function settleCrashCashout(bet, mult) {
  bet.cashedAt = Date.now();
  bet.mult = +mult.toFixed(2);
  bet.win = bet.currency === 'tons'
    ? +(bet.amount * bet.mult).toFixed(4)
    : Math.floor(bet.amount * bet.mult);
  bet.win = capWin(bet.currency, bet.win);
  if (bet.isBot) return;
  const p = db.getPlayer(bet.id);
  if (!p) return;
  const upd = balanceUpdates(p, bet.currency, +bet.win);
  const gt = bumpGameTon(p, bet.currency, bet.win - bet.amount);
  if (gt !== undefined) upd.gameTonWon = gt;
  db.updatePlayer(bet.id, upd);
  debitSystem({ [bet.currency]: bet.win, source: 'crash_win' });
  recordHistory(bet.id, { game: 'crash', currency: bet.currency, bet: bet.amount, mult: bet.mult, win: bet.win, delta: bet.win - bet.amount });
}

function publicBet(b) {
  return {
    id: b.id, name: b.name, isBot: !!b.isBot, avatarUrl: b.avatarUrl || null,
    currency: b.currency, amount: b.amount,
    auto: b.auto || null, mult: b.mult || null, win: b.win || null,
    cashed: !!b.cashedAt,
  };
}

export function getCrashState(telegramId) {
  ensureCrashLoop();
  if (!crashRound) { crashRound = createCrashRound(); seedCrashBots(crashRound); }
  const r = crashRound;
  const now = Date.now();
  const elapsed = r.status === 'running' ? now - r.runningAt : 0;
  const mine = r.bets.find(b => !b.isBot && b.id === String(telegramId)) || null;
  return {
    round: {
      id: r.id,
      status: r.status,
      serverSeedHash: r.serverSeedHash,
      startsInMs: r.status === 'betting' ? Math.max(0, r.startsAt - now) : 0,
      currentMult: r.status === 'running' ? multAtElapsed(elapsed) : (r.status === 'crashed' ? r.crashPoint : 1.0),
      // Let the client interpolate the multiplier locally between polls so we
      // can poll infrequently (avoids rate-limit) yet still animate smoothly.
      elapsedMs: r.status === 'running' ? elapsed : 0,
      growth: CRASH_GROWTH,
      crashPoint: r.status === 'crashed' ? r.crashPoint : null,
      // Countdown to the next round while the crash result is on screen.
      nextInMs: r.status === 'crashed' ? Math.max(0, CRASH_RESULT_MS - (now - r.crashedAt)) : 0,
      bets: r.bets.map(publicBet),
    },
    myBet: mine ? publicBet(mine) : null,
    last: crashLast,
    balances: publicBalances(db.getPlayer(telegramId)),
    limits: getBetLimits(),
  };
}

export function crashBet(telegramId, currency, amount, autoCashout) {
  ensureCrashLoop();
  if (!crashRound) { crashRound = createCrashRound(); seedCrashBots(crashRound); }
  const r = crashRound;
  if (r.status !== 'betting') return { error: 'betting_closed' };

  const verr = validateBet(currency, amount);
  if (verr) return { error: verr };
  amount = currency === 'tons' ? +(+amount).toFixed(4) : Math.floor(+amount);

  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  if (r.bets.some(b => !b.isBot && b.id === String(telegramId))) return { error: 'already_bet' };
  if (readBal(player, currency) < amount) return { error: 'insufficient_balance' };

  // Раунд Crash ОБЩИЙ: точка краха одна на всех, значит ставки связанных
  // аккаунтов в одном раунде выигрывают синхронно. Пускаем от связки одну.
  if (currency === 'tons') {
    const mine = new Set(groupKeys(player));
    for (const b of r.bets) {
      if (b.isBot || b.currency !== 'tons' || b.id === String(telegramId)) continue;
      const other = db.getPlayer(b.id);
      if (!other) continue;
      if (groupKeys(other).some((k) => mine.has(k))) {
        return { error: 'group_already_in_round' };
      }
    }
  }

  const wager = checkDailyTonWager(player, currency, amount);
  if (wager.error) return { error: wager.error };

  const upd = balanceUpdates(player, currency, -amount);
  if (wager.counter) upd.gameDayTon = wager.counter;
  if (wager.betAt) upd.lastTonBetAt = wager.betAt;
  db.updatePlayer(telegramId, upd);
  creditSystem({ [currency]: amount, source: 'crash_bet' });

  let auto = +autoCashout || 0;
  if (auto && auto < 1.01) auto = 0;

  const name = player.displayName || player.username || `#${String(telegramId).slice(-4)}`;
  r.bets.push({ id: String(telegramId), name, isBot: false, currency, amount, auto, avatarUrl: player.avatarUrl || null });

  return { ok: true, state: getCrashState(telegramId) };
}

export function crashCashout(telegramId) {
  if (!crashRound || crashRound.status !== 'running') return { error: 'not_running' };
  const r = crashRound;
  const bet = r.bets.find(b => !b.isBot && b.id === String(telegramId));
  if (!bet) return { error: 'no_bet' };
  if (bet.cashedAt) return { error: 'already_cashed' };
  const mult = multAtElapsed(Date.now() - r.runningAt);
  if (mult >= r.crashPoint) return { error: 'too_late' };
  settleCrashCashout(bet, mult);
  return { ok: true, mult: bet.mult, win: bet.win, state: getCrashState(telegramId) };
}

// ═══════════════════════════════════════════════════════════════════════════
//  MINES — «Подземелье василиска» (solo, commit-reveal, state on player)
// ═══════════════════════════════════════════════════════════════════════════

function minePositions(serverSeed, clientSeed, nonce, bombs) {
  const idx = [...Array(MINES_TILES).keys()];
  for (let i = MINES_TILES - 1; i > 0; i--) {
    const r = floatAt(serverSeed, clientSeed, nonce, MINES_TILES - 1 - i);
    const j = Math.floor(r * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx.slice(0, bombs);
}

function minesMultiplier(bombs, k) {
  const safe = MINES_TILES - bombs;
  if (k <= 0) return 1.0;
  let m = 1;
  for (let i = 0; i < k; i++) m *= (MINES_TILES - i) / (safe - i);
  return +(m * (1 - HOUSE_EDGE)).toFixed(4);
}

function minesPublic(g) {
  return {
    status: g.status, currency: g.currency, bet: g.bet, bombs: g.bombs,
    revealed: g.revealed, multiplier: minesMultiplier(g.bombs, g.revealed.length),
    nextMultiplier: minesMultiplier(g.bombs, g.revealed.length + 1),
    serverSeedHash: g.serverSeedHash,
    ...(g.status !== 'active' ? { bombPositions: g.bombPositions, serverSeed: g.serverSeed } : {}),
  };
}

export function minesStart(telegramId, currency, amount, bombs) {
  bombs = Math.max(1, Math.min(24, Math.floor(+bombs || 3)));
  const verr = validateBet(currency, amount);
  if (verr) return { error: verr };
  amount = currency === 'tons' ? +(+amount).toFixed(4) : Math.floor(+amount);

  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  if (player.gamesActive?.mines?.status === 'active') return { error: 'game_in_progress' };
  if (readBal(player, currency) < amount) return { error: 'insufficient_balance' };

  const wager = checkDailyTonWager(player, currency, amount);
  if (wager.error) return { error: wager.error };

  const serverSeed = newSeed();
  const clientSeed = crypto.randomBytes(8).toString('hex');
  const nonce = (player.gamesNonce || 0) + 1;
  const game = {
    currency, bet: amount, bombs,
    revealed: [], status: 'active',
    serverSeed, serverSeedHash: sha256(serverSeed), clientSeed, nonce,
    bombPositions: minePositions(serverSeed, clientSeed, nonce, bombs),
    startedAt: Date.now(),
  };

  const upd = balanceUpdates(player, currency, -amount);
  upd.gamesActive = { ...(player.gamesActive || {}), mines: game };
  upd.gamesNonce = nonce;
  if (wager.counter) upd.gameDayTon = wager.counter;
  if (wager.betAt) upd.lastTonBetAt = wager.betAt;
  db.updatePlayer(telegramId, upd);
  creditSystem({ [currency]: amount, source: 'mines_bet' });

  return { ok: true, mines: minesPublic(game), balances: publicBalances(db.getPlayer(telegramId)) };
}

export function minesReveal(telegramId, tile) {
  tile = Math.floor(+tile);
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  const g = player.gamesActive?.mines;
  if (!g || g.status !== 'active') return { error: 'no_active_game' };
  if (tile < 0 || tile >= MINES_TILES) return { error: 'bad_tile' };
  if (g.revealed.includes(tile)) return { error: 'already_revealed' };

  if (g.bombPositions.includes(tile)) {
    g.status = 'bust';
    g.bustTile = tile;
    const ga = { ...(player.gamesActive || {}) }; delete ga.mines;
    const bustUpd = { gamesActive: ga };
    const gt = bumpGameTon(player, g.currency, -g.bet);
    if (gt !== undefined) bustUpd.gameTonWon = gt;
    db.updatePlayer(telegramId, bustUpd);
    recordHistory(telegramId, { game: 'mines', currency: g.currency, bet: g.bet, mult: 0, win: 0, delta: -g.bet });
    return { ok: true, bust: true, mines: minesPublic(g), balances: publicBalances(db.getPlayer(telegramId)) };
  }

  g.revealed.push(tile);
  db.updatePlayer(telegramId, { gamesActive: { ...(player.gamesActive || {}), mines: g } });

  // Auto-cashout if all safe tiles cleared.
  if (g.revealed.length >= MINES_TILES - g.bombs) return minesCashout(telegramId);

  return { ok: true, bust: false, mines: minesPublic(g) };
}

export function minesCashout(telegramId) {
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  const g = player.gamesActive?.mines;
  if (!g || g.status !== 'active') return { error: 'no_active_game' };
  if (g.revealed.length === 0) return { error: 'nothing_revealed' };

  const mult = minesMultiplier(g.bombs, g.revealed.length);
  let win = g.currency === 'tons' ? +(g.bet * mult).toFixed(4) : Math.floor(g.bet * mult);
  win = capWin(g.currency, win);
  g.status = 'cashed'; g.win = win; g.finalMult = mult;

  const ga = { ...(player.gamesActive || {}) }; delete ga.mines;
  const upd = balanceUpdates(player, g.currency, +win);
  upd.gamesActive = ga;
  const gt = bumpGameTon(player, g.currency, win - g.bet);
  if (gt !== undefined) upd.gameTonWon = gt;
  db.updatePlayer(telegramId, upd);
  debitSystem({ [g.currency]: win, source: 'mines_win' });
  recordHistory(telegramId, { game: 'mines', currency: g.currency, bet: g.bet, mult, win, delta: win - g.bet });

  return { ok: true, cashed: true, mult, win, mines: minesPublic(g), balances: publicBalances(db.getPlayer(telegramId)) };
}

// ═══════════════════════════════════════════════════════════════════════════
//  LADDER — «Лестница удачи» (solo, commit-reveal)
// ═══════════════════════════════════════════════════════════════════════════

function ladderSafeTiles(serverSeed, clientSeed, nonce, diff) {
  const { tiles, safe } = LADDER_DIFF[diff];
  const rows = [];
  for (let lvl = 0; lvl < LADDER_LEVELS; lvl++) {
    const order = [...Array(tiles).keys()];
    for (let i = tiles - 1; i > 0; i--) {
      const r = floatAt(serverSeed, clientSeed, nonce, lvl * tiles + (tiles - 1 - i));
      const j = Math.floor(r * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    rows.push(order.slice(0, safe).sort((a, b) => a - b));
  }
  return rows;
}

function ladderMultiplier(diff, step) {
  const { tiles, safe } = LADDER_DIFF[diff];
  const p = safe / tiles;
  return +(Math.pow((1 - HOUSE_EDGE) / p, step)).toFixed(4);
}

function ladderPublic(g) {
  const { tiles } = LADDER_DIFF[g.difficulty];
  return {
    status: g.status, currency: g.currency, bet: g.bet, difficulty: g.difficulty,
    tiles, levels: LADDER_LEVELS, step: g.step,
    multiplier: ladderMultiplier(g.difficulty, g.step),
    nextMultiplier: ladderMultiplier(g.difficulty, g.step + 1),
    serverSeedHash: g.serverSeedHash,
    ...(g.status !== 'active' ? { safeTiles: g.safeTiles, serverSeed: g.serverSeed } : {}),
  };
}

export function ladderStart(telegramId, currency, amount, difficulty) {
  difficulty = LADDER_DIFF[difficulty] ? difficulty : 'medium';
  const verr = validateBet(currency, amount);
  if (verr) return { error: verr };
  amount = currency === 'tons' ? +(+amount).toFixed(4) : Math.floor(+amount);

  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  if (player.gamesActive?.ladder?.status === 'active') return { error: 'game_in_progress' };
  if (readBal(player, currency) < amount) return { error: 'insufficient_balance' };

  const wager = checkDailyTonWager(player, currency, amount);
  if (wager.error) return { error: wager.error };

  const serverSeed = newSeed();
  const clientSeed = crypto.randomBytes(8).toString('hex');
  const nonce = (player.gamesNonce || 0) + 1;
  const game = {
    currency, bet: amount, difficulty, step: 0, status: 'active',
    serverSeed, serverSeedHash: sha256(serverSeed), clientSeed, nonce,
    safeTiles: ladderSafeTiles(serverSeed, clientSeed, nonce, difficulty),
    startedAt: Date.now(),
  };

  const upd = balanceUpdates(player, currency, -amount);
  upd.gamesActive = { ...(player.gamesActive || {}), ladder: game };
  upd.gamesNonce = nonce;
  if (wager.counter) upd.gameDayTon = wager.counter;
  if (wager.betAt) upd.lastTonBetAt = wager.betAt;
  db.updatePlayer(telegramId, upd);
  creditSystem({ [currency]: amount, source: 'ladder_bet' });

  return { ok: true, ladder: ladderPublic(game), balances: publicBalances(db.getPlayer(telegramId)) };
}

export function ladderPick(telegramId, tile) {
  tile = Math.floor(+tile);
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  const g = player.gamesActive?.ladder;
  if (!g || g.status !== 'active') return { error: 'no_active_game' };
  const { tiles } = LADDER_DIFF[g.difficulty];
  if (tile < 0 || tile >= tiles) return { error: 'bad_tile' };

  const safeRow = g.safeTiles[g.step] || [];
  if (!safeRow.includes(tile)) {
    g.status = 'bust'; g.bustStep = g.step; g.bustTile = tile;
    const ga = { ...(player.gamesActive || {}) }; delete ga.ladder;
    const bustUpd = { gamesActive: ga };
    const gt = bumpGameTon(player, g.currency, -g.bet);
    if (gt !== undefined) bustUpd.gameTonWon = gt;
    db.updatePlayer(telegramId, bustUpd);
    recordHistory(telegramId, { game: 'ladder', currency: g.currency, bet: g.bet, mult: 0, win: 0, delta: -g.bet });
    return { ok: true, bust: true, pickedTile: tile, ladder: ladderPublic(g), balances: publicBalances(db.getPlayer(telegramId)) };
  }

  g.step += 1;
  db.updatePlayer(telegramId, { gamesActive: { ...(player.gamesActive || {}), ladder: g } });
  if (g.step >= LADDER_LEVELS) return ladderCashout(telegramId);
  return { ok: true, bust: false, pickedTile: tile, ladder: ladderPublic(g) };
}

export function ladderCashout(telegramId) {
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  const g = player.gamesActive?.ladder;
  if (!g || g.status !== 'active') return { error: 'no_active_game' };
  if (g.step === 0) return { error: 'nothing_climbed' };

  const mult = ladderMultiplier(g.difficulty, g.step);
  let win = g.currency === 'tons' ? +(g.bet * mult).toFixed(4) : Math.floor(g.bet * mult);
  win = capWin(g.currency, win);
  g.status = 'cashed'; g.win = win; g.finalMult = mult;

  const ga = { ...(player.gamesActive || {}) }; delete ga.ladder;
  const upd = balanceUpdates(player, g.currency, +win);
  upd.gamesActive = ga;
  const gt = bumpGameTon(player, g.currency, win - g.bet);
  if (gt !== undefined) upd.gameTonWon = gt;
  db.updatePlayer(telegramId, upd);
  debitSystem({ [g.currency]: win, source: 'ladder_win' });
  recordHistory(telegramId, { game: 'ladder', currency: g.currency, bet: g.bet, mult, win, delta: win - g.bet });

  return { ok: true, cashed: true, mult, win, ladder: ladderPublic(g), balances: publicBalances(db.getPlayer(telegramId)) };
}

// ═══════════════════════════════════════════════════════════════════════════
//  PLINKO — instant, provably-fair path
// ═══════════════════════════════════════════════════════════════════════════

function binomialProb(n, k) {
  // C(n,k) / 2^n
  let c = 1;
  for (let i = 0; i < k; i++) c = c * (n - i) / (i + 1);
  return c / Math.pow(2, n);
}

// Scale each shape so RTP == 1 - HOUSE_EDGE.
const PLINKO_TABLE = (() => {
  const out = {};
  for (const [risk, shape] of Object.entries(PLINKO_SHAPE)) {
    let ev = 0;
    for (let j = 0; j <= PLINKO_ROWS; j++) ev += binomialProb(PLINKO_ROWS, j) * shape[j];
    const scale = (1 - HOUSE_EDGE) / ev;
    out[risk] = shape.map(v => +(v * scale).toFixed(3));
  }
  return out;
})();

export function plinkoDrop(telegramId, currency, amount, risk) {
  risk = PLINKO_TABLE[risk] ? risk : 'medium';
  const verr = validateBet(currency, amount);
  if (verr) return { error: verr };
  amount = currency === 'tons' ? +(+amount).toFixed(4) : Math.floor(+amount);

  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  if (readBal(player, currency) < amount) return { error: 'insufficient_balance' };

  const wager = checkDailyTonWager(player, currency, amount);
  if (wager.error) return { error: wager.error };

  const serverSeed = newSeed();
  const clientSeed = crypto.randomBytes(8).toString('hex');
  const nonce = (player.gamesNonce || 0) + 1;

  const path = [];
  let bucket = 0;
  for (let row = 0; row < PLINKO_ROWS; row++) {
    const right = floatAt(serverSeed, clientSeed, nonce, row) < 0.5 ? 0 : 1;
    path.push(right);
    bucket += right;
  }
  const mult = PLINKO_TABLE[risk][bucket];
  let win = currency === 'tons' ? +(amount * mult).toFixed(4) : Math.floor(amount * mult);
  win = capWin(currency, win);

  // Stake in, payout out — net to treasury == house edge.
  const upd = balanceUpdates(player, currency, -amount + win);
  upd.gamesNonce = nonce;
  if (wager.counter) upd.gameDayTon = wager.counter;
  if (wager.betAt) upd.lastTonBetAt = wager.betAt;
  const gt = bumpGameTon(player, currency, win - amount);
  if (gt !== undefined) upd.gameTonWon = gt;
  db.updatePlayer(telegramId, upd);
  creditSystem({ [currency]: amount, source: 'plinko_bet' });
  if (win > 0) debitSystem({ [currency]: win, source: 'plinko_win' });
  recordHistory(telegramId, { game: 'plinko', currency, bet: amount, mult, win, delta: win - amount });

  return {
    ok: true, risk, rows: PLINKO_ROWS, path, bucket, mult, win,
    table: PLINKO_TABLE[risk],
    proof: { serverSeed, serverSeedHash: sha256(serverSeed), clientSeed, nonce },
    balances: publicBalances(db.getPlayer(telegramId)),
  };
}


// ═══════════════════════════════════════════════════════════════════════════
//  SLOTS — «Однорукий бандит» ярмарки (Олег 2026-12-19). 3 барабана, 1 линия.
//  Выплата: три одинаковых по таблице; две короны где угодно — утешительный ×.
//  Таблица масштабируется так, что RTP == 1 - HOUSE_EDGE (как у плинко).
// ═══════════════════════════════════════════════════════════════════════════
const SLOT_SYMBOLS = [
  // id, вес на барабане, база «три в ряд»
  // база «три одинаковых» и «два одинаковых где угодно»; выигрыш ~36% прокруток
  { id: 'crown', w: 2, pay3: 60, pay2: 3 },
  { id: 'egg', w: 3, pay3: 30, pay2: 2 },
  { id: 'ruby', w: 4, pay3: 16, pay2: 1.6 },
  { id: 'emerald', w: 5, pay3: 10, pay2: 1.3 },
  { id: 'coin', w: 6, pay3: 7, pay2: 1.1 },
  { id: 'bell', w: 7, pay3: 5, pay2: 0.9 },
  { id: 'horseshoe', w: 8, pay3: 4, pay2: 0.7 },
  { id: 'grapes', w: 9, pay3: 3, pay2: 0.6 },
  { id: 'potion', w: 10, pay3: 2, pay2: 0.5 },
];
const SLOT_W = SLOT_SYMBOLS.reduce((s, x) => s + x.w, 0);

const SLOT_TABLE = (() => {
  const p = (w) => w / SLOT_W;
  let ev = 0;
  for (const s of SLOT_SYMBOLS) {
    const q = p(s.w);
    ev += Math.pow(q, 3) * s.pay3 + 3 * q * q * (1 - q) * s.pay2;
  }
  const scale = (1 - HOUSE_EDGE) / ev;
  return {
    pay3: Object.fromEntries(SLOT_SYMBOLS.map(s => [s.id, +(s.pay3 * scale).toFixed(2)])),
    pay2: Object.fromEntries(SLOT_SYMBOLS.map(s => [s.id, +(s.pay2 * scale).toFixed(2)])),
    symbols: SLOT_SYMBOLS.map(s => s.id),
    weights: Object.fromEntries(SLOT_SYMBOLS.map(s => [s.id, s.w])),
  };
})();

function slotPick(u) {
  let x = u * SLOT_W;
  for (const s of SLOT_SYMBOLS) { x -= s.w; if (x < 0) return s.id; }
  return SLOT_SYMBOLS[SLOT_SYMBOLS.length - 1].id;
}

export function slotsSpin(telegramId, currency, amount) {
  const verr = validateBet(currency, amount);
  if (verr) return { error: verr };
  amount = currency === 'tons' ? +(+amount).toFixed(4) : Math.floor(+amount);

  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  if (readBal(player, currency) < amount) return { error: 'insufficient_balance' };

  const wager = checkDailyTonWager(player, currency, amount);
  if (wager.error) return { error: wager.error };

  const serverSeed = newSeed();
  const clientSeed = crypto.randomBytes(8).toString('hex');
  const nonce = (player.gamesNonce || 0) + 1;

  const reels = [0, 1, 2].map(i => slotPick(floatAt(serverSeed, clientSeed, nonce, i)));
  let mult = 0; let line = null;
  if (reels[0] === reels[1] && reels[1] === reels[2]) { mult = SLOT_TABLE.pay3[reels[0]]; line = 'three'; }
  else {
    const pair = reels.find((r, i) => reels.indexOf(r) !== i);
    if (pair) { mult = SLOT_TABLE.pay2[pair]; line = 'two'; }
  }

  let win = currency === 'tons' ? +(amount * mult).toFixed(4) : Math.floor(amount * mult);
  win = capWin(currency, win);

  const upd = balanceUpdates(player, currency, -amount + win);
  upd.gamesNonce = nonce;
  if (wager.counter) upd.gameDayTon = wager.counter;
  if (wager.betAt) upd.lastTonBetAt = wager.betAt;
  const gt = bumpGameTon(player, currency, win - amount);
  if (gt !== undefined) upd.gameTonWon = gt;
  db.updatePlayer(telegramId, upd);
  creditSystem({ [currency]: amount, source: 'slots_bet' });
  if (win > 0) debitSystem({ [currency]: win, source: 'slots_win' });
  recordHistory(telegramId, { game: 'slots', currency, bet: amount, mult, win, delta: win - amount });

  return {
    ok: true, reels, mult, win, line,
    proof: { serverSeed, serverSeedHash: sha256(serverSeed), clientSeed, nonce },
    balances: publicBalances(db.getPlayer(telegramId)),
  };
}

// ═══════════════════════════════════════════════════════════════════════════
//  OVERVIEW + shutdown refund
// ═══════════════════════════════════════════════════════════════════════════

export function getGamesOverview(telegramId) {
  const player = db.getPlayer(telegramId);
  return {
    config: gamesConfig(),
    balances: publicBalances(player),
    active: {
      mines: player?.gamesActive?.mines?.status === 'active' ? minesPublic(player.gamesActive.mines) : null,
      ladder: player?.gamesActive?.ladder?.status === 'active' ? ladderPublic(player.gamesActive.ladder) : null,
    },
    plinkoTable: PLINKO_TABLE,
    slotsTable: SLOT_TABLE,
    history: (player?.gamesHistory || []).slice(-20).reverse(),
  };
}

// Refund in-flight CRASH bets on shutdown (solo games persist on the player
// record and simply resume, so they need no refund).
export function refundActiveGames() {
  let refunded = 0;
  if (crashRound && (crashRound.status === 'betting' || crashRound.status === 'running')) {
    for (const b of crashRound.bets) {
      if (b.isBot || b.cashedAt) continue;
      const p = db.getPlayer(b.id);
      if (!p) continue;
      db.updatePlayer(b.id, balanceUpdates(p, b.currency, +b.amount));
      debitSystem({ [b.currency]: b.amount, source: 'crash_refund' });
      refunded++;
    }
    crashRound = null;
  }
  if (crashTick) { clearInterval(crashTick); crashTick = null; }
  return refunded;
}
