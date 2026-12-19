// Partner Tasks system.
//
// Cross-promotion with other Telegram games / partners. A player completes
// a task in a partner app (open mini-app with their tg_id, perform some
// action, e.g. "catch 4 fish"), Crownville polls the partner's verification
// API, and on success the player receives a chest in their inventory.
//
// Chests are not auto-opened — they live in `player.inventory` as
// `task_chest_<tier>` items. Opening a chest rolls the loot table here.
//
// Feature flag: `TASKS_ENABLED=true` in env. Off by default.
//
// 2026-05-16: tiers and loot tables are now data-driven (admin UI editable).
// Stored in the `settings` table:
//   - settings.chest_tiers       → { tiers: [{ id, name, color, description, icon }, ...] }
//   - settings.chest_loot_tables → { tables: { [tierId]: [{ weight, kind, ... }, ...] } }
// If a key is missing, the hardcoded DEFAULTs below are used as fallback.

import db from './db.js';
import { ARTIFACT_CONFIG, RARITY, newArtifactInstance } from './artifacts.js';

// ── Settings keys ───────────────────────────────────────────────────────────
export const TASKS_SETTINGS_KEY      = 'partner_tasks';
export const CHEST_TIERS_SETTINGS_KEY = 'chest_tiers';
export const CHEST_LOOT_SETTINGS_KEY  = 'chest_loot_tables';

// ── Default tier definitions (used when settings.chest_tiers is empty) ──
export const DEFAULT_CHEST_TIERS = [
  {
    id: 'wooden',
    name: 'Wooden Chest',
    color: '#a87a4a',
    icon: '/uploads/item_chest.png',
    description: 'Awarded for free partner tasks. Contains resources and crafting parts.',
  },
  {
    id: 'iron',
    name: 'Iron Chest',
    color: '#c0c4cc',
    icon: '/uploads/item_chest.png',
    description: 'Awarded for mid-tier partner tasks. Better drops, small artifact chance.',
  },
  {
    id: 'silver',
    name: 'Silver Chest',
    color: '#e8d76a',
    icon: '/uploads/item_chest.png',
    description: 'Awarded for premium partner tasks. Best drops, includes guaranteed parts and rare artifact chance.',
  },
];

// ── Tier helpers (dynamic, settings-backed) ────────────────────────────────
export function getChestTiers() {
  const stored = db.getSetting(CHEST_TIERS_SETTINGS_KEY);
  if (stored && Array.isArray(stored.tiers) && stored.tiers.length > 0) {
    return stored.tiers;
  }
  return DEFAULT_CHEST_TIERS;
}

export function getChestTier(id) {
  return getChestTiers().find(t => t.id === id) || null;
}

export function getChestTierIds() {
  return getChestTiers().map(t => t.id);
}

// Back-compat: many callers still reference `CHEST_TIERS` as a list of slugs.
// We keep the export but proxy it through a getter so it always reflects
// the current settings (admin can add/remove tiers at runtime).
export const CHEST_TIERS = new Proxy([], {
  get(_target, prop) {
    const list = getChestTierIds();
    if (prop === 'length') return list.length;
    if (prop === Symbol.iterator) return list[Symbol.iterator].bind(list);
    if (prop === 'includes' || prop === 'indexOf' || prop === 'map' || prop === 'forEach' || prop === 'filter' || prop === 'find') {
      return list[prop].bind(list);
    }
    if (typeof prop === 'string' && /^\d+$/.test(prop)) return list[Number(prop)];
    return list[prop];
  },
});

export function isTaskChestId(itemId) {
  if (!itemId || typeof itemId !== 'string') return false;
  if (!itemId.startsWith('task_chest_')) return false;
  return getChestTierIds().includes(itemId.slice('task_chest_'.length));
}

export function chestTierToItemId(tier) {
  return getChestTierIds().includes(tier) ? `task_chest_${tier}` : null;
}

export function itemIdToChestTier(itemId) {
  if (!itemId || typeof itemId !== 'string' || !itemId.startsWith('task_chest_')) return null;
  const tier = itemId.slice('task_chest_'.length);
  return getChestTierIds().includes(tier) ? tier : null;
}

