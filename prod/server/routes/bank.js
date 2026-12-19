import { faucetClosed } from '../faucets.js'; // РАЗДАЧИ-1212
import { Router } from 'express';
import db from '../db.js';
import { getBankRates, createDeposit, withdrawDeposit, accrueInterest, topUpDeposit, setDepositReinvest, MAX_DEPOSITS, isBankStaffed, getBankStaff, BANK_STAFF_PER_DEPT, getBankTiers, getDeptTier, depositAllowedResources, addToLandSavings, landSavingsOf } from '../bank.js';
import {
  bankCreditState, takeBankCredit, repayBankCredit, partialRepayBankCredit, setBankCreditAutoRepay,
  privateCreditState, postPrivateOffer, cancelPrivateOffer, takePrivateCredit, repayPrivateCredit,
  partialRepayPrivateCredit, setPrivateCreditAutoRepay, claimPrivateCollateral,
  payCreditEntry, unlockCreditSlot,
} from '../credit.js';
import { assertNotDemo } from '../demo.js';
import { getSimPrice, getBinaryPrice, nudgeBinaryPressure } from '../mm-market-sim.js';

// Цена Бинарки = отдельный «от балды» фид (Olegka 2026-09-02): график и исход ставки
// считаются по НЕМУ (случайное блуждание в рамках наших цен), а не по рыночной цене.
// Фолбэк на getSimPrice, если бинарный фид ещё не готов (рестарт) — чтобы не падать.
function binaryPrice(pair) {
  const p = getBinaryPrice(pair);
  return isFinite(p) ? p : getSimPrice(pair);
}
import { ammState, payAmmEntry, ammDeposit, ammWithdraw } from '../amm.js';
import { bourseState, payBourseEntry, boursePlace, bourseCancel } from '../bourse.js';
import { getConductorState } from '../market-conductor.js';
import { creditSystem, debitSystem } from '../system-treasury.js';

const router = Router();

function getAuthTelegramId(req) {
  return req.telegramId || null;
}

// Банк закрыт, пока игрок не укомплектовал все три отдела (по 30 жителей).
// Блокируем только «входящие» действия (новый вклад / ставка / взятие кредита);
// снятие вкладов и погашение кредитов остаются доступны, чтобы не запирать деньги.
const BANK_CLOSED_MSG = `🏦 Банк закрыт. Назначьте по ${BANK_STAFF_PER_DEPT} свободных жителей в каждый отдел (Депозитный, Кредитный, Бинарка), чтобы открыть банк.`;
function bankClosedResponse(res, player) {
  return res.status(423).json({ error: BANK_CLOSED_MSG, bankClosed: true, bankStaff: getBankStaff(player) });
}

// Отдел закрыт для этой функции: не хватает сотрудников до нужного тира (10/20/30).
// Возвращаем 423 с флагом deptLocked, чтобы клиент показал подсказку про штат.
function deptLockedResponse(res, player, dept, need, message) {
  return res.status(423).json({ error: message, deptLocked: true, dept, need, bankStaff: getBankStaff(player), bankTiers: getBankTiers(player) });
}

// ─────────────────────────────────────────────────────────────
// Бинарка ОТС — мини-биржа бинарных опционов (пара GOLD/TON, ставки в GOLD)
// Владелец Олег (<ADMIN_TG_ID>), 2026-08-13. Только СТЕЙДЖ.
// Механика: игрок ставит Buy/Sell на выбранный таймфрейм (5/15/30/60 c).
// Победа = ставка возвращается + 90% сверху. Проигрыш = ставка уходит в банк игры.
// Исход решает СЕРВЕР (случайное блуждание цены), клиент только анимирует.
// На балансе всегда должно оставаться минимум RES_MIN_FLOOR голда.
// ─────────────────────────────────────────────────────────────
// Olegka 2026-08-31: убраны короткие таймфреймы 5/10 сек — при малом числе трейдеров
// цену слишком легко «поймать» в последнюю долю секунды. Минимальная ставка теперь 15 сек.
// Olegka 2026-10-06: Бинарка ВЫКЛЮЧЕНА — на все пары и на ставки в TON/CROWN.
// Новые ставки и разблокировка TON-ставок не принимаются; уже открытые ставки
// закрываются и выплачиваются как обычно (GET /binary и /binary/settle живы).
const BINARY_DISABLED = true;
const BINARY_DISABLED_MSG = '📈 Бинарка временно закрыта.';
const BINARY_DURATIONS = [15, 30, 60];
const BINARY_PAYOUT = 0.9;          // +90% к ставке при победе (пара GOLD/TON)
// Olegka 2026-08-22: чтобы стимулировать игру на РЕСУРС-парах — выплата на них
// повышена до +93%; пара gold_ton остаётся на +90%.
const BINARY_PAYOUT_RESOURCE = 0.93;
function binaryPayoutRate(pair) {
  return (pair && pair !== 'gold_ton') ? BINARY_PAYOUT_RESOURCE : BINARY_PAYOUT;
}
const BINARY_MIN_BET = 100;         // минимальная ставка, голд
const BINARY_MAX_BET = 1_000_000;   // потолок одной ставки, голд (Olegka 2026-09-04: макс 1 млн)
const BINARY_TICKS = 30;            // число ценовых шагов внутри свечи
const BINARY_FLOOR = 0;             // Olegka 2026-08-14: остаток снят, можно ставить в 0
const BINARY_MAX_CONCURRENT = 25;   // сколько ставок можно держать открытыми одновременно
// Olegka 2026-08-14 (СТЕЙДЖ-тест): дневной лимит ВЫИГРЫША. Как только чистая прибыль
// игрока за день достигает 100000 голда (или больше) — Бинарка ОТС закрывается и
// уходит на 24-часовой обратный отсчёт. Смотрим, будут ли люди вообще играть.
const BINARY_DAILY_WIN_CAP = 1_000_000;            // потолок чистого выигрыша в день, голд (Olegka voice 2026-08-24: 10M→1M «максимум на человека миллион в сутки»)
const BINARY_LOCK_MS = 24 * 60 * 60 * 1000;        // длительность блокировки после достижения потолка

// ─── Ставки в TON (Olegka voice 2026-08-24) ───────────────────────────────────
// «Вводим тоже ставки в тонн, но чтобы ставить в тонн — заплати 1 TON (разовый вход),
//  максимум выигрыша 10 TON в день».
// Модель — как у house-banked игр (server/games.js crash/mines): ставка уходит в
// казну Дома (creditSystem), выигрыш платится ИЗ казны (debitSystem). Нетто со
// временем = edge Дома (это СТОК, не эмиссия). Выплата ЖЁСТКО ограничена остатком
// казны — Бинарка в TON НИКОГДА не создаёт TON, только перераспределяет уже
// существующий SYSTEM-TON. Сплиттер/реальные кошельки не трогаются; вывод, как и
// прежде, гейтится отдельно по (tons - lockedTons) в routes/wallet.js.
const BINARY_TON_UNLOCK_FEE   = 1;      // разовая плата за доступ к ставкам в TON
const BINARY_TON_MIN_BET      = 0.1;    // мин. ставка, TON (как в games.js)
const BINARY_TON_MAX_BET      = 5;      // макс. ставка за раз, TON (как в games.js)
const BINARY_TON_PAYOUT       = 0.9;    // +90% к ставке при победе
const BINARY_TON_DAILY_WIN_CAP = 10;    // потолок ЧИСТОГО выигрыша в день, TON (Olegka 2026-09-08: 10 TON/сутки на аккаунт, ХАРД)

// Спендебельный (выводимый) TON = tons - lockedTons (как на рынке/в AMM).
function spendableTons(player) {
  const total = Math.max(0, Number(player?.tons) || 0);
  const locked = Math.max(0, Number(player?.lockedTons) || 0);
  return Math.max(0, +(total - locked).toFixed(4));
}
function systemTons() { return Math.max(0, Number(db.getPlayer('SYSTEM')?.tons) || 0); }

