// server/walkers.js — «Ходоки» (White Walkers) + «Амулет Дракариса» (STAGE).
//
// ЗАДАЧА ОЛЕГА (2026-08-21, обновлено 2026-08-22). Общегородское событие Crownville:
//   • Год делится на 4 сезона (Весна → Лето → Осень → Зима), по неделе каждый.
//   • ХОДОКИ приходят ТОЛЬКО Зимой и осаждают городскую СТЕНУ. У всего города
//     есть 3 сезона (Весна, Лето, Осень = 3 недели) чтобы СОБРАТЬ и укрепить
//     Стену РЕСУРСАМИ (еда + дерево + руда). Стена держит осаду, если её мощь
//     ≥ мощи войска Ходоков. (2026-08-22 Олег: Стену копим ресурсами, а не золотом.)
//   • АМУЛЕТ ДРАКАРИСА — единственный на весь Crownville. Стоит 1 млрд ЗОЛОТА,
//     покупает его ТОЛЬКО ОДИН игрок (владелец кампании), но остальные жители
//     могут скинуться золотом в общий пул. Когда пул достигает 1 млрд — владелец
//     получает Амулет. В самый критический момент зимы владелец «Призывает Гидру
//     Дракариса», и она уничтожает войско Ходоков — Crownville спасён.
//
// Всё состояние ГЛОБАЛЬНОЕ и лежит в settings['walkersState'] — миграция БД не
// нужна. Модуль самодостаточен (собственный календарь сезонов), чтобы его можно
// было спокойно обкатать на стейдже, не трогая боевую экономику.

import db from './db.js';
import { getPlayerLeagueIndex, getLeagueMeta, getTownhallBonus, calculateBuildingPopulation } from './game.js';
import { getResearchBonuses } from './research.js';
import { debitSystem, creditSystem } from './system-treasury.js';
import { notifyPlayer } from './notify.js';

const STATE_KEY = 'walkersState';

// ── Стройка Стены: наём безработных (Oleg 2026-08-25) ────────────────────────
// «Корона выделяет средства хозяйствам, которые пошлют безработных на стройку».
// Игрок отправляет N своих жителей на котлован Стены: житель СПИСЫВАЕТСЯ из
// населения (стимул строить новые дома, чтобы плодить людей), Дом платит золото
// из КАЗНЫ (перераспределение, не эмиссия — не разгоняет инфляцию), а стройка
// прибавляет мощь Стене. Экономика:
//   • оплата за работника — из казны Дома (debitSystem), а не «из воздуха»;
//   • оплата > стоимости содержания дома, чтобы строить дома было выгодно;
//   • суточный лимит на игрока — чтобы не выкачивать казну одним махом.
// КРЕДИТНЫЙ МОДУЛЬ СТРОЙКИ ОТКЛЮЧЁН (задача Олега 2026-08-27): «что за самоуправство
// на выдаче кредита за людей на стройку Стены? Отключи этот модуль». Аванс и заём
// убраны (PAY=REPAY=0) — Корона больше НЕ выдаёт золото/кредит за работников.
// Остаётся лишь добровольный вклад на редкие «несчастные случаи»: до ~10 чел/сутки
// от каждого, без оплаты и без долгов. Остаточные старые долги прощаются (см. accrueLaborRepayment).
export const WALL_LABOR_PAY_PER_WORKER = Number(process.env.WALKERS_LABOR_PAY) || 0; // золото/работник из казны Дома (аванс) — ОТКЛЮЧЕНО
export const WALL_LABOR_REPAY_PER_WORKER = Number(process.env.WALKERS_LABOR_REPAY) || 0; // золото/работник возврата — ОТКЛЮЧЕНО (нет займа)
export const WALL_LABOR_REPAY_DAYS = Number(process.env.WALKERS_LABOR_REPAY_DAYS) || 20; // за сколько суток гасится заём (не используется при REPAY=0)
export const WALL_LABOR_POWER_PER_WORKER = Number(process.env.WALKERS_LABOR_POWER) || 1000; // мощи Стене за работника
export const WALL_LABOR_DAILY_CAP = Number(process.env.WALKERS_LABOR_CAP) || 10; // работников/сутки на игрока (~10/день на каждого — Oleg 27.08)
export const WALL_LABOR_LIFETIME_USES = Number(process.env.WALKERS_LABOR_USES) || 100000; // фактически без лимита: редкие ЧП повторяются, вклад добровольный без кредита
const WALL_LABOR_DAY_MS = 24 * 60 * 60 * 1000;

// ── Набор работников на стройку: пауза + несчастные случаи (Oleg 2026-08-26) ──
// «Пока набор останавливаем — нехватки нет, все трудоустроены. Но возможны
// несчастные случаи на производстве, и тогда набор снова откроется.»
// Набор ЗАКРЫТ по умолчанию; несчастный случай (редко, на тике) открывает его на
// короткое окно, пока Корона добирает замену выбывшим.
const WALL_LABOR_RECRUIT_OPEN_DEFAULT = String(process.env.WALKERS_LABOR_RECRUIT_OPEN || '') === '1'; // форс-открытие через env
const WALL_LABOR_ACCIDENT_CHANCE = Number(process.env.WALKERS_LABOR_ACCIDENT_CHANCE) || 0.0022; // вероятность несч. случая за тик (тик = 5 мин)
const WALL_LABOR_ACCIDENT_OPEN_MS = Number(process.env.WALKERS_LABOR_ACCIDENT_OPEN_HOURS || 6) * 60 * 60 * 1000; // на сколько открывается набор после случая

// ── Календарь сезонов ───────────────────────────────────────────────────────
// Якорь цикла и длина сезона. По умолчанию неделя на сезон (4 недели = год).
// На стейдже длину/фазу легко переопределить через env для быстрых прогонов.
const SEASON_ANCHOR = new Date('2026-08-24T12:00:00+03:00').getTime(); // старт «Весны» = конец прод-зимы (WINTER_ENDS_AT 12:00 МСК)
const SEASON_LEN_SEC = Number(process.env.WALKERS_SEASON_LEN_SEC) || 7 * 86400;
// Ходоки приходят НЕ в самом начале зимы, а в её СЕРЕДИНЕ (Olegka 2026-09-14):
// первая половина зимы = холода/подготовка с видимым отсчётом «до прихода Ходоков»,
// осада (siege) и взыскание оброка/раид стартуют строго в момент прихода. Доля
// зимы до прихода Ходоков; клиентский таймер tWalkersArrive считает по этой же доле.
const WALKERS_ARRIVE_FRAC = (() => {
  const f = Number(process.env.WALKERS_ARRIVE_FRAC);
  return (Number.isFinite(f) && f >= 0 && f < 1) ? f : 0.5;
})();
// Подготовка к обороне (постройка/укрепление Стены + выкуп Амулета Дракариса)
// закрывается ЗА СУТКИ ДО прихода Ходоков (Olegka 2026-09-14): последний день
// перед приходом — «локдаун», город встречает Ходоков с тем, что успел собрать.
// В панели тикает таймер до закрытия подготовки. Ноль/env=0 отключает окно.
const PREPARE_LOCK_SEC = (() => {
  const v = Number(process.env.WALKERS_PREPARE_LOCK_SEC);
  return (Number.isFinite(v) && v >= 0) ? v : 86400; // 24 часа
})();
// Явный АБСОЛЮТНЫЙ момент прихода Ходоков = старт баталии (эпоха, ms). Позволяет
// владельцу назначить ТОЧНОЕ время осады, не завися от доли зимы (Olegka 2026-09-18:
// «новый отсчёт на сегодня 12.00 МСК, по окончании — баталия, одна на всех»). Действует
// ТОЛЬКО если попадает в текущую зиму; 0/пусто = штатный расчёт по WALKERS_ARRIVE_FRAC.
const ARRIVE_OVERRIDE_MS = (() => {
  const v = Number(process.env.WALKERS_ARRIVE_OVERRIDE_MS);
  return (Number.isFinite(v) && v > 0) ? v : 0;
})();
// «Отмени на эту зиму приход Ходоков» (Olegka 2026-10-11). Зимы (ms старта сезона),
// в которые Ходоки НЕ приходят: нет осады, взыскания оброка, бана Рынка и разграбления.
// Сама зима (холод/яйца в очаг) идёт как обычно; Копьё за квоту Стены выдаётся сразу
// с началом зимы (grantSpearsInCancelledWinter). Откат — убрать дату из списка.
const WALKERS_SKIP_WINTER_STARTS = new Set([
  new Date('2026-10-12T12:00:00+03:00').getTime(),
]);
// ПАУЗА механики Ходоков и Стены на неограниченное время (Olegka 2026-11-09): каждая
// зима — «без Ходоков» (нет осады/оброка/бана Рынка/разграбления), вклады в Стену,
// работники, выкуп/призыв Амулета и докидка войск закрыты. Казна Амулета, артефакты,
// охота на Александрину работают как раньше. Откат: WALKERS_PAUSED=0 или false здесь.
export const WALKERS_PAUSED = process.env.WALKERS_PAUSED !== '0';
// WALLREBUILD-2212 (Олег 22.12.2026): пока Ходоки не приходили, Стена обветшала - от неё осталась десятая часть, город
// восстанавливает её заново. Включается env WALKERS_REBUILD=1: цель 80 млн, оброк по лигам = 2-3 дня добычи, грабёж ОДИН раз
// (без банка и клановых надбавок), принудительный выкуп Амулета не действует - исход решает только мощь Стены.
export const WALL_REBUILD = process.env.WALKERS_REBUILD === '1';
const REBUILD_GOAL = 80_000_000;
const REBUILD_REMAINS_FRAC = 0.1;                       // что осталось от старой Стены (доля новой цели)
const REBUILD_TRIBUTE = [15000, 75000, 350000, 900000, 1000000, 1100000, 4000000]; // Нищая ... Феникс
const REBUILD_LOSS = { held: { paid: 0, unpaid: 0.25 }, fell: { paid: 0.1, unpaid: 0.4 } };
function isSkippedWinterStart(ms) {
  return WALKERS_PAUSED || WALKERS_SKIP_WINTER_STARTS.has(ms);
}
export function isWalkersCancelledWinter(now = Date.now()) {
  const s = getSeasonAt(now);
  return s.season === 'winter' && !s.forced && isSkippedWinterStart(s.startsAt);
}
export const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
export const SEASON_RU = { spring: 'Весна', summer: 'Лето', autumn: 'Осень', winter: 'Зима' };
export const SEASON_EMOJI = { spring: '🌸', summer: '☀️', autumn: '🍂', winter: '❄️' };

// ── Экономика события ────────────────────────────────────────────────────────
// Амулет — за ЗОЛОТО (1 млрд). Стена — за РЕСУРСЫ (еда/дерево/руда).
export const DRAKARIS_GOAL = Number(process.env.WALKERS_DRAKARIS_GOAL) || 1_000_000_000; // 1 млрд золота
// Доля ПИКОВОЙ армии Ходоков, которую сжигает призванный Василиск (двухфакторная
// осада, порт со стейджа, Olegka 2026-09-16): summonDrakaris больше НЕ авто-победа —
// Василиск выжигает DRAKARIS_KILL_FRAC пика, а ОСТАВШИЙСЯ вал должна погасить Стена.
// «Пограничье»: если Стена < (1−KILL)·пик — пробьют даже с Василиском; тюнинг силы
// Ходоков: WALKERS_BASE_POWER ≈ Стена/(1−KILL). Дефолт 0.5.
export const DRAKARIS_KILL_FRAC = Math.min(1, Math.max(0, Number(process.env.WALKERS_DRAKARIS_KILL_FRAC) || 0.5));
// Базовая мощь войска Ходоков в первую зиму (= сколько ресурсов нужно в Стену).
// 2026-08-22 (Олег): цену Стены сделать высокой, но подъёмной для всего города за
// 3 сезона с запасом. На стейдже совокупно доступно ~2 млрд еды+дерева+руды →
// цель 1 млрд оставляет городу ~половину ресурсов в запасе. С каждой пережитой
// зимой угроза +50%.
export const WALKER_BASE_POWER = Number(process.env.WALKERS_BASE_POWER) || (WALL_REBUILD ? REBUILD_GOAL : 1_000_000_000);
// Число самих Ходоков в орде (визуальный счётчик орды = HORDE_TOTAL на клиенте).
// Olegka 2026-09-17: «ходоков поставь 220000 и в предпросмотр мне тоже».
export const WALKER_HORDE_COUNT = Number(process.env.WALKERS_HORDE_COUNT) || 300000;
// Рост угрозы за каждую пережитую зиму. Олег 2026-09-16: «общая цена Стены с
// Дракарисом должна стоить 1 млрд, а не 1.5 млрд» → эскалация выключена (0),
// цель Стены держится на базовых 1 млрд. Откат: WALKERS_GROWTH_PER_WINTER=0.5.
export const WALKER_GROWTH_PER_WINTER = Number(process.env.WALKERS_GROWTH_PER_WINTER ?? 0);
// 1 единица ресурса (еда/дерево/руда) вклада = 1 единица мощи Стены. Стена не
// «тратится» между зимами, но осада Ходоков наносит ей урон — см. resolveWinter.
export const WALL_RES_PER_POWER = 1;
// Ресурсы, которыми копится Стена.
export const WALL_RESOURCES = ['food', 'wood', 'ore'];
// Минимальный остаток ресурса/золота, который нельзя опустошать вкладами.
export const MIN_RES_FLOOR = 0;
export const MIN_GOLD_FLOOR = 0;

// Мастер-выключатель на случай экстренного отката без пересборки.
export const WALKERS_ENABLED = process.env.WALKERS_ENABLED !== 'false';

// ── Казна Амулета: заниженные ставки (ЗАДАЧА ОЛЕГА 2026-08-31) ────────────────
// «Класть в банк под ЗАНИЖЕННЫЙ процент т.к. очень много голд.» Ставки маленькие,
// чтобы огромная казна (сотни млн голд) не разгоняла эмиссию.
const TREASURY_BANK_RATE_PER_DAY = Number(process.env.WALKERS_TREASURY_BANK_RATE) || 0.0005; // 0.05%/сут — банк
const TREASURY_LOAN_RATE_PER_DAY = Number(process.env.WALKERS_TREASURY_LOAN_RATE) || 0.0005; // 0.05%/сут — кредит
const TREASURY_LOAN_TERM_DAYS = Number(process.env.WALKERS_TREASURY_LOAN_DAYS) || 30; // темп ленивого возврата кредита
// ⚠️ Предохранители Казны Амулета (владелец 2026-09-02): держатель мог выдать заём
// любого размера, а возврат выметал ВСЁ золото заёмщика из рук каждый тик (золото
// «добывается в ноль»). Теперь: (1) возврат берёт лишь ДОЛЮ голда из рук, оставляя
// заёмщику остальное; (2) заём выдаётся ТОЛЬКО с ЯВНОГО согласия заёмщика (treasuryRespondLoan).
const TREASURY_REPAY_INCOME_SHARE = (() => { const r = Number(process.env.WALKERS_TREASURY_REPAY_SHARE); return (Number.isFinite(r) && r > 0 && r <= 1) ? r : 0.2; })(); // возврат ≤ 20% голда в руках за тик
const TREASURY_DAY_MS = 24 * 60 * 60 * 1000;
const TREASURY_LOG_MAX = 120;

// ── Оброк Стены (ЗАДАЧА ОЛЕГА 2026-08-25, ПОРТ СТЕЙДЖ→ПРОД) ──────────────────
// Каждый горожанин обязан заплатить Стене ОБРОК — минимальный вклад ресурсами в
// Стену за сезоны сбора (Весна/Лето/Осень). Кто к приходу Зимы НЕ внёс оброк:
//   • К нему ЛИЧНО приходят Ходоки и грабят TRIBUTE_PLUNDER_FRAC его имущества.
//   • Он лишается права торговать на Рынке ВЕСЬ следующий сезон (Весну после Зимы).
// ×2 ко ВСЕМ лигам (ЗАДАЧА ОЛЕГА 2026-08-27): в связи с «Полной Анигиляцией» грейда
// всех зданий в ивенте Руин цена невыплаты оброка выросла — базовый оброк удвоен
// (3000→6000), масштаб по лигам ниже сохраняется (умножается на TRIBUTE_LEAGUE_MULT).
// ÷2 ОБРАТНО (ЗАДАЧА ОЛЕГА 2026-08-28): ивент «Тотальная Аннигиляция» ЗАВЕРШЁН —
// цена невыплаты оброка возвращается к норме, базовый оброк спущен ×2 (6000→3000).
// «Убрать нападение Ходоков» (ЗАДАЧА ОЛЕГА 2026-09-14): полный килл-свитч РАЗОРЕНИЯ
// (раид/оброк). При WALKERS_RAID_DISABLED=1 Ходоки НИКОГО не грабят и не банят Рынок —
// награды/казна/Стена/визуальная осада продолжают жить, но ЛИЧНОГО нападения на игроков
// (плюндер имущества + бан продаж) больше нет. Действует и на ранее наложенные баны.
export const WALKERS_RAID_DISABLED = String(process.env.WALKERS_RAID_DISABLED || '') === '1';
// ── «Докинуть войско в бой» (ЗАДАЧА ОЛЕГА 2026-09-18) ─────────────────────────
// Во время осады игрок может бросить своё войско на орду Ходоков. Списывается
// СЛУЧАЙНОЕ число юнитов (≤ SIEGE_REINFORCE_MAX_UNITS, но не больше, чем у игрока),
// за каждый юнит начисляется SIEGE_REINFORCE_TON_PER_UNIT игрового ТОН. Награда
// ЛОКНУТА (tons+lockedTons): её нельзя вывести/торговать, только тратить в игре
// (герои, прокачки, ускорения — списание из tons, инвариант в db ужимает lockedTons).
// Одна попытка на игрока за осаду (winterKey).
export const SIEGE_REINFORCE_MAX_UNITS = Math.max(1, Math.floor(Number(process.env.WALKERS_REINFORCE_MAX_UNITS) || 1000));
export const SIEGE_REINFORCE_TON_PER_UNIT = Math.max(0, Number(process.env.WALKERS_REINFORCE_TON_PER_UNIT) || 0.005);
const SIEGE_REINFORCE_TROOP_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
export const TRIBUTE_PER_PLAYER = Math.max(0, Number(process.env.WALKERS_TRIBUTE_PER_PLAYER) || 3000);
export const TRIBUTE_PLUNDER_FRAC = Math.min(0.95, Math.max(0, Number(process.env.WALKERS_TRIBUTE_PLUNDER_FRAC) || 0.5));
// Стена не готова → разорение достаётся ВСЕМ (Olegka 2026-09-14). Кто НЕ набрал квоту
// оброка — теряет 50% (TRIBUTE_PLUNDER_FRAC) + заморозка продаж на рынке. Кто квоту
// НАБРАЛ — всё равно теряет 20% (лучше укрепились, но Стена всё же пала), БЕЗ бана рынка.
export const TRIBUTE_PAID_PLUNDER_FRAC = Math.min(TRIBUTE_PLUNDER_FRAC, Math.max(0, Number(process.env.WALKERS_TRIBUTE_PAID_PLUNDER_FRAC) || 0.2));
// ── Оброк масштабируется по ЛИГЕ плательщика (ЗАДАЧА ОЛЕГА 2026-08-25) ─────────
// «Почему оброк такой маленький? Я в Платине, а оброк всего 3к». Оброк — это доля
// богатства города, а лига = сила королевства (см. LEAGUE_DEFS в game.js). Чем выше
// лига, тем больше минимальный оброк Стене. Множители на базу TRIBUTE_PER_PLAYER
// (Нищая=×1). Индексы лиг: 0 Нищая, 1 Бронза, 2 Серебро, 3 Золото, 4 Платина, 5 Высшая,
// 6 Орден Феникса (Olegka 2026-09-15: «пересчитай оброк с учётом Лиги Феникса ещё» —
// раньше idx6 клампился к idx5=×120, элита Феникса платила как Высшая; продолжаем
// удвоение ряда 60→120→240, чтобы сильнейшие несли самый большой оброк Стене).
// ×2 квота для ВЕРХНИХ лиг (ЗАДАЧА ОЛЕГА 2026-09-24: «подними квоту в два раза, кроме
// нижних трёх лиг»). Стена требует ежегодного обслуживания — квота вдвое выросла для
// всех, кроме Нищей/Бронзы/Серебра (idx 0/1/2 без изменений). Золото 30→60, Платина
// 60→120, Высшая 120→240, Феникс 240→480.
export const TRIBUTE_LEAGUE_MULT = [1, 3, 10, 60, 120, 240, 480];
// Оброк для конкретного индекса лиги (округляем до целого ресурса).
export function tributeRequiredForLeague(idx) {
  if (WALL_REBUILD) return REBUILD_TRIBUTE[Math.max(0, Math.min(REBUILD_TRIBUTE.length - 1, Math.floor(Number(idx) || 0)))];
  const n = TRIBUTE_LEAGUE_MULT.length;
  const i = Math.max(0, Math.min(n - 1, Math.floor(Number(idx) || 0)));
  return Math.round(TRIBUTE_PER_PLAYER * TRIBUTE_LEAGUE_MULT[i]);
}
// Оброк, вменяемый игроку по его текущей лиге (по силе королевства).
export function tributeRequiredFor(telegramId) {
  let idx = 0;
  try { idx = getPlayerLeagueIndex(String(telegramId)); } catch { idx = 0; }
  return tributeRequiredForLeague(idx);
}
// Таблица «лига → оброк» для клиента (чтобы люди понимали шкалу).
export function tributeLeagueTable() {
  return TRIBUTE_LEAGUE_MULT.map((_, idx) => {
    const m = getLeagueMeta(idx) || {};
    return { idx, id: m.id || null, name: m.name || null, icon: m.icon || null, required: tributeRequiredForLeague(idx) };
  });
}
const TRIBUTE_MIN_ACCOUNT_AGE_SEC = Number(process.env.WALKERS_TRIBUTE_MIN_AGE_SEC) || 7 * 86400;
const TRIBUTE_PLUNDER_RES = ['gold', 'food', 'wood', 'ore'];

// ── Разграбление при ПАДЕНИИ Стены (ЗАДАЧА ОЛЕГА 2026-09-17: «Если Стена сегодня
// падёт — Ходоки отбирают у ВСЕХ игроков 50%: и с игровых балансов (ресурсы на
// руках), и из банка; всё, кроме ТОН»). Отдельная от оброка механика: срабатывает
// ТОЛЬКО когда исход осады = 'breached' (Стену пробили), ровно ОДИН раз за это
// пробитие, и бьёт по ВСЕМ игрокам (не только неплательщикам). Грабятся ресурсы
// gold/food/wood/ore на руках + такие же вклады в банке; ТОН-вклады и tons НЕ
// трогаются. Килл-свитч env WALKERS_BREACH_PLUNDER_DISABLED=1.
export const WALKERS_BREACH_PLUNDER_FRAC = Math.min(0.95, Math.max(0, Number(process.env.WALKERS_BREACH_PLUNDER_FRAC) || 0.5));
export const WALKERS_BREACH_PLUNDER_DISABLED = WALL_REBUILD || String(process.env.WALKERS_BREACH_PLUNDER_DISABLED || '') === '1';

// ── Стена поделена между КЛАНАМИ (ЗАДАЧА ОЛЕГА 2026-08-26) ────────────────────
// «Корона видит всех». Стена условно делится на участки между всеми кланами: у
// каждого клана — своя часть Стены (квота = сумма оброков его участников по лигам).
// Клан, который в ПРОЦЕНТАХ закрыл свою часть хуже всех, следующей Зимой получает
// САМЫЙ большой разгром от Ходоков — даже если Стена в целом устоит и Ходоки не
// прорвутся полностью, участникам плохо донативших кланов всё равно «не сладко».
// Человек БЕЗ клана, который не платит оброк, — «совсем не повезёт».
//   • Коллективный раид клана = его недобор доли Стены × CLAN_RAID_MAX_EXTRA к
//     доле грабежа ВСЕХ участников (даже уплативших личный оброк).
//   • Худшему клану — дополнительный флэт WORST_CLAN_BONUS (строго «больше всех»).
//   • Бесклановому неплательщику — CLANLESS_NODONATE_EXTRA сверх личного грабежа.
//   • Итоговая доля грабежа с игрока капается MAX_TOTAL_PLUNDER.
export const CLAN_RAID_MAX_EXTRA = WALL_REBUILD ? 0 : Math.min(0.9, Math.max(0, Number(process.env.WALKERS_CLAN_RAID_MAX_EXTRA) || 0.4));
export const WORST_CLAN_BONUS = WALL_REBUILD ? 0 : Math.min(0.5, Math.max(0, Number(process.env.WALKERS_WORST_CLAN_BONUS) || 0.15));
export const CLANLESS_NODONATE_EXTRA = WALL_REBUILD ? 0 : Math.min(0.9, Math.max(0, Number(process.env.WALKERS_CLANLESS_EXTRA) || 0.25));
export const MAX_TOTAL_PLUNDER = Math.min(0.95, Math.max(TRIBUTE_PLUNDER_FRAC, Number(process.env.WALKERS_MAX_TOTAL_PLUNDER) || 0.9));

