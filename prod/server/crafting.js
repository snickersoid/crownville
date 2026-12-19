// Crafting module — powers the Forge and Laboratory tabs from the beta
// roadmap M4. Two-stage RNG:
//
//   stage 1 (success/failure): does the craft produce anything at all?
//   stage 2 (quality/output):  which output are we getting?
//
// Inputs live in `player.inventory` (plain item→count map); so do outputs.
// Every recipe has a deterministic shape so the client can render it
// without having to know the internals:
//
//   { id, tab, name, inputs, output, outputAmount, successRate, level }
//
// A recipe is "visible" to a player if their forge/lab is at least `level`.
// All recipes are safe to ship cold — gating is on CRAFTING_ENABLED so we
// can publish the server code first and flip the flag on the beta .env.

import db from './db.js';
import { ARTIFACT_CONFIG, newArtifactInstance, pickRandomArtifactKind } from './artifacts.js';

const RUSTY_PART_IDS = ['rusty_sword', 'rusty_bow', 'rusty_shield', 'rusty_armor', 'rusty_catapult'];

// ── Feature flags ────────────────────────────────────────────────────────

export function isCraftingEnabled() {
  const v = String(process.env.CRAFTING_ENABLED ?? 'false').toLowerCase();
  return v === 'true' || v === '1';
}

function dualRngOn() {
  const v = String(process.env.CRAFT_DUAL_RNG_ENABLED ?? 'true').toLowerCase();
  return v !== 'false' && v !== '0';
}

// ── Recipe catalog ───────────────────────────────────────────────────────

/**
 * `tab` is purely UX — the client uses it to bucket recipes into the
 * Forge vs. Laboratory panels.
 *   - forge: physical parts → stronger parts / starter artifacts
 *   - lab:   alchemical items (rare/epic potions, tincture, etc.)
 *
 * `successRate` is checked by stage-1 RNG when dualRng is on. When off,
 * we treat every craft as 100% success (keeps prod / legacy behaviour).
 *
 * `bonusOutputChance` (optional) is stage-2 — when present, there is that
 * chance that the craft produces `+1` of the output item.
 */
