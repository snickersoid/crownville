// server/winter.js — «Зима в Crownville» (щадящая версия, задача Олега 2026-08-17)
//
// СУТЬ. С 17.08.2026 12:00 МСК до понедельника 24.08.2026 12:00 МСК в
// королевствах наступает зима. Она ЩАДЯЩАЯ: здания НЕ рушатся, грейды НЕ
// падают. Но холод останавливает жизнь у тех, кто не греет очаг.
//
// МОДЕЛЬ «предоплаченного тепла» (stateless, без ежесекундного расхода очага):
//   • Игрок подкидывает яйца Василиска в пламя → покупает ТЕПЛО на время.
//   • Цена тепла = число РАБОТАЮЩИХ жителей (assigned workers) × EGGS_PER_WORKER_PER_DAY
//     яиц в сутки. Пример владельца: трудятся 500 из 1000 → платят за 500.
//   • Подкинул N яиц → продлил player.winterWarmUntil на N/dailyCost суток.
//   • Пока winterWarmUntil >= now — королевство «тёплое»: работает добыча из
//     пула, банк, PvP, рынок. Как только тепло кончилось — всё замирает
//     (добыча = 0), пока снова не подкинут яйца. Перекидка яиц доступна всегда.
//
// «Суровая зима»: EGGS_PER_WORKER_PER_DAY можно поднять до 2 через env
// WINTER_EGGS_PER_WORKER=2 (или setting) без пересборки логики.
//
// Все поля игрока (winterWarmUntil / winterEggsBurned) ленивые через `|| 0` —
// миграция БД не нужна.

import db from './db.js';
import { playerHasWalkerSpear as walkerSpearOwned, getSeasonAt } from './walkers.js';

// 🔱❄️ Копьё Ходока больше НЕ греет (Olegka 2026-11-09, Ходоки на паузе): ни само
// Копьё, ни «Копьё в очаге» не снимают заморозку, не кормят армию и не держат
// безработных — очаг греют только яйца. Откат: SPEAR_WARMS = true.
const SPEAR_WARMS = false;
function playerHasWalkerSpear(player, now = Date.now()) {
  return SPEAR_WARMS && walkerSpearOwned(player, now);
}

// ── Календарь сезона ────────────────────────────────────────────────────────
// Историческая ПЕРВАЯ зима (17–24.08.2026). Оставлены как экспорт-константы для
// обратной совместимости (fair.js/season.js их читают как якорь), но сам МЕХАНИЗМ
// зимы (очаг/заморозка/паёк/возвраты) с 14.09.2026 живёт по КАТЯЩЕМУСЯ календарю
// сезонов (walkers.getSeasonAt): зима наступает каждый 4-й сезон автоматически,
// синхронно с Ходоками и сезонными множителями (season.js). Задача Олега 14.09.2026.
export const WINTER_STARTS_AT = new Date('2026-08-17T12:00:00+03:00').getTime();
export const WINTER_ENDS_AT = new Date('2026-08-24T12:00:00+03:00').getTime();

const SEASON_LEN_MS = (Number(process.env.WALKERS_SEASON_LEN_SEC) || 7 * 86400) * 1000;

// Окно ТЕКУЩЕЙ (или последней завершившейся) зимы по катящемуся календарю.
// Если сейчас зима — её границы; иначе — границы ПРОШЕДШЕЙ зимы (нужно для
// пост-обработки: возврат яиц / уход населения по окончании зимы).
export function currentWinterWindow(now = Date.now()) {
  const s = getSeasonAt(now);
  let startMs;
  if (s.season === 'winter') {
    startMs = s.startsAt;
  } else {
    // index: spring=0, summer=1, autumn=2, winter=3 → сколько сезонов назад была зима.
    const back = ((s.index - 3) + 4) % 4 || 4;
    startMs = s.startsAt - back * SEASON_LEN_MS;
  }
  const endMs = startMs + SEASON_LEN_MS;
  return { startSec: Math.floor(startMs / 1000), endSec: Math.floor(endMs / 1000), startMs, endMs };
}

// Норма кормления: яиц на 1 РАБОТАЮЩЕГО жителя в сутки. По умолчанию 1,
// «суровая зима» → 2 (env WINTER_EGGS_PER_WORKER).
export function eggsPerWorkerPerDay() {
  const v = Number(process.env.WINTER_EGGS_PER_WORKER);
  return Number.isFinite(v) && v > 0 ? v : 1;
}

// Мастер-выключатель (экстренный откат без пересборки контейнера).
export const WINTER_ENABLED = process.env.WINTER_ENABLED !== 'false';

// ── Базовые предикаты ───────────────────────────────────────────────────────
export function isWinter(now = Date.now()) {
  if (!WINTER_ENABLED) return false;
  if (process.env.WINTER_FORCE_OPEN === 'true') return true; // только для стейджа/теста
  // Зима по катящемуся календарю сезонов (walkers): активна каждую «зиму»,
  // синхронно с осадой Ходоков и сезонными множителями. Наступает 14.09.2026 12:00 МСК.
  return getSeasonAt(now).season === 'winter';
}

