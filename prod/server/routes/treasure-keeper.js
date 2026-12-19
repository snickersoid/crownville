// «Хранитель Сокровищ» / Квест «Спящий Василиск» — поход в пещеру Василиска.
// Перенос со стейджа на ПРОД по задаче Олега (владельца) 2026-08-18.
//
// Лорная мини-игра push-your-luck: игрок спускается вглубь пещеры Василиска, где
// хранятся древние сокровища. На каждом спуске руна-загадка (ошибёшься — минус
// жизнь, их 3). На дне ждёт Василиск. В любой момент можно «Забрать сокровища».
//
// ЭКОНОМИКА (правки Олега для прода 2026-08-18) — экономически нейтральна, всё из
// «казны Дома» (SYSTEM-аккаунт = игровой склад/казна):
//  • Сокровища в пещере = 10% от того, что СЕЙЧАС лежит в игровом складе (казне
//    Дома / SYSTEM): золото, яйца Василиска и TON. Это и показывается игроку.
//  • Победитель может забрать ТОЛЬКО 1% от показанного (т.е. 0.1% казны Дома).
//  • Награда списывается из казны SYSTEM (debitSystem / SYSTEM.basiliskEggs),
//    эмиссия не растёт — что игра выдала, то списано из её резервов.
//  • Плюс РАНДОМНО могут выпасть: легендарный артефакт, часовое ускорение (+1ч в
//    пул), часовой купол (+1ч в пул).
//  • Вход 0.99 TON списывается с внутриигрового баланса player.tons в казну
//    SYSTEM (НЕ вывод/выплата на кошелёк).
//  • У каждого игрока — только 1 заход в неделю (player.treasureLastEntryAt).
//
// Состояние активного захода живёт на игроке: player.treasureRun.
import { faucetClosed } from '../faucets.js'; // РАЗДАЧИ-1212
import { Router } from 'express';
import db from '../db.js';
import { debitSystem, creditSystem } from '../system-treasury.js';
import { assertNotDemo } from '../demo.js';
import { ARTIFACT_CONFIG, pickRandomArtifactKind, newArtifactInstance } from '../artifacts.js';
import { hasNftReliktSword, reliktEquippedOnHero } from '../nft-relikt.js';
import { isOrderTorchHolder, ORDER_TORCH_NAME_RU } from '../walkers.js';

const router = Router();

