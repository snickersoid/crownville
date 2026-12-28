// «Рубеж»: чистая экономика режима. Без базы, сети, часов и случайностей: всё приходит аргументами.
// Ввод-вывод живёт в routes/rubezh.js, пересчёт боя в rubezh-worker.js.

export const LOC = 1;
export const NIGHTS = 7;
export const TICKS_PER_SEC = 30;
export const RUN_TTL_MS = 30 * 60 * 1000;
export const CLOCK_SHARE = 0.8;        // по часам сервера должно пройти не меньше 80% времени боя
export const FREE_ATTEMPTS = 3;
export const PAID_ATTEMPTS = 5;
export const MIN_D = 800;              // нижняя граница суточной добычи золота для расчётов
export const GLOBAL_GOLD_DAY = 200000; // потолок выдачи золота на всех за сутки МСК
export const LOW_TH = 2;               // ратуша 1-2: отдельный малый потолок внутри общего (защита от мультиаккаунтов)
export const LOW_GOLD_DAY = 15000;
export const SEASON = { from: '2026-12-12', to: '2027-01-15' }; // включительно, по МСК; после - та же карта без украшений
export const TRACKS = ['lordDmg', 'archers', 'towers', 'walls', 'purse', 'forge'];
export const MAX_LEVEL = 10;
export const CITY_KEYS = ['townhall', 'archers', 'infantry', 'forge', 'fortress'];

// Василиск: возраст по съеденным яйцам, цена вызова в бой по возрасту; обед - 150 яиц, до 3 в сутки МСК; охота - за первую победу дня.
export const BAS_AGES = [{ from: 0, call: 80 }, { from: 750, call: 120 }, { from: 2250, call: 160 }, { from: 6000, call: 220 }];
export const BAS_MEAL = 150; export const BAS_MEALS_DAY = 3; export const BAS_HUNT = 40;
// Опыт поражений: +1 за честно проигранный бой на последнем открытом вечере (max = GRIT_MAX в config.js, сверяет тест).
export const GRIT = { ticks: 2880, steps: 4, max: 8 };
export const GRIT_PCT = 4;                                       // только для показа: +4% урона за шаг (GRIT.k в config.js)
// Правило окупаемости: режим за всё время вернёт не больше base + share * вложенного золота.
export const ROOM = { base: 450, share: 0.15 };
// Уровни 1..levels дешевле для ратуш до th включительно; k = 1 - выключено.
export const LOW_TRAIN = { th: 3, levels: 5, k: 1 };
export const RELICS = ['sword', 'shield'];

// Доли ресурсов в цене уровня (в сумме 1).
const SPLIT = {
  lordDmg: { food: 0.4, wood: 0, ore: 0.6 },
  archers: { food: 0.5, wood: 0.5, ore: 0 },
  towers: { food: 0, wood: 0.5, ore: 0.5 },
  walls: { food: 0, wood: 0.4, ore: 0.6 },
  purse: { food: 0.7, wood: 0.3, ore: 0 },
  forge: { food: 0, wood: 0.3, ore: 0.7 },
};

// Только внешний вид, без характеристик.
export const COSMETICS = { cape: 240, fireworks: 320, garlands: 400, antlers: 640, trail: 1440 };

// Бонусы в бою за скины с NFT на кошельке (правило skin-production.js: owned ∩ holds). В бою работает ОДИН (keepsakeOf).
export const NFT_BONUS = {
  goth: ['lord', 4], cyber: ['tower', 4], zone: ['wall', 4],
  atlantis: ['frost', 7], coast: ['coin', 8], istanbul: ['lord', 10],
};
export const SKIN_ORDER = ['istanbul', 'goth', 'cyber', 'atlantis', 'coast', 'zone'];   // какой берётся, если надетый скин без NFT
export const SKINS = ['classic', 'ice', 'goth', 'cyber', 'zone', 'atlantis', 'coast', 'istanbul'];

const int = (v, lo, hi) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo; };
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

// Сутки по Москве (UTC+3, без перехода на летнее время).
export const mskDay = (ms) => new Date(ms + 3 * 3600 * 1000).toISOString().slice(0, 10);
// Неделя бесплатного вызова: дата понедельника по МСК.
export const weekId = (ms) => { const day = Math.floor((ms + 3 * 3600 * 1000) / 864e5); return new Date((day - (day + 3) % 7) * 864e5).toISOString().slice(0, 10); };
export const seasonOn = (ms) => { const d = mskDay(ms); return d >= SEASON.from && d <= SEASON.to; };

