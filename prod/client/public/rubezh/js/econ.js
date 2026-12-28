// «Рубеж»: demo mirror of server/rubezh-core.js (same formulas, same shapes). Only for the page without Telegram:
// nothing here is trusted by the server. server/test/econ.test.mjs checks that both files give the same numbers.
import { RULES_V } from './config.js';
export const TRACKS = ['lordDmg', 'archers', 'towers', 'walls', 'purse', 'forge'];
export const NIGHTS = 7, MAX_LEVEL = 10, FREE_ATTEMPTS = 3, PAID_ATTEMPTS = 5, MIN_D = 800;
export const BAS_AGES = [{ from: 0, call: 80 }, { from: 750, call: 120 }, { from: 2250, call: 160 }, { from: 6000, call: 220 }];
export const BAS_MEAL = 150, BAS_MEALS_DAY = 3, BAS_HUNT = 40;
export const GRIT = { ticks: 2880, steps: 4, max: 8 }, GRIT_PCT = 4;
export const ROOM = { base: 450, share: 0.15 };
export const LOW_TRAIN = { th: 3, levels: 5, k: 1 };                  // k < 1: levels 1..5 are cheaper for town halls 1..3
export const COSMETICS = { cape: 240, fireworks: 320, garlands: 400, antlers: 640, trail: 1440 };
const SPLIT = {
  lordDmg: { food: 0.4, wood: 0, ore: 0.6 }, archers: { food: 0.5, wood: 0.5, ore: 0 }, towers: { food: 0, wood: 0.5, ore: 0.5 },
  walls: { food: 0, wood: 0.4, ore: 0.6 }, purse: { food: 0.7, wood: 0.3, ore: 0 }, forge: { food: 0, wood: 0.3, ore: 0.7 },
};
const int = (v, lo, hi) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo; };

export const mskDay = (ms) => new Date(ms + 3 * 3600 * 1000).toISOString().slice(0, 10);
export const weekId = (ms) => { const day = Math.floor((ms + 3 * 3600 * 1000) / 864e5); return new Date((day - (day + 3) % 7) * 864e5).toISOString().slice(0, 10); };
export const dayGold = (D) => Math.max(MIN_D, Number(D) || 0);
export const dayCap = (D) => Math.floor(Math.min(3000, Math.max(150, dayGold(D) * 0.1)));
export const nightFactor = (n) => (3 + int(n, 1, NIGHTS)) / 10;
export const starFactor = (s) => [0, 0.5, 0.75, 1][int(s, 0, 3)];
export function goldFor({ D, win, stars, night, paidToday }) {
  if (!win) return 0;
  return Math.max(0, Math.floor(dayCap(D) * starFactor(stars) * nightFactor(night) + 1e-6) - Math.max(0, paidToday || 0));
}
export const attemptPrice = (D, n) => Math.max(150, Math.round(dayGold(D) * 0.06)) * int(n, 1, PAID_ATTEMPTS);
export function upgradePrice(track, level, th = 99) {
  const s = SPLIT[track];
  if (!s || !(level >= 1 && level <= MAX_LEVEL)) return null;
  const k = th <= LOW_TRAIN.th && level <= LOW_TRAIN.levels ? LOW_TRAIN.k : 1;
  const all = 220 * Math.pow(level, 2.7) * k, r10 = (x) => Math.round(x / 10) * 10;
  return { gold: r10(60 * Math.pow(level, 2.7) * k), food: r10(all * s.food), wood: r10(all * s.wood), ore: r10(all * s.ore) };
}
export function upgradePrices(up, th) {
  const out = {};
  for (const t of TRACKS) out[t] = upgradePrice(t, int(up && up[t], 0, MAX_LEVEL) + 1, th);
  return out;
}
export function spentGold(up) {
  let sum = 0;
  for (const t of TRACKS) for (let n = 1; n <= int(up && up[t], 0, MAX_LEVEL); n++) sum += upgradePrice(t, n, 0).gold;
  return sum;
}
export const roomFor = (up, attGold, goldOut) => Math.max(0, Math.floor(ROOM.base + ROOM.share * (spentGold(up) + attGold)) - goldOut);
export const ageFor = (eaten) => { let n = 1; while (n < BAS_AGES.length && eaten >= BAS_AGES[n].from) n++; return n; };
export const SPARKS = { star: 10, evening: 5, lose: 5, daily: 2, clear: 50 };
export function sparksFor({ win, stars, night, firstWinToday, firstClear, done = true }) {
  if (!done) return 0;
  if (!win) return SPARKS.lose;
  return (SPARKS.star * int(stars, 1, 3) + SPARKS.evening * int(night, 1, NIGHTS)) * (firstWinToday ? SPARKS.daily : 1) + (firstClear ? SPARKS.clear : 0);
}