// Факел Порядка (3 место оброка, Олег 2026-08-25): +10% к шансу пройти пещеру
// Василиска, 1 раз в сутки (МСК).
const ORDER_TORCH_BONUS = 0.10;
function _mskDateTK() { return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' }); }
// Ближайшая полночь МСК в epoch-секундах — сброс дневного лимита «Спящего Василиска»
// (Olegka 2026-08-26: обнулять в 00:00, как суточный найм на Стену, а не плавающие 24ч).
function _mskNextMidnightSec(nowMs = Date.now()) {
  const MSK_OFFSET = 3 * 3600 * 1000; // МСК = UTC+3, без переходов
  const mmk = new Date(nowMs + MSK_OFFSET);
  const nextMskMidnightUtc = Date.UTC(mmk.getUTCFullYear(), mmk.getUTCMonth(), mmk.getUTCDate() + 1, 0, 0, 0);
  return Math.floor((nextMskMidnightUtc - MSK_OFFSET) / 1000);
}

// ── Конфиг похода ──────────────────────────────────────────────────────────
const CFG = {
  entryTon: 0.49,          // стоимость входа в заход, TON (внутриигровой баланс)
  entryEggs: 100,          // (легаси) прежняя цена входа в яйцах — больше не берётся
  maxDepth: 3,             // уровней шахты (залов пещеры)
  startLives: 3,           // жизни рыцаря (неверная загадка сжигает 1)
  bottomTon: 1,            // легаси-поле (гранд-приз теперь = 1% казны, см. ниже)
  bottomEggs: 500,         // легаси-поле
  // Доля игрового склада (казны Дома), которая «лежит» в пещере и показывается.
  cavePoolPct: 0.10,       // 10% от казны SYSTEM
  // Доля показанного, которую может забрать победитель.
  winnerTakePct: 0.01,     // 1% от показанного (= 0.1% казны) — золото/яйца
  // Olegka 2026-09-01: TON-дроп победителя = 1% от накопленной TON-сокровищницы
  // (было 10% — «василиск 1% от TON сделай»). Теперь 1% на всё: золото/яйца/TON.
  winnerTonPct: 0.01,      // 1% от суммы накопления TON (сокровищницы пещеры)
  // Один заход в неделю на игрока.
  weeklySec: 7 * 24 * 3600,
};

const RES = ['gold', 'food', 'wood', 'ore'];
const EGG_POOL_KEY = 'treasureEggPool';

// ── Сокровища пещеры (правки Олега 2026-08-18) ──────────────────────────────
//  • Золото — растущий пул: старт 10 млн (то, что было), плюс 10% от ВСЕГО золота,
//    что поступает в казну Дома (SYSTEM) — копится в настройке treasureGoldPool
//    (инкремент делает creditSystem в system-treasury.js). Показывается игроку.
//  • Яйца Василиска — сколько СЕЙЧАС лежит в хранилище Дома (SYSTEM.basiliskEggs);
//    растёт по мере поступления яиц в казну. При выигрыше сверху +10000 яиц.
//  • TON — базовая сокровищница 100 TON, к которой прибавляется 0.99 за КАЖДЫЙ
//    вход и за КАЖДЫЙ проигрыш Василиску (копится в настройке treasureTonPool).
const GOLD_POOL_KEY = 'treasureGoldPool';
const GOLD_POOL_BASE = 10_000_000;   // старт = сумма, которая была показана раньше
const WIN_BONUS_EGGS = 0;            // Олег 2026-08-18: убрать бонус — победитель уносит ровно 1% пула яиц
const TON_POOL_KEY = 'treasureTonPool';
const TON_POOL_BASE = 100;

// Текущий золотой пул пещеры (>= базовых 10 млн).
function goldPool() {
  const v = db.getSetting(GOLD_POOL_KEY);
  return (typeof v === 'number' && v >= GOLD_POOL_BASE) ? Math.floor(v) : GOLD_POOL_BASE;
}

function getTid(req) { return req.telegramId || null; }

// Текущая TON-сокровищница (>= базовых 100).
function tonPool() {
  const v = db.getSetting(TON_POOL_KEY);
  return (typeof v === 'number' && v >= TON_POOL_BASE) ? +v.toFixed(4) : TON_POOL_BASE;
}

// Прибавить к TON-сокровищнице (вход / проигрыш Василиску). Возвращает новое значение.
function addTonPool(delta) {
  const next = +(tonPool() + (Number(delta) || 0)).toFixed(4);
  try { db.setSetting(TON_POOL_KEY, next); } catch (_) { /* некритично */ }
  return next;
}

function emptyPouch() { return { gold: 0, food: 0, wood: 0, ore: 0 }; }

// Компенсационная бронь (player.lockedTons, возвращённый пул) НЕ участвует в
// оплате входа/свечки похода к Василиску (Olegka 2026-08-18) — платить можно
// только «живыми» TON. Инвариант 0<=lockedTons<=tons держит db.updatePlayer,
// поэтому списание из tons при spendable>=cost не трогает бронь.
function spendableTons(player) {
  const total = Number(player?.tons) || 0;
  const locked = Math.max(0, Number(player?.lockedTons) || 0);
  return Math.max(0, +(total - locked).toFixed(4));
}

function pouchTotal(pouch) {
  return RES.reduce((s, k) => s + (Math.floor(pouch?.[k]) || 0), 0);
}

function eggPool() {
  const v = db.getSetting(EGG_POOL_KEY);
  return (typeof v === 'number' && v >= 0) ? v : 0;
}

// ── Плавный спад показанных сокровищ (Olegka 2026-08-30) ────────────────────
// «Потихоньку спускай кол-во золота и яиц, как будто поступления в казну
// снизились». Витрина пещеры (золото и яйца) плавно тает ~1.5%/сутки от снимка
// на момент включения, с полом 35% (чтобы не обнулялась). Реальные запасы
// SYSTEM (казна Дома) НЕ трогаем — уменьшается только показ и, как следствие,
// приз победителя (1% от показанного). Отключить = сбросить настройки
// treasureDecline* или занулить DECLINE_RATE_PER_DAY.
const DECLINE_RATE_PER_DAY  = 0.015;  // ~1.5%/сут — «потихоньку»
const DECLINE_FLOOR_FRAC    = 0.35;   // не ниже 35% исходного показа
const DECLINE_ANCHOR_KEY    = 'treasureDeclineAnchorAt';
const DECLINE_GOLD_SNAP_KEY = 'treasureDeclineGoldSnap';
const DECLINE_EGG_SNAP_KEY  = 'treasureDeclineEggSnap';

// Момент старта спада (ленивая фиксация при первом чтении после деплоя).
function declineAnchor() {
  let a = db.getSetting(DECLINE_ANCHOR_KEY);
  if (typeof a !== 'number' || !(a > 0)) {
    a = Math.floor(Date.now() / 1000);
    try { db.setSetting(DECLINE_ANCHOR_KEY, a); } catch (_) { /* некритично */ }
  }
  return a;
}

// Множитель спада: 1.0 в момент старта, далее геометрически тает, но не ниже пола.
function declineFactor() {
  const days = Math.max(0, (Math.floor(Date.now() / 1000) - declineAnchor()) / 86400);
  const f = Math.pow(1 - DECLINE_RATE_PER_DAY, days);
  return Math.max(DECLINE_FLOOR_FRAC, f);
}

// Снимок исходного показа (фиксируем текущие золото/яйца пещеры один раз).
function declineSnap(key, raw) {
  let s = db.getSetting(key);
  if (typeof s !== 'number' || !(s >= 0)) {
    s = Math.max(0, Math.floor(Number(raw) || 0));
    try { db.setSetting(key, s); } catch (_) { /* некритично */ }
  }
  return s;
}

// ── Казна Дома (SYSTEM) и сокровища пещеры ──────────────────────────────────
// Игровой склад = SYSTEM-аккаунт. Читаем его золото, яйца Василиска и TON.
function houseTreasury() {
  const sys = db.getPlayer('SYSTEM') || {};
  const res = sys.resources || {};
  return {
    gold: Math.max(0, Math.floor(Number(res.gold) || 0)),
    eggs: Math.max(0, Math.floor(Number(sys.basiliskEggs) || 0)),
    tons: Math.max(0, Number(sys.tons) || 0),
  };
}

// Сокровища в пещере (правки Олега 2026-08-18). Именно это показывается игроку:
//  • Золото — фиксировано 10 млн.
//  • Яйца — сколько лежит в хранилище Дома (SYSTEM.basiliskEggs).
//  • TON — сокровищница (100 базы + накопления от входов/проигрышей).
// Olegka 2026-09-14 «Среж в 10 раз»: показанные сокровища пещеры (золото и яйца)
// срезаются в 10 раз. Витрина и, как следствие, приз победителя (1% от показанного)
// уменьшаются ×10. Реальные запасы SYSTEM (казны Дома) не трогаем — только показ.
const SHOW_CUT_DIV = 10;
function cavePoolFromHouse(house) {
  const h = house || houseTreasury();
  // Плавный спад показанных золота и яиц (Olegka 2026-08-30) — от снимка, с полом.
  const f = declineFactor();
  const gold = Math.max(0, Math.floor(declineSnap(DECLINE_GOLD_SNAP_KEY, goldPool()) * f / SHOW_CUT_DIV));
  const eggs = Math.max(0, Math.floor(declineSnap(DECLINE_EGG_SNAP_KEY, h.eggs) * f / SHOW_CUT_DIV));
  return {
    gold,
    eggs,
    tons: tonPool(),
  };
}

// Что реально уносит победитель = 1% от показанного пула (золото/яйца/TON).
// Olegka 2026-09-01: TON-дроп победителя = 1% от накопленной TON-сокровищницы
// (winnerTonPct=0.01, было 10% — «василиск 1% от TON сделай»). Потолок оставляем
// как страховку от разгона эмиссии (пул ≈ 100+ TON → ~1 TON на выигрыш).
const WINNER_TON_CAP = 15;
function winnerRewardFromPool(pool) {
  return {
    gold: Math.max(0, Math.floor((pool.gold || 0) * CFG.winnerTakePct)),
    eggs: Math.max(0, Math.floor((pool.eggs || 0) * CFG.winnerTakePct)) + WIN_BONUS_EGGS,
    tons: Math.min(WINNER_TON_CAP, Math.max(0, +(((pool.tons || 0) * CFG.winnerTonPct)).toFixed(4))),
  };
}

// ── Снаряжение рыцаря и вероятность победы над Василиском ───────────────────
// Олег 2026-08-18: в ивенте со спящим Василиском учитывается ТОЛЬКО МЕЧ, и только
// когда он НАДЕТ в слот под аватаркой героя. Щит преимущества против Василиска
// НЕ даёт — даже надетый на героя. (Меч по владению = gift + активная аренда:
// арендатор получает меч, владелец на срок аренды его теряет — см. hasNftRelikt.)
// HydraNFT/легендарки считаются по владению/надетости отдельно (ниже).
//
// Меч NFT Relikt засчитывается против Василиска: владелец/арендатор меча И меч
// надет в слот под аватаркой героя. Щит НЕ даёт бонуса против Василиска.
function hasReliktGear(player, tid) {
  return hasNftReliktSword(String(tid)) && reliktEquippedOnHero(player);
}

function equippedGearL8(player) {
  const inv = player.artifactInventory || [];
  const byId = new Map(inv.map((i) => [i && i.instanceId, i]));
  const out = [];
  for (const h of Object.values(player.heroes || {})) {
    if (!h || (h.level || 0) < 8) continue;
    for (const instId of Object.values(h.artifacts || {})) {
      const inst = byId.get(instId);
      if (inst) out.push(inst);
    }
  }
  return out;
}

// HydraNFT считается по ВЛАДЕНИЮ (в инвентаре артефактов), а не только когда
// надет на героя ≥8 ур. — иначе владельцы HydraNFT не получали бонус (Олег 2026-08-18).
function countHydraNft(player) {
  const inv = player.artifactInventory || [];
  return inv.filter((a) => a && a.hydraNft === true).length;
}

function hasLegendaryGear(player) {
  return equippedGearL8(player).some((i) => {
    if (!i) return false;
    if (i.hydraNft) return true;
    const cfg = ARTIFACT_CONFIG[i.kind];
    return cfg && cfg.rarity === 'legendary';
  });
}

function hasHydraGear(player) {
  return countHydraNft(player) > 0;
}

// Olegka 2026-08-31: жалоба Дрона «прошёл все загадки и после загадок вы
// проиграли, хотя я не нажимал в бой». Исход боя пред-бросается сервером ДО того,
// как игрок реально вступил в схватку, а у голого рыцаря реальный шанс был всего
// 0.10×0.8 = 8% — почти гарантированный проигрыш «без боя». Плюс раньше игроку
// ПОКАЗЫВАЛИ шанс ВЫШЕ реального (скрытый множитель 0.8 против него) — это и
// рождало ощущение «мне показали X%, а я слил ни за что».
// Делаем честно: показанный шанс = реальному (множитель = 1.0), скрытого нёрфа нет.
const QUEST_DIFFICULTY_MULT = 1.0;

// Награда за «прошёл ВСЕ загадки» (Olegka 2026-08-31): если рыцарь добрался до дна
// пещеры БЕЗ потери жизней (ни одной неверной руны-загадки), он получает крупную
// прибавку к шансу победы над Василиском. Так безупречное прохождение загадок
// реально влияет на исход — а не обнуляется случайным броском «по снаряге». Небрежным
// (терявшим жизни) бонус не даётся, поэтому это самоограничено и не ломает экономику.
// Olegka 2026-09-03 «часто стали его побеждать, усложнить»: бонус за безупречные
// загадки урезан 0.45→0.20 — загадки решаемы почти всеми, поэтому именно этот
// бонус делал победу слишком частой. Показанный шанс = реальному (честно).
const FLAWLESS_RIDDLE_BONUS = 0.20;

// Olegka 2026-09-11: «за неверный узор пусть снимается процент прохождения и за
// каждый неверный ответ снимай по 10% к прохождению Василиска». Каждая ошибка на
// пути к Василиску СНИЖАЕТ «прохождение» = шанс одолеть его на дне. Штраф копится
// в run.chancePenalty и вычитается из показанного и реального шанса при пробуждении
// (и из «живого» показа шанса во время захода). Неверный ответ на загадку и
// неверный узор руны-печати — по −10% каждый.
const WRONG_ANSWER_CHANCE_PENALTY = 0.10; // −10% за неверный ответ (загадка)
const WRONG_RUNE_CHANCE_PENALTY   = 0.10; // −10% за неверный узор (печать рун)

function basiliskWinChanceBase(player, tid) {
  const relikt = hasReliktGear(player, tid);
  const hydra = Math.min(12, countHydraNft(player));
  const leg = hasLegendaryGear(player);
  // Olegka 2026-09-03: базовые шансы по снаряге понижены (Василиск стал одолеваться
  // слишком часто). Топ-снаряга остаётся сильной, но уже не гарантией.
  if (relikt && hydra >= 12) return 0.85;
  if (relikt && hydra >= 1)  return 0.78;
  if (relikt)                return 0.65;
  if (hydra >= 12)           return 0.55;
  if (hydra >= 1) return Math.round((0.28 + (0.55 - 0.28) * (hydra / 12)) * 100) / 100;
  if (leg)                   return 0.28;
  return 0.07; // голый рыцарь — но безупречное прохождение загадок даёт +0.20 (см. descend)
}

// Показанный игроку («с виду») шанс — базовый, без множителя сложности.
function basiliskWinChance(player, tid) {
  return basiliskWinChanceBase(player, tid);
}

// Реальный шанс броска исхода — базовый × множитель сложности (квест на 20% тяжелее).
// bonus — добавка к итоговому шансу (Факел Порядка: +0.10 раз в сутки).
function basiliskWinChanceRoll(player, tid, bonus = 0) {
  const base = basiliskWinChanceBase(player, tid);
  const rolled = Math.round(base * QUEST_DIFFICULTY_MULT * 100) / 100;
  return Math.min(1, rolled + (Number(bonus) || 0));
}

function gearInfo(player, tid) {
  return {
    relikt: hasReliktGear(player, tid),
    hydra: Math.min(12, countHydraNft(player)),
    legendary: hasLegendaryGear(player),
  };
}

// Ограничение «1 заход в неделю» снято (Oleg 2026-08-18) — заход всегда доступен,
// НО после ПОБЕДЫ над Василиском квест закрывается на сутки (Olegka 2026-08-18):
// победитель не может зайти снова, пока не истечёт treasureWinLockUntil.
const WIN_COOLDOWN_SEC = 24 * 3600;
function weeklyGate(player) {
  const now = Math.floor(Date.now() / 1000);
  const lockUntil = Math.floor(Number(player?.treasureWinLockUntil) || 0);
  if (lockUntil > now) return { canEnter: false, nextEntryAt: lockUntil };
  return { canEnter: true, nextEntryAt: 0 };
}

function publicState(player, tid) {
  const run = player.treasureRun || null;
  // «Прохождение» тает с каждой ошибкой (Olegka 2026-09-11): показываем живой шанс
  // уже со штрафом за неверные ответы/узоры текущего захода.
  const penalty = run ? Math.max(0, Number(run.chancePenalty) || 0) : 0;
  const winChance = Math.max(0, +(basiliskWinChance(player, tid) - penalty).toFixed(2));
  // Пул пещеры: во время захода — снимок, зафиксированный при старте; иначе — live.
  const pool = (run && run.pool) ? run.pool : cavePoolFromHouse();
  const reward = winnerRewardFromPool(pool);
  const gate = weeklyGate(player);
  return {
    config: {
      entryTon: CFG.entryTon,
      entryEggs: CFG.entryEggs,
      maxDepth: CFG.maxDepth,
      startLives: CFG.startLives,
      cavePoolPct: CFG.cavePoolPct,
      winnerTakePct: CFG.winnerTakePct,
    },
    hasHydraNft: hasHydraGear(player),
    tons: +(Number(player.tons) || 0).toFixed(4),
    winChance,
    gear: gearInfo(player, tid),
    eggs: Math.floor(player.basiliskEggs || 0),
    eggPool: eggPool(),
    // Сокровища пещеры (10% казны Дома) и что реально уносит победитель (1%).
    cavePool: pool,
    winnerTake: reward,
    // Гейт «1 заход в неделю».
    canEnter: gate.canEnter,
    nextEntryAt: gate.nextEntryAt,
    run: run ? {
      depth: run.depth,
      lives: (typeof run.lives === 'number') ? run.lives : CFG.startLives,
      startLives: CFG.startLives,
      pouch: run.pouch,
      pouchTotal: pouchTotal(run.pouch),
      atMaxDepth: run.depth >= CFG.maxDepth,
      lastChest: run.lastChest || null,
      awakened: !!run.awakened,
      winChance: (typeof run.winChance === 'number') ? run.winChance : winChance,
      fateWin: run.awakened ? !!run.fate : undefined,
      pool: run.pool || pool,
      reward: run.reward || reward,
    } : null,
  };
}

// GET /api/treasure/state
router.get('/state', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'player_not_found' });
  res.json(publicState(player, tid));
});

