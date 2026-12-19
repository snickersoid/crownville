import { Router } from 'express';
import {
  isClanWarEnabled,
  getLeaderboard,
  getMyClanWarStatus,
} from '../clan-war.js';

const router = Router();

router.get('/status', (req, res) => {
  const tid = req.telegramId;
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  try {
    const status = getMyClanWarStatus(tid);
    res.json({ enabled: isClanWarEnabled(), ...status });
  } catch (e) {
    res.status(500).json({ error: 'clan_war_status_failed', message: e.message });
  }
});

router.get('/leaderboard', (req, res) => {
  try {
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 25));
    const data = getLeaderboard(limit);
    res.json({ enabled: isClanWarEnabled(), ...data });
  } catch (e) {
    res.status(500).json({ error: 'clan_war_leaderboard_failed', message: e.message });
  }
});

export default router;
