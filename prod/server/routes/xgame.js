// Cross-game bridge: FREE Crownville entry for players who reached Baby III in
// Basilisk. Two paths lead here:
//   1. /claim-free   — a signed deep link (startapp=bsk_<tgId>_<exp>_<sig>) that
//      Basilisk hands the client; we verify the HMAC and grant.
//   2. /check-basilisk — a fallback that asks the Basilisk server directly
//      whether this player has Baby III, so a player who earned free entry gets
//      it no matter how they open Crownville (the deep link expires in an hour
//      and Telegram does not always resupply the start param).
// Either way, for a still-demo player we clear the demo flag + seed a minimal
// start so they can play without buying the 2-TON starter pack.
import { faucetOpen } from '../faucets.js'; // РАЗДАЧИ-1212
import express from 'express';
import crypto from 'crypto';
import db from '../db.js';
import { seedDemoPlayer, assertNotDemo } from '../demo.js';

const router = express.Router();

// Shared with Basilisk (same value on both servers).
const XGAME_SECRET = process.env.XGAME_SECRET || 'bskcrv-xgame-7f3a9c2d5e10';
// Where the Basilisk server lives (server-to-server, same operator). Overridable.
const BASILISK_INTERNAL = process.env.BASILISK_INTERNAL || 'http://<SERVER_IP>:3056';
// Small welcome bump on top of the demo seed — enough to get going, far less
// than the paid starter pack (which stays the reason to actually pay).
const WELCOME_GRANT = { gold: 500, food: 2000, wood: 1000, ore: 500 };

// Clear demo + seed the minimal free start for a still-demo player.
function grantFreeEntry(p) {
  seedDemoPlayer(p.id);
  const fresh = db.getPlayer(p.id) || p;
  const resources = { ...(fresh.resources || {}) };
  if (faucetOpen('free_entry_bonus')) for (const [k, v] of Object.entries(WELCOME_GRANT)) resources[k] = +(((resources[k] || 0) + v)).toFixed(1);
  db.updatePlayer(p.id, { demo: false, freeFromBasilisk: true, resources });
  console.log(`[xgame] free Crownville entry granted to ${p.id} (from Basilisk Baby III)`);
}

router.post('/claim-free', (req, res) => {
  const token = String(req.body?.token || '');
  const m = /^bsk_(\d+)_(\d+)_([a-f0-9]{12})$/.exec(token);
  if (!m) return res.json({ ok: false, reason: 'bad_token' });
  const [, tg, exp, sig] = m;
  if (String(tg) !== String(req.telegramId)) return res.json({ ok: false, reason: 'tg_mismatch' });
  if (Number(exp) < Math.floor(Date.now() / 1000)) return res.json({ ok: false, reason: 'expired' });
  const good = crypto.createHmac('sha256', XGAME_SECRET).update(`${tg}.${exp}`).digest('hex').slice(0, 12);
  if (good !== sig) return res.json({ ok: false, reason: 'bad_sig' });

  const p = db.getPlayer(req.telegramId);
  if (!p) return res.status(404).json({ ok: false, reason: 'no_player' });
  if (!p.demo || p.freeFromBasilisk) return res.json({ ok: true, already: true });

  grantFreeEntry(p);
  res.json({ ok: true, activated: true });
});

// Fallback: ask Basilisk directly whether the caller earned Baby III, and grant
// if so. Safe to call on every load for a demo player — it only ever grants the
// same free entry they were already promised.
router.post('/check-basilisk', async (req, res) => {
  const p = db.getPlayer(req.telegramId);
  if (!p) return res.status(404).json({ ok: false, reason: 'no_player' });
  if (!p.demo || p.freeFromBasilisk) return res.json({ ok: true, already: true });

  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', XGAME_SECRET).update(`elig.${p.id}.${ts}`).digest('hex').slice(0, 16);
  const url = `${BASILISK_INTERNAL}/api/internal/xgame-eligible?tgId=${encodeURIComponent(p.id)}&ts=${ts}&sig=${sig}`;
  let eligible = false;
  try {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 6000);
    const r = await fetch(url, { signal: ctrl.signal });
    clearTimeout(to);
    if (r.ok) { const d = await r.json().catch(() => ({})); eligible = !!d.eligible; }
  } catch (e) {
    console.warn('[xgame] basilisk eligibility check failed:', e.message);
    return res.json({ ok: false, reason: 'basilisk_unreachable' });
  }
  if (!eligible) return res.json({ ok: true, eligible: false });

  grantFreeEntry(p);
  res.json({ ok: true, activated: true });
});

