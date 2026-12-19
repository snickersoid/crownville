import { Router } from 'express';
import { lendTroops, recallTroops, getLendingStatus } from '../army-lending.js';

const router = Router();

function getAuthTelegramId(req) {
  return req.telegramId || null;
}

router.get('/lending', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  res.json(getLendingStatus(tid));
});

router.post('/lend', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const { targetId, type, count, durationHours } = req.body;
  if (!targetId || !type || !count || !durationHours) {
    return res.status(400).json({ error: 'targetId, type, count, durationHours required' });
  }

  const result = lendTroops(tid, targetId, type, +count, +durationHours);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

router.post('/recall', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const { lendId } = req.body;
  if (!lendId) return res.status(400).json({ error: 'lendId required' });

  const result = recallTroops(tid, lendId);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

export default router;