// ─── Динамический edge Дома: цикл «дать заработать → вернуть себе чуть больше» ───
// Olegka 2026-08-18: Дом (казна Бинарки) 3 дня в минусе. Причина — при выплате +90%
// Дом в плюсе только если игроки выигрывают <52.6% ставок, а они выигрывают ~53.8%
// (видят импульс/закрывают выигрышную свечу). Значит нужен саморегулирующийся edge.
//
// Как работает: Дом отслеживает свой баланс = выплаты − ставки (счётчик binaryFlow).
//   • Дом в МИНУСЕ  → часть выигрышей игроков превращается в проигрыш (edge тем выше,
//     чем больше минус) — Дом отыгрывается за несколько дней.
//   • Дом отбил минус И накопил буфер HOUSE_TARGET_PROFIT → edge ВЫКЛЮЧАЕТСЯ:
//     игроки снова выигрывают как обычно (фаза «дать заработать несколько дней»).
//   • Буфер медленно тает от честной игры → снова минус → цикл повторяется сам.
// Edge только УРЕЗАЕТ выигрыши (проигрыш в выигрыш никогда не превращаем).
const HOUSE_TARGET_PROFIT = 300_000; // сколько голда Дом хочет держать в плюсе (буфер)
const HOUSE_RECOVER_SPAN  = 800_000; // при таком минусе edge выходит на максимум
const HOUSE_EDGE_MAX      = 0.28;    // макс. доля выигрышей, забираемых Домом при отыгрыше
const HOUSE_EDGE_MIN      = 0.06;    // мягкий edge, пока Дом в плюсе, но ниже буфера

// ─── Edge по РАЗМЕРУ ставки (Olegka 2026-08-24: «срезай их крупные ставки в моменте,
// рисуй импульс не в их пользу на графике») ───────────────────────────────────────
// Крупная ставка = попытка «вынести Дом» одним ударом. Чем крупнее ставка, тем выше
// шанс, что импульс графика в момент закрытия уйдёт ПРОТИВ игрока (выигрыш → проигрыш).
// Мелкие ставки (ниже старта) не задеты — Бинарка для обычного игрока честная ~50/50.
const BIG_BET_EDGE_START = 1_000_000;  // ниже этой ставки размерного edge нет
const BIG_BET_EDGE_FULL  = 20_000_000; // при такой ставке размерный edge на максимуме
const BIG_BET_EDGE_MAX   = 0.45;       // макс. доля крупных выигрышей, забираемых Домом
function betSizeEdge(bet) {
  const amt = Math.max(0, Number(bet?.amount) || 0);
  if (amt <= BIG_BET_EDGE_START) return 0;
  const frac = Math.min(1, (amt - BIG_BET_EDGE_START) / (BIG_BET_EDGE_FULL - BIG_BET_EDGE_START));
  return BIG_BET_EDGE_MAX * frac; // 0 → 0.45 по мере роста ставки
}

// ─── Катировка закрытия против игрока (Olegka 2026-08-30: «делать срезы в последние
// доли секунд, чтоб катировка шла НЕ в сторону игрока») ─────────────────────────────
// В момент закрытия свечи Дом котирует цену закрытия с микро-спредом ПРОТИВ направления
// ставки: для BUY (выигрыш при exit>entry) цену закрытия чуть ЗАНИЖАЕМ, для SELL — чуть
// ЗАВЫШАЕМ. Спред двигает исход ТОЛЬКО в пользу Дома (выигрыш→проигрыш, никогда наоборот):
// «еле-выигрыш» и флэт уходят Дому, а явное движение цены игрок всё равно забирает.
// Спред растёт с размером ставки (крупняк котируется жёстче) — согласовано с betSizeEdge.
const CLOSE_SKEW_BASE = 0.0012; // 0.12% базовый спред закрытия против игрока
const CLOSE_SKEW_BIG  = 0.0060; // добавка к спреду на максимальном крупняке (до +0.6%)
function closeQuoteSkew(bet) {
  const dir = bet && bet.direction;
  if (dir !== 'buy' && dir !== 'sell') return 0;
  const big = betSizeEdge(bet) / BIG_BET_EDGE_MAX; // 0..1 по размеру ставки
  const spread = CLOSE_SKEW_BASE + CLOSE_SKEW_BIG * big;
  // BUY выигрывает при exit>entry → двигаем цену закрытия ВНИЗ; SELL — наоборот, ВВЕРХ.
  return dir === 'buy' ? -spread : spread;
}

function houseDeficit() {
  const f = db.getSetting(BINARY_FLOW_KEY) || {};
  return (Number(f.totalPayoutGold) || 0) - (Number(f.totalBetGold) || 0); // >0 = Дом в минусе
}
function houseEdgeProb() {
  const d = houseDeficit();
  if (d <= -HOUSE_TARGET_PROFIT) return 0;                        // буфер набран → честно
  if (d <= 0) {                                                   // в плюсе, но буфер не полон
    const t = (d + HOUSE_TARGET_PROFIT) / HOUSE_TARGET_PROFIT;    // 0..1
    return HOUSE_EDGE_MIN * t;                                    // мягкий подъём к буферу
  }
  const r = Math.min(1, d / HOUSE_RECOVER_SPAN);                  // в минусе → растущий edge
  return HOUSE_EDGE_MIN + (HOUSE_EDGE_MAX - HOUSE_EDGE_MIN) * r;
}
// Анти-фарм по игроку (Olegka 2026-08-23: «следи за манипуляциями, делай наоборот,
// чтобы их ставки не срабатывали»): игрок, уже много выигравший в Бинарке за день,
// встречает ПОВЫШЕННЫЙ edge — его поздние выигрыши чаще уходят Дому. Мелкие игроки
// (выигрыш → 0 от дневного потолка) почти не задеты; кит, дренящий Дом, тормозится.
function playerFarmEdge(player) {
  const accum = Math.max(0, Number(player?.binaryWinAccum) || 0);
  const frac = Math.min(1, accum / BINARY_DAILY_WIN_CAP); // 0..1 от дневного потолка
  return HOUSE_EDGE_MIN + (HOUSE_EDGE_MAX - HOUSE_EDGE_MIN) * frac; // 0.06 → 0.28 к потолку
}
// Применяем edge к УЖЕ выигрышной ставке. Забираем преимущественно «близкие»
// выигрыши (маленькое движение цены) — это незаметнее (игрок «еле выиграл») и
// совпадает с уже действующим правилом «флэт = проигрыш, edge дома».
function applyHouseEdge(player, bet) {
  if (!bet || !bet.win) return;              // проигрыш не трогаем — только урезаем выигрыши
  // Olegka 2026-08-31 «сделай её честной»: Дом больше НЕ переворачивает выигрыши в
  // проигрыши. Исход = реальная видимая цена (вход vs закрытие), WYSIWYG. Естественный
  // рейк держится за счёт выплаты 90% (мат. edge ~5% при 50/50) + мин. таймфрейм 15 сек
  // против ловли цены. Прежний динамический/анти-фарм/размерный edge отключён —
  // вернуть = убрать этот return. (Дневной win-cap/локи остаются, они не трогают исход.)
  return;
  // Итоговый edge = максимум из глобального (цикл «дать заработать → вернуть») и
  // персонального анти-фарм (кит, много выигравший за день). Персональный включаем
  // только когда игрок реально фармит (accum > 0), иначе Бинарка честная ~50/50.
  const global = houseEdgeProb();
  const farm = (Number(player?.binaryWinAccum) || 0) > 0 ? playerFarmEdge(player) : 0;
  const size = betSizeEdge(bet); // Olegka 2026-08-24: срез крупных ставок «в моменте»
  const p = Math.max(global, farm, size);
  if (p <= 0) return;
  const entry = Number(bet.entryPrice), exit = Number(bet.exitPrice);
  let weight = 1;
  if (isFinite(entry) && isFinite(exit) && entry > 0) {
    const movePct = Math.abs(exit - entry) / entry;
    weight = Math.max(0.15, Math.min(1, 1 - movePct / 0.03)); // явный большой выигрыш забираем реже
  }
  // Для КРУПНОЙ ставки стелс-скидку за большой ход цены не даём (или почти): импульс
  // должен уйти против них даже на явном движении — Дом не отдаёт крупняк.
  if (size >= p) weight = Math.max(weight, 0.85);
  if (Math.random() < p * weight) {
    bet.win = false;
    bet.houseEdge = true;
  }
}

