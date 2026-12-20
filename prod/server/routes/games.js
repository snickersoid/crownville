import { faucetClosed } from '../faucets.js'; // РАЗДАЧИ-1212
import { Router } from 'express';
import db from '../db.js';
import { assertNotDemo } from '../demo.js';
import {
  getGamesOverview,
  getCrashState, crashBet, crashCashout,
  minesStart, minesReveal, minesCashout,
  ladderStart, ladderPick, ladderCashout,
  plinkoDrop,
  slotsSpin,
} from '../games.js';
import { hasFairEntertainment, FAIR_ENT_UNLOCK_EGG_COST } from '../fair.js';

const router = Router();

function tid(req) { return req.telegramId || null; }
function need(req, res) {
  const id = tid(req);
  if (!id) { res.status(400).json({ error: 'telegram_id required' }); return null; }
  return id;
}
function denyDemo(req, res) { return assertNotDemo(db.getPlayer(tid(req)), res); }
// Игры-казино на ярмарке — платное развлечение: открыть за 100 яиц Василиска.
// Блокируем только вход в новый раунд (bet/start/drop); продолжение уже
// начатого раунда (cashout/reveal/pick) не трогаем.
function needCasino(req, res) {
  if (!hasFairEntertainment(tid(req), 'casino')) {
    res.status(402).json({ error: 'entertainment_locked', entId: 'casino', need: FAIR_ENT_UNLOCK_EGG_COST });
    return false;
  }
  return true;
}
function send(res, result) {
  if (result?.error) return res.status(400).json(result);
  return res.json(result);
}

// ── Overview ──
router.get('/', (req, res) => {
  const id = need(req, res); if (!id) return;
  res.json(getGamesOverview(id));
});

// ── Crash ──
router.get('/crash', (req, res) => {
  const id = need(req, res); if (!id) return;
  res.json(getCrashState(id));
});
router.post('/crash/bet', (req, res) => {
  const id = need(req, res); if (!id) return;
  if (req.body?.currency !== 'tons' && faucetClosed(res, 'games', db.getPlayer(id))) return;
  if (denyDemo(req, res)) return;
  if (!needCasino(req, res)) return;
  const { currency, amount, autoCashout } = req.body || {};
  send(res, crashBet(id, currency, amount, autoCashout));
});
router.post('/crash/cashout', (req, res) => {
  const id = need(req, res); if (!id) return;
  if (denyDemo(req, res)) return;
  send(res, crashCashout(id));
});

// ── Mines ──
router.post('/mines/start', (req, res) => {
  const id = need(req, res); if (!id) return;
  if (req.body?.currency !== 'tons' && faucetClosed(res, 'games', db.getPlayer(id))) return;
  if (denyDemo(req, res)) return;
  if (!needCasino(req, res)) return;
  const { currency, amount, bombs } = req.body || {};
  send(res, minesStart(id, currency, amount, bombs));
});
router.post('/mines/reveal', (req, res) => {
  const id = need(req, res); if (!id) return;
  if (denyDemo(req, res)) return;
  send(res, minesReveal(id, req.body?.tile));
});
router.post('/mines/cashout', (req, res) => {
  const id = need(req, res); if (!id) return;
  if (denyDemo(req, res)) return;
  send(res, minesCashout(id));
});

// ── Ladder ──
router.post('/ladder/start', (req, res) => {
  const id = need(req, res); if (!id) return;
  if (req.body?.currency !== 'tons' && faucetClosed(res, 'games', db.getPlayer(id))) return;
  if (denyDemo(req, res)) return;
  if (!needCasino(req, res)) return;
  const { currency, amount, difficulty } = req.body || {};
  send(res, ladderStart(id, currency, amount, difficulty));
});
router.post('/ladder/pick', (req, res) => {
  const id = need(req, res); if (!id) return;
  if (denyDemo(req, res)) return;
  send(res, ladderPick(id, req.body?.tile));
});
router.post('/ladder/cashout', (req, res) => {
  const id = need(req, res); if (!id) return;
  if (denyDemo(req, res)) return;
  send(res, ladderCashout(id));
});

// ── Plinko ──
router.post('/plinko/drop', (req, res) => {
  const id = need(req, res); if (!id) return;
  if (req.body?.currency !== 'tons' && faucetClosed(res, 'games', db.getPlayer(id))) return;
  if (denyDemo(req, res)) return;
  if (!needCasino(req, res)) return;
  const { currency, amount, risk } = req.body || {};
  send(res, plinkoDrop(id, currency, amount, risk));
});

router.post('/slots/spin', (req, res) => {
  const id = need(req, res); if (!id) return;
  if (denyDemo(req, res)) return;
  if (!needCasino(req, res)) return;
  const { currency, amount, risk } = req.body || {};
  send(res, slotsSpin(id, currency, amount));
});

export default router;