// Design notes (v2):
//   - Every forge recipe that converts raw rusty items into Common Parts
//     consumes 3 items of the SAME type. This keeps the UX uniform — the
//     player always sees "3× → 1×" regardless of which rusty they have.
//   - Rusty items come from Army Exchange (army-cap panel) and from salvaging
//     spare dome items in Warehouse (2026-05-28). No "craft rusty from scratch".
//   - Every recipe also burns a small amount of resources (gold + one
//     material) to make the forge feel like a real workshop instead of a
//     free grinder. Tuned for the beta economy: a top farmer can afford
//     a few crafts per day but not infinite spam.
export const CRAFTING_RECIPES = Object.freeze({
  // ── Forge — parts ladder ──────────────────────────────────────────────
  common_part_from_sword: {
    id: 'common_part_from_sword',
    tab: 'forge',
    name: 'Common Part (from Swords)',
    inputs: { rusty_sword: 3 },
    resourceCost: { gold: 1000, ore: 500 },
    output: 'common_part',
    outputAmount: 1,
    successRate: 0.90,
    bonusOutputChance: 0.15,
    level: 1,
  },
  common_part_from_bow: {
    id: 'common_part_from_bow',
    tab: 'forge',
    name: 'Common Part (from Bows)',
    inputs: { rusty_bow: 3 },
    resourceCost: { gold: 1000, wood: 600 },
    output: 'common_part',
    outputAmount: 1,
    successRate: 0.90,
    bonusOutputChance: 0.15,
    level: 1,
  },
  common_part_from_shield: {
    id: 'common_part_from_shield',
    tab: 'forge',
    name: 'Common Part (from Shields)',
    inputs: { rusty_shield: 3 },
    resourceCost: { gold: 1200, ore: 600 },
    output: 'common_part',
    outputAmount: 1,
    successRate: 0.90,
    bonusOutputChance: 0.15,
    level: 1,
  },
  common_part_from_armor: {
    id: 'common_part_from_armor',
    tab: 'forge',
    name: 'Common Part (from Armor)',
    inputs: { rusty_armor: 3 },
    resourceCost: { gold: 1500, ore: 800 },
    output: 'common_part',
    outputAmount: 1,
    successRate: 0.90,
    bonusOutputChance: 0.15,
    level: 2,
  },
  rare_part_from_common: {
    id: 'rare_part_from_common',
    tab: 'forge',
    name: 'Rare Part',
    inputs: { common_part: 3 },
    resourceCost: { gold: 5000, ore: 2000, wood: 2000 },
    output: 'rare_part',
    outputAmount: 1,
    successRate: 0.65,
    level: 3,
  },
  epic_part_from_rare: {
    id: 'epic_part_from_rare',
    tab: 'forge',
    name: 'Epic Part',
    inputs: { rare_part: 3 },
    resourceCost: { gold: 20000, ore: 8000, wood: 8000 },
    output: 'epic_part',
    outputAmount: 1,
    successRate: 0.40,
    level: 5,
  },

  // ── Lab — potions / tinctures ─────────────────────────────────────────
  small_speedup_potion: {
    id: 'small_speedup_potion',
    tab: 'lab',
    name: 'Small Speedup Potion',
    inputs: { rusty_catapult: 3 },
    resourceCost: { gold: 2000, food: 1000 },
    output: 'speedup_5m',
    outputAmount: 1,
    successRate: 0.95,
    level: 1,
  },
  medium_speedup_potion: {
    id: 'medium_speedup_potion',
    tab: 'lab',
    name: 'Medium Speedup Potion',
    inputs: { common_part: 3 },
    resourceCost: { gold: 8000, food: 3000 },
    output: 'speedup_30m',
    outputAmount: 1,
    successRate: 0.80,
    level: 2,
  },
  production_boost_potion: {
    id: 'production_boost_potion',
    tab: 'lab',
    name: 'Production Boost Potion',
    inputs: { rare_part: 3 },
    resourceCost: { gold: 30000, food: 15000, wood: 5000, ore: 5000 },
    output: 'prod_boost_1h',
    outputAmount: 1,
    successRate: 0.55,
    level: 4,
  },

  // ── Forge — artifacts (common tier) ──────────────────────────────────
  // Produce equippable artifacts that go straight into
  // `player.artifactInventory` (not into the regular inventory).
  // Costs bumped x10 after tester feedback 2026-04-23:
  //   «Стоимость крафта слишком дешевая… добавить 1 или 2 нуля»
  // The dual-RNG system (successRate + optional bonus) already makes
  // crafting a meaningful choice; bumping gold/ore/wood makes the
  // resource sink match the power level of an equipped artifact.
  craft_rusty_sword: {
    id: 'craft_rusty_sword',
    tab: 'forge',
    name: 'Forge: Rusty Sword',
    inputs: { common_part: 2 },
    resourceCost: { gold: 3000, ore: 1500 },
    outputType: 'artifact',
    output: 'rusty_sword',
    outputAmount: 1,
    successRate: 0.90,
    level: 1,
  },
  craft_wooden_shield: {
    id: 'craft_wooden_shield',
    tab: 'forge',
    name: 'Forge: Wooden Shield',
    inputs: { common_part: 2 },
    resourceCost: { gold: 3000, wood: 1500 },
    outputType: 'artifact',
    output: 'wooden_shield',
    outputAmount: 1,
    successRate: 0.90,
    level: 1,
  },
  craft_leather_cap: {
    id: 'craft_leather_cap',
    tab: 'forge',
    name: 'Forge: Leather Cap',
    inputs: { common_part: 3 },
    resourceCost: { gold: 4000, ore: 1000, food: 1000 },
    outputType: 'artifact',
    output: 'leather_cap',
    outputAmount: 1,
    successRate: 0.85,
    level: 2,
  },

  // 2026-05-25: Oleg — sink mixed rusty scrap into random common artifacts.
  // Any combination of rusty parts totalling 30 (sword/bow/shield/armor/catapult).
  artifact_from_rusty_scrap: {
    id: 'artifact_from_rusty_scrap',
    tab: 'forge',
    name: 'Reforge: 30 Rusty Parts → Artifact',
    flexRustyTotal: 30,
    resourceCost: { gold: 5000, ore: 2000 },
    outputType: 'artifact_random',
    outputRarity: 'common',
    outputAmount: 1,
    successRate: 0.75,
    level: 1,
  },

  // ── Lab — artifacts (resource-hero gear, common tier) ────────────────
  craft_farmers_scythe: {
    id: 'craft_farmers_scythe',
    tab: 'lab',
    name: 'Brew: Farmer\u2019s Scythe',
    inputs: { common_part: 2 },
    resourceCost: { gold: 3000, food: 2000 },
    outputType: 'artifact',
    output: 'farmers_scythe',
    outputAmount: 1,
    successRate: 0.90,
    level: 1,
  },
  craft_copper_charm: {
    id: 'craft_copper_charm',
    tab: 'lab',
    name: 'Brew: Copper Charm',
    inputs: { common_part: 3 },
    resourceCost: { gold: 4000, ore: 1200 },
    outputType: 'artifact',
    output: 'copper_charm',
    outputAmount: 1,
    successRate: 0.85,
    level: 2,
  },
});