// ── Новичок: мороз его НЕ трогает (задача Олега 2026-08-17) ──────────────────
// «Мороз не трогает только новичков»: пока игрок под куполом новичка (или это
// новый аккаунт < месяца, ещё не вышедший в PvP) — королевство считается тёплым
// всегда, яйца жечь не нужно. Логика зеркалит newbieShielded() (battle.js) и
// lootVaultSkimEligible() (db.js) — держать в синхроне.
const WINTER_NEWBIE_SHIELD_SEC = 30 * 24 * 3600;
const WINTER_NEW_ACCT_CUTOFF_SEC = Math.floor(new Date('2026-08-01T00:00:00Z').getTime() / 1000);
// Релиз «Новый мир» (Олег 12.12.2026): эту зиму (до 14.12 12:00 МСК) царство греть не нужно никому — мороз не трогает
// всех, как новичков. Дата с запасом после конца зимы: её итоги (уход жителей) считаются уже после 14.12. Следующая зима — январь.
const HEAT_FREE_UNTIL = Date.parse(process.env.WINTER_HEAT_FREE_UNTIL || '2026-12-21T00:00:00Z');
export function isHeatFree(now = Date.now()) { return now < HEAT_FREE_UNTIL; }
export function isWinterNewbie(player, now = Date.now()) {
  if (!player || player.isBot) return false;
  if (isHeatFree(now)) return true;
  const nowSec = Math.floor(now / 1000);
  // Мороз освобождает ТОЛЬКО настоящих новичков (аккаунт моложе месяца).
  // Задача Олега 2026-08-17: ветераны (154 дня) с коротким «залётным» куполом
  // новичка (domeExpiresAt через 1-8ч) фармили зиму без заморозки — 781 акк.
  // Купол сам по себе больше НЕ освобождает от мороза: только молодость аккаунта.
  const createdAt = Number(player.createdAt) || 0;
  const isYoung = createdAt && (nowSec - createdAt) < WINTER_NEWBIE_SHIELD_SEC;
  if (!isYoung) return false; // ветерана мороз трогает даже под куполом
  // Молодой аккаунт, но уже вышедший в PvP (создан с 01.08) — не новичок.
  if (createdAt >= WINTER_NEW_ACCT_CUTOFF_SEC && player.pvpEntered) return false;
  // Новичок: либо активный купол, либо просто молодой ещё не-PvP аккаунт.
  return true;
}

// Население, которое нужно ГРЕТЬ зимой = только РАБОТАЮЩИЕ жители («Busy»),
// т.е. вручную НАЗНАЧЕННЫЕ на здания работники (b.workers).
//
// Задача Олега 2026-08-17: «У меня 531 работник работает — я должен жечь яйца
// только за них, а в костре считается все 1031. Только работники при деле едят
// яйца и греются». Раньше грели ВСЁ население (hut+townhall) → в очаге стояло
// 1031 вместо 531. Теперь основа тепла = число занятых работников (совпадает с
// плашкой «Busy» в окне «Население и работники» = Σ b.workers по зданиям добычи).
// Свободные/незанятые жители очаг не топят.
// Штат банка (Кредитный/Депозитный/Бинарка) — тоже ЗАНЯТЫЕ жители: они взяты из
// общего населения и «числятся на работе» (см. getWorkerStats в routes/game.js).
// Считаем локально, чтобы не тянуть циклический импорт bank.js ↔ winter.js.
const BANK_STAFF_DEPTS = ['deposit', 'credit', 'binary'];
export function getBankStaffTotal(player) {
  const raw = (player && player.bankStaff) || {};
  let n = 0;
  for (const d of BANK_STAFF_DEPTS) n += Math.max(0, Math.floor(Number(raw[d]) || 0));
  return n;
}

export function getWorkingPopulation(buildings, player = null) {
  let workers = 0;
  for (const b of buildings || []) {
    workers += Math.max(0, Math.floor(Number(b.workers) || 0));
  }
  // Задача Олега 2026-08-21: «безработных не пересчитало, я 90 в банк отправил».
  // Сотрудники банка заняты → выходят из числа безработных.
  return workers + getBankStaffTotal(player);
}

// Всё население королевства (Σ b.population по зданиям) — используется как
// фолбэк, когда работники вообще не назначены.
export function getTotalPopulation(buildings) {
  let pop = 0;
  for (const b of buildings || []) {
    pop += Math.max(0, Math.floor(Number(b.population) || 0));
  }
  return pop;
}

// ── Безработные (задача Олега 2026-08-21) ────────────────────────────────────
// «В огонь должно лететь яиц по количеству НАСЕЛЕНИЯ, а не по числу работающих».
// Очаг (winterWarmUntil) греет ЗАНЯТЫХ работников и держит производство. Отдельно
// нужно кормить БЕЗРАБОТНЫХ (население минус занятые) — кнопкой «Накормить и
// обогреть безработных». Кто грел только работников → в конце зимы теряет
// безработных (они уходят). Кто ни разу не разжёг очаг → уходит ВСЁ население.
export function getUnemployedPopulation(buildings, player = null) {
  return Math.max(0, getTotalPopulation(buildings) - getWorkingPopulation(buildings, player));
}

// Суточная цена тепла для безработных (в яйцах).
export function getUnemployedDailyEggCost(buildings, player = null) {
  return getUnemployedPopulation(buildings, player) * eggsPerWorkerPerDay();
}

// Население, которое греем зимой = занятые работники (Busy). НО если работников
// не назначено вовсе (workers=0) — фолбэк на ВСЁ население королевства.
// Задача Олега 2026-08-17: «заморозь эти 6600 [королевств без назначенных
// работников] по общему количеству населения». Без фолбэка у таких королевств
// dailyEggCost=0 → isWarm=true → мороз их не трогал, ресурсы капали. Игроки же
// С назначенными работниками по-прежнему платят только за занятых (busy-basis,
// [[winter-hearth-basis-busy-workers-2026-08-17]]). Совпадает с фолбэком, который
// feedWinterEggs уже применял при броске яиц.
export function getHeatPopulation(buildings, player = null) {
  const workers = getWorkingPopulation(buildings, player);
  return workers > 0 ? workers : getTotalPopulation(buildings);
}