// How hard an evening is for this player (win % targets; see CHANCE in rubezh-core.js).
export const CHANCE = {
  // Measured by balance.mjs, wins in %: for every evening rows [training, city, good player, casual one]. Strength = training + city*(city - 2), logits between the rows. Half a level = the mean of two halves of the tracks raised first.
  rows: [
    [[0, 1, 99.5, 91.7], [0, 2, 99.5, 91.7], [6, 4, 99.5, 99.5], [10, 5, 99.5, 99.5]],
    [[0, 1, 4, 0.3], [0, 2, 8.7, 0.7], [0.5, 2, 45.8, 24.7], [1, 2, 80, 59.3], [6, 4, 99.5, 99.3], [10, 5, 99.5, 99.5]],
    [[0, 1, 0.3, 0.3], [1, 2, 2.7, 0.3], [1.5, 2, 38.8, 13.9], [2, 2, 73.3, 50.7], [6, 4, 99.5, 99.5], [10, 5, 99.5, 99.5]],
    [[0, 1, 0.3, 0.3], [2, 2, 19.3, 6], [2.5, 2, 37, 19.8], [3, 2, 62, 40.7], [4, 2, 83.3, 75.3], [6, 4, 98, 92], [10, 5, 99.5, 96.7]],
    [[0, 1, 0.3, 0.3], [3, 2, 6, 0.3], [3.5, 2, 24.8, 17.5], [4, 2, 54, 33.3], [5, 2, 65.3, 66.7], [6, 4, 84, 76.7], [10, 5, 94, 96]],
    [[0, 1, 0.3, 0.3], [4, 2, 20, 12], [4.5, 2, 33.3, 16.9], [5, 2, 44.7, 36.7], [6, 4, 56.7, 58], [10, 5, 83.3, 68]],
    [[0, 1, 0.3, 0.3], [5, 2, 24.7, 10.7], [5.5, 2, 25.3, 17.8], [6, 2, 39.3, 30], [6, 4, 47.3, 32], [10, 5, 68, 52.7]],
  ],
  city: 0.5, grit: 0.25, easy: 0.7, hard: 0.4, none: 0.12,
};
const CITY_KEYS = ['townhall', 'archers', 'infantry', 'forge', 'fortress'], num = (v) => Number(v) || 0;
const lgt = (pct) => Math.log(pct / (100 - pct));
export function chanceOf({ night, up, city = 2, skill = 0.5, grit = 0 }) {
  const rows = CHANCE.rows[int(night, 1, NIGHTS) - 1]; const X = rows.map((r) => r[0] + CHANCE.city * (r[1] - 2)); const last = rows.length - 1;
  const x = Math.min(X[last], Math.max(X[0], num(up) + CHANCE.city * (num(city) - 2)));
  let k = 0; while (k < last - 1 && x > X[k + 1]) k++;
  const f = (x - X[k]) / (X[k + 1] - X[k]); const at = (c) => lgt(rows[k][c]) + (lgt(rows[k + 1][c]) - lgt(rows[k][c])) * f;
  return 1 / (1 + Math.exp(-(at(2) * skill + at(3) * (1 - skill) + grit * CHANCE.grit)));
}
const wordOf = (p) => (p >= CHANCE.easy ? 'easy' : p >= CHANCE.hard ? 'even' : p >= CHANCE.none ? 'hard' : 'none');
export const trainLevel = (up) => Math.round(TRACKS.reduce((a, t) => a + int(up && up[t], 0, MAX_LEVEL), 0) / TRACKS.length * 10) / 10;
export const cityLevel = (city) => (CITY_KEYS.reduce((a, k) => a + num(city && city[k]), 0) + num(city && city.hero) / 2) / (CITY_KEYS.length + 1);
export const rulesView = (D) => ({
  attempts: { free: FREE_ATTEMPTS, paid: PAID_ATTEMPTS, first: attemptPrice(D, 1) }, maxLevel: MAX_LEVEL, freeCalls: 1, meals: BAS_MEALS_DAY,
  sparks: { ...SPARKS }, gold: { base: ROOM.base, share: Math.round(ROOM.share * 100) }, grit: { max: GRIT.max, pct: GRIT_PCT }, title: { evenings: NIGHTS, stars: 3 },
});