// Считаем, как каждый клан закрыл СВОЮ часть Стены (в процентах от квоты).
// Квота клана = сумма оброков его участников (по их лигам); закрыто = сумма их
// вкладов в Стену (tribute.paid) за текущий цикл. Возвращает отсортированный по
// возрастанию ratio список + карту clanId→standing + id худшего клана.
function computeClanWallStandings(state, now = Date.now()) {
  // «Закрыто» клан-долей = ресы + золото каждого участника (голд слит в оброк, 2026-09-15).
  const paid = combinedScoreMap(state);
  let clans = [];
  try { clans = db.getAllClans() || []; } catch { clans = []; }
  const rows = [];
  const byClan = {};
  for (const clan of clans) {
    if (!clan || !Array.isArray(clan.members)) continue;
    let required = 0; let done = 0; let members = 0;
    for (const m of clan.members) {
      const mid = String(m && (m.id || m));
      if (!mid) continue;
      const p = db.getPlayer(mid);
      if (!eligibleForTribute(p, now)) continue; // боты/новички/владелец не искажают квоту
      members++;
      required += tributeRequiredFor(mid);
      done += Math.max(0, Number(paid[mid]) || 0);
    }
    if (members <= 0 || required <= 0) continue; // клан без «обязанных» участников — вне зачёта
    const ratio = done / required;
    const row = {
      id: String(clan.id),
      name: clan.name || `#${clan.id}`,
      members,
      required: Math.round(required),
      done: Math.round(done),
      ratio,
      pct: Math.round(Math.min(1, ratio) * 100),
      shortfall: Math.max(0, 1 - Math.min(1, ratio)),
    };
    rows.push(row);
    byClan[row.id] = row;
  }
  rows.sort((a, b) => a.ratio - b.ratio);
  const worstClanId = rows.length ? rows[0].id : null;
  return { rows, byClan, worstClanId };
}

// ── Лента клана: журнал вкладов в Стену (2026-12-04) ──────────────────────────
// Только отображение: экономику не трогает. Журнал живёт в state.clanFeed
// ({ clanId: [{ t, playerId, name, what, amount }] }), не более CLAN_FEED_MAX
// последних записей на клан; сохраняется тем же saveState, что и сам вклад.
// what: 'res' (ресурсы в Стену), 'gold' (золото в Амулет/Стену), 'workers' (работники).
const CLAN_FEED_MAX = 30;
const CLAN_FEED_STALE_MS = 60 * 86400 * 1000; // клан без записей 60 дней — ключ чистим
function feedPlayerName(p, telegramId) {
  return String((p && (p.displayName || p.username || p.name)) || `#${telegramId}`).slice(0, 32);
}
function pushClanFeed(state, player, telegramId, what, amount, now = Date.now()) {
  try {
    const clanId = player && player.clanId ? String(player.clanId) : null;
    const amt = Math.round(Number(amount) || 0);
    if (!clanId || !(amt > 0)) return;
    if (!state.clanFeed || typeof state.clanFeed !== 'object') state.clanFeed = {};
    const arr = Array.isArray(state.clanFeed[clanId]) ? state.clanFeed[clanId] : [];
    arr.push({ t: now, playerId: String(telegramId), name: feedPlayerName(player, telegramId), what, amount: amt });
    if (arr.length > CLAN_FEED_MAX) arr.splice(0, arr.length - CLAN_FEED_MAX);
    state.clanFeed[clanId] = arr;
    for (const k of Object.keys(state.clanFeed)) {
      const a = state.clanFeed[k];
      const last = Array.isArray(a) && a.length ? Number(a[a.length - 1].t) || 0 : 0;
      if (now - last > CLAN_FEED_STALE_MS) delete state.clanFeed[k];
    }
  } catch { /* журнал не должен ломать вклад */ }
}
// Лента для клиента: журнал Стены + (аналог, пока Стена на паузе) последние
// поступления в казну клана из clan.treasuryLog. Лёгкая: одна запись клана,
// просмотр ≤ CLAN_FEED_SCAN хвоста лога, ≤ 30 записей на выход.
const CLAN_FEED_SCAN = 300;
const CLAN_FEED_TREASURY_MAX = 15;
function buildClanFeed(state, clanId) {
  if (!clanId) return [];
  const out = [];
  const wallArr = (state.clanFeed && Array.isArray(state.clanFeed[clanId])) ? state.clanFeed[clanId] : [];
  for (const e of wallArr) {
    if (!e) continue;
    out.push({ t: Number(e.t) || 0, playerId: String(e.playerId || ''), name: e.name || '?', what: e.what, amount: Number(e.amount) || 0 });
  }
  try {
    const clan = db.getClan(clanId);
    const log = (clan && Array.isArray(clan.treasuryLog)) ? clan.treasuryLog : [];
    let added = 0;
    for (let i = log.length - 1, seen = 0; i >= 0 && seen < CLAN_FEED_SCAN && added < CLAN_FEED_TREASURY_MAX; i--, seen++) {
      const e = log[i];
      if (!e || e.type !== 'income' || !e.from || e.source === 'king_commission') continue;
      const amounts = {};
      let any = false;
      for (const [k, v] of Object.entries(e.amounts || {})) {
        const n = Number(v) || 0;
        if (n > 0) { amounts[k] = k === 'tons' ? +n.toFixed(3) : Math.round(n); any = true; }
      }
      if (!any) continue;
      const p = db.getPlayer(String(e.from));
      out.push({ t: (Number(e.ts) || 0) * 1000, playerId: String(e.from), name: feedPlayerName(p, e.from), what: 'treasury', amounts });
      added++;
    }
  } catch { /* казна недоступна — только журнал Стены */ }
  out.sort((a, b) => b.t - a.t);
  return out.slice(0, CLAN_FEED_MAX);
}

// Доля грабежа Ходоками с конкретного игрока следующей Зимой с учётом:
// личного оброка + того, как его КЛАН закрыл свою часть Стены + бесклановости.
function raidPlunderFracFor(p, paidMap, standings, now = Date.now(), wallHeld = false) {
  const tid = String(p.id || p.telegramId || '');
  const paidEnough = (Number(paidMap[tid]) || 0) >= tributeRequiredFor(tid);
  if (WALL_REBUILD) return REBUILD_LOSS[wallHeld ? 'held' : 'fell'][paidEnough ? 'paid' : 'unpaid'];
  // Стена не готова → грабят всех: набрал квоту → 20% (укрепился лучше), не набрал → 50%.
  let frac = paidEnough ? TRIBUTE_PAID_PLUNDER_FRAC : TRIBUTE_PLUNDER_FRAC;
  const clanId = p.clanId ? String(p.clanId) : null;
  if (clanId && standings.byClan[clanId]) {
    const st = standings.byClan[clanId];
    frac += st.shortfall * CLAN_RAID_MAX_EXTRA;          // коллективный раид за недобор доли Стены
    if (clanId === standings.worstClanId) frac += WORST_CLAN_BONUS; // худшему клану — больше всех
  } else if (!clanId && !paidEnough) {
    frac += CLANLESS_NODONATE_EXTRA;                     // без клана и не донатил → «совсем не повезёт»
  }
  return Math.min(MAX_TOTAL_PLUNDER, frac);
}

// ── Выборы держателя казны Амулета (ЗАДАЧА ОЛЕГА 2026-08-23) ─────────────────
// Каждый год (цикл сезонов) весь город заново копит золото на Амулет в общий
// котёл. Держатель казны (тот, на чьём счету «лежит» это золото) НЕ назначается
// сам собой — его ИЗБИРАЮТ:
//   • Первые 3 дня Весны — окно ВЫДВИЖЕНИЯ: любой может заявиться в кандидаты
//     («стать сборщиком/лидером»). После окна выдвижение закрыто.
//   • Дальше и до конца Весны — ГОЛОСОВАНИЕ (1 голос на игрока).
//   • Летом победитель известен — это держатель казны, распоряжается золотом.
// Отдельно: АМУЛЕТ (и охраняющий Василиск) достаётся тому, кто вкинул БОЛЬШЕ
// всех золота — до следующей зимы, с иммунитетом на нападения. Василиск
// ПЕРЕДАВАЕМ и СДАЁТСЯ В АРЕНДУ (эффект неожиданности для атакующего).
// Длина окна выдвижения масштабируется под длину сезона (3 из 7 дней), чтобы
// событие корректно прогонялось на стейдже с укороченными сезонами.
export const CANDIDACY_FRAC = Number(process.env.WALKERS_CANDIDACY_FRAC) || (3 / 7);
// На сколько по умолчанию Василиск отдаётся в аренду (часы) — верхняя граница.
export const GUARD_RENT_MAX_HOURS = Number(process.env.WALKERS_GUARD_RENT_MAX_HOURS) || 48;

// ── Дефолтное состояние ─────────────────────────────────────────────────────
function defaultState() {
  return {
    wall: { power: 0, contributions: {} }, // общая Стена, вклады игроков золотом
    // Набор работников на стройку (Oleg 2026-08-26): по умолчанию ЗАКРЫТ, открывается
    // на короткое окно после «несчастного случая на производстве».
    labor: {
      reopenUntil: 0,      // ms: набор открыт, пока now < reopenUntil (после несч. случая)
      lastAccidentAt: 0,   // ms: когда был последний несчастный случай
      accidentCount: 0,    // сколько всего несчастных случаев произошло
    },
    drakaris: {
      ownerId: null,          // LEGACY: держатель казны (= treasurerId), для совместимости
      ownerName: null,
      pool: 0,                // сколько золота собрано в пул
      contributions: {},      // { telegramId: сумма } — вклады золотом (лидерборд)
      purchased: false,       // пул достиг 1 млрд → Амулет у владельца
      summoned: false,        // Гидра призвана (Амулет израсходован)
      consumedAt: null,
      // ── Выборы держателя казны ─────────────────────────────────────────────
      cycleKey: null,         // ключ текущего годового цикла (для ежегодного сброса)
      candidates: {},         // { telegramId: { name, at } } — заявившиеся кандидаты
      votes: {},              // { voterId: candidateId } — по одному голосу
      treasurerId: null,      // избранный держатель казны (резолвится летом)
      treasurerName: null,
      electionResolvedKey: null, // цикл, для которого выборы уже подведены (идемпот.)
      treasuryGameOwned: true,   // казна Амулета принадлежит ИГРЕ, а не игроку (Olegka 2026-09-17)
      // ── Амулет / Василиск ──────────────────────────────────────────────────
      guardTransferId: null,  // Василиск передан навсегда (до сброса) этому игроку
      guardTransferName: null,
      guardRentHolderId: null,// Василиск сдан в аренду этому игроку
      guardRentHolderName: null,
      guardRentUntil: null,   // ms — до когда действует аренда
      // ── Награда «Василиск + Амулет» выдаётся ТОЛЬКО ПОСЛЕ зимней битвы ──────
      // (ЗАДАЧА ОЛЕГА 2026-08-25: «Василиска с амулетом Дракариса получают после
      // битвы с ходоками после зимы, а не сейчас».) До зимней осады топ-вкладчик
      // оброка НЕ охраняется. Победитель года фиксируется во время зимы (pending)
      // и «получает Василиска» уже когда зима пережита (guardHolder*).
      guardHolderId: null,       // активный держатель Василиска (после пережитой зимы)
      guardHolderName: null,
      guardHolderWinterKey: null,// ключ зимы, за которую награда выдана
      guardActiveFrom: 0,        // ms — с какого момента Амулет РАБОТАЕТ в PvP (0=сразу).
                                 // Для досрочно выданного Амулета (владение уже сейчас) —
                                 // ставится на приход Ходоков: PvP-защита с ночной битвы
                                 // (Olegka 2026-09-17).
      pendingGuardId: null,      // кандидат в держатели (топ-1 оброка текущей зимы)
      pendingGuardName: null,
      pendingGuardWinterKey: null,
      // ── КАЗНА АМУЛЕТА (ЗАДАЧА ОЛЕГА 2026-08-31) ────────────────────────────
      // Отдельный счёт держателя казны: НЕ его личный баланс. Из казны нельзя
      // покупать ресы (пополнять соревнование) — только банк (под заниженный %)
      // или кредит игроку (возврат под заниженный %). НЕ сбрасывается годовым
      // циклом (ensureCycle её не трогает). Первичное наполнение — из собранного пула.
      treasury: {
        seeded: false,        // единожды наполнена стартовым пулом
        balance: 0,           // свободный голд казны (отдельный счёт)
        bank: 0,              // тело банковского вклада казны
        bankLastAt: 0,        // ms последнего начисления процентов
        bankInterestTotal: 0, // всего начислено процентов
        loans: [],            // [{ id, toId, toName, principal, owed, ... }] выданные кредиты
        log: [],              // [{ at, day, action, amount, targetId, targetName }] — журнал действий держателя
      },
    },
    // ── Оброк Стены (2026-08-25) ───────────────────────────────────────────────
    tribute: {
      cycleKey: null,          // годовой цикл, за который ведётся учёт уплаты оброка
      paid: {},                // { telegramId: сумма ресурсов, внесённых за цикл } — порог Копья
      score: {},               // { telegramId: голд+ресы, скинутые за цикл } — рейтинг топ-3
      top3: [],                // [{id,name,score}] — текущие держатели наград топ-3 (за цикл)
      top3Key: null,           // цикл, для которого посчитан top3
      enforcedWinterKey: null, // зима, за которую наказание уже взыскано (идемпот.)
      lastEnforced: null,      // { at, punished, plundered, banUntil } — лог
    },
    // ── «Докинуть войско» за осаду (Olegka 2026-09-18): кто и сколько юнитов уже
    // бросил на орду в ТЕКУЩУЮ осаду (одна попытка/игрок). Сбрасывается сменой зимы.
    reinforce: { winterKey: null, byPlayer: {} },
    // ── Василиск Александрина: круглогодичная охота держателей Посоха (Olegka 2026-09-23) ─
    // Держатель «Посоха Генерала Ходока» (и тот, кому Посох одолжили в аренду) раз в
    // неделю в СЛУЧАЙНЫЙ день недели, зайдя в игру, может заморозить Василиска
    // Александрину и с шансом 2% выиграть её Амулет Дракариса. Один шанс/неделю.
    basiliskHunt: {
      staffGrants: {},  // { telegramId: untilMs } — кому одолжили Посох (арендаторы)
      usedWeek: {},     // { telegramId: weekKey } — неделя последней попытки (1 шанс/нед.)
      wonWeek: {},      // { telegramId: weekKey } — неделя выигрыша (лог)
      lastResult: {},   // { telegramId: { won, at, week } }
    },
    walkerLevel: 0,           // сколько зим уже пришло (рост угрозы)
    lastWinterKey: null,      // ключ последней обработанной зимы (идемпотентность)
    lastOutcome: null,        // 'held' | 'breached' | 'saved_by_hydra'
    lastOutcomeAt: null,
    history: [],              // краткий лог исходов зим
  };
}

function loadState() {
  const raw = db.getSetting(STATE_KEY);
  if (!raw || typeof raw !== 'object') return defaultState();
  const d = defaultState();
  const st = {
    ...d,
    ...raw,
    wall: { ...d.wall, ...(raw.wall || {}), contributions: (raw.wall && raw.wall.contributions) || {} },
    drakaris: {
      ...d.drakaris,
      ...(raw.drakaris || {}),
      contributions: (raw.drakaris && raw.drakaris.contributions) || {},
      candidates: (raw.drakaris && raw.drakaris.candidates) || {},
      votes: (raw.drakaris && raw.drakaris.votes) || {},
      treasury: {
        ...d.drakaris.treasury,
        ...((raw.drakaris && raw.drakaris.treasury) || {}),
        loans: (raw.drakaris && raw.drakaris.treasury && Array.isArray(raw.drakaris.treasury.loans)) ? raw.drakaris.treasury.loans : [],
        log: (raw.drakaris && raw.drakaris.treasury && Array.isArray(raw.drakaris.treasury.log)) ? raw.drakaris.treasury.log : [],
      },
    },
    tribute: {
      ...d.tribute,
      ...(raw.tribute || {}),
      paid: (raw.tribute && raw.tribute.paid) || {},
      score: (raw.tribute && raw.tribute.score) || {},
      top3: (raw.tribute && Array.isArray(raw.tribute.top3)) ? raw.tribute.top3 : [],
    },
    reinforce: {
      ...d.reinforce,
      ...(raw.reinforce || {}),
      byPlayer: (raw.reinforce && typeof raw.reinforce.byPlayer === 'object' && raw.reinforce.byPlayer) || {},
    },
    basiliskHunt: {
      ...d.basiliskHunt,
      ...(raw.basiliskHunt || {}),
      staffGrants: (raw.basiliskHunt && raw.basiliskHunt.staffGrants) || {},
      usedWeek: (raw.basiliskHunt && raw.basiliskHunt.usedWeek) || {},
      wonWeek: (raw.basiliskHunt && raw.basiliskHunt.wonWeek) || {},
      lastResult: (raw.basiliskHunt && raw.basiliskHunt.lastResult) || {},
    },
    history: Array.isArray(raw.history) ? raw.history : [],
  };
  // ── ОДНА ШКАЛА (задача Olegka 2026-09-15): «эту шкалу за ресурсы и эту за голду
  // объедини в одну — прибавь к 300-400 млн ресов те миллионы золота, что скопились
  // в Амулете». Разовый перенос УЖЕ накопленного пула Амулета в силу Стены (после
  // этого gold и ресы живут одной полосой — новый gold и так двойной записью идёт в
  // wall.power). Идемпотентно: флаг wall.drakarisPoolFolded фиксируется в первый же
  // saveState (все мутирующие пути сохраняются), повторно не переносит.
  if (!st.wall.drakarisPoolFolded) {
    const pool = Math.round(Number((st.drakaris && st.drakaris.pool) || 0));
    if (pool > 0) {
      st.wall.power = Math.round((st.wall.power || 0) + pool);
      console.log(`[walkers] one-fold: +${pool} gold pool → wall.power ${st.wall.power} (single-bar merge)`);
    }
    st.wall.drakarisPoolFolded = true;
  }
  // ── КАЗНА АМУЛЕТА У ИГРЫ (задача Olegka 2026-09-17: «Казна амулета переходит от
  // Дрона к игре»). Казна Амулета Дракариса больше НЕ принадлежит игроку-держателю
  // (был Дрон 446223925): ею владеет ИГРА (дом). Ни один игрок ей не распоряжается —
  // банк/кредиты/вывод залочены (treasuryHolderId → null), выборы казначея больше не
  // назначают владельца. Уже выданные кредиты возвращаются В КАЗНУ ИГРЫ как обычно.
  // Флаг форсится на каждой загрузке ⇒ клоббер-устойчив.
  if (st.drakaris) st.drakaris.treasuryGameOwned = true;
  // Разово: старая Стена обветшала. Прежняя мощь и имена строителей сохраняются в wall.legacy.
  if (WALL_REBUILD && !st.wall.rebuild2212) {
    st.wall.legacy = { power: st.wall.power || 0, contributions: st.wall.contributions || {}, at: Date.now() };
    st.wall.power = Math.round(WALKER_BASE_POWER * REBUILD_REMAINS_FRAC);
    st.wall.contributions = {};
    st.tribute.paid = {}; st.tribute.score = {}; st.tribute.top3 = []; st.tribute.top3Key = null;
    if (st.drakaris) { st.drakaris.purchased = false; st.drakaris.contributions = {}; st.drakaris.pool = 0; }
    st.wall.rebuild2212 = true;
    console.log(`[walkers] Стена обветшала: ${st.wall.legacy.power} → ${st.wall.power}`);
  }
  // ── Рычаг «Амулет выкуплен» (Olegka 2026-09-17: «исход должен зависеть от
  // Александрина»). При WALKERS_FORCE_PURCHASED=1 Амулет считается ВЫКУПЛЕННЫМ,
  // даже если пул < 1 млрд: кнопка «Дракарис» становится активной у держателя
  // (siegeAmuletHolder) в осаду, resolveSiegeAtArrival НЕ подводит исход
  // детерминированно ⇒ судьба Стены целиком в руках держателя Амулета: нажал —
  // Василиск спасает город, не нажал — Стену пробивают (см. tickWalkers).
  // Форсится на каждой загрузке ⇒ клоббер-устойчив; откат = снять env.
  if (process.env.WALKERS_FORCE_PURCHASED === '1' && !WALL_REBUILD && st.drakaris) {
    st.drakaris.purchased = true;
  }
  return st;
}

function saveState(state) {
  db.setSetting(STATE_KEY, state);
  return state;
}

// ── Календарь ────────────────────────────────────────────────────────────────
export function getSeasonAt(now = Date.now()) {
  const forced = process.env.WALKERS_FORCE_SEASON;
  if (forced && SEASONS.includes(forced)) {
    return { season: forced, index: SEASONS.indexOf(forced), forced: true, startsAt: now, endsAt: now + SEASON_LEN_SEC * 1000 };
  }
  const elapsed = Math.max(0, Math.floor((now - SEASON_ANCHOR) / 1000));
  const cyclePos = Math.floor(elapsed / SEASON_LEN_SEC);
  const index = ((cyclePos % 4) + 4) % 4;
  const seasonStartCycle = Math.floor((now - SEASON_ANCHOR) / (SEASON_LEN_SEC * 1000));
  const startsAt = SEASON_ANCHOR + seasonStartCycle * SEASON_LEN_SEC * 1000;
  const endsAt = startsAt + SEASON_LEN_SEC * 1000;
  return { season: SEASONS[index], index, forced: false, startsAt, endsAt };
}

// Момент прихода Ходоков = начало осады (середина зимы). До него зима идёт, но
// осады ещё нет — на клиенте тикает отсчёт «до прихода Ходоков».
export function walkersArriveAt(now = Date.now()) {
  const s = getSeasonAt(now);
  if (s.season !== 'winter') return null;
  if (isSkippedWinterStart(s.startsAt)) return null; // приход на эту зиму отменён
  // Явный override момента прихода имеет приоритет над долей зимы — но только если
  // он попадает в границы ТЕКУЩЕЙ зимы (иначе игнорируем как устаревший).
  if (ARRIVE_OVERRIDE_MS && ARRIVE_OVERRIDE_MS >= s.startsAt && ARRIVE_OVERRIDE_MS < s.endsAt) {
    return ARRIVE_OVERRIDE_MS;
  }
  return s.startsAt + Math.round(SEASON_LEN_SEC * 1000 * WALKERS_ARRIVE_FRAC);
}

// Момент закрытия подготовки = приход Ходоков − PREPARE_LOCK_SEC (сутки). Возвращает
// абсолютный ms или null вне зимы (когда прихода на горизонте текущего сезона нет).
export function prepareLockAt(now = Date.now()) {
  if (!(PREPARE_LOCK_SEC > 0)) return null;
  const arrive = walkersArriveAt(now);
  return arrive == null ? null : arrive - PREPARE_LOCK_SEC * 1000;
}
// Закрыта ли подготовка прямо сейчас (последние сутки до прихода и вся осада).
export function isPrepareLocked(now = Date.now()) {
  const lockAt = prepareLockAt(now);
  return lockAt != null && now >= lockAt;
}

export function isWalkerSiege(now = Date.now()) {
  if (!WALKERS_ENABLED) return false;
  if (process.env.WALKERS_FORCE_WINTER === 'true') return true;
  const s = getSeasonAt(now);
  if (s.season !== 'winter') return false;
  // Осада начинается только с приходом Ходоков (не с первого дня зимы — иначе событие
  // «стартует», пока идёт отсчёт до него, Olegka 2026-09-14). Момент прихода берём из
  // walkersArriveAt — так осада согласована с override точного времени баталии.
  const arrive = walkersArriveAt(now);
  return arrive != null && now >= arrive;
}

