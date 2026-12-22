import { faucetClosed } from '../faucets.js'; // РАЗДАЧИ-1212
import { Router } from 'express';
import db from '../db.js';
import { readFileSync as _readFileSyncMR } from 'node:fs';
import {
  SLOT_DEFS,
  SLOT_BY_ID,
  RARITY,
  ARTIFACT_CONFIG,
  SET_BONUSES,
  SHOP_PRICES,
  getArtifactByKind,
  isProtectedPrizeArtifact,
  isSlotCompatible,
  isHeroCompatible,
  getSlotsForHero,
  HYDRA_SLOT_HEROES,
  listArtifactsForShop,
  newArtifactInstance,
  countEquippedBySetId,
  buildBonusStackBuckets,
  getSetBonuses,
  getFullKitStatus,
  getFullKitBonuses,
} from '../artifacts.js';
import {
  HERO_CONFIG,
  getHeroUnlockedSlots,
  computeHeroPortraitStats,
  getPlayerHeroBonuses,
} from '../heroes.js';
import { getResearchBonuses } from '../research.js';
import { getClanBonuses } from '../clan-research.js';
import { addSpendEntry } from '../wallet-history.js';
import { randomBytes } from 'node:crypto';
import { toNano } from '@ton/core';
import { hydraCrownComment, hydraInvoiceOf } from '../tx-comments.js';
import { getPayoutWalletAddress } from '../wallet.js';
import { crownPriceFor, playerCrownWallet, jettonTransferPayload, fetchCrownIncoming, friendly, PAYOUTS_FALLBACK, JETTON_MSG_TON } from '../hydra-crown-chain.js';
import { assertNotDemo } from '../demo.js';
import { deliverBasiliskUnitToBasilisk } from '../fair.js';
import { getReliktRentalGrant, getReliktRentalGrants, isReliktListedForSale, refreshReliktRentalOverlay, refreshReliktOwnershipOverlay, refreshReliktForSaleOverlay, isReliktLocked, reliktRestoreHeroId, reliktMediumUrl, hasNftReliktSword, hasNftReliktShield, reliktKindsFor } from '../nft-relikt.js';
import { creditSystem, takePlatformFeeTon } from '../system-treasury.js';
import { notifyPlayer } from '../notify.js';

const router = Router();

function getAuthTelegramId(req) {
  return req.telegramId || null;
}

function ensureInventory(player) {
  if (!Array.isArray(player.artifactInventory)) player.artifactInventory = [];
  if (!player.heroes) player.heroes = {};
  for (const h of Object.values(player.heroes)) {
    if (!h.artifacts || typeof h.artifacts !== 'object') h.artifacts = {};
  }
  return player.artifactInventory;
}

function findInstance(player, instanceId) {
  return (player.artifactInventory || []).find((i) => i.instanceId === instanceId) || null;
}

// The dedicated HydraNFT slots (hydra_a/hydra_b) were removed (Oleg reverted them
// same day, 2026-08-30). Any HydraNFT still referenced in those now-nonexistent
// slots would be stuck as invisibly-equipped, so drop the equip reference on ALL
// heroes — the instance stays in inventory and returns to the pool.
function reconcileHydraSlotHeroes(player) {
  let changed = false;
  for (const h of Object.values(player.heroes || {})) {
    if (!h?.artifacts) continue;
    for (const slotId of ['hydra_a', 'hydra_b']) {
      if (h.artifacts[slotId]) { delete h.artifacts[slotId]; changed = true; }
    }
  }
  return changed;
}

// Returns the hero that currently holds the given artifact instance, or null.
function findHeroHoldingInstance(player, instanceId) {
  for (const [heroId, h] of Object.entries(player.heroes || {})) {
    for (const [slotId, inst] of Object.entries(h.artifacts || {})) {
      if (inst === instanceId) return { heroId, slotId };
    }
  }
  return null;
}

// Sum set-bonus progress: map setId → { pieces, nextStage, stages[] }
function computeSetSummary(player) {
  const counts = countEquippedBySetId(player.heroes || {}, player.artifactInventory || []);
  const out = {};
  for (const [setId, def] of Object.entries(SET_BONUSES)) {
    const pieces = counts[setId] || 0;
    const activeStage = def.stages.filter((s) => pieces >= s.pieces).pop() || null;
    out[setId] = {
      name: def.name,
      description: def.description,
      pieces,
      stages: def.stages,
      activeStage,
    };
  }
  return out;
}

// ─── GET /api/hero/artifacts ─────────────────────────────────────────────────
// Full inventory + equip + shop + set info.
router.get('/artifacts', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  ensureInventory(player);
  // Само-доставка арендованных NFT: если оплаченная аренда не «прилетела» в склад
  // (потерянное обновление на фоне активной игры) — восстанавливаем из escrow-лота.
  try { ensureRentedInDelivered(player, tid, loadRentals(), Math.floor(Date.now() / 1000)); } catch (e) { console.error('[artifact-rental] ensureRentedInDelivered:', e.message); }
  // Heroes that gained dedicated HydraNFT slots lose their shield/chest slots —
  // free any gear stranded there back into inventory so it isn't stuck.
  if (reconcileHydraSlotHeroes(player)) db._writePlayer(tid);

  const researchBonuses = getResearchBonuses(player.research || {});

  // Per-hero data (portrait stats + unlocked slots)
  const heroes = {};
  for (const [heroId, heroCfg] of Object.entries(HERO_CONFIG)) {
    const hState = player.heroes[heroId] || { level: 0, artifacts: {} };
    const unlocked = getHeroUnlockedSlots(hState, researchBonuses, heroId);
    const portrait = computeHeroPortraitStats(hState, heroCfg, researchBonuses, player.artifactInventory);
    heroes[heroId] = {
      level: hState.level || 0,
      type: heroCfg.type,
      researchKey: heroCfg.researchKey,
      unlockedSlots: unlocked,
      slots: getSlotsForHero(heroId),
      artifacts: hState.artifacts || {},
      portrait,
    };
  }

  // Artifact shop is env-gated. Enabled on prod since 2026-05-05 along
  // with ARTIFACT_POWER_MULT=1.0 (deterministic balance philosophy).
  // The flag is kept so we can shut the shop fast if a pricing or
  // exploit issue pops up — `shopEnabled=false` tells the client to hide
  // the "Shop" tab entirely.
  const shopEnabled = String(process.env.ARTIFACT_SHOP_ENABLED || 'false').toLowerCase() === 'true';

  // Bucketed bonus stack for the "effective gain" tooltip on artifact
  // cards (Zarya 2026-05-13 — partner saw +22% artifact only nudge his
  // gold/min from 66 to 67, because additive stacking against ~1300%
  // existing bonuses turns +22 into a +1.5% relative gain). The client
  // uses these stacks to render "+22% (≈ +1.5% к твоей добыче)" so
  // late-game players understand why a marginal bonus feels small.
  const heroBonuses = getPlayerHeroBonuses(player, researchBonuses);
  const clanBonuses = getClanBonuses(tid) || {};
  const setBonuses  = getSetBonuses(player.heroes || {}, player.artifactInventory || []);
  const fullKitBonuses = getFullKitBonuses(player.heroes || {}, player.artifactInventory || []);
  const merged = {};
  for (const src of [researchBonuses, heroBonuses, clanBonuses, setBonuses, fullKitBonuses]) {
    for (const [k, v] of Object.entries(src || {})) {
      merged[k] = (merged[k] || 0) + v;
    }
  }
  const bonusStack = buildBonusStackBuckets(merged);

  res.json({
    slots: SLOT_DEFS,
    rarities: RARITY,
    inventory: player.artifactInventory,
    catalog: ARTIFACT_CONFIG,
    melt: { mode: meltMode(), per: meltRewardPerLegendary() },
    shopEnabled,
    shop: shopEnabled ? listArtifactsForShop() : [],
    shopPrices: shopEnabled ? SHOP_PRICES : {},
    sets: computeSetSummary(player),
    fullKit: getFullKitStatus(player.heroes || {}, player.artifactInventory || []),
    heroes,
    bonusStack,
    forgeRates: getForgeSuccessRates(),
  });
});

// ─── POST /api/hero/equip ────────────────────────────────────────────────────
// Body: { heroId, slotId, instanceId }
router.post('/equip', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  ensureInventory(player);

  const { heroId, slotId, instanceId } = req.body || {};
  if (!heroId || !slotId || !instanceId) return res.status(400).json({ error: 'heroId, slotId, instanceId required' });

  const heroCfg = HERO_CONFIG[heroId];
  if (!heroCfg) return res.status(400).json({ error: 'Unknown hero' });
  const hState = player.heroes[heroId];
  if (!hState || !hState.level || hState.level <= 0) return res.status(400).json({ error: 'Hero is not recruited' });

  const slotDef = SLOT_BY_ID[slotId];
  if (!slotDef) return res.status(400).json({ error: 'Unknown slot' });
  // CHATBUG-1212: закрытого героя (Дом героев ниже нужного) можно открыть и снять с него вещи, но не надевать.
  const houseLevel = Math.max(0, ...db.getPlayerBuildings(tid).filter((b) => b.type === 'herohouse').map((b) => b.level || 1));
  if (houseLevel < (heroCfg.requiredBuildingLevel || 0)) {
    return res.status(400).json({ error: `Hero is locked: Hero House level ${heroCfg.requiredBuildingLevel} required`, code: 'hero_locked' });
  }

  const researchBonuses = getResearchBonuses(player.research || {});
  const unlocked = getHeroUnlockedSlots(hState, researchBonuses, heroId);
  if (!unlocked.includes(slotId)) {
    return res.status(400).json({ error: `Slot ${slotId} locked (needs hero lv ${slotDef.minHeroLevel})` });
  }

  const inst = findInstance(player, instanceId);
  if (!inst) return res.status(404).json({ error: 'Artifact not in inventory' });
  if (isProtectedPrizeArtifact(inst.kind)) {
    return res.status(400).json({ error: 'This prize cannot be equipped' });
  }

  // HydraNFT are apex artifacts (Oleg 2026-08-30): every gradation may be worn
  // on ANY hero. A dedicated HydraNFT slot takes any HydraNFT. In a regular slot
  // a HydraNFT only needs to match its natural slot (crown_scepter→weapon,
  // crown_shield→shield, …) and IGNORES hero-type compatibility, so e.g. a
  // resource hero can equip the combat weapon HydraNFT. Regular gear still obeys
  // both slot and hero-type checks.
  if (slotDef.hydra) {
    if (!inst.hydraNft) {
      return res.status(400).json({ error: 'Only HydraNFT fits this slot', code: 'HYDRA_SLOT_ONLY' });
    }
  } else if (inst.hydraNft) {
    if (!isSlotCompatible(inst.kind, slotId)) {
      return res.status(400).json({ error: `HydraNFT ${inst.kind} cannot fit into ${slotId}`, code: 'HYDRA_WRONG_SLOT' });
    }
  } else {
    if (!isSlotCompatible(inst.kind, slotId)) {
      return res.status(400).json({ error: `Artifact ${inst.kind} cannot fit into ${slotId}` });
    }
    if (!isHeroCompatible(inst.kind, heroCfg.type)) {
      return res.status(400).json({ error: `Artifact ${inst.kind} is not compatible with ${heroCfg.type} heroes` });
    }
  }

  // If this instance is already equipped anywhere — unequip first.
  const holder = findHeroHoldingInstance(player, instanceId);
  if (holder) {
    delete player.heroes[holder.heroId].artifacts[holder.slotId];
  }

  if (!hState.artifacts) hState.artifacts = {};
  // Swap out whatever was there (returns to inventory).
  hState.artifacts[slotId] = instanceId;

  db._writePlayer(tid);
  res.json({
    ok: true,
    heroId,
    slotId,
    instanceId,
    heroes: player.heroes,
    inventory: player.artifactInventory,
  });
});

// ─── POST /api/hero/unequip ─────────────────────────────────────────────────
// Body: { heroId, slotId }
router.post('/unequip', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  ensureInventory(player);

  const { heroId, slotId } = req.body || {};
  if (!heroId || !slotId) return res.status(400).json({ error: 'heroId, slotId required' });

  const hState = player.heroes?.[heroId];
  if (!hState?.artifacts || !hState.artifacts[slotId]) {
    return res.status(400).json({ error: 'Nothing equipped in that slot' });
  }
  delete hState.artifacts[slotId];
  db._writePlayer(tid);
  res.json({ ok: true, heroId, slotId, heroes: player.heroes, inventory: player.artifactInventory });
});

// ─── POST /api/hero/relikt/equip ─────────────────────────────────────────────
// Надеть/снять NFT Relikt на героя (слот). Body: { heroId } — пусто/null снимает.
router.post('/relikt/equip', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });

  const { heroId } = req.body || {};
  if (heroId) {
    // Реликт заложен в кредит / сдан в аренду — надеть на героя нельзя (он «не у владельца»).
    if (isReliktLocked(player)) {
      return res.status(409).json({ error: 'NFT Relikt сейчас в залоге или аренде — надеть нельзя', code: 'RELIKT_LOCKED' });
    }
    const hState = player.heroes?.[heroId];
    if (!hState || (hState.level || 0) < 1) {
      return res.status(400).json({ error: 'Hero is not recruited' });
    }
    player.reliktEquippedHero = heroId;
  } else {
    player.reliktEquippedHero = null;
  }
  db._writePlayer(tid);
  res.json({ ok: true, reliktEquippedHero: player.reliktEquippedHero || null });
});

// ─── POST /api/hero/relikt/active ─────────────────────────────────────────────
// Выбрать активный реликт (меч/щит) для тех, кто владеет ОБОИМИ. Body: { kind }.
router.post('/relikt/active', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'player not found' });
  const kind = (req.body && req.body.kind) === 'shield' ? 'shield' : 'sword';
  const uns = [player.username, player.basiliskLinkUsername];
  if (!hasNftReliktSword(String(tid)) || !hasNftReliktShield(String(tid), uns)) {
    return res.status(409).json({ error: 'Нужно владеть и мечом, и щитом, чтобы переключаться', code: 'RELIKT_NEED_BOTH' });
  }
  player.reliktActiveKind = kind;
  db.updatePlayer(tid, { reliktActiveKind: kind });
  res.json({ ok: true, reliktKinds: reliktKindsFor(player, uns) });
});

// ─── POST /api/hero/shop/buy ─────────────────────────────────────────────────
// Body: { kind }
// Charges the player the configured rarity price and adds the artifact to
// their inventory.
router.post('/shop/buy', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  if (assertNotDemo(player, res)) return;
  ensureInventory(player);

  // Defense-in-depth: even though the catalog endpoint already gates
  // visibility on `shopEnabled`, refuse buys on the server side too in
  // case a stale client bypasses the UI. Live setting is normally on.
  const shopEnabled = String(process.env.ARTIFACT_SHOP_ENABLED || 'false').toLowerCase() === 'true';
  if (!shopEnabled) {
    return res.status(403).json({ error: 'Artifact shop is currently closed', code: 'ARTIFACT_SHOP_DISABLED' });
  }

  const { kind } = req.body || {};
  const art = getArtifactByKind(kind);
  if (!art) return res.status(400).json({ error: 'Unknown artifact' });
  const price = SHOP_PRICES[art.rarity];
  if (!price) return res.status(400).json({ error: 'Artifact is not available in shop (drop/forge/NFT only)' });

  // Resource check
  const r = player.resources || {};
  for (const [k, v] of Object.entries(price.resources || {})) {
    if ((r[k] || 0) < v) return res.status(400).json({ error: `Not enough ${k}` });
  }
  const tonCost = Number(price.ton) || 0;
  // Olegka 2026-09-20: компенсационный (игровой) TON — player.lockedTons — НЕЛЬЗЯ
  // тратить на выкуп артефактов. Разрешено только на прокачки героев, ускорения
  // зданий и улучшения прокачек. Магазин артефактов оплачивается ТОЛЬКО реальным
  // (не компенсационным) TON = tons - lockedTons (как аренда артефакта ниже).
  const lockedTon = Math.max(0, Number(player.lockedTons) || 0);
  const spendableTon = Math.max(0, +(((Number(player.tons) || 0) - lockedTon)).toFixed(6));
  if (tonCost > 0 && spendableTon < tonCost) {
    return res.status(400).json({ error: `Компенсационным GRAM нельзя выкупать артефакты. Нужно ${tonCost} реального GRAM, доступно ${spendableTon.toFixed(2)}`, code: 'COMP_TON_NOT_ALLOWED', need: tonCost, have: spendableTon });
  }

  // Charge
  if (!player.resources) player.resources = {};
  for (const [k, v] of Object.entries(price.resources || {})) {
    player.resources[k] = Math.max(0, (player.resources[k] || 0) - v);
  }
  if (tonCost > 0) {
    // Списываем из ПОЛНОГО баланса; т.к. tonCost ≤ (tons-locked), бронь цела.
    player.tons = Math.max(0, (Number(player.tons) || 0) - tonCost);
    try {
      player.walletHistory = addSpendEntry(player, { type: 'artifact_shop', amount: tonCost, note: `Buy ${kind}` });
    } catch (e) { console.error('[hero/shop/buy] walletHistory:', e.message); }
  }

  const inst = newArtifactInstance(kind, 'shop');
  player.artifactInventory.push(inst);
  db._writePlayer(tid);
  res.json({ ok: true, instance: inst, tons: player.tons, resources: player.resources, inventory: player.artifactInventory });
});

// ─── POST /api/hero/forge ────────────────────────────────────────────────────
// Body: { instanceIds: [N ids] } where N = RARITY[rarity].forgeInputCount
// Burns N artifacts of the same rarity. With CRAFT_DUAL_RNG_ENABLED=true
// (default), the forge uses two rolls:
//   RNG1 — success vs. failure. Failure burns inputs without producing an
//          output (configurable per-tier below).
//   RNG2 — on success, pick a random artifact at the next rarity tier.
// With the flag off, we keep the old "always succeed" behaviour so prod
// stays untouched.
// Fusion success rates for combining N same-rarity artifacts into one of
// the next tier. common→uncommon is always guaranteed; each step above it
// introduces a real chance of burning the inputs without output. Values
// are env-overridable so we can re-balance without a redeploy.
// Clamp to [0, 1] with a defined fallback so a typo in env (NaN) never
// degenerates into "always fail" or "always succeed".
function _forgeRate(envName, fallback) {
  const raw = process.env[envName];
  const n = raw == null || raw === '' ? fallback : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}
const FORGE_SUCCESS_RATES = {
  common:   _forgeRate('FORGE_RATE_COMMON',   1.00), // → uncommon
  uncommon: _forgeRate('FORGE_RATE_UNCOMMON', 0.90), // → rare
  rare:     _forgeRate('FORGE_RATE_RARE',     0.70), // → epic
  epic:     _forgeRate('FORGE_RATE_EPIC',     0.50), // → legendary
};

function isDualRngEnabled() {
  // Default ON on prod — failures need to be real for forge economy to
  // stay honest. Can still be forced off with CRAFT_DUAL_RNG_ENABLED=false
  // if something regresses.
  const v = String(process.env.CRAFT_DUAL_RNG_ENABLED ?? 'true').toLowerCase();
  return v === 'true' || v === '1';
}

// Exposed to clients so the Forge tab in HeroArtifacts can show the
// success % before the player taps "Combine".
export function getForgeSuccessRates() {
  return { ...FORGE_SUCCESS_RATES, enabled: isDualRngEnabled() };
}

router.post('/forge', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  ensureInventory(player);

  const { instanceIds } = req.body || {};
  if (!Array.isArray(instanceIds) || instanceIds.length < 1) {
    return res.status(400).json({ error: 'instanceIds required' });
  }
  if (new Set(instanceIds).size !== instanceIds.length) {
    return res.status(400).json({ error: 'Duplicate instance IDs' });
  }

  const instances = instanceIds.map((id) => findInstance(player, id));
  if (instances.some((i) => !i)) return res.status(400).json({ error: 'Some instances not found' });

  if (instances.some((i) => isProtectedPrizeArtifact(i.kind))) {
    return res.status(400).json({ error: 'Prize artifacts cannot be forged' });
  }

  for (const id of instanceIds) {
    if (findHeroHoldingInstance(player, id)) {
      return res.status(400).json({ error: `Unequip artifact first: ${id}` });
    }
  }

  const rarities = instances.map((i) => ARTIFACT_CONFIG[i.kind]?.rarity);
  if (rarities.some((r) => !r)) return res.status(400).json({ error: 'Corrupted artifact data' });
  const firstRar = rarities[0];
  if (!rarities.every((r) => r === firstRar)) {
    return res.status(400).json({ error: 'All artifacts must share the same rarity' });
  }

  const required = Number(RARITY[firstRar]?.forgeInputCount || 0);
  if (required <= 0) {
    return res.status(400).json({ error: 'Cannot forge at this rarity tier' });
  }
  if (instanceIds.length !== required) {
    return res.status(400).json({ error: `Exactly ${required} instances required for ${firstRar}` });
  }

  const rarityOrder = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
  const idx = rarityOrder.indexOf(firstRar);
  if (idx < 0 || idx >= rarityOrder.length - 1) {
    return res.status(400).json({ error: 'Cannot forge at this rarity tier' });
  }
  const nextRar = rarityOrder[idx + 1];

  // Roll 1 — success vs. failure.
  const successRate = isDualRngEnabled()
    ? (FORGE_SUCCESS_RATES[firstRar] ?? 1)
    : 1;
  const roll1 = Math.random();
  const success = roll1 < successRate;

  // Burn inputs in both branches — failure still costs the materials.
  player.artifactInventory = player.artifactInventory.filter((i) => !instanceIds.includes(i.instanceId));

  if (!success) {
    console.log(`[hero-forge] ${tid} FAIL ${firstRar}→${nextRar} roll=${roll1.toFixed(3)} rate=${successRate}`);
    db._writePlayer(tid);
    return res.json({
      ok: true,
      success: false,
      rarity: nextRar,
      successRate,
      roll: +roll1.toFixed(4),
      inventory: player.artifactInventory,
      message: 'Forge failed — materials consumed',
    });
  }

  // Roll 2 — pick a random artifact at the next rarity.
  const candidates = Object.values(ARTIFACT_CONFIG).filter((a) => a.rarity === nextRar && !a.giftPrize);
  if (!candidates.length) return res.status(400).json({ error: 'No artifacts at next tier' });
  const picked = candidates[Math.floor(Math.random() * candidates.length)];

  const newInst = newArtifactInstance(picked.kind, 'forge');
  player.artifactInventory.push(newInst);

  console.log(`[hero-forge] ${tid} OK ${firstRar}→${nextRar} kind=${picked.kind} roll=${roll1.toFixed(3)} rate=${successRate}`);
  db._writePlayer(tid);
  res.json({
    ok: true,
    success: true,
    rarity: nextRar,
    successRate,
    roll: +roll1.toFixed(4),
    instance: newInst,
    inventory: player.artifactInventory,
  });
});