// ---------- demo player (kept in localStorage by net.js) ----------
// test: null = an ordinary player without a Relic; {eaten, relic, upgrades?, look?} = like a tester of the server: everything is free, any age, any Relic
export const demoState = () => ({
  D: 6900, day: '', free: 0, paid: 0, goldToday: 0, won: false,
  best: [0, 0, 0, 0, 0, 0, 0], scores: [0, 0, 0, 0, 0, 0, 0], sparks: 120, owned: [], worn: [], eggs: 940,
  up: { lordDmg: 0, archers: 0, towers: 0, walls: 0, purse: 0, forge: 0 },
  res: { gold: 5200, food: 14000, wood: 9800, ore: 8600 }, runs: {},
  bas: { fed: 0, used: 0, hunt: 0, meals: { d: '', n: 0 }, free: '' }, grit: 0, attGold: 0, goldOut: 0, test: null,
});
const CITY = { townhall: 3, archers: 3, infantry: 2, forge: 2, fortress: 1, hero: 2 };
const TEST_N = 999999;
const err = (error, extra) => ({ ok: false, error, ...extra });
const nightOpen = (s) => { let n = 0; while (n < NIGHTS && s.best[n] > 0) n++; return Math.min(NIGHTS, n + 1); };
const nightMax = (s) => (s.test ? NIGHTS : nightOpen(s));
const gritOf = (s, night) => (night === nightOpen(s) && !s.best[night - 1] ? s.grit : 0);
// training level of the player, the recommended one and an honest word for every evening
const planOf = (s) => {
  const level = trainLevel(upOf(s));
  return { level, need: s.best.map((_, i) => i), word: s.best.map((_, i) => wordOf(chanceOf({ night: i + 1, up: level, city: cityLevel(CITY), grit: gritOf(s, i + 1) }))) };
};
// a tester has his own free training and decorations; until he takes the first one the real ones are shown
const upOf = (s) => (s.test && s.test.upgrades) || s.up, lookOf = (s) => (s.test && s.test.look) || { owned: s.owned, worn: s.worn };
const setLook = (s, look) => { if (s.test) s.test.look = look; else Object.assign(s, look); };
const resOf = (s) => (s.test ? { gold: TEST_N, food: TEST_N, wood: TEST_N, ore: TEST_N } : { ...s.res });
const eggsOf = (s) => (s.test ? TEST_N : s.eggs);
const sparksOf = (s) => (s.test ? TEST_N : s.sparks);
const cosm = (s) => { const l = lookOf(s); return { owned: l.owned.slice(), worn: l.worn.slice(), prices: { ...COSMETICS } }; };
const attempts = (s) => {
  const free = FREE_ATTEMPTS - s.free;
  return { free, paidUsed: s.paid, nextPrice: free > 0 ? 0 : s.paid < PAID_ATTEMPTS ? attemptPrice(s.D, s.paid + 1) : null };
};
function roll(s, now) {
  const d = mskDay(now), z = demoState();
  for (const k of ['grit', 'attGold', 'goldOut']) s[k] = Number(s[k]) || 0;      // a state saved by an older version
  s.bas = { ...z.bas, ...s.bas };
  if (s.test) s.test = { ...s.test, eaten: int(s.test.eaten, 0, 1e9), relic: ['sword', 'shield'].includes(s.test.relic) ? s.test.relic : '' };
  if (s.day !== d) Object.assign(s, { day: d, free: 0, paid: 0, goldToday: 0, won: false });
  if (s.bas.meals.d !== d) s.bas.meals = { d, n: 0 };
}