// Уникальный ключ текущей зимы (для идемпотентной обработки исхода).
function winterKey(now = Date.now()) {
  const s = getSeasonAt(now);
  if (s.season !== 'winter') return null;
  return `w:${s.startsAt}`;
}

// Мощь войска Ходоков в ТЕКУЩУЮ зиму (растёт по ходу зимы 0→peak + эскалация
// по числу пережитых зим).
export function walkerArmyPower(state, now = Date.now()) {
  const peak = Math.round(WALKER_BASE_POWER * (1 + (state.walkerLevel || 0) * WALKER_GROWTH_PER_WINTER));
  const s = getSeasonAt(now);
  if (s.season !== 'winter' && process.env.WALKERS_FORCE_WINTER !== 'true') return { current: 0, peak };
  if (isWalkersCancelledWinter(now)) return { current: 0, peak }; // приход отменён — орды нет
  // Наступление нарастает первую половину зимы, затем держит пик.
  const winterElapsed = Math.max(0, now - s.startsAt);
  const ramp = Math.min(1, winterElapsed / (SEASON_LEN_SEC * 1000 * 0.5));
  return { current: Math.round(peak * (0.25 + 0.75 * ramp)), peak };
}

// Сколько мощи Стены нужно, чтобы удержать осаду: без Амулета — весь пик; после
// призыва Василиска (сжигает DRAKARIS_KILL_FRAC) — только оставшийся вал.
export function wallNeeded(state, now = Date.now(), withDrakaris = false) {
  const peak = walkerArmyPower(state, now).peak;
  return Math.round(peak * (withDrakaris ? (1 - DRAKARIS_KILL_FRAC) : 1));
}

// ── Выборы держателя казны: календарь фаз ────────────────────────────────────
// Старт Весны текущего годового цикла (index: 0=Весна … 3=Зима).
function springStartAt(now = Date.now()) {
  const s = getSeasonAt(now);
  return s.startsAt - s.index * SEASON_LEN_SEC * 1000;
}
function electionCycleKey(now = Date.now()) {
  return `e:${springStartAt(now)}`;
}
// Фаза выборов: 'candidacy' | 'voting' | 'decided'.
// Выдвижение — первые CANDIDACY_FRAC Весны; голосование — до конца Весны;
// далее (Лето/Осень/Зима) — победитель известен.
export function getElectionPhase(now = Date.now()) {
  const s = getSeasonAt(now);
  const springStart = springStartAt(now);
  const candidacyEndsAt = springStart + Math.round(SEASON_LEN_SEC * 1000 * CANDIDACY_FRAC);
  const votingEndsAt = springStart + SEASON_LEN_SEC * 1000; // конец Весны
  if (s.season === 'spring') {
    if (now < candidacyEndsAt) return { phase: 'candidacy', candidacyEndsAt, votingEndsAt };
    return { phase: 'voting', candidacyEndsAt, votingEndsAt };
  }
  return { phase: 'decided', candidacyEndsAt, votingEndsAt };
}

// Топ-вкладчик золота в Амулет (получает Амулет + Василиска). null если пусто.
function topContributor(state) {
  const c = state.drakaris.contributions || {};
  let bestId = null; let best = 0;
  for (const [id, amt] of Object.entries(c)) {
    if (amt > best) { best = amt; bestId = id; }
  }
  return bestId ? { id: bestId, amount: best } : null;
}

// Ежегодный сброс сбора/выборов при наступлении новой Весны. Мутирует state.
function ensureCycle(state, now = Date.now()) {
  const key = electionCycleKey(now);
  if (state.drakaris.cycleKey === key) return false;
  // Новый год: обнуляем сбор золота, кандидатов, голоса, аренду/передачу Василиска.
  state.drakaris.cycleKey = key;
  state.drakaris.pool = 0;
  state.drakaris.contributions = {};
  state.drakaris.purchased = false;
  state.drakaris.summoned = false;
  state.drakaris.consumedAt = null;
  state.drakaris.candidates = {};
  state.drakaris.votes = {};
  state.drakaris.treasurerId = null;
  state.drakaris.treasurerName = null;
  state.drakaris.electionResolvedKey = null;
  state.drakaris.ownerId = null;
  state.drakaris.ownerName = null;
  state.drakaris.guardTransferId = null;
  state.drakaris.guardTransferName = null;
  state.drakaris.guardRentHolderId = null;
  state.drakaris.guardRentHolderName = null;
  state.drakaris.guardRentUntil = null;
  // Оброк Стены: новый год — обнуляем ведомость уплаты/рейтинг топ-3 (взыскание за
  // прошедшую зиму помечено отдельным enforcedWinterKey и не сбрасывается).
  state.tribute = state.tribute || { cycleKey: null, paid: {}, score: {}, top3: [], top3Key: null, enforcedWinterKey: null, lastEnforced: null };
  state.tribute.cycleKey = key;
  state.tribute.paid = {};
  state.tribute.score = {};
  state.tribute.top3 = [];
  state.tribute.top3Key = null;
  return true;
}

// Подводим выборы держателя казны, когда голосование закончилось (наступило Лето+).
// Идемпотентно: один раз на цикл. Мутирует state.
function resolveElectionIfNeeded(state, now = Date.now()) {
  const { phase } = getElectionPhase(now);
  if (phase !== 'decided') return false;
  const key = electionCycleKey(now);
  if (state.drakaris.electionResolvedKey === key) return false;
  // Считаем голоса.
  const tally = {};
  for (const cand of Object.values(state.drakaris.votes || {})) {
    if (cand) tally[cand] = (tally[cand] || 0) + 1;
  }
  const cands = state.drakaris.candidates || {};
  let winnerId = null; let winnerVotes = -1;
  for (const id of Object.keys(cands)) {
    const v = tally[id] || 0;
    // Тай-брейк: больше голосов → больше вклад золота → раньше заявился.
    if (v > winnerVotes) { winnerVotes = v; winnerId = id; }
    else if (v === winnerVotes && winnerId) {
      const cA = (state.drakaris.contributions || {})[id] || 0;
      const cB = (state.drakaris.contributions || {})[winnerId] || 0;
      if (cA > cB || (cA === cB && (cands[id].at || 0) < (cands[winnerId].at || 0))) winnerId = id;
    }
  }
  state.drakaris.electionResolvedKey = key;
  if (winnerId && !state.drakaris.treasuryGameOwned) {
    state.drakaris.treasurerId = String(winnerId);
    state.drakaris.treasurerName = cands[winnerId].name || `#${winnerId}`;
    state.drakaris.ownerId = state.drakaris.treasurerId;   // legacy-совместимость
    state.drakaris.ownerName = state.drakaris.treasurerName;
    console.log(`[walkers] treasurer elected: ${winnerId} (${state.drakaris.treasurerName}), votes=${winnerVotes}`);
  }
  return true;
}

// Активен ли иммунитет Амулета сейчас (Василиск охраняет). Охрана действует ТОЛЬКО
// когда награда за пережитую зиму уже ВЫДАНА (есть guardHolderId), Гидра не призвана.
// До зимней битвы (в фазе сбора оброка) НИКТО Василиском не охраняется — награда
// «после битвы с ходоками после зимы, а не сейчас» (ЗАДАЧА ОЛЕГА 2026-08-25).
function guardActive(state, now = Date.now()) {
  if (state.drakaris.summoned) return false;
  if (!state.drakaris.guardHolderId) return false;
  // PvP-защита Амулета включается только с момента guardActiveFrom. Для досрочно
  // выданного Амулета (владелец получает его уже сейчас, до битвы) защита стартует
  // ПОСЛЕ ночной битвы с Ходоками — их прихода (Olegka 2026-09-17). 0 = сразу.
  let from = Number(state.drakaris.guardActiveFrom) || 0;
  // Досрочная выдача (from>0): активация обязана совпадать с ПРИХОДОМ Ходоков.
  // Момент прихода мог сместиться (override WALKERS_ARRIVE_OVERRIDE_MS правили уже
  // после выдачи) — берём актуальный walkersArriveAt, а не «замороженный» при выдаче,
  // иначе Василиск оживает раньше срока и жжёт войска в PvP до прихода (Olegka
  // 2026-09-18: сжёг Щитам войска в 00:00 МСК, хотя приход в 12:00 МСК).
  if (from > 0) {
    const arrive = walkersArriveAt(now);
    if (arrive) from = arrive;
  }
  return now >= from;
}

// Кого сейчас реально охраняет Василиск: аренда > передача > держатель награды.
function effectiveGuardHolder(state, now = Date.now()) {
  if (!guardActive(state, now)) return null;
  if (state.drakaris.guardRentHolderId && state.drakaris.guardRentUntil && state.drakaris.guardRentUntil > now) {
    return { id: String(state.drakaris.guardRentHolderId), name: state.drakaris.guardRentHolderName, via: 'rent' };
  }
  if (state.drakaris.guardTransferId) {
    return { id: String(state.drakaris.guardTransferId), name: state.drakaris.guardTransferName, via: 'transfer' };
  }
  const id = state.drakaris.guardHolderId;
  if (!id) return null;
  const p = db.getPlayer(id);
  return { id: String(id), name: (p && (p.name || p.username)) || state.drakaris.guardHolderName || `#${id}`, via: 'owner' };
}

// Выдать «Василиска + Амулет» победителю оброка ПОСЛЕ пережитой зимы. Идемпотентно
// на зиму: если кандидат за эту зиму (pending) ещё не награждён — награждаем и
// начинаем свежий год охраны (аренда/передача обнуляются). Мутирует state.
function promoteGuardAfterWinter(state, resolvedWinterKey) {
  const d = state.drakaris;
  if (!resolvedWinterKey) return false;
  // ── Именные награды оброка (Копьё/Посох/Факел) активируются за пережитую зиму ──
  // независимо от Амулета: игроки получают их ПОСЛЕ обороны от Ходоков (Olegka
  // 2026-08-26), а не в момент уплаты оброка. Идемпотентно на зиму.
  const t = state.tribute;
  if (t && t.pendingReward && t.pendingReward.winterKey === resolvedWinterKey
      && (!t.activeReward || t.activeReward.winterKey !== resolvedWinterKey)) {
    t.activeReward = { ...t.pendingReward, activatedAt: Date.now() };
    t.pendingReward = null;
    const n3 = Array.isArray(t.activeReward.top3) ? t.activeReward.top3.length : 0;
    const ns = Array.isArray(t.activeReward.spears) ? t.activeReward.spears.length : 0;
    console.log(`[walkers] 🎖️ Награды оброка активированы за зиму ${resolvedWinterKey}: топ-${n3}, копий ${ns}`);
  }
  if (d.pendingGuardWinterKey !== resolvedWinterKey) return false; // нет кандидата этой зимы
  if (d.guardHolderWinterKey === resolvedWinterKey) return false;  // уже выдан
  d.guardHolderId = d.pendingGuardId ? String(d.pendingGuardId) : null;
  d.guardHolderName = d.pendingGuardName || null;
  d.guardHolderWinterKey = resolvedWinterKey;
  d.guardActiveFrom = 0; // обычная выдача ПОСЛЕ зимы → PvP-защита сразу
  d.pendingGuardId = null;
  d.pendingGuardName = null;
  d.pendingGuardWinterKey = null;
  // Свежий держатель — обнуляем прошлогоднюю аренду/передачу.
  d.guardTransferId = null; d.guardTransferName = null;
  d.guardRentHolderId = null; d.guardRentHolderName = null; d.guardRentUntil = null;
  if (d.guardHolderId) console.log(`[walkers] 🐉 Василиск/Амулет ВЫДАН ${d.guardHolderId} (${d.guardHolderName}) за пережитую зиму ${resolvedWinterKey}`);
  return true;
}

// Владелец Амулета = держатель награды за пережитую зиму (может распоряжаться
// Василиском). null, пока зима не пережита и награда не выдана.
function amuletOwner(state) {
  const id = state.drakaris.guardHolderId;
  if (!id) return null;
  const p = db.getPlayer(id);
  return { id: String(id), name: (p && (p.name || p.username)) || state.drakaris.guardHolderName || `#${id}`, amount: 0 };
}

// Кто держит Амулет Дракариса ПРЯМО СЕЙЧАС для показа в Складе и права призыва.
// Порт со стейджа (Olegka 2026-09-16), адаптированный под прод-таймлайн:
//   • МЕЖДУ зимами — выданная за пережитую зиму награда (effectiveGuardHolder:
//     аренда > передача > держатель guardHolderId);
//   • В ТЕКУЩУЮ зиму, когда сбор ЗАКРЫТ (isPrepareLocked, за сутки до прихода) —
//     Амулет уже «выкован» и лежит у ТОП-1 донора этой зимы: снимок pendingGuardId
//     (ставится в enforceTribute с приходом), а до снимка — текущий лидер топ-3.
// Именно этот держатель (и только он) вправе призвать Василиска в момент осады.
function siegeAmuletHolder(state, now = Date.now()) {
  const eff = effectiveGuardHolder(state, now);
  if (eff) return eff; // награда уже выдана (пережитая зима / аренда / передача)
  if (!isPrepareLocked(now)) return null; // сбор ещё идёт — предмет не выкован
  const d = state.drakaris;
  const wkey = winterKey(now);
  if (d.pendingGuardId && String(d.pendingGuardWinterKey) === String(wkey)) {
    const p = db.getPlayer(d.pendingGuardId);
    return { id: String(d.pendingGuardId), name: (p && (p.name || p.username)) || d.pendingGuardName || `#${d.pendingGuardId}`, via: 'owner' };
  }
  // До снимка pendingGuard (сбор закрыт, но Ходоки ещё не пришли) — текущий лидер.
  const t = state.tribute || {};
  const arr = (t.pendingReward && String(t.pendingReward.winterKey) === String(wkey) && t.pendingReward.top3)
    || t.top3 || [];
  const w = arr[0];
  if (w) return { id: String(w.id), name: w.name, via: 'owner' };
  return null;
}

// ── Досрочная выдача Амулета + подведение исхода при ПРИХОДЕ (Olegka 2026-09-17) ──
// «Амулет уже сейчас должен быть у владельца, только работать в PvP он начнёт завтра
// после ночной битвы с Ходоками; исход битвы виден сразу.»
//   • grantAmuletEarlyIfLocked — как только сбор закрыт (isPrepareLocked, сутки до
//     прихода), Амулет ВЛАДЕЕТСЯ топ-1 донором уже сейчас (guardHolderId), но его
//     PvP-защита (guardActiveFrom) стартует только с прихода Ходоков — «завтра после
//     ночной битвы». Идемпотентно на зиму.
function grantAmuletEarlyIfLocked(state, now = Date.now()) {
  if (WALL_REBUILD) return false; // Амулет даёт только охота на Александрину, нынешний держатель остаётся
  if (!isPrepareLocked(now)) return false;         // сбор ещё идёт — Амулет не «выкован»
  const d = state.drakaris;
  if (d.summoned) return false;
  const wkey = winterKey(now);
  if (!wkey) return false;
  if (d.guardHolderWinterKey === wkey) {
    // Уже выдан за эту зиму. НО момент прихода Ходоков мог сместиться (override
    // WALKERS_ARRIVE_OVERRIDE_MS правили после выдачи), а PvP-защита досрочного
    // Амулета обязана включаться РОВНО с приходом Ходоков. Держим guardActiveFrom
    // синхронным с walkersArriveAt, иначе Василиск оживает раньше прихода и жжёт
    // войска в PvP до срока (Olegka 2026-09-18: сжёг Щитам войска в 00:00, а приход
    // в 12:00). Только для досрочной выдачи (guardActiveFrom>0); обычная пост-зимняя
    // выдача имеет guardActiveFrom=0 (активна сразу) и её не трогаем.
    const arrive = walkersArriveAt(now);
    if (arrive && !d.summoned && Number(d.guardActiveFrom) > 0 && Number(d.guardActiveFrom) !== arrive) {
      const prev = Number(d.guardActiveFrom);
      d.guardActiveFrom = arrive;
      console.log(`[walkers] 🐉 guardActiveFrom пересинхронизирован ${new Date(prev).toISOString()} → ${new Date(arrive).toISOString()} (приход Ходоков)`);
    }
    return false;
  }
  const holder = siegeAmuletHolder(state, now);      // топ-1 донор зимы (снимок/лидер)
  if (!holder) return false;
  d.guardHolderId = String(holder.id);
  d.guardHolderName = holder.name;
  d.guardHolderWinterKey = wkey;
  // Владение — уже сейчас; PvP-защита включается только с приходом Ходоков.
  d.guardActiveFrom = walkersArriveAt(now) || now;
  d.pendingGuardId = null; d.pendingGuardName = null; d.pendingGuardWinterKey = null;
  // Свежий держатель — прошлогодняя аренда/передача аннулируются.
  d.guardTransferId = null; d.guardTransferName = null;
  d.guardRentHolderId = null; d.guardRentHolderName = null; d.guardRentUntil = null;
  console.log(`[walkers] 🐉 Амулет ВЫДАН досрочно ${d.guardHolderId} (${d.guardHolderName}) за зиму ${wkey}; владение сейчас, PvP-защита с ${new Date(d.guardActiveFrom).toISOString()}`);
  return true;
}

// resolveSiegeAtArrival — исход осады подводится СРАЗУ при приходе Ходоков (ночная
// битва), а не при переходе в Весну. Применимо, только когда Василиска призвать
// нельзя (Амулет не выкуплен): тогда Стена стоит одна и исход детерминирован —
// показываем немедленно. Если Амулет выкуплен, исход решает нажатие «Дракарис»
// (summonDrakaris) или его отсутствие (разрешится в конце зимы) — двухфакторная
// осада не ломается. Идемпотентно на зиму (по lastWinterKey).
function resolveSiegeAtArrival(state, now = Date.now()) {
  if (!isWalkerSiege(now)) return false;           // Ходоки ещё не пришли
  if (state.drakaris.summoned) return false;        // исход уже подведён призывом
  if (state.drakaris.purchased) return false;       // Амулет выкуплен → ждём «Дракарис»/конца зимы
  const wkey = winterKey(now);
  if (!wkey) return false;
  if (state.lastWinterKey === wkey) return false;   // уже подведён за эту зиму
  const peak = Math.round(WALKER_BASE_POWER * (1 + (state.walkerLevel || 0) * WALKER_GROWTH_PER_WINTER));
  const held = (state.wall.power || 0) >= peak;
  state.lastOutcome = held ? 'held' : 'breached';
  state.lastOutcomeAt = now;
  if (!held) { state.wall.power = Math.round((state.wall.power || 0) * 0.5); state.lastBreachKey = wkey; } // Стена пробита → метка для разграбления
  state.walkerLevel = (state.walkerLevel || 0) + 1;
  state.lastWinterKey = wkey;                        // ⇒ весенний блок не переподведёт
  state.history.unshift({ at: now, outcome: state.lastOutcome, wall: state.wall.power, army: peak });
  state.history = state.history.slice(0, 20);
  console.log(`[walkers] исход осады подведён при ПРИХОДЕ Ходоков: ${state.lastOutcome} (Стена ${state.wall.power} vs пик ${peak})`);
  return true;
}

// PUBLIC: Амулет Дракариса как ПРЕДМЕТ в Складе → «Драгоценности» (Olegka 2026-09-16,
// порт со стейджа на прод). По окончании сбора (isPrepareLocked) Амулет достаётся
// топ-1 донору зимы (даже если он задонатил сверх лимита — излишек ушёл в силу
// Стены). Показываем ТОЛЬКО держателю; ИСПОЛЬЗОВАТЬ (призвать Василиска) может
// только он и только в момент прихода Ходоков (осада), если Амулет выкуплен.
// Возвращает объект для клиента ИЛИ null.
export function getDrakarisAmuletForPlayer(telegramId, now = Date.now()) {
  if (!WALKERS_ENABLED) return null;
  const state = loadState();
  const holder = siegeAmuletHolder(state, now);
  if (!holder) return null;
  const myId = String(telegramId);
  if (String(holder.id) !== myId) return null; // предмет лежит у держателя, ему и показываем
  const siege = isWalkerSiege(now);
  return {
    img: '/assets/drakaris-amulet-prize.jpg',
    name: TRIBUTE_AMULET_NAME_RU,
    ownerName: holder.name,
    holderName: holder.name,
    via: holder.via || 'owner',
    isOwner: true,
    purchased: !!state.drakaris.purchased,
    summoned: !!state.drakaris.summoned,
    // «Использовать» = призвать Василиска — только держателю в осаду, если выкуплен.
    usable: siege && !!state.drakaris.purchased && !state.drakaris.summoned,
    siege,
  };
}

// ── Награды за оброк (ЗАДАЧА ОЛЕГА 2026-08-25): топ-3 вкладчика + Копьё всем ────
// Кто больше всех «скинулся голдой и ресами» (score = ресы в Стену + золото в
// Амулет за год), получает именной артефакт на текущий годовой цикл:
//   1 место → «Амулет Дракарис» (защита Василиска, как у держателя казны);
//   2 место → «Посох Предводителя Ходоков» (заморозка чужого замка + вынос 50%
//             склада грабежа, 1 раз/сутки; кроме целей под охраной Василиска);
//   3 место → «Факел Порядка» (+10% к шансу пройти пещеру Василиска, 1 раз/сутки).
// Все ОСТАЛЬНЫЕ, кто полностью уплатил оброк своей лиги (paid ≥ tributeRequiredFor), получают
// «Копьё Ходока» — оно греет королевство всю зиму (яйца в очаг тратить не нужно,
// см. winter.js) и на следующую зиму помогает легче противостоять Ходокам.
export const WALKER_SPEAR_NAME_RU = 'Копьё Ходока';
export const TRIBUTE_AMULET_NAME_RU = 'Амулет Дракарис';
export const LEADER_STAFF_NAME_RU = 'Посох Предводителя Ходоков';
export const ORDER_TORCH_NAME_RU = 'Факел Порядка';
const LEADER_STAFF_SKIM_FRAC = 0.5;   // 50% склада грабежа за удар
const LEADER_STAFF_FREEZE_HOURS = 12; // на сколько часов «морозит» чужой замок
const LEADER_STAFF_SKIM_RES = ['gold', 'food', 'wood', 'ore']; // TON НЕ трогаем

// ── Василиск Александрина: круглогодичная охота (Olegka 2026-09-23) ───────────
// «В PvP Василиск Александрина должен работать круглый год, каждый сезон. С Посохом
//  Генерала Ходока (свой или взятый в аренду) можно заморозить Александрину и с
//  шансом 2% выиграть её Амулет Дракариса. Раз в неделю в СЛУЧАЙНЫЙ день у игрока
//  на входе выпадает баннер „сегодня можешь забрать Василиска“ — один шанс/неделю.»
export const BASILISK_ALEXANDRINA_NAME_RU = 'Василиск Александрина';
export const BASILISK_HUNT_WIN_CHANCE = (() => {
  const v = Number(process.env.WALKERS_BASILISK_HUNT_CHANCE);
  return (Number.isFinite(v) && v > 0 && v <= 1) ? v : 0.02; // 2%
})();
const BASILISK_STAFF_LEND_MAX_DAYS = Number(process.env.WALKERS_BASILISK_LEND_MAX_DAYS) || 30;
// Постоянные держатели Посоха Генерала Ходока: владелец (Olegka <ADMIN_TG_ID> — «Я с
// посохом Генерала ходока», он держит Посох круглый год и может его одалживать).
// Остальные держатели определяются наградой за оброк (isWalkerLeaderStaffHolder,
// 2 место) автоматически. Список env-переопределяем.
const BASILISK_STAFF_OWNER_IDS = (process.env.WALKERS_BASILISK_STAFF_OWNERS || '<ADMIN_TG_ID>')
  .split(',').map((s) => s.trim()).filter(Boolean);

function _mskDate(now = Date.now()) {
  return new Date(now).toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' });
}