// Суточная цена тепла для всего королевства (в яйцах).
export function getDailyEggCost(buildings, player = null) {
  return getHeatPopulation(buildings, player) * eggsPerWorkerPerDay();
}

// ── Копьё в очаге (Olegka 2026-09-18) ────────────────────────────────────────
// Игрок с Копьём Ходока (значит — выполнивший квоту Стены своей лиги) может
// «воткнуть Копьё в очаг». После этого очаг горит синим пламенем и НЕ требует яиц
// до конца ЭТОЙ зимы И всю СЛЕДУЮЩУЮ зиму. Покрытые старты зим храним списком в
// player.spearHearthWinters (ms стартов зим). Следующая зима = +4 сезона.
export function spearHearthCoversWinter(player, now = Date.now()) {
  if (!SPEAR_WARMS) return false;
  const arr = Array.isArray(player?.spearHearthWinters) ? player.spearHearthWinters.map(Number) : [];
  if (!arr.length) return false;
  const s = getSeasonAt(now);
  if (s.season !== 'winter') return false;
  return arr.includes(s.startsAt);
}

// Право «воткнуть Копьё в очаг»: зима идёт и у игрока есть Копьё Ходока. Копьё
// выдаётся ТОЛЬКО за выполненную квоту Стены (см. walkers.enforceTribute snapshot),
// поэтому «есть Копьё» уже означает «выполнил квоту по постройке Стены».
export function canStickSpearInHearth(player, now = Date.now()) {
  return isWinter(now) && playerHasWalkerSpear(player, now);
}

// Воткнуть Копьё в очаг: покрываем текущую и следующую зимы. Идемпотентно.
export function stickSpearInHearth(telegramId, now = Date.now()) {
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  if (!isWinter(now)) return { error: 'not_winter' };
  if (!playerHasWalkerSpear(player, now)) return { error: 'no_spear' };
  const s = getSeasonAt(now);
  if (s.season !== 'winter') return { error: 'not_winter' };
  const seasonLenMs = Math.max(1, s.endsAt - s.startsAt);
  const nextStart = s.startsAt + seasonLenMs * 4; // следующая зима = текущая + 4 сезона
  const cur = Array.isArray(player.spearHearthWinters) ? player.spearHearthWinters.map(Number) : [];
  const set = new Set(cur);
  set.add(s.startsAt);
  set.add(nextStart);
  const winters = Array.from(set).sort((a, b) => a - b);
  db.updatePlayer(telegramId, { spearHearthWinters: winters });
  console.log(`[winter] 🔱 ${telegramId} воткнул Копьё в очаг — зимы без яиц: ${JSON.stringify(winters)}`);
  return { ok: true, spearHearthWinters: winters, spearStuck: true };
}

// «Тёплое» ли королевство прямо сейчас (очаг оплачен).
export function isWarm(player, buildings, now = Date.now()) {
  if (!isWinter(now)) return true;
  if (spearHearthCoversWinter(player, now)) return true; // Копьё воткнуто в очаг — синее пламя без яиц (эта + следующая зима, 2026-09-18)
  if (playerHasWalkerSpear(player, now)) return true; // Копьё Ходока греет всю зиму (оброк, 2026-08-25)
  if (isWinterNewbie(player, now)) return true; // новичка мороз не трогает (Олег 2026-08-17)
  if (getDailyEggCost(buildings, player) <= 0) return true; // некому платить — нечего замораживать
  const nowSec = Math.floor(now / 1000);
  const warmUntil = Math.floor(Number(player?.winterWarmUntil) || 0);
  // Производство/заморозка считается ТОЛЬКО по РАБОЧИМ МЕСТАМ (Олег 2026-08-21):
  // «считать зиму по количеству рабочих мест». Главный очаг греет занятых
  // работников (getHeatPopulation, фолбэк на всё население при workers=0) и держит
  // добычу/банк/рынок/бои. БЕЗРАБОТНЫЕ на заморозку НЕ влияют — их греть можно по
  // желанию, отдельным очагом (feedUnemployedWinterEggs); кого не греют, тот
  // постепенно теряет их (resolveWinterUnemployedLeave), но производство не встаёт.
  return warmUntil >= nowSec;
}

// «Заморожено» ли королевство ПРЯМО СЕЙЧАС: зима идёт, есть кого греть, а очаг
// не оплачен. Жёсткий гейт (задача Олега 2026-08-17): пока заморожено — рынок,
// банковские проценты и добыча из пула ПОЛНОСТЬЮ выключены, пока игрок не
// подкинет яйца Василиска в очаг (→ isWarm=true снимает заморозку целиком).
export function isFrozen(player, buildings, now = Date.now()) {
  return isWinter(now) && !isWarm(player, buildings, now);
}

// ── Множитель производства для окна [lastCollectedAt, now] ────────────────────
// Замораживается ТОЛЬКО «холодная» (неоплаченная) зимняя доля окна. До-зимнее
// время и оплаченное тепло дают полную выдачу.
export function winterProductionMult(player, buildings, lastCollectedAt, nowSec = Math.floor(Date.now() / 1000)) {
  if (!isWinter(nowSec * 1000)) return 1;
  if (spearHearthCoversWinter(player, nowSec * 1000)) return 1; // Копьё воткнуто в очаг: производство не мёрзнет (2026-09-18)
  if (playerHasWalkerSpear(player, nowSec * 1000)) return 1; // Копьё Ходока: производство не мёрзнет
  if (isWinterNewbie(player, nowSec * 1000)) return 1; // новичка мороз не трогает (Олег 2026-08-17)
  const dailyCost = getDailyEggCost(buildings, player);
  if (dailyCost <= 0) return 1;

  const last = Number(lastCollectedAt) || nowSec;
  const totalWindow = Math.max(1, nowSec - last);

  const win = currentWinterWindow(nowSec * 1000);
  const wStart = Math.max(last, win.startSec);
  const wEnd = Math.min(nowSec, win.endSec);
  const winterSec = Math.max(0, wEnd - wStart);
  if (winterSec <= 0) return 1;

  const warmUntil = Math.floor(Number(player?.winterWarmUntil) || 0);
  const warmSec = Math.max(0, Math.min(wEnd, warmUntil) - wStart);
  const coldWinterSec = Math.max(0, winterSec - warmSec);

  const frozenFraction = Math.min(1, coldWinterSec / totalWindow);
  return Math.max(0, +(1 - frozenFraction).toFixed(4));
}