// POST /api/treasure/start — оплатить вход (0.99 TON) и начать заход.
router.post('/start', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (faucetClosed(res, 'treasure', db.getPlayer(tid))) return;
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'player_not_found' });
  if (assertNotDemo(player, res)) return;

  if (player.treasureRun) return res.status(409).json({ error: 'run_in_progress' });

  // Гейт: один заход в неделю на игрока.
  const gate = weeklyGate(player);
  if (!gate.canEnter) {
    return res.status(429).json({ error: 'weekly_limit', nextEntryAt: gate.nextEntryAt });
  }

  const tons = Number(player.tons) || 0;
  const spendable = spendableTons(player);
  if (spendable < CFG.entryTon) {
    return res.status(402).json({ error: 'not_enough_tons', need: CFG.entryTon, have: +spendable.toFixed(4) });
  }
  const nextTons = +(tons - CFG.entryTon).toFixed(4);

  // Вход 0.99 TON прибавляется к TON-сокровищнице пещеры.
  addTonPool(CFG.entryTon);

  // Снимок пула пещеры и награды на момент старта (стабильно на весь заход).
  const pool = cavePoolFromHouse();
  const reward = winnerRewardFromPool(pool);
  const now = Math.floor(Date.now() / 1000);
  const run = {
    depth: 0, pouch: emptyPouch(), lives: CFG.startLives,
    startedAt: now, lastChest: null, pool, reward,
  };
  db.updatePlayer(tid, { tons: nextTons, treasureRun: run, treasureLastEntryAt: now });
  try { creditSystem({ tons: CFG.entryTon, source: 'treasure_entry' }); } catch (_) { /* некритично */ }

  res.json(publicState(db.getPlayer(tid), tid));
});