// Индекс МСК-дня (число дней от эпохи в поясе UTC+3) и производные: день недели
// (0=Пн..6=Вс) и ключ недели. Детерминированы, часовые пояса не «плывут».
function _mskDayNum(now = Date.now()) {
  return Math.floor((now + 3 * 3600 * 1000) / 86400000);
}
function _mskDayOfWeek(now = Date.now()) {
  // 1970-01-01 (день 0) — четверг → +4 сдвиг, чтобы 0=Понедельник.
  return ((_mskDayNum(now) % 7) + 4) % 7;
}
function _mskWeekKey(now = Date.now()) {
  const dow = _mskDayOfWeek(now);
  return `w${Math.floor((_mskDayNum(now) - dow) / 7)}`; // ключ понедельника недели
}
// FNV-1a: детерминированный «случай» для игрока/недели (без Math.random, стабилен
// весь день/неделю — баннер и день охоты не «прыгают» при каждом заходе).
function _hashStr(s) {
  let h = 2166136261 >>> 0;
  const str = String(s);
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
// Случайный (детерм.) день недели охоты для игрока на текущую неделю (0=Пн..6=Вс).
export function basiliskHuntDayIndex(telegramId, now = Date.now()) {
  return _hashStr(`${telegramId}:${_mskWeekKey(now)}`) % 7;
}

// Есть ли у игрока доступ к Посоху: держатель Посоха Предводителя ИЛИ ему одолжили
// Посох в аренду (staffGrants). Возвращает { access, via, rentUntil }.
export function hasWalkerStaffAccess(telegramId, now = Date.now()) {
  if (!WALKERS_ENABLED) return { access: false };
  const id = String(telegramId || '');
  if (!id) return { access: false };
  if (BASILISK_STAFF_OWNER_IDS.includes(id)) return { access: true, via: 'owner' };
  if (isWalkerLeaderStaffHolder(id, now)) return { access: true, via: 'owner' };
  const st = loadState();
  const until = Number(((st.basiliskHunt && st.basiliskHunt.staffGrants) || {})[id]) || 0;
  if (until > now) return { access: true, via: 'rent', rentUntil: until };
  return { access: false };
}

// Клиентское состояние охоты для игрока (для панели Ходоки + баннера на входе).
export function getBasiliskHuntState(telegramId, now = Date.now()) {
  if (!WALKERS_ENABLED) return { enabled: false };
  const id = String(telegramId || '');
  const acc = hasWalkerStaffAccess(id, now);
  const st = loadState();
  const bh = st.basiliskHunt || {};
  const wk = _mskWeekKey(now);
  const huntIdx = basiliskHuntDayIndex(id, now);
  const todayIdx = _mskDayOfWeek(now);
  const isHuntDay = acc.access && huntIdx === todayIdx;
  const usedThisWeek = ((bh.usedWeek || {})[id] || null) === wk;
  const holder = effectiveGuardHolder(st, now);
  const amuletHeld = !!(st.drakaris && st.drakaris.guardHolderId);
  const iHoldAmulet = !!(holder && String(holder.id) === id);
  const canHunt = acc.access && isHuntDay && !usedThisWeek && !amuletHeld;
  return {
    enabled: true,
    name: BASILISK_ALEXANDRINA_NAME_RU,
    amuletName: TRIBUTE_AMULET_NAME_RU,
    staffAccess: acc.access,
    staffVia: acc.via || null,
    staffRentUntil: acc.rentUntil || null,
    isLeaderStaffHolder: BASILISK_STAFF_OWNER_IDS.includes(id) || isWalkerLeaderStaffHolder(id, now),
    huntDayIndex: huntIdx,     // 0=Пн..6=Вс (детерм.-случайный для игрока/недели)
    todayIndex: todayIdx,
    isHuntDay,
    usedThisWeek,
    canHunt,
    winChance: BASILISK_HUNT_WIN_CHANCE,
    weekKey: wk,
    amuletHeld,                // Амулет уже у кого-то — у Александрины его нет
    iHoldAmulet,
    amuletHolderName: holder ? holder.name : null,
    lastResult: (bh.lastResult || {})[id] || null,
    // Баннер на входе: держатель/арендатор, сегодня его случайный день, шанс не
    // использован и Амулет ещё у Александрины (никто не держит).
    bannerActive: canHunt,
  };
}

// Попытка охоты: заморозить Александрину и с шансом BASILISK_HUNT_WIN_CHANCE
// выиграть её Амулет Дракариса. Один шанс/неделю; только в свой случайный день.
export function attemptBasiliskHunt(telegramId, now = Date.now()) {
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  const id = String(telegramId || '');
  const player = db.getPlayer(id);
  if (!player) return { error: 'player_not_found' };
  if (!hasWalkerStaffAccess(id, now).access) return { error: 'no_staff' };
  if (basiliskHuntDayIndex(id, now) !== _mskDayOfWeek(now)) return { error: 'not_hunt_day' };
  const st = loadState();
  st.basiliskHunt = st.basiliskHunt || { staffGrants: {}, usedWeek: {}, wonWeek: {}, lastResult: {} };
  const wk = _mskWeekKey(now);
  if ((st.basiliskHunt.usedWeek || {})[id] === wk) return { error: 'hunt_used' };
  if (st.drakaris && st.drakaris.guardHolderId) return { error: 'amulet_taken' };

  // Списываем попытку недели ДО броска (заморозил Александрину).
  st.basiliskHunt.usedWeek = st.basiliskHunt.usedWeek || {};
  st.basiliskHunt.usedWeek[id] = wk;
  const won = Math.random() < BASILISK_HUNT_WIN_CHANCE;
  st.basiliskHunt.lastResult = st.basiliskHunt.lastResult || {};
  st.basiliskHunt.lastResult[id] = { won, at: now, week: wk };
  let amulet = null;
  if (won) {
    st.basiliskHunt.wonWeek = st.basiliskHunt.wonWeek || {};
    st.basiliskHunt.wonWeek[id] = wk;
    // Победа: игрок забирает Амулет Дракариса — становится держателем Василиска с
    // PvP-защитой сразу (guardActiveFrom=0), круглый год. Аренда/передача обнуляются.
    const d = st.drakaris;
    d.purchased = true;
    d.guardHolderId = id;
    d.guardHolderName = player.name || player.username || `#${id}`;
    d.guardHolderWinterKey = null;  // приз охоты, не привязан к зиме
    d.guardActiveFrom = 0;          // защита сразу
    d.summoned = false;
    d.guardTransferId = null; d.guardTransferName = null;
    d.guardRentHolderId = null; d.guardRentHolderName = null; d.guardRentUntil = null;
    amulet = { name: TRIBUTE_AMULET_NAME_RU };
    console.log(`[walkers] 🐉 Александрина: ${id} ВЫИГРАЛ ${TRIBUTE_AMULET_NAME_RU} (шанс ${BASILISK_HUNT_WIN_CHANCE})`);
  } else {
    console.log(`[walkers] 🐉 Александрина: ${id} заморозил Василиска, Амулет не выпал`);
  }
  saveState(st);
  if (won) {
    try { notifyPlayer(id, `🐉 Ты заморозил ${BASILISK_ALEXANDRINA_NAME_RU} и выиграл ${TRIBUTE_AMULET_NAME_RU}! Теперь Василиск охраняет твой замок.`); } catch { /* ignore */ }
  }
  return { ok: true, won, chance: BASILISK_HUNT_WIN_CHANCE, amulet };
}

// Одолжить Посох другому игроку (арендатор получает шанс охоты на N дней). Только
// держатель Посоха Предводителя. Действие внутриигровое (без TON).
export function lendWalkerStaff(fromId, toId, days) {
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  const from = String(fromId || '');
  if (!BASILISK_STAFF_OWNER_IDS.includes(from) && !isWalkerLeaderStaffHolder(from, Date.now())) return { error: 'not_leader_staff_holder' };
  const tid = String(toId || '');
  if (!tid) return { error: 'bad_target' };
  if (tid === from) return { error: 'self_target' };
  const target = db.getPlayer(tid);
  if (!target) return { error: 'target_not_found' };
  const d = Math.min(BASILISK_STAFF_LEND_MAX_DAYS, Math.max(1, Math.floor(Number(days) || 0)));
  if (!(d > 0)) return { error: 'bad_amount' };
  const st = loadState();
  st.basiliskHunt = st.basiliskHunt || { staffGrants: {}, usedWeek: {}, wonWeek: {}, lastResult: {} };
  st.basiliskHunt.staffGrants = st.basiliskHunt.staffGrants || {};
  const until = Date.now() + d * 86400 * 1000;
  st.basiliskHunt.staffGrants[tid] = until;
  saveState(st);
  console.log(`[walkers] 🪄 Посох одолжен ${from} → ${tid} на ${d}д`);
  try { notifyPlayer(tid, `🪄 Тебе одолжили ${LEADER_STAFF_NAME_RU} на ${d} дн. Раз в неделю в случайный день сможешь поохотиться на ${BASILISK_ALEXANDRINA_NAME_RU}.`); } catch { /* ignore */ }
  return { ok: true, toId: tid, toName: target.name || target.username || `#${tid}`, days: d, until };
}

export function walkerStaffCycleKey(now = Date.now()) {
  return electionCycleKey(now);
}

// Версия алгоритма топ-3. Бамп → однократный принудительный пересчёт после деплоя
// (иначе уже сохранённый top3 по старой логике не обновился бы до смены цикла).
const TOP3_ALGO_VERSION = 2;

// Совокупный вклад «голд + ресы» за текущий цикл из АВТОРИТЕТНЫХ источников:
//   tribute.paid           = ресурсы, внесённые в Стену (оброк),
//   drakaris.contributions = золото, внесённое в Амулет Дракариса.
// Источники не пересекаются (Стена списывает ресы, Амулет — золото), поэтому просто
// суммируем. Так топ-3 самоисцеляется и учитывает вклады, сделанные ДО того, как
// contributeDrakaris стал писать в score, — иначе крупные ранние донатеры золота
// (напр. Дрон, 10.5M в Амулет) выпадали из рейтинга «голд + ресы».
function combinedScoreMap(state) {
  const out = {};
  const paid = (state.tribute && state.tribute.paid) || {};
  const gold = (state.drakaris && state.drakaris.contributions) || {};
  for (const [id, v] of Object.entries(paid)) out[id] = (out[id] || 0) + (Number(v) || 0);
  for (const [id, v] of Object.entries(gold)) out[id] = (out[id] || 0) + (Number(v) || 0);
  return out;
}
function combinedScoreOf(state, telegramId) {
  const id = String(telegramId);
  const paid = ((state.tribute && state.tribute.paid) || {})[id] || 0;
  const gold = ((state.drakaris && state.drakaris.contributions) || {})[id] || 0;
  return (Number(paid) || 0) + (Number(gold) || 0);
}

// Пересчёт топ-3 вкладчиков по совокупному вкладу «голд + ресы» за текущий цикл
// (мутирует state, НЕ сохраняет).
function computeTop3(state, now = Date.now()) {
  const score = combinedScoreMap(state);
  const top3 = Object.entries(score)
    .filter(([, v]) => (Number(v) || 0) > 0)
    .sort((a, b) => (Number(b[1]) || 0) - (Number(a[1]) || 0))
    .slice(0, 3)
    .map(([id, v], i) => {
      const p = db.getPlayer(id);
      return { rank: i + 1, id: String(id), name: (p && (p.name || p.username)) || `#${id}`, score: Number(v) || 0 };
    });
  state.tribute = state.tribute || {};
  state.tribute.top3 = top3;
  state.tribute.top3Key = electionCycleKey(now);
  state.tribute.top3Algo = TOP3_ALGO_VERSION;
  return top3;
}

// Действующий топ-3 за текущий цикл (пусто, если цикл сменился и ещё не пересчитан).
function currentTop3(state, now = Date.now()) {
  const t = state.tribute || {};
  if (t.top3Key !== electionCycleKey(now)) return [];
  return Array.isArray(t.top3) ? t.top3 : [];
}

// ── Активированные награды оброка (Olegka 2026-08-26) ─────────────────────────
// Копьё/Посох/Факел игроки ПОЛУЧАЮТ только ПОСЛЕ обороны от Ходоков за пережитую
// зиму (см. promoteGuardAfterWinter), а НЕ в момент уплаты оброка. До первой
// пережитой зимы снимок пуст → держателей нет (как у Амулета через guardHolderId).
// Снимок фиксируется на зиму в enforceTribute (pendingReward) и активируется после.
function activeRewardRankOf(telegramId) {
  const state = loadState();
  const ar = state.tribute && state.tribute.activeReward;
  if (!ar || !Array.isArray(ar.top3)) return 0;
  const row = ar.top3.find((r) => String(r.id) === String(telegramId));
  return row ? row.rank : 0;
}

// Копьё Ходока: активная награда за оброк ПРОШЕДШЕЙ зимы (все, кто уплатил оброк
// своей лиги, + топ-3). Выдаётся после обороны от Ходоков, не в момент уплаты.
export function playerHasWalkerSpear(player, now = Date.now()) {
  if (!WALKERS_ENABLED || !player) return false;
  const tid = String(player.id || player.telegramId || '');
  const state = loadState();
  const ar = state.tribute && state.tribute.activeReward;
  if (!ar) return false;
  if (Array.isArray(ar.spears) && ar.spears.includes(tid)) return true;
  return Array.isArray(ar.top3) && ar.top3.some((r) => String(r.id) === tid);
}
export function hasWalkerSpear(telegramId, now = Date.now()) {
  return playerHasWalkerSpear(db.getPlayer(telegramId), now);
}

// Ручная выдача Копья Ходока конкретному игроку (Olegka 2026-09-18: «@AnykeyAM не
// получил копьё — добавь»). Дописывает telegramId в активный (и ожидающий) снимок
// наград оброка, чтобы playerHasWalkerSpear вернул true. Идемпотентно и
// клоббер-устойчиво (читает свежий state, дописывает, сохраняет).
export function grantWalkerSpearTo(telegramId) {
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  const tid = String(telegramId || '');
  if (!tid) return { error: 'no_id' };
  const state = loadState();
  state.tribute = state.tribute || {};
  let added = false;
  const ar = state.tribute.activeReward;
  if (ar) {
    ar.spears = Array.isArray(ar.spears) ? ar.spears : [];
    if (!ar.spears.includes(tid)) { ar.spears.push(tid); added = true; }
  }
  const pr = state.tribute.pendingReward;
  if (pr) {
    pr.spears = Array.isArray(pr.spears) ? pr.spears : [];
    if (!pr.spears.includes(tid)) { pr.spears.push(tid); added = true; }
  }
  if (added) saveState(state);
  return { ok: true, added, hasActiveReward: !!ar, hasPendingReward: !!pr };
}

// Ручной ОТЗЫВ Копья Ходока у игрока (Дрон 2026-09-19: «@fantasyboyofficial забрать
// копьё»). Реверс grantWalkerSpearTo: вычищает telegramId из активного и ожидающего
// снимков наград оброка (и из top3, если он там), чтобы playerHasWalkerSpear вернул
// false. Идемпотентно и клоббер-устойчиво (читает свежий state, правит, сохраняет).
export function removeWalkerSpearFrom(telegramId) {
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  const tid = String(telegramId || '');
  if (!tid) return { error: 'no_id' };
  const state = loadState();
  state.tribute = state.tribute || {};
  let removed = false;
  for (const key of ['activeReward', 'pendingReward']) {
    const r = state.tribute[key];
    if (!r) continue;
    if (Array.isArray(r.spears) && r.spears.includes(tid)) {
      r.spears = r.spears.filter((x) => String(x) !== tid);
      removed = true;
    }
    if (Array.isArray(r.top3) && r.top3.some((x) => String(x.id) === tid)) {
      r.top3 = r.top3.filter((x) => String(x.id) !== tid);
      removed = true;
    }
  }
  if (removed) saveState(state);
  return { ok: true, removed };
}

// Ранг игрока в ТЕКУЩЕМ топ-3 (1|2|3) или 0 — только для ИНФО (лидерборд/«ты сейчас
// #2»). Право на награду это НЕ даёт: держатель определяется activeRewardRankOf.
function tributeRankOf(telegramId, now = Date.now()) {
  if (!WALKERS_ENABLED) return 0;
  const state = loadState();
  const row = currentTop3(state, now).find((r) => String(r.id) === String(telegramId));
  return row ? row.rank : 0;
}
// Держатель Амулета/Василиска = ПОСЛЕ-зимняя награда (guardHolderId), а НЕ текущий
// лидер оброка. До пережитой зимы возвращает false (награда «после битвы, не сейчас»).
export function isTributeAmuletHolder(telegramId, now = Date.now()) {
  if (!WALKERS_ENABLED) return false;
  const state = loadState();
  // PvP-защита действует только когда Амулет «включён» (guardActive): у досрочно
  // выданного Амулета владение есть уже сейчас, но защита — лишь с прихода Ходоков
  // (Olegka 2026-09-17). До этого держатель НЕ охраняется в PvP.
  if (!guardActive(state, now)) return false;
  return !!state.drakaris.guardHolderId && String(state.drakaris.guardHolderId) === String(telegramId);
}
// Посох (2 место) и Факел (3 место) — тоже ПОСЛЕ обороны, из активированного снимка.
export function isWalkerLeaderStaffHolder(telegramId, now = Date.now()) { return activeRewardRankOf(telegramId) === 2; }
export function isOrderTorchHolder(telegramId, now = Date.now()) { return activeRewardRankOf(telegramId) === 3; }

// ── Именные награды оброка как ПРЕДМЕТЫ в Складе → «Драгоценности» (Olegka 2026-09-18:
// «всем, кто выполнил квоту по оброку, отправь в склад Копьё Ходока; мне — Посох, я
// был 2-м»). Копьё падает КАЖДОМУ, кто уплатил оброк своей лиги за пережитую зиму;
// Посох — держателю 2-го места, Факел — 3-го. Показываем только держателю. Возвращают
// объект для клиента (как getDrakarisAmuletForPlayer) ИЛИ null.
export function getWalkerSpearForPlayer(telegramId, now = Date.now()) {
  if (!WALKERS_ENABLED) return null;
  if (!playerHasWalkerSpear(db.getPlayer(telegramId), now)) return null;
  return { img: '/assets/walker-spear.png', name: WALKER_SPEAR_NAME_RU, key: 'spear' };
}
export function getLeaderStaffForPlayer(telegramId, now = Date.now()) {
  if (!WALKERS_ENABLED) return null;
  if (!isWalkerLeaderStaffHolder(telegramId, now)) return null;
  return { img: '/assets/leader-staff.png', name: LEADER_STAFF_NAME_RU, key: 'staff' };
}
export function getOrderTorchForPlayer(telegramId, now = Date.now()) {
  if (!WALKERS_ENABLED) return null;
  if (!isOrderTorchHolder(telegramId, now)) return null;
  return { img: '/assets/order-torch.png', name: ORDER_TORCH_NAME_RU, key: 'torch' };
}

// Агрегат «докинутых в бой» войск за текущую зиму (для победного поста в разделе
// Ходоки, Olegka 2026-09-18): сколько игроков бросили войско и сколько игрового ТОН
// они за это получили суммарно.
function reinforceStatsFor(state, now = Date.now()) {
  const wk = winterKey(now) || 'siege';
  const rf = (state.reinforce && state.reinforce.winterKey === wk && state.reinforce.byPlayer) || {};
  const ids = Object.keys(rf);
  let units = 0;
  for (const id of ids) units += Math.max(0, Number(rf[id]) || 0);
  return { count: ids.length, units, ton: +(units * SIEGE_REINFORCE_TON_PER_UNIT).toFixed(4) };
}

// Заморожен ли замок игрока Посохом Предводителя прямо сейчас.
export function isWalkerFrozen(player, now = Date.now()) {
  return !!(player && player.walkerFrozenUntil && now < player.walkerFrozenUntil);
}
export function isWalkerFrozenById(telegramId, now = Date.now()) {
  return isWalkerFrozen(db.getPlayer(telegramId), now);
}

// ── Посох Предводителя: заморозить чужой замок + вынести 50% склада грабежа ────
export function leaderStaffStrike(fromId, targetId, now = Date.now()) {
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  const from = db.getPlayer(fromId);
  if (!from) return { error: 'player_not_found' };
  if (!isWalkerLeaderStaffHolder(fromId, now)) return { error: 'not_leader_staff_holder' };
  const tid = String(targetId || '');
  if (!tid) return { error: 'bad_target' };
  if (tid === String(fromId)) return { error: 'self_target' };
  const target = db.getPlayer(tid);
  if (!target) return { error: 'target_not_found' };
  if (isVasiliskGuarded(tid, now)) return { error: 'vasilisk_guard' };
  // 1 раз в сутки (МСК).
  const day = _mskDate(now);
  if (from.walkerLeaderStrikeDay === day) return { error: 'used_today' };

  // Вынос 50% склада грабежа (только ресурсы/золото, TON не трогаем).
  const vault = { gold: 0, food: 0, wood: 0, ore: 0, tons: 0, ...(target.lootVault || {}) };
  const newVault = { ...vault };
  const looted = {};
  from.resources = from.resources || {};
  for (const k of LEADER_STAFF_SKIM_RES) {
    const have = Math.max(0, Number(vault[k]) || 0);
    const cut = Math.floor(have * LEADER_STAFF_SKIM_FRAC);
    if (cut > 0) {
      newVault[k] = +(have - cut).toFixed(1);
      from.resources[k] = +(((Number(from.resources[k]) || 0) + cut)).toFixed(1);
      looted[k] = cut;
    }
  }
  target.lootVault = newVault;
  // Заморозка замка цели.
  target.walkerFrozenUntil = now + LEADER_STAFF_FREEZE_HOURS * 3600 * 1000;
  target.walkerFrozenBy = String(fromId);
  from.walkerLeaderStrikeDay = day;
  try { db._writePlayer(tid); } catch { /* ignore */ }
  try { db._writePlayer(String(fromId)); } catch { /* ignore */ }
  console.log(`[walkers] ❄️ Посох Предводителя: ${fromId} заморозил ${tid} на ${LEADER_STAFF_FREEZE_HOURS}ч и вынес склад ${JSON.stringify(looted)}`);
  return {
    ok: true,
    targetId: tid,
    targetName: target.name || target.username || `#${tid}`,
    looted,
    freezeUntil: target.walkerFrozenUntil,
    freezeHours: LEADER_STAFF_FREEZE_HOURS,
  };
}

// PUBLIC: охраняет ли Василиск замок игрока прямо сейчас (для боёвки).
// Держатель казны (аренда/передача/топ-вкладчик Амулета) ЛИБО топ-1 по оброку.
export function isVasiliskGuarded(telegramId, now = Date.now()) {
  if (!WALKERS_ENABLED) return false;
  const state = loadState();
  const h = effectiveGuardHolder(state, now);
  if (h && String(h.id) === String(telegramId)) return true;
  return isTributeAmuletHolder(telegramId, now); // Амулет Дракарис (1 место оброка)
}

// PUBLIC: множество telegramId, чьи замки прямо сейчас под охраной Василиска. Нужно
// авто-подбору «В бой без разведки» (bots.js findOpponent), чтобы держателя Амулета
// нельзя было обойти разведку и выбить авто-матчем — раньше Василиск был «сюрпризом»
// только разведанной атаки, а авто-путь его не триггерил, и охраняемый замок спокойно
// побеждали без разведки (Olegka 2026-09-24). Считаем ОДИН раз (не per-candidate).
export function vasiliskGuardedIds(now = Date.now()) {
  const out = new Set();
  if (!WALKERS_ENABLED) return out;
  const state = loadState();
  const h = effectiveGuardHolder(state, now);
  if (h && h.id) out.add(String(h.id));
  if (guardActive(state, now) && state.drakaris.guardHolderId) {
    out.add(String(state.drakaris.guardHolderId)); // держатель Амулета (1 место оброка)
  }
  return out;
}

// ── Выдвижение в держатели казны (окно 3 дня в начале Весны) ─────────────────
export function applyLeaderCandidate(telegramId, name) {
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  const state = loadState();
  ensureCycle(state, Date.now());
  const { phase } = getElectionPhase(Date.now());
  if (phase !== 'candidacy') return { error: 'candidacy_closed' };
  state.drakaris.candidates[String(telegramId)] = {
    name: name || player.name || player.username || `#${telegramId}`,
    at: Date.now(),
  };
  saveState(state);
  console.log(`[walkers] leader candidate: ${telegramId}`);
  return { ok: true };
}

// ── Голосование за держателя казны (после окна выдвижения, до конца Весны) ────
export function voteLeader(telegramId, candidateId) {
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  const state = loadState();
  ensureCycle(state, Date.now());
  const { phase } = getElectionPhase(Date.now());
  if (phase !== 'voting') return { error: phase === 'candidacy' ? 'voting_not_started' : 'voting_closed' };
  const cid = String(candidateId || '');
  if (!state.drakaris.candidates[cid]) return { error: 'no_such_candidate' };
  // Голос одноразовый: один раз проголосовал — изменить нельзя (один голос на аккаунт).
  if (state.drakaris.votes[String(telegramId)]) return { error: 'already_voted' };
  state.drakaris.votes[String(telegramId)] = cid;
  saveState(state);
  return { ok: true };
}

// ── Василиск: передать навсегда (до сброса) ──────────────────────────────────
export function transferGuard(fromId, toId) {
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  const state = loadState();
  ensureCycle(state, Date.now());
  if (!guardActive(state, Date.now())) return { error: 'guard_inactive' };
  const holder = effectiveGuardHolder(state, Date.now());
  if (!holder || String(holder.id) !== String(fromId)) return { error: 'not_guard_holder' };
  const target = db.getPlayer(toId);
  if (!target) return { error: 'target_not_found' };
  state.drakaris.guardTransferId = String(toId);
  state.drakaris.guardTransferName = target.name || target.username || `#${toId}`;
  // Передача аннулирует активную аренду.
  state.drakaris.guardRentHolderId = null;
  state.drakaris.guardRentHolderName = null;
  state.drakaris.guardRentUntil = null;
  saveState(state);
  console.log(`[walkers] vasilisk transferred ${fromId} → ${toId}`);
  return { ok: true };
}

// ── Василиск: сдать в аренду на N часов ──────────────────────────────────────
export function rentGuard(fromId, toId, hours) {
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  const state = loadState();
  ensureCycle(state, Date.now());
  if (!guardActive(state, Date.now())) return { error: 'guard_inactive' };
  const holder = effectiveGuardHolder(state, Date.now());
  if (!holder || String(holder.id) !== String(fromId)) return { error: 'not_guard_holder' };
  const target = db.getPlayer(toId);
  if (!target) return { error: 'target_not_found' };
  const h = Math.min(GUARD_RENT_MAX_HOURS, Math.max(1, Math.floor(Number(hours) || 0)));
  if (!(h > 0)) return { error: 'bad_amount' };
  state.drakaris.guardRentHolderId = String(toId);
  state.drakaris.guardRentHolderName = target.name || target.username || `#${toId}`;
  state.drakaris.guardRentUntil = Date.now() + h * 3600 * 1000;
  saveState(state);
  console.log(`[walkers] vasilisk rented ${fromId} → ${toId} for ${h}h`);
  return { ok: true, hours: h, until: state.drakaris.guardRentUntil };
}

// ── Вклад в Стену (РЕСУРСЫ: еда + дерево + руда) ──────────────────────────────
// amounts = { food, wood, ore } — можно любую комбинацию. 1 ресурс = 1 мощь.
export function contributeWall(telegramId, amounts) {
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  if (WALKERS_PAUSED) return { error: 'walkers_paused' };
  // Подготовка закрывается за сутки до прихода Ходоков (Olegka 2026-09-14).
  if (isPrepareLocked()) return { error: 'prepare_locked', prepareLockAt: prepareLockAt() };
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  player.resources = player.resources || {};

  const src = amounts && typeof amounts === 'object' ? amounts : {};
  const req = {};
  let total = 0;
  for (const k of WALL_RESOURCES) {
    const v = Math.floor(Number(src[k]) || 0);
    if (v < 0) return { error: 'bad_amount' };
    req[k] = v;
    total += v;
  }
  if (!(total > 0)) return { error: 'bad_amount' };

  // Хватает ли ресурсов (по каждому виду).
  for (const k of WALL_RESOURCES) {
    const have = Math.floor(player.resources[k] || 0);
    if (have - req[k] < MIN_RES_FLOOR) return { error: 'not_enough_resources', resource: k, have };
  }
  for (const k of WALL_RESOURCES) {
    player.resources[k] = +((Math.floor(player.resources[k] || 0)) - req[k]).toFixed(1);
  }
  db._writePlayer(telegramId);

  const state = loadState();
  ensureCycle(state, Date.now()); // синхронизирует годовую ведомость оброка
  state.wall.power = Math.round((state.wall.power || 0) + total * WALL_RES_PER_POWER);
  state.wall.contributions[telegramId] = (state.wall.contributions[telegramId] || 0) + total;
  // Оброк Стены: этот вклад засчитывается в уплату оброка + рейтинг топ-3.
  state.tribute = state.tribute || { cycleKey: null, paid: {}, score: {}, top3: [], top3Key: null, enforcedWinterKey: null, lastEnforced: null };
  state.tribute.paid[telegramId] = (state.tribute.paid[telegramId] || 0) + total;
  state.tribute.score[telegramId] = (state.tribute.score[telegramId] || 0) + total;

  // ── Награды оброка (Копьё/Посох/Факел) НЕ выдаём здесь (Olegka 2026-08-26) ────
  // Уплата оброка лишь копит вклад; сами награды игроки получат ПОСЛЕ обороны от
  // Ходоков за пережитую зиму (снимок в enforceTribute → promoteGuardAfterWinter).
  const spearGranted = false;
  const tributeJustSatisfied = combinedScoreOf(state, telegramId) >= tributeRequiredFor(telegramId);
  computeTop3(state, Date.now()); // пересчёт ТЕКУЩЕГО топ-3 (для инфо-лидерборда)
  pushClanFeed(state, player, telegramId, 'res', total); // лента клана (только журнал)
  saveState(state);

  console.log(`[walkers] wall +${total} (food ${req.food}/wood ${req.wood}/ore ${req.ore}) by ${telegramId} → power ${state.wall.power}`);
  return {
    ok: true,
    spent: req,
    spentTotal: total,
    wallPower: state.wall.power,
    spearGranted,                 // всегда false: награда — ПОСЛЕ обороны/зимы
    tributeSatisfied: tributeJustSatisfied,
    hasSpear: playerHasWalkerSpear(player, Date.now()),
    resources: { food: player.resources.food, wood: player.resources.wood, ore: player.resources.ore },
  };
}

// ── Возврат вкладов в Стену за текущий год (Olegka 2026-11-09) ───────────────
// «Кто скинул в стену в этом сезоне зимнем, откати им обратно». Ходоки на паузе →
// возвращаем ресурсы, внесённые за цикл (tribute.paid, с Весны 19.10). Разбивка по
// видам не хранится — возвращаем поровну едой/деревом/рудой (остаток — в еду).
// Снимаем ту же мощь со Стены и из вкладов, обнуляем ведомость оброка/топ-3.
export function refundWallCycleContributions() {
  const state = loadState();
  const paid = (state.tribute && state.tribute.paid) || {};
  const rows = [];
  let total = 0;
  for (const [id, raw] of Object.entries(paid)) {
    const amt = Math.floor(Number(raw) || 0);
    if (!(amt > 0)) continue;
    const p = db.getPlayer(id);
    if (!p) { console.log(`[wall-refund] ${id}: player not found — skip ${amt}`); continue; }
    const third = Math.floor(amt / 3);
    const add = { food: amt - 2 * third, wood: third, ore: third };
    const res = { ...(p.resources || {}) };
    for (const k of WALL_RESOURCES) res[k] = +((Number(res[k]) || 0) + add[k]).toFixed(1);
    db.updatePlayer(id, { resources: res, _noLootSkim: true });
    state.wall.contributions[id] = Math.max(0, (Number(state.wall.contributions[id]) || 0) - amt);
    total += amt;
    rows.push(`${id}:${amt}`);
  }
  const powerBefore = state.wall.power || 0;
  state.wall.power = Math.max(0, Math.round(powerBefore - total * WALL_RES_PER_POWER));
  state.tribute.paid = {};
  state.tribute.score = {};
  computeTop3(state, Date.now());
  saveState(state);
  console.log(`[wall-refund] вернул ${rows.length} игрокам ${total} ресурсов; Стена ${powerBefore} → ${state.wall.power}; ${rows.join(' ')}`);
  return { players: rows.length, total, powerBefore, powerAfter: state.wall.power };
}

// ── Население игрока: всего / занятые / безработные ──────────────────────────
// Свежее (с ленивым ростом) население по домам + ратуше; занятые = работники на
// зданиях добычи + штат банка (взяты из общего населения). Безработные = разница.
const _BANK_STAFF_DEPTS = ['deposit', 'credit', 'binary'];
function _bankStaffTotal(player) {
  const raw = (player && player.bankStaff) || {};
  let n = 0;
  for (const d of _BANK_STAFF_DEPTS) n += Math.max(0, Math.floor(Number(raw[d]) || 0));
  return n;
}
function playerPopulation(telegramId) {
  const player = db.getPlayer(telegramId);
  if (!player) return { total: 0, working: 0, unemployed: 0, huts: [] };
  const buildings = db.getPlayerBuildings(telegramId);
  const rb = (() => { try { return getResearchBonuses(player.research); } catch { return {}; } })();
  const thBonus = getTownhallBonus(buildings);
  const huts = [];
  let total = 0;
  let working = 0;
  for (const b of buildings) {
    working += Math.max(0, Math.floor(Number(b.workers) || 0));
    if (b.type === 'hut' || b.type === 'townhall') {
      const pp = calculateBuildingPopulation(b, thBonus, rb);
      const pop = pp ? Math.max(0, Math.floor(pp.population)) : Math.max(0, Math.floor(Number(b.population) || 0));
      total += pop;
      huts.push({ id: b.id, pop });
    }
  }
  working += _bankStaffTotal(player);
  const unemployed = Math.max(0, total - working);
  return { total, working, unemployed, huts };
}

// ── Погашение займа за стройку ────────────────────────────────────────────────
// Аванс за работников выдан сразу (12k/чел), но бо́льшая часть (10k/чел) возвращается
// в казну Дома постепенно — списывается из золота хозяйства понемногу каждый день,
// пока долг не закрыт. Ленивое начисление: считаем прошедшее время при каждом
// обращении игрока (poll стройки / основной /state). Не эмиссия — золото уходит в казну.
export function accrueLaborRepayment(telegramId, now = Date.now()) {
  try {
    const player = db.getPlayer(telegramId);
    if (!player) return;
    const debt = Math.max(0, Number(player.wallLaborDebt) || 0);
    // Кредитный модуль стройки отключён (Oleg 27.08): аванс/займы не выдаём, а
    // остаточные долги по старому займу ПРОЩАЕМ — игроки больше ничего не платят.
    if (WALL_LABOR_PAY_PER_WORKER <= 0 || WALL_LABOR_REPAY_PER_WORKER <= 0) {
      if (debt > 0 || Number(player.wallLaborRepayDaily) || Number(player.wallLaborDebtLastAt)) {
        player.wallLaborDebt = 0;
        player.wallLaborRepayDaily = 0;
        player.wallLaborDebtLastAt = 0;
        db._writePlayer(telegramId);
      }
      return;
    }
    if (debt <= 0) return;
    let perDay = Number(player.wallLaborRepayDaily) || 0;
    if (!(perDay > 0)) perDay = debt; // подстраховка: закрыть за ~сутки, если ставка потеряна
    const last = Number(player.wallLaborDebtLastAt) || now;
    const elapsedDays = (now - last) / WALL_LABOR_DAY_MS;
    if (!(elapsedDays > 0)) return;
    let due = Math.min(debt, perDay * elapsedDays); // не больше остатка долга
    if (!(due > 0)) return;
    const gold = Math.max(0, Number(player.resources?.gold) || 0);
    const pay = Math.min(due, gold); // не загоняем в минус — что не потянул, останется долгом
    if (pay > 0) {
      player.resources = player.resources || {};
      player.resources.gold = +(gold - pay).toFixed(1);
      creditSystem({ gold: pay, source: `wall_labor_repay ${telegramId}` });
      let left = +(debt - pay).toFixed(1);
      if (left <= 0.5) { left = 0; player.wallLaborRepayDaily = 0; }
      player.wallLaborDebt = left;
      // Сдвигаем таймер лишь на «оплаченное» время, чтобы недоплата не сгорала.
      const consumedDays = perDay > 0 ? (pay / perDay) : elapsedDays;
      player.wallLaborDebtLastAt = Math.min(now, last + consumedDays * WALL_LABOR_DAY_MS);
      db._writePlayer(telegramId);
    }
  } catch (e) {
    console.error('[walkers] labor repay error:', e.message);
  }
}

// Открыт ли сейчас набор работников на стройку? По умолчанию ЗАКРЫТ («все
// трудоустроены»); открывается на короткое окно после несчастного случая на
// производстве (см. tickWalkers) либо форс-открытием через env.
function isRecruitmentOpen(state, now = Date.now()) {
  if (WALL_LABOR_RECRUIT_OPEN_DEFAULT) return true;
  const until = Number(state?.labor?.reopenUntil) || 0;
  return now < until;
}

// Сводка для клиента (окно «Назначить людей на стройку»).
export function getLaborInfo(telegramId, now = Date.now()) {
  accrueLaborRepayment(telegramId, now); // погашаем заём при обращении к панели
  const pop = playerPopulation(telegramId);
  const player = db.getPlayer(telegramId);
  const day = _mskDate(now);
  const used = (player && player.wallLaborDay === day) ? Math.max(0, Math.floor(Number(player.wallLaborUsed) || 0)) : 0;
  const dailyCapLeft = Math.max(0, WALL_LABOR_DAILY_CAP - used);
  // Пожизненный лимит: Дом даёт работников игроку лишь WALL_LABOR_LIFETIME_USES раз ЗА ВСЁ ВРЕМЯ.
  const lifetimeUsed = player ? Math.max(0, Math.floor(Number(player.wallLaborUsesTotal) || 0)) : 0;
  const lifetimeLeft = Math.max(0, WALL_LABOR_LIFETIME_USES - lifetimeUsed);
  // Набор закрыт («все трудоустроены») — отправлять нельзя, пока не откроется
  // после несчастного случая на производстве.
  const state = loadState();
  const recruitOpen = isRecruitmentOpen(state, now);
  const reopenUntil = Number(state?.labor?.reopenUntil) || 0;
  const canSend = (recruitOpen && lifetimeLeft > 0) ? Math.min(pop.unemployed, dailyCapLeft) : 0;
  return {
    recruitmentOpen: recruitOpen,
    reopenUntil: recruitOpen ? reopenUntil : 0,
    unemployed: pop.unemployed,
    totalPopulation: pop.total,
    working: pop.working,
    payPerWorker: WALL_LABOR_PAY_PER_WORKER,
    repayPerWorker: WALL_LABOR_REPAY_PER_WORKER,
    profitPerWorker: Math.max(0, WALL_LABOR_PAY_PER_WORKER - WALL_LABOR_REPAY_PER_WORKER),
    repayDays: WALL_LABOR_REPAY_DAYS,
    debt: Math.max(0, Math.round(Number(player?.wallLaborDebt) || 0)),
    powerPerWorker: WALL_LABOR_POWER_PER_WORKER,
    dailyCap: WALL_LABOR_DAILY_CAP,
    dailyUsed: used,
    dailyCapLeft,
    lifetimeCap: WALL_LABOR_LIFETIME_USES,
    lifetimeUsed,
    lifetimeLeft,
    canSend,
  };
}

// ── Отправить безработных на стройку Стены ────────────────────────────────────
// Житель списывается из населения; Дом платит золото из КАЗНЫ (не эмиссия);
// стройка прибавляет мощь Стене. Лимит — WALL_LABOR_DAILY_CAP работников/сутки.
export function contributeLabor(telegramId, workers) {
  if (WALL_REBUILD) return { error: 'wall_resources_only' }; // восстановление Стены: только еда, дерево, руда
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  if (WALKERS_PAUSED) return { error: 'walkers_paused' };
  // Постройка Стены закрывается за сутки до прихода Ходоков (Olegka 2026-09-14).
  if (isPrepareLocked()) return { error: 'prepare_locked', prepareLockAt: prepareLockAt() };
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  const want = Math.floor(Number(workers) || 0);
  if (!(want > 0)) return { error: 'bad_amount' };

  const now = Date.now();
  // Набор закрыт («нехватки нет, все трудоустроены») — открывается лишь после
  // несчастного случая на производстве.
  if (!isRecruitmentOpen(loadState(), now)) return { error: 'recruitment_closed' };
  const day = _mskDate(now);
  // Пожизненный лимит: Дом финансирует работников игроку лишь WALL_LABOR_LIFETIME_USES раз за всё время.
  const lifetimeUsed = Math.max(0, Math.floor(Number(player.wallLaborUsesTotal) || 0));
  if (lifetimeUsed >= WALL_LABOR_LIFETIME_USES) return { error: 'labor_lifetime_cap' };
  const used = (player.wallLaborDay === day) ? Math.max(0, Math.floor(Number(player.wallLaborUsed) || 0)) : 0;
  const capLeft = Math.max(0, WALL_LABOR_DAILY_CAP - used);
  if (capLeft <= 0) return { error: 'labor_daily_cap' };

  const pop = playerPopulation(telegramId);
  if (pop.unemployed <= 0) return { error: 'no_unemployed' };

  const send = Math.min(want, pop.unemployed, capLeft);
  if (!(send > 0)) return { error: 'no_unemployed' };

  // Списываем жителей из домов (сначала самые населённые), фиксируем свежее
  // население и сдвигаем таймер роста, чтобы рост шёл дальше корректно.
  let toDrain = send;
  const huts = pop.huts.slice().sort((a, b) => b.pop - a.pop);
  const nowSec = Math.floor(now / 1000);
  for (const h of huts) {
    if (toDrain <= 0) break;
    const take = Math.min(h.pop, toDrain);
    const keep = Math.max(0, h.pop - take);
    db.updateBuilding(h.id, { population: keep, lastPopulationUpdate: nowSec });
    toDrain -= take;
  }
  const actuallySent = send - toDrain; // на всякий случай (обычно == send)

  // Сначала погасим то, что накопилось по прошлому займу (сдвинет таймер к «сейчас»).
  accrueLaborRepayment(telegramId, now);

  // Кредитный модуль отключён: аванса из казны НЕТ, долга НЕТ — только добровольный
  // вклад работников. Оставляем совместимую ветку оплаты на случай включения через env.
  const pay = actuallySent * WALL_LABOR_PAY_PER_WORKER;
  player.resources = player.resources || {};
  if (pay > 0) {
    // Аванс Короны — из КАЗНЫ Дома (перераспределение, не печать золота).
    debitSystem({ gold: pay, source: `wall_labor ${telegramId}` });
    player.resources.gold = +(((Number(player.resources.gold) || 0)) + pay).toFixed(1);
  }
  player.wallLaborDay = day;
  player.wallLaborUsed = used + actuallySent;
  player.wallLaborUsesTotal = lifetimeUsed + 1;
  // Заём выдаём только если он включён (REPAY>0); при отключённом модуле долг = 0.
  const addDebt = actuallySent * WALL_LABOR_REPAY_PER_WORKER;
  if (addDebt > 0) {
    const prevDebt = Math.max(0, Number(player.wallLaborDebt) || 0);
    player.wallLaborDebt = +(prevDebt + addDebt).toFixed(1);
    const prevPerDay = Math.max(0, Number(player.wallLaborRepayDaily) || 0);
    player.wallLaborRepayDaily = +(prevPerDay + addDebt / WALL_LABOR_REPAY_DAYS).toFixed(3);
    player.wallLaborDebtLastAt = now; // погашение стартует от момента найма
  }
  db._writePlayer(telegramId);

  // Прибавка мощи Стене + учёт вклада игрока (в единицах мощи).
  const power = actuallySent * WALL_LABOR_POWER_PER_WORKER;
  const state = loadState();
  ensureCycle(state, now);
  state.wall.power = Math.round((state.wall.power || 0) + power);
  state.wall.contributions[telegramId] = (state.wall.contributions[telegramId] || 0) + power;
  pushClanFeed(state, player, telegramId, 'workers', actuallySent, now); // лента клана (только журнал)
  saveState(state);

  console.log(`[walkers] labor: ${telegramId} sent ${actuallySent} workers → +${power} power, paid ${pay} gold (from treasury)`);
  return {
    ok: true,
    workersSent: actuallySent,
    goldPaid: pay,
    powerAdded: power,
    wallPower: state.wall.power,
    labor: getLaborInfo(telegramId, now),
    gold: player.resources.gold,
  };
}

// ── Амулет Дракариса: возглавить сбор ────────────────────────────────────────
export function claimDrakaris(telegramId, name) {
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  if (WALKERS_PAUSED) return { error: 'walkers_paused' };
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  const state = loadState();
  if (state.drakaris.summoned) return { error: 'already_summoned' };
  if (state.drakaris.ownerId && String(state.drakaris.ownerId) !== String(telegramId)) {
    return { error: 'already_claimed', ownerName: state.drakaris.ownerName };
  }
  state.drakaris.ownerId = String(telegramId);
  state.drakaris.ownerName = name || player.name || player.username || `#${telegramId}`;
  saveState(state);
  console.log(`[walkers] drakaris campaign led by ${telegramId} (${state.drakaris.ownerName})`);
  return { ok: true, drakaris: publicDrakaris(state) };
}

// ── Амулет Дракариса: скинуться золотом ──────────────────────────────────────
export function contributeDrakaris(telegramId, gold) {
  if (WALL_REBUILD) return { error: 'wall_resources_only' }; // восстановление Стены: только еда, дерево, руда
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  if (WALKERS_PAUSED) return { error: 'walkers_paused' };
  // Выкуп Амулета закрывается за сутки до прихода Ходоков (Olegka 2026-09-14).
  if (isPrepareLocked()) return { error: 'prepare_locked', prepareLockAt: prepareLockAt() };
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };
  const amt = Math.floor(Number(gold) || 0);
  if (!(amt > 0)) return { error: 'bad_amount' };
  const state = loadState();
  ensureCycle(state, Date.now());
  if (state.drakaris.summoned) return { error: 'already_summoned' };
  // 2026-08-23 (Олег): сбор золота в общий котёл открыт ВСЕМ с начала года —
  // возглавлять сбор заранее не нужно, держателя казны потом выбирают голосованием.
  // 2026-09-16 (Olegka): ДОНАТ СВЕРХ НОРМЫ. Даже после того как набран 1 млрд и
  // Амулет выкуплен — продолжаем принимать взнос ПО ПОЛНОЙ, сколько кладут: излишек
  // сверх цели уходит в СИЛУ Стены (безлимитна). Блок 'already_purchased' снят.

  player.resources = player.resources || {};
  const have = Math.floor(player.resources.gold || 0);
  if (have - amt < MIN_GOLD_FLOOR) return { error: 'not_enough_gold', have };

  // Берём ВСЁ, что игрок кладёт (донат сверх нормы). В котёл Амулета зачисляем только
  // до цели (для выкупа нужен ровно 1 млрд), излишек — чистый сток в силу Стены.
  const take = amt;
  const poolRoom = Math.max(0, DRAKARIS_GOAL - (state.drakaris.pool || 0));
  const toPool = Math.min(take, poolRoom);

  player.resources.gold = +(have - take).toFixed(1);
  db._writePlayer(telegramId);

  state.drakaris.pool = Math.round((state.drakaris.pool || 0) + toPool);
  state.drakaris.contributions[telegramId] = (state.drakaris.contributions[telegramId] || 0) + take;
  // ── ОДНА СИЛА ПОСТРОЙКИ СТЕНЫ (задача Olegka 2026-09-15): «считай и ресы, и голд,
  // скинутый на Амулет Дракариса, в одну силу постройки Стены — объедини обе силы».
  // Золото в Амулет теперь тоже прибавляет мощь Стене (1:1, как ресы при
  // WALL_RES_PER_POWER), и учитывается во вкладе игрока в Стену. Пул Амулета при этом
  // живёт своей жизнью (нужен для выкупа) — это отдельный счётчик, силы просто слиты.
  state.wall.power = Math.round((state.wall.power || 0) + take * WALL_RES_PER_POWER);
  state.wall.contributions[telegramId] = (state.wall.contributions[telegramId] || 0) + take * WALL_RES_PER_POWER;
  // Собранный голд поступает в КАЗНУ Амулета (отдельный счёт держателя) — 2026-08-31.
  // В казну идёт только то, что зачли в котёл до цели (toPool); излишек сверх нормы —
  // сток в силу Стены, в казну держателя не капает.
  ensureTreasury(state);
  state.drakaris.treasury.balance = +(((Number(state.drakaris.treasury.balance) || 0) + toPool)).toFixed(1);
  // Оброк: золото в Амулет тоже идёт в рейтинг топ-3 («скинулся голдой и ресами»).
  state.tribute = state.tribute || { cycleKey: null, paid: {}, score: {}, top3: [], top3Key: null, enforcedWinterKey: null, lastEnforced: null };
  state.tribute.score[telegramId] = (state.tribute.score[telegramId] || 0) + take;
  computeTop3(state, Date.now());
  if (state.drakaris.pool >= DRAKARIS_GOAL) {
    state.drakaris.pool = DRAKARIS_GOAL;
    state.drakaris.purchased = true;
    console.log(`[walkers] DRAKARIS AMULET PURCHASED → owner ${state.drakaris.ownerId}`);
  }
  pushClanFeed(state, player, telegramId, 'gold', take); // лента клана (только журнал)
  saveState(state);
  return { ok: true, spent: take, gold: player.resources.gold, wallPower: state.wall.power, drakaris: publicDrakaris(state) };
}

