// Partner Tasks API.
//
// Endpoints (all require telegramAuth middleware):
//   GET    /api/tasks                   — list of active tasks + per-player progress
//   POST   /api/tasks/:id/start         — record startedAt, return resolved refUrl
//   POST   /api/tasks/:id/check         — call partner verifyUrl; on success grant chest
//   POST   /api/tasks/:id/open-chest    — open the chest item (consumes 1 from inventory)
//                                         and rolls the loot table for the chest tier
//
// Anti-cheat:
//   - cooldown 30s per task per player on /check
//   - global rate-limit 60 /check requests/hour per player
//   - eligibility (TH≥3, account>24h, deposit≥1 TON) checked at /start and /check
//
// Chests live in player.inventory (`task_chest_<tier>`); see server/items.js.
// Loot tables live in server/tasks.js (CHEST_LOOT_TABLES).

import { Router } from 'express';
import db from '../db.js';
import {
  TASKS_SETTINGS_KEY,
  CHEST_TIERS,
  chestTierToItemId,
  itemIdToChestTier,
  rollChest,
  checkTaskEligibility,
  verifyTaskWithPartner,
  getChestTiers,
  getAllChestLootTables,
} from '../tasks.js';
import { addItems, removeItems, getItemConfig } from '../items.js';
import { assertNotDemo } from '../demo.js';

const router = Router();

// ─── Constants ────────────────────────────────────────────────────────────
const CHECK_COOLDOWN_MS         = 30_000;       // per task, per player
const CHECK_RATE_LIMIT_PER_HOUR = 60;           // per player, all tasks combined

// ─── In-memory rate-limit (reset on restart, fine for MVP) ─────────────────
const checkBuckets = new Map(); // telegramId -> { hourAnchorMs, count }

function rateLimitCheck(tid) {
  const now = Date.now();
  const bucket = checkBuckets.get(tid);
  if (!bucket || now - bucket.hourAnchorMs > 3600_000) {
    checkBuckets.set(tid, { hourAnchorMs: now, count: 1 });
    return { ok: true };
  }
  if (bucket.count >= CHECK_RATE_LIMIT_PER_HOUR) {
    return { ok: false, reason: 'rate_limited', retryAfterSec: Math.ceil((bucket.hourAnchorMs + 3600_000 - now) / 1000) };
  }
  bucket.count += 1;
  return { ok: true };
}

// ─── Helpers ──────────────────────────────────────────────────────────────
function getTid(req) {
  return req.telegramId || null;
}

function getTasksList() {
  const settings = db.getSetting(TASKS_SETTINGS_KEY) || { tasks: [] };
  const tasks = Array.isArray(settings.tasks) ? settings.tasks : [];
  return tasks
    .filter(t => t && t.id && t.enabled)
    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
}

function getTaskById(id) {
  const all = getTasksList();
  return all.find(t => t.id === id) || null;
}

function getPlayerTaskState(player, taskId) {
  const tasks = (player && player.tasks) || {};
  return tasks[taskId] || null;
}

function setPlayerTaskState(player, taskId, patch) {
  const tasks = { ...(player.tasks || {}) };
  tasks[taskId] = { ...(tasks[taskId] || {}), ...patch };
  return tasks;
}

function substituteTgId(url, tgId) {
  return String(url || '').replace(/\{tg_?id\}/gi, encodeURIComponent(tgId));
}

// Build a public, UI-friendly view of all chest tiers + their drop tables.
// Weights from CHEST_LOOT_TABLES are normalized into percentages so the
// frontend can render a "possible drops" hint without doing math.
//
// Drop entries keep the original kind/resKey/partId/countRange/amountRange/
// rarity fields so the client can localize labels (we don't want to send
// pre-translated strings — the client knows the player's language).
function buildPublicTiers() {
  const tiers = getChestTiers();
  const allLoot = getAllChestLootTables();
  return tiers.map(tier => {
    const table = Array.isArray(allLoot[tier.id]) ? allLoot[tier.id] : [];
    const totalWeight = table.reduce((s, b) => s + (Number(b.weight) || 0), 0);
    const drops = table.map(b => {
      const w = Number(b.weight) || 0;
      const pct = totalWeight > 0 ? (w / totalWeight) * 100 : 0;
      // Round to 1 decimal place; tiny non-zero rolls still show as 0.1%
      // rather than 0%.
      const pctRounded = pct > 0 && pct < 0.1 ? 0.1 : Math.round(pct * 10) / 10;
      return {
        kind: b.kind,
        pct: pctRounded,
        resKey: b.resKey,
        partId: b.partId,
        rarity: b.rarity,
        amountRange: b.amountRange,
        countRange: b.countRange,
      };
    });
    return {
      id: tier.id,
      name: tier.name,
      color: tier.color,
      icon: tier.icon,
      description: tier.description,
      drops,
    };
  });
}

