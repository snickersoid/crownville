// Demo mode — players who have not paid 2 TON for the starter pack yet.
// They can explore the full game UI, but every action that touches the
// economy (TON deposits/withdrawals, market, clan transfers, paid packs,
// PvP against real players) is blocked on the server.
//
// Activation: when applyPack('starter') succeeds, demo flag is cleared
// and the player becomes a regular paying account.

import db from './db.js';

export const DEMO_DENY_CODE = 'demo_locked';
export const DEMO_DENY_RESPONSE = {
  ok: false,
  error: 'demo_locked',
  message: 'demo_locked',
};

export function isDemo(player) {
  // 2026-08-17 (Олег): ДЕМО отключено полностью — игра открыта для всех.
  // Возвращаем false всегда, чтобы ни один гейт (рынок, клан, PvP-изоляция,
  // кошелёк, рефералка и т.д.) больше не срабатывал. player.demo игнорируется.
  return false;
}

export function assertNotDemo(player, res) {
  if (!isDemo(player)) return false;
  if (res && typeof res.status === 'function') {
    res.status(403).json(DEMO_DENY_RESPONSE);
  }
  return true;
}

// Initial content for demo accounts. Intentionally a strict subset of the
// starter pack so that paying 2 TON later (applyPack('starter')) is still a
// meaningful upgrade (extra resources + items) and never duplicates
// buildings/heroes the demo player already has.
const DEMO_BUILDINGS = [
  { type: 'townhall', level: 1 },
  { type: 'hut', level: 1 },
  { type: 'market', level: 1 },
  { type: 'herohouse', level: 1 },
];
// 2026-08-14 (noob-onboarding audit): the old seed (200 gold / 800 food) was
// below the cost of the very FIRST possible upgrade — Town Hall lv2 gates every
// other building, and its free (no-TON) path costs ~960 gold + 1800 food. So a
// brand-new demo player literally could not perform a single upgrade and stalled
// at 12 gold/hr. Raised so the free early loop (Town Hall 2 → Hut 2 → Market/Mill 2)
// is immediately playable and the game teaches its core loop in session 1.
// Wood/ore stay modest on purpose: building a Sawmill/Mine remains the moment
// the starter pack (2 TON) pays off, so the demo→paid funnel is preserved.
const DEMO_RESOURCES = { gold: 2500, food: 5000, wood: 800, ore: 500 };
const DEMO_HEROES = { hero_food: 1 };
const DEMO_ITEMS = { dome_4h: 1 };

// Idempotent: safe to call repeatedly. Returns true if any change was made.
export function seedDemoPlayer(telegramId) {
  const player = db.getPlayer(telegramId);
  if (!player) return false;
  if (player.demoSeeded) return false;

  const existing = db.getPlayerBuildings(telegramId) || [];
  const usedTypes = new Set(existing.map(b => b.type));

  for (const bDef of DEMO_BUILDINGS) {
    if (usedTypes.has(bDef.type)) continue;
    const usedPositions = new Set(
      (db.getPlayerBuildings(telegramId) || []).map(b => b.position)
    );
    let position = 0;
    while (usedPositions.has(position)) position++;
    const overrides = {};
    if (bDef.level > 1) overrides.level = bDef.level;
    db.addBuilding(telegramId, bDef.type, position, overrides);
  }

  const updates = {};

  const newResources = { ...(player.resources || {}) };
  for (const [res, amount] of Object.entries(DEMO_RESOURCES)) {
    newResources[res] = +((newResources[res] || 0) + amount).toFixed(1);
  }
  updates.resources = newResources;

  const heroes = { ...(player.heroes || {}) };
  for (const [heroId, level] of Object.entries(DEMO_HEROES)) {
    if (!heroes[heroId]) {
      heroes[heroId] = { level, upgrading: false, finishAt: null, startedAt: null };
    }
  }
  updates.heroes = heroes;

  const inv = { ...(player.inventory || {}) };
  for (const [itemId, qty] of Object.entries(DEMO_ITEMS)) {
    inv[itemId] = (inv[itemId] || 0) + qty;
  }
  updates.inventory = inv;

  updates.demoSeeded = true;

  // 2026-08-14 (Oleg): demo mode is gone — never (re)arm the demo flag here.
  // This is just the one-time starter seed for a brand-new full player.
  if (player.demo === true) updates.demo = false;

  // Give them a starter shield so they can't be insta-raided while exploring.
  // 2026-08-14 (Oleg/Монтекристо: «почему у меня купол на 3 дня, я же не новичок»):
  // only for GENUINELY new accounts. Old veterans who hit the seed for the first
  // time (accounts predating the demoSeeded flag) must NOT get a newbie dome.
  // 2026-08-14 (Oleg): новичкам купол на МЕСЯЦ, а не на 3 дня.
  const now = Math.floor(Date.now() / 1000);
  const NEWBIE_DOME_SEC = 30 * 24 * 3600;
  const isFreshAccount = !player.createdAt || (now - player.createdAt) < 3 * 24 * 3600;
  if (isFreshAccount) {
    const currentDome = player.domeExpiresAt || 0;
    if (currentDome < now + NEWBIE_DOME_SEC) {
      updates.domeExpiresAt = now + NEWBIE_DOME_SEC;
    }
  }

  db.updatePlayer(telegramId, updates);
  return true;
}

// Called from packs.applyPack('starter') after the pack has been credited.
// Clears the demo flag in-place; caller is responsible for persisting.
export function activateAccount(player) {
  if (!player) return;
  player.demo = false;
}

export default {
  DEMO_DENY_CODE,
  DEMO_DENY_RESPONSE,
  isDemo,
  assertNotDemo,
  seedDemoPlayer,
  activateAccount,
};