// ─── POST /api/hero/forge-all ────────────────────────────────────────────────
// Body: { rarity } — forge EVERY eligible artifact of that rarity in one call.
// Players accumulate hundreds of low-tier drops; combining them three at a time
// through the regular /forge endpoint is tedious (Zarya 2026-06-30 — «народ
// тратит кучу времени крафтить по одному»). This batches as many fusions as the
// inventory allows: floor(eligible / forgeInputCount) attempts, each with the
// same per-tier RNG as the single-craft path. Equipped, prize and leftover
// (count % N) items are untouched.
router.post('/forge-all', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  ensureInventory(player);

  const rarityOrder = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
  const rarity = String(req.body?.rarity || '');
  const idx = rarityOrder.indexOf(rarity);
  if (idx < 0 || idx >= rarityOrder.length - 1) {
    return res.status(400).json({ error: 'Cannot forge at this rarity tier' });
  }
  const required = Number(RARITY[rarity]?.forgeInputCount || 0);
  if (required <= 0) {
    return res.status(400).json({ error: 'Cannot forge at this rarity tier' });
  }
  const nextRar = rarityOrder[idx + 1];

  // Build the set of instanceIds currently equipped on any hero so we never
  // burn gear a player is actively using.
  const equippedIds = new Set();
  for (const h of Object.values(player.heroes || {})) {
    for (const inst of Object.values(h?.artifacts || {})) {
      if (inst) equippedIds.add(inst);
    }
  }

  // Eligible pool: matching rarity, not equipped, not a protected prize.
  const pool = (player.artifactInventory || []).filter((i) => {
    const art = ARTIFACT_CONFIG[i.kind];
    if (!art || art.rarity !== rarity) return false;
    if (isProtectedPrizeArtifact(i.kind)) return false;
    if (equippedIds.has(i.instanceId)) return false;
    return true;
  });

  const batches = Math.floor(pool.length / required);
  if (batches < 1) {
    return res.status(400).json({
      error: 'not_enough_materials',
      rarity,
      required,
      have: pool.length,
    });
  }
  // Safety cap so a corrupted/huge inventory can't spin the event loop.
  const MAX_BATCHES = 1000;
  const doBatches = Math.min(batches, MAX_BATCHES);

  const successRate = isDualRngEnabled()
    ? (FORGE_SUCCESS_RATES[rarity] ?? 1)
    : 1;

  // Consume exactly doBatches * required inputs from the front of the pool.
  const consumeIds = new Set(pool.slice(0, doBatches * required).map((i) => i.instanceId));
  player.artifactInventory = player.artifactInventory.filter((i) => !consumeIds.has(i.instanceId));

  const candidates = Object.values(ARTIFACT_CONFIG).filter((a) => a.rarity === nextRar && !a.giftPrize);
  if (!candidates.length) return res.status(400).json({ error: 'No artifacts at next tier' });

  let successes = 0;
  let fails = 0;
  const producedCounts = {};
  for (let b = 0; b < doBatches; b++) {
    if (Math.random() < successRate) {
      const picked = candidates[Math.floor(Math.random() * candidates.length)];
      const newInst = newArtifactInstance(picked.kind, 'forge');
      player.artifactInventory.push(newInst);
      producedCounts[picked.kind] = (producedCounts[picked.kind] || 0) + 1;
      successes++;
    } else {
      fails++;
    }
  }

  console.log(`[hero-forge-all] ${tid} ${rarity}→${nextRar} batches=${doBatches} ok=${successes} fail=${fails} consumed=${consumeIds.size}`);
  db._writePlayer(tid);
  res.json({
    ok: true,
    rarity,
    nextRarity: nextRar,
    batches: doBatches,
    consumed: consumeIds.size,
    successes,
    fails,
    successRate,
    producedCounts,
    leftover: pool.length - doBatches * required,
    inventory: player.artifactInventory,
  });
});

// Burn 3 legendary artifacts → 1 random legendary (100% success).
// Pre-NFT supply sink: players consolidate duplicate legendaries before
// the item market / NFT launch (Pavel 2026-06).
const LEGENDARY_BURN_COUNT = 3;

router.post('/burn-legendary', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  ensureInventory(player);

  const { instanceIds } = req.body || {};
  if (!Array.isArray(instanceIds) || instanceIds.length !== LEGENDARY_BURN_COUNT) {
    return res.status(400).json({ error: `Exactly ${LEGENDARY_BURN_COUNT} legendary instances required` });
  }
  if (new Set(instanceIds).size !== instanceIds.length) {
    return res.status(400).json({ error: 'Duplicate instance IDs' });
  }

  const instances = instanceIds.map((id) => findInstance(player, id));
  if (instances.some((i) => !i)) return res.status(400).json({ error: 'Some instances not found' });

  for (const id of instanceIds) {
    if (findHeroHoldingInstance(player, id)) {
      return res.status(400).json({ error: `Unequip artifact first: ${id}` });
    }
  }

  for (const inst of instances) {
    const rar = ARTIFACT_CONFIG[inst.kind]?.rarity;
    if (rar !== 'legendary') {
      return res.status(400).json({ error: 'All artifacts must be legendary' });
    }
    if (isProtectedPrizeArtifact(inst.kind)) {
      return res.status(400).json({ error: 'Prize artifacts cannot be burned' });
    }
  }

  player.artifactInventory = player.artifactInventory.filter((i) => !instanceIds.includes(i.instanceId));

  const candidates = Object.values(ARTIFACT_CONFIG).filter((a) => a.rarity === 'legendary' && !a.giftPrize);
  if (!candidates.length) return res.status(400).json({ error: 'No legendary artifacts configured' });
  const picked = candidates[Math.floor(Math.random() * candidates.length)];
  const newInst = newArtifactInstance(picked.kind, 'legendary_burn');

  player.artifactInventory.push(newInst);
  console.log(`[hero-burn] ${tid} burned 3 legendaries → ${picked.kind}`);
  db._writePlayer(tid);
  res.json({
    ok: true,
    success: true,
    rarity: 'legendary',
    instance: newInst,
    inventory: player.artifactInventory,
  });
});

// Melt legendary → resources (supply sink). 2026-07-01: legendaries flooded the
// market and became worthless; this gives a guaranteed resource FLOOR for each
// legendary destroyed, so players remove them from circulation instead of
// dumping them cheap. Rewards resources only (no TON / no crafting parts) so it
// can't feed back into forging more legendaries. Configurable via env.
// MELT-SWITCH 12.12: переключатель переплавки (env LEGENDARY_MELT_MODE в docker-compose.yml).
// full (по умолчанию, как было) | cut10 (ресурсов в 10 раз меньше) | off (переплавка выключена).
function meltMode() {
  const m = String(process.env.LEGENDARY_MELT_MODE || 'full').trim().toLowerCase();
  return m === 'cut10' || m === 'off' ? m : 'full';
}
function meltRewardPerLegendary() {
  const k = meltMode() === 'cut10' ? 0.1 : 1;
  const g = Number(process.env.LEGENDARY_MELT_GOLD);
  const f = Number(process.env.LEGENDARY_MELT_FOOD);
  const w = Number(process.env.LEGENDARY_MELT_WOOD);
  const o = Number(process.env.LEGENDARY_MELT_ORE);
  return {
    gold: Math.floor((Number.isFinite(g) && g >= 0 ? g : 25000) * k),
    food: Math.floor((Number.isFinite(f) && f >= 0 ? f : 20000) * k),
    wood: Math.floor((Number.isFinite(w) && w >= 0 ? w : 12000) * k),
    ore:  Math.floor((Number.isFinite(o) && o >= 0 ? o : 8000) * k),
  };
}