function publicTaskShape(task, playerState) {
  return {
    id: task.id,
    partnerId: task.partnerId,
    title: task.title,
    description: task.description,
    imageUrl: task.imageUrl || null,
    refUrl: task.refUrl,                  // raw, frontend doesn't need it pre-substituted
    chestTier: task.chestTier,
    durationHours: task.durationHours || 24,
    requiresPayment: !!task.requiresPayment,
    paymentNote: task.paymentNote || '',
    sortOrder: task.sortOrder || 0,
    state: playerState ? {
      startedAt: playerState.startedAt || 0,
      completedAt: playerState.completedAt || 0,
      lastCheckedAt: playerState.lastCheckedAt || 0,
      attempts: playerState.attempts || 0,
      chestGrantedAt: playerState.chestGrantedAt || 0,
    } : null,
  };
}

// ─── GET / — list ─────────────────────────────────────────────────────────
router.get('/', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'player_not_found' });

  const buildings = db.getPlayerBuildings(tid) || [];
  const eligibility = checkTaskEligibility(player, buildings);

  const tasks = getTasksList().map(t => publicTaskShape(t, getPlayerTaskState(player, t.id)));

  // Inventory of unopened chests, for UI badge.
  const inv = player.inventory || {};
  const chestInventory = {};
  for (const tier of CHEST_TIERS) {
    const itemId = chestTierToItemId(tier);
    if (inv[itemId] > 0) chestInventory[tier] = inv[itemId];
  }

  res.json({
    enabled: true,
    eligibility,
    tasks,
    chestInventory,
    tiers: buildPublicTiers(),
  });
});

// ─── POST /:id/start ──────────────────────────────────────────────────────
router.post('/:id/start', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'player_not_found' });
  if (assertNotDemo(player, res)) return;

  const task = getTaskById(req.params.id);
  if (!task) return res.status(404).json({ error: 'task_not_found' });

  const buildings = db.getPlayerBuildings(tid) || [];
  const elig = checkTaskEligibility(player, buildings);
  if (!elig.ok) return res.status(403).json({ error: 'not_eligible', reason: elig.reason, need: elig.need });

  const state = getPlayerTaskState(player, task.id) || {};

  // Idempotent: if already completed and chest claimed, refuse re-start.
  if (state.completedAt && state.chestGrantedAt) {
    return res.status(409).json({ error: 'already_completed' });
  }

  const now = Math.floor(Date.now() / 1000);
  const newState = setPlayerTaskState(player, task.id, {
    startedAt: state.startedAt || now,
    attempts: state.attempts || 0,
  });
  db.updatePlayer(tid, { tasks: newState });

  res.json({
    ok: true,
    refUrl: substituteTgId(task.refUrl, tid),
    startedAt: newState[task.id].startedAt,
    expiresAt: newState[task.id].startedAt + (task.durationHours || 24) * 3600,
  });
});