// Золото, добываемое из сундука на спуске d (1..maxDepth). Три спуска в сумме дают
// ровно reward.gold; последний зал добивает остаток.
function chestGoldFor(run, depth, pouchGoldSoFar) {
  const total = Math.max(0, Math.floor((run.reward && run.reward.gold) || 0));
  if (depth >= CFG.maxDepth) return Math.max(0, total - pouchGoldSoFar);
  return Math.floor(total / CFG.maxDepth);
}

// POST /api/treasure/descend — спуститься в следующий зал.
router.post('/descend', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (faucetClosed(res, 'treasure', db.getPlayer(tid))) return;
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'player_not_found' });
  if (assertNotDemo(player, res)) return;

  const run = player.treasureRun;
  if (!run) return res.status(409).json({ error: 'no_active_run' });
  if (run.awakened) return res.status(409).json({ error: 'basilisk_awake' });
  if (run.depth >= CFG.maxDepth) return res.status(409).json({ error: 'at_max_depth' });

  const nextDepth = run.depth + 1;
  const pouch = { ...emptyPouch(), ...run.pouch };
  const goldGain = chestGoldFor(run, nextDepth, Math.floor(pouch.gold || 0));
  pouch.gold = (Math.floor(pouch.gold) || 0) + goldGain;
  const chest = { res: 'gold', amount: goldGain };

  const atEnd = nextDepth >= CFG.maxDepth;
  if (!atEnd) {
    const nextRun = { ...run, depth: nextDepth, pouch, lastChest: chest };
    db.updatePlayer(tid, { treasureRun: nextRun });
    return res.json({
      ...publicState(db.getPlayer(tid), tid),
      event: 'chest',
      chest,
      reachedDepth: nextDepth,
    });
  }

  // Дно пещеры — Василиск просыпается (100%). Исход по снаряжению (run.fate).
  // Бросок исхода — по РЕАЛЬНОМУ шансу (с множителем сложности), а игроку в run
  // сохраняем и отдаём БАЗОВЫЙ шанс «с виду».
  // Факел Порядка: держатель 3 места оброка получает +10% к проходу, 1 раз/сутки.
  const today = _mskDateTK();
  const torchReady = isOrderTorchHolder(tid) && player.orderTorchDay !== today;
  const torchBonus = torchReady ? ORDER_TORCH_BONUS : 0;
  // «Прошёл ВСЕ загадки» = добрался до дна, не потеряв ни одной жизни (все руны
  // отгаданы верно). Такому рыцарю даём крупный бонус к шансу победы (Olegka
  // 2026-08-31). Небрежным (терявшим жизни) — не даём.
  const curLives = (typeof run.lives === 'number') ? run.lives : CFG.startLives;
  const flawless = curLives >= CFG.startLives;
  const flawlessBonus = flawless ? FLAWLESS_RIDDLE_BONUS : 0;
  const bonus = torchBonus + flawlessBonus;
  // Штраф «прохождения» за ошибки на пути (неверные ответы/узоры) — Olegka 2026-09-11.
  const penalty = Math.max(0, Number(run.chancePenalty) || 0);
  const winChance = Math.max(0, Math.min(1, +(basiliskWinChance(player, tid) + bonus - penalty).toFixed(2))); // показанный (+факел +безупр. −ошибки)
  const rollChance = Math.max(0, Math.min(1, +(basiliskWinChanceRoll(player, tid, bonus) - penalty).toFixed(2))); // реальный
  const fate = Math.random() < rollChance;
  console.log(`[treasure] 🐲 Пробуждение Василиска ${tid}: chance=${(winChance * 100).toFixed(0)}% flawless=${flawless} torch=${torchReady} penalty=${(penalty * 100).toFixed(0)}% fate=${fate ? 'WIN' : 'LOSE'}`);
  const awakenedRun = { ...run, depth: nextDepth, pouch, lastChest: chest, awakened: true, winChance, fate, torchUsed: torchReady };
  const upd = { treasureRun: awakenedRun };
  if (torchReady) { upd.orderTorchDay = today; console.log(`[walkers] 🔥 Факел Порядка: +${Math.round(ORDER_TORCH_BONUS * 100)}% ${tid} в пещере Василиска`); }
  db.updatePlayer(tid, upd);

  return res.json({
    ...publicState(db.getPlayer(tid), tid),
    event: 'awakened',
    chest,
    reachedDepth: nextDepth,
    winChance,
    fateWin: fate,
    atRiskPouch: { ...pouch },
    atRiskTotal: pouchTotal(pouch),
  });
});

