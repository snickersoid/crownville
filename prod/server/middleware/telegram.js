import crypto from 'crypto';
import db from '../db.js';
import { pushPlayerStatus } from '../event-bridge.js';

const STAGE_TOKEN = process.env.BOT_TOKEN || '';
const PUBLIC_TOKEN = process.env.PUBLIC_BOT_TOKEN || '';
const BOT_TOKENS = [STAGE_TOKEN, PUBLIC_TOKEN].filter(Boolean);

const ALLOWED_IDS = (process.env.ALLOWED_TELEGRAM_IDS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

const MAX_AUTH_AGE_SEC = 604800;

function validateInitData(initData) {
  if (!initData || !BOT_TOKENS.length) return null;

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;

  const authDate = parseInt(params.get('auth_date'), 10);
  if (!authDate || (Math.floor(Date.now() / 1000) - authDate) > MAX_AUTH_AGE_SEC) {
    return null;
  }

  params.delete('hash');
  const entries = [...params.entries()].sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join('\n');

  for (const token of BOT_TOKENS) {
    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
    const computed = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
    if (computed === hash) {
      try {
        const user = JSON.parse(params.get('user'));
        const isStage = !!PUBLIC_TOKEN && token === STAGE_TOKEN && STAGE_TOKEN !== PUBLIC_TOKEN;
        return { user, isStage };
      } catch {
        return null;
      }
    }
  }

  return null;
}

export async function telegramAuth(req, res, next) {
  if (!BOT_TOKENS.length) {
    next();
    return;
  }

  const initData = req.headers['x-telegram-init-data'];

  if (!initData) {
    return res.status(401).json({ error: 'Telegram authorization required' });
  }

  const result = validateInitData(initData);
  if (!result) {
    const params = new URLSearchParams(initData);
    const authDate = parseInt(params.get('auth_date'), 10);
    const age = authDate ? Math.floor(Date.now() / 1000) - authDate : -1;
    const hasHash = !!params.get('hash');
    let userId = '?';
    try { userId = JSON.parse(params.get('user') || '{}').id || '?'; } catch {}
    console.log(`[auth] REJECTED user=${userId} age=${age}s hasHash=${hasHash} tokens=${BOT_TOKENS.length} initData=${initData.substring(0, 120)}...`);
    return res.status(403).json({ error: 'Invalid Telegram authorization' });
  }

  if (ALLOWED_IDS.length > 0 && !ALLOWED_IDS.includes(String(result.user.id))) {
    return res.status(403).json({ error: 'Access denied' });
  }

  req.telegramUser = result.user;
  req.telegramId = String(result.user.id);
  req.isStageBot = result.isStage;

  // Beta: first-touch import from prod snapshot (one-shot).
  // Runs for both brand-new users and empty placeholders created by
  // side paths (referral binding / market maker / bot long-poll).
  if (typeof db.tryImportFromSnapshot === 'function') {
    try {
      const imported = await db.tryImportFromSnapshot(req.telegramId, result.user.username);
      if (imported) console.log(`[beta-import] Imported ${req.telegramId} (${result.user.username || '-'}) from prod snapshot`);
    } catch (e) {
      console.error('[beta-import] Import failed:', e.message);
    }
  }

  const player = db.getPlayer(req.telegramId);
  if (player?.banned) {
    return res.status(403).json({ error: 'Account suspended' });
  }

  const now = Math.floor(Date.now() / 1000);
  const updates = {};
  if (player && result.user.language_code && player.languageCode !== result.user.language_code) {
    updates.languageCode = result.user.language_code;
  }
  if (!player || !player.lastActiveAt || now - (player.lastActiveAt || 0) > 60) {
    updates.lastActiveAt = now;
  }
  if (Object.keys(updates).length > 0) {
    db.updatePlayer(req.telegramId, updates);
  }

  // Cross-product event bridge: push the player's action snapshot to the
  // Basilisk event (throttled internally, fire-and-forget, no-op unless the
  // bridge is configured). Covers the "opened the main game" task signal.
  if (player) pushPlayerStatus(req.telegramId);

  next();
}