// Edge Дома для TON-ставок. У TON нет золотого flow-счётчика/размерного edge, поэтому
// держим здоровый базовый edge (Дом в плюсе) + анти-фарм: чем ближе игрок к дневному
// потолку выигрыша, тем чаще поздние выигрыши уходят Дому. Только УРЕЗАЕТ выигрыши.
function applyHouseEdgeTon(player, bet) {
  if (!bet || !bet.win) return;
  // Olegka 2026-08-31 «сделай её честной»: TON-ставки тоже честные — Дом не переворачивает
  // выигрыши. Выплата клампится остатком казны (Дом не эмитит TON), этого достаточно.
  return;
  // eslint-disable-next-line no-unreachable
  const accum = Math.max(0, Number(player?.binaryTonWinAccum) || 0);
  const frac = Math.min(1, accum / BINARY_TON_DAILY_WIN_CAP); // 0..1 к дневному потолку
  const p = 0.10 + 0.25 * frac; // базовый edge 10% → до 35% у потолка
  const entry = Number(bet.entryPrice), exit = Number(bet.exitPrice);
  let weight = 1;
  if (isFinite(entry) && isFinite(exit) && entry > 0) {
    const movePct = Math.abs(exit - entry) / entry;
    weight = Math.max(0.25, Math.min(1, 1 - movePct / 0.03)); // явный крупный ход забираем реже
  }
  if (Math.random() < p * weight) { bet.win = false; bet.houseEdge = true; }
}

// ── Обнуление дневных счётчиков Бинарки в 00:00 по МСК (Olegka 2026-08-26) ─────
// Раньше потолок выигрыша запирал Бинарку на «плавающие» 24 часа от момента, когда
// он был достигнут. Теперь дневной счётчик выигрыша обнуляется РОВНО в полночь МСК —
// как суточный лимит найма людей на стройку Стены (walkers.js wallLaborDay).
function _mskDateBank(nowMs = Date.now()) {
  return new Date(nowMs).toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' });
}
// Время ближайшей полуночи МСК (в ms) — до неё держится блокировка после потолка.
function _nextMskMidnightMs(nowMs = Date.now()) {
  const MSK_OFFSET = 3 * 3600 * 1000; // МСК = UTC+3, без переходов
  const mmk = new Date(nowMs + MSK_OFFSET);
  const nextMskMidnightUtc = Date.UTC(mmk.getUTCFullYear(), mmk.getUTCMonth(), mmk.getUTCDate() + 1, 0, 0, 0);
  return nextMskMidnightUtc - MSK_OFFSET;
}
// Сдвиг «дня Бинарки»: при наступлении новых суток МСК обнуляем накопленный дневной
// выигрыш (gold и TON) и снимаем истёкшие блокировки. Идемпотентно в течение суток.
function rollBinaryDay(player, nowMs = Date.now()) {
  const today = _mskDateBank(nowMs);
  if (player.binaryWinDay === today) return false;
  player.binaryWinDay = today;
  player.binaryWinAccum = 0;
  player.binaryTonWinAccum = 0;
  player.binaryLockUntil = 0;      // блокировка ставилась до полуночи МСК — она уже истекла
  player.binaryTonLockUntil = 0;
  return true;
}

// Накопить чистую TON-прибыль дня и запереть TON-ставки до полуночи МСК при достижении
// потолка. Возвращает время окончания блокировки (0 — не заперта). Блокирует ТОЛЬКО
// ставки в TON; ставки в голд не трогаем.
function checkBinaryTonLock(player, nowMs) {
  rollBinaryDay(player, nowMs); // новые сутки МСК → счётчик обнулён, блокировка снята
  const accum = Math.max(0, Number(player.binaryTonWinAccum) || 0);
  const locked = player.binaryTonLockUntil && nowMs < player.binaryTonLockUntil;
  if (accum >= BINARY_TON_DAILY_WIN_CAP && !locked) {
    player.binaryTonLockUntil = _nextMskMidnightMs(nowMs); // до полуночи МСК
    player.binaryTonWinAccum = 0;
  }
  return (player.binaryTonLockUntil && nowMs < player.binaryTonLockUntil) ? player.binaryTonLockUntil : 0;
}

// ─── Счётчик ввода/вывода средств Бинарки (виден только владельцу в админке Crownville) ───
// ввод (in)  = всё золото, поставленное игроками в Бинарке;
// вывод (out) = всё золото, выплаченное победителям (ставка + 90%).
// net = in − out (сколько золото Бинарка забрала/отдала экономике).
const BINARY_FLOW_KEY = 'binaryFlow';
// Дата открытия Бинарки в проде — точка отсчёта «всей истории» (Olegka 2026-08-14).
const BINARY_FLOW_OPEN_MS = Date.parse('2026-08-14T00:00:00Z');
function bumpBinaryFlow({ betGold = 0, payoutGold = 0, win = false } = {}) {
  const cur = db.getSetting(BINARY_FLOW_KEY) || {
    totalBetGold: 0, totalPayoutGold: 0, betCount: 0, winCount: 0, updatedAt: 0,
  };
  // startedAt копится всю жизнь счётчика — начало отслеживания (открытие Бинарки).
  if (!cur.startedAt) cur.startedAt = BINARY_FLOW_OPEN_MS;
  if (betGold > 0) { cur.totalBetGold += betGold; cur.betCount += 1; }
  if (payoutGold > 0) { cur.totalPayoutGold += payoutGold; }
  if (win) { cur.winCount += 1; }
  cur.updatedAt = Date.now();
  db.setSetting(BINARY_FLOW_KEY, cur);
}

// Накопить чистую прибыль дня и, если достигнут потолок, запереть Бинарку на 24 часа.
// Возвращает время окончания блокировки (0 — не заперта).
function checkBinaryLock(player, nowMs) {
  rollBinaryDay(player, nowMs); // новые сутки МСК → счётчик обнулён, блокировка снята
  const accum = Math.max(0, Number(player.binaryWinAccum) || 0);
  const locked = player.binaryLockUntil && nowMs < player.binaryLockUntil;
  if (accum >= BINARY_DAILY_WIN_CAP && !locked) {
    player.binaryLockUntil = _nextMskMidnightMs(nowMs); // окно закрыто до полуночи МСК
    player.binaryWinAccum = 0; // копим заново после обнуления в 00:00 МСК
  }
  return (player.binaryLockUntil && nowMs < player.binaryLockUntil) ? player.binaryLockUntil : 0;
}

function genBinaryOutcome(direction) {
  // ЗАПАСНОЙ исход (используется ТОЛЬКО если игрок закрыл приложение и клиент не
  // прислал реальную цену закрытия). Симметричное блуждание ~50/50.
  const deltas = [];
  let net = 0;
  for (let i = 0; i < BINARY_TICKS; i++) {
    const s = (Math.random() - 0.5) * 0.03; // ±1.5% за шаг
    deltas.push(+s.toFixed(5));
    net += s;
  }
  if (Math.abs(net) < 0.003) {
    const bump = (net >= 0 ? 1 : -1) * 0.005;
    deltas[BINARY_TICKS - 1] = +(deltas[BINARY_TICKS - 1] + bump).toFixed(5);
    net += bump;
  }
  const up = net > 0;
  const win = direction === 'buy' ? up : !up;
  return { deltas, win, net: +net.toFixed(5) };
}

// ЕДИНОЕ ПРАВИЛО ИСХОДА (одинаково на всех таймфреймах/свечах):
//   BUY  (ставка вверх): цена ВЫШЕ входа  → выигрыш, НИЖЕ → проигрыш.
//   SELL (ставка вниз):  цена НИЖЕ входа  → выигрыш, ВЫШЕ → проигрыш.
//   ЦЕНА ВЕРНУЛАСЬ РОВНО НА ОТМЕТКУ ВХОДА (откат, exit === entry) → НИЧЬЯ (push):
//     ставка возвращается игроку целиком, ни минуса, ни плюса.
// Olegka/жалоба Дмитрия 2026-08-31 «как может быть минус на моей же отметке, если это
// откат?»: раньше флэт (exit === entry) списывался как проигрыш «edge дома» — это
// противоречило честной Бинарке (WYSIWYG). Возврат на отметку входа = деньги назад.
// Исход считается по РЕАЛЬНОЙ видимой цене графика (вход vs закрытие), поэтому
// «что видишь — то и получаешь» совпадает всегда.
// Возвращает: null (цены неизвестны) | 'push' (откат на отметку) | true (win) | false (lose).
function outcomeFromPrices(direction, entry, exit) {
  if (!isFinite(entry) || !isFinite(exit)) return null;
  if (exit === entry) return 'push'; // откат ровно на отметку входа = ничья, возврат ставки
  const up = exit > entry;
  return direction === 'buy' ? up : !up;
}