// ── Loot tables ─────────────────────────────────────────────────────────────
// Each tier rolls exactly ONE bucket (weighted). Inside the bucket we may
// roll specific items. Resources are integer ranges (random uniform).
// Artifact rolls pick a random kind matching the rarity filter.
//
// Weights are integers; sum doesn't have to equal 100 — they're normalized
// at roll time.
//
// Tuning notes:
//   wooden  — free / quick tasks. Mostly resources, small parts chance.
//   iron    — mid-tier (donation $5–10 in partner). Parts + small artifact.
//   silver  — premium tasks (donation $10+). Parts + good artifact chance.

export const DEFAULT_CHEST_LOOT_TABLES = {
  wooden: [
    { weight: 50, kind: 'resource',   resKey: 'random', amountRange: [5_000, 20_000] },
    { weight: 30, kind: 'craft_part', partId: 'rusty_random',   countRange: [1, 1] },
    { weight: 15, kind: 'craft_part', partId: 'common_part',    countRange: [1, 1] },
    { weight:  5, kind: 'craft_part', partId: 'rare_part',      countRange: [1, 1] },
  ],
  iron: [
    { weight: 25, kind: 'resource',   resKey: 'random', amountRange: [40_000, 100_000] },
    { weight: 30, kind: 'craft_part', partId: 'rusty_random',   countRange: [2, 3] },
    { weight: 25, kind: 'craft_part', partId: 'common_part',    countRange: [1, 2] },
    { weight: 15, kind: 'craft_part', partId: 'rare_part',      countRange: [1, 1] },
    { weight:  5, kind: 'artifact',   rarity: 'common' },
  ],
  silver: [
    { weight: 20, kind: 'resource',   resKey: 'random', amountRange: [80_000, 200_000] },
    { weight: 25, kind: 'craft_part', partId: 'common_part',    countRange: [2, 3] },
    { weight: 25, kind: 'craft_part', partId: 'rare_part',      countRange: [1, 2] },
    { weight: 15, kind: 'craft_part', partId: 'epic_part',      countRange: [1, 1] },
    { weight: 10, kind: 'artifact',   rarity: 'uncommon' },
    { weight:  5, kind: 'artifact',   rarity: 'rare' },
  ],
};

// Back-compat alias for any external import.
export const CHEST_LOOT_TABLES = DEFAULT_CHEST_LOOT_TABLES;

export function getChestLootTable(tier) {
  const stored = db.getSetting(CHEST_LOOT_SETTINGS_KEY);
  if (stored && stored.tables && Array.isArray(stored.tables[tier]) && stored.tables[tier].length > 0) {
    return stored.tables[tier];
  }
  return DEFAULT_CHEST_LOOT_TABLES[tier] || null;
}

export function getAllChestLootTables() {
  const stored = db.getSetting(CHEST_LOOT_SETTINGS_KEY);
  const out = {};
  for (const tierId of getChestTierIds()) {
    out[tierId] = (stored && stored.tables && Array.isArray(stored.tables[tierId]) && stored.tables[tierId].length > 0)
      ? stored.tables[tierId]
      : (DEFAULT_CHEST_LOOT_TABLES[tierId] || []);
  }
  return out;
}

const RUSTY_PARTS = ['rusty_sword', 'rusty_bow', 'rusty_shield', 'rusty_armor', 'rusty_catapult'];
const RES_KEYS    = ['gold', 'food', 'wood', 'ore'];

function pickWeighted(buckets) {
  const total = buckets.reduce((s, b) => s + (b.weight || 0), 0);
  if (total <= 0) return buckets[0];
  let r = Math.random() * total;
  for (const b of buckets) {
    r -= (b.weight || 0);
    if (r < 0) return b;
  }
  return buckets[buckets.length - 1];
}

function pickRange([lo, hi]) {
  return Math.floor(lo + Math.random() * (hi - lo + 1));
}

function pickRandomArtifactByRarity(rarity) {
  const candidates = Object.values(ARTIFACT_CONFIG).filter(a => a.rarity === rarity);
  if (!candidates.length) return null;
  return candidates[Math.floor(Math.random() * candidates.length)];
}

/**
 * Roll a single chest of the given tier. Returns a normalized list of
 * rewards that can be applied to the player record.
 *
 * @param {'wooden'|'iron'|'silver'} tier
 * @returns {{rewards: Array<{type: 'resource'|'item'|'artifact', key?: string, amount?: number, instance?: object, kind?: string, rarity?: string}>, label: string}}
 */