// ══════════════════════════════════════════════════════════════════════════════
// КАЗНА АМУЛЕТА ДРАКАРИС — держатель распоряжается ей на своё усмотрение, но ТОЛЬКО
// через банк (заниженный %) или кредит игроку (возврат под заниженный %). Покупать
// ресы/пополнять соревнование из казны нельзя — она физически отдельный счёт, не
// перетекает в личный баланс держателя (ЗАДАЧА ОЛЕГА 2026-08-31).
// ══════════════════════════════════════════════════════════════════════════════

// Кто держатель казны (может распоряжаться) = избранный казначей.
function treasuryHolderId(state) {
  const d = state.drakaris || {};
  if (d.treasuryGameOwned) return null; // казна принадлежит ИГРЕ — держателя-игрока нет
  return d.treasurerId ? String(d.treasurerId) : (d.ownerId ? String(d.ownerId) : null);
}
function isTreasuryHolder(state, telegramId) {
  const h = treasuryHolderId(state);
  return !!h && String(telegramId) === h;
}

// Гарантируем существование казны и её первичное наполнение (единожды — из уже
// собранного пула). Возвращает true, если состояние изменилось.
function ensureTreasury(state) {
  const d = state.drakaris = state.drakaris || {};
  if (!d.treasury) d.treasury = { seeded: false, balance: 0, bank: 0, bankLastAt: 0, bankInterestTotal: 0, loans: [], log: [] };
  const tr = d.treasury;
  if (!Array.isArray(tr.loans)) tr.loans = [];
  if (!Array.isArray(tr.pendingLoans)) tr.pendingLoans = [];
  if (!Array.isArray(tr.log)) tr.log = [];
  let dirty = false;
  if (!tr.seeded) {
    tr.balance = Math.max(0, Math.round(Number(d.pool) || 0)); // стартовое наполнение = уже собранный пул
    tr.bank = 0;
    tr.bankLastAt = Date.now();
    tr.seeded = true;
    dirty = true;
    console.log(`[walkers] 🏦 Казна Амулета инициализирована: ${tr.balance} голд (держатель ${treasuryHolderId(state)})`);
  }
  return dirty;
}