// POST /api/treasure/resolve — исход схватки «Пробуждение Василиска».
router.post('/resolve', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'player_not_found' });
  if (assertNotDemo(player, res)) return;

  const run = player.treasureRun;
  if (!run) return res.status(409).json({ error: 'no_active_run' });
  if (!run.awakened) return res.status(409).json({ error: 'not_awakened' });

  const fateWon = (typeof run.fate === 'boolean')
    ? run.fate
    : (Math.random() < basiliskWinChanceRoll(player, tid));
  const knightDied = req.body && req.body.knightDied === true;
  const won = fateWon && !knightDied;

  if (won) {
    // Победа над Василиском закрывает квест на сутки (Olegka 2026-08-18).
    const now = Math.floor(Date.now() / 1000);
    // Olegka 2026-08-19: за поход к Василиску и победу выдаём 2 эпических +
    // 6 необычных артефактов (квест закрыт на сутки → дроп ограничен 1 раз/день).
    const inv = Array.isArray(player.artifactInventory) ? player.artifactInventory.slice() : [];
    const artifactRewards = [];
    const grant = (rarity, count) => {
      for (let i = 0; i < count; i++) {
        const kind = pickRandomArtifactKind(rarity);
        if (!kind) continue;
        const instc = newArtifactInstance(kind, 'basilisk_victory');
        if (!instc) continue;
        inv.push(instc);
        const cfg = ARTIFACT_CONFIG[kind] || {};
        artifactRewards.push({ kind, rarity, name: cfg.name || kind, icon: cfg.icon || '🗡️' });
      }
    };
    grant('epic', 2);
    grant('uncommon', 6);
    const survivedRun = { ...run, awakened: false };
    // Olegka 2026-08-28: у КАЖДОГО игрока свой таймер на 24 часа с момента ЕГО
    // победы над Василиском (плавающие 24ч, не общий сброс в полночь МСК).
    db.updatePlayer(tid, { treasureRun: survivedRun, treasureWinLockUntil: now + WIN_COOLDOWN_SEC, artifactInventory: inv });
    return res.json({
      ...publicState(db.getPlayer(tid), tid),
      event: 'survived',
      savedPouch: { ...run.pouch },
      savedTotal: pouchTotal(run.pouch),
      reachedDepth: run.depth,
      artifactRewards,
    });
  }

  const lost = { ...run.pouch };
  db.updatePlayer(tid, { treasureRun: null });
  // Проигрыш Василиску прибавляет 0.99 TON к сокровищнице пещеры.
  addTonPool(CFG.entryTon);
  return res.json({
    ...publicState(db.getPlayer(tid), tid),
    event: 'bust',
    lostPouch: lost,
    lostTotal: pouchTotal(lost),
    reachedDepth: run.depth,
  });
});