router.post('/melt-legendary', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (meltMode() === 'off') return res.status(400).json({ error: 'Переплавка временно выключена', code: 'melt_off' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  ensureInventory(player);

  const { instanceIds } = req.body || {};
  if (!Array.isArray(instanceIds) || instanceIds.length < 1 || instanceIds.length > 50) {
    return res.status(400).json({ error: '1 to 50 legendary instances required' });
  }
  if (new Set(instanceIds).size !== instanceIds.length) {
    return res.status(400).json({ error: 'Duplicate instance IDs' });
  }

  const instances = instanceIds.map((id) => findInstance(player, id));
  if (instances.some((i) => !i)) return res.status(400).json({ error: 'Some instances not found' });

  for (const id of instanceIds) {
    if (findHeroHoldingInstance(player, id)) {
      return res.status(400).json({ error: `Unequip artifact first: ${id}` });
    }
  }
  for (const inst of instances) {
    const rar = ARTIFACT_CONFIG[inst.kind]?.rarity;
    if (rar !== 'legendary') return res.status(400).json({ error: 'All artifacts must be legendary' });
    if (isProtectedPrizeArtifact(inst.kind)) return res.status(400).json({ error: 'Prize artifacts cannot be melted' });
  }

  const count = instanceIds.length;
  const per = meltRewardPerLegendary();
  const reward = {
    gold: per.gold * count,
    food: per.food * count,
    wood: per.wood * count,
    ore:  per.ore * count,
  };

  player.artifactInventory = player.artifactInventory.filter((i) => !instanceIds.includes(i.instanceId));
  player.resources = player.resources || {};
  for (const [r, amount] of Object.entries(reward)) {
    player.resources[r] = +(((player.resources[r] || 0) + amount)).toFixed(1);
  }

  console.log(`[hero-melt] ${tid} melted ${count} legendaries → +${reward.gold}g/${reward.food}f/${reward.wood}w/${reward.ore}o`);
  db._writePlayer(tid);
  res.json({
    ok: true,
    success: true,
    melted: count,
    reward,
    perLegendary: per,
    resources: player.resources,
    inventory: player.artifactInventory,
  });
});

// ─── HydraNFT forge (Мастерская) ─────────────────────────────────────────────
// Oleg 2026-08-09: forge/lab recipes retired; the Workshop now hosts a
// HydraNFT crafting station. The player moves up to 12 LEGENDARY artifacts
// out of the hero inventory into forge slots, plus 1 Basilisk unit slot.
// When all slots are filled a MINT will roll a guaranteed HydraNFT whose
// gradation follows the majority legendary kind in the slots.
//
// THIS ITERATION ships only the transfer plumbing (legendary hero → forge
// and back). The MINT roll + Basilisk-unit intake land later — the button
// stays inert until then. Slots hold the FULL artifact instance moved out
// of artifactInventory so a withdraw restores it losslessly (no dup, no loss).
// Oleg 2026-08-09: Кузня — 10 слотов (10 легендарных → 1 HydraNFT). Коллекция
// из 12 HydraNFT показывается отдельно в Складе → раздел «Артефакты» (12 слотов).
const HYDRA_MAX_SLOTS = 10;

// Плата за MINT HydraNFT в GRAM (player.tons). Oleg 2026-08-09: «пока
// внутриигровые HydraNFT, со временем подтянем на блокчейн и будем взымать за
// них плату в GRAM». Это сток в игру (списание с игрока), НЕ выплата. Значение
// настраивается через env HYDRA_MINT_GRAM_FEE (default 1 GRAM). 0 — минт без
// платы в GRAM.
const HYDRA_MINT_GRAM_FEE = (() => {
  const raw = Number(process.env.HYDRA_MINT_GRAM_FEE);
  return Number.isFinite(raw) && raw >= 0 ? raw : 1;
})();
const HYDRA_MINTS_LEDGER_KEY = 'hydraNftMints';

// Общий лимит коллекции HydraNFT и обратный счётчик в кузне (задача Олега
// 2026-08-30): всего 1200 HydraNFT, на момент задачи сминчено 72. Каждый
// реальный минт уменьшает остаток на 1. Счётчик хранится в настройках,
// базовый уровень (если ключа ещё нет) = 72 уже сминченных.
const HYDRA_MINT_CAP = 1200;
const HYDRA_MINT_BASELINE = 72;
const HYDRA_MINT_COUNT_KEY = 'hydraNftMintCount';

function getHydraMintCount() {
  const raw = db.getSetting(HYDRA_MINT_COUNT_KEY);
  const n = Number(raw);
  return Number.isFinite(n) && n >= HYDRA_MINT_BASELINE ? Math.floor(n) : HYDRA_MINT_BASELINE;
}

// Увеличивает счётчик сминченных HydraNFT на 1 и возвращает новое значение.
// Вызывается на КАЖДОМ успешном минте (все три пути: off-chain роут,
// on-chain finish, фоновый поллер).
function bumpHydraMintCount() {
  const next = getHydraMintCount() + 1;
  try { db.setSetting(HYDRA_MINT_COUNT_KEY, next); } catch (e) { console.error('[hydra-mint] count:', e.message); }
  return next;
}

// Oleg 2026-08-09: кнопка/минт HydraNFT включены ТОЛЬКО для владельца (Олег
// <ADMIN_TG_ID>) — он снимает видео полного цикла крафта и минта. Для всех
// остальных MINT выключен. Гейтит и клиентскую кнопку (hydraState.mintEnabled),
// и сам роут POST /hydra/mint. HYDRA_MINT_ENABLED=true — включить для всех;
// HYDRA_MINT_ENABLED_IDS="id1,id2" — точечный список (по умолчанию Олег).
const HYDRA_MINT_ENABLED = String(process.env.HYDRA_MINT_ENABLED || 'true').toLowerCase() === 'true';
const HYDRA_MINT_ENABLED_IDS = new Set(
  String(process.env.HYDRA_MINT_ENABLED_IDS || '<ADMIN_TG_ID>,<ADMIN_TG_ID>')
    .split(',').map((s) => s.trim()).filter(Boolean),
);
function mintEnabledFor(tid) {
  return HYDRA_MINT_ENABLED || HYDRA_MINT_ENABLED_IDS.has(String(tid));
}

function ensureHydraForge(player) {
  if (!player.hydraForge || typeof player.hydraForge !== 'object') {
    player.hydraForge = { slots: [], basilisk: null };
  }
  if (!Array.isArray(player.hydraForge.slots)) player.hydraForge.slots = [];
  if (player.hydraForge.basilisk === undefined) player.hydraForge.basilisk = null;
  return player.hydraForge;
}

function hydraSlotView(inst) {
  const def = ARTIFACT_CONFIG[inst.kind] || {};
  return {
    instanceId: inst.instanceId,
    kind: inst.kind,
    icon: def.icon || null,
    rarity: def.rarity || 'legendary',
    name: def.name || inst.kind,
  };
}

function hydraState(player, tid) {
  const forge = ensureHydraForge(player);
  return {
    maxSlots: HYDRA_MAX_SLOTS,
    slots: forge.slots.map(hydraSlotView),
    basilisk: forge.basilisk || null,
    mintGramFee: Number(process.env.HYDRA_MINT_TON_PRICE || 5), // цена ончейн-минта в TON (подпись кнопки)
    mintEnabled: mintEnabledFor(tid != null ? tid : (player && (player.id || player.telegramId))),
    // Обратный счётчик коллекции: всего 1200, сколько уже сминчено, сколько осталось.
    mintCap: HYDRA_MINT_CAP,
    mintCount: getHydraMintCount(),
    mintRemaining: Math.max(0, HYDRA_MINT_CAP - getHydraMintCount()),
    // Незавершённый минт: клиент по этому полю держит кнопку заблокированной,
    // чтобы игрок не оплатил второй раз, пока первый платёж в пути (случай 04.09).
    pendingMint: forge.pendingMint
      ? { memo: forge.pendingMint.memo, at: forge.pendingMint.at || 0, paid: !!forge.pendingMint.paidAt, via: forge.pendingMint.via || 'ton', crown: forge.pendingMint.crown || null, expiresAt: forge.pendingMint.expiresAt || null }
      : null,
    // Минт за CROWN (19.10.2026): видно только списку HYDRA_CROWN_ALLOW. crown = null — курс сейчас недоступен.
    mintCrown: hydraCrownView(tid != null ? tid : (player && (player.id || player.telegramId))),
  };
}

// ── Запор кузни на время минта (19.10.2026) ──────────────────────────────────
// Раньше после оплаты минта можно было вынуть легендарки/Basilisk из кузни: /finish и
// доводчик видели неполную кузню, считали минт «уже сделанным» и ничего не сжигали, а
// NFT приходил на кошелёк и синхронизацией попадал в склад. Теперь кузню менять нельзя,
// пока есть оплаченный или идущий минт. Возвращает объект ошибки (409) или null.
const HYDRA_TON_PENDING_LOCK_SEC = 65 * 60; // MR закрывает неоплаченный TON-счёт через 60 мин
async function hydraForgeLockError(player, tid) {
  const forge = ensureHydraForge(player);
  const pm = forge.pendingMint;
  if (!pm) return null;
  const err = { error: 'Идёт минт HydraNFT — кузню нельзя менять, пока он не завершится. Обычно это 1–2 минуты.', code: 'HYDRA_MINT_IN_PROGRESS', memo: pm.memo || null };
  const now = Math.floor(Date.now() / 1000);
  if (pm.via === 'crown') {
    const inv = hydraCrownInvoices()[pm.memo];
    if (inv && (inv.status === 'open' || inv.status === 'paid' || inv.status === 'minting')) return err;
    forge.pendingMint = null; db._writePlayer(tid);   // счёт закрыт (истёк/отменён/возврат/готово)
    return null;
  }
  const since = Math.max(Number(pm.at) || 0, Number(pm.paidAt) || 0);
  if (now - since < HYDRA_TON_PENDING_LOCK_SEC) return err;
  // Старый TON-счёт: спрашиваем MR. Неоплаченный и закрытый там (expired/superseded) —
  // снимаем запор: оплата такого счёта уже не минтит. Нет ответа MR — держим запор.
  if (!pm.memo) { forge.pendingMint = null; db._writePlayer(tid); return null; }
  try {
    const sr = await fetch(hydraMr().url + '/api/nft/hydra/mint/status?memo=' + encodeURIComponent(pm.memo), { signal: AbortSignal.timeout(8000) });
    const st = await sr.json().catch(() => null);
    if (!st) return err;
    if (st.found && (st.status === 'pending' || st.status === 'paid' || st.status === 'minted' || st.tx || st.index != null)) return err;
  } catch { return err; }
  forge.pendingMint = null; db._writePlayer(tid);
  return null;
}

// GET /api/hero/hydra — current forge slots + Basilisk slot.
router.get('/hydra', async (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  ensureInventory(player);
  try { await syncHydraHoldings(player, tid); } catch (_) {}
  res.json({ ok: true, ...hydraState(player, tid) });
});

// Комиссия за перенос легендарного артефакта в слот HydraNFT кузни и
// неснижаемый минимум золота, который ВСЕГДА обязан оставаться на балансе
// после переноса (Oleg 2026-08-09). Чтобы перенести, нужно иметь
// FEE + MIN на счету, т.е. после списания комиссии останется >= MIN.
const HYDRA_TRANSFER_GOLD_FEE = 10000;
const HYDRA_TRANSFER_MIN_GOLD = 50000;

// POST /api/hero/hydra/transfer — Body { instanceId }
// Move one legendary artifact from the hero inventory into a free forge slot.
router.post('/hydra/transfer', async (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  ensureInventory(player);
  const forge = ensureHydraForge(player);
  { const _lk = await hydraForgeLockError(player, tid); if (_lk) return res.status(409).json(_lk); }

  const { instanceId } = req.body || {};
  if (!instanceId) return res.status(400).json({ error: 'instanceId required' });

  if (forge.slots.length >= HYDRA_MAX_SLOTS) {
    return res.status(400).json({ error: `Все ${HYDRA_MAX_SLOTS} слотов заняты`, code: 'HYDRA_FULL' });
  }
  if (forge.slots.some((i) => i.instanceId === instanceId)) {
    return res.status(400).json({ error: 'Артефакт уже в Кузне' });
  }

  const inst = findInstance(player, instanceId);
  if (!inst) return res.status(404).json({ error: 'Artifact not in inventory' });
  if (findHeroHoldingInstance(player, instanceId)) {
    return res.status(400).json({ error: 'Сначала снимите артефакт с героя' });
  }
  if (isProtectedPrizeArtifact(inst.kind)) {
    return res.status(400).json({ error: 'Этот приз нельзя передать в Кузню' });
  }
  const rarity = ARTIFACT_CONFIG[inst.kind]?.rarity;
  if (rarity !== 'legendary') {
    return res.status(400).json({ error: 'В Кузню можно передать только легендарные артефакты' });
  }

  // Платный перенос: списываем 10000 золота, но на балансе всегда обязано
  // оставаться минимум 50000 золота — значит для переноса нужно >= 60000.
  player.resources = player.resources || {};
  const gold = Math.floor(player.resources.gold || 0);
  const required = HYDRA_TRANSFER_GOLD_FEE + HYDRA_TRANSFER_MIN_GOLD;
  if (gold < required) {
    return res.status(400).json({
      error: `Перенос стоит ${HYDRA_TRANSFER_GOLD_FEE} золота, и на балансе всегда должно оставаться минимум ${HYDRA_TRANSFER_MIN_GOLD}. Нужно минимум ${required} золота (у тебя ${gold}).`,
      code: 'NOT_ENOUGH_GOLD',
      need: required,
      fee: HYDRA_TRANSFER_GOLD_FEE,
      min: HYDRA_TRANSFER_MIN_GOLD,
      have: gold,
    });
  }

  player.resources.gold = +(gold - HYDRA_TRANSFER_GOLD_FEE).toFixed(1);
  player.artifactInventory = player.artifactInventory.filter((i) => i.instanceId !== instanceId);
  forge.slots.push(inst);

  console.log(`[hydra-forge] ${tid} transfer ${instanceId} (${inst.kind}) → slot ${forge.slots.length}/${HYDRA_MAX_SLOTS}, -${HYDRA_TRANSFER_GOLD_FEE} gold (осталось ${player.resources.gold})`);
  db._writePlayer(tid);
  res.json({ ok: true, fee: HYDRA_TRANSFER_GOLD_FEE, ...hydraState(player, tid), resources: player.resources, inventory: player.artifactInventory });
});

// POST /api/hero/hydra/transfer-batch — Body { instanceIds: [...] }
// Multi-select transfer (Oleg 2026-08-27): move several legendary artifacts
// into the HydraNFT forge in ONE confirmed action ("передать на чеканку
// HydraNFT"). Equipped copies are auto-unequipped first, so the player can
// tick already-worn items too. Charges HYDRA_TRANSFER_GOLD_FEE per artifact
// and keeps the same HYDRA_TRANSFER_MIN_GOLD floor after the total fee.
router.post('/hydra/transfer-batch', async (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  ensureInventory(player);
  const forge = ensureHydraForge(player);
  { const _lk = await hydraForgeLockError(player, tid); if (_lk) return res.status(409).json(_lk); }

  let { instanceIds } = req.body || {};
  if (!Array.isArray(instanceIds)) return res.status(400).json({ error: 'instanceIds[] required' });
  instanceIds = [...new Set(instanceIds.filter(Boolean))];
  if (instanceIds.length === 0) return res.status(400).json({ error: 'Ничего не выбрано' });

  const freeSlots = HYDRA_MAX_SLOTS - forge.slots.length;
  if (freeSlots <= 0) {
    return res.status(400).json({ error: `Все ${HYDRA_MAX_SLOTS} слотов заняты`, code: 'HYDRA_FULL' });
  }

  // Validate every requested instance up front so we never charge/mutate on a
  // partially-invalid batch. Instances already sitting in the forge are skipped
  // silently (idempotent re-submit).
  const toTransfer = [];
  for (const instanceId of instanceIds) {
    if (forge.slots.some((i) => i.instanceId === instanceId)) continue;
    const inst = findInstance(player, instanceId);
    if (!inst) return res.status(404).json({ error: `Артефакт не найден: ${instanceId}` });
    if (isProtectedPrizeArtifact(inst.kind)) {
      return res.status(400).json({ error: 'Среди выбранных есть приз, который нельзя передать в Кузню' });
    }
    if (ARTIFACT_CONFIG[inst.kind]?.rarity !== 'legendary') {
      return res.status(400).json({ error: 'В Кузню можно передать только легендарные артефакты' });
    }
    toTransfer.push(inst);
  }
  if (toTransfer.length === 0) {
    return res.status(400).json({ error: 'Нет легендарных артефактов для переноса' });
  }
  if (toTransfer.length > freeSlots) {
    return res.status(400).json({
      error: `Свободно только ${freeSlots} слот(ов) в Кузне, а выбрано ${toTransfer.length}.`,
      code: 'HYDRA_NOT_ENOUGH_SLOTS', freeSlots, selected: toTransfer.length,
    });
  }

  player.resources = player.resources || {};
  const gold = Math.floor(player.resources.gold || 0);
  const totalFee = HYDRA_TRANSFER_GOLD_FEE * toTransfer.length;
  const required = totalFee + HYDRA_TRANSFER_MIN_GOLD;
  if (gold < required) {
    return res.status(400).json({
      error: `Перенос ${toTransfer.length} шт. стоит ${totalFee} золота, и на балансе всегда должно оставаться минимум ${HYDRA_TRANSFER_MIN_GOLD}. Нужно минимум ${required} золота (у тебя ${gold}).`,
      code: 'NOT_ENOUGH_GOLD', need: required, fee: totalFee, min: HYDRA_TRANSFER_MIN_GOLD, have: gold,
    });
  }

  // Apply: unequip any worn copy, drop from inventory, push into the forge.
  for (const inst of toTransfer) {
    const holder = findHeroHoldingInstance(player, inst.instanceId);
    if (holder) delete player.heroes[holder.heroId].artifacts[holder.slotId];
    player.artifactInventory = player.artifactInventory.filter((i) => i.instanceId !== inst.instanceId);
    forge.slots.push(inst);
  }
  player.resources.gold = +(gold - totalFee).toFixed(1);

  console.log(`[hydra-forge] ${tid} batch-transfer ${toTransfer.length} → slots ${forge.slots.length}/${HYDRA_MAX_SLOTS}, -${totalFee} gold (осталось ${player.resources.gold})`);
  db._writePlayer(tid);
  res.json({ ok: true, transferred: toTransfer.length, fee: totalFee, ...hydraState(player, tid), resources: player.resources, inventory: player.artifactInventory, heroes: player.heroes });
});

// POST /api/hero/hydra/withdraw — Body { instanceId }
// Move a legendary artifact back from a forge slot into the hero inventory.
router.post('/hydra/withdraw', async (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  ensureInventory(player);
  const forge = ensureHydraForge(player);
  { const _lk = await hydraForgeLockError(player, tid); if (_lk) return res.status(409).json(_lk); }

  const { instanceId } = req.body || {};
  if (!instanceId) return res.status(400).json({ error: 'instanceId required' });

  const idx = forge.slots.findIndex((i) => i.instanceId === instanceId);
  if (idx < 0) return res.status(404).json({ error: 'Artifact not in forge' });

  const [inst] = forge.slots.splice(idx, 1);
  player.artifactInventory.push(inst);

  console.log(`[hydra-forge] ${tid} withdraw ${instanceId} (${inst.kind}) → inventory`);
  db._writePlayer(tid);
  res.json({ ok: true, ...hydraState(player, tid), inventory: player.artifactInventory });
});

// POST /api/hero/hydra/basilisk/return — вернуть юнит Basilisk Lega1 обратно в
// игру Basilisk за плату 10000 золота (Oleg 2026-08-09). Доставляем В Basilisk
// СНАЧАЛА и очищаем слот + списываем плату ТОЛЬКО при подтверждённой доставке —
// как в мосте яиц, чтобы юнит не потерялся при недоступном Basilisk.
const BASILISK_RETURN_GOLD_FEE = 10000;
router.post('/hydra/basilisk/return', async (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  ensureInventory(player);
  const forge = ensureHydraForge(player);
  { const _lk = await hydraForgeLockError(player, tid); if (_lk) return res.status(409).json(_lk); }

  const unit = forge.basilisk;
  if (!unit) return res.status(400).json({ error: 'Слот Basilisk пуст', code: 'NO_BASILISK' });

  player.resources = player.resources || {};
  const gold = Math.floor(player.resources.gold || 0);
  if (gold < BASILISK_RETURN_GOLD_FEE) {
    return res.status(400).json({ error: `Нужно ${BASILISK_RETURN_GOLD_FEE} золота, чтобы вернуть Basilisk`, code: 'NOT_ENOUGH_GOLD', need: BASILISK_RETURN_GOLD_FEE, have: gold });
  }

  // Доставка В Basilisk ДО списания — если мост недоступен, ничего не меняем.
  const delivered = await deliverBasiliskUnitToBasilisk(player.id || player.telegramId || tid, unit);
  if (!delivered) {
    return res.status(503).json({ error: 'Basilisk временно недоступен — юнит остался в слоте, попробуй позже.', code: 'BASILISK_UNAVAILABLE' });
  }

  forge.basilisk = null;
  player.resources.gold = +(gold - BASILISK_RETURN_GOLD_FEE).toFixed(1);
  console.log(`[hydra-forge] ${tid} returned basilisk unit (${unit.kind}) → Basilisk, -${BASILISK_RETURN_GOLD_FEE} gold`);
  db._writePlayer(tid);
  res.json({ ok: true, returned: true, fee: BASILISK_RETURN_GOLD_FEE, ...hydraState(player, tid), resources: player.resources, inventory: player.artifactInventory });
});

// ─── Юниты Basilisk Lega1 из склада «Драгоценности» (player.basiliskUnits) ───
// Тап по юниту Basilisk Lega1 в Складе → выбор: отправить его в слот Кузни для
// чеканки HydraNFT, ИЛИ вернуть обратно в игру Basilisk. Оба маршрута берут юнит
// по индексу в массиве player.basiliskUnits (overflow-слоты, когда слот Кузни занят).
// Комиссия за перенос В КУЗНЮ — 10000 ЗОЛОТА (Olegka 2026-08-30, «голд а не яиц»);
// за возврат в Basilisk — по-прежнему 10000 яиц.
const BASILISK_VAULT_EGG_FEE = 10000;
const BASILISK_VAULT_GOLD_FEE = 10000;

function chargeBasiliskEggs(player, fee) {
  const have = Math.floor(player.basiliskEggs || 0);
  if (have < fee) return { ok: false, have };
  player.basiliskEggs = have - fee;
  return { ok: true, have: player.basiliskEggs };
}

// ─── Лаборатория: переработка яиц в Золотые яйца (Дрон 2026-10-16) ───
// 1 Золотое яйцо = 1000 обычных яиц Basilisk + 10 000 золота (Олег 17.10.2026: было 100 000, потом 20 000).
// Оба ресурса сжигаются, золотые копятся в player.goldenEggs.
const GOLDEN_EGG_COST_EGGS = 2000; // EGGPRICE-1212, Олег 13.12.2026 (было 1000)
const GOLDEN_EGG_COST_GOLD = 2000; // EGGPRICE-1212, Олег 13.12.2026 (было 10000)
// LABGOLD-2212 (Олег 22.12.2026): суточный лимит крафта золотых яиц — по уровню лаборатории (сутки МСК).
// Индекс = уровень: нет лаборатории — 0, ур.1 — 2, ур.2 — 3, ур.3 — 4, ур.4 — 7, ур.5 — 10.
// Было без лимита (GOLDNOLIMIT-1612, Олег 16.12.2026).
const GOLDEN_EGG_PER_DAY_BY_LAB = [0, 2, 3, 4, 7, 10];
const goldenCraftDay = () => new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
function goldenLabLevel(player) {
  const list = db.getPlayerBuildings(String(player.id || player.telegramId)) || [];
  const lvl = list.reduce((m, b) => (b.type === 'laboratory' ? Math.max(m, Math.floor(b.level || 0)) : m), 0);
  return Math.min(GOLDEN_EGG_PER_DAY_BY_LAB.length - 1, Math.max(0, lvl));
}
const goldenPerDay = (player) => GOLDEN_EGG_PER_DAY_BY_LAB[goldenLabLevel(player)];
function goldenCraftUsed(player) {
  const d = player.goldenCraftDay;
  return d && d.day === goldenCraftDay() ? Math.max(0, Math.floor(d.n || 0)) : 0;
}
const goldenCraftLeft = (player) => Math.max(0, goldenPerDay(player) - goldenCraftUsed(player));

// Возврат за крафт золотых яиц (Олег 17.10.2026): цену снизили до 10 000 — разовый возврат разницы:
// 10 000 за яйцо, сваренное по 20 000 (21:33–22:52 МСК), 90 000 за яйцо по 100 000 (до 21:33). Отметка — settings.goldenRefund20k.
// Расчёт: /root/backups/golden-refund-20k/refund-final.json на 46.
const GOLDEN_REFUND_GOLD = {"1682455714": 1000000, "5351850379": 760000, "6869677611": 440000, "6172271636": 320000, "1899692126": 290000, "<ADMIN_TG_ID>": 490000, "1062347927": 200000, "944660664": 160000, "752121697": 100000, "8202303990": 100000, "5943995738": 100000, "6990177415": 100000, "6721267190": 50000, "8827812134": 90000, "5490758098": 80000, "5216958229": 80000, "558247379": 60000, "482678268": 40000, "2030245914": 20000, "6816816392": 30000, "817768819": 20000, "728751308": 20000, "6055138735": 10000, "1025821085": 10000, "8388291258": 10000, "446223925": 180000};
setTimeout(() => {
  try {
    const done = db.getSetting('goldenRefund20k') || {};
    let n = 0, total = 0;
    for (const [uid, add] of Object.entries(GOLDEN_REFUND_GOLD)) {
      if (done[uid]) continue;
      const p = db.getPlayer(uid); if (!p) { console.warn('[golden-refund] нет игрока', uid); continue; }
      p.resources = p.resources || {};
      p.resources.gold = +((Number(p.resources.gold) || 0) + add).toFixed(1);
      db._writePlayer(uid);
      done[uid] = { gold: add, at: Date.now() }; n++; total += add;
      console.log(`[golden-refund] ${uid} +${add} золота`);
    }
    if (n) db.setSetting('goldenRefund20k', done);
    console.log(`[golden-refund] готово: ${n} игроков, ${total} золота`);
  } catch (e) { console.error('[golden-refund]', e.message); }
}, 20000);

// Золотые яйца → Crown Miner: корм для бура (Олег 17.10.2026). Списываем здесь, зачисляем в Miner
// через хаб CrownPay (тот же ключ, что у crownpay.js), идемпотентно по ref. Явный отказ Miner —
// возвращаем яйца; нет ответа — ref остаётся в player.goldenEggsPending и досылается при следующем
// открытии лаборатории (тот же ref, Miner не зачислит дважды).
const MINER_HUB = (process.env.CROWNPAY_HUB || 'https://test.crownville.online/cmapi').replace(/\/$/, '');
const MINER_KEY = process.env.CROWNPAY_KEY || '';
async function minerGoldEggs(body) {
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(MINER_HUB + '/api/crownpay/goldeggs', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CrownPay-Key': MINER_KEY }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
      let j = null; try { j = await r.json(); } catch { j = null; }
      if (j && j.ok) return { ok: true, j };
      if (r.status >= 400 && r.status < 500) return { ok: false, final: true, status: r.status, error: (j && j.error) || ('http_' + r.status) };
    } catch (e) { /* сеть/таймаут — повторяем тем же ref */ }
  }
  return { ok: false, final: false };
}
async function settleGoldenEggsPending(player, tid) {
  const list = Array.isArray(player.goldenEggsPending) ? player.goldenEggsPending : [];
  if (!list.length) return;
  const keep = [];
  for (const p of list) {
    const r = await minerGoldEggs({ uid: String(tid), add: p.count, ref: p.ref });
    if (r.ok) console.log(`[golden-eggs→miner] ${tid} досылка ${p.count} ок (${p.ref})`);
    else if (r.final) { player.goldenEggs = Math.floor(player.goldenEggs || 0) + p.count; console.warn(`[golden-eggs→miner] ${tid} досылка отклонена (${r.error}), вернули ${p.count} (${p.ref})`); }
    else keep.push(p);
  }
  player.goldenEggsPending = keep;
  db._writePlayer(tid);
}

function goldenEggState(player) {
  return {
    goldenEggs: Math.floor(player.goldenEggs || 0),
    basiliskEggs: Math.floor(player.basiliskEggs || 0),
    gold: Math.floor((player.resources && player.resources.gold) || 0),
    costEggs: GOLDEN_EGG_COST_EGGS,
    costGold: GOLDEN_EGG_COST_GOLD,
    craftPerDay: goldenPerDay(player),
    labLevel: goldenLabLevel(player),
    craftByLab: GOLDEN_EGG_PER_DAY_BY_LAB,
    craftLeft: goldenCraftLeft(player),
    minerEnabled: !!MINER_KEY,
    bskEnabled: !!(BSK_URL && BSK_SECRET),
    pendingToBsk: (Array.isArray(player.goldenEggsPendingBsk) ? player.goldenEggsPendingBsk : []).reduce((t, p) => t + (p.count || 0), 0),
    pendingToMiner: (Array.isArray(player.goldenEggsPending) ? player.goldenEggsPending : []).reduce((t, p) => t + (p.count || 0), 0),
  };
}

// Золотые яйца → Basilisk: там их продают на рынке за CROWN (Олег 18.10.2026). Мост X-Event-Secret
// (тот же, что для яиц колеса), идемпотентно по ref; явный отказ — вернуть, нет ответа — досылка.
const BSK_URL = (process.env.BASILISK_TRACK_URL || '').replace(/\/$/, '');
const BSK_SECRET = process.env.EVENT_BRIDGE_SECRET || process.env.EVENT_MINT_SECRET || '';
async function bskGoldEggs(body) {
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(BSK_URL + '/api/internal/golden-eggs', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Event-Secret': BSK_SECRET }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
      let j = null; try { j = await r.json(); } catch { j = null; }
      if (j && j.ok) return { ok: true, j };
      if (r.status >= 400 && r.status < 500) return { ok: false, final: true, error: (j && j.error) || ('http_' + r.status) };
    } catch (e) { /* сеть/таймаут — повтор тем же ref */ }
  }
  return { ok: false, final: false };
}
async function settleGoldenEggsPendingBsk(player, tid) {
  const list = Array.isArray(player.goldenEggsPendingBsk) ? player.goldenEggsPendingBsk : [];
  if (!list.length) return;
  const keep = [];
  for (const p of list) {
    const r = await bskGoldEggs({ telegramId: String(tid), amount: p.count, ref: p.ref });
    if (r.ok) console.log(`[golden-eggs→bsk] ${tid} досылка ${p.count} ок (${p.ref})`);
    else if (r.final) { player.goldenEggs = Math.floor(player.goldenEggs || 0) + p.count; console.warn(`[golden-eggs→bsk] ${tid} досылка отклонена (${r.error}), вернули ${p.count} (${p.ref})`); }
    else keep.push(p);
  }
  player.goldenEggsPendingBsk = keep;
  db._writePlayer(tid);
}