function pushTreasuryLog(tr, entry, now = Date.now()) {
  tr.log = Array.isArray(tr.log) ? tr.log : [];
  tr.log.unshift({ at: now, day: _mskDate(now), ...entry });
  tr.log = tr.log.slice(0, TREASURY_LOG_MAX);
}

function treasuryOnLoan(tr) {
  if (!tr || !Array.isArray(tr.loans)) return 0;
  return tr.loans.filter((l) => l && !l.repaid).reduce((s, l) => s + (Number(l.owed) || 0), 0);
}

// Пассивный доход по банковскому вкладу казны (заниженный %) — ленивое начисление.
function accrueTreasuryBank(state, now = Date.now()) {
  const tr = state.drakaris && state.drakaris.treasury;
  if (!tr) return false;
  const bank = Math.max(0, Number(tr.bank) || 0);
  const last = Number(tr.bankLastAt) || now;
  if (bank <= 0) { tr.bankLastAt = now; return false; }
  const days = (now - last) / TREASURY_DAY_MS;
  if (!(days > 0)) return false;
  const interest = bank * TREASURY_BANK_RATE_PER_DAY * days;
  if (!(interest > 0)) return false;
  tr.balance = +(((Number(tr.balance) || 0) + interest)).toFixed(1);
  tr.bankInterestTotal = +(((Number(tr.bankInterestTotal) || 0) + interest)).toFixed(1);
  tr.bankLastAt = now;
  return true;
}

// Возврат кредитов казне: ленивое погашение из ГОЛДА заёмщика (не TON/не ресы,
// заёмщик не уходит в минус). Заниженный %. Никогда не забирает больше тела+процентов.
function accrueTreasuryLoans(state, now = Date.now()) {
  const tr = state.drakaris && state.drakaris.treasury;
  if (!tr || !Array.isArray(tr.loans) || !tr.loans.length) return false;
  let dirty = false;
  for (const loan of tr.loans) {
    if (!loan || loan.repaid) continue;
    const last = Number(loan.lastAccrualAt) || Number(loan.issuedAt) || now;
    const days = (now - last) / TREASURY_DAY_MS;
    if (!(days > 0)) continue;
    // Проценты на остаток долга (заниженная ставка).
    let owed = Math.max(0, Number(loan.owed) || 0) * (1 + TREASURY_LOAN_RATE_PER_DAY * days);
    // Дневной темп возврата (тело/срок), но не больше остатка.
    const principal = Math.max(0, Number(loan.principal) || 0);
    const due = Math.min(owed, (principal / Math.max(1, TREASURY_LOAN_TERM_DAYS)) * days);
    const borrower = db.getPlayer(loan.toId);
    if (borrower) {
      borrower.resources = borrower.resources || {};
      const gold = Math.max(0, Number(borrower.resources.gold) || 0);
      // ⚠️ ФИКС (жалоба @jeybo1/Олег 2026-09-03: «кредит жрёт не 20%, а ВСЁ — и добычу
      // 100%, и любое пополнение в ноль»). accrueTreasuryLoans вызывается на КАЖДЫЙ опрос
      // состояния (часто) → старая доля «20% голда ЗА ТИК» суммировалась в ~100% и
      // высасывала весь голд/добычу; предохранитель gold*0.2 не давал уйти в минус за один
      // тик, но кумулятивно долг гасился по расписанию principal/срок, а оно у крупного
      // залога (реликт 200М/30д ≈ 6.67М/сут) кратно превышает доход игрока → съедало всё.
      // Теперь доля голда — это ставка В СУТКИ, пропорциональная прошедшему времени (не за
      // тик), с жёстким потолком 50% голда за один расчёт (защита от долгого офлайна). Итог:
      // за сутки списывается не более ~20% голда, заёмщику всегда остаётся ≥80% и добыча растёт.
      const shareCap = Math.min(0.5, TREASURY_REPAY_INCOME_SHARE * Math.max(0, days));
      const pay = Math.min(due, gold * shareCap, owed);
      if (pay > 0) {
        borrower.resources.gold = +(gold - pay).toFixed(1);
        try { db._writePlayer(String(loan.toId)); } catch { /* ignore */ }
        tr.balance = +(((Number(tr.balance) || 0) + pay)).toFixed(1);
        owed = +(owed - pay).toFixed(1);
        loan.repaidTotal = +(((Number(loan.repaidTotal) || 0) + pay)).toFixed(1);
        dirty = true;
      }
    }
    loan.owed = +Math.max(0, owed).toFixed(1);
    loan.lastAccrualAt = now;
    if (loan.owed <= 0.5) { loan.owed = 0; loan.repaid = true; loan.repaidAt = now; dirty = true; }
  }
  return dirty;
}

// Напоминание заёмщикам Казны Амулета — 1 раз в сутки (Дрон 2026-09-19:
// «напоминать заёмщикам казны 1 раз в сутки о необходимости гасить долг; только
// для заёмщиков»). Дедуп по игроку (у одного заёмщика может быть несколько
// кредитов — шлём одно сообщение с суммарным долгом). Метка lastLoanReminderAt на
// заёмщике, чтобы напоминание было раз/сутки независимо от частоты тика.
const TREASURY_LOAN_REMIND_MS = 24 * 60 * 60 * 1000;
function remindTreasuryBorrowers(state, now = Date.now()) {
  const tr = state.drakaris && state.drakaris.treasury;
  if (!tr || !Array.isArray(tr.loans) || !tr.loans.length) return false;
  // Суммарный остаток долга по каждому заёмщику.
  const owedByBorrower = new Map();
  for (const loan of tr.loans) {
    if (!loan || loan.repaid) continue;
    const owed = Math.max(0, Number(loan.owed) || 0);
    if (owed <= 0.5) continue;
    const id = String(loan.toId);
    owedByBorrower.set(id, (owedByBorrower.get(id) || 0) + owed);
  }
  if (!owedByBorrower.size) return false;
  let dirty = false;
  for (const [id, owed] of owedByBorrower) {
    const borrower = db.getPlayer(id);
    if (!borrower) continue;
    const last = Number(borrower.lastLoanReminderAt) || 0;
    if (now - last < TREASURY_LOAN_REMIND_MS) continue;
    borrower.lastLoanReminderAt = now;
    try { db._writePlayer(id); } catch { /* ignore */ }
    dirty = true;
    notifyPlayer(id, `🏛️ <b>Казна Амулета: напоминание о долге</b>\nЗа вами числится кредит на <b>${Math.round(owed).toLocaleString('ru-RU')}</b> голд. Погасите долг во вкладке «Ходоки» → «Казна Амулета» (можно вернуть досрочно).`);
  }
  return dirty;
}

// Единый тик обслуживания казны (наполнение + начисления).
function tickTreasury(state, now = Date.now()) {
  let dirty = ensureTreasury(state);
  dirty = accrueTreasuryBank(state, now) || dirty;
  dirty = accrueTreasuryLoans(state, now) || dirty;
  dirty = remindTreasuryBorrowers(state, now) || dirty;
  return dirty;
}

// Публичная проекция казны (для панели держателя).
function publicTreasury(state) {
  const tr = (state.drakaris && state.drakaris.treasury) || {};
  const gameOwned = !!(state.drakaris && state.drakaris.treasuryGameOwned);
  const holderId = treasuryHolderId(state);
  const holder = holderId ? db.getPlayer(holderId) : null;
  return {
    balance: Math.round(Number(tr.balance) || 0),
    bank: Math.round(Number(tr.bank) || 0),
    onLoan: Math.round(treasuryOnLoan(tr)),
    bankRatePerDay: TREASURY_BANK_RATE_PER_DAY,
    loanRatePerDay: TREASURY_LOAN_RATE_PER_DAY,
    loanTermDays: TREASURY_LOAN_TERM_DAYS,
    bankInterestTotal: Math.round(Number(tr.bankInterestTotal) || 0),
    gameOwned,
    holderId: gameOwned ? null : holderId,
    holderName: gameOwned ? 'Игра' : ((holder && (holder.name || holder.username)) || state.drakaris.treasurerName || (holderId ? `#${holderId}` : null)),
    loans: (Array.isArray(tr.loans) ? tr.loans : []).filter((l) => l && !l.repaid).slice(0, 12)
      .map((l) => ({ toId: l.toId, toName: l.toName, principal: Math.round(Number(l.principal) || 0), owed: Math.round(Number(l.owed) || 0) })),
  };
}

// ── Действие держателя: положить в банк под заниженный процент ────────────────
export function treasuryDepositBank(telegramId, amount) {
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  const state = loadState();
  ensureTreasury(state);
  if (!isTreasuryHolder(state, telegramId)) return { error: 'not_treasurer' };
  accrueTreasuryBank(state, Date.now());
  const tr = state.drakaris.treasury;
  const amt = Math.floor(Number(amount) || 0);
  if (!(amt > 0)) return { error: 'bad_amount' };
  if ((Number(tr.balance) || 0) < amt) return { error: 'not_enough_treasury' };
  tr.balance = +(((Number(tr.balance) || 0) - amt)).toFixed(1);
  tr.bank = +(((Number(tr.bank) || 0) + amt)).toFixed(1);
  tr.bankLastAt = Date.now();
  pushTreasuryLog(tr, { action: 'bank_deposit', amount: amt });
  saveState(state);
  console.log(`[walkers] 🏦 Казна → банк: ${amt} голд (держатель ${telegramId})`);
  return { ok: true, treasury: publicTreasury(state) };
}

// ── Действие держателя: забрать из банка обратно в казну ──────────────────────
export function treasuryWithdrawBank(telegramId, amount) {
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  const state = loadState();
  ensureTreasury(state);
  if (!isTreasuryHolder(state, telegramId)) return { error: 'not_treasurer' };
  accrueTreasuryBank(state, Date.now());
  const tr = state.drakaris.treasury;
  const amt = Math.floor(Number(amount) || 0);
  if (!(amt > 0)) return { error: 'bad_amount' };
  if ((Number(tr.bank) || 0) < amt) return { error: 'not_enough_bank' };
  tr.bank = +(((Number(tr.bank) || 0) - amt)).toFixed(1);
  tr.balance = +(((Number(tr.balance) || 0) + amt)).toFixed(1);
  tr.bankLastAt = Date.now();
  pushTreasuryLog(tr, { action: 'bank_withdraw', amount: amt });
  saveState(state);
  return { ok: true, treasury: publicTreasury(state) };
}

// ── Действие держателя: выдать кредит игроку из казны (возврат под заниженный %) ─
export function treasuryLend(telegramId, toId, amount) {
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  const state = loadState();
  ensureTreasury(state);
  if (!isTreasuryHolder(state, telegramId)) return { error: 'not_treasurer' };
  accrueTreasuryLoans(state, Date.now());
  const tr = state.drakaris.treasury;
  const amt = Math.floor(Number(amount) || 0);
  if (!(amt > 0)) return { error: 'bad_amount' };
  const tid = String(toId || '').trim();
  if (!tid) return { error: 'bad_target' };
  if (tid === String(telegramId)) return { error: 'self_target' };
  const borrower = db.getPlayer(tid);
  if (!borrower) return { error: 'target_not_found' };
  if ((Number(tr.balance) || 0) < amt) return { error: 'not_enough_treasury' };
  // Явное согласие заёмщика (владелец 2026-09-02): НЕ выдаём сразу — создаём ОЖИДАЮЩИЙ
  // запрос. Голд уйдёт только после того, как заёмщик сам подтвердит (treasuryRespondLoan).
  // Баланс казны здесь НЕ списываем — перепроверим при подтверждении.
  const now = Date.now();
  tr.pendingLoans = Array.isArray(tr.pendingLoans) ? tr.pendingLoans : [];
  tr.pendingLoans = tr.pendingLoans.filter((pl) => String(pl.toId) !== String(tid)); // один запрос на заёмщика
  const pending = {
    id: `req_${now}_${tid}`,
    toId: tid,
    toName: borrower.name || borrower.username || `#${tid}`,
    holderId: String(telegramId),
    amount: amt,
    ratePerDay: TREASURY_LOAN_RATE_PER_DAY,
    termDays: TREASURY_LOAN_TERM_DAYS,
    createdAt: now,
  };
  tr.pendingLoans.unshift(pending);
  saveState(state);
  console.log(`[walkers] 📨 Казна → ПРЕДЛОЖЕН кредит ${amt} голд игроку ${tid} (держатель ${telegramId}); ждёт согласия`);
  return { ok: true, pending: true, treasury: publicTreasury(state), request: { toId: tid, toName: pending.toName, amount: amt } };
}

// ── Заёмщик подтверждает/отклоняет предложенный кредит из казны (ЯВНОЕ согласие) ─
export function treasuryRespondLoan(borrowerId, requestId, accept) {
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  const state = loadState();
  ensureTreasury(state);
  accrueTreasuryLoans(state, Date.now());
  const tr = state.drakaris.treasury;
  tr.pendingLoans = Array.isArray(tr.pendingLoans) ? tr.pendingLoans : [];
  const idx = tr.pendingLoans.findIndex((pl) => pl && pl.id === requestId && String(pl.toId) === String(borrowerId));
  if (idx < 0) return { error: 'request_not_found' };
  const req = tr.pendingLoans[idx];
  tr.pendingLoans.splice(idx, 1); // убираем запрос из очереди в любом случае
  if (!accept) {
    saveState(state);
    console.log(`[walkers] 🚫 Кредит казны отклонён заёмщиком ${borrowerId} (${req.amount})`);
    return { ok: true, declined: true, treasury: publicTreasury(state) };
  }
  const amt = Math.floor(Number(req.amount) || 0);
  if (!(amt > 0)) { saveState(state); return { error: 'bad_amount' }; }
  if ((Number(tr.balance) || 0) < amt) { saveState(state); return { error: 'not_enough_treasury' }; }
  const borrower = db.getPlayer(String(borrowerId));
  if (!borrower) { saveState(state); return { error: 'target_not_found' }; }
  borrower.resources = borrower.resources || {};
  borrower.resources.gold = +(((Number(borrower.resources.gold) || 0) + amt)).toFixed(1);
  try { db._writePlayer(String(borrowerId)); } catch { /* ignore */ }
  tr.balance = +(((Number(tr.balance) || 0) - amt)).toFixed(1);
  const now = Date.now();
  const loan = {
    id: `${now}_${borrowerId}`,
    toId: String(borrowerId),
    toName: borrower.name || borrower.username || `#${borrowerId}`,
    principal: amt,
    owed: amt,
    repaidTotal: 0,
    ratePerDay: Number(req.ratePerDay) || TREASURY_LOAN_RATE_PER_DAY,
    issuedAt: now,
    lastAccrualAt: now,
    repaid: false,
  };
  tr.loans = Array.isArray(tr.loans) ? tr.loans : [];
  tr.loans.unshift(loan);
  pushTreasuryLog(tr, { action: 'loan', amount: amt, targetId: String(borrowerId), targetName: loan.toName });
  saveState(state);
  console.log(`[walkers] 🤝 Казна → кредит ${amt} голд ПРИНЯТ заёмщиком ${borrowerId}`);
  return { ok: true, accepted: true, treasury: publicTreasury(state), loan: { toId: loan.toId, toName: loan.toName, amount: amt } };
}

// ── Заёмщик гасит кредит казны ДОСРОЧНО (полностью или частично) ───────────────
// Возврат идёт из ГОЛДА заёмщика в казну (как и авто-погашение), но по инициативе
// заёмщика и на любую сумму. Задача Олега (2026-09-03): «люди не видят сумму долга
// и прогресс, сделай возможность гасить досрочно».
export function treasuryRepayLoan(borrowerId, loanId, amount) {
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  const state = loadState();
  ensureTreasury(state);
  accrueTreasuryLoans(state, Date.now()); // сначала доначислим проценты на текущий момент
  const tr = state.drakaris.treasury;
  const loans = Array.isArray(tr.loans) ? tr.loans : [];
  const loan = loans.find((l) => l && !l.repaid && String(l.toId) === String(borrowerId) && (!loanId || String(l.id) === String(loanId)));
  if (!loan) return { error: 'loan_not_found' };
  const borrower = db.getPlayer(String(borrowerId));
  if (!borrower) return { error: 'target_not_found' };
  borrower.resources = borrower.resources || {};
  const gold = Math.max(0, Number(borrower.resources.gold) || 0);
  const owed = Math.max(0, Number(loan.owed) || 0);
  // Сколько гасим: запрошенная сумма (или весь долг, если amount не задан),
  // но не больше остатка долга и не больше голда на руках.
  let want = amount == null ? owed : Math.floor(Number(amount) || 0);
  if (!(want > 0)) return { error: 'bad_amount' };
  const pay = Math.min(want, owed, gold);
  if (!(pay > 0)) return { error: 'not_enough_gold' };
  borrower.resources.gold = +(gold - pay).toFixed(1);
  try { db._writePlayer(String(borrowerId)); } catch { /* ignore */ }
  tr.balance = +(((Number(tr.balance) || 0) + pay)).toFixed(1);
  loan.owed = +Math.max(0, owed - pay).toFixed(1);
  loan.repaidTotal = +(((Number(loan.repaidTotal) || 0) + pay)).toFixed(1);
  loan.lastAccrualAt = Date.now();
  let closed = false;
  if (loan.owed <= 0.5) { loan.owed = 0; loan.repaid = true; loan.repaidAt = Date.now(); closed = true; }
  pushTreasuryLog(tr, { action: 'loan_repay', amount: Math.round(pay), targetId: String(borrowerId), targetName: loan.toName, closed });
  saveState(state);
  console.log(`[walkers] 💰 Досрочное погашение кредита казны заёмщиком ${borrowerId}: ${Math.round(pay)} голд (остаток ${Math.round(loan.owed)}${closed ? ', закрыт' : ''})`);
  return { ok: true, paid: Math.round(pay), owedLeft: Math.round(loan.owed), closed, treasury: publicTreasury(state) };
}

// ── Баннер «что держатель казны сделал сегодня» для титульной ─────────────────
export function getTreasuryBanner(now = Date.now()) {
  if (!WALKERS_ENABLED) return { active: false };
  const state = loadState();
  // Баннер читают ВСЕ игроки каждые 2 мин — не даём ему писать состояние на каждый
  // опрос (иначе гонки/шторм записей). Начисления делает tickWalkers (раз в 5 мин)
  // и панель держателя. Здесь лишь единоразово наполняем казну, если ещё не наполнена.
  if (ensureTreasury(state)) saveState(state);
  const tr = state.drakaris.treasury;
  if (!tr || !tr.seeded) return { active: false };
  // Казна Амулета перешла во владение Игры (Olegka 2026-09-17) — держателя больше нет,
  // поэтому титульный баннер «что держатель сделал сегодня» скрываем (у Дрона тоже).
  if (state.drakaris && state.drakaris.treasuryGameOwned) return { active: false };
  const holderId = treasuryHolderId(state);
  const holder = holderId ? db.getPlayer(holderId) : null;
  const day = _mskDate(now);
  const todays = (Array.isArray(tr.log) ? tr.log : []).filter((e) => e && e.day === day);
  const actions = todays.map((e) => ({ action: e.action, amount: Math.round(Number(e.amount) || 0), targetName: e.targetName || null }));
  return {
    active: true,
    day,
    holderId,
    holderName: (holder && (holder.name || holder.username)) || state.drakaris.treasurerName || (holderId ? `#${holderId}` : '—'),
    balance: Math.round(Number(tr.balance) || 0),
    bank: Math.round(Number(tr.bank) || 0),
    onLoan: Math.round(treasuryOnLoan(tr)),
    actions,
  };
}

// ── «Докинуть войско в бой» (Olegka 2026-09-18) ──────────────────────────────
// Во время осады игрок бросает своё войско на орду Ходоков: списывается СЛУЧАЙНОЕ
// число юнитов (1..min(MAX, всего у игрока)), за каждый — SIEGE_REINFORCE_TON_PER_UNIT
// игрового ТОН. Награда идёт в НЕСНИМАЕМЫЙ пул (tons+lockedTons): вывод/торговля
// закрыты, тратить можно только в игре (герои/прокачки/ускорения). Одна попытка за осаду.
function _reinforceStateWinterKey(state, now) {
  const wk = winterKey(now) || 'siege';
  if (!state.reinforce || state.reinforce.winterKey !== wk) {
    state.reinforce = { winterKey: wk, byPlayer: {} };
  }
  return wk;
}
export function reinforceSiege(telegramId, now = Date.now()) {
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  if (WALKERS_PAUSED) return { error: 'walkers_paused' };
  if (!isWalkerSiege(now)) return { error: 'not_siege' };
  const player = db.getPlayer(telegramId);
  if (!player) return { error: 'player_not_found' };

  const state = loadState();
  _reinforceStateWinterKey(state, now);
  const tid = String(telegramId);
  if (state.reinforce.byPlayer[tid] != null) return { error: 'already_reinforced' };

  const troops = player.troops || {};
  const counts = {};
  let total = 0;
  for (const t of SIEGE_REINFORCE_TROOP_TYPES) {
    counts[t] = Math.max(0, Math.floor(Number(troops[t]) || 0));
    total += counts[t];
  }
  const cap = Math.min(SIEGE_REINFORCE_MAX_UNITS, total);
  if (cap < 1) return { error: 'no_troops' };

  // Случайное число юнитов 1..cap (рандом, но не более MAX и не больше армии).
  const units = 1 + Math.floor(Math.random() * cap);

  // Списываем `units` пропорционально по типам, остаток добираем из непустых бакетов.
  const removed = {};
  let left = units;
  for (const t of SIEGE_REINFORCE_TROOP_TYPES) {
    if (left <= 0) { removed[t] = 0; continue; }
    const share = Math.min(counts[t], Math.floor(units * counts[t] / total));
    removed[t] = share;
    left -= share;
  }
  for (const t of SIEGE_REINFORCE_TROOP_TYPES) {
    if (left <= 0) break;
    const room = counts[t] - removed[t];
    const take = Math.min(room, left);
    removed[t] += take;
    left -= take;
  }
  const newTroops = { ...troops };
  let removedTotal = 0;
  for (const t of SIEGE_REINFORCE_TROOP_TYPES) {
    newTroops[t] = Math.max(0, counts[t] - removed[t]);
    removedTotal += removed[t];
  }

  // Награда — игровой ТОН, ЛОКНУТЫЙ (не выводится/не торгуется, тратится в игре).
  const reward = +(removedTotal * SIEGE_REINFORCE_TON_PER_UNIT).toFixed(6);
  const curTons = Number(player.tons) || 0;
  const curLocked = Math.max(0, Number(player.lockedTons) || 0);
  const wh = [...(player.walletHistory || [])];
  wh.push({
    type: 'siege_reinforce_reward',
    amount: reward,
    note: `⚔️ ${removedTotal} войск в осаду`,
    currency: 'tons',
    timestamp: Math.floor(Date.now() / 1000),
    status: 'completed',
  });
  db.updatePlayer(telegramId, {
    troops: newTroops,
    tons: +(curTons + reward).toFixed(6),
    lockedTons: +(curLocked + reward).toFixed(6),
    walletHistory: wh,
  });

  state.reinforce.byPlayer[tid] = removedTotal;
  saveState(state);

  console.log(`[walkers] ⚔️ reinforce: ${tid} бросил ${removedTotal} войск (из ${total}) → +${reward} locked TON`);
  return {
    ok: true,
    units: removedTotal,
    removed,
    tonPerUnit: SIEGE_REINFORCE_TON_PER_UNIT,
    reward,
    lockedReward: true,
    troops: newTroops,
  };
}

