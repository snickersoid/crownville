import { faucetClosed } from '../faucets.js'; // РАЗДАЧИ-1212
import { Router } from 'express';
import {
  getTraderCatalog, buyFromTrader,
  getWheelState, spinWheel, spinWheelMulti, buySpinPack,
  getRollsState, joinRolls, getMarketGoldRates,
  getTonRollsState, joinTonRolls,
  getFairStats, FAIR_CONFIG, isFairOpen, isFairScheduledOpen,
  buyFairPass, hasFairPass,
  buyFairEntertainment, hasFairEntertainment, getFairEntUnlocks,
  FAIR_ENT_UNLOCK_EGG_COST, FAIR_ENTERTAINMENTS, entUnlockCost,
  drawTarot, getTarotState,
  createAmbassadorRoom, getAmbRoomState, getMyAmbRoom,
  joinAmbassadorRoom, stopAmbassadorRoom, updateAmbassadorRoom,
} from '../fair.js';
import db from '../db.js';
import { assertNotDemo } from '../demo.js';

const router = Router();
// Заглушка GRAM только по переменной окружения контейнера (критик 20.12: заголовок Host/X-Forwarded-Host
// задаёт клиент — подделывается). На проде переменной нет → GRAM списывается всегда.
const TAROT_GRAM_STUB = process.env.STAGE_TAROT_GRAM_STUB === '1';

function getTid(req) {
  return req.telegramId || null;
}

function denyDemo(req, res) {
  return assertNotDemo(db.getPlayer(getTid(req)), res);
}

router.get('/', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const player0 = db.getPlayer(tid);
  if (!isFairOpen(tid)) {
    // Ярмарка закрыта: отдаём баланс яиц и стоимость платного входа, чтобы
    // клиент показал кнопку «Войти за 1000 🥚 на 24 часа».
    return res.json({
      closed: true, config: FAIR_CONFIG,
      basiliskEggs: Math.floor(player0?.basiliskEggs || 0),
      fairPassUntil: player0?.fairPassUntil || 0,
    });
  }

  const stats = getFairStats(tid);
  const trader = getTraderCatalog(tid);
  const rolls = getRollsState(tid);
  const tonRolls = getTonRollsState(tid);
  const wheel = getWheelState(tid);

  const player = db.getPlayer(tid);
  res.json({
    ...stats, config: FAIR_CONFIG, trader, rolls, tonRolls, wheel,
    isAmbassador: !!player?.ambassador,
    tarot: getTarotState(tid, TAROT_GRAM_STUB),
    // Метаданные платного входа: приехала ли ярмарка от игры (бесплатно) или
    // игрок вошёл по платному пропуску за яйца.
    scheduledOpen: isFairScheduledOpen(),
    hasFairPass: hasFairPass(player),
    fairPassUntil: player?.fairPassUntil || 0,
    basiliskEggs: Math.floor(player?.basiliskEggs || 0),
    // Платное открытие развлечений: карта разблокировок + цена в яйцах.
    fairEntUnlocks: getFairEntUnlocks(player),
    entUnlockEggCost: FAIR_ENT_UNLOCK_EGG_COST,
    // Персональная цена входа по развлечениям (Гадалка = 200 яиц).
    entUnlockEggCosts: Object.fromEntries(FAIR_ENTERTAINMENTS.map(id => [id, entUnlockCost(id)])),
  });
});