// АНТИ-МАНИПУЛЯЦИЯ (Olegka 2026-08-23): исход считаем по АВТОРИТЕТНОЙ серверной цене
// пары (тот же MM-фид, что рисует график Бинарки), а НЕ по цене, которую прислал
// клиент. Так подделка/манипуляция цены («в моменте просадить/пампить пару, чтобы
// ставка сработала») больше не проходит — сервер знает цену сам, клиент на неё не
// влияет. Возвращает {win, exitPrice} по живой серверной цене, либо null если пара
// не симулируется / состояние не готово (тогда падаем на клиентский фолбэк).
function serverOutcome(bet, priceNow) {
  const raw = isFinite(priceNow) ? priceNow : binaryPrice(bet && bet.pair ? bet.pair : 'gold_ton');
  const entry = Number(bet && bet.entryPrice);
  if (!isFinite(raw) || !isFinite(entry)) return null;
  // Olegka 2026-08-31: катировка ЧЕСТНАЯ. Спред-срез закрытия против игрока (closeQuoteSkew,
  // деплой 2026-08-30) ОТКАЧЕН — исход считается по реальной видимой цене закрытия без сдвига.
  const srv = raw;
  const r = outcomeFromPrices(bet.direction, entry, srv);
  if (r === null) return null;
  if (r === 'push') return { win: false, push: true, exitPrice: srv }; // откат на отметку = возврат
  return { win: r, push: false, exitPrice: srv };
}

// Ставки теперь хранятся МАССИВОМ (player.binaryBets) — можно держать несколько
// открытых одновременно. Старое поле player.binaryBet (одиночное) мигрируем.
function getBinaryBets(player) {
  if (Array.isArray(player.binaryBets)) return player.binaryBets;
  const arr = [];
  if (player.binaryBet && !player.binaryBet.settled) arr.push(player.binaryBet);
  player.binaryBets = arr;
  player.binaryBet = null;
  return arr;
}

function recordBinaryRecent(player, bet) {
  const rec = Array.isArray(player.binaryRecent) ? player.binaryRecent : [];
  rec.push(binaryPublicBet(bet));
  while (rec.length > 20) rec.shift();
  player.binaryRecent = rec;

  // Полная история ставок игрока (Olegka 2026-08-21): отдельный раздел «История
  // ставок», открывается при 30 сотрудниках отдела «Бинарка». Храним до 200 записей.
  const hist = Array.isArray(player.binaryHistory) ? player.binaryHistory : [];
  hist.push({
    id: bet.id,
    direction: bet.direction,
    amount: bet.amount,
    currency: bet.currency || 'gold',
    durationSec: bet.durationSec,
    pair: bet.pair || 'gold_ton',
    win: !!bet.win,
    push: !!bet.push,
    payout: bet.payout || 0,
    profit: bet.push ? 0 : (bet.win ? Math.max(0, (bet.payout || 0) - bet.amount) : -bet.amount),
    placedAt: bet.placedAt,
    settledAt: Math.floor(Date.now() / 1000),
  });
  while (hist.length > 200) hist.shift();
  player.binaryHistory = hist;
}

function payoutBinaryBet(player, bet) {
  rollBinaryDay(player); // при переходе через полночь МСК копим дневной выигрыш заново
  // ── Ветка TON-ставок ──────────────────────────────────────────────────────
  // Выигрыш платится ИЗ казны Дома и жёстко ограничен её остатком: Бинарка в TON
  // не эмитит TON, только перераспределяет уже собранные ставки (сток = edge Дома).
  if (bet.currency === 'ton') {
    applyHouseEdgeTon(player, bet);
    let payout = 0;
    // НИЧЬЯ (откат ровно на отметку входа): возвращаем ставку игроку из казны Дома
    // (при постановке она туда и ушла — creditSystem binary_ton_bet). Ни минуса, ни плюса.
    if (bet.push) {
      const refund = +Math.min(bet.amount, systemTons()).toFixed(4);
      if (refund > 0) {
        debitSystem({ tons: refund, source: 'binary_ton_push' });
        player.tons = +(((Number(player.tons) || 0) + refund)).toFixed(4);
      }
      bet.settled = true;
      bet.payout = refund; // возврат ставки, прибыль = 0
      return bet;
    }
    if (bet.win) {
      // ХАРД-КАП дневной прибыли (Olegka 2026-09-08): профит сверх дневного потолка
      // НЕ выплачивается — даже если пачка коррелированных ставок закрылась в плюс.
      // Раньше лимит проверялся только ПОСЛЕ закрытия, поэтому 25 одновременных
      // ставок обходили его и снимали ~100 TON за одну свечу.
      const tonAccum = Math.max(0, Number(player.binaryTonWinAccum) || 0);
      const room = Math.max(0, +(BINARY_TON_DAILY_WIN_CAP - tonAccum).toFixed(4));
      const allowedProfit = Math.min(+(bet.amount * BINARY_TON_PAYOUT).toFixed(4), room);
      const gross = +(bet.amount + allowedProfit).toFixed(4);
      // Клэмп по остатку казны: Дом никогда не платит больше, чем в ней лежит.
      payout = +Math.min(gross, systemTons()).toFixed(4);
      if (payout > 0) {
        debitSystem({ tons: payout, source: 'binary_ton_win' });
        player.tons = +(((Number(player.tons) || 0) + payout)).toFixed(4);
        const profit = Math.max(0, +(payout - bet.amount).toFixed(4));
        player.binaryTonWinAccum = Math.max(0, Number(player.binaryTonWinAccum) || 0) + profit;
      }
      if (payout < gross) console.log(`[binary] TON payout clamped by treasury: ${payout}/${gross}`);
    }
    bet.settled = true;
    bet.payout = payout;
    return bet;
  }
  // Динамический edge Дома: если Дом в минусе — часть выигрышей уходит в проигрыш,
  // пока Дом не отобьётся и не наберёт буфер (см. applyHouseEdge выше).
  applyHouseEdge(player, bet);
  let payout = 0;
  // НИЧЬЯ (откат ровно на отметку входа): возвращаем поставленное золото целиком.
  // Ставка при постановке была списана с баланса — возврат делает игрока «в ноль».
  if (bet.push) {
    payout = bet.amount;
    const pr = { ...(player.resources || {}) };
    pr.gold = +(((pr.gold || 0) + payout)).toFixed(1);
    player.resources = pr;
    bumpBinaryFlow({ payoutGold: payout }); // вернули ставку — учитываем как отток (не win)
    bet.settled = true;
    bet.payout = payout; // возврат ставки, прибыль = 0
    return bet;
  }
  if (bet.win) {
    // ХАРД-КАП дневной прибыли (Olegka 2026-09-08): профит сверх дневного потолка
    // НЕ выплачивается (тот же обход пачкой одновременных ставок, что и на TON).
    const goldAccum = Math.max(0, Number(player.binaryWinAccum) || 0);
    const room = Math.max(0, BINARY_DAILY_WIN_CAP - goldAccum);
    const allowedProfit = Math.min(Math.round(bet.amount * binaryPayoutRate(bet.pair)), Math.floor(room));
    payout = bet.amount + allowedProfit;
    const pr = { ...(player.resources || {}) };
    pr.gold = +(((pr.gold || 0) + payout)).toFixed(1);
    player.resources = pr;
    // Копим ЧИСТУЮ прибыль дня (выплата минус ставка) для дневного лимита выигрыша.
    const profit = Math.max(0, payout - bet.amount);
    player.binaryWinAccum = Math.max(0, Number(player.binaryWinAccum) || 0) + profit;
    // Учёт вывода средств (выплата победителю) в глобальном счётчике для админки.
    bumpBinaryFlow({ payoutGold: payout, win: true });
  }
  bet.settled = true;
  bet.payout = payout;
  return bet;
}