// ── Призыв Гидры Дракариса ───────────────────────────────────────────────────
export function summonDrakaris(telegramId, now = Date.now()) {
  if (!WALKERS_ENABLED) return { error: 'walkers_disabled' };
  if (WALKERS_PAUSED) return { error: 'walkers_paused' };
  const state = loadState();
  const d = state.drakaris;
  // Итог этой зимы уже подведён (напр. Стена устояла САМА — «победа без Александрина»,
  // Olegka 2026-09-18): повторный призыв не должен переигрывать исход. Идемпотентно.
  if (state.lastWinterKey && state.lastWinterKey === winterKey(now)) return { error: 'already_resolved' };
  if (!d.purchased) return { error: 'not_purchased' };
  if (d.summoned) return { error: 'already_summoned' };
  // Призвать Василиска может ТОЛЬКО держатель Амулета в момент осады: между зимами —
  // выданная награда, в текущую зиму — топ-1 донор (siegeAmuletHolder). Только он.
  const holder = siegeAmuletHolder(state, now);
  const canSummon = holder && String(holder.id) === String(telegramId);
  if (!canSummon) return { error: 'not_owner' };
  if (!isWalkerSiege(now)) return { error: 'not_winter' }; // призывать имеет смысл только в осаду

  d.summoned = true;
  d.consumedAt = now;
  const army = walkerArmyPower(state, now);
  // ДВУХФАКТОРНАЯ осада (порт со стейджа, Olegka 2026-09-16): Василиск сжигает часть
  // ПИКОВОЙ армии, а оставшийся вал должна погасить Стена. Не хватило Стены — пробьют
  // даже с Василиском (−50% Стены).
  const burned = Math.round(army.peak * DRAKARIS_KILL_FRAC);
  const remaining = army.peak - burned;
  const held = (state.wall.power || 0) >= remaining;
  state.lastOutcome = held ? 'saved_by_hydra' : 'breached';
  state.lastOutcomeAt = now;
  if (!held) {
    state.wall.power = Math.round((state.wall.power || 0) * 0.5);
    state.lastBreachKey = winterKey(now); // Стена пробита → метка для разграбления при падении
  }
  state.walkerLevel = (state.walkerLevel || 0) + 1; // зима пройдена — угроза следующей растёт
  state.lastWinterKey = winterKey(now);
  // Зима пережита → выдаём «Василиск + Амулет» победителю оброка этой зимы.
  promoteGuardAfterWinter(state, winterKey(now));
  state.history.unshift({ at: now, outcome: state.lastOutcome, wall: state.wall.power, army: army.peak, burned, by: (holder && holder.name) || state.drakaris.ownerName });
  state.history = state.history.slice(0, 20);
  saveState(state);
  console.log(`[walkers] 🐉 DRAKARIS SUMMONED by ${telegramId} — Василиск сжёг ${burned}/${army.peak}, Стена ${state.wall.power} vs остаток ${remaining} → ${state.lastOutcome}`);
  return { ok: true, outcome: state.lastOutcome, held, armyBurned: burned, armyDestroyed: burned, armyRemaining: remaining, wallPower: state.wall.power };
}

// ── Оброк Стены: взыскание с неплательщиков («мягкий вариант») ────────────────
function eligibleForTribute(p, now) {
  if (!p) return false;
  const tid = String(p.id || p.telegramId || '');
  if (!tid) return false;
  if (p.isBot) return false;
  if (tid.startsWith('bot_') || tid.startsWith('npc_') || tid === 'SYSTEM') return false;
  if (p.demo) return false;
  if (tid === '<ADMIN_TG_ID>' || tid === '<ADMIN_TG_ID>') return false; // владелец/ММ-аккаунты
  const ageSec = Math.floor(now / 1000) - (p.createdAt || 0);
  if (ageSec < TRIBUTE_MIN_ACCOUNT_AGE_SEC) return false; // новичкам оброк не вменяем
  const r = p.resources || {};
  const hasStuff = ((r.gold || 0) + (r.food || 0) + (r.wood || 0) + (r.ore || 0)) > 0;
  if (!hasStuff && !(p.population > 0)) return false;
  return true;
}

// Идемпотентно на зиму: когда началась зимняя осада — Ходоки лично навещают тех,
// кто не заплатил оброк Стены за прошедший год: грабят 50% имущества на руках и
// закрывают им Рынок на весь следующий сезон (Весну).
// Недавно ушедшие (Олег 22.12.2026): кого не было от 7 до 30 дней, Ходоки не трогают - они ещё могут вернуться.
// Кто заходил на этой неделе или пропал больше чем на месяц (либо даты входа нет) - на общих правилах.
const REBUILD_SPARE_AWAY_DAYS = [7, 30];
function isRecentlyAway(p, now) {
  const last = (Number(p.lastActiveAt) || 0) * 1000; // в базе секунды
  const days = (now - last) / 86400000;
  return last > 0 && days >= REBUILD_SPARE_AWAY_DAYS[0] && days <= REBUILD_SPARE_AWAY_DAYS[1];
}
function enforceTribute(state, now = Date.now()) {
  const wkey = winterKey(now);
  if (!wkey) return false; // не зима — взыскивать нечего
  // Оброк/раид + снимок наград — строго с ПРИХОДОМ Ходоков (середина зимы), не с
  // первого дня зимы: до прихода игроки ещё добирают оброк и лезут в топ-3 (Olegka 2026-09-14).
  if (!isWalkerSiege(now)) return false;
  state.tribute = state.tribute || { cycleKey: null, paid: {}, score: {}, top3: [], top3Key: null, enforcedWinterKey: null, lastEnforced: null };
  if (state.tribute.enforcedWinterKey === wkey) return false; // уже взыскали за эту зиму
  const s = getSeasonAt(now);
  const winterStart = s.startsAt;
  const banUntil = winterStart + 2 * SEASON_LEN_SEC * 1000; // до конца следующей Весны
  // paidEnough/раид считаем по сумме «ресы + золото» (голд слит в оброк, 2026-09-15):
  // кто закрыл квоту золотом в Амулет — оброк уплачен, штраф/бан не применяем.
  const paid = combinedScoreMap(state);
  // «Корона видит всех»: как каждый клан закрыл свою часть Стены (в процентах).
  const standings = computeClanWallStandings(state, now);
  let players = [];
  try { players = db.getAllPlayers() || []; } catch { players = []; }
  const wallHeldNow = (state.wall.power || 0) >= wallNeeded(state, now); // до урона Стене: resolveSiegeAtArrival идёт позже в том же тике
  let punished = 0; let plunderedTotal = 0; let clanRaided = 0;
  // Нападение Ходоков ОТКЛЮЧЕНО (Olegka 2026-09-14): пропускаем разорение/бан —
  // сразу к снимку наград. Помечаем зиму как «взысканную», чтобы не крутить впустую.
  if (WALKERS_RAID_DISABLED) { players = []; }
  for (const p of players) {
    if (!eligibleForTribute(p, now)) continue;
    if (WALL_REBUILD && isRecentlyAway(p, now)) continue;
    const tid = String(p.id || p.telegramId);
    const paidEnough = (paid[tid] || 0) >= tributeRequiredFor(tid);
    // Доля грабежа = личный оброк + коллективный раид клана (за недобор доли Стены)
    // + бесклановость. Уплатившие личный оброк, но в плохо донатившем клане, всё
    // равно попадают под коллективный раид (меньший) — «клану не сладко».
    const frac = raidPlunderFracFor(p, paid, standings, now, wallHeldNow);
    if (!(frac > 0)) continue; // грабить нечего (frac=0 только если PAID_PLUNDER_FRAC обнулён env)
    p.resources = p.resources || {};
    let took = 0;
    for (const k of TRIBUTE_PLUNDER_RES) {
      const have = Math.max(0, Number(p.resources[k]) || 0);
      const cut = Math.floor(have * frac);
      if (cut > 0) { p.resources[k] = +(have - cut).toFixed(1); took += cut; }
    }
    if (!paidEnough) {
      p.wallTributeMarketBanUntil = banUntil; // блок рынка только личным неплательщикам
      p.wallTributeBanReason = 'unpaid_tribute';
    }
    p.wallTributePlunderedAt = now;
    p.wallTributePlunderedFrac = +frac.toFixed(3); // для клиента: насколько сильно разграбили
    try { db._writePlayer(tid); } catch { /* ignore */ }
    punished++; plunderedTotal += took;
    if (paidEnough) clanRaided++; // ограблен ТОЛЬКО из-за плохого клана
  }
  state.tribute.enforcedWinterKey = wkey;
  state.tribute.clanStandings = { rows: standings.rows, worstClanId: standings.worstClanId, at: now, winterKey: wkey };
  state.tribute.lastEnforced = { at: now, winterKey: wkey, punished, plundered: plunderedTotal, banUntil, clanRaided, worstClanId: standings.worstClanId };
  const worst = standings.worstClanId && standings.byClan[standings.worstClanId];
  console.log(`[walkers] ОБРОК/РАИД взыскан: ${punished} игроков ограблены (в т.ч. ${clanRaided} — за плохой клан), всего ${plunderedTotal}. Худший клан: ${worst ? `${worst.name} (${worst.pct}% доли Стены)` : '—'}. Рынок закрыт до ${new Date(banUntil).toISOString()}`);
  // ── Снимок наград оброка за ЭТУ зиму — ТОЛЬКО Копьё Ходока (Olegka 2026-09-24) ──
  // Топ-3 (Амулет/Посох/Факел) и «скидка на Амулет» БОЛЬШЕ НЕ актуальны — это была
  // механика первой зимы, теперь выключена. Единственная награда за Стену — Копьё
  // Ходока каждому, кто выполнил квоту своей лиги (освобождает от яиц Василиску зимой).
  // Амулет теперь достаётся ТОЛЬКО через охоту на Александрину (basiliskHunt), поэтому
  // pendingGuardId победителю оброка больше НЕ присваиваем. Награды выдадутся, когда
  // зима будет пережита (promoteGuardAfterWinter).
  const paidMap = combinedScoreMap(state); // Копьё дают за уплату оброка (ресы+голд)
  const spears = [];
  for (const pid of Object.keys(paidMap)) {
    if ((Number(paidMap[pid]) || 0) >= tributeRequiredFor(pid)) spears.push(String(pid));
  }
  state.tribute.pendingReward = {
    winterKey: wkey,
    top3: [], // топ-3 отключён (Olegka 2026-09-24)
    spears,
  };
  console.log(`[walkers] Снимок наград оброка за зиму ${wkey}: копий ${spears.length} (топ-3 отключён) — выдадутся ПОСЛЕ зимы`);
  // Амулет за оброк НЕ выдаём — только через охоту на Александрину.
  state.drakaris.pendingGuardId = null;
  state.drakaris.pendingGuardName = null;
  state.drakaris.pendingGuardWinterKey = WALL_REBUILD ? null : wkey;
  return true;
}

// ── Зима без Ходоков: Копьё за квоту сразу (Olegka 2026-10-11) ────────────────
// В отменённую зиму осады нет → штатный снимок наград (enforceTribute) не делается.
// Чтобы выполнившие квоту Стены не остались без награды, Копьё Ходока добавляется
// им в активные награды с первого тика зимы (и тем, кто доплатит квоту по ходу зимы).
// Прежние держатели Копья/Посоха/Факела сохраняются. Идемпотентно. Мутирует state.
function grantSpearsInCancelledWinter(state, now = Date.now()) {
  if (!isWalkersCancelledWinter(now)) return false;
  state.tribute = state.tribute || { cycleKey: null, paid: {}, score: {}, top3: [], top3Key: null, enforcedWinterKey: null, lastEnforced: null };
  const paidMap = combinedScoreMap(state);
  const ar = state.tribute.activeReward || { winterKey: winterKey(now), top3: [], spears: [] };
  ar.spears = Array.isArray(ar.spears) ? ar.spears : [];
  let added = 0;
  for (const pid of Object.keys(paidMap)) {
    if ((Number(paidMap[pid]) || 0) < tributeRequiredFor(pid)) continue;
    if (ar.spears.includes(String(pid))) continue;
    ar.spears.push(String(pid)); added++;
  }
  if (!added) return false;
  state.tribute.activeReward = ar;
  console.log(`[walkers] 🔱 Зима без Ходоков: Копьё Ходока выдано ${added} выполнившим квоту (всего копий ${ar.spears.length})`);
  return true;
}

// ── Разграбление при ПАДЕНИИ Стены ───────────────────────────────────────────
// Когда осада завершилась ПРОБИТИЕМ Стены (state.lastOutcome==='breached'),
// Ходоки заходят в город и забирают WALKERS_BREACH_PLUNDER_FRAC (50%) у КАЖДОГО
// игрока — и с игровых балансов (ресурсы на руках), и из банковских вкладов; ТОН
// не трогают. Идемпотентно на конкретное пробитие: маркер state.lastBreachKey
// ставится ровно в момент, когда исход стал 'breached' (в трёх точках развязки
// осады), а state.tribute.breachPlunderedKey фиксирует, что за это пробитие уже
// взыскали. Легаси-пробития (без lastBreachKey) НЕ грабятся — защита от повторного
// удара по «стейлому» lastOutcome прошлых зим.
function plunderOnBreach(state, now = Date.now()) {
  if (!WALKERS_ENABLED || WALKERS_BREACH_PLUNDER_DISABLED) return false;
  if (state.lastOutcome !== 'breached') return false;
  const bkey = state.lastBreachKey;
  if (!bkey) return false; // пробитие без маркера (старое) — не грабим
  state.tribute = state.tribute || { cycleKey: null, paid: {}, score: {}, top3: [], top3Key: null, enforcedWinterKey: null, lastEnforced: null };
  if (state.tribute.breachPlunderedKey === bkey) return false; // за это пробитие уже взыскали
  const frac = WALKERS_BREACH_PLUNDER_FRAC;
  let players = [];
  try { players = db.getAllPlayers() || []; } catch { players = []; }
  let punished = 0; let plunderedTotal = 0; let bankPlundered = 0;
  if (frac > 0) for (const p of players) {
    if (!eligibleForTribute(p, now)) continue;
    const tid = String(p.id || p.telegramId);
    let took = 0;
    // 1) Игровые балансы (ресурсы на руках), кроме ТОН.
    p.resources = p.resources || {};
    for (const k of TRIBUTE_PLUNDER_RES) {
      const have = Math.max(0, Number(p.resources[k]) || 0);
      const cut = Math.floor(have * frac);
      if (cut > 0) { p.resources[k] = +(have - cut).toFixed(1); took += cut; }
    }
    // 2) Банковские вклады, кроме ТОН-вкладов (resource==='tons').
    if (Array.isArray(p.bankDeposits)) {
      const keep = 1 - frac;
      for (const d of p.bankDeposits) {
        if (!d || d.resource === 'tons' || d.locked) continue; // ТОН в банке и копилку на землю не трогаем
        const amt = Math.max(0, Number(d.amount) || 0);
        const intr = Math.max(0, Number(d.interest) || 0);
        const cut = (amt + intr) * frac;
        if (cut > 0) {
          d.amount = +(amt * keep).toFixed(2);
          d.interest = +(intr * keep).toFixed(2);
          if (typeof d.reinvestFeeBase === 'number') d.reinvestFeeBase = +(Math.max(0, d.reinvestFeeBase) * keep).toFixed(2);
          took += cut; bankPlundered += cut;
        }
      }
    }
    // 3) Склад грабежа (lootVault), кроме ТОН (Olegka 2026-09-18): при победе Ходоков
    //    забирают долю и отсюда — «в банке и на акаунте и в складе грабежа, кроме ТОН».
    if (p.lootVault && typeof p.lootVault === 'object') {
      for (const k of TRIBUTE_PLUNDER_RES) { // gold/food/wood/ore (tons здесь не трогаем)
        const have = Math.max(0, Number(p.lootVault[k]) || 0);
        const cut = have * frac;
        if (cut > 0) { p.lootVault[k] = +(have - cut).toFixed(2); took += cut; }
      }
    }
    if (took <= 0) continue;
    p.wallBreachPlunderedAt = now;
    p.wallBreachPlunderedFrac = +frac.toFixed(3);
    try { db._writePlayer(tid); } catch { /* ignore */ }
    punished++; plunderedTotal += Math.round(took);
  }
  state.tribute.breachPlunderedKey = bkey;
  state.tribute.lastBreachPlunder = { at: now, winterKey: bkey, frac: +frac.toFixed(3), punished, plundered: plunderedTotal, bankPlundered: Math.round(bankPlundered) };
  console.log(`[walkers] 🩸 ПАДЕНИЕ Стены (${bkey}): Ходоки разграбили ${punished} игроков на ${Math.round(frac * 100)}% — всего ${plunderedTotal} (из них из банка ${Math.round(bankPlundered)}). ТОН не тронут.`);
  return true;
}

// PUBLIC: заблокирован ли Рынок неплательщику оброка прямо сейчас.
export function isMarketTributeBanned(telegramId, now = Date.now()) {
  if (!WALKERS_ENABLED || WALKERS_RAID_DISABLED) return false; // нападение убрано → баны сняты
  const p = db.getPlayer(telegramId);
  if (!p) return false;
  return !!(p.wallTributeMarketBanUntil && now < p.wallTributeMarketBanUntil);
}

// ── Тик: авто-разрешение зимней осады ────────────────────────────────────────
// Вызывается периодически из index.js. Когда зима заканчивается (или под конец
// зимы, если Стена не выстояла) — фиксируем исход один раз на зиму.
export function tickWalkers(now = Date.now()) {
  if (!WALKERS_ENABLED) return;
  try {
    const state = loadState();
    const s = getSeasonAt(now);

    // Несчастный случай на производстве (Oleg 2026-08-26): пока набор закрыт,
    // с малой вероятностью на тике происходит ЧП на стройке → набор работников
    // снова открывается на короткое окно, пока Корона добирает замену выбывшим.
    if (!state.labor) state.labor = { reopenUntil: 0, lastAccidentAt: 0, accidentCount: 0 };
    if (!WALL_LABOR_RECRUIT_OPEN_DEFAULT
        && now >= (Number(state.labor.reopenUntil) || 0)
        && Math.random() < WALL_LABOR_ACCIDENT_CHANCE) {
      state.labor.reopenUntil = now + WALL_LABOR_ACCIDENT_OPEN_MS;
      state.labor.lastAccidentAt = now;
      state.labor.accidentCount = (Number(state.labor.accidentCount) || 0) + 1;
      saveState(state);
      console.log(`[walkers] labor: несчастный случай на производстве → набор работников открыт до ${new Date(state.labor.reopenUntil).toISOString()}`);
    }

    // Годовой сброс сбора/выборов + подведение итогов выборов держателя казны.
    let electionDirty = ensureCycle(state, now);
    electionDirty = resolveElectionIfNeeded(state, now) || electionDirty;
    // Казна Амулета: наполнение + начисление банка/возврат кредитов (2026-08-31).
    electionDirty = tickTreasury(state, now) || electionDirty;
    // Оброк Стены: с началом зимней осады взыскиваем с неплательщиков (1 раз/зиму).
    electionDirty = enforceTribute(state, now) || electionDirty;
    // Зима без Ходоков (приход отменён): Копьё за квоту — сразу, без осады.
    electionDirty = grantSpearsInCancelledWinter(state, now) || electionDirty;
    // Амулет — во владение топ-1 донору уже сейчас (сбор закрыт), PvP-защита с прихода.
    electionDirty = grantAmuletEarlyIfLocked(state, now) || electionDirty;
    // Исход осады виден СРАЗУ после ночной битвы с Ходоками (приход), если Василиска
    // не выкупили; иначе исход решает «Дракарис» / конец зимы (двухфакторная осада).
    electionDirty = resolveSiegeAtArrival(state, now) || electionDirty;
    // Держатели наград топ-3: пересчёт при смене цикла или версии алгоритма
    // (самоисцеление без ожидания, пока кто-то откроет панель Стены).
    if ((state.tribute && state.tribute.top3Key) !== electionCycleKey(now)
        || (state.tribute && state.tribute.top3Algo) !== TOP3_ALGO_VERSION) {
      computeTop3(state, now); electionDirty = true;
    }
    if (electionDirty) saveState(state);

    // Зима закончилась естественным путём — подводим итог прошедшей зимы, если
    // её ещё не подвели (и не спасла Гидра).
    const key = winterKey(now);
    // Определяем ключ ТОЛЬКО что прошедшей зимы: когда сейчас не зима, смотрим на
    // предыдущий сезон-цикл.
    if (WALL_REBUILD && s.season === 'spring') {
      const wk = `w:${s.startsAt - SEASON_LEN_SEC * 1000}`;
      const pr = state.tribute && state.tribute.pendingReward;
      if (state.lastWinterKey === wk && pr && pr.winterKey === wk) { promoteGuardAfterWinter(state, wk); saveState(state); }
    }
    if (s.season !== 'winter') {
      const prevWinterStart = s.startsAt - SEASON_LEN_SEC * 1000; // если пред. сезон — зима (мы в Весне)
      const prevKey = `w:${prevWinterStart}`;
      if (s.season === 'spring' && state.lastWinterKey !== prevKey && isSkippedWinterStart(prevWinterStart)) {
        // Приход Ходоков на эту зиму был отменён: исхода нет — Стена цела, никого не грабят.
        state.lastWinterKey = prevKey;
        saveState(state);
        console.log(`[walkers] winter ${prevKey}: приход Ходоков отменён — исход не подводится`);
      } else if (s.season === 'spring' && state.lastWinterKey !== prevKey) {
        // Итог зимы: сравниваем накопленную Стену с пиковой мощью Ходоков.
        const peak = Math.round(WALKER_BASE_POWER * (1 + (state.walkerLevel || 0) * WALKER_GROWTH_PER_WINTER));
        // Двухфакторная осада (Olegka 2026-09-17: «исход зависит от Александрина»).
        // Если Амулет ВЫКУПЛЕН (рычаг force-purchased), но держатель так и НЕ призвал
        // Василиска за всю зиму — орду не остановить: Стену пробивают НЕЗАВИСИМО от
        // её мощи. Судьба города целиком на держателе Амулета. Флаг читаем из env
        // (а не из state.drakaris.purchased) — он не обнуляется ensureCycle при
        // переходе в Весну, поэтому исход надёжен на самом тике подведения итога.
        // (Если бы нажал — summonDrakaris уже подвёл итог: lastWinterKey===prevKey ⇒
        //  этот блок не выполнится.)
        const forcedPurchased = process.env.WALKERS_FORCE_PURCHASED === '1' && !WALL_REBUILD;
        const held = (forcedPurchased && !state.drakaris.summoned)
          ? false
          : ((state.wall.power || 0) >= peak);
        state.lastOutcome = held ? 'held' : 'breached';
        state.lastOutcomeAt = now;
        if (!held) {
          // Стена пробита: осада вынесла часть Стены (−50%), город «просел».
          state.wall.power = Math.round((state.wall.power || 0) * 0.5);
          state.lastBreachKey = prevKey; // метка для разграбления при падении
        }
        state.walkerLevel = (state.walkerLevel || 0) + 1;
        state.lastWinterKey = prevKey;
        // Зима пережита → выдаём «Василиск + Амулет» победителю оброка этой зимы.
        promoteGuardAfterWinter(state, prevKey);
        state.history.unshift({ at: now, outcome: state.lastOutcome, wall: state.wall.power, army: peak });
        state.history = state.history.slice(0, 20);
        saveState(state);
        console.log(`[walkers] winter resolved: ${state.lastOutcome} (wall vs army ${peak})`);
      }
    }
    // Стена пробита (в любой из точек развязки) → Ходоки грабят 50% у ВСЕХ игроков
    // (ресурсы на руках + банк, кроме ТОН). Идемпотентно на конкретное пробитие.
    if (plunderOnBreach(state, now)) saveState(state);
    void key;
  } catch (e) {
    console.error('[walkers] tick error:', e.message);
  }
}