// ---------- nest, keepsake, gold ----------
const eatenOf = (s) => (s.test ? s.test.eaten : s.bas.fed + s.bas.used + s.bas.hunt);
const ageOf = (s) => (s.test || s.best[0] > 0 ? ageFor(eatenOf(s)) : 0);
export function demoBasilisk(s, now = Date.now()) {
  const age = ageOf(s), at = Math.max(1, age), call = BAS_AGES[at - 1].call, free = !s.test && s.bas.free !== weekId(now);
  return {
    hatched: age > 0, age, eaten: eatenOf(s), from: BAS_AGES[at - 1].from, next: at < BAS_AGES.length ? BAS_AGES[at].from : null,
    call, free, cost: free ? 0 : call, meal: BAS_MEAL, mealsLeft: age >= BAS_AGES.length ? 0 : s.test ? BAS_MEALS_DAY : BAS_MEALS_DAY - s.bas.meals.n, hunt: BAS_HUNT, need: 0,
  };
}
const NO_BONUS = () => ({ coin: 0, tower: 0, wall: 0, lord: 0, frost: 0 });
const keepOf = (s) => (s.test && s.test.relic ? { type: 'relic', id: s.test.relic, tag: 'relic:' + s.test.relic, bonus: NO_BONUS() } : { type: 'none', id: '', tag: 'none', bonus: NO_BONUS() });
const relicOf = (s) => (s.test && s.test.relic ? { state: 'on', kind: s.test.relic, url: null } : { state: 'none', kind: '', url: null });
const goldOf = (s) => ({ room: roomFor(s.up, s.attGold, s.goldOut), base: ROOM.base });
const testOf = (s) => (s.test ? { test: { ages: [1, 2, 3, 4], relics: ['', 'sword', 'shield'] } } : null);
const nest = (s, now) => { const basilisk = demoBasilisk(s, now); return { basilisk, basiliskCost: basilisk.cost }; };
const keeps = (s) => { const keepsake = keepOf(s); return { keepsake, relic: relicOf(s), bonus: keepsake.bonus }; };

// The battle is over, dropped or expired: the call becomes growth, a paid attempt counts as invested gold (closeRun of the server).
function closeRun(s, cost) {
  const grow = (cost && cost.grow) || 0;
  if (cost && cost.kind === 'test') { if (s.test) s.test.eaten += grow; } else s.bas.used += grow;
  if (cost && cost.kind === 'paid') s.attGold += cost.gold;
  return grow;
}
const RUN_TTL = 30 * 60000, RESUME_MIN = 6 * 60000;     // as in net.js
// settle() of the server. A battle older than half an hour is over (what was paid stays invested); one of older rules
// cannot be played to the end: everything paid for it comes back once. Returns the number of the latter.
function settle(s, now, keep) {
  let n = 0;
  for (const id in s.runs) {
    const r = s.runs[id]; if (r.reply || !r.setup) continue;
    if (now - r.at > RUN_TTL && id !== keep) { closeRun(s, r.cost); delete s.runs[id]; continue; }
    if (r.setup.v === RULES_V) continue;
    const c = r.cost || { kind: s.paid > 0 ? 'paid' : 'free', gold: s.paid > 0 ? attemptPrice(s.D, s.paid) : 0, eggs: r.setup.loadout && r.setup.loadout.basilisk ? 300 : 0, day: mskDay(r.at) };
    s.res.gold += c.gold; s.eggs += c.eggs;
    if (c.day === s.day) { if (c.kind === 'free') s.free = Math.max(0, s.free - 1); if (c.kind === 'paid') s.paid = Math.max(0, s.paid - 1); }
    if (c.freeCall && s.bas.free === c.week) s.bas.free = '';
    delete s.runs[id]; n++;
  }
  return n;
}