router.get('/golden-eggs', async (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  if (BSK_URL && BSK_SECRET) { try { await settleGoldenEggsPendingBsk(player, tid); } catch (e) { console.warn('[golden-eggs→bsk] pending', e.message); } }
  let miner = null;
  if (MINER_KEY) {
    try { await settleGoldenEggsPending(player, tid); } catch (e) { console.warn('[golden-eggs→miner] pending', e.message); }
    try {
      const r = await fetch(MINER_HUB + '/api/crownpay/goldeggs', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CrownPay-Key': MINER_KEY }, body: JSON.stringify({ uid: String(tid) }), signal: AbortSignal.timeout(4000) });
      const j = await r.json().catch(() => null);
      miner = j && j.ok ? j.feed : (j && j.error === 'no_player' ? { noPlayer: true } : null);
    } catch { miner = null; }
  }
  res.json({ ...goldenEggState(player), miner });
});

// POST /api/hero/golden-eggs/send-miner — Body { count }: золотые яйца в Crown Miner (корм для бура).
router.post('/golden-eggs/send-miner', async (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (faucetClosed(res, 'golden_eggs', db.getPlayer(tid))) return; // РАЗДАЧИ-1212
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  if (assertNotDemo(player, res)) return;
  if (!MINER_KEY) return res.status(503).json({ error: 'Отправка в Crown Miner сейчас недоступна', code: 'MINER_OFF' });

  const count = Math.floor(Number((req.body || {}).count) || 0);
  if (!(count >= 1 && count <= 100000)) return res.status(400).json({ error: 'Некорректное количество', code: 'BAD_COUNT' });
  const have = Math.floor(player.goldenEggs || 0);
  if (have < count) return res.status(400).json({ error: `Нужно ${count} золотых яиц (есть ${have})`, code: 'NOT_ENOUGH_GOLDEN', need: count, have });

  // Списываем ДО запроса (синхронно), чтобы параллельные нажатия не потратили одно и то же.
  player.goldenEggs = have - count;
  const ref = `cvge_${tid}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  db._writePlayer(tid);
  const r = await minerGoldEggs({ uid: String(tid), add: count, ref });
  const p2 = db.getPlayer(tid) || player;
  if (r.ok) {
    console.log(`[golden-eggs→miner] ${tid} -${count} золотых → Crown Miner (запас там ${r.j.feed && r.j.feed.goldEggs}) ${ref}`);
    return res.json({ ok: true, sent: count, miner: r.j.feed || null, ...goldenEggState(p2) });
  }
  if (r.final) {
    p2.goldenEggs = Math.floor(p2.goldenEggs || 0) + count;
    db._writePlayer(tid);
    console.warn(`[golden-eggs→miner] ${tid} отказ Miner (${r.error}), вернули ${count} ${ref}`);
    const msg = r.error === 'no_player' ? 'Сначала зайди в Crown Miner (@CrownMinerBot) — у тебя там ещё нет шахты. Яйца вернули.' : 'Crown Miner не принял яйца, они вернулись на баланс.';
    return res.status(400).json({ error: msg, code: r.error === 'no_player' ? 'MINER_NO_PLAYER' : 'MINER_REJECTED', ...goldenEggState(p2) });
  }
  p2.goldenEggsPending = [...(Array.isArray(p2.goldenEggsPending) ? p2.goldenEggsPending : []), { ref, count, at: Date.now() }];
  db._writePlayer(tid);
  console.warn(`[golden-eggs→miner] ${tid} нет ответа Miner, ${count} в досылке ${ref}`);
  return res.status(202).json({ ok: true, pending: true, sent: count, error: 'Crown Miner не ответил — яйца дойдут автоматически, открой лабораторию позже.', ...goldenEggState(p2) });
});

// POST /api/hero/golden-eggs/send-basilisk — Body { count }: золотые яйца в Basilisk (продажа на рынке за CROWN).
router.post('/golden-eggs/send-basilisk', async (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (faucetClosed(res, 'golden_eggs', db.getPlayer(tid))) return; // РАЗДАЧИ-1212
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  if (assertNotDemo(player, res)) return;
  if (!BSK_URL || !BSK_SECRET) return res.status(503).json({ error: 'Отправка в Basilisk сейчас недоступна', code: 'BSK_OFF' });
  const count = Math.floor(Number((req.body || {}).count) || 0);
  if (!(count >= 1 && count <= 100000)) return res.status(400).json({ error: 'Некорректное количество', code: 'BAD_COUNT' });
  const have = Math.floor(player.goldenEggs || 0);
  if (have < count) return res.status(400).json({ error: `Нужно ${count} золотых яиц (есть ${have})`, code: 'NOT_ENOUGH_GOLDEN', need: count, have });

  player.goldenEggs = have - count;   // списываем до запроса — параллельные нажатия не потратят одно и то же
  const ref = `cvgb_${tid}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  db._writePlayer(tid);
  const r = await bskGoldEggs({ telegramId: String(tid), amount: count, ref });
  const p2 = db.getPlayer(tid) || player;
  if (r.ok) {
    console.log(`[golden-eggs→bsk] ${tid} -${count} золотых → Basilisk (там ${r.j.goldenEggs}) ${ref}`);
    return res.json({ ok: true, sent: count, bsk: { goldenEggs: r.j.goldenEggs }, ...goldenEggState(p2) });
  }
  if (r.final) {
    p2.goldenEggs = Math.floor(p2.goldenEggs || 0) + count;
    db._writePlayer(tid);
    console.warn(`[golden-eggs→bsk] ${tid} отказ Basilisk (${r.error}), вернули ${count} ${ref}`);
    const msg = r.error === 'no_player' ? 'Сначала зайди в Basilisk (@BasiliskCrownvilleBot) — у тебя там ещё нет фермы. Яйца вернули.' : 'Basilisk не принял яйца, они вернулись на баланс.';
    return res.status(400).json({ error: msg, code: r.error === 'no_player' ? 'BSK_NO_PLAYER' : 'BSK_REJECTED', ...goldenEggState(p2) });
  }
  p2.goldenEggsPendingBsk = [...(Array.isArray(p2.goldenEggsPendingBsk) ? p2.goldenEggsPendingBsk : []), { ref, count, at: Date.now() }];
  db._writePlayer(tid);
  console.warn(`[golden-eggs→bsk] ${tid} нет ответа Basilisk, ${count} в досылке ${ref}`);
  return res.status(202).json({ ok: true, pending: true, sent: count, error: 'Basilisk не ответил — яйца дойдут автоматически, открой лабораторию позже.', ...goldenEggState(p2) });
});

// POST /api/hero/golden-eggs/convert — Body { count }
router.post('/golden-eggs/convert', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  if (faucetClosed(res, 'golden_eggs', db.getPlayer(tid))) return; // РАЗДАЧИ-1212
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  if (assertNotDemo(player, res)) return;

  const count = Math.floor(Number((req.body || {}).count) || 1);
  if (!(count >= 1 && count <= 10000)) return res.status(400).json({ error: 'Некорректное количество', code: 'BAD_COUNT' });
  const craftLeft = goldenCraftLeft(player);
  if (count > craftLeft) {
    const labLevel = goldenLabLevel(player);
    if (!labLevel) return res.status(400).json({ error: 'Сначала построй лабораторию', code: 'LAB_REQUIRED', left: 0 });
    return res.status(400).json({ error: `Лаборатория ур. ${labLevel}: до ${goldenPerDay(player)} золотых яиц в сутки (сегодня осталось ${craftLeft})`, code: 'GOLDEN_DAY_LIMIT', left: craftLeft });
  }
  const needEggs = count * GOLDEN_EGG_COST_EGGS;
  const needGold = count * GOLDEN_EGG_COST_GOLD;

  player.resources = player.resources || {};
  const eggs = Math.floor(player.basiliskEggs || 0);
  const gold = Math.floor(player.resources.gold || 0);
  if (eggs < needEggs) {
    return res.status(400).json({ error: `Нужно ${needEggs} яиц (есть ${eggs})`, code: 'NOT_ENOUGH_EGGS', need: needEggs, have: eggs });
  }
  if (gold < needGold) {
    return res.status(400).json({ error: `Нужно ${needGold} золота (есть ${gold})`, code: 'NOT_ENOUGH_GOLD', need: needGold, have: gold });
  }

  player.basiliskEggs = eggs - needEggs;
  player.resources.gold = +((Number(player.resources.gold) || 0) - needGold).toFixed(1);
  player.goldenEggs = Math.floor(player.goldenEggs || 0) + count;
  player.goldenCraftDay = { day: goldenCraftDay(), n: goldenCraftUsed(player) + count };
  console.log(`[golden-eggs] ${tid} +${count} golden, -${needEggs} eggs, -${needGold} gold (golden=${player.goldenEggs})`);
  db._writePlayer(tid);
  res.json({ ok: true, converted: count, ...goldenEggState(player), resources: player.resources });
});

// POST /api/hero/hydra/basilisk/vault/to-forge — Body { index }
// Переложить юнит из склада «Драгоценности» в свободный слот Кузни (для минта
// HydraNFT). Комиссия 10000 ЗОЛОТА (Olegka 2026-08-30).
router.post('/hydra/basilisk/vault/to-forge', async (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  ensureInventory(player);
  const forge = ensureHydraForge(player);
  { const _lk = await hydraForgeLockError(player, tid); if (_lk) return res.status(409).json(_lk); }

  const index = Math.floor(Number((req.body || {}).index));
  const list = Array.isArray(player.basiliskUnits) ? player.basiliskUnits : [];
  if (!Number.isInteger(index) || index < 0 || index >= list.length) {
    return res.status(404).json({ error: 'Юнит Basilisk не найден в Складе', code: 'UNIT_NOT_FOUND' });
  }
  if (forge.basilisk) {
    return res.status(409).json({ error: 'Слот Basilisk в Кузне уже занят — сначала выкуй HydraNFT или верни юнит из слота.', code: 'FORGE_SLOT_BUSY' });
  }

  player.resources = player.resources || {};
  const gold = Math.floor(player.resources.gold || 0);
  if (gold < BASILISK_VAULT_GOLD_FEE) {
    return res.status(400).json({ error: `Комиссия ${BASILISK_VAULT_GOLD_FEE} золота. У тебя ${gold} 🪙.`, code: 'NOT_ENOUGH_GOLD', need: BASILISK_VAULT_GOLD_FEE, have: gold });
  }

  const [unit] = list.splice(index, 1);
  player.basiliskUnits = list;
  forge.basilisk = unit;
  player.resources.gold = +(gold - BASILISK_VAULT_GOLD_FEE).toFixed(1);
  console.log(`[hydra-forge] ${tid} moved vault basilisk unit (${unit.kind}) → forge slot, -${BASILISK_VAULT_GOLD_FEE} gold (осталось ${player.resources.gold})`);
  db._writePlayer(tid);
  res.json({ ok: true, toForge: true, fee: BASILISK_VAULT_GOLD_FEE, feeKind: 'gold', resources: player.resources, basiliskEggs: player.basiliskEggs, basiliskUnits: player.basiliskUnits, ...hydraState(player, tid) });
});

// POST /api/hero/hydra/basilisk/vault/return — Body { index }
// Вернуть юнит из склада «Драгоценности» обратно в игру Basilisk. Комиссия 10000
// яиц. Доставляем В Basilisk СНАЧАЛА, списываем/удаляем ТОЛЬКО при 2xx — юнит не
// теряется при недоступном мосте.
router.post('/hydra/basilisk/vault/return', async (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  ensureInventory(player);

  const index = Math.floor(Number((req.body || {}).index));
  const list = Array.isArray(player.basiliskUnits) ? player.basiliskUnits : [];
  if (!Number.isInteger(index) || index < 0 || index >= list.length) {
    return res.status(404).json({ error: 'Юнит Basilisk не найден в Складе', code: 'UNIT_NOT_FOUND' });
  }
  const have = Math.floor(player.basiliskEggs || 0);
  if (have < BASILISK_VAULT_EGG_FEE) {
    return res.status(400).json({ error: `Комиссия ${BASILISK_VAULT_EGG_FEE} яиц. У тебя ${have} 🥚.`, code: 'NOT_ENOUGH_EGGS', need: BASILISK_VAULT_EGG_FEE, have });
  }

  const unit = list[index];
  const delivered = await deliverBasiliskUnitToBasilisk(player.id || player.telegramId || tid, unit);
  if (!delivered) {
    return res.status(503).json({ error: 'Basilisk временно недоступен — юнит остался в Складе, попробуй позже.', code: 'BASILISK_UNAVAILABLE' });
  }

  list.splice(index, 1);
  player.basiliskUnits = list;
  player.basiliskEggs = have - BASILISK_VAULT_EGG_FEE;
  console.log(`[hydra-forge] ${tid} returned vault basilisk unit (${unit.kind}) → Basilisk, -${BASILISK_VAULT_EGG_FEE} eggs`);
  db._writePlayer(tid);
  res.json({ ok: true, returned: true, fee: BASILISK_VAULT_EGG_FEE, basiliskEggs: player.basiliskEggs, basiliskUnits: player.basiliskUnits, ...hydraState(player, tid) });
});

// POST /api/hero/hydra/mint — выковать HydraNFT.
// Oleg 2026-08-09: «пока внутриигровые HydraNFT». Требуются все 12 легендарных
// слотов + юнит Basilisk. Списываем плату в GRAM (сток в игру), СЖИГАЕМ 12
// легендарных артефактов и юнит Basilisk, и выдаём в склад героя единый
// HydraNFT: артефакт «градации» (самый частый легендарный вид в слотах) с
// ПОЛНОЙ силой (power:1.0 — 100% номинала, не глобальный множитель) и меткой
// hydraNft. Внутриигровой минт: никакого движения реального TON. Блокчейн —
// позже.
router.post('/hydra/mint', async (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  if (assertNotDemo(player, res)) return;
  // 19.10.2026: старый внутриигровой минт (за HYDRA_MINT_GRAM_FEE = 1 GRAM, без блокчейна)
  // клиент больше не зовёт, но роут был открыт: прямым запросом можно было получить
  // HydraNFT на 100% за 1 GRAM вместо 5. Закрыт; включить обратно — HYDRA_LEGACY_MINT=true.
  if (String(process.env.HYDRA_LEGACY_MINT || '') !== 'true') {
    return res.status(410).json({ error: 'Минт HydraNFT теперь только ончейн: кнопка MINT в кузне', code: 'HYDRA_LEGACY_MINT_OFF' });
  }
  if (!mintEnabledFor(tid)) {
    return res.status(403).json({ error: 'Минт HydraNFT временно отключён', code: 'HYDRA_MINT_DISABLED' });
  }
  ensureInventory(player);
  if (await hydraForgeLockError(player, tid)) return res.status(409).json({ error: 'Идёт минт HydraNFT', code: 'HYDRA_MINT_IN_PROGRESS' });
  const forge = ensureHydraForge(player);

  if (forge.slots.length < HYDRA_MAX_SLOTS) {
    return res.status(400).json({ error: `Нужно заполнить все ${HYDRA_MAX_SLOTS} слотов легендарными артефактами`, code: 'HYDRA_NOT_FULL', have: forge.slots.length, need: HYDRA_MAX_SLOTS });
  }
  if (!forge.basilisk) {
    return res.status(400).json({ error: 'Нужен юнит Basilisk в слоте', code: 'NO_BASILISK' });
  }

  // Плата в GRAM (player.tons). Списание с игрока — сток, не выплата.
  const gram = Number(player.tons) || 0;
  if (HYDRA_MINT_GRAM_FEE > 0 && gram < HYDRA_MINT_GRAM_FEE) {
    return res.status(400).json({
      error: `Для минта HydraNFT нужно ${HYDRA_MINT_GRAM_FEE} GRAM (у тебя ${gram}).`,
      code: 'NOT_ENOUGH_GRAM', need: HYDRA_MINT_GRAM_FEE, have: gram,
    });
  }

  // Градация = самый частый легендарный вид в слотах.
  const counts = {};
  for (const s of forge.slots) counts[s.kind] = (counts[s.kind] || 0) + 1;
  let gradation = forge.slots[0].kind;
  let best = -1;
  for (const [kind, c] of Object.entries(counts)) {
    if (c > best) { best = c; gradation = kind; }
  }

  // Куём HydraNFT ДО списания/сжигания, чтобы при ошибке ничего не потерять.
  const nft = newArtifactInstance(gradation, 'hydra_mint');
  if (!nft) return res.status(500).json({ error: 'Не удалось создать HydraNFT' });

  // Списываем GRAM.
  if (HYDRA_MINT_GRAM_FEE > 0) {
    try { // REFBONUS-1212: до списания
      player.walletHistory = addSpendEntry(player, { type: 'hydra_mint', amount: HYDRA_MINT_GRAM_FEE, note: `Mint HydraNFT (${gradation})` });
    } catch (e) { console.error('[hydra-mint] walletHistory:', e.message); }
    player.tons = +(gram - HYDRA_MINT_GRAM_FEE).toFixed(6);
  }

  // Сжигаем 10 легендарных + юнит Basilisk.
  const burnedKinds = forge.slots.map((s) => s.kind);
  const basiliskName = (forge.basilisk && forge.basilisk.name) || 'Basilisk Lega1';
  forge.slots = [];
  forge.basilisk = null;

  // HydraNFT: полная сила + метка NFT; в складе героя как артефакт градации.
  nft.power = 1.0;
  nft.hydraNft = true;
  nft.gradation = gradation;
  nft.mintedFrom = burnedKinds;
  nft.basiliskConsumed = basiliskName;
  nft.gramPaid = HYDRA_MINT_GRAM_FEE;
  player.artifactInventory.push(nft);

  // Аудит-реестр (только сверка, на баланс не влияет).
  try {
    let ledger = db.getSetting(HYDRA_MINTS_LEDGER_KEY);
    if (!ledger || typeof ledger !== 'object') ledger = {};
    ledger[nft.instanceId] = {
      telegramId: String(tid), gradation, gram: HYDRA_MINT_GRAM_FEE,
      burnedKinds, basilisk: basiliskName, at: Math.floor(Date.now() / 1000),
    };
    db.setSetting(HYDRA_MINTS_LEDGER_KEY, ledger);
  } catch (e) { console.error('[hydra-mint] ledger:', e.message); }
  bumpHydraMintCount();

  console.log(`[hydra-forge] ${tid} MINT HydraNFT gradation=${gradation} -${HYDRA_MINT_GRAM_FEE} GRAM, сожжено 10 легендарных + Basilisk → ${nft.instanceId}`);
  db._writePlayer(tid);
  res.json({
    ok: true, minted: true, nft, gradation, gramFee: HYDRA_MINT_GRAM_FEE,
    tons: player.tons, ...hydraState(player, tid),
    resources: player.resources, inventory: player.artifactInventory,
  });
});

// ─── Аренда / продажа NFT-артефактов (Olegka 2026-08-14) ────────────────────
// Маркетплейс аренды артефактов. Сдавать можно ТОЛЬКО HydraNFT и NFTrelikt.
// Оплата аренды — во внутриигровом TON-балансе (player.tons): это перевод
// между игроками внутри игры, НЕ вывод/выплата на кошелёк. Минимум 1 TON/сутки.
const RENTAL_SETTINGS_KEY = 'artifactRentals';
// Флор аренды снят (Olegka 2026-09-15 «не ставь флор, пусть по чём люди хотят»):
// цена аренды щитов/мечей (и HydraNFT) — флор 0.1 TON/сутки.
// Olegka 2026-09-15: «флор все же сделай 0.1 ТОН». Env RENTAL_MIN_TON_PER_DAY переопределяет (0 = без флора).
const RENTAL_MIN_TON_PER_DAY = Math.max(0, Number(process.env.RENTAL_MIN_TON_PER_DAY) || 0);
// Владелец 15.09 («здравый смысл», кейс Дрона: щит за 1 GRAM на любой срок): дневного флора нет,
// минимум 1 GRAM за весь лот, а срок ограничен 30 сутками — иначе аренда за копейки = бессрочная передача NFT.
const RENTAL_MIN_TOTAL_TON = Math.max(0, Number(process.env.RENTAL_MIN_TOTAL_TON) || 1);
const RENTAL_MAX_DAYS = Math.max(1, Number(process.env.RENTAL_MAX_DAYS) || 30);
// Комиссия дома (в счёт игры/казну SYSTEM) за аренду NFT-артефактов.
// Удерживается С АРЕНДОДАТЕЛЯ (владельца): арендатор платит полную цену,
// владелец получает нетто = price*(1-comm), houseCut → creditSystem.
// Olegka 2026-09-15: «комиссию дома верни 10%» (default 0.10).
const RENTAL_HOUSE_COMMISSION = Math.max(0, Math.min(0.9, Number(process.env.RENTAL_HOUSE_COMMISSION) || 0.10));

function loadRentals() {
  let r = db.getSetting(RENTAL_SETTINGS_KEY);
  if (!r || typeof r !== 'object' || !Array.isArray(r.listings)) r = { listings: [], seq: 0 };
  if (typeof r.seq !== 'number') r.seq = 0;
  return r;
}
function saveRentals(r) {
  db.setSetting(RENTAL_SETTINGS_KEY, r);
  // Оверлей аренды реликтов — единственный источник правды для перехода
  // identity-NFT владелец↔арендатор. Держим его в синхроне с сохранённым состоянием.
  refreshReliktRentalOverlay(r.listings);
}

// Гидратация оверлея аренды реликтов при старте сервера (аренды переживают рестарт).
try { refreshReliktRentalOverlay(loadRentals().listings); } catch { /* ignore on boot */ }

// Есть ли у игрока данный инстанс — в складе ИЛИ надетый на любом герое.
function playerHasArtifactInstance(player, instanceId) {
  const s = String(instanceId);
  if ((player.artifactInventory || []).some((a) => a && String(a.instanceId) === s)) return true;
  for (const hero of Object.values(player.heroes || {})) {
    for (const art of Object.values(hero?.artifacts || {})) {
      if (art && String(art.instanceId) === s) return true;
    }
  }
  return false;
}

// Идемпотентная само-доставка арендованного NFT (жалоба Олег/Дрон 2026-09-02:
// «взял в аренду HydraNFT, качнул героя ради неё, а она не появилась»). При оплате
// аренды инстанс кладётся в player.artifactInventory, но на фоне сотен PvP-боёв
// запись склада могла быть клобберена конкурентным апдейтом (потерянное обновление) —
// и оплаченный NFT пропадал бесследно. Здесь при КАЖДОМ открытии склада/маркета
// гарантируем: для каждой активной аренды, где игрок — арендатор, реальный инстанс
// присутствует у него (в складе или на герое); если пропал — восстанавливаем из
// escrow-лота. relikt — identity-NFT (без физ. инстанса) — идёт через оверлей, скип.
function ensureRentedInDelivered(player, tid, r, now) {
  if (!Array.isArray(player.artifactInventory)) player.artifactInventory = [];
  let changed = false;
  for (const l of (r?.listings || [])) {
    if (String(l.rentedBy) !== String(tid)) continue;
    if (l.artType === 'relikt' || !l.instance) continue;
    if (!l.rentedUntil || l.rentedUntil <= now) continue;
    if (playerHasArtifactInstance(player, l.instance.instanceId)) continue;
    player.artifactInventory.push({
      ...l.instance,
      rentedFrom: String(l.ownerId),
      rentalListingId: l.id,
      rentedUntil: l.rentedUntil,
    });
    changed = true;
    console.log(`[artifact-rental] RE-DELIVER ${tid} <- ${l.artType}/${l.instance.instanceId} (лот ${l.id}): пропал из склада, восстановлен из escrow`);
  }
  if (changed) db.updatePlayer(tid, { artifactInventory: player.artifactInventory });
  return changed;
}

// Снять артефакт с любого героя, который его сейчас носит (нужно, чтобы при
// сдаче в аренду / возврате он не остался «одетым» у бывшего владельца).
function unequipInstanceEverywhere(player, instanceId) {
  const holder = findHeroHoldingInstance(player, instanceId);
  if (holder && player.heroes?.[holder.heroId]?.artifacts) {
    delete player.heroes[holder.heroId].artifacts[holder.slotId];
    return true;
  }
  return false;
}

