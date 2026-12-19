// Вход в отдельный процесс тапалки (09.12): та же проверка подписи Telegram initData, что у игры
// (middleware/telegram.js), но без обращения к памяти игры. Белый список ALLOWED_TELEGRAM_IDS — как у игры.
import crypto from 'crypto';

const STAGE_TOKEN = process.env.BOT_TOKEN || '';
const PUBLIC_TOKEN = process.env.PUBLIC_BOT_TOKEN || '';
const TOKENS = [STAGE_TOKEN, PUBLIC_TOKEN].filter(Boolean);
const SECRETS = TOKENS.map((t) => ({ t, key: crypto.createHmac('sha256', 'WebAppData').update(t).digest() }));
const ALLOWED = (process.env.ALLOWED_TELEGRAM_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
const MAX_AGE = 604800;

// Короткий кэш проверенных подписей: телефон шлёт одну и ту же initData много раз.
const cache = new Map();
function validate(initData) {
  const hit = cache.get(initData);
  if (hit && hit.exp > Date.now()) return hit.v;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  const authDate = parseInt(params.get('auth_date'), 10);
  if (!authDate || Math.floor(Date.now() / 1000) - authDate > MAX_AGE) return null;
  params.delete('hash');
  const dcs = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  for (const { t, key } of SECRETS) {
    if (crypto.createHmac('sha256', key).update(dcs).digest('hex') === hash) {
      let user = null;
      try { user = JSON.parse(params.get('user')); } catch { return null; }
      const v = { user, isStage: !!PUBLIC_TOKEN && t === STAGE_TOKEN && STAGE_TOKEN !== PUBLIC_TOKEN };
      if (cache.size > 50000) cache.clear();
      cache.set(initData, { v, exp: Date.now() + 10 * 60 * 1000 });
      return v;
    }
  }
  return null;
}

export function tapperAuth(req, res, next) {
  if (!TOKENS.length) return res.status(503).json({ error: 'no_bot_token' });
  const initData = req.headers['x-telegram-init-data'];
  if (!initData) return res.status(401).json({ error: 'Telegram authorization required' });
  const r = validate(initData);
  if (!r || !r.user) return res.status(403).json({ error: 'Invalid Telegram authorization' });
  if (ALLOWED.length && !ALLOWED.includes(String(r.user.id))) return res.status(403).json({ error: 'Access denied' });
  req.telegramUser = r.user;
  req.telegramId = String(r.user.id);
  req.isStageBot = r.isStage;
  next();
}