// Закрыть ВСЕ ставки, у которых уже вышел срок; выплатить и убрать из активных.
function settleBinaryDue(player, tid, nowMs) {
  const arr = getBinaryBets(player);
  const remain = [];
  const settled = [];
  for (const b of arr) {
    if (!b.settled && nowMs >= b.settleAt) {
      // Исход по авторитетной серверной цене (клиент мог не прислать exitPrice —
      // раньше тут был чистый фолбэк-рандом genBinaryOutcome). Так авто-закрытие
      // и явный /settle дают ОДИН и тот же, неманипулируемый результат.
      const srvOut = serverOutcome(b);
      if (srvOut) { b.win = !!srvOut.win; b.push = !!srvOut.push; b.exitPrice = srvOut.exitPrice; }
      payoutBinaryBet(player, b);
      recordBinaryRecent(player, b);
      settled.push(b);
      console.log(`[binary] ${tid} settle ${b.id}: ${b.win ? 'WIN' : 'LOSE'} bet=${b.amount} payout=${b.payout}`);
    } else if (!b.settled) {
      remain.push(b);
    }
  }
  player.binaryBets = remain;
  if (settled.length) {
    checkBinaryLock(player, nowMs);
    checkBinaryTonLock(player, nowMs);
    db.updatePlayer(tid, {
      resources: player.resources, tons: player.tons, binaryBets: remain,
      binaryRecent: player.binaryRecent, binaryHistory: player.binaryHistory,
      binaryWinDay: player.binaryWinDay || null,
      binaryWinAccum: player.binaryWinAccum, binaryLockUntil: player.binaryLockUntil || 0,
      binaryTonWinAccum: player.binaryTonWinAccum || 0, binaryTonLockUntil: player.binaryTonLockUntil || 0,
    });
  }
  return settled;
}

function binaryPublicBet(bet) {
  if (!bet) return null;
  return {
    id: bet.id,
    direction: bet.direction,
    amount: bet.amount,
    currency: bet.currency || 'gold',
    durationSec: bet.durationSec,
    deltas: bet.deltas,
    placedAt: bet.placedAt,
    settleAt: bet.settleAt,
    settled: !!bet.settled,
    // win/push/payout раскрываем только для уже закрытой ставки
    win: bet.settled ? bet.win : undefined,
    push: bet.settled ? !!bet.push : undefined, // откат на отметку входа = возврат ставки
    payout: bet.settled ? (bet.payout || 0) : undefined,
  };
}

router.get('/binary', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  const now = Date.now();
  settleBinaryDue(player, tid, now);
  if (rollBinaryDay(player, now)) { // новые сутки МСК без закрытых ставок → всё равно обнуляем счётчик
    db.updatePlayer(tid, {
      binaryWinDay: player.binaryWinDay || null,
      binaryWinAccum: 0, binaryLockUntil: 0, binaryTonWinAccum: 0, binaryTonLockUntil: 0,
    });
  }
  const lockedUntil = (player.binaryLockUntil && now < player.binaryLockUntil) ? player.binaryLockUntil : 0;
  // Тир отдела «Бинарка» (Olegka 2026-08-21): 10 — только пара GOLD/TON,
  // 20 — все пары, 30 — +история ставок.
  const binaryTier = getDeptTier(player, 'binary');
  const tonLockedUntil = (player.binaryTonLockUntil && now < player.binaryTonLockUntil) ? player.binaryTonLockUntil : 0;
  res.json({
    config: {
      disabled: BINARY_DISABLED,
      durations: BINARY_DURATIONS, payout: BINARY_PAYOUT, payoutResource: BINARY_PAYOUT_RESOURCE, minBet: BINARY_MIN_BET, maxBet: BINARY_MAX_BET,
      floor: BINARY_FLOOR, maxConcurrent: BINARY_MAX_CONCURRENT, dailyWinCap: BINARY_DAILY_WIN_CAP,
      tier: binaryTier, pairsUnlocked: binaryTier >= 2, historyUnlocked: binaryTier >= 3,
      // Ставки в TON (Olegka 2026-08-24)
      tonUnlockFee: BINARY_TON_UNLOCK_FEE, tonMinBet: BINARY_TON_MIN_BET, tonMaxBet: BINARY_TON_MAX_BET,
      tonPayout: BINARY_TON_PAYOUT, tonDailyWinCap: BINARY_TON_DAILY_WIN_CAP,
      tonDisabled: BINARY_TON_OFF,
    },
    gold: Math.floor(player.resources?.gold || 0),
    tons: spendableTons(player),
    tonUnlocked: !!player.binaryTonUnlocked,
    tonLockedUntil,
    tonDayWin: +(Math.max(0, Number(player.binaryTonWinAccum) || 0)).toFixed(4),
    bets: getBinaryBets(player).map(binaryPublicBet),
    lockedUntil,
    dayWin: Math.floor(Math.max(0, Number(player.binaryWinAccum) || 0)),
    serverTime: Math.floor(now / 1000),
  });
});

// История ставок игрока — открывается при 30 сотрудниках отдела «Бинарка».
router.get('/binary/history', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  if (getDeptTier(player, 'binary') < 3) {
    return deptLockedResponse(res, player, 'binary', 30, '📜 История ставок открывается при 30 сотрудниках отдела «Бинарка».');
  }
  const hist = Array.isArray(player.binaryHistory) ? player.binaryHistory : [];
  res.json({ ok: true, history: hist.slice().reverse() });
});

// Разовая разблокировка ставок в TON за 1 TON (Olegka 2026-08-24). Плата уходит в
// казну Дома (не на реальные кошельки — это внутриигровой спенд, как вход в AMM).
// Олег 09.12 (релиз К1.0): бинарка только на голду — ставки на TON/GRAM убраны (включить обратно: BINARY_TON_ENABLED=1).
// Уже открытые TON-ставки доигрываются и рассчитываются как обычно (settleBinaryDue не трогаем).
const BINARY_TON_OFF = process.env.BINARY_TON_ENABLED !== '1';
const BINARY_TON_OFF_MSG = 'Ставки в GRAM отключены — бинарка теперь только на голду.';

router.post('/binary/ton/unlock', (req, res) => {
  if (BINARY_TON_OFF) return res.status(403).json({ error: BINARY_TON_OFF_MSG, tonDisabled: true });
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (BINARY_DISABLED) return res.status(403).json({ error: BINARY_DISABLED_MSG, binaryDisabled: true });
  const player = db.getOrCreatePlayer(tid);
  if (getDeptTier(player, 'binary') < 1) return deptLockedResponse(res, player, 'binary', 10, '📈 Бинарка закрыта. Назначьте минимум 10 жителей в отдел «Бинарка».');
  if (player.binaryTonUnlocked) {
    return res.json({ ok: true, tonUnlocked: true, tons: spendableTons(player) });
  }
  if (spendableTons(player) < BINARY_TON_UNLOCK_FEE) {
    return res.status(400).json({ error: `Нужно ${BINARY_TON_UNLOCK_FEE} GRAM для разблокировки ставок в GRAM` });
  }
  player.tons = +(((Number(player.tons) || 0) - BINARY_TON_UNLOCK_FEE)).toFixed(4);
  creditSystem({ tons: BINARY_TON_UNLOCK_FEE, source: 'binary_ton_unlock' });
  player.binaryTonUnlocked = true;
  db.updatePlayer(tid, { tons: player.tons, binaryTonUnlocked: true });
  console.log(`[binary] ${tid} unlocked TON betting (-${BINARY_TON_UNLOCK_FEE} TON)`);
  return res.json({ ok: true, tonUnlocked: true, tons: spendableTons(player) });
});