// ─── Корм для Василисков: перевод ресурсов Crownville → Basilisk (Олег 06.10.2026) ───
// Игрок отправляет еду, дерево и руду на свой же аккаунт Basilisk (тот же Telegram id),
// там они копятся как запас корма. В Crownville ресурсы списываются насовсем.
// Схема та же, что у перевода TON: списали → запись о переводе → идемпотентный кредит
// в Basilisk по transferId. Отказ Basilisk = возврат, «не знаем» = досылаем позже.
const FEED_ENABLED = process.env.FEED_BRIDGE_ENABLED === 'true';
const FEED_SECRET = process.env.EVENT_BRIDGE_SECRET || process.env.EVENT_MINT_SECRET || '';
const FEED_TARGET = (process.env.BASILISK_TRACK_URL || BASILISK_INTERNAL).replace(/\/$/, '');
const FEED_KINDS = ['food', 'wood', 'ore'];
const FEED_MAX_PER_KIND = Number(process.env.FEED_MAX_PER_KIND) || 50_000_000; // за один перевод
const FEED_LOG_KEEP = 30;
const feedLocks = new Set();

// Только целые неотрицательные количества известных ресурсов; иначе null.
export function feedSanitize(body) {
  const out = {};
  let total = 0;
  for (const k of FEED_KINDS) {
    const raw = body && body[k];
    const n = raw == null || raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > FEED_MAX_PER_KIND) return null;
    out[k] = Math.floor(n);
    total += out[k];
  }
  return total > 0 ? out : null;
}