// Открыть развлечение (Колесо / Игры) за 100 яиц Василиска — доступно до конца
// текущей открытой для игрока ярмарки.
router.post('/entertainment/unlock', (req, res) => {
  if (faucetClosed(res, 'fair', db.getPlayer(getTid(req)))) return;
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (denyDemo(req, res)) return;
  const entId = req.body?.entId;
  const result = buyFairEntertainment(tid, entId);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

// Купить суточный пропуск на ярмарку за яйца Василиска (когда ярмарка не
// приехала от игры). Не под общим guard'ом ниже — иначе закрытая ярмарка не
// дала бы её купить.
router.post('/buy-pass', (req, res) => {
  if (faucetClosed(res, 'fair', db.getPlayer(getTid(req)))) return;
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (denyDemo(req, res)) return;
  const result = buyFairPass(tid);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

router.use((req, res, next) => {
  if (req.method === 'GET' && req.path === '/') return next();
  if (req.method === 'POST' && req.path === '/buy-pass') return next();
  if (!isFairOpen(getTid(req))) return res.status(400).json({ error: 'fair_closed', reopensAt: FAIR_CONFIG.reopensAt });
  next();
});

// ─── Trader ───
router.get('/trader', (req, res) => {
  const tid = getTid(req);
  res.json(getTraderCatalog(tid));
});

router.post('/trader/buy', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (denyDemo(req, res)) return;
  const { itemId } = req.body;
  const result = buyFromTrader(tid, itemId);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

// Требует открытого (оплаченного) развлечения — иначе 402 с ценой в яйцах.
function requireEnt(req, res, entId) {
  if (!hasFairEntertainment(getTid(req), entId)) {
    res.status(402).json({ error: 'entertainment_locked', entId, need: entUnlockCost(entId) });
    return false;
  }
  return true;
}

// ─── Prize Wheel ───
router.post('/roulette/spin', (req, res) => {
  if (faucetClosed(res, 'fair', db.getPlayer(getTid(req)))) return;
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (denyDemo(req, res)) return;
  if (!requireEnt(req, res, 'roulette')) return;
  const { wheelType, payResource } = req.body;
  const result = spinWheel(tid, wheelType || 'free', payResource);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

router.post('/roulette/multi', (req, res) => {
  if (faucetClosed(res, 'fair', db.getPlayer(getTid(req)))) return;
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (denyDemo(req, res)) return;
  if (!requireEnt(req, res, 'roulette')) return;
  const { wheelType, payResource, count } = req.body;
  const result = spinWheelMulti(tid, wheelType || 'free', payResource, count);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

router.post('/roulette/buy-pack', (req, res) => {
  if (faucetClosed(res, 'fair', db.getPlayer(getTid(req)))) return;
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (denyDemo(req, res)) return;
  if (!requireEnt(req, res, 'roulette')) return;
  const { packId } = req.body;
  const result = buySpinPack(tid, packId);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

// ─── Гадалка (Таро) ─── платный вход 200 яиц; внутри — бесплатный дневной
// расклад + платные (Любовь/Богатство/Счастье) по 10000 голд.
router.post('/tarot/draw', (req, res) => {
  if (faucetClosed(res, 'fair', db.getPlayer(getTid(req)))) return;
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (denyDemo(req, res)) return;
  if (!requireEnt(req, res, 'tarot')) return;
  const { spread, payWith } = req.body;
  const pw = payWith === 'ton' ? (TAROT_GRAM_STUB ? 'stub' : 'ton') : (payWith === 'gold' || payWith === 'free') ? payWith : undefined;
  const result = drawTarot(tid, spread || 'daily', pw);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

// ─── Rolls ───
router.get('/rolls', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  res.json(getRollsState(tid));
});

router.post('/rolls/join', (req, res) => {
  if (faucetClosed(res, 'fair', db.getPlayer(getTid(req)))) return;
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (denyDemo(req, res)) return;
  const { gold, food, wood, ore } = req.body;
  const result = joinRolls(tid, { gold: +gold || 0, food: +food || 0, wood: +wood || 0, ore: +ore || 0, tons: 0 });
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

// ─── TON Rolls ───
router.get('/ton-rolls', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  res.json(getTonRollsState(tid));
});

router.post('/ton-rolls/join', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (denyDemo(req, res)) return;
  const { tons } = req.body;
  const result = joinTonRolls(tid, +tons || 0);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

// ─── Ambassador Rolls Rooms ───
router.post('/amb-rolls/create', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (denyDemo(req, res)) return;
  const { type, maxPlayers, timerSec } = req.body;
  const result = createAmbassadorRoom(tid, type, +maxPlayers || 2, +timerSec || 60);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

router.get('/amb-rolls/my', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  res.json(getMyAmbRoom(tid));
});

router.get('/amb-rolls/:roomId', (req, res) => {
  const tid = getTid(req);
  const result = getAmbRoomState(req.params.roomId, tid);
  if (result.error) return res.status(404).json(result);
  res.json(result);
});

router.post('/amb-rolls/:roomId/join', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (denyDemo(req, res)) return;
  const bet = req.body;
  const result = joinAmbassadorRoom(req.params.roomId, tid, bet);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

router.post('/amb-rolls/stop', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const result = stopAmbassadorRoom(tid);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

router.post('/amb-rolls/update', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const { maxPlayers, timerSec } = req.body;
  const result = updateAmbassadorRoom(tid, { maxPlayers, timerSec });
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

export default router;