// Вернуть NFT арендодателю: убрать копию у арендатора (и снять с героя),
// вернуть физический инстанс в склад владельца. Вызывается при истечении срока
// аренды и (для брони) — здесь не используется. Мутирует игроков через db.
function returnRentalToOwner(l) {
  const inst = l.instance;
  // 1) убрать у арендатора (если был отдан) + снять с героя
  if (l.rentedBy && inst) {
    const renter = db.getPlayer(l.rentedBy);
    if (renter) {
      const changed = unequipInstanceEverywhere(renter, inst.instanceId);
      renter.artifactInventory = (renter.artifactInventory || []).filter((i) => i.instanceId !== inst.instanceId);
      db.updatePlayer(l.rentedBy, changed
        ? { artifactInventory: renter.artifactInventory, heroes: renter.heroes }
        : { artifactInventory: renter.artifactInventory });
    }
  }
  // 2) вернуть владельцу (только реальный инстанс из склада; relikt синтетический — просто исчезает)
  if (!l.synthetic && inst) {
    const owner = db.getPlayer(l.ownerId);
    if (owner) {
      if (!Array.isArray(owner.artifactInventory)) owner.artifactInventory = [];
      const clean = { ...inst };
      delete clean.rentedUntil; delete clean.rentalListingId; delete clean.rentedFrom;
      owner.artifactInventory.push(clean);
      db.updatePlayer(l.ownerId, { artifactInventory: owner.artifactInventory });
    }
  }
  // 3) реликт (identity-NFT) вернулся к владельцу — разблокируем (кроме банковских
  // лотов: у банка нет флага, а заёмщик разблокируется через возврат/форфейт кредита).
  if (l.artType === 'relikt' && !l.bankListing) {
    const owner = db.getPlayer(l.ownerId);
    if (owner && (owner.reliktRentedOut || (!owner.reliktEquippedHero && owner.reliktEquippedHeroPrev))) {
      // Возвращаем реликт в тот же слот героя, где он был до аренды.
      const restore = reliktRestoreHeroId(owner);
      db.updatePlayer(l.ownerId, { reliktRentedOut: false, reliktEquippedHero: owner.reliktEquippedHero || restore, reliktEquippedHeroPrev: null });
    }
  }
}

// Ленивая чистка: истёкшие аренды снимаем — NFT возвращается арендодателю.
function pruneRentals(r, now) {
  let changed = false;
  const remaining = [];
  for (const l of r.listings) {
    if (l.rentedBy && l.rentedUntil && l.rentedUntil <= now) {
      returnRentalToOwner(l);
      changed = true;
      continue; // лот удаляем
    }
    remaining.push(l);
  }
  r.listings = remaining;
  return changed;
}

function displayName(player, tid) {
  return (player && (player.username || player.name)) || `#${String(tid).slice(-4)}`;
}

// Картинка конкретной HydraNFT по градации (кольцо/скипетр/щит/…). Раньше все
// hydra-лоты аренды показывались одной заглушкой /assets/hydranft.jpg (жалоба
// Дрона 2026-09-22) — теперь берём именно арт выставленного предмета.
function hydraImgUrl(gradation) {
  return gradation
    ? `https://nft.crownville.online/api/nft/hydra/img/${gradation}.png`
    : '/assets/hydranft.jpg';
}

// Арт для лота аренды: у hydra выводим по градации (из сохранённого инстанса
// escrow), иначе — ранее сохранённый l.img. Чинит старые лоты с заглушкой.
function rentalListingImg(l) {
  if (l && l.artType === 'hydra') {
    const grad = l.instance?.gradation || null;
    if (grad) return hydraImgUrl(grad);
  }
  return (l && l.img) || null;
}

// Артефакты игрока, которые МОЖНО сдать в аренду: HydraNFT (из инвентаря) + NFTrelikt.
// Артефакты, уже отданные в аренду (в escrow-лоте), физически отсутствуют в
// artifactInventory, поэтому здесь не появятся — повторно сдать нельзя.
function rentableArtifacts(player, tid) {
  const out = [];
  for (const a of (player.artifactInventory || [])) {
    if (a && a.hydraNft && !a.rentedFrom) {
      out.push({ artType: 'hydra', instanceId: a.instanceId, name: 'HydraNFT' + (a.gradation ? ` · ${a.gradation}` : ''), img: hydraImgUrl(a.gradation) });
    }
  }
  // Только СОБСТВЕННЫЙ реликт (нативный меч/щит), не арендованный — чтобы
  // арендатор не мог пере-сдать чужой реликт. getReliktRentalGrant не смотрит в
  // оверлей аренды, поэтому у арендатора вернёт null.
  // Заложенный в кредит / уже сданный в аренду реликт повторно сдать/заложить нельзя.
  // 15.09 (владелец): каждый реликт — отдельный лот (меч и КАЖДЫЙ щит), сданные/выставленные исключены по slug.
  // Залог в кредит / витрина продажи блокируют все реликты игрока целиком (как раньше).
  if (!(player.reliktPledged || isReliktListedForSale(tid))) {
    for (const g of getReliktRentalGrants(tid, [player.username, player.basiliskLinkUsername])) {
      out.push({ artType: 'relikt', instanceId: g.slug, name: g.kind === 'shield' ? 'NFT Relikt — Щит' : 'NFT Relikt — Меч', img: reliktMediumUrl(g.slug) });
    }
  }
  return out;
}

// GET /api/hero/rental/state — состояние маркетплейса для текущего игрока.
// ─── On-chain HydraNFT mint (paid TON) via MemberRewards — additive on-chain path ──────────────
// start: validate forge + weighted-random gradation, get pay requisites from MR (NO burn yet).
// finish: after the player pays via TON Connect, poll MR; once minted on-chain, burn 10 legendaries
// + Basilisk and grant the in-game HydraNFT at full 100% power. Gated by mintEnabledFor (feature flag).
function hydraMr() {
  try { return JSON.parse(_readFileSyncMR('/app/server/data/hydra-mr.json', 'utf8')); }
  catch (e) { return { url: 'https://nft.memberrewards.pro', secret: '' }; }
}

// 13.11.2026: распроданные виды HydraNFT (supply исчерпан на MR). Список копится сам: MR ответил
// type_sold_out / минт за CROWN вернулся с type_sold_out → вид попадает сюда. Посев: ring_of_kings 50/50.
const HYDRA_SOLD_OUT_KEY = 'hydraSoldOutKinds';
function hydraSoldOutKinds() {
  let a = db.getSetting(HYDRA_SOLD_OUT_KEY);
  if (!Array.isArray(a)) a = ['ring_of_kings'];
  return a;
}
function hydraMarkSoldOut(kind) {
  if (!kind) return;
  const a = hydraSoldOutKinds();
  if (!a.includes(kind)) { a.push(kind); try { db.setSetting(HYDRA_SOLD_OUT_KEY, a); } catch (_) {} console.warn('[hydra-soldout] вид помечен распроданным: ' + kind); }
}
function hydraKindName(kind) { return (ARTIFACT_CONFIG[kind] && ARTIFACT_CONFIG[kind].name) || kind; }
// Ошибка для игрока, если в кузне лежат артефакты распроданного вида (NFT этого вида больше не выпускаются).
function hydraSoldOutForgeError(forge) {
  const dead = hydraSoldOutKinds();
  const bad = [...new Set(forge.slots.map((s) => s.kind).filter((k) => dead.includes(k)))];
  if (!bad.length) return null;
  const n = forge.slots.filter((s) => bad.includes(s.kind)).length;
  const names = bad.map(hydraKindName).join(', ');
  return {
    error: `HydraNFT вида «${names}» полностью выпущены (лимит коллекции исчерпан), поэтому из этих артефактов NFT больше не сделать. В кузне таких: ${n} из ${forge.slots.length}. Забери их из кузни кнопкой «Забрать» и положи легендарные артефакты других видов. Ничего не списано и не сожжено.`,
    code: 'HYDRA_TYPE_SOLD_OUT', soldOut: bad, count: n,
  };
}
function pickHydraGradation(forge) {
  const dead = hydraSoldOutKinds();
  const slots = forge.slots.filter((s) => !dead.includes(s.kind));
  if (!slots.length) return null;
  const counts = {};
  for (const s of slots) counts[s.kind] = (counts[s.kind] || 0) + 1;
  let gradation = slots[0].kind;
  let r = Math.random() * slots.length; // weighted-random by composition (8/2 -> 80/20)
  for (const [kind, c] of Object.entries(counts)) { r -= c; if (r < 0) { gradation = kind; break; } }
  return gradation;
}

router.post('/hydra/mint/start', async (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  if (assertNotDemo(player, res)) return;
  if (!mintEnabledFor(tid)) return res.status(403).json({ error: 'Минт HydraNFT временно отключён', code: 'HYDRA_MINT_DISABLED' });
  ensureInventory(player);
  const forge = ensureHydraForge(player);
  if (forge.slots.length < HYDRA_MAX_SLOTS) return res.status(400).json({ error: `Нужно заполнить все ${HYDRA_MAX_SLOTS} слотов`, code: 'HYDRA_NOT_FULL', have: forge.slots.length, need: HYDRA_MAX_SLOTS });
  if (!forge.basilisk) return res.status(400).json({ error: 'Нужен юнит Basilisk в слоте', code: 'NO_BASILISK' });

  // Незавершённый минт: НЕ блокируем игрока на 15 минут из-за брошенной (неоплаченной)
  // резервации memo. Спрашиваем MR о реальном статусе прошлого memo:
  //  • оплачен/сминчен (есть tx/index) → новый минт не начинаем (двойная оплата), доедет сам;
  //  • «pending» без оплаты и старше грейса → брошенная резервация, чистим и даём минтить заново;
  //  • свежий (< грейса) → возможно оплата ещё в полёте — коротко просим подождать.
  // Игрок уже подтвердил оплату в кошельке (клиент сообщил через /hydra/mint/paid) —
  // новый минт НЕ начинаем, пока платёж не доедет. Иначе он платит второй раз за тот же крафт:
  // 04.09 игрок так оплатил дважды (5 + 5 TON), потому что при медленном подтверждении
  // старая заявка через 120 с считалась брошенной. Ждём до 30 минут.
  // Открыт счёт минта за CROWN — TON-минт не начинаем, пока он не закроется.
  if (forge.pendingMint && forge.pendingMint.via === 'crown') {
    const lockErr = await hydraForgeLockError(player, tid);
    if (lockErr) return res.status(409).json({ ...lockErr, memo: forge.pendingMint && forge.pendingMint.memo });
  }
  if (forge.pendingMint && forge.pendingMint.paidAt) {
    const paidAgeSec = Math.floor(Date.now() / 1000) - forge.pendingMint.paidAt;
    if (paidAgeSec < 1800) {
      return res.status(409).json({
        error: 'Оплата уже отправлена — дождись, пока минт завершится. NFT придёт автоматически, повторно платить не нужно.',
        code: 'MINT_ALREADY_PAID', memo: forge.pendingMint.memo,
      });
    }
  }
  if (forge.pendingMint && forge.pendingMint.memo && forge.pendingMint.at) {
    const ageSec = Math.floor(Date.now() / 1000) - forge.pendingMint.at;
    const GRACE = 120; // сек: за это время реальная оплата успевает появиться у MR как tx
    let paidInFlight = false;
    try {
      const sr = await fetch(hydraMr().url + '/api/nft/hydra/mint/status?memo=' + encodeURIComponent(forge.pendingMint.memo));
      const st = await sr.json().catch(() => ({}));
      if (st && st.found && (st.status === 'minted' || st.tx || st.index != null)) paidInFlight = true;
    } catch (_) {
      if (ageSec < GRACE) paidInFlight = true; // MR недоступен — консервативно держим блок в пределах грейса
    }
    if (paidInFlight) {
      return res.status(409).json({ error: 'Предыдущий минт уже оплачен — подождите, он завершится автоматически (обнови кузню через минуту).', code: 'PENDING_MINT', memo: forge.pendingMint.memo });
    }
    if (ageSec < GRACE) {
      return res.status(409).json({ error: 'Идёт оформление предыдущего минта — подожди ~минуту и попробуй снова.', code: 'PENDING_MINT', memo: forge.pendingMint.memo });
    }
    forge.pendingMint = null; // брошенная неоплаченная резервация → снимаем, ниже стартует свежий минт
    db._writePlayer(tid);
  }
  { const _so = hydraSoldOutForgeError(forge); if (_so) return res.status(400).json(_so); }
  const gradation = pickHydraGradation(forge);
  try {
    const r = await fetch(hydraMr().url + '/api/nft/hydra/mint/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hydra-Secret': hydraMr().secret || '' },
      body: JSON.stringify({ telegramId: String(tid), gradation }),
    });
    const d = await r.json().catch(() => ({}));
    if (!d.ok) {
      if (/type_sold_out/.test(String(d.error))) { hydraMarkSoldOut(gradation); const _so2 = hydraSoldOutForgeError(forge); if (_so2) return res.status(400).json(_so2); }
      if (/^sold_out/.test(String(d.error))) return res.status(400).json({ error: 'Коллекция HydraNFT полностью выпущена, минт закрыт.', code: 'SOLD_OUT' });
      return res.status(400).json({ error: d.error || 'mr_start_failed', code: 'MR_START' });
    }
    forge.pendingMint = { memo: d.memo, gradation, at: Math.floor(Date.now() / 1000) };
    db._writePlayer(tid);
    res.json({ ok: true, memo: d.memo, address: d.address, amountTon: d.amountTon, amountNano: d.amountNano, payloadB64: d.payloadB64, gradation, name: d.name });
  } catch (e) {
    console.error('[hydra-mint-start]', e.message);
    res.status(502).json({ error: 'mr_unreachable', code: 'MR_DOWN' });
  }
});

// Клиент зовёт сразу после подтверждения транзакции в кошельке: фиксируем, что деньги
// отправлены, и с этого момента запрещаем начинать новый минт (защита от двойной оплаты).
router.post('/hydra/mint/paid', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  const forge = ensureHydraForge(player);
  const memo = (req.body && req.body.memo) || (forge.pendingMint && forge.pendingMint.memo);
  if (!forge.pendingMint || !memo || forge.pendingMint.memo !== memo) {
    return res.json({ ok: false, error: 'no_pending' });
  }
  if (!forge.pendingMint.paidAt) {
    forge.pendingMint.paidAt = Math.floor(Date.now() / 1000);
    db._writePlayer(tid);
    console.log(`[hydra-mint] ${tid} подтвердил оплату memo=${memo} — новый минт заблокирован до завершения`);
  }
  res.json({ ok: true, ...hydraState(player, tid) });
});

router.post('/hydra/mint/finish', async (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  ensureInventory(player);
  const forge = ensureHydraForge(player);
  const memo = (req.body && req.body.memo) || (forge.pendingMint && forge.pendingMint.memo);
  if (!memo) return res.status(400).json({ error: 'no_memo', code: 'NO_MEMO' });

  // Минт за CROWN (счёт HCV-…): статус по своему счёту, NFT выдаёт hydraCrownTick.
  if (String(memo).startsWith('HCV-')) {
    const inv = hydraCrownInvoices()[memo];
    if (!inv || String(inv.tid) !== String(tid)) return res.status(404).json({ error: 'mint_not_found' });
    hydraCrownKick();
    if (inv.status === 'done') {
      const nft = (player.artifactInventory || []).find((a) => a && a.hydraNft && a.onchain && Number(a.onchain.index) === Number(inv.index)) || null;
      return res.json({ ok: true, minted: true, status: 'minted', nft, onchain: { index: inv.index, tx: inv.tx || null }, ...hydraState(player, tid), inventory: player.artifactInventory });
    }
    if (inv.status === 'refunded') {
      return res.json({ ok: false, status: 'refunded', refundGram: inv.refundGram, reason: inv.refundReason, tons: player.tons, ...hydraState(player, tid) });
    }
    return res.json({ ok: false, status: inv.status });
  }

  try {
    const r = await fetch(hydraMr().url + '/api/nft/hydra/mint/status?memo=' + encodeURIComponent(memo));
    const st = await r.json().catch(() => ({}));
    if (!st.found) return res.status(404).json({ error: 'mint_not_found' });
    if (st.status !== 'minted') return res.json({ ok: false, status: st.status || 'pending' });

    if (forge.slots.length < HYDRA_MAX_SLOTS || !forge.basilisk) {
      forge.pendingMint = null; db._writePlayer(tid);
      return res.json({ ok: true, minted: true, status: 'minted', already: true, ...hydraState(player, tid) });
    }

    const gradation = (forge.pendingMint && forge.pendingMint.gradation) || st.gradation;
    if (_hydraIndexOwned(player, st.index)) { forge.slots = []; forge.basilisk = null; forge.pendingMint = null; db._writePlayer(tid); return res.json({ ok: true, minted: true, status: 'minted', already: true, ...hydraState(player, tid) }); }
    const nft = newArtifactInstance(gradation, 'hydra_mint');
    if (!nft) return res.status(500).json({ error: 'nft_create_failed' });

    const burnedKinds = forge.slots.map((s) => s.kind);
    const basiliskName = (forge.basilisk && forge.basilisk.name) || 'Basilisk Lega1';
    forge.slots = []; forge.basilisk = null; forge.pendingMint = null;

    nft.power = 1.0; nft.hydraNft = true; nft.gradation = gradation;
    nft.mintedFrom = burnedKinds; nft.basiliskConsumed = basiliskName;
    nft.onchain = { index: st.index, tx: st.tx, collection: 'hydra' };
    player.artifactInventory.push(nft);

    try {
      let ledger = db.getSetting(HYDRA_MINTS_LEDGER_KEY);
      if (!ledger || typeof ledger !== 'object') ledger = {};
      ledger[nft.instanceId] = { telegramId: String(tid), gradation, onchainIndex: st.index, tx: st.tx, burnedKinds, basilisk: basiliskName, at: Math.floor(Date.now() / 1000) };
      db.setSetting(HYDRA_MINTS_LEDGER_KEY, ledger);
    } catch (e) { console.error('[hydra-mint-finish] ledger:', e.message); }
    bumpHydraMintCount();

    console.log(`[hydra-forge] ${tid} ON-CHAIN HydraNFT #${st.index} gradation=${gradation} -> burned 10 leg + Basilisk -> ${nft.instanceId}`);
    db._writePlayer(tid);
    res.json({ ok: true, minted: true, nft, gradation, onchain: { index: st.index, tx: st.tx }, ...hydraState(player, tid), inventory: player.artifactInventory });
  } catch (e) {
    console.error('[hydra-mint-finish]', e.message);
    res.status(502).json({ error: 'mr_unreachable', code: 'MR_DOWN' });
  }
});

// ─── Минт HydraNFT за CROWN (владелец, 19.10.2026) ──────────────────────────
// Игрок переводит жетон CROWN со своего кошелька на ВЫПЛАТНЫЙ кошелёк Crownville с
// комментарием-счётом HCV-xxxxxxxx (без хаба CrownPay: ни сжигания половины, ни доли
// Genesis). Сумма = цена минта в GRAM × курс, фиксируется в счёте, счёт живёт 30 мин.
// hydraCrownTick (раз в 30 с) находит перевод → просит MR сминтить нужный тип по секрету
// (grant, ключ cv-hydra-<memo>, повтор безопасен) → по готовности сжигает кузню и кладёт
// NFT. Доли Basilisk/Team при оплате в CROWN не платятся; газ минта — из фонда MR.
// Любая неудача после оплаты (опоздал, недоплатил, кузня не та, MR отказал) — цена
// счёта в GRAM возвращается на игровой баланс, CROWN остаются на выплатном кошельке.
// Флаги: HYDRA_CROWN_ALLOW (пусто — выкл., «*» — всем, иначе список id);
// HYDRA_CROWN_TEST="id:gram,…" — тестовая цена в GRAM для отдельных id.
const HYDRA_CROWN_INV_KEY = 'hydraCrownInvoices';
const HYDRA_CROWN_TTL_SEC = 30 * 60;
const HYDRA_CROWN_ALLOW_RAW = String(process.env.HYDRA_CROWN_ALLOW || '').trim();
const HYDRA_CROWN_ALLOW = new Set(HYDRA_CROWN_ALLOW_RAW.split(',').map((s) => s.trim()).filter(Boolean));
const HYDRA_CROWN_TEST = new Map(String(process.env.HYDRA_CROWN_TEST || '').split(',').map((s) => s.trim()).filter(Boolean)
  .map((s) => s.split(':')).filter((a) => a.length === 2 && Number(a[1]) > 0).map(([id, g]) => [id.trim(), Number(g)]));
const HYDRA_CROWN_FINAL_ERR = /unknown_type|type_sold_out|sold_out|bad_wallet|no_wallet|no_key/;

function hydraCrownFor(tid) {
  if (!HYDRA_CROWN_ALLOW_RAW) return false;
  return HYDRA_CROWN_ALLOW_RAW === '*' || HYDRA_CROWN_ALLOW.has(String(tid));
}
function hydraCrownGram(tid) {
  return HYDRA_CROWN_TEST.get(String(tid)) || Number(process.env.HYDRA_MINT_TON_PRICE || 5);
}
function hydraCrownView(tid) {
  if (!hydraCrownFor(tid)) return null;
  const gram = hydraCrownGram(tid);
  const p = crownPriceFor(gram);
  return { enabled: true, gram, crown: p ? p.crown : null, rate: p ? p.rate : null, ttlSec: HYDRA_CROWN_TTL_SEC };
}
let _hcInv = null;
function hydraCrownInvoices() {
  if (!_hcInv) {
    const v = db.getSetting(HYDRA_CROWN_INV_KEY);
    _hcInv = v && typeof v === 'object' ? v : {};
  }
  return _hcInv;
}
function hydraCrownSave() {
  const inv = hydraCrownInvoices();
  // старые закрытые счета (> 30 дней) не храним
  const cut = Math.floor(Date.now() / 1000) - 30 * 86400;
  for (const [k, v] of Object.entries(inv)) if (v && v.at < cut && !['open', 'paid', 'minting'].includes(v.status)) delete inv[k];
  try { db.setSetting(HYDRA_CROWN_INV_KEY, inv); } catch (e) { console.error('[hydra-crown] save:', e.message); }
}
function hydraCrownPayTo() { return getPayoutWalletAddress() || PAYOUTS_FALLBACK; }

