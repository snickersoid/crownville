// CrownLands (@NewCrownLandsBot) -> Crownville GOLD spend bridge. Oleg 2026-10-26.
//
// CrownLands asks Crownville to debit a player's gold to pay for a purchase made in
// CrownLands. One-way only: gold leaves Crownville, nothing is credited back here.
// Player identity is the Telegram ID (same as the CS / Basilisk bridges).
//
// Auth: API key in `X-Api-Key` (timing-safe compare). The key lives in the settings
// table (`crownLandsApiKey`) and is generated on first use, so it can be rotated
// without a redeploy (delete the setting -> a new key is issued). Fails closed.
//
// Idempotency: every debit carries a purchaseId/transferId; a repeat call returns the
// same result without charging twice (settings.crownLandsGoldDebits).
//
// NOTE: gold is pure in-game economy (no TON movement).
import express from 'express';
import crypto from 'crypto';
import db from '../db.js';
import { goldSnapshot, debitGoldCascade } from './internal-cs.js';

const router = express.Router();

const KEY_SETTING = 'crownLandsApiKey';
const DEBITS_KEY = 'crownLandsGoldDebits';
const LEDGER_KEY = 'crownLandsGoldLedger';

function apiKey() {
  let k = db.getSetting(KEY_SETTING);
  if (!k) {
    k = 'cl_' + crypto.randomBytes(24).toString('hex');
    db.setSetting(KEY_SETTING, k);
    console.log('[crownlands] issued new API key (settings.crownLandsApiKey)');
  }
  return String(k);
}

function authed(req) {
  const provided = String(req.headers['x-api-key'] || '');
  const key = apiKey();
  const a = Buffer.from(provided), b = Buffer.from(key);
  if (!provided || a.length !== b.length) return false;
  try { return crypto.timingSafeEqual(a, b); } catch { return false; }
}

function loadMap(key) {
  const m = db.getSetting(key);
  return (m && typeof m === 'object') ? m : {};
}

function pickTelegramId(b) {
  return b.telegramId ?? b.tgId ?? b.userId;
}

router.use((req, res, next) => {
  if (!authed(req)) return res.status(403).json({ ok: false, error: 'forbidden' });
  next();
});

// GET /api/internal/crownlands/ping — check the key works.
router.get('/ping', (req, res) => {
  res.json({ ok: true, service: 'crownville', bridge: 'crownlands-gold', at: Math.floor(Date.now() / 1000) });
});

// GET /api/internal/crownlands/gold/:telegramId — player's spendable gold (main balance).
router.get('/gold/:id', (req, res) => {
  const id = String(req.params.id);
  const player = db.getPlayer(id);
  if (!player) return res.json({ ok: true, exists: false, telegramId: id, gold: 0 });
  res.json({ ok: true, exists: true, telegramId: id, ...goldSnapshot(player) });
});

// POST /api/internal/crownlands/debit-gold
// Body: { telegramId, amount, purchaseId|transferId, item? }
// Draws on-hand gold only (the balance the player sees in the top bar; bank and loot
// vault are not touched). 409 insufficient_gold if short — nothing is charged.
router.post('/debit-gold', (req, res) => {
  const b = req.body || {};
  const telegramId = pickTelegramId(b);
  const purchaseId = b.purchaseId ?? b.transferId ?? b.id;
  const amount = Math.floor(Number(b.amount) || 0);
  if (!telegramId || !purchaseId || !(amount > 0)) return res.status(400).json({ ok: false, error: 'missing_fields' });

  const seen = loadMap(DEBITS_KEY);
  const prior = seen[String(purchaseId)];
  if (prior) return res.json({ ok: true, replay: true, debited: prior.amount, gold: prior.balance });

  const player = db.getPlayer(String(telegramId));
  if (!player) return res.status(404).json({ ok: false, error: 'player_not_found' });

  const scope = b.source === 'land' ? 'land' : 'main';   // 12.12: земля/замок НЗ — на руках + копилка на землю
  const draw = debitGoldCascade(player, amount, { scope });
  if (!draw.ok) return res.status(409).json({ ok: false, error: 'insufficient_gold', have: draw.have, need: draw.need });
  if (((draw.fromHand || 0) + (scope === 'land' ? (draw.fromBank || 0) : 0)) !== amount) return res.status(409).json({ ok: false, error: 'debit_mismatch' });

  db.updatePlayer(String(telegramId), draw.updates);
  const after = goldSnapshot(db.getPlayer(String(telegramId)) || player);
  const now = Math.floor(Date.now() / 1000);

  seen[String(purchaseId)] = { telegramId: String(telegramId), amount, item: b.item != null ? String(b.item).slice(0, 100) : null, at: now, balance: after.gold };
  db.setSetting(DEBITS_KEY, seen);
  const led = loadMap(LEDGER_KEY);
  const row = led[String(telegramId)] || { spent: 0, purchases: 0 };
  row.spent += amount; row.purchases += 1; row.lastAt = now;
  led[String(telegramId)] = row;
  db.setSetting(LEDGER_KEY, led);

  console.log(`[crownlands-gold] -${amount} gold for ${telegramId} -> ${after.gold} purchase=${purchaseId}`);
  res.json({ ok: true, debited: amount, gold: after.gold });
});

// GET /api/internal/crownlands/ledger/:telegramId? — total gold spent in CrownLands.
router.get('/ledger/:id?', (req, res) => {
  const led = loadMap(LEDGER_KEY);
  if (req.params.id) return res.json({ ok: true, telegramId: String(req.params.id), ledger: led[String(req.params.id)] || null });
  res.json({ ok: true, players: Object.keys(led).length, ledger: led });
});

export default router;
