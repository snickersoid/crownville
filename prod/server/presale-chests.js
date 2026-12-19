// Survivors presale founder chests — distributed in the Crownville warehouse (Драгоценности).
// STANDALONE system: own player.presaleChests array + own routes, does NOT touch league chests,
// so the same module drops cleanly onto prod later. One chest per DISTINCT tier a player bought
// (= one founder medal). Opening a chest credits:
//   • gold → balance (emission)
//   • resources → food/wood/ore, each = gold/10 (Oleg 28.08.2026)
//   • artifacts → inventory, by rarity/count from the promo (15/15/20 for low tiers, 8/18 legendary)
//   • HydraNFT (gold/founder tiers) → FREE Very-Rare mint to the player's connected wallet via MR.
// This is game-economy emission (no TON moved) except the tiny mint gas from the MINT wallet.
import fs from 'fs';
import db from './db.js';
import { faucetOpen, chestLockedMsg } from './faucets.js'; // СУНДУКИ-1312
import { recordEmissionLog } from './emission-log.js';
import { pickRandomArtifactKind, newArtifactInstance } from './artifacts.js';

const HYDRA_MR_FILE = '/app/server/data/hydra-mr.json';
function hydraMr() {
  try { return JSON.parse(fs.readFileSync(HYDRA_MR_FILE, 'utf8')); }
  catch (e) { return { url: 'https://nft.memberrewards.pro', secret: '' }; }
}

// Tier (GRAM) -> chest contents. Gold & legendary counts from Oleg's promo; resources = gold/10
// each of food/wood/ore; low-tier artifact counts 15/15/20 (Oleg approved); hydra 0/0/0/1/2,
// minted from the Very Rare band (Seal/Ring/Aura).
export const PRESALE_TIERS = {
  1:  { skin: 'wooden',   icon: '🪵', name: 'Survival — Деревянный путь', gold: 50000,   artRarity: 'uncommon',  artCount: 15, hydra: 0 },
  5:  { skin: 'bronze',   icon: '⚙️', name: 'Survival — Оловянный путь',  gold: 300000,  artRarity: 'rare',      artCount: 15, hydra: 0 },
  10: { skin: 'silver',   icon: '⚪', name: 'Survival — Серебряный путь', gold: 800000,  artRarity: 'epic',      artCount: 20, hydra: 0 },
  30: { skin: 'gold',     icon: '🟡', name: 'Survival — Золотой путь',    gold: 3000000, artRarity: 'legendary', artCount: 8,  hydra: 1 },
  50: { skin: 'platinum', icon: '🟣', name: 'Survival — Путь Основателя', gold: 7000000, artRarity: 'legendary', artCount: 18, hydra: 2 },
};