// Возврат цены счёта в GRAM на игровой баланс (CROWN остаются на выплатном кошельке).
function hydraCrownRefund(inv, gram, reason) {
  const player = db.getPlayer(String(inv.tid));
  inv.status = 'refunded'; inv.refundReason = reason; inv.refundGram = gram; inv.closedAt = Math.floor(Date.now() / 1000);
  if (!player) { console.error(`[hydra-crown] ${inv.memo}: игрок ${inv.tid} не найден, возврат ${gram} GRAM не зачислен`); inv.refundGram = 0; inv.refundLost = gram; return; }
  if (gram > 0) {
    player.tons = +((Number(player.tons) || 0) + gram).toFixed(6);
    player.walletHistory = [...(player.walletHistory || []), {
      type: 'hydra_crown_refund', amount: gram, currency: 'tons', status: 'completed', timestamp: Math.floor(Date.now() / 1000),
      note: `Возврат за минт HydraNFT (${inv.payAmount || 0} CROWN, счёт ${inv.memo}): ${reason}`,
    }];
  }
  const forge = ensureHydraForge(player);
  if (forge.pendingMint && forge.pendingMint.memo === inv.memo) forge.pendingMint = null;
  db._writePlayer(String(inv.tid));
  console.warn(`[hydra-crown] ${inv.tid} ${inv.memo}: возврат ${gram} GRAM на баланс (${reason})`);
  try { notifyPlayer(String(inv.tid), `HydraNFT: минт за CROWN не выполнен (${reason}). На игровой баланс возвращено ${gram} GRAM.`); } catch { /* уведомление не критично */ }
}

// Просим MR сминтить тип из счёта на кошелёк, с которого пришли CROWN.
async function hydraCrownRequestGrant(inv) {
  const key = 'cv-hydra-' + inv.memo;
  let d = null;
  try {
    const mr = hydraMr();
    const r = await fetch(mr.url + '/api/nft/hydra/mint/grant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hydra-Secret': mr.secret || '' },
      body: JSON.stringify({ telegramId: String(inv.tid), wallet: friendly(inv.payFrom), key, gradation: inv.gradation }),
      signal: AbortSignal.timeout(15000),
    });
    d = await r.json().catch(() => ({ ok: false, error: 'bad_json_' + r.status }));
  } catch (e) { d = { ok: false, error: 'mr_unreachable: ' + e.message }; }
  if (d && d.ok) {
    inv.status = 'minting'; inv.grantKey = key; inv.grantAt = Math.floor(Date.now() / 1000);
    const player = db.getPlayer(String(inv.tid));
    const forge = player && ensureHydraForge(player);
    if (forge && forge.pendingMint && forge.pendingMint.memo === inv.memo) { forge.pendingMint.grantKey = key; db._writePlayer(String(inv.tid)); }
    console.log(`[hydra-crown] ${inv.tid} ${inv.memo}: MR принял минт ${inv.gradation} (${key})`);
    return;
  }
  const err = String((d && d.error) || 'unknown');
  inv.grantErr = err; inv.grantTries = (inv.grantTries || 0) + 1;
  if (/type_sold_out/.test(err)) hydraMarkSoldOut(inv.gradation);
  if (HYDRA_CROWN_FINAL_ERR.test(err)) { hydraCrownRefund(inv, inv.gram, 'коллекция/тип недоступны (' + err + ')'); return; }
  console.warn(`[hydra-crown] ${inv.memo}: MR не принял минт (${err}), попытка ${inv.grantTries}, повторю`);
}

// Минт готов: сжигаем кузню, кладём NFT. Повторный вызов безопасен (_hydraIndexOwned).
function hydraCrownFinalize(inv, index, tx) {
  const tid = String(inv.tid);
  const player = db.getPlayer(tid);
  inv.status = 'done'; inv.index = index; inv.tx = tx || null; inv.doneAt = Math.floor(Date.now() / 1000);
  if (!player) { console.error(`[hydra-crown] ${inv.memo}: NFT #${index} сминчен, но игрок ${tid} не найден`); return; }
  ensureInventory(player);
  const forge = ensureHydraForge(player);
  const mine = forge.pendingMint && forge.pendingMint.memo === inv.memo;
  const full = forge.slots.length >= HYDRA_MAX_SLOTS && !!forge.basilisk;
  if (!mine || !full) {
    // Запор кузни не должен такого допускать; фиксируем, ничего не выдаём сверх ончейна.
    inv.anomaly = `кузня при выдаче: pending=${mine}, слотов=${forge.slots.length}, basilisk=${!!forge.basilisk}`;
    if (mine) forge.pendingMint = null;
    db._writePlayer(tid);
    console.error(`[hydra-crown] АНОМАЛИЯ ${tid} ${inv.memo} #${index}: ${inv.anomaly}`);
    return;
  }
  const burnedKinds = forge.slots.map((s) => s.kind);
  const basiliskName = (forge.basilisk && forge.basilisk.name) || 'Basilisk Lega1';
  forge.slots = []; forge.basilisk = null; forge.pendingMint = null;
  if (!_hydraIndexOwned(player, index)) {
    const nft = newArtifactInstance(inv.gradation, 'hydra_mint');
    if (nft) {
      nft.power = 1.0; nft.hydraNft = true; nft.gradation = inv.gradation;
      nft.mintedFrom = burnedKinds; nft.basiliskConsumed = basiliskName;
      nft.onchain = { index, tx: tx || null, collection: 'hydra' };
      nft.crownPaid = inv.payAmount;
      player.artifactInventory.push(nft);
      inv.instanceId = nft.instanceId;
    }
  }
  player.walletHistory = [...(player.walletHistory || []), {
    type: 'hydra_mint_crown', amount: inv.payAmount, crownAmount: inv.payAmount, currency: 'crown', status: 'completed',
    timestamp: Math.floor(Date.now() / 1000), note: `Mint HydraNFT #${index} (${inv.gradation}) за CROWN`,
  }];
  try {
    let ledger = db.getSetting(HYDRA_MINTS_LEDGER_KEY);
    if (!ledger || typeof ledger !== 'object') ledger = {};
    ledger[inv.instanceId || ('crown-' + inv.memo)] = {
      telegramId: tid, gradation: inv.gradation, onchainIndex: index, tx: tx || null, burnedKinds, basilisk: basiliskName,
      payIn: 'crown', crown: inv.payAmount, gramPrice: inv.gram, memo: inv.memo, payEvent: inv.payEvent, at: Math.floor(Date.now() / 1000),
    };
    db.setSetting(HYDRA_MINTS_LEDGER_KEY, ledger);
  } catch (e) { console.error('[hydra-crown] ledger:', e.message); }
  bumpHydraMintCount();
  db._writePlayer(tid);
  console.log(`[hydra-forge] ${tid} CROWN HydraNFT #${index} gradation=${inv.gradation} за ${inv.payAmount} CROWN -> burned 10 leg + Basilisk`);
  try { notifyPlayer(tid, `🐉 HydraNFT #${index} выкован за ${inv.payAmount} CROWN и лежит в складе героя на 100% силе.`); } catch { /* не критично */ }
}

// Оплата найдена в цепочке: проверяем и запускаем минт либо возвращаем GRAM.
async function hydraCrownOnPaid(inv, pay) {
  inv.payEvent = pay.eventId; inv.payFrom = pay.from; inv.payAmount = +pay.amount.toFixed(4); inv.payUtime = pay.utime;
  const wasOpen = inv.status === 'open';
  const late = !wasOpen || pay.utime > inv.expiresAt + 120;
  if (pay.amount < inv.crown * 0.985) {
    const gram = +(inv.gram * pay.amount / inv.crown).toFixed(4);
    return hydraCrownRefund(inv, gram, `недоплата: пришло ${pay.amount} из ${inv.crown} CROWN`);
  }
  if (late) return hydraCrownRefund(inv, inv.gram, 'оплата пришла после закрытия счёта');
  const player = db.getPlayer(String(inv.tid));
  const forge = player && ensureHydraForge(player);
  const ok = forge && forge.pendingMint && forge.pendingMint.memo === inv.memo
    && forge.slots.length >= HYDRA_MAX_SLOTS && !!forge.basilisk;
  if (!ok) return hydraCrownRefund(inv, inv.gram, 'кузня не готова к минту');
  inv.status = 'paid'; inv.paidAt = Math.floor(Date.now() / 1000);
  if (!forge.pendingMint.paidAt) forge.pendingMint.paidAt = inv.paidAt;
  forge.pendingMint.confirmedAt = inv.paidAt;
  db._writePlayer(String(inv.tid));
  console.log(`[hydra-crown] ${inv.tid} ${inv.memo}: пришло ${pay.amount} CROWN от ${pay.from}`);
  await hydraCrownRequestGrant(inv);
}

async function hydraCrownPollGrant(inv) {
  let st = null;
  try {
    const r = await fetch(hydraMr().url + '/api/nft/hydra/mint/grant-status?key=' + encodeURIComponent(inv.grantKey), { signal: AbortSignal.timeout(10000) });
    st = await r.json();
  } catch { return; }
  if (!st || !st.found) { inv.status = 'paid'; return; } // MR не знает ключ — попросим ещё раз (идемпотентно)
  const it = (st.items || [])[0] || {};
  if (it.status === 'minted' && it.index != null) return hydraCrownFinalize(inv, Number(it.index), it.tx);
  if (it.status === 'failed') return hydraCrownRefund(inv, inv.gram, 'минт не удался (' + (it.error || 'failed') + ')');
}

let _hcBusy = false;
let _hcLastAt = 0;
async function hydraCrownTick() {
  if (_hcBusy) return;
  _hcBusy = true; _hcLastAt = Date.now();
  try {
    const invs = hydraCrownInvoices();
    const now = Math.floor(Date.now() / 1000);
    let changed = false;
    const watch = Object.values(invs).filter((i) => i && (i.status === 'open'
      || ((i.status === 'expired' || i.status === 'cancelled') && !i.payEvent && now - i.at < 3 * 86400)));
    if (watch.length) {
      const since = Math.min(...watch.map((i) => i.at)) - 300;
      const inc = await fetchCrownIncoming(hydraCrownPayTo(), since);
      if (inc) {
        const used = new Set(Object.values(invs).map((i) => i && i.payEvent).filter(Boolean));
        for (const pay of inc.sort((a, b) => a.utime - b.utime)) {
          const inv = invs[hydraInvoiceOf(pay.comment)];
          if (!inv || used.has(pay.eventId) || inv.payEvent) continue;
          if (!['open', 'expired', 'cancelled'].includes(inv.status)) continue;
          used.add(pay.eventId);
          await hydraCrownOnPaid(inv, pay);
          changed = true;
        }
        // Неоплаченный счёт закрываем через 30 мин + 10 мин запаса — только после удачного чтения цепочки.
        for (const inv of Object.values(invs)) {
          if (inv && inv.status === 'open' && now > inv.expiresAt + 600) {
            inv.status = 'expired'; inv.closedAt = now; changed = true;
            const p = db.getPlayer(String(inv.tid));
            const f = p && ensureHydraForge(p);
            if (f && f.pendingMint && f.pendingMint.memo === inv.memo) { f.pendingMint = null; db._writePlayer(String(inv.tid)); }
          }
        }
      }
    }
    for (const inv of Object.values(invs)) {
      if (!inv) continue;
      if (inv.status === 'paid') { await hydraCrownRequestGrant(inv); changed = true; }
      else if (inv.status === 'minting') { const before = inv.status; await hydraCrownPollGrant(inv); if (inv.status !== before) changed = true; }
    }
    if (changed) hydraCrownSave();
  } catch (e) { console.error('[hydra-crown] tick', e.message); }
  finally { _hcBusy = false; }
}
// Опрос клиента ускоряет проверку, но не чаще раза в 10 с.
function hydraCrownKick() { if (Date.now() - _hcLastAt > 10000) hydraCrownTick().catch(() => {}); }
setInterval(() => { hydraCrownTick().catch(() => {}); }, 30 * 1000);
// для проверки обработчиков на копии данных (тест-стенд), в работе не используется
export const _hydraCrownTest = { tick: hydraCrownTick, invoices: hydraCrownInvoices };

// POST /api/hero/hydra/mint/crown/start — Body { wallet } (адрес TON Connect).
// Выставляет счёт и отдаёт готовое сообщение перевода жетона для TON Connect.
router.post('/hydra/mint/crown/start', async (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  if (assertNotDemo(player, res)) return;
  if (!mintEnabledFor(tid)) return res.status(403).json({ error: 'Минт HydraNFT временно отключён', code: 'HYDRA_MINT_DISABLED' });
  if (!hydraCrownFor(tid)) return res.status(403).json({ error: 'Оплата минта в CROWN пока недоступна', code: 'HYDRA_CROWN_OFF' });
  ensureInventory(player);
  const forge = ensureHydraForge(player);
  if (forge.slots.length < HYDRA_MAX_SLOTS) return res.status(400).json({ error: `Нужно заполнить все ${HYDRA_MAX_SLOTS} слотов`, code: 'HYDRA_NOT_FULL' });
  if (!forge.basilisk) return res.status(400).json({ error: 'Нужен юнит Basilisk в слоте', code: 'NO_BASILISK' });
  if (getHydraMintCount() >= HYDRA_MINT_CAP) return res.status(400).json({ error: 'Коллекция HydraNFT распродана', code: 'SOLD_OUT' });
  if (forge.pendingMint) {
    const lockErr = await hydraForgeLockError(player, tid);
    if (lockErr) return res.status(409).json(lockErr);
  }
  const wallet = friendly(req.body && req.body.wallet);
  if (!wallet) return res.status(400).json({ error: 'Подключи кошелёк, с которого будешь платить CROWN', code: 'NO_WALLET' });
  const gram = hydraCrownGram(tid);
  const price = crownPriceFor(gram);
  if (!price) return res.status(503).json({ error: 'Курс CROWN сейчас недоступен — попробуй через пару минут', code: 'RATE_UNAVAILABLE' });
  let pw;
  try { pw = await playerCrownWallet(wallet); }
  catch (e) { return res.status(502).json({ error: 'Не удалось проверить кошелёк, попробуй ещё раз', code: 'CHAIN_DOWN' }); }
  if (!pw.jw || pw.balance < price.crown) {
    return res.status(400).json({ error: `На кошельке ${pw.balance ? +pw.balance.toFixed(2) : 0} CROWN, нужно ${price.crown}`, code: 'NOT_ENOUGH_CROWN', need: price.crown, have: pw.balance || 0 });
  }
  { const _so = hydraSoldOutForgeError(forge); if (_so) return res.status(400).json(_so); }
  const gradation = pickHydraGradation(forge);
  const memo = 'HCV-' + randomBytes(4).toString('hex');
  const now = Math.floor(Date.now() / 1000);
  const payTo = hydraCrownPayTo();
  const inv = { memo, tid: String(tid), gram, crown: price.crown, rate: price.rate, spot: price.spot, avg: price.avg, gradation, wallet, payTo, at: now, expiresAt: now + HYDRA_CROWN_TTL_SEC, status: 'open' };
  hydraCrownInvoices()[memo] = inv;
  hydraCrownSave();
  forge.pendingMint = { via: 'crown', memo, gradation, at: now, expiresAt: inv.expiresAt, crown: price.crown, gram };
  db._writePlayer(tid);
  console.log(`[hydra-crown] ${tid} счёт ${memo}: ${price.crown} CROWN (${gram} GRAM × ${price.rate}), тип ${gradation}, кошелёк ${wallet}`);
  res.json({
    ok: true, memo, crown: price.crown, gram, rate: price.rate, gradation, expiresAt: inv.expiresAt,
    to: pw.jw.toString({ urlSafe: true, bounceable: true }),
    amountNano: toNano(JETTON_MSG_TON).toString(),
    payloadB64: jettonTransferPayload({ crown: price.crown, dest: payTo, responseTo: wallet, memo: hydraCrownComment(memo) }),
  });
});

// POST /api/hero/hydra/mint/crown/cancel — Body { memo }: игрок отказался в кошельке.
// Закрывает неоплаченный счёт и снимает запор кузни. Если перевод всё же придёт — вернём GRAM.
router.post('/hydra/mint/crown/cancel', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  const forge = ensureHydraForge(player);
  const memo = String((req.body && req.body.memo) || '');
  const inv = hydraCrownInvoices()[memo];
  if (!inv || String(inv.tid) !== String(tid)) return res.status(404).json({ error: 'not_found' });
  if (inv.status !== 'open' || (forge.pendingMint && forge.pendingMint.memo === memo && forge.pendingMint.paidAt)) {
    return res.status(409).json({ error: 'Счёт уже оплачен или закрыт', code: 'NOT_CANCELLABLE', status: inv.status });
  }
  inv.status = 'cancelled'; inv.closedAt = Math.floor(Date.now() / 1000);
  hydraCrownSave();
  if (forge.pendingMint && forge.pendingMint.memo === memo) { forge.pendingMint = null; db._writePlayer(tid); }
  res.json({ ok: true, ...hydraState(player, tid) });
});

router.get('/rental/state', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  const now = Math.floor(Date.now() / 1000);
  const r = loadRentals();
  if (pruneRentals(r, now)) saveRentals(r);
  // Само-доставка: активная аренда, где я арендатор, но NFT нет в складе — восстановить.
  try { ensureRentedInDelivered(player, tid, r, now); } catch (e) { console.error('[artifact-rental] ensureRentedInDelivered:', e.message); }

  // Свободные для сдачи артефакты (те, что физически в складе).
  const mine = rentableArtifacts(player, tid);
  // Мои заявки на аренду (артефакт лежит в escrow, ждёт арендатора) — «слот заявки».
  const myOffers = r.listings
    .filter((l) => String(l.ownerId) === String(tid) && !l.rentedBy)
    .map((l) => ({ id: l.id, artType: l.artType, name: l.name, img: rentalListingImg(l), priceTon: l.priceTon, days: l.days }));
  // Мои артефакты, сейчас отданные в аренду (с таймером возврата).
  const myRentedOut = r.listings
    .filter((l) => String(l.ownerId) === String(tid) && l.rentedBy)
    .map((l) => ({ id: l.id, artType: l.artType, name: l.name, img: rentalListingImg(l), priceTon: l.priceTon, days: l.days, rentedByName: l.rentedByName || null, rentedUntil: l.rentedUntil || null }));
  // Артефакты, которые Я арендую у других (с таймером до возврата).
  const myRentedIn = r.listings
    .filter((l) => String(l.rentedBy) === String(tid))
    .map((l) => ({ id: l.id, ownerName: l.ownerName, artType: l.artType, name: l.name, img: rentalListingImg(l), priceTon: l.priceTon, days: l.days, rentedUntil: l.rentedUntil || null }));
  // Чужие свободные лоты — можно взять.
  const market = r.listings
    .filter((l) => String(l.ownerId) !== String(tid) && !l.rentedBy)
    .map((l) => ({ id: l.id, ownerName: l.ownerName, artType: l.artType, name: l.name, img: rentalListingImg(l), priceTon: l.priceTon, days: l.days }));
  // availTon — реальный TON для оплаты аренды (без компенсационной брони lockedTons).
  const availTon = Math.max(0, +(((Number(player.tons) || 0) - Math.max(0, Number(player.lockedTons) || 0))).toFixed(6));
  res.json({ ok: true, now, tons: player.tons || 0, availTon, mine, myOffers, myRentedOut, myRentedIn, market, commissionPct: Math.round(RENTAL_HOUSE_COMMISSION * 100) });
});