router.post('/binary/place', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const { direction, durationSec, amount } = req.body || {};
  // Валюта ставки: 'gold' (по умолчанию) или 'ton' (Olegka 2026-08-24).
  const currency = req.body?.currency === 'ton' ? 'ton' : 'gold';
  // Пара, на которой играют (gold_ton / wood_gold / food_gold / ore_gold …).
  // Влияет только на ставку выплаты (ресурс-пары +93%, gold_ton +90%).
  // TON-ставки играются только по паре GOLD/TON.
  const pair = currency === 'ton' ? 'gold_ton' : ((typeof req.body?.pair === 'string') ? req.body.pair : 'gold_ton');
  const dir = direction === 'sell' ? 'sell' : (direction === 'buy' ? 'buy' : null);
  const dur = +durationSec;
  if (!dir) return res.status(400).json({ error: 'direction must be buy|sell' });
  if (!BINARY_DURATIONS.includes(dur)) return res.status(400).json({ error: 'invalid durationSec' });

  if (BINARY_DISABLED) return res.status(403).json({ error: BINARY_DISABLED_MSG, binaryDisabled: true });
  const player = db.getOrCreatePlayer(tid);
  if (getDeptTier(player, 'binary') < 1) return deptLockedResponse(res, player, 'binary', 10, '📈 Бинарка закрыта. Назначьте минимум 10 жителей в отдел «Бинарка».');
  const now = Date.now();

  // Закрыть все ставки, у которых уже вышел срок (не мешают новой).
  settleBinaryDue(player, tid, now);

  const active = getBinaryBets(player);
  if (active.length >= BINARY_MAX_CONCURRENT) {
    return res.status(409).json({ error: `Слишком много открытых ставок (макс ${BINARY_MAX_CONCURRENT})` });
  }

  // ── Ставка в TON ────────────────────────────────────────────────────────────
  if (currency === 'ton' && BINARY_TON_OFF) return res.status(403).json({ error: BINARY_TON_OFF_MSG, tonDisabled: true });
  if (currency === 'ton') {
    if (!player.binaryTonUnlocked) {
      return res.status(423).json({ error: `Ставки в GRAM закрыты. Разблокируйте их за ${BINARY_TON_UNLOCK_FEE} GRAM.`, tonLocked: true, needUnlock: true });
    }
    if (player.binaryTonLockUntil && now < player.binaryTonLockUntil) {
      return res.status(423).json({ error: `Дневной лимит выигрыша (${BINARY_TON_DAILY_WIN_CAP} GRAM) достигнут. Ставки в GRAM закрыты до полуночи (00:00 МСК).`, tonLockedUntil: player.binaryTonLockUntil });
    }
    const betTon = +(+amount).toFixed(4);
    if (!(betTon >= BINARY_TON_MIN_BET)) return res.status(400).json({ error: `Минимальная ставка ${BINARY_TON_MIN_BET} GRAM` });
    if (betTon > BINARY_TON_MAX_BET) return res.status(400).json({ error: `Максимальная ставка ${BINARY_TON_MAX_BET} GRAM` });
    if (spendableTons(player) < betTon) return res.status(400).json({ error: 'Недостаточно GRAM на балансе' });

    // ХАРД-ЛИМИТ дневного выигрыша (Olegka 2026-09-08): нельзя ДЕРЖАТЬ открытыми
    // ставки, чей суммарный потенциальный профит (уже накопленное за сутки + потенциал
    // всех открытых TON-ставок + эта) превышает дневной потолок. Иначе пачка
    // одновременных ставок обходила лимит (клали 25×5 TON до первого закрытия и
    // снимали ~100 TON за одну коррелированную свечу). Считаем ДО списания ставки.
    {
      const tonAccum = Math.max(0, Number(player.binaryTonWinAccum) || 0);
      const openTonProfit = active.reduce((s, b) => s + (b && b.currency === 'ton' ? (Number(b.amount) || 0) * BINARY_TON_PAYOUT : 0), 0);
      const newProfit = betTon * BINARY_TON_PAYOUT;
      if (tonAccum + openTonProfit + newProfit > BINARY_TON_DAILY_WIN_CAP + 1e-9) {
        return res.status(423).json({
          error: `Дневной лимит выигрыша ${BINARY_TON_DAILY_WIN_CAP} GRAM: слишком много открытых ставок. Дождитесь закрытия текущих.`,
          tonDailyCapGuard: true,
          tonDayWin: +tonAccum.toFixed(4),
          tonDailyWinCap: BINARY_TON_DAILY_WIN_CAP,
        });
      }
    }

    // Списываем ставку в казну Дома (в риске). Выигрыш платится из этой же казны.
    player.tons = +(((Number(player.tons) || 0) - betTon)).toFixed(4);
    creditSystem({ tons: betTon, source: 'binary_ton_bet' });

    const srvEntryT = binaryPrice(pair);
    const clientEntryT = Number(req.body?.entryPrice);
    const entryPriceT = isFinite(srvEntryT) ? srvEntryT : (isFinite(clientEntryT) ? clientEntryT : NaN);
    const outcomeT = genBinaryOutcome(dir);
    const betObjT = {
      id: `bo_${now}_${Math.floor(Math.random() * 1e6)}`,
      direction: dir, pair, currency: 'ton', amount: betTon, durationSec: dur,
      deltas: outcomeT.deltas, win: outcomeT.win,
      entryPrice: isFinite(entryPriceT) ? entryPriceT : null,
      placedAt: now, settleAt: now + dur * 1000, settled: false, payout: 0,
    };
    active.push(betObjT);
    player.binaryBets = active;
    player.binaryBetCount = (Number(player.binaryBetCount) || 0) + 1;
    db.updatePlayer(tid, { tons: player.tons, binaryBets: active, binaryBetCount: player.binaryBetCount });
    // Разворот графика ПРОТИВ ставки толпы (Olegka 2026-09-20): ставка вверх → график вниз.
    try { nudgeBinaryPressure(pair, dir, Math.sqrt(betTon / BINARY_TON_MIN_BET)); } catch (_) { /* некритично */ }
    console.log(`[binary] ${tid} place ${dir} ${betTon} TON ${dur}s (active=${active.length})`);
    return res.json({ success: true, tons: spendableTons(player), bet: binaryPublicBet(betObjT) });
  }

  const bet = Math.floor(+amount);
  if (!(bet >= BINARY_MIN_BET)) return res.status(400).json({ error: `Минимальная ставка ${BINARY_MIN_BET} голд` });
  if (bet > BINARY_MAX_BET) return res.status(400).json({ error: `Максимальная ставка ${BINARY_MAX_BET} голд` });

  // Дневной лимит выигрыша достигнут → Бинарка заперта на 24 часа, новые ставки нельзя.
  if (player.binaryLockUntil && now < player.binaryLockUntil) {
    return res.status(423).json({
      error: `Дневной лимит выигрыша (${BINARY_DAILY_WIN_CAP.toLocaleString('ru-RU')} голд) достигнут. Бинарка ОТС закрыта до полуночи (00:00 МСК).`,
      lockedUntil: player.binaryLockUntil,
    });
  }

  // gold уже за вычетом ранее списанных активных ставок → floor учитывает весь риск.
  const gold = Math.floor(player.resources?.gold || 0);
  if (gold - bet < BINARY_FLOOR) {
    return res.status(400).json({ error: `Нужно оставить минимум ${BINARY_FLOOR} голд на балансе`, floor: BINARY_FLOOR });
  }

  // ХАРД-ЛИМИТ дневного выигрыша по голду (Olegka 2026-09-08): не даём держать
  // открытыми ставки, чей суммарный потенциальный профит (накоплено + открытые + эта)
  // выше дневного потолка — та же защита от обхода лимита пачкой, что и на TON.
  {
    const goldAccum = Math.max(0, Number(player.binaryWinAccum) || 0);
    const openGoldProfit = active.reduce((s, b) => s + (b && b.currency !== 'ton' ? (Number(b.amount) || 0) * binaryPayoutRate(b.pair) : 0), 0);
    const newGoldProfit = bet * binaryPayoutRate(pair);
    if (goldAccum + openGoldProfit + newGoldProfit > BINARY_DAILY_WIN_CAP + 1) {
      return res.status(423).json({
        error: `Дневной лимит выигрыша (${BINARY_DAILY_WIN_CAP.toLocaleString('ru-RU')} голд) достигнут: слишком много открытых ставок. Дождитесь закрытия текущих.`,
        dailyCapGuard: true,
        dayWin: Math.floor(goldAccum),
        dailyWinCap: BINARY_DAILY_WIN_CAP,
      });
    }
  }

  // Списываем ставку сразу (в риске).
  const pr = { ...(player.resources || {}) };
  pr.gold = +(((pr.gold || 0) - bet)).toFixed(1);
  player.resources = pr;

  // Учёт ввода средств (поставленное золото) в глобальном счётчике для админки.
  bumpBinaryFlow({ betGold: bet });

  // entryPrice — АВТОРИТЕТНАЯ серверная цена пары в момент ставки (тот же MM-фид,
  // что рисует график). Клиентскую цену НЕ доверяем — только фолбэк, если серверная
  // недоступна. Исход при закрытии считается по серверной цене входа vs выхода, так
  // что подделать «выигрышный» вход/выход нельзя (Olegka 2026-08-23).
  const srvEntry = binaryPrice(pair);
  const clientEntry = Number(req.body?.entryPrice);
  const entryPrice = isFinite(srvEntry) ? srvEntry : (isFinite(clientEntry) ? clientEntry : NaN);
  const outcome = genBinaryOutcome(dir); // fallback-исход на случай, если клиент не пришлёт цену
  const betObj = {
    id: `bo_${now}_${Math.floor(Math.random() * 1e6)}`,
    direction: dir,
    pair,
    amount: bet,
    durationSec: dur,
    deltas: outcome.deltas,
    win: outcome.win,               // fallback; при settle перезапишется по реальной цене
    entryPrice: isFinite(entryPrice) ? entryPrice : null,
    placedAt: now,
    settleAt: now + dur * 1000,
    settled: false,
    payout: 0,
  };
  active.push(betObj);
  player.binaryBets = active;
  // Olegka 2026-08-17: рейтинг «Экономика» теперь учитывает игру в Бинарку —
  // копим пожизненный объём ставок (золото) и число ставок на игроке.
  player.binaryTotalBet = (Number(player.binaryTotalBet) || 0) + bet;
  player.binaryBetCount = (Number(player.binaryBetCount) || 0) + 1;
  db.updatePlayer(tid, { resources: player.resources, binaryBets: active, binaryTotalBet: player.binaryTotalBet, binaryBetCount: player.binaryBetCount });
  // Разворот графика ПРОТИВ ставки толпы (Olegka 2026-09-20): ставка вверх → график вниз.
  try { nudgeBinaryPressure(pair, dir, Math.sqrt(bet / 50000)); } catch (_) { /* некритично */ }
  console.log(`[binary] ${tid} place ${dir} ${bet} gold ${dur}s -> ${outcome.win ? 'WIN' : 'LOSE'} (active=${active.length})`);

  res.json({
    success: true,
    gold: Math.floor(player.resources.gold || 0),
    bet: binaryPublicBet(betObj),
  });
});