export function rollChest(tier) {
  const table = getChestLootTable(tier);
  if (!table || table.length === 0) throw new Error(`Unknown chest tier: ${tier}`);

  const bucket = pickWeighted(table);
  const rewards = [];
  let label = '';

  if (bucket.kind === 'resource') {
    const key = bucket.resKey === 'random'
      ? RES_KEYS[Math.floor(Math.random() * RES_KEYS.length)]
      : bucket.resKey;
    const amount = pickRange(bucket.amountRange);
    rewards.push({ type: 'resource', key, amount });
    label = `${amount.toLocaleString()} ${key}`;
  } else if (bucket.kind === 'craft_part') {
    const partId = bucket.partId === 'rusty_random'
      ? RUSTY_PARTS[Math.floor(Math.random() * RUSTY_PARTS.length)]
      : bucket.partId;
    const count = pickRange(bucket.countRange);
    rewards.push({ type: 'item', key: partId, amount: count });
    label = `${count}× ${partId}`;
  } else if (bucket.kind === 'artifact') {
    const art = pickRandomArtifactByRarity(bucket.rarity);
    if (!art) {
      // fallback: give a rare part instead
      rewards.push({ type: 'item', key: 'rare_part', amount: 1 });
      label = `1× rare_part (fallback)`;
    } else {
      const inst = newArtifactInstance(art.kind, `task_chest_${tier}`);
      rewards.push({ type: 'artifact', kind: art.kind, instance: inst, rarity: art.rarity });
      label = `Artifact: ${art.name} (${art.rarity})`;
    }
  }

  return { rewards, label, tier };
}

// ── Anti-cheat eligibility ──────────────────────────────────────────────────
// Per user choice: minimum account requirements (TH ≥ 3, age > 24h,
// at least $1 of deposit history) prevent fresh-zero alts from farming.
// Cooldown / rate-limit are handled in the route, not here.

export const TASK_ELIGIBILITY = Object.freeze({
  MIN_TH_LEVEL: 3,
  MIN_ACCOUNT_AGE_SEC: 24 * 3600,
  MIN_DEPOSIT_TON: 1, // approx $1 — at TON market price floor; tune if needed
});

/**
 * Check if a player is eligible to start partner tasks.
 * Returns { ok: boolean, reason?: string }.
 *
 * @param {object} player
 * @param {Array}  buildings  — optional, to read TH level
 */
export function checkTaskEligibility(player, buildings = []) {
  if (!player) return { ok: false, reason: 'no_player' };

  // 1. Account age
  const reg = Number(player.registeredAt || player.createdAt || 0);
  const regSec = reg > 1e12 ? Math.floor(reg / 1000) : reg;
  const nowSec = Math.floor(Date.now() / 1000);
  if (regSec > 0 && (nowSec - regSec) < TASK_ELIGIBILITY.MIN_ACCOUNT_AGE_SEC) {
    return { ok: false, reason: 'account_too_new', need: { type: 'age_h', value: TASK_ELIGIBILITY.MIN_ACCOUNT_AGE_SEC / 3600 } };
  }

  // 2. Townhall level
  let thLevel = 0;
  if (Array.isArray(buildings)) {
    for (const b of buildings) {
      if (b && b.type === 'townhall') {
        thLevel = Math.max(thLevel, Number(b.level || 0));
      }
    }
  }
  if (thLevel < TASK_ELIGIBILITY.MIN_TH_LEVEL) {
    return { ok: false, reason: 'townhall_too_low', need: { type: 'th_level', value: TASK_ELIGIBILITY.MIN_TH_LEVEL } };
  }

  // 3. Deposit history. Prefer fast-path totalDeposited; if absent (imported
  // legacy players don't have this denormalized field), sum completed
  // deposits from walletHistory as a fallback.
  let deposited = Number(player.totalDeposited || 0);
  if (deposited < TASK_ELIGIBILITY.MIN_DEPOSIT_TON
      && Array.isArray(player.walletHistory)) {
    for (const w of player.walletHistory) {
      if (w && w.type === 'deposit' && w.status === 'completed') {
        deposited += Number(w.amount || 0);
      }
    }
  }
  if (deposited < TASK_ELIGIBILITY.MIN_DEPOSIT_TON) {
    return { ok: false, reason: 'no_deposit', need: { type: 'deposit_ton', value: TASK_ELIGIBILITY.MIN_DEPOSIT_TON } };
  }

  return { ok: true };
}