// ── золото ──
export const dayGold = (D) => Math.max(MIN_D, num(D));
export const dayCap = (D) => Math.floor(Math.min(3000, Math.max(150, dayGold(D) * 0.1)));
export const nightFactor = (n) => (3 + int(n, 1, NIGHTS)) / 10;             // 0.4 .. 1.0
export const starFactor = (s) => [0, 0.5, 0.75, 1][int(s, 0, 3)];
// Сколько золота положено за победу сверх уже выданного сегодня: считается лучший бой дня, а не сумма.
export function goldFor({ D, win, stars, night, paidToday }) {
  if (!win) return 0;
  return Math.max(0, Math.floor(dayCap(D) * starFactor(stars) * nightFactor(night) + 1e-6) - Math.max(0, num(paidToday)));
}
export const attemptPrice = (D, n) => Math.max(150, Math.round(dayGold(D) * 0.06)) * int(n, 1, PAID_ATTEMPTS);

// ── прокачка ──
// Цена уровня level (1..10). th - ратуша игрока: пока LOW_TRAIN.k = 1, на цену не влияет.
export function upgradePrice(track, level, th = 99) {
  const s = SPLIT[track];
  if (!s || !(level >= 1 && level <= MAX_LEVEL)) return null;
  const k = th <= LOW_TRAIN.th && level <= LOW_TRAIN.levels ? LOW_TRAIN.k : 1;
  const all = 220 * Math.pow(level, 2.7) * k;
  const r10 = (x) => Math.round(x / 10) * 10;
  return { gold: r10(60 * Math.pow(level, 2.7) * k), food: r10(all * s.food), wood: r10(all * s.wood), ore: r10(all * s.ore) };
}
export function upgradePrices(upgrades, th) {
  const out = {};
  for (const t of TRACKS) out[t] = upgradePrice(t, int(upgrades && upgrades[t], 0, MAX_LEVEL) + 1, th);   // null = максимум
  return out;
}
// Золото, вложенное в прокачку. При LOW_TRAIN.k < 1 первые уровни у ВСЕХ считаются по дешёвой цене: иначе рост ратуши поднял бы предел без оплаты.
export function spentGold(upgrades) {
  let sum = 0;
  for (const t of TRACKS) for (let n = 1; n <= int(upgrades && upgrades[t], 0, MAX_LEVEL); n++) sum += upgradePrice(t, n, 0).gold;
  return sum;
}
export const goldRoom = (data) => Math.max(0, Math.floor(ROOM.base + ROOM.share * (spentGold(data.upgrades) + data.attGold)) - data.goldOut);
export const goldView = (data) => ({ room: goldRoom(data), base: ROOM.base });

// ── искры ──
export const SPARKS = { star: 10, evening: 5, lose: 5, daily: 2, clear: 50 };   // за звезду, за номер вечера, за поражение; первая победа дня умножает; первое прохождение вечера
export function sparksFor({ win, stars, night, firstWinToday, firstClear, done = true }) {
  if (!done) return 0;                                         // бой брошен до конца
  if (!win) return SPARKS.lose;
  return (SPARKS.star * int(stars, 1, 3) + SPARKS.evening * int(night, 1, NIGHTS)) * (firstWinToday ? SPARKS.daily : 1) + (firstClear ? SPARKS.clear : 0);
}