// POST /api/hero/rental/offer {artType, instanceId, priceTon, days} — «Дать в аренду».
router.post('/rental/offer', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  if (assertNotDemo(player, res)) return;

  const { artType, instanceId } = req.body || {};
  const priceTon = Number(req.body?.priceTon);
  const days = Math.floor(Number(req.body?.days));
  if (!['hydra', 'relikt'].includes(artType)) return res.status(400).json({ error: 'Сдать в аренду можно только HydraNFT или NFTrelikt' });
  if (!Number.isFinite(priceTon) || priceTon <= 0) return res.status(400).json({ error: 'Укажи цену в GRAM' });
  if (!Number.isInteger(days) || days <= 0) return res.status(400).json({ error: 'Укажи срок аренды в сутках' });
  if (days > RENTAL_MAX_DAYS) return res.status(400).json({ error: `Срок аренды — до ${RENTAL_MAX_DAYS} суток`, code: 'MAX_DAYS' });
  if (RENTAL_MIN_TOTAL_TON > 0 && priceTon < RENTAL_MIN_TOTAL_TON) {
    return res.status(400).json({ error: `Минимум ${RENTAL_MIN_TOTAL_TON} GRAM за весь срок аренды`, code: 'MIN_PRICE' });
  }
  if (RENTAL_MIN_TON_PER_DAY > 0 && priceTon < days * RENTAL_MIN_TON_PER_DAY) {
    return res.status(400).json({ error: `Минимум ${RENTAL_MIN_TON_PER_DAY} GRAM в сутки (за ${days} сут. — не меньше ${+(days * RENTAL_MIN_TON_PER_DAY).toFixed(2)} GRAM)`, code: 'MIN_PRICE' });
  }

  const owned = rentableArtifacts(player, tid).find((a) => a.artType === artType && String(a.instanceId) === String(instanceId));
  if (!owned) return res.status(404).json({ error: 'Артефакт не найден в твоём складе' });

  const now = Math.floor(Date.now() / 1000);
  const r = loadRentals();
  pruneRentals(r, now);
  if (r.listings.some((l) => String(l.ownerId) === String(tid) && l.artType === artType && String(l.instanceId) === String(instanceId))) {
    return res.status(409).json({ error: 'Этот артефакт уже выставлен в аренду' });
  }

  // Забираем NFT из склада владельца в escrow-лот («слот заявки»). Для HydraNFT —
  // реальный инстанс (снимаем с героя, вырезаем из инвентаря). Для relikt —
  // identity-NFT: физического инстанса нет, переход владелец↔арендатор делает
  // оверлей аренды реликтов (см. nft-relikt.js). Слот/меч/щит/рамка/боевые
  // функции временно переходят к арендатору, у владельца пропадают.
  let escrow = null;
  let synthetic = false;
  let reliktSlug = null;
  let reliktKind = null;
  if (artType === 'hydra') {
    const real = findInstance(player, instanceId);
    if (!real) return res.status(404).json({ error: 'Артефакт не найден в твоём складе' });
    const changed = unequipInstanceEverywhere(player, instanceId);
    player.artifactInventory = player.artifactInventory.filter((i) => i.instanceId !== instanceId);
    db.updatePlayer(tid, changed
      ? { artifactInventory: player.artifactInventory, heroes: player.heroes }
      : { artifactInventory: player.artifactInventory });
    escrow = real;
  } else {
    // relikt: определяем slug и тип (меч/щит) реликта владельца — их получит арендатор.
    synthetic = true;
    const grants = getReliktRentalGrants(tid, [player.username, player.basiliskLinkUsername]);
    const grant = grants.find((g) => g.slug === String(instanceId)) || null;
    if (!grant) return res.status(404).json({ error: 'NFT Relikt не найден на твоём аккаунте' });
    reliktSlug = grant.slug;
    reliktKind = grant.kind;
    // 15.09: блокируется только ЭТОТ реликт (по slug через оверлей аренды), остальные меч/щиты продолжают работать.
    // Со слота героя снимаем только если у игрока не остаётся ни одного реликта; тогда запоминаем героя,
    // чтобы вернуть реликт в тот же слот при возврате (жалоба @MuLangB 2026-08-22).
    if (grants.length <= 1 && player.reliktEquippedHero) {
      player.reliktEquippedHeroPrev = player.reliktEquippedHero;
      player.reliktEquippedHero = null;
      db.updatePlayer(tid, { reliktEquippedHeroPrev: player.reliktEquippedHeroPrev, reliktEquippedHero: null });
    }
  }

  r.seq += 1;
  const listing = {
    id: `rent_${now}_${r.seq}`,
    ownerId: String(tid), ownerName: displayName(player, tid),
    artType, instanceId: String(instanceId), name: owned.name, img: owned.img || null,
    priceTon: +priceTon.toFixed(6), days,
    createdAt: now, rentedBy: null, rentedByName: null, rentedUntil: null,
    instance: escrow, synthetic, reliktSlug, reliktKind,
  };
  r.listings.push(listing);
  saveRentals(r);

  // Уведомление владельцу «Ты выставил NFT в аренду» ОТКЛЮЧЕНО по просьбе Olegka
  // 2026-09-24 («Отключи всем уведы о том что даются в аренду НФТ»). Лот создаётся
  // молча; уведомление о том, что NFT ВЗЯЛИ в аренду, остаётся (см. /rental/rent).

  // Широковещалка всем «новый NFT в аренду» ОТКЛЮЧЕНА по просьбе Olegka 2026-09-22
  // (спамила всех игроков).

  res.json({ ok: true, listing: { id: listing.id, name: listing.name, priceTon: listing.priceTon, days: listing.days }, inventory: player.artifactInventory });
});

// POST /api/hero/rental/cancel {id} — снять свой лот (если ещё не арендован).
router.post('/rental/cancel', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const { id } = req.body || {};
  const r = loadRentals();
  const listing = r.listings.find((l) => l.id === id);
  if (!listing) return res.status(404).json({ error: 'Лот не найден' });
  if (String(listing.ownerId) !== String(tid)) return res.status(403).json({ error: 'Это не твой лот' });
  if (listing.rentedBy) return res.status(409).json({ error: 'Лот уже арендован, снять нельзя' });

  // Снятие заявки — возвращаем NFT из escrow обратно в склад владельца.
  if (!listing.synthetic && listing.instance) {
    const owner = db.getPlayer(tid);
    if (owner) {
      if (!Array.isArray(owner.artifactInventory)) owner.artifactInventory = [];
      const clean = { ...listing.instance };
      delete clean.rentedUntil; delete clean.rentalListingId; delete clean.rentedFrom;
      owner.artifactInventory.push(clean);
      db.updatePlayer(tid, { artifactInventory: owner.artifactInventory });
    }
  }
  // Снятие лота реликта (identity-NFT) — разблокируем реликт у владельца и
  // возвращаем его в тот же слот героя, где он был до выставления на аренду.
  if (listing.artType === 'relikt') {
    const owner = db.getPlayer(tid);
    if (owner && (owner.reliktRentedOut || (!owner.reliktEquippedHero && owner.reliktEquippedHeroPrev))) {
      const restore = reliktRestoreHeroId(owner);
      db.updatePlayer(tid, { reliktRentedOut: false, reliktEquippedHero: owner.reliktEquippedHero || restore, reliktEquippedHeroPrev: null });
    }
  }
  r.listings = r.listings.filter((l) => l.id !== id);
  saveRentals(r);
  res.json({ ok: true });
});

// POST /api/hero/rental/rent {id} — «Взять в аренду»: оплата аренды в TON.
router.post('/rental/rent', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  if (assertNotDemo(player, res)) return;

  // Владелец (Олег, 19.08.2026): «Взять в аренду» ВЕРНУТЬ, но платить ТОЛЬКО
  // реальным TON — НЕ компенсационным (player.lockedTons — бронь за цену героев).
  // Доступно к оплате = tons - lockedTons (как при выводе/xfer в routes/wallet.js).
  const { id } = req.body || {};
  const now = Math.floor(Date.now() / 1000);
  const r = loadRentals();
  pruneRentals(r, now);
  const listing = r.listings.find((l) => l.id === id);
  if (!listing) return res.status(404).json({ error: 'Лот не найден или уже недоступен' });
  if (String(listing.ownerId) === String(tid)) return res.status(400).json({ error: 'Нельзя арендовать свой артефакт' });
  if (listing.rentedBy) return res.status(409).json({ error: 'Уже арендован' });

  const price = Number(listing.priceTon) || 0;
  const locked = Math.max(0, Number(player.lockedTons) || 0);
  const balance = Math.max(0, +(((Number(player.tons) || 0) - locked)).toFixed(6)); // реальный (не компенсационный) TON
  if (balance < price) {
    return res.status(400).json({ error: `Не хватает реального GRAM (без компенсации): нужно ${price}, доступно ${balance.toFixed(2)}`, code: 'NOT_ENOUGH_TON', need: price, have: balance });
  }

  // Перевод TON от арендатора владельцу (внутриигровой баланс, не вывод).
  // Комиссия дома удерживается С АРЕНДОДАТЕЛЯ: арендатор платит полную price,
  // владелец получает нетто, houseCut идёт в казну игры (SYSTEM).
  const houseCut = +(price * RENTAL_HOUSE_COMMISSION).toFixed(6);
  // 1%-сбор площадки в казну игры сверх комиссии дома (Oleg 2026-08-24) — с арендодателя.
  const platformFee = takePlatformFeeTon(price, `artifact_rental #${listing.id}`);
  const ownerNet = +(price - houseCut - platformFee).toFixed(6);
  // Списываем из ПОЛНОГО баланса; т.к. price ≤ (tons-locked), бронь lockedTons цела.
  player.tons = +(((Number(player.tons) || 0) - price)).toFixed(6);
  const owner = db.getPlayer(listing.ownerId);
  if (owner) {
    db.updatePlayer(listing.ownerId, { tons: +((Number(owner.tons) || 0) + ownerNet).toFixed(6) });
  }
  if (houseCut > 0) {
    creditSystem({ tons: houseCut, source: `artifact_rental #${listing.id}` });
  }

  listing.rentedBy = String(tid);
  listing.rentedByName = displayName(player, tid);
  listing.rentedUntil = now + listing.days * 86400;

  // Выдаём NFT из escrow в склад арендатора (на срок аренды): появляется в
  // складе героев и одевается на героя как обычный артефакт. Метки аренды на
  // инстансе, чтобы его нельзя было пересдать и чтобы находить при возврате.
  // Реликт — identity-NFT: физический инстанс НЕ выдаём (это давало ложную
  // HydraNFT в складе), переход делает оверлей через saveRentals ниже.
  if (listing.artType !== 'relikt' && listing.instance) {
    if (!Array.isArray(player.artifactInventory)) player.artifactInventory = [];
    const rentedInst = {
      ...listing.instance,
      rentedFrom: String(listing.ownerId),
      rentalListingId: listing.id,
      rentedUntil: listing.rentedUntil,
    };
    player.artifactInventory.push(rentedInst);
  }
  db.updatePlayer(tid, { tons: player.tons, artifactInventory: player.artifactInventory });
  saveRentals(r);

  // Уведомляем арендодателя в бот: его NFT взяли в аренду.
  try {
    const artLabel = listing.artType === 'hydra' ? 'HydraNFT' : 'NFTrelikt';
    const artName = listing.name ? ` «${listing.name}»` : '';
    const renterName = listing.rentedByName || 'игрок';
    notifyPlayer(listing.ownerId,
      `🏷️ Твой ${artLabel}${artName} взяли в аренду!\n` +
      `Арендатор: <b>${renterName}</b>\n` +
      `Срок: ${listing.days} сут.\n` +
      `Ты получил: <b>${ownerNet} GRAM</b> (комиссия дома ${houseCut} GRAM).`);
  } catch (_) { /* уведомление не критично */ }

  console.log(`[artifact-rental] ${tid} арендовал ${listing.artType}/${listing.instanceId} у ${listing.ownerId} за ${price} TON (владельцу ${ownerNet}, дом ${houseCut}) на ${listing.days} сут. (до ${listing.rentedUntil})`);
  res.json({ ok: true, tons: player.tons, listing: { id: listing.id, rentedUntil: listing.rentedUntil }, inventory: player.artifactInventory });
});

// ─── Продажа NFT Relikt (Olegka 2026-08-19) ─────────────────────────────────
// Продажа реликта (меч/щит) переносит владение НАВСЕГДА. Каждая заявка на покупку
// требует РУЧНОГО подтверждения владельца в админке (он лично знает о сделке).
// В самой игре TON НЕ движется — расчёт и передача реального NFT на Fragment
// происходят между игроками вне платформы; игра лишь отражает нового владельца
// после подтверждения. Поэтому это НЕ вывод/выплата — жёсткого стопа нет.
const SALE_SETTINGS_KEY = 'reliktSales';
// Минимальные цены выставления реликта на продажу (Олег 2026-09-03): после первой
// «символической» сделки (Михаил→AnykeyAM за 1 TON) пол цен зафиксирован — щит не
// дешевле 30 TON, меч не дешевле 50 TON. Заявки-покупки на уже висящие лоты не трогаем.
const RELIKT_MIN_PRICE_SHIELD_TON = 30;
const RELIKT_MIN_PRICE_SWORD_TON = 50;
// Кому слать уведомление о новой заявке на покупку (владелец Олег по умолчанию).
const RELIKT_SALE_ADMIN_IDS = String(process.env.RELIKT_SALE_ADMIN_IDS || '<ADMIN_TG_ID>')
  .split(',').map((s) => s.trim()).filter(Boolean);

function loadSales() {
  let r = db.getSetting(SALE_SETTINGS_KEY);
  if (!r || typeof r !== 'object') r = {};
  if (!Array.isArray(r.listings)) r.listings = [];
  if (!Array.isArray(r.requests)) r.requests = [];
  if (typeof r.seq !== 'number') r.seq = 0;
  return r;
}
function saveSales(r) {
  db.setSetting(SALE_SETTINGS_KEY, r);
  // Оверлей владения реликтами — единственный источник правды перехода
  // владелец→покупатель. Держим в синхроне с одобренными заявками.
  refreshReliktOwnershipOverlay(r.requests);
  // Оверлей «выставлено на продажу» — активные лоты блокируют реликт в игре.
  refreshReliktForSaleOverlay(r.listings);
}

// Гидратация оверлеев при старте (продажи/лоты переживают рестарт).
try {
  const boot = loadSales();
  refreshReliktOwnershipOverlay(boot.requests);
  refreshReliktForSaleOverlay(boot.listings);
} catch { /* ignore on boot */ }

function saleUsername(player) {
  const u = player && (player.username || player.basiliskLinkUsername);
  return u ? String(u).replace(/^@/, '') : null;
}

// GET /api/hero/relikt-sale/state — состояние продажи для текущего игрока.
router.get('/relikt-sale/state', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  const r = loadSales();

  // Что можно продать — собственный реликт (меч/щит), которого нет в моих активных лотах.
  const grant = getReliktRentalGrant(tid, [player.username, player.basiliskLinkUsername]);
  const alreadyListed = r.listings.some((l) => String(l.sellerId) === String(tid));
  const mine = (grant && !alreadyListed) ? [{
    slug: grant.slug, kind: grant.kind,
    name: grant.kind === 'shield' ? 'NFT Relikt — Щит' : 'NFT Relikt — Меч',
    img: reliktMediumUrl(grant.slug),
  }] : [];

  // Мои активные лоты на продажу.
  const myListings = r.listings
    .filter((l) => String(l.sellerId) === String(tid))
    .map((l) => ({ id: l.id, slug: l.slug, kind: l.kind, name: l.name, img: l.img, priceTon: l.priceTon }));

  // Чужие лоты — можно подать заявку на покупку.
  const pendingByListing = new Set(r.requests.filter((q) => q.status === 'pending').map((q) => q.listingId));
  const market = r.listings
    .filter((l) => String(l.sellerId) !== String(tid))
    .map((l) => ({
      id: l.id, slug: l.slug, kind: l.kind, name: l.name, img: l.img,
      priceTon: l.priceTon, sellerName: l.sellerName,
      pending: pendingByListing.has(l.id),
      myPending: r.requests.some((q) => q.listingId === l.id && String(q.buyerId) === String(tid) && q.status === 'pending'),
    }));

  // Мои заявки на покупку (статусы).
  const myRequests = r.requests
    .filter((q) => String(q.buyerId) === String(tid))
    .map((q) => ({ id: q.id, name: q.name, kind: q.kind, sellerName: q.sellerName, priceTon: q.priceTon, status: q.status, createdAt: q.createdAt }));

  res.json({ ok: true, mine, myListings, market, myRequests });
});

// POST /api/hero/relikt-sale/offer {priceTon} — выставить свой реликт на продажу.
router.post('/relikt-sale/offer', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  if (assertNotDemo(player, res)) return;

  const priceTon = Number(req.body?.priceTon);
  if (!Number.isFinite(priceTon) || priceTon < 0) return res.status(400).json({ error: 'Укажи цену продажи в GRAM' });

  const grant = getReliktRentalGrant(tid, [player.username, player.basiliskLinkUsername]);
  if (!grant) return res.status(404).json({ error: 'У тебя нет NFT Relikt для продажи' });

  // Минимальная цена выставления (Олег 2026-09-03): щит ≥ 30 TON, меч ≥ 50 TON.
  const minPriceTon = grant.kind === 'shield' ? RELIKT_MIN_PRICE_SHIELD_TON : RELIKT_MIN_PRICE_SWORD_TON;
  if (priceTon < minPriceTon) {
    const label = grant.kind === 'shield' ? 'щит' : 'меч';
    return res.status(400).json({ error: `Реликтовый ${label} нельзя выставлять дешевле ${minPriceTon} GRAM` });
  }

  const r = loadSales();
  if (r.listings.some((l) => String(l.sellerId) === String(tid))) {
    return res.status(409).json({ error: 'Твой реликт уже выставлен на продажу' });
  }
  const now = Math.floor(Date.now() / 1000);
  r.seq += 1;
  r.listings.push({
    id: `sale_${now}_${r.seq}`,
    sellerId: String(tid), sellerName: displayName(player, tid), sellerUsername: saleUsername(player),
    slug: grant.slug, kind: grant.kind,
    name: grant.kind === 'shield' ? 'NFT Relikt — Щит' : 'NFT Relikt — Меч',
    img: reliktMediumUrl(grant.slug),
    priceTon: +priceTon.toFixed(6), createdAt: now,
  });
  saveSales(r);
  res.json({ ok: true });
});

// POST /api/hero/relikt-sale/cancel {id} — снять свой лот (если нет одобрения).
router.post('/relikt-sale/cancel', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const { id } = req.body || {};
  const r = loadSales();
  const listing = r.listings.find((l) => l.id === id);
  if (!listing) return res.status(404).json({ error: 'Лот не найден' });
  if (String(listing.sellerId) !== String(tid)) return res.status(403).json({ error: 'Это не твой лот' });
  r.listings = r.listings.filter((l) => l.id !== id);
  // Ожидающие заявки на этот лот аннулируем.
  for (const q of r.requests) {
    if (q.listingId === id && q.status === 'pending') { q.status = 'cancelled'; q.decidedAt = Math.floor(Date.now() / 1000); }
  }
  saveSales(r);
  res.json({ ok: true });
});

// POST /api/hero/relikt-sale/buy {listingId} — заявка на покупку (ждёт подтверждения владельца).
router.post('/relikt-sale/buy', (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  if (assertNotDemo(player, res)) return;

  const { listingId } = req.body || {};
  const r = loadSales();
  const listing = r.listings.find((l) => l.id === listingId);
  if (!listing) return res.status(404).json({ error: 'Лот не найден или уже продан' });
  if (String(listing.sellerId) === String(tid)) return res.status(400).json({ error: 'Нельзя купить свой реликт' });
  if (r.requests.some((q) => q.listingId === listingId && String(q.buyerId) === String(tid) && q.status === 'pending')) {
    return res.status(409).json({ error: 'Заявка уже отправлена и ждёт подтверждения владельца' });
  }

  const now = Math.floor(Date.now() / 1000);
  r.seq += 1;
  const request = {
    id: `req_${now}_${r.seq}`,
    listingId,
    slug: listing.slug, kind: listing.kind, name: listing.name,
    sellerId: String(listing.sellerId), sellerName: listing.sellerName, sellerUsername: listing.sellerUsername || null,
    buyerId: String(tid), buyerName: displayName(player, tid), buyerUsername: saleUsername(player),
    priceTon: listing.priceTon, status: 'pending', createdAt: now, decidedAt: null,
  };
  r.requests.push(request);
  saveSales(r);

  // Уведомляем владельца: кто продаёт и кто покупает (с юзернеймами).
  const sU = request.sellerUsername ? `@${request.sellerUsername}` : `#${String(request.sellerId).slice(-4)}`;
  const bU = request.buyerUsername ? `@${request.buyerUsername}` : `#${String(request.buyerId).slice(-4)}`;
  const kindLabel = request.kind === 'shield' ? 'ЩИТ' : 'МЕЧ';
  const msg = `🗡️ <b>Заявка на покупку NFT Relikt (${kindLabel})</b>\n` +
    `Продавец: <b>${request.sellerName}</b> (${sU})\n` +
    `Покупатель: <b>${request.buyerName}</b> (${bU})\n` +
    `Цена: <b>${request.priceTon} GRAM</b>\n` +
    `Реликт: ${request.slug}\n\n` +
    `Подтверди сделку в админке (раздел «Продажа NFT Relikt»), если она правомерна.`;
  for (const adminId of RELIKT_SALE_ADMIN_IDS) {
    try { notifyPlayer(adminId, msg); } catch (_) { /* ignore */ }
  }

  // Уведомляем продавца, что на его лот пришла заявка.
  try {
    notifyPlayer(request.sellerId,
      `📩 На твой NFT Relikt (${kindLabel}) поступила заявка на покупку от <b>${request.buyerName}</b> (${bU}) за <b>${request.priceTon} GRAM</b>.\n` +
      `Сделка вступит в силу после подтверждения владельцем игры.`);
  } catch (_) { /* ignore */ }

  console.log(`[relikt-sale] заявка ${request.id}: ${request.sellerName}(${sU}) → ${request.buyerName}(${bU}) ${request.slug} за ${request.priceTon} TON`);
  res.json({ ok: true });
});

// ── Админ-функции продажи (вызываются из routes/admin.js под авторизацией) ────
export function getReliktSaleRequestsAdmin() {
  const r = loadSales();
  // Активные лоты (для контекста) + все заявки, свежие сверху.
  const requests = [...r.requests].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return { listings: r.listings, requests };
}

export function approveReliktSale(id) {
  const r = loadSales();
  const request = r.requests.find((q) => q.id === id);
  if (!request) return { error: 'Заявка не найдена', code: 404 };
  if (request.status !== 'pending') return { error: `Заявка уже обработана (${request.status})`, code: 409 };
  const listing = r.listings.find((l) => l.id === request.listingId);
  if (!listing) return { error: 'Лот уже снят с продажи', code: 409 };

  const now = Math.floor(Date.now() / 1000);
  request.status = 'approved';
  request.decidedAt = now;
  // Владение переходит покупателю. Снимаем лот и аннулируем прочие заявки на него.
  r.listings = r.listings.filter((l) => l.id !== listing.id);
  for (const q of r.requests) {
    if (q.listingId === listing.id && q.status === 'pending' && q.id !== request.id) {
      q.status = 'cancelled'; q.decidedAt = now;
    }
  }
  saveSales(r); // rebuild overlay → покупатель теперь владелец реликта

  const kindLabel = request.kind === 'shield' ? 'Щит' : 'Меч';
  try {
    notifyPlayer(request.buyerId, `✅ Сделка подтверждена! NFT Relikt (${kindLabel}) теперь твой. Надень его на героя в Складе → NFT.`);
  } catch (_) { /* ignore */ }
  try {
    notifyPlayer(request.sellerId, `✅ Твоя продажа NFT Relikt (${kindLabel}) подтверждена. Реликт перешёл покупателю ${request.buyerName}.`);
  } catch (_) { /* ignore */ }
  console.log(`[relikt-sale] ОДОБРЕНО ${request.id}: ${request.sellerName} → ${request.buyerName} ${request.slug}`);
  return { ok: true };
}