// ── Verify-URL caller ───────────────────────────────────────────────────────
// Calls the partner's verify endpoint with the player's tg_id. Returns
// { ok, status, body }. Conservative timeouts and a single retry on 5xx.

const VERIFY_TIMEOUT_MS  = 5000;
const VERIFY_RETRY_DELAY = 800;

function substituteTgId(url, tgId) {
  return String(url || '').replace(/\{tg_?id\}/gi, encodeURIComponent(tgId));
}

async function fetchWithTimeout(url, opts, timeoutMs) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

/**
 * Hit the partner verify URL. Returns a structured result.
 *
 * @param {object}   task     — task definition with verifyUrl + verifyMethod + expectedStatus
 * @param {string}   tgId     — player's telegram id (string of digits)
 * @param {object}  [opts]    — timeoutMs, retry
 */
export async function verifyTaskWithPartner(task, tgId, opts = {}) {
  const url = substituteTgId(task.verifyUrl, tgId);
  const method = (task.verifyMethod || 'GET').toUpperCase();
  const expected = Number(task.expectedStatus || 200);
  const timeoutMs = opts.timeoutMs || VERIFY_TIMEOUT_MS;

  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchWithTimeout(url, {
        method,
        headers: {
          'User-Agent': 'CrownvilleTasksBot/1.0',
          ...(task.verifyHeaders || {}),
        },
      }, timeoutMs);

      // Read body up to 4KB max (defensive)
      let body = '';
      try { body = (await res.text()).slice(0, 4096); } catch { /* ignore */ }

      const ok = res.status === expected;
      return { ok, status: res.status, body, url };
    } catch (e) {
      lastErr = e;
      // Retry only once on network/timeout errors
      if (attempt === 0) {
        await new Promise(r => setTimeout(r, VERIFY_RETRY_DELAY));
        continue;
      }
    }
  }

  return { ok: false, status: 0, body: '', error: lastErr?.message || 'verify_failed', url };
}

// ── DB helpers (settings-table backed) ──────────────────────────────────────
// We store partner tasks in the `settings` table under key `partner_tasks`
// as an array of task definitions. This keeps the schema unchanged. If the
// admin wants per-task analytics later, we can promote to a real table.
//
// (TASKS_SETTINGS_KEY moved to top of file alongside chest tier keys.)

export function getDefaultTasksSettings() {
  return { tasks: [] };
}

export function getAllPartnerTasks() {
  const stored = db.getSetting(TASKS_SETTINGS_KEY);
  if (stored && Array.isArray(stored.tasks)) return stored.tasks;
  return [];
}

export function savePartnerTasks(tasks) {
  if (!Array.isArray(tasks)) throw new Error('savePartnerTasks: tasks must be array');
  db.setSetting(TASKS_SETTINGS_KEY, { tasks });
  return tasks;
}

export function saveChestTiers(tiers) {
  if (!Array.isArray(tiers)) throw new Error('saveChestTiers: tiers must be array');
  db.setSetting(CHEST_TIERS_SETTINGS_KEY, { tiers });
  return tiers;
}

export function saveChestLootTables(tables) {
  if (!tables || typeof tables !== 'object') throw new Error('saveChestLootTables: tables must be object');
  db.setSetting(CHEST_LOOT_SETTINGS_KEY, { tables });
  return tables;
}

/**
 * @typedef {object} PartnerTask
 * @property {string} id           — slug, unique
 * @property {string} partnerId    — partner slug (e.g. 'cryptocrazy_fishing')
 * @property {string} title
 * @property {string} description
 * @property {string} imageUrl
 * @property {string} refUrl       — with `{tg_id}` placeholder
 * @property {string} verifyUrl    — with `{tg_id}` placeholder
 * @property {string} verifyMethod — 'GET' (default) or 'POST'
 * @property {number} expectedStatus — default 200
 * @property {object} [verifyHeaders]
 * @property {'wooden'|'iron'|'silver'} chestTier
 * @property {number} durationHours — task validity from start
 * @property {boolean} requiresPayment
 * @property {string} [paymentNote]
 * @property {boolean} enabled
 * @property {number} sortOrder
 * @property {number} createdAt    — unix sec
 */