// POST /api/treasure/loselife — рыцарь ошибся в руне-загадке, теряет жизнь.
router.post('/loselife', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'player_not_found' });
  if (assertNotDemo(player, res)) return;

  const run = player.treasureRun;
  if (!run) return res.status(409).json({ error: 'no_active_run' });
  if (run.awakened) return res.status(409).json({ error: 'basilisk_awake' });

  const lives = (typeof run.lives === 'number') ? run.lives : CFG.startLives;
  const nextLives = Math.max(0, lives - 1);

  if (nextLives <= 0) {
    const lost = { ...run.pouch };
    db.updatePlayer(tid, { treasureRun: null });
    return res.json({
      ...publicState(db.getPlayer(tid), tid),
      event: 'lives_out',
      lostPouch: lost,
      lostTotal: pouchTotal(lost),
      reachedDepth: run.depth,
    });
  }

  // Неверный ответ ещё и снижает «прохождение» на 10% (Olegka 2026-09-11).
  const penalty = +(Math.max(0, Number(run.chancePenalty) || 0) + WRONG_ANSWER_CHANCE_PENALTY).toFixed(2);
  db.updatePlayer(tid, { treasureRun: { ...run, lives: nextLives, chancePenalty: penalty } });
  return res.json({
    ...publicState(db.getPlayer(tid), tid),
    event: 'life_lost',
    lives: nextLives,
    chancePenalty: penalty,
  });
});