export function rejectReliktSale(id) {
  const r = loadSales();
  const request = r.requests.find((q) => q.id === id);
  if (!request) return { error: 'Заявка не найдена', code: 404 };
  if (request.status !== 'pending') return { error: `Заявка уже обработана (${request.status})`, code: 409 };
  request.status = 'rejected';
  request.decidedAt = Math.floor(Date.now() / 1000);
  saveSales(r);
  try {
    notifyPlayer(request.buyerId, `❌ Заявка на покупку NFT Relikt отклонена владельцем игры.`);
  } catch (_) { /* ignore */ }
  console.log(`[relikt-sale] ОТКЛОНЕНО ${request.id}`);
  return { ok: true };
}

// -- HydraNFT P2P marketplace (bridge to MR escrow) --
const hydraMarketMr = (path, method, body) => {
  const mr = hydraMr();
  return fetch(mr.url + '/api/nft/hydra/market' + path, {
    method: method || 'GET',
    headers: { 'Content-Type': 'application/json', 'X-Hydra-Secret': mr.secret || '' },
    body: body ? JSON.stringify(body) : undefined,
  }).then((r) => r.json().catch(() => ({})));
};
router.get('/hydra/market/listings', async (req, res) => {
  try { res.json(await fetch(hydraMr().url + '/api/nft/hydra/market/listings').then((r) => r.json())); }
  catch (e) { res.status(502).json({ error: 'mr_unreachable' }); }
});
router.get('/hydra/market/mine', async (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  try { res.json(await fetch(hydraMr().url + '/api/nft/hydra/market/mine?tgid=' + encodeURIComponent(tid)).then((r) => r.json())); }
  catch (e) { res.status(502).json({ error: 'mr_unreachable' }); }
});
router.post('/hydra/market/list', async (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const { nftAddr, index, gradation, priceTon, sellerWallet } = req.body || {};
  try { const d = await hydraMarketMr('/list', 'POST', { sellerTgid: String(tid), sellerWallet, nftAddr, index, gradation, priceTon }); if (!d.ok) return res.status(400).json({ error: d.error || 'list_failed' }); res.json(d); }
  catch (e) { res.status(502).json({ error: 'mr_unreachable' }); }
});
router.post('/hydra/market/buy', async (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const { listingId, buyerWallet } = req.body || {};
  try { const d = await hydraMarketMr('/buy', 'POST', { listingId, buyerTgid: String(tid), buyerWallet }); if (!d.ok) return res.status(400).json({ error: d.error || 'buy_failed' }); res.json(d); }
  catch (e) { res.status(502).json({ error: 'mr_unreachable' }); }
});
router.post('/hydra/market/cancel', async (req, res) => {
  const tid = getAuthTelegramId(req);
  if (!tid) return res.status(400).json({ error: 'telegram_id required' });
  const { listingId } = req.body || {};
  try { const d = await hydraMarketMr('/cancel', 'POST', { listingId, sellerTgid: String(tid) }); if (!d.ok) return res.status(400).json({ error: d.error || 'cancel_failed' }); res.json(d); }
  catch (e) { res.status(502).json({ error: 'mr_unreachable' }); }
});

// Reliable server-side finisher: auto-burn+grant for any player whose forge holds a paid+minted pendingMint,
// independent of the client polling /hydra/mint/finish (client may close before it confirms). Idempotent.
async function pollPendingHydraMints() {
  try {
    for (const p of Object.values(db.data.players || {})) {
      const forge = p && p.hydraForge;
      if (!forge || !forge.pendingMint || !forge.pendingMint.memo) continue;
      if (forge.pendingMint.via === 'crown') continue; // минт за CROWN доводит hydraCrownTick
      if (!Array.isArray(forge.slots) || forge.slots.length < HYDRA_MAX_SLOTS || !forge.basilisk) continue; // already burned
      const tid = p.id || p.telegramId;
      try {
        const r = await fetch(hydraMr().url + '/api/nft/hydra/mint/status?memo=' + encodeURIComponent(forge.pendingMint.memo));
        const st = await r.json().catch(() => ({}));
        if (!st.found || st.status !== 'minted') continue;
        const gradation = forge.pendingMint.gradation || st.gradation;
        if (_hydraIndexOwned(p, st.index)) { forge.slots = []; forge.basilisk = null; forge.pendingMint = null; db._writePlayer(tid); continue; }
        const nft = newArtifactInstance(gradation, 'hydra_mint');
        if (!nft) continue;
        const burnedKinds = forge.slots.map((x) => x.kind);
        const basiliskName = (forge.basilisk && forge.basilisk.name) || 'Basilisk Lega1';
        forge.slots = []; forge.basilisk = null; forge.pendingMint = null;
        nft.power = 1.0; nft.hydraNft = true; nft.gradation = gradation;
        nft.mintedFrom = burnedKinds; nft.basiliskConsumed = basiliskName;
        nft.onchain = { index: st.index, tx: st.tx, collection: 'hydra' };
        ensureInventory(p); p.artifactInventory.push(nft);
        try {
          let ledger = db.getSetting(HYDRA_MINTS_LEDGER_KEY);
          if (!ledger || typeof ledger !== 'object') ledger = {};
          ledger[nft.instanceId] = { telegramId: String(tid), gradation, onchainIndex: st.index, tx: st.tx, burnedKinds, basilisk: basiliskName, at: Math.floor(Date.now() / 1000) };
          db.setSetting(HYDRA_MINTS_LEDGER_KEY, ledger);
        } catch (_) {}
        bumpHydraMintCount();
        db._writePlayer(tid);
        console.log(`[hydra-poll] auto-finished ${tid} #${st.index} ${gradation} — burned 10 leg + Basilisk`);
      } catch (e) { /* transient, retry next tick */ }
    }
  } catch (e) { console.error('[hydra-poll] tick', e.message); }
}
setInterval(() => { pollPendingHydraMints().catch(() => {}); }, 30 * 1000);

const _hydraSyncAt = new Map(); // tid -> last successful sync (ms)
const _hydraSyncing = new Set(); // per-player in-flight guard (no concurrent sync -> no race double-grant)
// True if the player already owns a game HydraNFT for this on-chain index. Single dedup
// invariant across ALL grant paths (mint/finish/poller/sync): <=1 game NFT per on-chain #.
function _hydraIndexOwned(pl, idx) { return !!(pl && Array.isArray(pl.artifactInventory) && pl.artifactInventory.some((a) => a && a.hydraNft && a.onchain && Number(a.onchain.index) === Number(idx))); }
// On-chain indices this player minted through our forge (mint ledger). Такие NFT
// могут жить в кастодиальном/escrow-кошельке MR, а НЕ в личном кошельке игрока —
// тогда holdings?owner=<wallet> их не вернёт. Их НЕЛЬЗЯ ревокать по кошельку: это
// оплаченный продукт крафта, и продать его on-chain из чужого кошелька игрок не
// может. Без этого само-сминченный HydraNFT исчезал (Павел #117, 2026-09-04).
// Отсрочка после минта, а не вечное исключение: NFT доезжает до кошелька не
// мгновенно, но через сутки владение обязан подтверждать блокчейн. Прежний
// бессрочный список позволял отдать NFT другому и оставить предмет себе.
const HYDRA_MINT_GRACE_MS = 30 * 60 * 1000;
// Индексы, которые мы уже видели на кошельке игрока: доставка подтверждена,
// отсрочка им больше не нужна и защищать их нельзя.
const HYDRA_SEEN_KEY = 'hydraIndexSeen';
function _hydraSeen() {
  try { const m = db.getSetting(HYDRA_SEEN_KEY); return (m && typeof m === 'object') ? m : {}; } catch (_) { return {}; }
}
function _hydraMarkSeen(indices) {
  const m = _hydraSeen();
  let n = 0;
  for (const idx of indices) { if (!m[String(idx)]) { m[String(idx)] = 1; n++; } }
  if (n) { try { db.setSetting(HYDRA_SEEN_KEY, m); } catch (e) { console.error('[hydra-seen]', e.message); } }
}
function _hydraMintedIndices(tid) {
  const set = new Set();
  const now = Date.now();
  const seen = _hydraSeen();
  try {
    const ledger = db.getSetting(HYDRA_MINTS_LEDGER_KEY);
    if (ledger && typeof ledger === 'object') {
      for (const rec of Object.values(ledger)) {
        if (!rec || String(rec.telegramId) !== String(tid) || rec.rolledBack === true) continue;
        if (!Number.isFinite(Number(rec.onchainIndex))) continue;
        const at = Number(rec.at || 0) * 1000;
        if (at && now - at > HYDRA_MINT_GRACE_MS) continue;   // отсрочка вышла — решает ончейн
        if (seen[String(rec.onchainIndex)]) continue;         // NFT уже видели на кошельке — защищать нечего
        set.add(Number(rec.onchainIndex));
      }
    }
  } catch (_) {}
  return set;
}

// Реестр закреплений: индекс -> телеграм-аккаунт, за которым он числится.
const HYDRA_INDEX_OWNER_KEY = 'hydraIndexOwner';
function _hydraOwners() {
  try { const m = db.getSetting(HYDRA_INDEX_OWNER_KEY); return (m && typeof m === 'object') ? m : {}; } catch (_) { return {}; }
}
// Запись реестра: { tid, wallet }. Старый формат (просто строка с tid) читаем тоже,
// кошелёк там неизвестен, поэтому такое закрепление не мешает передаче.
function _hydraClaimRec(idx) {
  const v = _hydraOwners()[String(idx)];
  if (!v) return null;
  if (typeof v === 'string') return { tid: v, wallet: '' };
  return { tid: String(v.tid || ''), wallet: String(v.wallet || '') };
}
function _hydraOwnerOf(idx) { const r = _hydraClaimRec(idx); return r && r.tid ? r.tid : null; }
// Держит ли закрепление ЧУЖОЙ аккаунт с тем же кошельком: только это повод не выдавать.
// Другой кошелёк значит NFT сменил владельца, и закрепление переезжает.
function _hydraBlockedBy(idx, tid, wallet) {
  const r = _hydraClaimRec(idx);
  if (!r || !r.tid || r.tid === String(tid)) return false;
  return !!r.wallet && String(r.wallet) === String(wallet);
}
function _hydraClaim(idx, tid, wallet) {
  const m = _hydraOwners();
  const cur = m[String(idx)];
  const same = cur && typeof cur === 'object' && String(cur.tid) === String(tid) && String(cur.wallet || '') === String(wallet || '');
  if (same) return;
  m[String(idx)] = { tid: String(tid), wallet: String(wallet || '') };
  try { db.setSetting(HYDRA_INDEX_OWNER_KEY, m); } catch (e) { console.error('[hydra-claim]', e.message); }
}
// Снять все закрепления аккаунта: вызывается, когда кошелёк отвязан.
function _hydraReleaseAllOf(tid) {
  const m = _hydraOwners();
  let n = 0;
  for (const [idx, owner] of Object.entries(m)) {
    const who = (owner && typeof owner === 'object') ? String(owner.tid || '') : String(owner || '');
    if (who === String(tid)) { delete m[idx]; n++; }
  }
  if (n) { try { db.setSetting(HYDRA_INDEX_OWNER_KEY, m); } catch (e) { console.error('[hydra-claim]', e.message); } }
  return n;
}
function _hydraRelease(idx, tid) {
  const m = _hydraOwners();
  const r = _hydraClaimRec(idx);
  if (!r || r.tid !== String(tid)) return;
  delete m[String(idx)];
  try { db.setSetting(HYDRA_INDEX_OWNER_KEY, m); } catch (e) { console.error('[hydra-claim]', e.message); }
}

// Схлопывание повторов: один ончейн-индекс = один предмет в инвентаре.
// Дубли выдавались параллельными сверками, у отдельных игроков доходило до девяти
// копий одного индекса. Оставляем самый ранний экземпляр, остальные снимаем.
function _dedupeHydra(player) {
  const inv = player.artifactInventory || [];
  const seen = new Set();
  const kept = [];
  let dropped = 0;
  for (const a of inv) {
    const idx = (a && a.hydraNft && a.onchain && Number.isFinite(Number(a.onchain.index))) ? Number(a.onchain.index) : null;
    if (idx == null) { kept.push(a); continue; }
    if (seen.has(idx)) { dropped++; continue; }
    seen.add(idx); kept.push(a);
  }
  if (dropped) player.artifactInventory = kept;
  return dropped;
}

// Снятое с героя не должно оставаться надетым: иначе предмет пропал, а статы идут.
function _dropDeadEquips(player) {
  const have = new Set((player.artifactInventory || []).map((a) => a && a.instanceId).filter(Boolean));
  let dropped = 0;
  for (const h of Object.values(player.heroes || {})) {
    if (!h || typeof h !== 'object' || !h.artifacts) continue;
    for (const [slot, inst] of Object.entries(h.artifacts)) {
      if (inst && !have.has(inst)) { delete h.artifacts[slot]; dropped++; }
    }
  }
  return dropped;
}
function hydraSyncDue(tid, minMs = 90000) { const t = _hydraSyncAt.get(String(tid)) || 0; return Date.now() - t >= minMs; }
async function syncHydraHoldings(player, tid) {
  const _lk = String(tid);
  if (_hydraSyncing.has(_lk)) return; // already syncing this player -> skip (prevents duplicate grants)
  _hydraSyncing.add(_lk);
  try {
    const wallet = player && player.walletAddress;
    if (!wallet) {
      // Кошелька нет — доказать владение нечем. Освобождаем индексы, чтобы их мог
      // занять тот аккаунт, к которому кошелёк подключат.
      const freed = _hydraReleaseAllOf(tid);
      if (freed) console.log(`[hydra-sync] ${tid} кошелёк отвязан, освобождено индексов: ${freed}`);
      return;
    }
    const r = await fetch(hydraMr().url + '/api/nft/hydra/holdings?owner=' + encodeURIComponent(wallet));
    const d = await r.json().catch(() => ({}));
    if (!d || !d.ok || !Array.isArray(d.holdings)) return; // failed read -> never mutate (no false revokes)
    ensureInventory(player);
    const owned = new Map();
    for (const h of d.holdings) { const i = Number(h.index); if (Number.isFinite(i)) owned.set(i, h.type); }
    if (owned.size) _hydraMarkSeen([...owned.keys()]);        // доставка подтверждена
    const inv = player.artifactInventory;
    let changed = false;
    // Память на случай возврата: индекс -> { экземпляр, герой, слот }. Без неё
    // предмет возвращается новым instanceId, ссылка героя умирает, и игрок видит,
    // что артефакт «слетел».
    const mem = (player.hydraSlotMemory && typeof player.hydraSlotMemory === 'object') ? player.hydraSlotMemory : {};
    player.hydraSlotMemory = mem;
    const rememberSlot = (a, idx) => {
      if (!a || !a.instanceId) return;
      const rec = { inst: a.instanceId, at: Date.now() };
      for (const [hid, h] of Object.entries(player.heroes || {})) {
        if (!h || typeof h !== 'object' || !h.artifacts) continue;
        for (const [slot, inst] of Object.entries(h.artifacts)) {
          if (inst === a.instanceId) { rec.heroId = hid; rec.slot = slot; }
        }
      }
      mem[String(idx)] = rec;
    };
    // Сданные в аренду HydraNFT (как реликты, Olegka 2026-09-15 «с Гидра сделай как с
    // реликтами аренду»): NFT игрока лежит в escrow рентал-лота, физически не в его
    // инвентаре, но кошелёк ещё держит его on-chain. Без защиты grant-цикл ниже
    // пере-выдал бы владельцу ДУБЛЬ во время аренды. Держим набор индексов, что ЭТОТ
    // владелец сейчас сдал в аренду (rentedBy=любой, включая ещё не арендованный лот),
    // и пропускаем их при выдаче — экземпляр у арендатора.
    const rentedOutIdx = new Set();
    try {
      for (const l of (loadRentals().listings || [])) {
        if (l.artType !== 'hydra' || String(l.ownerId) !== String(tid)) continue;
        const li = l.instance && l.instance.onchain && Number(l.instance.onchain.index);
        if (Number.isFinite(li)) rentedOutIdx.add(Number(li));
      }
    } catch (_) { /* rentals недоступны -> прежнее поведение */ }
    // revoke on-chain-backed hydra artifacts no longer owned (legacy = no onchain.index -> keep)
    const selfMinted = _hydraMintedIndices(tid); // кастодиальные крафты — не ревокать
    // Выставленные НА ПРОДАЖУ P2P NFT лежат в escrow-кошельке MR, поэтому пропадают
    // из holdings кошелька игрока. Раньше это ревокало предмет → аура (проценты к
    // войскам/добыче) слетала в момент выставления и возвращалась при снятии с продажи
    // (Олег 12.09 «выставляешь — снимается процент, снимаешь — добавляется»). Продавец
    // ВЛАДЕЕТ NFT до фактической покупки — свои активные лоты держим как «свои», аура не слетает.
    const revokeCands = inv.filter((a) => a && a.hydraNft && a.onchain && Number.isFinite(Number(a.onchain.index))
      && !selfMinted.has(Number(a.onchain.index)) && !owned.has(Number(a.onchain.index))).map((a) => Number(a.onchain.index));
    const listedByOwner = new Set();
    if (revokeCands.length) {
      try {
        const dd = await fetch(hydraMr().url + '/api/nft/hydra/market/mine?tgid=' + encodeURIComponent(tid)).then((rr) => rr.json());
        for (const l of (dd && Array.isArray(dd.listings) ? dd.listings : [])) {
          const st = l && String(l.status || '').toLowerCase();
          if (!st || st === 'sold' || st === 'cancelled' || st === 'canceled') continue; // продан/снят — не держим
          const li = Number(l.index ?? l.nftIndex ?? l.onchainIndex ?? (l.onchain && l.onchain.index));
          if (Number.isFinite(li)) listedByOwner.add(li);
        }
      } catch (_) { /* MR недоступен -> прежнее поведение (аура может кратко слететь) */ }
    }
    const kept = inv.filter((a) => {
      if (!a || !a.hydraNft) return true;
      // Арендованный HydraNFT (взят в аренду у другого игрока) — как реликт: его
      // держит рентал-лот/само-доставка, а не on-chain владение. Арендатор НЕ владелец
      // on-chain, поэтому без этой защиты sync ревокал бы предмет у арендатора (флап
      // «то есть, то нет»). Жизненный цикл аренды рулит pruneRentals/returnRentalToOwner.
      if (a.rentedFrom) return true;
      const idx = (a.onchain && Number.isFinite(Number(a.onchain.index))) ? Number(a.onchain.index) : null;
      if (idx == null) return true;
      if (selfMinted.has(idx)) return true;                       // отсрочка после минта
      if (!owned.has(idx)) {
        if (listedByOwner.has(idx)) return true;                  // свой активный лот в escrow — владеем до продажи, аура остаётся
        rememberSlot(a, idx); _hydraRelease(idx, tid); return false; // NFT ушёл с кошелька
      }
      if (_hydraBlockedBy(idx, tid, wallet)) { rememberSlot(a, idx); return false; } // тот же кошелёк, другой аккаунт
      _hydraClaim(idx, tid, wallet);                              // владеем ончейн — закрепляем за собой
      return true;
    });
    if (kept.length !== inv.length) { player.artifactInventory = kept; changed = true; }
    // grant missing holdings
    const have = new Set(player.artifactInventory.filter((a) => a && a.hydraNft && a.onchain && Number.isFinite(Number(a.onchain.index))).map((a) => Number(a.onchain.index)));
    for (const [idx, type] of owned) {
      if (!type) continue;
      if (rentedOutIdx.has(idx)) continue;              // сдан в аренду — экземпляр у арендатора, не дублируем
      if (_hydraBlockedBy(idx, tid, wallet)) continue;  // один NFT = один аккаунт, если кошелёк общий
      if (_hydraIndexOwned(player, idx)) { _hydraClaim(idx, tid, wallet); continue; } // already granted -> no dup
      const nft = newArtifactInstance(type, 'hydra_onchain');
      if (!nft) continue;
      nft.power = 1.0; nft.hydraNft = true; nft.gradation = type;
      nft.onchain = { index: idx, collection: 'hydra' };
      // Возвращаем ТОТ ЖЕ экземпляр и на тот же слот героя, если он свободен:
      // иначе предмет вернётся снятым и это читается как «пропал».
      const back = mem[String(idx)];
      if (back && back.inst) {
        nft.instanceId = back.inst;
        if (back.heroId && back.slot) {
          const h = (player.heroes || {})[back.heroId];
          if (h && typeof h === 'object') {
            h.artifacts = h.artifacts || {};
            if (!h.artifacts[back.slot]) {
              h.artifacts[back.slot] = nft.instanceId;
              console.log(`[hydra-sync] ${tid} индекс ${idx} возвращён на героя ${back.heroId}, слот ${back.slot}`);
            }
          }
        }
        delete mem[String(idx)];
      }
      player.artifactInventory.push(nft); _hydraClaim(idx, tid, wallet); changed = true;
    }
    const dedup = _dedupeHydra(player);
    if (dedup) { changed = true; console.log(`[hydra-sync] ${tid} снято дублей: ${dedup}`); }
    const deadEq = _dropDeadEquips(player);
    if (deadEq) { changed = true; console.log(`[hydra-sync] ${tid} снято с героя несуществующих предметов: ${deadEq}`); }
    _hydraSyncAt.set(String(tid), Date.now());
    if (changed) { db._writePlayer(tid); console.log(`[hydra-sync] ${tid} reconciled to ${owned.size} on-chain HydraNFT`); }
  } catch (e) { /* transient */ } finally { _hydraSyncing.delete(_lk); }
}

export { syncHydraHoldings, hydraSyncDue, _dedupeHydra, _dropDeadEquips };
export default router;