// {ok} | {reject} | {indeterminate}: как xferRemoteCredit в routes/wallet.js.
export async function feedRemoteCredit(telegramId, transferId, pack) {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const resp = await fetch(`${FEED_TARGET}/api/internal/feed-credit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Event-Secret': FEED_SECRET },
        body: JSON.stringify({ telegramId: String(telegramId), transferId, ...pack }),
        signal: AbortSignal.timeout(12000),
      });
      if (resp.status === 200) { const j = await resp.json().catch(() => ({})); return { ok: true, feed: j.feed }; }
      if (resp.status === 400 || resp.status === 404) { const j = await resp.json().catch(() => ({})); return { reject: true, error: j.error || `http_${resp.status}` }; }
      lastErr = `http_${resp.status}`;
    } catch (e) { lastErr = e && e.message ? e.message : 'network_error'; }
    await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
  }
  return { indeterminate: true, error: lastErr };
}

function feedSetStatus(telegramId, transferId, patch) {
  const p = db.getPlayer(telegramId);
  if (!p) return;
  const log = (p.feedOut || []).map((t) => (t.id === transferId ? { ...t, ...patch } : t));
  db.updatePlayer(telegramId, { feedOut: log });
}

function feedRefund(telegramId, t) {
  const p = db.getPlayer(telegramId);
  if (!p) return;
  const resources = { ...(p.resources || {}) };
  for (const k of FEED_KINDS) resources[k] = +(((resources[k] || 0) + (t[k] || 0))).toFixed(1);
  db.updatePlayer(telegramId, { resources });
}

// Довести до конца перевод со статусом sent. Возвращает итоговый статус.
async function feedSettle(telegramId, t) {
  const r = await feedRemoteCredit(telegramId, t.id, { food: t.food, wood: t.wood, ore: t.ore });
  if (r.ok) {
    feedSetStatus(telegramId, t.id, { status: 'completed', doneAt: Math.floor(Date.now() / 1000) });
    console.log(`[feed-out] ${telegramId} еда ${t.food} дерево ${t.wood} руда ${t.ore} -> Basilisk transfer=${t.id}`);
    return { status: 'completed', feed: r.feed };
  }
  if (r.reject) {
    feedRefund(telegramId, t);
    feedSetStatus(telegramId, t.id, { status: 'refunded', error: r.error });
    console.log(`[feed-out] ВОЗВРАТ ${telegramId} transfer=${t.id} (${r.error})`);
    return { status: 'refunded', error: r.error };
  }
  console.log(`[feed-out] НЕ ДОШЛО ${telegramId} transfer=${t.id} (${r.error}), досылаем позже`);
  return { status: 'sent', error: r.error };
}

router.get('/feed/info', async (req, res) => {
  const telegramId = req.telegramId;
  let p = db.getPlayer(telegramId);
  if (!p) return res.status(404).json({ ok: false, reason: 'no_player' });
  // Зависшие переводы досылаем при заходе в окно корма: кредит идемпотентный.
  const lockKey = `feed_${telegramId}`;
  if (FEED_ENABLED && !feedLocks.has(lockKey)) {
    feedLocks.add(lockKey);
    try { for (const t of (p.feedOut || []).filter((x) => x.status === 'sent')) await feedSettle(telegramId, t); }
    finally { feedLocks.delete(lockKey); }
    p = db.getPlayer(telegramId) || p;
  }
  const have = {};
  for (const k of FEED_KINDS) have[k] = Math.floor((p.resources && p.resources[k]) || 0);
  res.json({ ok: true, enabled: FEED_ENABLED && !!FEED_SECRET, have, maxPerKind: FEED_MAX_PER_KIND, recent: (p.feedOut || []).slice(-10).reverse() });
});

router.post('/feed/send', async (req, res) => {
  const telegramId = req.telegramId;
  if (!FEED_ENABLED) return res.status(403).json({ ok: false, error: 'Перевод корма временно выключен' });
  if (!FEED_SECRET) return res.status(503).json({ ok: false, error: 'Feed bridge not configured' });
  const pack = feedSanitize(req.body);
  if (!pack) return res.status(400).json({ ok: false, error: 'Укажите количество еды, дерева или руды' });

  const lockKey = `feed_${telegramId}`;
  if (feedLocks.has(lockKey)) return res.status(429).json({ ok: false, error: 'Перевод уже выполняется' });
  const player = db.getPlayer(telegramId);
  if (!player) return res.status(404).json({ ok: false, reason: 'no_player' });
  if (assertNotDemo(player, res)) return;

  feedLocks.add(lockKey);
  try {
    // Сначала доводим прошлые незавершённые переводы: журнал у игрока короткий,
    // и новый перевод не должен вытеснить из него недосланный.
    for (const t of (player.feedOut || []).filter((x) => x.status === 'sent')) {
      const s = await feedSettle(telegramId, t);
      if (s.status === 'sent') return res.status(503).json({ ok: false, error: 'Basilisk сейчас недоступен, попробуйте позже' });
    }
    const locked = db.getPlayer(telegramId);
    const resources = { ...(locked.resources || {}) };
    for (const k of FEED_KINDS) {
      if ((resources[k] || 0) < pack[k]) return res.status(400).json({ ok: false, error: 'Недостаточно ресурсов', code: 'not_enough_' + k });
    }
    const now = Math.floor(Date.now() / 1000);
    const transfer = { id: `FD-${now}-${telegramId}-${crypto.randomBytes(4).toString('hex')}`, ...pack, status: 'sent', at: now };

    // Списание и запись о переводе одним обновлением, ДО удалённого кредита.
    for (const k of FEED_KINDS) resources[k] = +((resources[k] || 0) - pack[k]).toFixed(1);
    db.updatePlayer(telegramId, { resources, feedOut: [...(locked.feedOut || []), transfer].slice(-FEED_LOG_KEEP) });

    const r = await feedSettle(telegramId, transfer);
    const after = db.getPlayer(telegramId) || {};
    if (r.status === 'refunded') {
      return res.status(400).json({ ok: false, refunded: true, error: r.error === 'player_not_found' ? 'Сначала зайдите в Basilisk с этого аккаунта' : 'Basilisk отклонил перевод, ресурсы возвращены', resources: after.resources });
    }
    res.json({ ok: true, status: r.status, transferId: transfer.id, sent: pack, feed: r.feed || null, resources: after.resources });
  } finally {
    feedLocks.delete(lockKey);
  }
});

export default router;