// ─── POST /:id/check ──────────────────────────────────────────────────────
router.post('/:id/check', async (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'player_not_found' });
  if (assertNotDemo(player, res)) return;

  const task = getTaskById(req.params.id);
  if (!task) return res.status(404).json({ error: 'task_not_found' });

  const buildings = db.getPlayerBuildings(tid) || [];
  const elig = checkTaskEligibility(player, buildings);
  if (!elig.ok) return res.status(403).json({ error: 'not_eligible', reason: elig.reason, need: elig.need });

  // Rate-limit (per-player, all tasks combined)
  const rl = rateLimitCheck(tid);
  if (!rl.ok) return res.status(429).json({ error: 'rate_limited', retryAfterSec: rl.retryAfterSec });

  let state = getPlayerTaskState(player, task.id) || {};

  // Already completed?
  if (state.completedAt) {
    return res.json({ ok: true, alreadyCompleted: true, chestGranted: !!state.chestGrantedAt });
  }

  // Per-task cooldown
  const lastMs = (state.lastCheckedAt || 0) * 1000;
  if (lastMs && Date.now() - lastMs < CHECK_COOLDOWN_MS) {
    const retryAfterSec = Math.ceil((lastMs + CHECK_COOLDOWN_MS - Date.now()) / 1000);
    return res.status(429).json({ error: 'cooldown', retryAfterSec });
  }

  // Expired window?
  if (state.startedAt && (task.durationHours || 24) > 0) {
    const expiresAt = state.startedAt + (task.durationHours || 24) * 3600;
    if (Math.floor(Date.now() / 1000) > expiresAt) {
      const reset = setPlayerTaskState(player, task.id, {
        startedAt: 0, lastCheckedAt: 0, expiredAt: Math.floor(Date.now() / 1000),
      });
      db.updatePlayer(tid, { tasks: reset });
      return res.status(410).json({ error: 'task_expired' });
    }
  }

  // ── Call partner ──
  const verify = await verifyTaskWithPartner(task, tid);
  const nowSec = Math.floor(Date.now() / 1000);

  if (!verify.ok) {
    const updated = setPlayerTaskState(player, task.id, {
      lastCheckedAt: nowSec,
      attempts: (state.attempts || 0) + 1,
      lastVerifyStatus: verify.status,
    });
    db.updatePlayer(tid, { tasks: updated });
    return res.status(202).json({
      ok: false,
      pending: true,
      reason: 'not_completed_yet',
      partnerStatus: verify.status,
    });
  }

  // ── Success — grant chest ──
  const chestItemId = chestTierToItemId(task.chestTier);
  if (!chestItemId) {
    return res.status(500).json({ error: 'invalid_chest_tier', tier: task.chestTier });
  }
  const newInventory = addItems(player.inventory || {}, chestItemId, 1);
  const updated = setPlayerTaskState(player, task.id, {
    completedAt: nowSec,
    lastCheckedAt: nowSec,
    chestGrantedAt: nowSec,
    attempts: (state.attempts || 0) + 1,
    lastVerifyStatus: verify.status,
  });
  db.updatePlayer(tid, { tasks: updated, inventory: newInventory });

  console.log(`[tasks] ✅ ${tid} completed task=${task.id} (${task.partnerId}) → ${chestItemId} granted`);

  res.json({
    ok: true,
    completed: true,
    chestGranted: { tier: task.chestTier, itemId: chestItemId },
  });
});

// ─── POST /:id/open-chest ─────────────────────────────────────────────────
// Note: we open by chest TIER (not task id), so the route id here is the
// tier slug ('wooden'/'iron'/'silver'). Player must have at least 1 chest
// of that tier in inventory. Each call opens exactly one chest.

router.post('/open-chest/:tier', (req, res) => {
  const tid = getTid(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });

  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'player_not_found' });
  if (assertNotDemo(player, res)) return;

  const tier = req.params.tier;
  if (!CHEST_TIERS.includes(tier)) {
    return res.status(400).json({ error: 'invalid_tier' });
  }

  const itemId = chestTierToItemId(tier);
  const inv = player.inventory || {};
  if ((inv[itemId] || 0) < 1) {
    return res.status(400).json({ error: 'no_chest_in_inventory', tier });
  }

  // Roll loot
  const rolled = rollChest(tier);

  // Apply rewards
  let newInventory = removeItems(inv, itemId, 1);
  if (!newInventory) {
    return res.status(500).json({ error: 'inventory_consume_failed' });
  }

  const updates = { inventory: newInventory };

  // Resource rewards
  for (const r of rolled.rewards) {
    if (r.type === 'resource') {
      const cur = Number(player[r.key] || 0);
      updates[r.key] = cur + r.amount;
    } else if (r.type === 'item') {
      newInventory = addItems(newInventory, r.key, r.amount);
      updates.inventory = newInventory;
    } else if (r.type === 'artifact') {
      const newArtifacts = [...(Array.isArray(player.artifactInventory) ? player.artifactInventory : [])];
      newArtifacts.push(r.instance);
      updates.artifactInventory = newArtifacts;
    }
  }

  // Append a wallet-history-style log entry (under a 'tasks' key, not walletHistory,
  // to avoid mixing with TON flow).
  const taskLog = Array.isArray(player.taskLog) ? player.taskLog : [];
  taskLog.push({
    type: 'chest_open',
    tier,
    rewards: rolled.rewards.map(r => ({
      type: r.type,
      key: r.key || r.kind,
      amount: r.amount || 1,
      rarity: r.rarity,
    })),
    timestamp: Math.floor(Date.now() / 1000),
  });
  // Keep last 200 entries to prevent bloat
  updates.taskLog = taskLog.slice(-200);

  db.updatePlayer(tid, updates);

  console.log(`[tasks] 🎁 ${tid} opened ${tier} chest → ${rolled.label}`);

  res.json({
    ok: true,
    tier,
    rewards: rolled.rewards.map(r => ({
      type: r.type,
      key: r.key || r.kind,
      amount: r.amount || 1,
      rarity: r.rarity,
      // For artifacts, expose minimal display info (kind, rarity)
      kind: r.kind,
    })),
    label: rolled.label,
  });
});

export default router;