// ── Helpers ──────────────────────────────────────────────────────────────

function getBuildingLevel(tid, type) {
  const buildings = db.getPlayerBuildings(tid);
  const b = (buildings || []).find((x) => x.type === type);
  return b?.level || 0;
}

export function getVisibleRecipes(tid) {
  const forgeLvl = getBuildingLevel(tid, 'forge');
  const labLvl = getBuildingLevel(tid, 'laboratory');
  const list = [];
  for (const r of Object.values(CRAFTING_RECIPES)) {
    const lvl = r.tab === 'forge' ? forgeLvl : labLvl;
    const out = { ...r };
    // Artifact recipes: attach a small artifact summary so the client
    // can show the real gear name / icon / rarity without having to
    // cross-reference the hero-artifact catalog.
    if (r.outputType === 'artifact') {
      const art = ARTIFACT_CONFIG[r.output];
      if (art) {
        out.outputArtifact = {
          kind: art.kind,
          name: art.name,
          icon: art.icon,
          rarity: art.rarity,
          slot: art.slot,
          heroTypes: art.heroTypes,
          bonuses: art.bonuses,
        };
      }
    }
    if (r.outputType === 'artifact_random') {
      out.outputArtifactPreview = {
        name: 'Random artifact',
        icon: '❖',
        rarity: r.outputRarity || 'common',
      };
    }
    if (lvl >= r.level) list.push({ ...out, unlocked: true });
    else list.push({ ...out, unlocked: false, requiredLevel: r.level });
  }
  return list;
}

function countRustyTotal(inventory) {
  return RUSTY_PART_IDS.reduce((s, id) => s + Number(inventory?.[id] || 0), 0);
}

function consumeRustyTotal(inventory, amount) {
  let left = amount;
  const next = { ...(inventory || {}) };
  const breakdown = {};
  for (const id of RUSTY_PART_IDS) {
    if (left <= 0) break;
    const have = Number(next[id] || 0);
    if (have <= 0) continue;
    const take = Math.min(have, left);
    next[id] = have - take;
    if (next[id] === 0) delete next[id];
    breakdown[id] = take;
    left -= take;
  }
  if (left > 0) return null;
  return { inventory: next, breakdown };
}

function hasInputsForRecipe(inventory, recipe) {
  if (recipe.flexRustyTotal) {
    return countRustyTotal(inventory) >= recipe.flexRustyTotal;
  }
  return hasInputs(inventory, recipe.inputs || {});
}

function hasInputs(inventory, inputs) {
  for (const [k, need] of Object.entries(inputs)) {
    if (Number(inventory?.[k] || 0) < need) return false;
  }
  return true;
}

function consumeInputs(inventory, inputs) {
  const next = { ...(inventory || {}) };
  for (const [k, need] of Object.entries(inputs)) {
    next[k] = Math.max(0, Number(next[k] || 0) - need);
    if (next[k] === 0) delete next[k];
  }
  return next;
}

function addOutput(inventory, key, amount) {
  const next = { ...(inventory || {}) };
  next[key] = Number(next[key] || 0) + amount;
  return next;
}

// ── Public: craft ────────────────────────────────────────────────────────

/**
 * Attempts a craft. Returns a structured result:
 *   { ok: boolean, success: boolean, recipeId, consumed, output, outputAmount,
 *     roll, successRate, inventory }
 *
 * Failure cases return ok=false with error code.
 */