function buildChest(tier) {
  const spec = PRESALE_TIERS[tier];
  if (!spec) return null;
  const res = Math.floor(spec.gold / 10);
  return {
    id: `pc_${tier}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    kind: 'presale',
    tier: Number(tier),
    skin: spec.skin,
    icon: spec.icon,
    name: spec.name,
    gold: spec.gold,
    resBundle: { food: res, wood: res, ore: res },
    artRarity: spec.artRarity,
    artCount: spec.artCount,
    hydra: spec.hydra,
    opened: false,
    grantedAt: Math.floor(Date.now() / 1000),
  };
}

// Grant closed chests for the given DISTINCT tiers. Idempotent: a tier already granted (tracked
// in player.presaleChestsGranted) is never granted again — even after the chest is opened and
// removed. Returns { ok, granted:[tiers] }.
export function grantPresaleChests(playerId, tiers) {
  const p = db.getPlayer(playerId);
  if (!p) return { ok: false, error: 'no_player' };
  const already = (p.presaleChestsGranted && typeof p.presaleChestsGranted === 'object') ? { ...p.presaleChestsGranted } : {};
  const chests = Array.isArray(p.presaleChests) ? p.presaleChests.slice() : [];
  const granted = [];
  for (const raw of (tiers || [])) {
    const tier = Number(raw);
    if (!PRESALE_TIERS[tier]) continue;
    if (already[tier]) continue;
    const chest = buildChest(tier);
    if (!chest) continue;
    chests.push(chest);
    already[tier] = { at: Math.floor(Date.now() / 1000), chestId: chest.id };
    granted.push(tier);
  }
  if (!granted.length) return { ok: true, granted: [] };
  db.updatePlayer(playerId, { presaleChests: chests, presaleChestsGranted: already });
  console.log(`[presale-chest] ${playerId} granted tiers ${granted.join(',')}`);
  return { ok: true, granted };
}

// Lazy grant: the first time a not-yet-checked player opens the warehouse, pull their presale
// badges from MR and grant any owed chests. `presaleChecked` ensures MR is hit at most once per
// player. Covers buyers who had no Crownville account at mass-grant time + all future buyers.
export async function ensurePresaleChests(playerId) {
  const p = db.getPlayer(playerId);
  if (!p) return;
  if (p.presaleChecked || (p.presaleChestsGranted && Object.keys(p.presaleChestsGranted).length)) return;
  try {
    const r = await fetch('https://memberrewards.pro/api/survivors/presale/me?tgid=' + encodeURIComponent(String(playerId)));
    const j = await r.json();
    const badges = Array.isArray(j && j.badges) ? j.badges.map(Number).filter((t) => PRESALE_TIERS[t]) : [];
    if (badges.length) grantPresaleChests(playerId, badges);
    db.updatePlayer(playerId, { presaleChecked: true });
  } catch (_) { /* leave unchecked — retry on next open */ }
}

export function listPresaleChests(playerId) {
  const p = db.getPlayer(playerId);
  if (!p) return [];
  const chests = Array.isArray(p.presaleChests) ? p.presaleChests.filter((c) => c && !c.opened) : [];
  // Opportunistically mint any hydra that was awaiting a wallet, now that one may be linked.
  reconcileHydra(playerId).catch(() => {});
  return chests;
}

// Ask MR to FREE-mint `count` Very-Rare HydraNFT to `wallet`, idempotent by `key` (chest id).
async function requestHydraMint(playerId, wallet, count, key) {
  const mr = hydraMr();
  if (!mr.url || !mr.secret) throw new Error('mr_not_configured');
  const r = await fetch(mr.url + '/api/nft/hydra/mint/grant', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Hydra-Secret': mr.secret },
    body: JSON.stringify({ telegramId: String(playerId), wallet, count, key, rarity: 'Very Rare' }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) throw new Error(j.error || ('mr_http_' + r.status));
  return j;
}

// Fire the mint for any hydra entitlement still awaiting a wallet, once walletAddress is known.
export async function reconcileHydra(playerId) {
  const p = db.getPlayer(playerId);
  if (!p) return;
  const wallet = p.walletAddress || null;
  const ents = Array.isArray(p.hydraEntitlements) ? p.hydraEntitlements.slice() : [];
  if (!wallet || !ents.some((e) => e && e.status === 'awaiting_wallet')) return;
  let changed = false;
  for (const e of ents) {
    if (!e || e.status !== 'awaiting_wallet') continue;
    try {
      await requestHydraMint(playerId, wallet, e.count, e.key);
      e.status = 'minting'; e.wallet = wallet; e.sentAt = Math.floor(Date.now() / 1000);
      changed = true;
    } catch (err) { console.warn(`[presale-chest] reconcile hydra ${e.key} for ${playerId}:`, err.message); }
  }
  if (changed) db.updatePlayer(playerId, { hydraEntitlements: ents });
}

// Open a presale chest — credit gold + resources + artifacts; trigger hydra mint if the tier has one.
export async function openPresaleChest(playerId, chestId) {
  const p = db.getPlayer(playerId);
  if (!p) return null;
  // СУНДУКИ-1312: пока флаг закрыт, сундук не открывается ни из игры, ни по внутреннему вызову; содержимое не меняется.
  if (!faucetOpen('founder_chest')) { const e = new Error(chestLockedMsg(p.languageCode)); e.code = 'chest_locked'; throw e; }
  const chests = Array.isArray(p.presaleChests) ? p.presaleChests.slice() : [];
  if (!chests.length) return null;
  const i = chestId
    ? chests.findIndex((c) => c && c.id === chestId && !c.opened)
    : chests.findIndex((c) => c && !c.opened);
  if (i < 0) return null;
  const chest = chests[i];

  // Gold + resources (emission — game economy, bypasses loot skim).
  const resources = { gold: 0, food: 0, wood: 0, ore: 0, ...(p.resources || {}) };
  const gold = Math.max(0, Math.floor(chest.gold || 0));
  if (gold > 0) { resources.gold = +((Number(resources.gold) || 0) + gold).toFixed(1); recordEmissionLog('gold', gold); }
  const rb = chest.resBundle || { food: 0, wood: 0, ore: 0 };
  for (const k of ['food', 'wood', 'ore']) {
    const v = Math.max(0, Math.floor(rb[k] || 0));
    if (v > 0) { resources[k] = +((Number(resources[k]) || 0) + v).toFixed(1); recordEmissionLog(k, v); }
  }

  // Artifacts — real instances of the chest's rarity.
  const inv = Array.isArray(p.artifactInventory) ? p.artifactInventory.slice() : [];
  const artCount = Math.max(0, Math.floor(chest.artCount || 0));
  const artRarity = chest.artRarity || 'common';
  let artGranted = 0;
  for (let k = 0; k < artCount; k++) {
    const kind = pickRandomArtifactKind(artRarity);
    if (!kind) continue;
    const inst = newArtifactInstance(kind, 'presale_chest');
    if (!inst) continue;
    inv.push(inst); artGranted++;
  }

  chests.splice(i, 1);

  // HydraNFT entitlement (gold/founder). Mint now if wallet linked, else await the wallet.
  const wallet = p.walletAddress || null;
  const ents = Array.isArray(p.hydraEntitlements) ? p.hydraEntitlements.slice() : [];
  let hydraStatus = null;
  if (chest.hydra > 0) {
    const ent = { key: chest.id, tier: chest.tier, count: chest.hydra, status: 'awaiting_wallet', wallet: null, at: Math.floor(Date.now() / 1000) };
    if (wallet) {
      try { await requestHydraMint(playerId, wallet, chest.hydra, chest.id); ent.status = 'minting'; ent.wallet = wallet; ent.sentAt = ent.at; }
      catch (e) { console.warn(`[presale-chest] hydra mint ${chest.id} for ${playerId}:`, e.message); }
    }
    ents.push(ent);
    hydraStatus = ent.status;
  }

  const updates = { resources, presaleChests: chests, _noLootSkim: true };
  if (artGranted > 0) updates.artifactInventory = inv;
  if (chest.hydra > 0) updates.hydraEntitlements = ents;
  db.updatePlayer(playerId, updates);

  console.log(`[presale-chest] ${playerId} OPENED ${chest.id} tier${chest.tier} +${gold}g +${rb.food}res +${artGranted}x${artRarity} hydra=${chest.hydra}(${hydraStatus || '-'})`);
  return {
    tier: chest.tier, skin: chest.skin, icon: chest.icon, name: chest.name,
    gold, resBundle: rb, artRarity, artCount: artGranted,
    hydra: chest.hydra, hydraStatus, needWallet: chest.hydra > 0 && !wallet,
  };
}