// ── насколько труден вечер этому игроку (подсказка лагеря и таблица побед для tools/economy.mjs) ──
// Слово: easy от 70%, even от 40%, hard от 12%, none ниже. grit - прибавка логита за урок. После любой правки боя замерить заново
// (node tools/balance.mjs 150 chance печатает готовые строки) и поменять числа здесь и в web/js/econ.js.
export const CHANCE = {
  // Замер balance.mjs, % побед: по вечерам строки [прокачка, город, хороший игрок, обычный]. Сила = прокачка + city·(город - 2), между строками - по логитам.
  // Половина уровня - среднее двух замеров: первыми подняты господин, лучники и вышки или, наоборот, стены, кошель и кузница.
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
const lgt = (pct) => Math.log(pct / (100 - pct));
// skill: 0 - как бот casual, 1 - как good. up - средняя прокачка (дробная), city - средний уровень города 0..5.
export function chanceOf({ night, up, city = 2, skill = 0.5, grit = 0 }) {
  const rows = CHANCE.rows[int(night, 1, NIGHTS) - 1]; const X = rows.map((r) => r[0] + CHANCE.city * (r[1] - 2)); const last = rows.length - 1;
  const x = Math.min(X[last], Math.max(X[0], num(up) + CHANCE.city * (num(city) - 2)));
  let k = 0; while (k < last - 1 && x > X[k + 1]) k++;
  const f = (x - X[k]) / (X[k + 1] - X[k]); const at = (c) => lgt(rows[k][c]) + (lgt(rows[k + 1][c]) - lgt(rows[k][c])) * f;
  return 1 / (1 + Math.exp(-(at(2) * skill + at(3) * (1 - skill) + grit * CHANCE.grit)));
}
export const trainLevel = (upgrades) => Math.round(TRACKS.reduce((a, t) => a + int(upgrades && upgrades[t], 0, MAX_LEVEL), 0) / TRACKS.length * 10) / 10;
export const cityLevel = (city) => (CITY_KEYS.reduce((a, k) => a + num(city && city[k]), 0) + num(city && city.hero) / 2) / (CITY_KEYS.length + 1);
// Для лагеря: прокачка игрока, советуемая по вечерам и честное слово о каждом вечере (без Василиска и Реликта, с опытом поражений).
export const wordOf = (p) => (p >= CHANCE.easy ? 'easy' : p >= CHANCE.hard ? 'even' : p >= CHANCE.none ? 'hard' : 'none');
export function planView(data, city, upgrades = data.upgrades) {
  const level = trainLevel(upgrades);
  return { level, need: data.best.map((_, i) => i), word: data.best.map((_, i) => wordOf(chanceOf({ night: i + 1, up: level, city: cityLevel(city), grit: gritFor(data, i + 1) }))) };
}
// Числа правил для листа «Как играть»: в текстах клиента их нет, всё берётся отсюда.
export const rulesView = (D) => ({
  attempts: { free: FREE_ATTEMPTS, paid: PAID_ATTEMPTS, first: attemptPrice(D, 1) }, maxLevel: MAX_LEVEL, freeCalls: 1, meals: BAS_MEALS_DAY,
  sparks: { ...SPARKS }, gold: { base: ROOM.base, share: Math.round(ROOM.share * 100) }, grit: { max: GRIT.max, pct: GRIT_PCT }, title: { evenings: NIGHTS, stars: 3 },
});

// ── прогресс игрока (rubezh_players.data) ──
export function normData(d) {
  const o = d && typeof d === 'object' ? d : {};
  const seven = (a, hi) => Array.from({ length: NIGHTS }, (_, i) => int(a && a[i], 0, hi));
  const upgrades = {};
  for (const t of TRACKS) upgrades[t] = int(o.upgrades && o.upgrades[t], 0, MAX_LEVEL);
  const look = (x) => { const owned = Object.keys(COSMETICS).filter((id) => (Array.isArray(x.owned) ? x.owned : []).includes(id)); return { owned, worn: owned.filter((id) => (Array.isArray(x.worn) ? x.worn : []).includes(id)) }; };
  const tu = o.test && o.test.upgrades; const tl = o.test && o.test.look;
  return {
    best: seven(o.best, 3),                                    // звёзды по вечерам
    scores: seven(o.scores, 1e9),
    upgrades,
    sparks: int(o.sparks, 0, 1e9),
    ...look(o),
    day: { d: String((o.day && o.day.d) || ''), free: int(o.day && o.day.free, 0, FREE_ATTEMPTS), paid: int(o.day && o.day.paid, 0, PAID_ATTEMPTS), gold: int(o.day && o.day.gold, 0, 1e7), won: !!(o.day && o.day.won), refund: int(o.day && o.day.refund, 0, 1) }, // refund: возврат из-за ошибки сервера сегодня уже был
    keys: (Array.isArray(o.keys) ? o.keys : []).slice(-40),    // выполненные нажатия «улучшить/купить»
    // Василиск: fed - обеды, used - яйца за вызовы, hunt - охота; free - неделя, чей бесплатный вызов истрачен
    bas: { fed: int(o.bas && o.bas.fed, 0, 1e9), used: int(o.bas && o.bas.used, 0, 1e9), hunt: int(o.bas && o.bas.hunt, 0, 1e9),
      meals: { d: String(o.bas?.meals?.d || ''), n: int(o.bas?.meals?.n, 0, BAS_MEALS_DAY) }, free: String((o.bas && o.bas.free) || '') },
    grit: int(o.grit, 0, GRIT.max),
    attGold: int(o.attGold, 0, 1e12), goldOut: int(o.goldOut, 0, 1e12), // платные попытки сыгранных боёв; всё золото, выданное режимом
    marks: Array.from({ length: NIGHTS }, (_, i) => (RELICS.includes(o.marks?.[i]) ? o.marks[i] : '')), // с каким Реликтом поставлен лучший счёт вечера
    test: { eaten: int(o.test && o.test.eaten, 0, 1e9), relic: RELICS.includes(o.test?.relic) ? o.test.relic : '', // только у тестеров стейджа; upgrades и look появляются с первой бесплатной покупки
      ...(tu ? { upgrades: Object.fromEntries(TRACKS.map((t) => [t, int(tu[t], 0, MAX_LEVEL)])) } : null), ...(tl ? { look: look(tl) } : null) },
    nft: Array.isArray(o.nft) ? o.nft.filter((x) => NFT_BONUS[x]) : [], // последний достоверный ответ сервиса NFT
  };
}
// Прокачка и украшения: у тестера стейджа свои (бесплатные), к настоящим они не примешиваются; пока он ничего не брал, видны настоящие.
export const upOf = (data, test) => (test && data.test.upgrades) || data.upgrades;
export const lookOf = (data, test) => (test && data.test.look) || { owned: data.owned, worn: data.worn };
export function setLook(data, test, look) { if (test) data.test.look = look; else Object.assign(data, look); }
export function rollDay(data, day) {
  if (data.day.d !== day) data.day = { d: day, free: 0, paid: 0, gold: 0, won: false, refund: 0 };
  if (data.bas.meals.d !== day) data.bas.meals = { d: day, n: 0 };
  return data;
}
export const clearedMax = (data) => { let n = 0; while (n < NIGHTS && data.best[n] > 0) n++; return n; };
export const nightOpen = (data) => Math.min(NIGHTS, clearedMax(data) + 1);     // самый поздний доступный вечер
export const isKeeper = (data) => data.best.every((s) => s >= 3);              // титул «Хранитель ёлки»
export const totalScore = (data) => data.scores.reduce((a, b) => a + b, 0);

export function attemptsView(data, D) {
  const free = FREE_ATTEMPTS - data.day.free;
  return { free, paidUsed: data.day.paid, nextPrice: free > 0 ? 0 : data.day.paid < PAID_ATTEMPTS ? attemptPrice(D, data.day.paid + 1) : null };
}
// Занять попытку: {kind, gold} или {error}. Меняет data.
export function takeAttempt(data, D) {
  if (data.day.free < FREE_ATTEMPTS) { data.day.free++; return { kind: 'free', gold: 0 }; }
  if (data.day.paid < PAID_ATTEMPTS) { data.day.paid++; return { kind: 'paid', gold: attemptPrice(D, data.day.paid) }; }
  return { error: 'no_attempts' };
}
// Вернуть попытку (только в те же сутки).
export function giveAttemptBack(data, kind, day) {
  if (data.day.d !== day) return data;
  if (kind === 'free') data.day.free = Math.max(0, data.day.free - 1);
  if (kind === 'paid') data.day.paid = Math.max(0, data.day.paid - 1);
  return data;
}

// ── Василиск ──
// Возраст всегда считается из съеденного и нигде не хранится. У тестеров стейджа свой счёт (data.test), к настоящему он не примешивается.
export const eatenOf = (data, test) => (test ? data.test.eaten : data.bas.fed + data.bas.used + data.bas.hunt);
export const hatchedOf = (data, test) => !!test || data.best[0] > 0;
export const ageFor = (eaten) => { let n = 1; while (n < BAS_AGES.length && eaten >= BAS_AGES[n].from) n++; return n; };
export const ageOf = (data, test) => (hatchedOf(data, test) ? ageFor(eatenOf(data, test)) : 0);
export function basiliskView(data, { test = false, week, need = 0 } = {}) {
  const age = ageOf(data, test); const at = Math.max(1, age); const eaten = eatenOf(data, test); const call = BAS_AGES[at - 1].call;
  const free = !test && data.bas.free !== week;
  return {
    hatched: age > 0, age, eaten, from: BAS_AGES[at - 1].from, next: at < BAS_AGES.length ? BAS_AGES[at].from : null,
    call, free, cost: free ? 0 : call, meal: BAS_MEAL, mealsLeft: age >= BAS_AGES.length ? 0 : test ? BAS_MEALS_DAY : BAS_MEALS_DAY - data.bas.meals.n, hunt: BAS_HUNT, need,
  };
}
// Бой закончен, брошен или просрочен: вызов стал ростом, платная попытка - вложенным золотом. Ровно один раз, в транзакции смены статуса.
// При возврате платы не зовётся. У боёв старых версий grow и freeCall нет: роста нет. Меняет data.
export function closeRun(data, cost) {
  const grow = int(cost && cost.grow, 0, 1000);
  if (cost && cost.kind === 'test') data.test.eaten += grow; else data.bas.used += grow;
  if (cost && cost.kind === 'paid') data.attGold += int(cost.gold, 0, 1e9);
  return grow;
}

// Опыт поражений действует только на последнем открытом и ещё не пройденном вечере.
export const gritFor = (data, night) => (night === nightOpen(data) && data.best[night - 1] === 0 ? data.grit : 0);

// Итог боя -> прогресс, искры, рост, опыт. goldWant - сколько просить у суточного потолка. Меняет data.
// relic - с каким Реликтом играли, cost - плата за бой (closeRun вызывается здесь же).
export function applyResult(data, { result, night, D, faucet, relic = '', cost = null }) {
  const win = !!result.win; const stars = win ? int(result.stars, 1, 3) : 0; const i = night - 1; const test = !!cost && cost.kind === 'test';
  const ageWas = ageOf(data, test); const last = night === nightOpen(data) && data.best[i] === 0;
  let growth = closeRun(data, cost);
  const firstClear = win && data.best[i] === 0; const firstWinToday = win && !data.day.won;
  const sparks = sparksFor({ win, stars, night, firstWinToday, firstClear, done: result.done !== false });
  const due = faucet ? goldFor({ D, win, stars, night, paidToday: data.day.gold }) : 0;
  const goldWant = Math.min(due, goldRoom(data));
  data.sparks += sparks;
  if (firstWinToday && ageFor(eatenOf(data, test)) < BAS_AGES.length) { if (test) data.test.eaten += BAS_HUNT; else data.bas.hunt += BAS_HUNT; growth += BAS_HUNT; }
  if (win) {
    data.day.won = true;
    data.best[i] = Math.max(data.best[i], stars);
    const score = int(result.score, 0, 1e9);
    if (score > data.scores[i]) { data.scores[i] = score; data.marks[i] = RELICS.includes(relic) ? relic : ''; }
    if (last) data.grit = 0;
  }
  let grit = null;
  if (last && !win && result.done !== false && result.ticks >= GRIT.ticks && result.questSteps >= GRIT.steps) { data.grit = Math.min(GRIT.max, data.grit + 1); grit = data.grit; }
  const age = ageOf(data, test);
  return { sparks, firstClear, goldWant, payback: goldWant < due, growth, hatched: ageWas === 0 && age > 0, age: age !== ageWas ? age : null, grit };
}

// ── город игрока -> бой ──
export function cityOf(buildings, heroes) {
  const city = {};
  for (const k of CITY_KEYS) city[k] = 0;
  for (const b of Array.isArray(buildings) ? buildings : []) if (b && b.type in city) city[b.type] = Math.max(city[b.type], int(b.level || 1, 0, 5));
  let hero = 0;                                                  // player.heroes - объект {heroId: {level}}
  for (const h of Object.values(heroes || {})) hero = Math.max(hero, int(typeof h === 'number' ? h : h && h.level, 0, 10));
  city.hero = hero;
  return city;
}
export function bonusOf(id) {                                     // бонус одного скина с NFT
  const b = { coin: 0, tower: 0, wall: 0, lord: 0, frost: 0 };
  if (typeof id === 'string' && Object.hasOwn(NFT_BONUS, id)) b[NFT_BONUS[id][0]] = NFT_BONUS[id][1];
  return b;
}
// Памятная вещь боя: Реликт ИЛИ один скин с NFT (надетый, иначе первый из SKIN_ORDER), иначе ничего. С Реликтом бонуса скина нет.
export function keepsakeOf({ relic = '', skin = '', held = [] }) {
  if (RELICS.includes(relic)) return { type: 'relic', id: relic, tag: 'relic:' + relic, bonus: bonusOf(null) };
  const id = held.includes(skin) && Object.hasOwn(NFT_BONUS, skin) ? skin : SKIN_ORDER.find((x) => held.includes(x));
  return id ? { type: 'skin', id, tag: 'skin:' + id, bonus: bonusOf(id) } : { type: 'none', id: '', tag: 'none', bonus: bonusOf(null) };
}
export const lastMark = (marks) => (Array.isArray(marks) ? marks : []).filter((x) => RELICS.includes(x)).pop() || '';
// age - возраст вызванного Василиска (0 - не вызван), keep - keepsakeOf.
export function makeSetup({ v = 1, seed, night, data, up = data.upgrades, city, age = 0, keep = keepsakeOf({}), season }) {
  return {
    v, seed: seed >>> 0, loc: LOC, night, season: !!season,
    loadout: {
      training: { ...up }, city: { ...city }, basilisk: age > 0 ? { age } : null, relic: keep.type === 'relic' ? keep.id : '',
      keepsake: { type: keep.type, id: keep.id }, bonus: { ...keep.bonus }, grit: gritFor(data, night),
    },
  };
}

// Имя в таблице - как maskLeaderboardName в game.js.
export function maskName(p) {
  const c = [...String((p && (p.displayName || p.username)) || 'Traveler')];
  return c.length <= 3 ? c[0] + '**' : c.slice(0, 3).join('') + '**' + c[c.length - 1];
}
export const okKey = (k) => typeof k === 'string' && /^[A-Za-z0-9-]{8,60}$/.test(k);

// Открыт ли режим игроку. По умолчанию ЗАКРЫТ. Открыт, только если не стоит rubezh_off И (rubezh_open = 1 ИЛИ игрок есть в rubezh_allow_ids).
// Непонятное значение rubezh_off считается включённым, непонятное rubezh_open - выключенным, ошибка чтения - закрыто.
export const isOn = (v) => v === 1 || v === true || v === '1';
const isUnset = (v) => v == null || v === 0 || v === false || v === '0' || v === '';
export function allowedBy(getSetting, tid) {
  try {
    if (!isUnset(getSetting('rubezh_off'))) return false;
    if (isOn(getSetting('rubezh_open'))) return true;
    const v = getSetting('rubezh_allow_ids');
    const ids = (Array.isArray(v) ? v : String(v ?? '').split(/[\s,]+/)).map(String).filter(Boolean);
    return ids.includes(String(tid));
  } catch { return false; }
}

// Оплаченное (player.rubezhUp, player.rubezhFed), но не записанное из-за сбоя: вернуть. Меняет data (сутки уже должны быть текущими),
// отдаёт список: ветки прокачки и 'fed', если вернулся обед.
export function restorePaid(data, player) {
  const back = []; const up = player && player.rubezhUp; const fed = player && player.rubezhFed;
  for (const t of TRACKS) {
    const n = int(up && up[t], 0, MAX_LEVEL);
    if (n > data.upgrades[t]) { data.upgrades[t] = n; back.push(t); }
  }
  const all = int(fed && fed.fed, 0, 1e9);
  if (all > data.bas.fed) { data.bas.fed = all; back.push('fed'); }
  if (fed && fed.d === data.bas.meals.d) data.bas.meals.n = Math.max(data.bas.meals.n, int(fed.n, 0, BAS_MEALS_DAY));
  return back;
}
// Оплаченные нажатия, записанные вместе с деньгами (последние 10).
export const paidKeys = (player) => (Array.isArray(player && player.rubezhKeys) ? player.rubezhKeys : []);