router.post('/binary/settle', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const { betId } = req.body || {};
  const player = db.getOrCreatePlayer(tid);
  const now = Date.now();
  const arr = getBinaryBets(player);
  const idx = arr.findIndex(b => b.id === betId);

  if (idx >= 0) {
    const bet = arr[idx];
    if (now < bet.settleAt) {
      return res.status(425).json({ error: 'Свеча ещё не закрылась', settleAt: bet.settleAt });
    }
    // Исход по АВТОРИТЕТНОЙ серверной цене пары (тот же MM-фид, что рисует график).
    // Цену закрытия от клиента (req.body.exitPrice) НЕ доверяем — используем только
    // как фолбэк, если серверная цена пары почему-то недоступна. Так подделанная/
    // «пампленная» клиентом цена не срабатывает на Бинарке (Olegka 2026-08-23).
    const srvOut = serverOutcome(bet);
    if (srvOut) {
      bet.win = !!srvOut.win; bet.push = !!srvOut.push; bet.exitPrice = srvOut.exitPrice;
    } else {
      const exitPrice = Number(req.body?.exitPrice);
      const byPrice = outcomeFromPrices(bet.direction, Number(bet.entryPrice), exitPrice);
      if (byPrice !== null) { bet.push = (byPrice === 'push'); bet.win = (byPrice === true); bet.exitPrice = exitPrice; }
    }
    payoutBinaryBet(player, bet);
    recordBinaryRecent(player, bet);
    arr.splice(idx, 1);
    player.binaryBets = arr;
    const lockedUntil = checkBinaryLock(player, now);
    const tonLockedUntil = checkBinaryTonLock(player, now);
    db.updatePlayer(tid, {
      resources: player.resources, tons: player.tons, binaryBets: arr,
      binaryRecent: player.binaryRecent, binaryHistory: player.binaryHistory,
      binaryWinDay: player.binaryWinDay || null,
      binaryWinAccum: player.binaryWinAccum, binaryLockUntil: player.binaryLockUntil || 0,
      binaryTonWinAccum: player.binaryTonWinAccum || 0, binaryTonLockUntil: player.binaryTonLockUntil || 0,
    });
    console.log(`[binary] ${tid} settle ${bet.id}: ${bet.win ? 'WIN' : 'LOSE'} bet=${bet.amount}${bet.currency === 'ton' ? ' TON' : ''} payout=${bet.payout}`);
    return res.json({ success: true, gold: Math.floor(player.resources?.gold || 0), tons: spendableTons(player), bet: binaryPublicBet(bet), lockedUntil, tonLockedUntil, dayWin: Math.floor(Math.max(0, Number(player.binaryWinAccum) || 0)), tonDayWin: +(Math.max(0, Number(player.binaryTonWinAccum) || 0)).toFixed(4) });
  }

  // Уже закрыта авто-подчисткой (GET/place) — отдаём результат из недавних.
  const recent = (player.binaryRecent || []).find(r => r.id === betId);
  if (recent) {
    return res.json({ success: true, gold: Math.floor(player.resources?.gold || 0), bet: recent });
  }
  return res.status(404).json({ error: 'Ставка не найдена' });
});

router.get('/', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const player = db.getOrCreatePlayer(tid);
  accrueInterest(player);

  res.json({
    rates: getBankRates(),
    deposits: player.bankDeposits || [],
    maxDeposits: MAX_DEPOSITS,
    serverTime: Math.floor(Date.now() / 1000),
    bankOpen: isBankStaffed(player),
    bankStaff: getBankStaff(player),
    bankStaffPerDept: BANK_STAFF_PER_DEPT,
    bankTiers: getBankTiers(player),
    depositAllowed: depositAllowedResources(player),   // BANKGOLD-1412: золото снова можно
    landSavings: landSavingsOf(player),   // копилка на землю (12.12)
  });
});

router.post('/deposit', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const { resource, amount, termDays } = req.body;
  if (!resource || !amount || !termDays) {
    return res.status(400).json({ error: 'resource, amount, termDays required' });
  }

  const player = db.getOrCreatePlayer(tid);
  // Гейт по штату депозитного отдела — внутри createDeposit (тир 0 → закрыт,
  // 20 → +золото, 30 → +TON). Отдельная проверка isBankStaffed больше не нужна.
  const result = createDeposit(player, resource, +amount, +termDays);

  if (result.error) return res.status(400).json(result);

  db.updatePlayer(tid, result.updates);
  console.log(`[bank] ${tid} deposited ${amount} ${resource} for ${termDays}d`);

  res.json({
    success: true,
    deposit: result.deposit,
    deposits: player.bankDeposits,
    resources: player.resources,
    tons: player.tons,
  });
});

// POST /api/bank/land-save { amount } — положить голду в копилку на землю Кроунвиль 2.0 (снять нельзя).
router.post('/land-save', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  const result = addToLandSavings(player, req.body && req.body.amount);
  if (result.error) return res.status(400).json(result);
  db.updatePlayer(tid, result.updates);
  console.log(`[bank] ${tid} land-save +${Math.floor(Number(req.body.amount) || 0)} → ${result.landSavings}`);
  const p2 = db.getPlayer(tid) || player;
  res.json({ success: true, landSavings: result.landSavings, deposits: p2.bankDeposits, resources: p2.resources, tons: p2.tons });
});

router.post('/topup', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const { depositId, amount } = req.body;
  if (!depositId || !amount) return res.status(400).json({ error: 'depositId, amount required' });

  const player = db.getOrCreatePlayer(tid);
  const result = topUpDeposit(player, depositId, +amount);
  if (result.error) return res.status(400).json(result);

  db.updatePlayer(tid, result.updates);
  console.log(`[bank] ${tid} topped up ${depositId} by ${amount}`);

  res.json({
    success: true,
    deposit: result.deposit,
    deposits: player.bankDeposits,
    resources: player.resources,
    tons: player.tons,
  });
});

router.post('/reinvest', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const { depositId, enabled } = req.body;
  if (!depositId) return res.status(400).json({ error: 'depositId required' });
  const player = db.getOrCreatePlayer(tid);
  const result = setDepositReinvest(player, depositId, enabled);
  if (result.error) return res.status(400).json(result);
  db.updatePlayer(tid, result.updates);
  res.json({
    success: true,
    fee: result.fee || 0,
    deposits: player.bankDeposits,
    resources: player.resources,
    tons: player.tons,
  });
});