// ── Съесть яйца (Склад → Очаг): покупает тепло ───────────────────────────────
export function feedWinterEggs(telegramId, amount) {
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  if (!isWinter()) return { error: 'not_winter' };
  const bal = Math.floor(player.basiliskEggs || 0);
  const amt = Math.floor(Number(amount) || 0);
  if (!(amt > 0)) return { error: 'bad_amount' };
  if (amt > bal) return { error: 'not_enough_eggs', balance: bal };

  const buildings = db.getPlayerBuildings(telegramId);
  let dailyCost = getDailyEggCost(buildings, player);
  const nowSec = Math.floor(Date.now() / 1000);

  // Задача Олега 2026-08-17: «если человек докидывает яйца в костёр — пусть
  // засчитываются ТОЖЕ». Раньше при 0 назначенных работниках (dailyCost=0) мы
  // возвращали eaten:0 и НЕ списывали/НЕ считали яйца — игрок кидал в очаг, а они
  // «не засчитывались» (winterEggsBurned не рос). Теперь бросок ВСЕГДА
  // засчитывается: если назначенных работников нет, цену тепла берём по всему
  // населению королевства (минимум 1), чтобы яйца купили реальное время тепла и
  // попали в winterEggsBurned.
  if (dailyCost <= 0) {
    let pop = 0;
    for (const b of buildings || []) pop += Math.max(0, Math.floor(Number(b.population) || 0));
    dailyCost = Math.max(1, pop);
  }

  // Продлеваем тепло от текущего момента (или от уже оплаченного «до»).
  const base = Math.max(nowSec, Math.floor(Number(player.winterWarmUntil) || 0));

  const secondsBought = Math.floor((amt / dailyCost) * 86400);
  const warmUntil = base + secondsBought;
  const newBal = bal - amt;
  const burned = Math.floor(player.winterEggsBurned || 0) + amt;

  db.updatePlayer(telegramId, { basiliskEggs: newBal, winterWarmUntil: warmUntil, winterEggsBurned: burned });
  // Задача Олега 2026-08-18: яйца, брошенные в очаг зимой, БОЛЬШЕ НЕ СГОРАЮТ — они
  // переносятся в игровую казну (SYSTEM), где станут добычей будущего одиночного
  // квеста «Спящий Василиск». winterEggsBurned оставляем как счётчик «скормлено в
  // очаг» (сколько игрок потратил на тепло), но фактически яйца не уничтожаются.
  try { db.addTreasuryEggs(amt, 'winter'); } catch (_) {}
  return { ok: true, eaten: amt, balance: newBal, warmUntil, dailyCost };
}

// ── Накормить и обогреть БЕЗРАБОТНЫХ (задача Олега 2026-08-21) ────────────────
// Отдельный очаг для незанятого населения. Продлевает winterUnemployedWarmUntil.
// Пока он горит — безработные не уходят; как только гаснет — начинают уходить
// постепенно, доля/сутки от холодного времени (см. resolveWinterUnemployedLeave).
// На производство/заморозку этот очаг НЕ влияет — их держит главный очаг (isWarm).
export function feedUnemployedWinterEggs(telegramId, amount) {
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  if (!isWinter()) return { error: 'not_winter' };
  const bal = Math.floor(player.basiliskEggs || 0);
  const amt = Math.floor(Number(amount) || 0);
  if (!(amt > 0)) return { error: 'bad_amount' };
  if (amt > bal) return { error: 'not_enough_eggs', balance: bal };

  const buildings = db.getPlayerBuildings(telegramId);
  const dailyCost = getUnemployedDailyEggCost(buildings, player);
  if (dailyCost <= 0) return { error: 'no_unemployed' };

  const nowSec = Math.floor(Date.now() / 1000);
  const base = Math.max(nowSec, Math.floor(Number(player.winterUnemployedWarmUntil) || 0));
  const secondsBought = Math.floor((amt / dailyCost) * 86400);
  const warmUntil = base + secondsBought;
  const newBal = bal - amt;
  const burned = Math.floor(player.winterEggsBurned || 0) + amt;

  db.updatePlayer(telegramId, { basiliskEggs: newBal, winterUnemployedWarmUntil: warmUntil, winterEggsBurned: burned });
  try { db.addTreasuryEggs(amt, 'winter_unemployed'); } catch (_) {}
  return { ok: true, eaten: amt, balance: newBal, unemployedWarmUntil: warmUntil, dailyCost };
}