// ── Публичные проекции для клиента ───────────────────────────────────────────
function publicDrakaris(state) {
  const d = state.drakaris;
  return {
    ownerId: d.ownerId,
    ownerName: d.ownerName,
    pool: d.pool || 0,
    goal: DRAKARIS_GOAL,
    progress: Math.min(1, (d.pool || 0) / DRAKARIS_GOAL),
    purchased: !!d.purchased,
    summoned: !!d.summoned,
    contributorsCount: Object.keys(d.contributions || {}).length,
  };
}

// Лидерборд претендентов на Амулет по СОВОКУПНОМУ вкладу (задача Олега 2026-08-31:
// «совместим количество ресурсов, вложенных в Стену, и голд за Амулет — кто больше
// закинул и туда, и туда, тот достоин Амулета Дракарис»). amount = ресы в Стену +
// голд в Амулет (та же формула, что и у наград топ-3, computeTop3 → rewardTop3[0] =
// держатель Амулета), плюс разбивка wall/gold для показа одной полосой.
function buildLeaderboard(state, limit = 10) {
  const wall = (state.tribute && state.tribute.paid) || {};
  const gold = (state.drakaris && state.drakaris.contributions) || {};
  const combined = combinedScoreMap(state);
  return Object.entries(combined)
    .filter(([, v]) => (Number(v) || 0) > 0)
    .sort((a, b) => (Number(b[1]) || 0) - (Number(a[1]) || 0))
    .slice(0, limit)
    .map(([id, amount], i) => {
      const p = db.getPlayer(id);
      return {
        rank: i + 1, id: String(id),
        name: (p && (p.name || p.username)) || `#${id}`,
        amount: Number(amount) || 0,
        wall: Number(wall[id]) || 0,
        gold: Number(gold[id]) || 0,
      };
    });
}

// Список кандидатов в держатели казны с числом голосов.
function buildCandidates(state) {
  const cands = state.drakaris.candidates || {};
  const tally = {};
  for (const cand of Object.values(state.drakaris.votes || {})) {
    if (cand) tally[cand] = (tally[cand] || 0) + 1;
  }
  return Object.entries(cands)
    .map(([id, meta]) => ({ id: String(id), name: meta.name || `#${id}`, votes: tally[id] || 0, at: meta.at || 0 }))
    .sort((a, b) => b.votes - a.votes || a.at - b.at);
}

// ── Предпросмотр исхода осады — ТОЛЬКО для владельца (Olegka 2026-09-17) ─────────
// «Открой только для меня предпросмотр того, что будет происходить в 00:00 в осаде,
// хочу убедиться, что всё правильно.» Чисто ЧИТАЮЩИЙ снимок (без saveState): момент
// прихода Ходоков, держатель Амулета, сила Стены/орды и ОБА исхода — нажмёт держатель
// «Дракарис» или нет. Зеркалит summonDrakaris (нажатие) и tickWalkers winter-end (без
// нажатия), чтобы Олег видел ровно ту же логику, что отработает в бою.
const SIEGE_PREVIEW_OWNER_ID = '<ADMIN_TG_ID>';
function buildSiegePreview(state, now = Date.now()) {
  const arriveAt = walkersArriveAt(now);
  const peak = Math.round(WALKER_BASE_POWER * (1 + (state.walkerLevel || 0) * WALKER_GROWTH_PER_WINTER));
  const wallPower = Math.round(state.wall.power || 0);
  const forcedPurchased = process.env.WALKERS_FORCE_PURCHASED === '1' && !WALL_REBUILD;
  const purchased = forcedPurchased || !!state.drakaris.purchased;
  // Держатель Амулета в осадный период (снимок на момент прихода) — только он вправе жать.
  const holder = siegeAmuletHolder(state, arriveAt || now);
  const killFrac = DRAKARIS_KILL_FRAC;
  const burned = Math.round(peak * killFrac);        // сколько орды сжигает Василиск
  const remaining = peak - burned;                    // остаток, который гасит Стена
  const pressHeld = wallPower >= remaining;           // нажал: Стена гасит остаток
  // Не нажал: форс-выкупленный Амулет ⇒ пробьют НЕЗАВИСИМО от Стены; иначе Стена сама.
  const noPressHeld = (forcedPurchased && !state.drakaris.summoned) ? false : (wallPower >= peak);
  return {
    arriveAt,
    siegeNow: isWalkerSiege(now),
    prepareLocked: isPrepareLocked(now),
    holderId: holder ? String(holder.id) : null,
    holderName: holder ? holder.name : null,
    purchased,
    forcedPurchased,
    alreadySummoned: !!state.drakaris.summoned,
    pool: Math.round(state.drakaris.pool || 0),
    goal: DRAKARIS_GOAL,
    wallPower,
    armyPeak: peak,
    hordeCount: WALKER_HORDE_COUNT,     // число самих Ходоков в орде (300000)
    drakarisKillFrac: killFrac,
    burned,
    neededWithDrakaris: remaining,
    pressOutcome: pressHeld ? 'saved' : 'breached',   // нажал «Дракарис»
    noPressOutcome: noPressHeld ? 'held' : 'breached', // не нажал (конец зимы)
    // Грабёж/раид за эту зиму уже отработал ⇒ при приходе повторно НЕ бьёт.
    raidAlreadyEnforced: !!(state.tribute && String(state.tribute.enforcedWinterKey) === String(winterKey(now))),
  };
}

export function getWalkersClientState(telegramId, now = Date.now()) {
  const state = loadState();
  // Ленивое обслуживание цикла: годовой сброс + подведение выборов летом.
  let dirty = ensureCycle(state, now);
  dirty = resolveElectionIfNeeded(state, now) || dirty;
  dirty = tickTreasury(state, now) || dirty; // казна: наполнение + начисления
  // Держатели наград топ-3 могли сместиться (или сменился цикл) — пересчитаем.
  if ((state.tribute && state.tribute.top3Key) !== electionCycleKey(now)
      || (state.tribute && state.tribute.top3Algo) !== TOP3_ALGO_VERSION) { computeTop3(state, now); dirty = true; }
  if (dirty) saveState(state);
  const s = getSeasonAt(now);
  const siege = isWalkerSiege(now);
  const army = walkerArmyPower(state, now);
  const nextWinter = (() => {
    // Сколько до ближайшей зимы (для баннера «до Ходоков осталось …»).
    let idx = s.index;
    let ms = s.endsAt - now;
    let steps = (SEASONS.indexOf('winter') - idx + 4) % 4;
    if (steps === 0) return 0; // уже зима
    return ms + (steps - 1) * SEASON_LEN_SEC * 1000;
  })();
  const myWall = (state.wall.contributions || {})[telegramId] || 0;
  const myDrakaris = (state.drakaris.contributions || {})[telegramId] || 0;
  const wallHolds = (state.wall.power || 0) >= army.peak;
  // Двухфакторная осада: сколько мощи нужно с призванным Василиском (сжигает
  // DRAKARIS_KILL_FRAC пика) и держит ли Стена в этом случае.
  const wallNeededDrakaris = Math.round(army.peak * (1 - DRAKARIS_KILL_FRAC));
  const wallHoldsWithDrakaris = (state.wall.power || 0) >= wallNeededDrakaris;

  // ── Оброк Стены (статус текущего игрока) + награды топ-3 ───────────────────
  // Оброк уплачен = ресы в Стену + золото в Амулет (Олег велел считать голд и ресы
  // вместе, 2026-09-15): держатель, платящий золотом, тоже закрывает свою квоту оброка.
  const tributePaid = combinedScoreOf(state, telegramId);
  const myLeagueIdx = (() => { try { return getPlayerLeagueIndex(String(telegramId)); } catch { return 0; } })();
  const tributeRequired = tributeRequiredForLeague(myLeagueIdx);
  const myLeagueMeta = getLeagueMeta(myLeagueIdx) || {};
  const tributeSatisfied = tributePaid >= tributeRequired;
  const meP = db.getPlayer(telegramId);
  const marketBanUntil = WALKERS_RAID_DISABLED ? null : ((meP && meP.wallTributeMarketBanUntil) || null); // нападение убрано → бан не показываем
  const marketBanned = !!(marketBanUntil && now < marketBanUntil);
  // Победители подарков МОРОЗЯТСЯ на момент конца битвы с Ходоками (Olegka 2026-09-23:
  // «там должны быть имена тех, кто выиграл эти подарки на момент, когда закончилась
  // битва»). До/во время сбора — живой лидерборд (гонка «ты сейчас #N»); ПОСЛЕ
  // отражённой зимы — снимок activeReward (те же держатели, что реально получили
  // Амулет/Посох/Факел), а не пересчёт по текущему совокупному вкладу.
  const winterResolvedHeld = (state.lastOutcome === 'held' || state.lastOutcome === 'saved_by_hydra')
    && state.lastWinterKey && state.lastWinterKey === (winterKey(now) || null);
  const frozenReward = (winterResolvedHeld && state.tribute && state.tribute.activeReward
    && Array.isArray(state.tribute.activeReward.top3) && state.tribute.activeReward.top3.length > 0
    && String(state.tribute.activeReward.winterKey) === String(state.lastWinterKey))
    ? state.tribute.activeReward : null;
  const scoreMapNow = combinedScoreMap(state);
  const top3 = frozenReward
    ? frozenReward.top3.slice().sort((a, b) => (a.rank || 0) - (b.rank || 0)).map((r) => ({
        rank: r.rank, id: String(r.id),
        name: r.name || ((db.getPlayer(r.id) || {}).name) || `#${r.id}`,
        // score в старых снимках мог не сохраниться → добираем текущий вклад (после
        // битвы сбор закрыт, значение уже равно вкладу на момент конца битвы).
        score: (typeof r.score === 'number' && r.score > 0) ? r.score : (Number(scoreMapNow[String(r.id)]) || 0),
      }))
    : currentTop3(state, now);
  const myRank = frozenReward
    ? ((frozenReward.top3.find((r) => String(r.id) === String(telegramId)) || {}).rank || 0)
    : tributeRankOf(telegramId, now);
  const rewardTop3 = top3.map((r) => ({
    rank: r.rank, id: r.id, name: r.name, score: r.score,
    reward: r.rank === 1 ? TRIBUTE_AMULET_NAME_RU : r.rank === 2 ? LEADER_STAFF_NAME_RU : ORDER_TORCH_NAME_RU,
  }));
  const strikeDay = _mskDate(now);
  // ── Стена поделена между кланами: как закрыл свою часть мой клан + рейтинг ──
  const clanStandings = computeClanWallStandings(state, now);
  const myClanId = (meP && meP.clanId) ? String(meP.clanId) : null;
  const myClanRow = myClanId ? (clanStandings.byClan[myClanId] || null) : null;
  // Для показа игроку рейтинг идёт СВЕРХУ ВНИЗ: лучший клан (закрыл больше своей
  // части Стены в %) — первым, худший — последним. Внутренняя raid-логика и
  // worstClanId считаются в computeClanWallStandings и НЕ зависят от этого порядка.
  const displayRows = clanStandings.rows.slice().sort((a, b) => (b.ratio - a.ratio) || (b.done - a.done));
  const clanRank = myClanRow ? (displayRows.findIndex((r) => r.id === myClanId) + 1) : 0;
  const myTribute = {
    required: tributeRequired,
    plunderFrac: WALL_REBUILD ? REBUILD_LOSS.fell.unpaid : TRIBUTE_PLUNDER_FRAC,
    leagueIdx: myLeagueIdx,
    leagueName: myLeagueMeta.name || null,
    leagueIcon: myLeagueMeta.icon || null,
    byLeague: tributeLeagueTable(),      // шкала «лига → оброк» для памятки
    score: combinedScoreOf(state, telegramId),
    paid: tributePaid,
    remaining: Math.max(0, tributeRequired - tributePaid),
    satisfied: tributeSatisfied,
    marketBanned,
    marketBanUntil,
    hasSpear: playerHasWalkerSpear(meP, now),
    spearName: WALKER_SPEAR_NAME_RU,
    myRank,                              // 0 | 1 | 2 | 3
    top3: rewardTop3,
    rewardNames: { r1: TRIBUTE_AMULET_NAME_RU, r2: LEADER_STAFF_NAME_RU, r3: ORDER_TORCH_NAME_RU, spear: WALKER_SPEAR_NAME_RU },
    // Посох Предводителя: доступен ли удар прямо сейчас (только у активированного
    // держателя ПОСЛЕ обороны, не у текущего лидера оброка).
    leaderStrikeReady: isWalkerLeaderStaffHolder(telegramId, now) && (meP && meP.walkerLeaderStrikeDay) !== strikeDay,
    // Заморожен ли МОЙ замок чужим Посохом.
    frozenUntil: (meP && meP.walkerFrozenUntil && now < meP.walkerFrozenUntil) ? meP.walkerFrozenUntil : null,
    // ── Стена поделена между кланами (Olegka 2026-08-26): «Корона видит всех» ──
    clanless: !myClanId,
    myClan: myClanRow ? { ...myClanRow, rank: clanRank, isWorst: myClanId === clanStandings.worstClanId, left: Math.max(0, myClanRow.required - myClanRow.done) } : null,
    // Лента клана (2026-12-04): последние ≤30 вкладов участников моего клана.
    clanFeed: myClanId ? buildClanFeed(state, myClanId) : [],
    clanStandings: displayRows.map((r, i) => ({
      rank: i + 1, id: r.id, name: r.name, pct: r.pct, done: r.done, required: r.required,
      members: r.members, isWorst: r.id === clanStandings.worstClanId,
    })),
    worstClanId: clanStandings.worstClanId,
    raid: { clanMaxExtra: CLAN_RAID_MAX_EXTRA, worstBonus: WORST_CLAN_BONUS, clanlessExtra: CLANLESS_NODONATE_EXTRA, maxTotal: MAX_TOTAL_PLUNDER },
    plunderedFrac: WALKERS_RAID_DISABLED ? null : ((meP && meP.wallTributePlunderedFrac) || null),
    breachPlunderedFrac: WALKERS_BREACH_PLUNDER_DISABLED ? null : ((meP && meP.wallBreachPlunderedFrac) || null),
  };

  // ── «Докинуть войско в бой» (Olegka 2026-09-18) ─────────────────────────────
  const reinforceWk = winterKey(now) || 'siege';
  const reinforceUsedUnits = (state.reinforce && state.reinforce.winterKey === reinforceWk
    && state.reinforce.byPlayer && state.reinforce.byPlayer[String(telegramId)] != null)
    ? Number(state.reinforce.byPlayer[String(telegramId)]) || 0 : null;
  const myTotalTroops = (() => {
    const tr = (meP && meP.troops) || {};
    return SIEGE_REINFORCE_TROOP_TYPES.reduce((s, t) => s + Math.max(0, Math.floor(Number(tr[t]) || 0)), 0);
  })();
  const rfStats = reinforceStatsFor(state, now);
  const myReinforce = {
    siegeNow: siege,
    perUnitTon: SIEGE_REINFORCE_TON_PER_UNIT,
    maxUnits: SIEGE_REINFORCE_MAX_UNITS,
    myTroops: myTotalTroops,
    used: reinforceUsedUnits != null,
    units: reinforceUsedUnits || 0,
    reward: reinforceUsedUnits != null ? +(reinforceUsedUnits * SIEGE_REINFORCE_TON_PER_UNIT).toFixed(4) : 0,
    canReinforce: siege && reinforceUsedUnits == null && myTotalTroops >= 1,
    // Агрегат по всем игрокам этой зимы (для победного поста).
    totalPlayers: rfStats.count,
    totalUnits: rfStats.units,
    totalTon: rfStats.ton,
  };
  // ── Победный пост «Люди Crownville отбили Ходоков» (Olegka 2026-09-18) ────────
  // Показываем в разделе Ходоки, когда исход этой зимы = устояли. 'held' = Стена
  // выдержала САМА (без призыва Василиска/Амулета) ⇒ «победа без Александрина».
  // winterResolvedHeld вычислен выше (для заморозки победителей подарков).
  const siegeVictory = winterResolvedHeld ? {
    won: true,
    withoutAmulet: state.lastOutcome === 'held', // Стена устояла сама, Василиска не звали
    reinforcePlayers: rfStats.count,
    reinforceUnits: rfStats.units,
    reinforceTon: rfStats.ton,
    perUnitTon: SIEGE_REINFORCE_TON_PER_UNIT,
  } : null;

  // Выборы держателя казны + Амулет/Василиск.
  const el = getElectionPhase(now);
  const siegeHolder = siegeAmuletHolder(state, now); // держатель Амулета в осадный период
  const owner = amuletOwner(state);
  const holder = effectiveGuardHolder(state, now);
  const guardOn = guardActive(state, now);
  const myId = String(telegramId);

  return {
    enabled: WALKERS_ENABLED,
    season: s.season,
    seasonRu: SEASON_RU[s.season],
    seasonEmoji: SEASON_EMOJI[s.season],
    seasonEndsAt: s.endsAt,
    seasonLenSec: SEASON_LEN_SEC,
    siege,
    msToWinter: nextWinter,
    // Момент прихода Ходоков = старт баталии (абсолютный ms). Все клиентские таймеры
    // и «одна баталия для всех» (продолжение/повтор) считаются от этой точки.
    arriveAt: walkersArriveAt(now),
    // Приход Ходоков в текущую/ближайшую зиму отменён (клиент прячет отсчёт и баннер осады).
    walkersCancelled: isSkippedWinterStart(s.startsAt + (SEASONS.indexOf('winter') - s.index) * SEASON_LEN_SEC * 1000),
    // Подготовка (Стена + выкуп Амулета) закрывается за сутки до прихода Ходоков.
    prepareLockAt: prepareLockAt(now),   // абсолютный ms момента закрытия (или null)
    prepareLocked: WALKERS_PAUSED || isPrepareLocked(now), // закрыта ли подготовка прямо сейчас
    walkersPaused: WALKERS_PAUSED, // механика Ходоков и Стены на паузе (Olegka 2026-11-09)
    wall: {
      power: state.wall.power || 0,
      rebuild: WALL_REBUILD,                        // Стена обветшала, идёт восстановление
      losses: WALL_REBUILD ? REBUILD_LOSS : null,
      myContribution: myWall,
      holds: wallHolds,                            // держит ли Стена САМА (без Амулета)
      holdsWithDrakaris: wallHoldsWithDrakaris,     // хватит ли, если призвать Василиска
      neededSolo: army.peak,                        // мощь для удержания без Амулета
      neededWithDrakaris: wallNeededDrakaris,       // мощь для удержания с Амулетом
      labor: getLaborInfo(telegramId, now), // стройка: безработные, оплата, суточный лимит
    },
    tribute: myTribute,
    reinforce: myReinforce,
    // Круглогодичная охота на Василиска Александрину (держатели/арендаторы Посоха).
    basiliskHunt: getBasiliskHuntState(telegramId, now),
    walkers: {
      level: state.walkerLevel || 0,
      current: army.current,
      peak: army.peak,
      drakarisKillFrac: DRAKARIS_KILL_FRAC,         // доля пика, которую сжигает Василиск
    },
    drakaris: {
      ...publicDrakaris(state),
      myContribution: myDrakaris,
      // ── Выборы держателя казны ─────────────────────────────────────────────
      electionPhase: el.phase,              // 'candidacy' | 'voting' | 'decided'
      candidacyEndsAt: el.candidacyEndsAt,
      votingEndsAt: el.votingEndsAt,
      candidates: buildCandidates(state),
      iAmCandidate: !!(state.drakaris.candidates || {})[myId],
      myVote: (state.drakaris.votes || {})[myId] || null,
      treasurerId: state.drakaris.treasuryGameOwned ? null : state.drakaris.treasurerId,
      treasurerName: state.drakaris.treasuryGameOwned ? null : state.drakaris.treasurerName,
      // ── Казна Амулета: держатель распоряжается (банк/кредит), не покупает ресы ─
      iAmTreasurer: isTreasuryHolder(state, telegramId),
      treasury: publicTreasury(state),
      myPendingLoans: (((state.drakaris.treasury && state.drakaris.treasury.pendingLoans) || [])
        .filter((pl) => pl && String(pl.toId) === String(telegramId))
        .map((pl) => ({ id: pl.id, amount: Math.round(Number(pl.amount) || 0), ratePerDay: pl.ratePerDay, termDays: pl.termDays, holderId: pl.holderId }))),
      // Мои активные кредиты казны (как заёмщика): сумма долга + прогресс погашения +
      // возможность досрочного возврата (Олег 2026-09-03).
      myTreasuryLoans: (((state.drakaris.treasury && state.drakaris.treasury.loans) || [])
        .filter((l) => l && !l.repaid && String(l.toId) === String(telegramId))
        .map((l) => {
          const principal = Math.round(Number(l.principal) || 0);
          const owed = Math.round(Number(l.owed) || 0);
          const repaidTotal = Math.round(Number(l.repaidTotal) || 0);
          return { id: l.id, principal, owed, repaidTotal, ratePerDay: l.ratePerDay || TREASURY_LOAN_RATE_PER_DAY };
        })),
      // ── Лидерборд вкладчиков ───────────────────────────────────────────────
      leaderboard: buildLeaderboard(state, 10),
      // ── Амулет / Василиск ──────────────────────────────────────────────────
      amuletOwnerId: owner ? owner.id : null,
      amuletOwnerName: owner ? owner.name : null,
      iAmAmuletOwner: !!owner && owner.id === myId,
      guardActive: guardOn,
      guardActiveFrom: Number(state.drakaris.guardActiveFrom) || 0, // ms — с когда PvP-защита работает
      guardActivePending: !!state.drakaris.guardHolderId && !guardOn, // владеет, но PvP ещё не включён
      guardHolderId: holder ? holder.id : null,
      guardHolderName: holder ? holder.name : null,
      guardVia: holder ? holder.via : null,       // 'owner' | 'transfer' | 'rent'
      guardRentUntil: state.drakaris.guardRentUntil || null,
      iAmGuardHolder: !!holder && holder.id === myId,
      iAmProtected: guardOn && !!holder && holder.id === myId,
      canManageGuard: guardOn && !!holder && holder.id === myId, // держатель может передать/сдать
      // Держатель Амулета в осадный период (награда за пережитую зиму ИЛИ топ-1 донор
      // текущей зимы после закрытия сбора) — только он вправе призвать Василиска.
      siegeAmuletHolderId: siegeHolder ? siegeHolder.id : null,
      siegeAmuletHolderName: siegeHolder ? siegeHolder.name : null,
      iAmSiegeAmuletHolder: !!siegeHolder && siegeHolder.id === myId,
      canSummon: !!state.drakaris.purchased && !state.drakaris.summoned && siege
        && !!siegeHolder && siegeHolder.id === myId,
    },
    lastOutcome: state.lastOutcome,
    lastOutcomeAt: state.lastOutcomeAt || null,
    siegeVictory,
    history: state.history.slice(0, 5),
    // Приватный предпросмотр исхода осады — показываем ТОЛЬКО владельцу.
    siegePreview: String(telegramId) === SIEGE_PREVIEW_OWNER_ID ? buildSiegePreview(state, now) : null,
  };
}