// POST /api/treasure/runefail — неверный узор руны-печати: −10% к «прохождению»
// (шансу одолеть Василиска). Жизнь НЕ тратит — её тратит только неверная загадка
// (Olegka 2026-09-11: «за неверный узор пусть снимается процент прохождения»).
router.post('/runefail', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'player_not_found' });
  if (assertNotDemo(player, res)) return;

  const run = player.treasureRun;
  if (!run) return res.status(409).json({ error: 'no_active_run' });
  if (run.awakened) return res.status(409).json({ error: 'basilisk_awake' });

  const penalty = +(Math.max(0, Number(run.chancePenalty) || 0) + WRONG_RUNE_CHANCE_PENALTY).toFixed(2);
  db.updatePlayer(tid, { treasureRun: { ...run, chancePenalty: penalty } });
  return res.json({
    ...publicState(db.getPlayer(tid), tid),
    event: 'rune_fail',
    chancePenalty: penalty,
  });
});

// POST /api/treasure/candle — поставить свечку (0.01 TON, списывается со счёта).
const CANDLE_TON = 0.01;
router.post('/candle', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'player_not_found' });
  if (assertNotDemo(player, res)) return;

  const tons = Number(player.tons) || 0;
  const spendable = spendableTons(player);
  if (spendable < CANDLE_TON) {
    return res.status(402).json({ error: 'not_enough_tons', need: CANDLE_TON, have: +spendable.toFixed(4) });
  }
  const nextTons = +(tons - CANDLE_TON).toFixed(4);
  db.updatePlayer(tid, { tons: nextTons });
  try { creditSystem({ tons: CANDLE_TON, source: 'treasure_candle' }); } catch (_) { /* некритично */ }

  res.json({ ...publicState(db.getPlayer(tid), tid), event: 'candle', cost: CANDLE_TON, tons: nextTons });
});