// ── Бунт войск: паёк яиц Василиска зимой (задача Олега 2026-08-22) ────────────
// «В PvP произошёл бунт войск. Солдаты бунтуют: жители города, за которых они
// сражаются, жируют в тепле, пока они проливают кровь на поле боя. Требуют паёк —
// хотя бы 1/4 яйца Василиска на бойца в сутки. Пока требование не выполнено — в
// бой они больше не идут.»
//
// Отдельный очаг winterTroopWarmUntil (не путать с главным winterWarmUntil для
// производства и winterUnemployedWarmUntil для безработных). Цена пайка =
// ceil(число_войск / 4) яиц в сутки. Пока паёк оплачен (winterTroopWarmUntil в
// будущем) — войска идут в бой; как только истёк — бунт, PvP-атаки блокируются
// (см. gate в routes/battle.js). Яйца не сгорают — уходят в казну (SYSTEM).
// Паёк войск: доля яйца Василиска на бойца в сутки = 1/DIVISOR. Олег 14.09.2026:
// 1/4 яйца на юнит (как было ранее) → divisor 4. Переопределяемо env.
const TROOP_EGG_DIVISOR = (() => {
  const v = Number(process.env.WINTER_TROOP_EGG_DIVISOR);
  return Number.isFinite(v) && v > 0 ? v : 4;
})();
export function getTotalTroopsFor(player) {
  const tr = (player && player.troops) || {};
  let s = 0;
  for (const v of Object.values(tr)) s += Math.max(0, Math.floor(Number(v) || 0));
  return s;
}
export function getTroopRationDailyEggCost(player) {
  return Math.ceil(getTotalTroopsFor(player) / TROOP_EGG_DIVISOR);
}
// Бунт активен: зима идёт, не новичок, есть войска и паёк истёк.
export function isTroopMutiny(player, now = Date.now()) {
  if (!isWinter(now)) return false;
  if (isWinterNewbie(player, now)) return false;
  if (getTotalTroopsFor(player) <= 0) return false;
  // 🔱 Копьё кормит армию (Дрон 2026-09-19): у кого воткнуто Копьё в очаг или есть
  // Копьё Ходока — армия сыта и согрета без пайка, бунта нет.
  if (spearHearthCoversWinter(player, now) || playerHasWalkerSpear(player, now)) return false;
  const nowSec = Math.floor(now / 1000);
  const warmUntil = Math.floor(Number(player?.winterTroopWarmUntil) || 0);
  return warmUntil < nowSec;
}
export function feedTroopWinterEggs(telegramId, amount) {
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  if (!isWinter()) return { error: 'not_winter' };
  const bal = Math.floor(player.basiliskEggs || 0);
  const amt = Math.floor(Number(amount) || 0);
  if (!(amt > 0)) return { error: 'bad_amount' };
  if (amt > bal) return { error: 'not_enough_eggs', balance: bal };
  const troops = getTotalTroopsFor(player);
  if (troops <= 0) return { error: 'no_troops' };
  const dailyCost = Math.max(1, getTroopRationDailyEggCost(player));

  const nowSec = Math.floor(Date.now() / 1000);
  const base = Math.max(nowSec, Math.floor(Number(player.winterTroopWarmUntil) || 0));
  const secondsBought = Math.floor((amt / dailyCost) * 86400);
  const warmUntil = base + secondsBought;
  const newBal = bal - amt;
  const burned = Math.floor(player.winterEggsBurned || 0) + amt;

  db.updatePlayer(telegramId, { basiliskEggs: newBal, winterTroopWarmUntil: warmUntil, winterEggsBurned: burned });
  try { db.addTreasuryEggs(amt, 'winter_troops'); } catch (_) {}
  return { ok: true, eaten: amt, balance: newBal, troopWarmUntil: warmUntil, dailyCost };
}

// ── Постепенный уход непрогретых безработных (задача Олега 2026-08-21) ─────────
// «Кормить и греть безработных можно по желанию, но если не греть — уйдут; если
// не грел день, уйдёт какой-то процент относительно дня и количества людей».
// Т.е. уход НЕ разовый в конце зимы, а плавный: за каждый непрогретый интервал
// уходит доля текущих безработных = ставка/сутки × (холодные_секунды / 86400).
// База пересчитывается каждый тик → экспоненциальное затухание (процент от того,
// сколько людей осталось). Работники (рабочие места) не трогаются — производство
// гейтит только главный очаг (isWarm). Вернуть ушедших дорого = ре-рост с нуля.
const POP_BUILDING_TYPES = new Set(['hut', 'townhall']);

// Суточная доля непрогретых безработных, которая уходит (env-переопределяемо).
export function unemployedDailyLeaveRate() {
  const v = Number(process.env.WINTER_UNEMPLOYED_LEAVE_RATE);
  return Number.isFinite(v) && v > 0 && v <= 1 ? v : 0.10; // 10%/сутки по умолчанию
}

function shrinkPopulationTo(buildings, target, nowSec) {
  // Оставляем `target` жителей (в самых крупных домах), остальных — уводим.
  const popB = buildings
    .filter((b) => POP_BUILDING_TYPES.has(b.type))
    .sort((a, b) => (Number(b.population) || 0) - (Number(a.population) || 0));
  let remaining = Math.max(0, Math.floor(target));
  for (const b of popB) {
    const cur = Math.max(0, Math.floor(Number(b.population) || 0));
    const keep = Math.min(cur, remaining);
    remaining -= keep;
    if (keep !== cur) db.updateBuilding(b.id, { population: keep, lastPopulationUpdate: nowSec });
  }
}