export function craft(tid, recipeId) {
  if (!isCraftingEnabled()) {
    return { ok: false, error: 'crafting_disabled', code: 'FLAG_OFF' };
  }
  const recipe = CRAFTING_RECIPES[recipeId];
  if (!recipe) return { ok: false, error: 'recipe_not_found' };

  const building = recipe.tab === 'forge' ? 'forge' : 'laboratory';
  const lvl = getBuildingLevel(tid, building);
  if (lvl < recipe.level) {
    return { ok: false, error: 'building_level_too_low', required: recipe.level, current: lvl };
  }

  const player = db.getOrCreatePlayer(tid);
  const inventory = player.inventory || {};
  if (!hasInputsForRecipe(inventory, recipe)) {
    return {
      ok: false,
      error: 'insufficient_materials',
      inputs: recipe.inputs,
      flexRustyTotal: recipe.flexRustyTotal,
      rustyHave: recipe.flexRustyTotal ? countRustyTotal(inventory) : undefined,
    };
  }

  // Resource cost check: every craft now also burns gold / food / wood / ore
  // so the forge feels like a workshop, not a free item multiplier.
  const cost = recipe.resourceCost || {};
  const resources = { ...(player.resources || {}) };
  for (const [res, amt] of Object.entries(cost)) {
    if (Number(resources[res] || 0) < amt) {
      return {
        ok: false,
        error: 'insufficient_resources',
        resource: res,
        needed: amt,
        have: Number(resources[res] || 0),
        resourceCost: cost,
      };
    }
  }
  for (const [res, amt] of Object.entries(cost)) {
    resources[res] = Math.max(0, Number(resources[res] || 0) - amt);
  }

  let nextInv = inventory;
  let consumedBreakdown = recipe.inputs || {};
  if (recipe.flexRustyTotal) {
    const consumed = consumeRustyTotal(inventory, recipe.flexRustyTotal);
    if (!consumed) {
      return { ok: false, error: 'insufficient_materials', flexRustyTotal: recipe.flexRustyTotal };
    }
    nextInv = consumed.inventory;
    consumedBreakdown = consumed.breakdown;
  } else {
    nextInv = consumeInputs(inventory, recipe.inputs);
  }

  const successRate = dualRngOn() ? recipe.successRate : 1;
  const roll1 = Math.random();
  const success = roll1 < successRate;

  const isArtifact = recipe.outputType === 'artifact' || recipe.outputType === 'artifact_random';

  let outputAmount = 0;
  let producedArtifacts = [];
  let artifactInventory = Array.isArray(player.artifactInventory)
    ? [...player.artifactInventory]
    : [];

  if (success) {
    outputAmount = recipe.outputAmount;
    if (!isArtifact && recipe.bonusOutputChance && Math.random() < recipe.bonusOutputChance) {
      outputAmount += 1;
    }
    if (isArtifact) {
      const kind = recipe.outputType === 'artifact_random'
        ? pickRandomArtifactKind(recipe.outputRarity || 'common')
        : recipe.output;
      if (!kind || !ARTIFACT_CONFIG[kind]) {
        return { ok: false, error: 'artifact_kind_unknown', kind: kind || recipe.output };
      }
      for (let i = 0; i < outputAmount; i++) {
        const inst = newArtifactInstance(kind, 'forge');
        if (inst) {
          artifactInventory.push(inst);
          producedArtifacts.push(inst);
        }
      }
    } else {
      nextInv = addOutput(nextInv, recipe.output, outputAmount);
    }
  }

  const update = { inventory: nextInv, resources };
  if (isArtifact) update.artifactInventory = artifactInventory;
  // Lifetime craft attempts counter — used by `q_first_craft` quest and
  // generally useful as a per-account engagement metric.
  update.craftCount = Number(player.craftCount || 0) + 1;
  db.updatePlayer(tid, update);

  return {
    ok: true,
    success,
    recipeId,
    consumed: consumedBreakdown,
    resourcesSpent: cost,
    output: success ? (producedArtifacts[0]?.kind || recipe.output) : null,
    outputType: recipe.outputType || 'item',
    outputAmount,
    producedArtifacts: isArtifact ? producedArtifacts : undefined,
    successRate,
    roll: +roll1.toFixed(4),
    inventory: nextInv,
    resources,
    artifactInventory: isArtifact ? artifactInventory : undefined,
  };
}
