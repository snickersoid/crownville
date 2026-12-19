import { Router } from 'express';
import {
  getPlayerTournamentState,
  getLeaderboard,
  findOpponentForPlayer,
  acceptChallenge,
  rejectChallenge,
  getPlayerTournamentHistory,
  getTournamentHistory,
  getBonusPackInfo,
  buyResourcePack,
  buyTonPack,
  buyPowerBoost,
  optInToTournament,
} from '../tournament.js';
import db from '../db.js';
import { assertNotDemo } from '../demo.js';

const router = Router();

function tid(req) { return req.telegramId || null; }

router.get('/state', (req, res) => {
  const id = tid(req);
  if (!id) return res.status(401).json({ error: 'unauthorized' });
  res.json(getPlayerTournamentState(id));
});

router.post('/opt-in', (req, res) => {
  const id = tid(req);
  if (!id) return res.status(401).json({ error: 'unauthorized' });
  const r = optInToTournament(id);
  if (r.error) return res.status(400).json(r);
  res.json({ ...r, state: getPlayerTournamentState(id) });
});

router.get('/leaderboard', (req, res) => {
  const limit = Math.min(100, Math.max(10, Number(req.query.limit) || 100));
  res.json({ leaderboard: getLeaderboard(limit) });
});

router.post('/find', (req, res) => {
  const id = tid(req);
  if (!id) return res.status(401).json({ error: 'unauthorized' });
  const r = findOpponentForPlayer(id);
  if (r.error) return res.status(400).json(r);
  res.json(r);
});

router.post('/accept', (req, res) => {
  const id = tid(req);
  if (!id) return res.status(401).json({ error: 'unauthorized' });
  const { challengeId } = req.body || {};
  if (!challengeId) return res.status(400).json({ error: 'challengeId required' });
  const r = acceptChallenge(id, challengeId);
  if (r.error) return res.status(400).json(r);
  res.json(r);
});

router.post('/attack', (req, res) => {
  return res.status(410).json({
    error: 'disabled',
    message: 'Атака первым отключена. Бой возможен только с согласия соперника — дождитесь принятия вызова.',
  });
});

router.post('/reject', (req, res) => {
  const id = tid(req);
  if (!id) return res.status(401).json({ error: 'unauthorized' });
  const { challengeId } = req.body || {};
  if (!challengeId) return res.status(400).json({ error: 'challengeId required' });
  const r = rejectChallenge(id, challengeId);
  if (r.error) return res.status(400).json(r);
  res.json(r);
});

router.get('/history', (req, res) => {
  const id = tid(req);
  if (!id) return res.status(401).json({ error: 'unauthorized' });
  res.json({ history: getPlayerTournamentHistory(id) });
});

router.get('/past', (_req, res) => {
  res.json({ history: getTournamentHistory() });
});

// ─── Bonus packs ───

router.get('/packs', (req, res) => {
  const id = tid(req);
  if (!id) return res.status(401).json({ error: 'unauthorized' });
  res.json(getBonusPackInfo(id));
});

router.post('/buy-resource-pack', (req, res) => {
  const id = tid(req);
  if (!id) return res.status(401).json({ error: 'unauthorized' });
  const r = buyResourcePack(id);
  if (r.error) return res.status(400).json(r);
  res.json(r);
});

router.post('/buy-ton-pack', (req, res) => {
  const id = tid(req);
  if (!id) return res.status(401).json({ error: 'unauthorized' });
  if (assertNotDemo(db.getPlayer(id), res)) return;
  const r = buyTonPack(id);
  if (r.error) return res.status(400).json(r);
  res.json(r);
});

router.post('/buy-power-boost', (req, res) => {
  const id = tid(req);
  if (!id) return res.status(401).json({ error: 'unauthorized' });
  if (assertNotDemo(db.getPlayer(id), res)) return;
  const r = buyPowerBoost(id);
  if (r.error) return res.status(400).json(r);
  res.json(r);
});

export default router;