export function resolveWinterUnemployedLeave(now = Date.now()) {
  if (!WINTER_ENABLED) return 0;
  const nowSec = Math.floor(now / 1000);
  const win = currentWinterWindow(now);
  if (nowSec < win.startSec) return 0;                       // зима ещё не началась
  // Учитываем холод только в пределах сезона; после конца — финальный добор
  // остаточного холодного хвоста между последним тиком и концом зимы.
  const effNow = Math.min(nowSec, win.endSec);
  const rate = unemployedDailyLeaveRate();

  const players = db.getAllPlayers ? db.getAllPlayers() : [];
  // Карта зданий по владельцу — один скан (см. tickBankInterest / scout-perf-fix).
  const bldByOwner = new Map();
  if (db.getAllBuildings) {
    for (const b of db.getAllBuildings()) {
      let arr = bldByOwner.get(b.playerId);
      if (!arr) { arr = []; bldByOwner.set(b.playerId, arr); }
      arr.push(b);
    }
  }
  let affected = 0;
  for (const player of players) {
    const tid = String(player.id || player.telegramId || '');
    if (!tid) continue;
    if (player.isBot || tid.startsWith('bot_') || tid.startsWith('npc_') || tid === 'SYSTEM') continue;

    // Сколько холодного времени уже учли (default = начало ТЕКУЩЕЙ зимы).
    // Курсор из прошлой зимы (< начала текущей) сбрасываем на старт этой зимы.
    let last = Math.floor(Number(player.winterUnemployedLeaveCheckedAt) || 0);
    if (last < win.startSec) last = win.startSec;
    if (last >= effNow) continue;                            // всё учтено до текущего момента

    // Новичка мороз не трогает — просто двигаем курсор.
    if (isWinterNewbie(player, now)) { db.updatePlayer(tid, { winterUnemployedLeaveCheckedAt: effNow }); continue; }

    // 🔱 Копьё в очаге (Olegka 2026-09-18): синее пламя греет и безработных —
    // они не уходят до конца этой и всей следующей зимы. Просто двигаем курсор.
    if (spearHearthCoversWinter(player, now)) { db.updatePlayer(tid, { winterUnemployedLeaveCheckedAt: effNow }); continue; }

    const buildings = bldByOwner.get(tid) || [];
    const totalPop = getTotalPopulation(buildings);
    const workers = getWorkingPopulation(buildings, player);
    const unemployed = Math.max(0, totalPop - workers);
    if (unemployed <= 0) { db.updatePlayer(tid, { winterUnemployedLeaveCheckedAt: effNow }); continue; }

    // Холодные (непрогретые) секунды в окне [last, effNow] = время после оплаты.
    const warmUntil = Math.floor(Number(player.winterUnemployedWarmUntil) || 0);
    const coldStart = Math.max(last, warmUntil);
    const coldSec = Math.max(0, effNow - coldStart);
    if (coldSec > 0) {
      const leaveFrac = Math.min(1, rate * (coldSec / 86400));
      const leaving = Math.floor(unemployed * leaveFrac);
      if (leaving > 0) {
        shrinkPopulationTo(buildings, totalPop - leaving, nowSec);
        affected++;
        console.log(`[winter-leave] ${tid} ${leaving}/${unemployed} unemployed left (cold ${(coldSec / 3600).toFixed(1)}h)`);
      }
    }
    db.updatePlayer(tid, { winterUnemployedLeaveCheckedAt: effNow });
  }
  if (affected) console.log(`[winter-leave] ${affected} kingdoms lost unemployed`);
  return affected;
}

// ── Жёсткое опустошение брошенных королевств (задача Олега 2026-08-21) ────────
// Возврат СТАРОЙ жёсткой логики «никто не жёг очаг → весь город пустеет», но с
// одним условием: срабатывает ТОЛЬКО если игрок за всю неделю зимы не разжёг
// НИ ОДНОГО огня НИ РАЗУ (winterEggsBurned === 0) — ни главный очаг, ни очаг
// безработных. Такие королевства реально брошены: зимой из них уходит ВСЁ
// население (не только безработные), а весной их будут сносить новички.
//
// Отличие от постепенного ухода безработных (resolveWinterUnemployedLeave):
//   • тот уводит по проценту/сутки только БЕЗРАБОТНЫХ у тех, кто грел работников
//     но забил на безработных — работники (рабочие места) остаются;
//   • этот — полное опустошение ВСЕГО города у тех, кто вообще не появлялся и не
//     кинул ни яйца за всю неделю.
// Срабатывает один раз, после окончания зимы (неделя прошла → «ни разу за неделю»
// стало окончательным фактом). Идемпотентность — флаг winterAbandonedResolved.
export function resolveWinterAbandonedEmpty(now = Date.now()) {
  if (!WINTER_ENABLED) return 0;
  const nowSec = Math.floor(now / 1000);
  const win = currentWinterWindow(now);
  // Условие «за всю неделю ни разу» можно закрыть только когда неделя кончилась.
  if (nowSec < win.endSec) return 0;

  const players = db.getAllPlayers ? db.getAllPlayers() : [];
  const bldByOwner = new Map();
  if (db.getAllBuildings) {
    for (const b of db.getAllBuildings()) {
      let arr = bldByOwner.get(b.playerId);
      if (!arr) { arr = []; bldByOwner.set(b.playerId, arr); }
      arr.push(b);
    }
  }
  let emptied = 0;
  for (const player of players) {
    const tid = String(player.id || player.telegramId || '');
    if (!tid) continue;
    if (player.isBot || tid.startsWith('bot_') || tid.startsWith('npc_') || tid === 'SYSTEM') continue;
    if (Number(player.winterAbandonedResolved) >= win.startSec) continue; // уже разобрали в ЭТУ зиму

    // Новичка мороз не трогает — не опустошаем, просто закрываем вопрос.
    if (isWinterNewbie(player, now)) { db.updatePlayer(tid, { winterAbandonedResolved: nowSec }); continue; }

    // Зажёг хоть раз (главный очаг ИЛИ очаг безработных) → город не брошен.
    const burned = Math.floor(Number(player.winterEggsBurned) || 0);
    if (burned > 0) { db.updatePlayer(tid, { winterAbandonedResolved: nowSec }); continue; }

    const buildings = bldByOwner.get(tid) || [];
    const totalPop = getTotalPopulation(buildings);
    if (totalPop <= 0) { db.updatePlayer(tid, { winterAbandonedResolved: nowSec }); continue; }

    // Донатер (когда-либо платил TON), но огонь зимой не жёг — НЕ опустошаем
    // (Олег 2026-08-24): «оставляем в покое, пусть не рушатся и остаются пока с
    // людьми, но без гарнизонов». Оставляем население, снимаем гарнизон (войска),
    // город не помечаем winterAbandoned → в весенние «Руины» он не попадает.
    const donated = Number(player.totalDeposited || 0) > 0;
    if (donated) {
      const hadTroops = player.troops && Object.values(player.troops).some((n) => Number(n) > 0);
      db.updatePlayer(tid, {
        winterAbandonedResolved: nowSec,
        winterDonorSpared: nowSec,
        ...(hadTroops ? { troops: { infantry: 0, archers: 0, cavalry: 0, catapults: 0 } } : {}),
      });
      console.log(`[winter-abandon] ${tid} пощажён как донатер (гарнизон снят, население оставлено)`);
      continue;
    }

    // Ни одного огня за всю неделю + есть население → город пустеет целиком.
    shrinkPopulationTo(buildings, 0, nowSec);
    db.updatePlayer(tid, { winterAbandonedResolved: nowSec, winterAbandoned: nowSec, winterAbandonedPop: totalPop });
    emptied++;
    console.log(`[winter-abandon] ${tid} emptied (${totalPop} pop left, никто не жёг за неделю)`);
  }
  if (emptied) console.log(`[winter-abandon] ${emptied} kingdoms emptied (never lit any fire all week)`);
  return emptied;
}