// Рандомный бонус-дроп победителю (легендарный артефакт / часовое ускорение /
// часовой купол). Мутирует объект updates и возвращает дескриптор дропа или null.
function rollBonusDrop(player, updates) {
  const r = Math.random();
  // 8% легендарка, 22% ускорение 1ч, 20% купол 1ч, иначе — ничего.
  if (r < 0.08) {
    const kind = pickRandomArtifactKind('legendary');
    if (kind) {
      const inst = newArtifactInstance(kind, 'treasure_keeper');
      if (inst) {
        const inv = Array.isArray(player.artifactInventory) ? player.artifactInventory.slice() : [];
        inv.push(inst);
        updates.artifactInventory = inv;
        const cfg = ARTIFACT_CONFIG[kind] || {};
        return { type: 'artifact', kind, name: cfg.name || 'Легендарный артефакт', rarity: 'legendary' };
      }
    }
  }
  if (r < 0.30) {
    updates.speedupTimeSec = Math.floor((Number(player.speedupTimeSec) || 0) + 3600);
    return { type: 'speedup', hours: 1 };
  }
  if (r < 0.50) {
    updates.domeTimeSec = Math.floor((Number(player.domeTimeSec) || 0) + 3600);
    return { type: 'dome', hours: 1 };
  }
  return null;
}

// POST /api/treasure/collect — забрать накопленные сокровища себе.
router.post('/collect', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (faucetClosed(res, 'treasure', db.getPlayer(tid))) return;
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'player_not_found' });
  if (assertNotDemo(player, res)) return;

  const run = player.treasureRun;
  if (!run) return res.status(409).json({ error: 'no_active_run' });
  if (run.awakened) return res.status(409).json({ error: 'basilisk_awake' });

  const atBottom = run.depth >= CFG.maxDepth;
  const pouch = { ...emptyPouch(), ...run.pouch };
  const total = pouchTotal(pouch);
  if (total <= 0 && !atBottom) {
    db.updatePlayer(tid, { treasureRun: null });
    return res.json({ ...publicState(db.getPlayer(tid), tid), event: 'collect', collected: pouch, collectedTotal: 0 });
  }

  // Золото из сумы — из казны Дома (SYSTEM), целиком игроку (без склад-грабежа).
  const cur = player.resources || { gold: 0, food: 0, wood: 0, ore: 0 };
  const nextRes = { ...cur };
  for (const k of RES) nextRes[k] = +((Number(cur[k]) || 0) + (Math.floor(pouch[k]) || 0)).toFixed(1);

  debitSystem({ gold: pouch.gold, food: pouch.food, wood: pouch.wood, ore: pouch.ore, source: 'treasure_keeper' });

  const updates = { resources: nextRes, treasureRun: null, _noLootSkim: true };
  let bonusTon = 0, bonusEggs = 0, drop = null;
  if (atBottom) {
    // Гранд-приз за дно пещеры = 1% от показанных яиц и TON (из казны Дома).
    const reward = run.reward || winnerRewardFromPool(run.pool || cavePoolFromHouse());
    bonusEggs = Math.max(0, Math.floor(reward.eggs || 0));
    bonusTon = Math.max(0, +(reward.tons || 0).toFixed(4));
    if (bonusEggs > 0) updates.basiliskEggs = Math.floor(player.basiliskEggs || 0) + bonusEggs;
    if (bonusTon > 0) {
      updates.tons = +((Number(player.tons) || 0) + bonusTon).toFixed(4);
      try { debitSystem({ tons: bonusTon, source: 'treasure_keeper_bottom' }); } catch (_) { /* некритично */ }
      // Казна Василиска (TON-пул пещеры) СИММЕТРИЧНО тает на выигранные TON —
      // как золотой пул и яйца. Раньше пул только рос (вход+проигрыш), а выигрыш
      // его не уменьшал (Olegka 2026-08-21). Ниже базовых 100 TON не опускаем
      // (кламп в tonPool()).
      try { addTonPool(-bonusTon); } catch (_) { /* некритично */ }
    }
    // Яйца берём из казны Дома (SYSTEM.basiliskEggs), чтобы не плодить эмиссию.
    if (bonusEggs > 0) {
      try {
        const sys = db.getOrCreatePlayer('SYSTEM');
        sys.basiliskEggs = Math.max(0, Math.floor(sys.basiliskEggs || 0) - bonusEggs);
        db._writePlayer('SYSTEM');
      } catch (_) { /* некритично */ }
    }
    // Рандомный бонус-дроп (легендарка / ускорение 1ч / купол 1ч).
    try { drop = rollBonusDrop(player, updates); } catch (_) { drop = null; }
  }
  db.updatePlayer(tid, updates);

  res.json({
    ...publicState(db.getPlayer(tid), tid),
    event: 'collect',
    collected: pouch,
    collectedTotal: total,
    atBottom,
    bonusTon,
    bonusEggs,
    drop,
  });
});

export default router;