router.post('/withdraw', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const { depositId } = req.body;
  if (!depositId) return res.status(400).json({ error: 'depositId required' });

  const player = db.getOrCreatePlayer(tid);
  accrueInterest(player);

  const result = withdrawDeposit(player, depositId);
  if (result.error) return res.status(400).json(result);

  db.updatePlayer(tid, result.updates);
  console.log(`[bank] ${tid} withdrew deposit ${depositId}: returned=${result.returned}, interest=${result.interest}, early=${result.early}`);

  res.json({
    success: true,
    returned: result.returned,
    interest: result.interest,
    early: result.early,
    deposits: player.bankDeposits,
    resources: player.resources,
    tons: player.tons,
  });
});

// ─────────────────────────────────────────────────────────────
// Кредиты банка под залог NFTrelikt / HydraNFT (задача Олега 2026-08-21).
// Игровой голд + внутриигровой TON-баланс. Тест-боты отключены на проде.
// ─────────────────────────────────────────────────────────────
router.get('/credit/state', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  res.json({ ok: true, bank: bankCreditState(player, tid), private: privateCreditState(player, tid) });
});

// Вход в кредитный отдел за 0.1 TON (одноразово, списывается с player.tons).
router.post('/credit/enter', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  const result = payCreditEntry(player, tid);
  if (result.error) return res.status(402).json(result);
  console.log(`[credit] ${tid} оплатил вход в кредитный отдел`);
  res.json(result);
});

// Открыть следующий слот залога за TON (0.2/0.3/0.4/0.5).
router.post('/credit/unlock-slot', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  const result = unlockCreditSlot(player, tid);
  if (result.error) return res.status(402).json(result);
  console.log(`[credit] ${tid} открыл слот залога №${result.unlockedSlots}`);
  res.json(result);
});

router.post('/credit/bank/take', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (faucetClosed(res, 'bank_credit', db.getPlayer(tid))) return;
  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  if (getDeptTier(player, 'credit') < 1) return deptLockedResponse(res, player, 'credit', 10, '📜 Кредитный отдел закрыт. Назначьте минимум 10 жителей, чтобы брать кредит у банка.');
  const result = takeBankCredit(player, tid, req.body?.items, req.body?.termDays);
  if (result.error) return res.status(400).json(result);
  console.log(`[credit] ${tid} взял кредит банка на ${result.principal} голд (срок ${result.termDays} дн.)`);
  res.json(result);
});

router.post('/credit/bank/repay', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  const result = repayBankCredit(player, tid, req.body?.loanId);
  if (result.error) return res.status(400).json(result);
  console.log(`[credit] ${tid} погасил кредит банка, оплата ${result.paid}`);
  res.json(result);
});

router.post('/credit/bank/partial-repay', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  const result = partialRepayBankCredit(player, tid, req.body?.loanId, req.body?.pct);
  if (result.error) return res.status(400).json(result);
  console.log(`[credit] ${tid} частично погасил кредит банка: проценты ${result.interestPaid} + тело ${result.principalPaid} (остаток ${result.principalLeft})`);
  res.json(result);
});

router.post('/credit/bank/auto-repay', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  const result = setBankCreditAutoRepay(player, tid, req.body?.loanId, req.body?.enabled, req.body?.pct);
  if (result.error) return res.status(400).json(result);
  console.log(`[credit] ${tid} авто-погашение ${result.autoRepay ? 'ВКЛ' : 'выкл'} (${(result.autoRepayPct * 100).toFixed(0)}%)`);
  res.json(result);
});

router.post('/credit/private/offer', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  if (getDeptTier(player, 'credit') < 3) return deptLockedResponse(res, player, 'credit', 30, '📢 Давать в кредит можно при 30 сотрудниках кредитного отдела.');
  const result = postPrivateOffer(player, tid, req.body || {});
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

router.post('/credit/private/cancel', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  const result = cancelPrivateOffer(player, tid, req.body?.offerId);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

router.post('/credit/private/take', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  if (getDeptTier(player, 'credit') < 2) return deptLockedResponse(res, player, 'credit', 20, '🤝 Брать кредит у людей можно при 20 сотрудниках кредитного отдела.');
  const result = takePrivateCredit(player, tid, req.body?.offerId, req.body?.items);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

router.post('/credit/private/repay', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  const result = repayPrivateCredit(player, tid, req.body?.offerId);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

router.post('/credit/private/partial-repay', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  const result = partialRepayPrivateCredit(player, tid, req.body?.offerId, req.body?.pct);
  if (result.error) return res.status(400).json(result);
  console.log(`[credit] ${tid} частично погасил частный кредит: проценты ${result.interestPaid} + тело ${result.principalPaid} (остаток ${result.principalLeft})`);
  res.json(result);
});

router.post('/credit/private/auto-repay', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  const result = setPrivateCreditAutoRepay(player, tid, req.body?.offerId, req.body?.enabled, req.body?.pct);
  if (result.error) return res.status(400).json(result);
  console.log(`[credit] ${tid} авто-погашение частного ${result.autoRepay ? 'ВКЛ' : 'выкл'} (${(result.autoRepayPct * 100).toFixed(0)}%)`);
  res.json(result);
});

router.post('/credit/private/claim', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  const result = claimPrivateCollateral(player, tid, req.body?.offerId);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

// ─────────────────────────────────────────────────────────────
// AMM — автоматический маркет-мейкер (задача Олега 2026-08-24).
// Отдельный отдел банка, вход 5 TON, ликвидность в любую пару, пассивный доход.
// ─────────────────────────────────────────────────────────────
// Единое состояние рынка под дирижёром (AMM + Биржа + Рынок как одно целое).
router.get('/market-hub', (req, res) => {
  res.json({ ok: true, hub: getConductorState() });
});

router.get('/amm/state', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  // hub — подмешиваем единый снимок рынка: игрок видит, что AMM это часть одного
  // управляемого дирижёром рынка (Олег 2026-08-24: сделать единым целым).
  res.json({ ok: true, amm: ammState(player, tid), hub: getConductorState() });
});

router.post('/amm/enter', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  const result = payAmmEntry(player, tid);
  if (result.error) return res.status(402).json(result);
  console.log(`[amm] ${tid} оплатил вход в отдел ММ`);
  res.json(result);
});

router.post('/amm/deposit', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  const result = ammDeposit(player, tid, req.body?.pair, req.body?.baseAmt, req.body?.quoteAmt);
  if (result.error) return res.status(400).json(result);
  console.log(`[amm] ${tid} открыл позицию ${req.body?.pair} (base ${result.position?.base}, quote ${result.position?.quote})`);
  res.json(result);
});

router.post('/amm/withdraw', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  const result = ammWithdraw(player, tid, req.body?.positionId);
  if (result.error) return res.status(400).json(result);
  console.log(`[amm] ${tid} закрыл позицию ${req.body?.positionId}`);
  res.json(result);
});

// ─────────────────────────────────────────────────────────────
// БИРЖА — стакан/order-book (задача Олега voice 2026-08-24).
// Отдельный отдел банка, вход 5 TON, лимитные заявки в стакан ММ-пар,
// доход тем выше, чем ближе цена заявки к спреду (mid).
// ─────────────────────────────────────────────────────────────
router.get('/bourse/state', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  res.json({ ok: true, bourse: bourseState(player, tid, req.query?.pair), hub: getConductorState() });
});

router.post('/bourse/enter', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  const result = payBourseEntry(player, tid);
  if (result.error) return res.status(402).json(result);
  console.log(`[bourse] ${tid} оплатил вход на биржу`);
  res.json(result);
});

router.post('/bourse/place', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  const result = boursePlace(player, tid, req.body?.pair, req.body?.side, req.body?.price, req.body?.baseSize);
  if (result.error) return res.status(400).json(result);
  console.log(`[bourse] ${tid} заявка ${req.body?.side} ${req.body?.pair} @ ${req.body?.price} x ${req.body?.baseSize}`);
  res.json(result);
});

router.post('/bourse/cancel', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(tid);
  if (assertNotDemo(player, res)) return;
  const result = bourseCancel(player, tid, req.body?.orderId);
  if (result.error) return res.status(400).json(result);
  console.log(`[bourse] ${tid} снял заявку ${req.body?.orderId}`);
  res.json(result);
});

export default router;
