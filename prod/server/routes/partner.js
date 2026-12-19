// Public partner API: lets approved external partners verify what a Crownville
// player has done (account, deposits, townhall level, battles, buildings, TON
// purchases) by Telegram ID. Auth via per-partner API key in `X-Api-Key`.
//
// Keys come from env `PARTNER_API_KEYS` (comma-separated) and/or the `settings`
// table key `partnerApiKeys` (array), so keys can be issued without a redeploy.
import express from 'express';
import db from '../db.js';
import { getPlayerActionStatus, metricValue, ACTION_METRICS } from '../event-actions.js';

const router = express.Router();

const ENV_KEYS = (process.env.PARTNER_API_KEYS || '').split(',').map(s => s.trim()).filter(Boolean);

function validKeys() {
  const fromSettings = db.getSetting?.('partnerApiKeys');
  const dyn = Array.isArray(fromSettings) ? fromSettings.map(String) : [];
  return new Set([...ENV_KEYS, ...dyn]);
}

function auth(req, res, next) {
  const key = String(req.headers['x-api-key'] || req.query.api_key || '');
  const keys = validKeys();
  if (!keys.size || !key || !keys.has(key)) return res.status(403).json({ error: 'forbidden' });
  req.partnerKey = key;
  next();
}

// GET /api/partner/v1/player/:id  → full action snapshot
router.get('/v1/player/:id', auth, (req, res) => {
  const status = getPlayerActionStatus(String(req.params.id));
  if (!status.exists) return res.status(404).json({ ok: false, error: 'not_found', player: { exists: false } });
  res.json({ ok: true, player: status });
});

// GET /api/partner/v1/player/:id/check?metric=townhall&threshold=5
//   → { passed, value, threshold } — one-call requirement check for partners.
router.get('/v1/player/:id/check', auth, (req, res) => {
  const metric = String(req.query.metric || 'account');
  if (!ACTION_METRICS.includes(metric)) return res.status(400).json({ ok: false, error: 'bad_metric', allowed: ACTION_METRICS });
  const threshold = Number(req.query.threshold) || (metric === 'account' ? 0 : 1);
  const status = getPlayerActionStatus(String(req.params.id));
  if (!status.exists) return res.json({ ok: true, exists: false, metric, threshold, value: 0, passed: false });
  const value = metricValue(status, metric);
  const passed = metric === 'account' ? !!status.exists : value >= threshold;
  res.json({ ok: true, exists: true, metric, threshold, value, passed });
});

export default router;