// ── Возврат «переплаченных» яиц по окончании зимы (задача Олега 2026-08-24) ───
// «Сделай чтобы все яйца, которые были зачислены сверх нормы, по окончанию зимы
// вернулись на склад.» Игрок, кормя очаг, покупал ТЕПЛО на время
// (secondsBought = eggs/dailyCost×86400). Кто накидал яиц с запасом — оплатил
// тепло ДАЛЬШЕ конца зимы (winterWarmUntil > WINTER_END). Эта «сверх-нормы»
// переплата зимой не пригодится (зима кончилась), поэтому по её окончании
// возвращаем эквивалент яиц обратно на склад игрока (basiliskEggs) и списываем
// их из казны (removeTreasuryEggs — симметрично тому, как feed* их туда клал).
//
// Считаем по трём очагам, каждый со своей суточной ценой тепла:
//   • главный  winterWarmUntil          — getDailyEggCost
//   • безработ. winterUnemployedWarmUntil — getUnemployedDailyEggCost
//   • войска   winterTroopWarmUntil       — getTroopRationDailyEggCost
// Возврат = floor(overSec/86400 × dailyCost). Очаги подрезаем до WINTER_END
// (тепло за гранью зимы всё равно не действует), флаг winterEggRefundResolved —
// идемпотентность (один раз после конца зимы). Боты/SYSTEM исключены.
export function resolveWinterEggRefund(now = Date.now()) {
  if (!WINTER_ENABLED) return 0;
  const nowSec = Math.floor(now / 1000);
  const win = currentWinterWindow(now);
  const winterEndSec = win.endSec;
  // «Сверх нормы» становится окончательным фактом только когда зима кончилась.
  if (nowSec < winterEndSec) return 0;

  const players = db.getAllPlayers ? db.getAllPlayers() : [];
  const bldByOwner = new Map();
  if (db.getAllBuildings) {
    for (const b of db.getAllBuildings()) {
      let arr = bldByOwner.get(b.playerId);
      if (!arr) { arr = []; bldByOwner.set(b.playerId, arr); }
      arr.push(b);
    }
  }
  let refundedPlayers = 0;
  let refundedEggsTotal = 0;
  for (const player of players) {
    const tid = String(player.id || player.telegramId || '');
    if (!tid) continue;
    if (player.isBot || tid.startsWith('bot_') || tid.startsWith('npc_') || tid === 'SYSTEM') continue;
    if (Number(player.winterEggRefundResolved) >= win.startSec) continue; // уже вернули в ЭТУ зиму

    const buildings = bldByOwner.get(tid) || [];
    const updates = {};
    let refund = 0;

    // Главный очаг (производство): цена по отапливаемому населению.
    const mainWU = Math.floor(Number(player.winterWarmUntil) || 0);
    if (mainWU > winterEndSec) {
      const dc = getDailyEggCost(buildings, player);
      if (dc > 0) refund += Math.floor(((mainWU - winterEndSec) / 86400) * dc);
      updates.winterWarmUntil = winterEndSec;
    }
    // Очаг безработных.
    const unempWU = Math.floor(Number(player.winterUnemployedWarmUntil) || 0);
    if (unempWU > winterEndSec) {
      const dc = getUnemployedDailyEggCost(buildings, player);
      if (dc > 0) refund += Math.floor(((unempWU - winterEndSec) / 86400) * dc);
      updates.winterUnemployedWarmUntil = winterEndSec;
    }
    // Очаг войск (паёк).
    const troopWU = Math.floor(Number(player.winterTroopWarmUntil) || 0);
    if (troopWU > winterEndSec) {
      const dc = getTroopRationDailyEggCost(player);
      if (dc > 0) refund += Math.floor(((troopWU - winterEndSec) / 86400) * dc);
      updates.winterTroopWarmUntil = winterEndSec;
    }

    updates.winterEggRefundResolved = nowSec;
    if (refund > 0) {
      updates.basiliskEggs = Math.floor(Number(player.basiliskEggs) || 0) + refund;
    }
    db.updatePlayer(tid, updates);
    if (refund > 0) {
      // Симметрично feed*: яйца ушли в казну — теперь возвращаются игроку.
      try { db.removeTreasuryEggs(refund, 'winter_refund'); } catch (_) {}
      refundedPlayers++;
      refundedEggsTotal += refund;
      console.log(`[winter-refund] ${tid} +${refund}🥚 back to warehouse (overpaid warmth)`);
    }
  }
  if (refundedPlayers) console.log(`[winter-refund] refunded ${refundedEggsTotal}🥚 to ${refundedPlayers} kingdoms (eggs credited over the norm)`);
  return refundedPlayers;
}