/** The unfinished battle: it was paid for and can be played again from the start. */
export function demoActive(s, now) {
  for (const runId in s.runs) {
    const r = s.runs[runId], leftMs = RUN_TTL - (now - r.at);
    if (!r.reply && r.setup && r.setup.v === RULES_V && leftMs >= RESUME_MIN) return { runId, setup: r.setup, startedAt: r.at, leftMs, ...(r.log ? { log: r.log } : null) };
  }
  return null;
}
export function demoView(s, now, skin) {
  roll(s, now);
  const old = settle(s, now), day = mskDay(now), score = s.scores.reduce((a, b) => a + b, 0), k = keeps(s);
  return {
    ok: true, demo: true, enabled: true, active: demoActive(s, now), ...(old ? { refunded: 'update' } : null), v: RULES_V, season: { on: day <= '2027-01-15', from: '2026-12-12', to: '2027-01-15' }, loc: 1,
    night: { max: nightMax(s), best: s.best.slice() }, keeper: s.best.every((x) => x >= 3), attempts: attempts(s), city: { ...CITY }, plan: planOf(s), rules: rulesView(s.D),
    eggs: eggsOf(s), ...nest(s, now), ...k, grit: s.grit, gold: goldOf(s), ...testOf(s),
    upgrades: { ...upOf(s) }, prices: upgradePrices(upOf(s), CITY.townhall), resources: resOf(s),
    sparks: sparksOf(s), cosmetics: cosm(s), skin: skin || 'classic',
    today: { gold: s.goldToday, goldCap: dayCap(s.D) }, faucet: true, top: [], me: { rank: score > 0 ? 1 : null, score },
  };
}
export function demoStart(s, now, { night, basilisk, basPrice, attPrice, keepsake, seed, runId }) {
  roll(s, now); settle(s, now);
  if (!(night >= 1 && night <= nightMax(s))) return err('night_locked');
  const b = demoBasilisk(s, now), k = keeps(s), week = weekId(now);
  if (basilisk && !b.hatched) return err('not_hatched', { basilisk: b });
  if (basilisk && basPrice !== undefined && basPrice !== b.cost) return err('price_changed', { need: b.cost, basilisk: b, basiliskCost: b.cost });
  if (keepsake !== undefined && keepsake !== k.keepsake.tag) return err('keepsake_changed', k);
  const a = attempts(s);
  if (!s.test && a.nextPrice !== null && attPrice !== undefined && attPrice !== a.nextPrice) return err('price_changed', { need: a.nextPrice, attempts: a, basilisk: b, basiliskCost: b.cost });
  const cost = { kind: 'test', gold: 0, eggs: 0, day: s.day, age: basilisk ? b.age : 0, grow: 0, freeCall: false, week };
  if (basilisk && s.test) cost.grow = b.call;
  if (!s.test) {
    if (a.nextPrice === null) return err('no_attempts');
    if (s.res.gold < a.nextPrice) return err('not_enough_gold', { need: a.nextPrice });
    if (basilisk && s.eggs < b.cost) return err('not_enough_eggs', { need: b.cost });
    cost.kind = a.free > 0 ? 'free' : 'paid'; cost.gold = a.nextPrice;
    if (a.free > 0) s.free++; else s.paid++;
    if (basilisk) { cost.eggs = cost.grow = b.cost; cost.freeCall = b.free; if (b.free) s.bas.free = week; }
    s.res.gold -= cost.gold; s.eggs -= cost.eggs;
  }
  const setup = {
    v: RULES_V, seed: seed >>> 0, loc: 1, night, season: mskDay(now) <= '2027-01-15',
    loadout: {
      training: { ...upOf(s) }, city: { ...CITY }, basilisk: basilisk ? { age: b.age } : null, relic: k.keepsake.type === 'relic' ? k.keepsake.id : '',
      keepsake: { type: k.keepsake.type, id: k.keepsake.id }, bonus: { ...k.bonus }, grit: gritOf(s, night),
    },
  };
  for (const id in s.runs) if (!s.runs[id].reply) closeRun(s, s.runs[id].cost);
  s.runs = { [runId]: { night, setup, cost, at: now } };                // one open run, as on the server
  return { ok: true, runId, setup, attempts: attempts(s), resources: resOf(s), eggs: eggsOf(s), ...nest(s, now), keepsake: k.keepsake, relic: k.relic };
}
export function demoFinish(s, now, runId, result) {
  roll(s, now);
  const run = s.runs[runId];
  if (!run) return err('run_not_found');
  if (run.reply) return { ...run.reply, dup: true };
  if (settle(s, now, runId) && !s.runs[runId]) return err('refunded');
  const night = run.night, win = !!result.win, stars = win ? int(result.stars, 1, 3) : 0, i = night - 1, ageWas = ageOf(s);
  const firstClear = win && !s.best[i], firstWinToday = win && !s.won, last = night === nightOpen(s) && !s.best[i], z = s.test || s.bas;
  let growth = closeRun(s, run.cost);
  const sparks = sparksFor({ win, stars, night, firstWinToday, firstClear, done: result.done !== false });
  const due = goldFor({ D: s.D, win, stars, night, paidToday: s.goldToday }) * (run.cost && run.cost.kind === 'test' ? 0 : 1), gold = Math.min(due, goldOf(s).room);
  s.sparks += sparks; s.goldToday += gold; s.res.gold += gold; s.goldOut += gold;
  if (firstWinToday && ageFor(eatenOf(s)) < BAS_AGES.length) { z[s.test ? 'eaten' : 'hunt'] += BAS_HUNT; growth += BAS_HUNT; }
  if (win) { s.won = true; s.best[i] = Math.max(s.best[i], stars); s.scores[i] = Math.max(s.scores[i], int(result.score, 0, 1e9)); if (last) s.grit = 0; }
  const reward = { gold, sparks, firstClear, faucet: !(run.cost && run.cost.kind === 'test'), growth };
  if (last && !win && result.done !== false && result.ticks >= GRIT.ticks && result.questSteps >= GRIT.steps) reward.grit = s.grit = Math.min(GRIT.max, s.grit + 1);
  const age = ageOf(s);
  if (!ageWas && age) reward.hatched = true;
  if (age !== ageWas) reward.age = age;
  if (gold < due) reward.limited = 'payback';
  run.reply = {
    ok: true, result, reward, sparks: sparksOf(s), ...nest(s, now), grit: s.grit, gold: goldOf(s), plan: planOf(s),
    night: { max: nightMax(s), best: s.best.slice() }, keeper: s.best.every((x) => x >= 3), today: { gold: s.goldToday, goldCap: dayCap(s.D) },
  };
  return run.reply;
}
export function demoUpgrade(s, track, shown, now = Date.now()) {
  roll(s, now); settle(s, now);
  if (!TRACKS.includes(track)) return err('bad_track');
  const price = upgradePrice(track, upOf(s)[track] + 1, CITY.townhall);
  if (!price) return err('max_level');
  if (shown !== undefined && shown !== price.gold) return err('price_changed', { prices: upgradePrices(upOf(s), CITY.townhall) });
  if (!s.test) {
    for (const k in price) if (s.res[k] < price[k]) return err('not_enough_' + k);
    for (const k in price) s.res[k] -= price[k];
    s.up[track]++;
  } else s.test.upgrades = { ...upOf(s), [track]: upOf(s)[track] + 1 };
  return { ok: true, level: upOf(s)[track], upgrades: { ...upOf(s) }, prices: upgradePrices(upOf(s), CITY.townhall), resources: resOf(s), gold: goldOf(s), plan: planOf(s) };
}
export function demoFeed(s, shown, now = Date.now()) {
  roll(s, now); settle(s, now);
  const b = demoBasilisk(s, now);
  if (!b.hatched) return err('not_hatched', { basilisk: b });
  if (b.next === null) return err('full', { basilisk: b });
  if (b.mealsLeft <= 0) return err('no_meals', { basilisk: b });
  if (shown !== undefined && shown !== b.meal) return err('price_changed', { need: b.meal, basilisk: b, basiliskCost: b.cost });
  if (s.test) s.test.eaten += BAS_MEAL;
  else {
    if (s.eggs < BAS_MEAL) return err('not_enough_eggs', { need: BAS_MEAL });
    s.eggs -= BAS_MEAL; s.bas.fed += BAS_MEAL; s.bas.meals.n++;
  }
  return { ok: true, ...nest(s, now), eggs: eggsOf(s) };
}
/** Only for the test page: choose the age and the Relic. */
export function demoTest(s, { age, relic } = {}, now = Date.now()) {
  roll(s, now);
  if (!s.test) return err('not_test');
  if (age !== undefined && !(Number.isInteger(age) && age >= 1 && age <= BAS_AGES.length)) return err('bad_age');
  if (relic !== undefined && !['', 'sword', 'shield'].includes(relic)) return err('bad_relic');
  if (age !== undefined) s.test.eaten = BAS_AGES[age - 1].from;
  if (relic !== undefined) s.test.relic = relic;
  return { ok: true, ...nest(s, now), ...keeps(s), ...testOf(s) };
}
export function demoBuy(s, item, shown) {
  if (!Object.hasOwn(COSMETICS, item)) return err('bad_item');
  const l = lookOf(s);
  if (l.owned.includes(item)) return err('already_owned');
  if (shown !== undefined && shown !== COSMETICS[item]) return err('price_changed', { need: COSMETICS[item], cosmetics: cosm(s) });
  if (!s.test) { if (s.sparks < COSMETICS[item]) return err('not_enough_sparks', { need: COSMETICS[item] }); s.sparks -= COSMETICS[item]; }
  setLook(s, { owned: [...l.owned, item], worn: [...l.worn, item] });
  return { ok: true, sparks: sparksOf(s), cosmetics: cosm(s) };
}
export function demoWear(s, item) {
  const l = lookOf(s);
  if (!l.owned.includes(item)) return err('not_owned');
  setLook(s, { owned: l.owned, worn: l.worn.includes(item) ? l.worn.filter((x) => x !== item) : [...l.worn, item] });
  return { ok: true, cosmetics: cosm(s) };
}