// ── Состояние зимы для клиента ──────────────────────────────────────────────
export function getWinterClientState(player, buildings, now = Date.now()) {
  const active = isWinter(now);
  // Показываем и берём цену тепла по «отапливаемому» населению: занятые
  // работники, а при их отсутствии — всё население (см. getHeatPopulation).
  const workingPopulation = getHeatPopulation(buildings, player);
  const perWorker = eggsPerWorkerPerDay();
  const dailyEggCost = workingPopulation * perWorker;
  const nowSec = Math.floor(now / 1000);
  const warmUntil = Math.floor(Number(player?.winterWarmUntil) || 0);
  const newbieExempt = isWinterNewbie(player, now); // новичка мороз не трогает (Олег 2026-08-17)
  const hoursWarmLeft = warmUntil > nowSec ? +((warmUntil - nowSec) / 3600).toFixed(1) : 0;
  // Безработные (Олег 2026-08-21): отдельный очаг + уход в конце зимы.
  const unemployedPopulation = getUnemployedPopulation(buildings, player);
  const unemployedDailyEggCost = unemployedPopulation * perWorker;
  const unemployedWarmUntil = Math.floor(Number(player?.winterUnemployedWarmUntil) || 0);
  const unemployedWarm = !active || newbieExempt || unemployedPopulation <= 0 || unemployedWarmUntil >= nowSec;
  const hoursUnemployedWarmLeft = unemployedWarmUntil > nowSec ? +((unemployedWarmUntil - nowSec) / 3600).toFixed(1) : 0;
  // Безработные уходят ПОСТЕПЕННО, пока их очаг не оплачен (Олег 2026-08-21):
  // «если не грел день — уйдёт процент относительно дня и количества людей».
  const unemployedAtRisk = active && !newbieExempt && unemployedPopulation > 0 && unemployedWarmUntil < nowSec;
  // 🔱 Копьё в очаге (Olegka 2026-09-18): воткнувший Копьё — тёплый без яиц эту и
  // следующую зиму (синий очаг). Право воткнуть = есть Копьё Ходока (квота Стены).
  const spearStuck = spearHearthCoversWinter(player, now);
  const hasSpear = playerHasWalkerSpear(player, now);
  const spearEligible = active && !spearStuck && hasSpear;
  // «Тёплое»/заморозка считаются ТОЛЬКО по рабочим местам — главный очаг
  // (winterWarmUntil). Безработные на заморозку не влияют (см. isWarm).
  const warm = !active || newbieExempt || dailyEggCost <= 0 || warmUntil >= nowSec || spearStuck || hasSpear;
  // 🍗 Бунт войск (Олег 2026-08-22): паёк 1/4 яйца на бойца в сутки, иначе
  // войска не идут в PvP-бой. Отдельный очаг winterTroopWarmUntil.
  const troopCount = getTotalTroopsFor(player);
  const troopDailyEggCost = getTroopRationDailyEggCost(player);
  const troopWarmUntil = Math.floor(Number(player?.winterTroopWarmUntil) || 0);
  const hoursTroopWarmLeft = troopWarmUntil > nowSec ? +((troopWarmUntil - nowSec) / 3600).toFixed(1) : 0;
  // 🔱 Копьё кормит армию (Дрон 2026-09-19): воткнул Копьё в очаг ИЛИ есть Копьё
  // Ходока → армия сыта и согрета без пайка, бунта нет.
  const troopFedBySpear = active && troopCount > 0 && (spearStuck || hasSpear);
  const troopMutiny = active && !newbieExempt && troopCount > 0 && troopWarmUntil < nowSec && !spearStuck && !hasSpear;
  const win = currentWinterWindow(now);
  return {
    active,
    startsAt: win.startMs,
    endsAt: win.endMs,
    eggsPerWorkerPerDay: perWorker,
    workingPopulation,
    dailyEggCost,
    warmUntil,
    warm,
    newbieExempt,
    heatOff: isHeatFree(now), // обогрев отключён для всех — клиент прячет очаг
    hoursWarmLeft,
    totalPopulation: getTotalPopulation(buildings),
    unemployedPopulation,
    unemployedDailyEggCost,
    unemployedWarmUntil,
    unemployedWarm,
    hoursUnemployedWarmLeft,
    unemployedAtRisk,
    // 🍗 Бунт войск: паёк яиц (Олег 2026-08-22)
    troopCount,
    troopDailyEggCost,
    troopWarmUntil,
    hoursTroopWarmLeft,
    troopMutiny,
    troopFedBySpear,
    // 🔱 Копьё в очаге (2026-09-18)
    hasSpear,
    spearStuck,
    spearEligible,
    // замерзает: зима идёт, есть рабочие места, но главный очаг не оплачен
    // (новичка не трогает). Копьё в очаге / Копьё Ходока снимают заморозку.
    // Безработные на заморозку производства не влияют.
    frozen: active && !newbieExempt && dailyEggCost > 0 && warmUntil < nowSec && !spearStuck && !hasSpear,
  };
}
