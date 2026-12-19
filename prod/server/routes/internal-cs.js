// Cross-project GOLD bridge: Crownville <-> CS (Crownville Survival). Oleg 2026-08-22.
//
// Same shared identity as the Basilisk bridge — the Telegram ID is the key, so a
// player's gold is visible/movable between the two games only when the IDs match.
// CS "knocks" here to (1) link/bind an account, (2) read the player's gold
// readings, and (3) move gold in either direction:
//   • CS -> Crownville  : POST /grant-gold  (credit CV player's gold)
//   • Crownville -> CS   : POST /debit-gold  (withdraw CV player's gold to CS)
//
// Auth: shared secret in `X-Event-Secret` (timing-safe compare), same convention
// as the Basilisk bridge so CS reuses one integration. Uses CS_BRIDGE_SECRET when
// set, otherwise falls back to the existing EVENT_BRIDGE_SECRET / EVENT_MINT_SECRET
// so the bridge works out of the box. Fails closed (403) if no secret configured.
//
// Idempotency: every transfer carries a transferId; a repeat call returns the
// same result without moving gold twice (settings.csGoldGrantsIn / csGoldDebitsOut).
//
// NOTE: gold is pure in-game economy (no TON movement), so this bridge is safe to
// operate autonomously per the owner's 2026-08-07 permission.
import { faucetOpen, faucetMsg } from '../faucets.js'; // РАЗДАЧИ-1212
import express from 'express';
import crypto from 'crypto';
import db from '../db.js';

const router = express.Router();

const CS_SECRET = process.env.CS_BRIDGE_SECRET
  || process.env.EVENT_BRIDGE_SECRET
  || process.env.EVENT_MINT_SECRET
  || '';

const LINKS_KEY = 'csLinks';
const GRANTS_IN_KEY = 'csGoldGrantsIn';   // CS -> Crownville (credit)
const DEBITS_OUT_KEY = 'csGoldDebitsOut'; // Crownville -> CS (withdraw)
const LEDGER_KEY = 'csGoldLedger';        // per-player reconciliation of net flow
const REJECTED_KEY = 'csGoldDebitsRejected'; // CV->CS debits we refused (abuse watch)

// ─── Abuse watch (Oleg, 2026-08-25) ────────────────────────────────────────────
// Oleg flagged: "перевод 1млн в CS выполнен, но со счёта Crownville не ушёл — это
// могут использовать как абьюз". The only way gold leaves Crownville for CS is the
// `/debit-gold` endpoint below. If CS credits its own side without a matching (and
// SUCCESSFUL) debit here, the player duplicates gold across the two games.
//
// We can't reach into CS, so on the Crownville side we (1) keep a running ledger of
// every cross-game move, (2) record + ALERT the owner whenever a debit is REJECTED
// (that's exactly "transfer attempted but gold didn't leave"), and (3) alert on each
// completed move so Oleg can watch the flow. Owner alert reuses the credit.js convention.
const OWNER_ID = process.env.CS_ALERT_OWNER_ID || '<ADMIN_TG_ID>';
const BOT_TOKEN = process.env.BOT_TOKEN || '';
function notifyOwner(text) {
  if (!BOT_TOKEN) return;
  try {
    fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: Number(OWNER_ID), text, parse_mode: 'HTML' }),
    }).catch(() => {});
  } catch (_) { /* fire-and-forget */ }
}

// Accumulate net cross-game flow per player: grants-in add, debits-out subtract.
// A healthy round-trip nets to ~0; a persistently positive `net` for a player means
// Crownville handed out (or CS pulled) more than it took back — a reconciliation flag.
function recordLedger(dir, telegramId, amount) {
  const led = loadMap(LEDGER_KEY);
  const id = String(telegramId);
  const row = led[id] || { in: 0, out: 0, net: 0, events: 0, rejected: 0, rejectedAmount: 0 };
  if (dir === 'in') { row.in += amount; row.net += amount; }
  else if (dir === 'out') { row.out += amount; row.net -= amount; }
  else if (dir === 'reject') { row.rejected = (row.rejected || 0) + 1; row.rejectedAmount = (row.rejectedAmount || 0) + amount; }
  if (dir !== 'reject') row.events += 1;
  row.lastAt = Math.floor(Date.now() / 1000);
  led[id] = row;
  db.setSetting(LEDGER_KEY, led);
  return row;
}

function timingSafeEq(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (ba.length !== bb.length) return false;
  try { return crypto.timingSafeEqual(ba, bb); } catch { return false; }
}

function authed(req) {
  if (!CS_SECRET) return false;
  const provided = req.headers['x-event-secret'] || req.headers['x-cs-secret'];
  return timingSafeEq(provided, CS_SECRET);
}

// Accept the same id aliases as the Basilisk bridge so CS can send whichever it holds.
function pickTelegramId(b) {
  return b.telegramId ?? b.tgId ?? b.crownvilleId ?? b.csId ?? b.userId;
}

function loadMap(key) {
  const m = db.getSetting(key);
  return (m && typeof m === 'object') ? m : {};
}

/** Full gold picture: on-hand + loot-vault + gold bank deposits.
 *
 * `mainGold` is THE number CS must mirror: it equals the primary gold balance the
 * player sees in Crownville's top ResourceBar (= resources.gold, on-hand only).
 * Bank deposits and the loot vault are separate stashes shown on their own panels,
 * so they are NOT part of the main balance. Per Oleg (2026-08-23) "банк не в счёт":
 * CS should read `mainGold` to make the two numbers match.
 *
 * Extra fields kept for callers that want more reach:
 *   • nonBankGold — spendable outside the bank (on-hand + loot vault), bank excluded.
 *   • totalGold   — everything (on-hand + loot vault + bank).
 */
function goldSnapshot(player) {
  const onHand = Math.floor(Number(player.resources?.gold) || 0);
  const vault = Math.floor(Number(player.lootVault?.gold) || 0);
  let bank = 0, land = 0;
  for (const d of (player.bankDeposits || [])) {
    if (d && d.locked) { land += Math.floor(Number(d.amount) || 0); continue; }   // копилка на землю — только для земли
    if (d && d.resource === 'gold') bank += Math.floor(Number(d.amount) || 0);
  }
  return {
    gold: onHand,
    mainGold: onHand,               // primary balance CS mirrors (bank excluded)
    lootVaultGold: vault,
    bankGold: bank,
    nonBankGold: onHand + vault,    // spendable, bank excluded
    totalGold: onHand + vault + bank,
    landGold: land,                 // копилка на землю (12.12)
  };
}

function playerView(telegramId, player) {
  const buildings = Array.isArray(player.buildings) ? player.buildings : [];
  const townhall = buildings.find(b => b && b.type === 'townhall');
  return {
    telegramId: String(telegramId),
    exists: true,
    name: player.name || player.username || null,
    townhall: Math.floor(Number(townhall?.level) || Number(player.townhallLevel) || 0),
    ...goldSnapshot(player),
  };
}

// Draw `amount` of gold from the full picture that the snapshot advertises:
// on-hand first, then the loot vault, then gold bank deposits (draining principal,
// scaling remaining accrued interest proportionally; a fully drained deposit is
// removed). Returns the db.updatePlayer `updates` plus a source breakdown, or
// { ok:false } if the player's TOTAL gold is short — never mutating on shortfall.
//
// This is what makes the CS bridge actually usable: ~98% of player gold lives in
// bank deposits (gold audit 2026-08-21), so an on-hand-only debit would report a
// large totalGold yet fail `insufficient_gold` on nearly every real transfer.
// `scope` picks how far the draw reaches:
//   • 'main'    — on-hand only (mirrors the displayed main balance; bank excluded).
//   • 'nonbank' — on-hand + loot vault (bank excluded).
//   • 'all'     — on-hand + loot vault + bank deposits (legacy full cascade).
function debitGoldCascade(player, amount, { onlyHand = false, scope } = {}) {
  const s = scope || (onlyHand ? 'main' : 'all');
  const reachVault = s !== 'main' && s !== 'land';
  const reachBank = s === 'all';
  const reachLand = s === 'land';   // земля НЗ: на руках → копилка на землю

  const snap = goldSnapshot(player);
  const reachable = reachLand ? snap.gold + snap.landGold : (reachBank ? snap.totalGold : (reachVault ? snap.nonBankGold : snap.gold));
  if (reachable < amount) return { ok: false, have: reachable, need: amount };

  let remaining = amount;
  const updates = {};
  let fromHand = 0, fromVault = 0, fromBank = 0;

  // 1) on-hand
  const hand = snap.gold;
  const takeHand = Math.min(remaining, hand);
  if (takeHand > 0) {
    updates.resources = { ...(player.resources || {}), gold: hand - takeHand };
    remaining -= takeHand; fromHand = takeHand;
  }

  // 2) loot vault
  if (reachVault && remaining > 0) {
    const vault = snap.lootVaultGold;
    const takeVault = Math.min(remaining, vault);
    if (takeVault > 0) {
      updates.lootVault = { ...(player.lootVault || {}), gold: vault - takeVault };
      remaining -= takeVault; fromVault = takeVault;
    }
  }

  // 3) gold bank deposits (principal, oldest-first)
  if (reachBank && remaining > 0) {
    const deposits = (player.bankDeposits || []).map(d => ({ ...d }));
    for (const d of deposits) {
      if (remaining <= 0) break;
      if (!d || d.resource !== 'gold' || d.locked) continue;
      const principal = Math.floor(Number(d.amount) || 0);
      if (principal <= 0) continue;
      const take = Math.min(remaining, principal);
      const keepRatio = (principal - take) / principal;
      d.amount = principal - take;
      d.interest = +(((Number(d.interest) || 0) * keepRatio)).toFixed(1);
      remaining -= take; fromBank += take;
    }
    updates.bankDeposits = deposits.filter(d => !(d.resource === 'gold' && Math.floor(Number(d.amount) || 0) <= 0));
  }

  // 4) копилка на землю — только scope 'land'
  if (reachLand && remaining > 0) {
    const deposits = (updates.bankDeposits || player.bankDeposits || []).map(d => ({ ...d }));
    for (const d of deposits) {
      if (remaining <= 0) break;
      if (!d || !d.locked) continue;
      const have = Math.floor(Number(d.amount) || 0);
      const take = Math.min(remaining, have);
      d.amount = have - take; remaining -= take; fromBank += take;
    }
    updates.bankDeposits = deposits;
  }

  updates._noLootSkim = true;
  const totalAfter = snap.totalGold - amount;
  return { ok: true, updates, fromHand, fromVault, fromBank, totalAfter };
}

// ─── POST /api/internal/cs/link ─── CS knocks to bind an account.
// Body: { telegramId|tgId|csId|userId, csUserId?, reqId? }
// Records the link and returns the player's gold readings (only if the IDs match).
router.post('/link', (req, res) => {
  if (!authed(req)) return res.status(403).json({ ok: false, error: 'forbidden' });
  const b = req.body || {};
  const telegramId = pickTelegramId(b);
  if (!telegramId) return res.status(400).json({ ok: false, error: 'missing_fields' });

  const player = db.getPlayer(String(telegramId));
  if (!player) return res.status(404).json({ ok: false, error: 'not_found', player: { exists: false } });

  const links = loadMap(LINKS_KEY);
  const now = Math.floor(Date.now() / 1000);
  const prev = links[String(telegramId)] || {};
  links[String(telegramId)] = {
    csUserId: b.csUserId != null ? String(b.csUserId) : (prev.csUserId ?? null),
    linkedAt: prev.linkedAt || now,
    lastSeenAt: now,
  };
  db.setSetting(LINKS_KEY, links);
  console.log(`[cs-link] linked ${telegramId} (cs=${b.csUserId ?? '-'})`);
  res.json({ ok: true, linked: true, player: playerView(telegramId, player) });
});

// ─── GET/POST /api/internal/cs/gold(/:id) ─── Read gold readings by Telegram ID.
// Returns gold only when the CS id matches a Crownville player (exists:true).
function goldRead(req, res) {
  if (!authed(req)) return res.status(403).json({ ok: false, error: 'forbidden' });
  const telegramId = req.params.id || pickTelegramId(req.body || {}) || req.query.id;
  if (!telegramId) return res.status(400).json({ ok: false, error: 'missing_fields' });
  const player = db.getPlayer(String(telegramId));
  if (!player) return res.json({ ok: true, exists: false, telegramId: String(telegramId), gold: 0, totalGold: 0 });
  res.json({ ok: true, player: playerView(telegramId, player) });
}
router.get('/gold/:id', goldRead);
router.post('/gold', goldRead);

// ─── POST /api/internal/cs/grant-gold ─── CS -> Crownville (credit).
// Body: { telegramId|..., amount, transferId|grantId|id, source?, lang? }
// Idempotent by transferId. Credits gold directly (no loot-vault skim).
router.post('/grant-gold', (req, res) => {
  if (!authed(req)) return res.status(403).json({ ok: false, error: 'forbidden' });
  const b = req.body || {};
  const telegramId = pickTelegramId(b);
  const transferId = b.transferId ?? b.grantId ?? b.id;
  const amount = Math.floor(Number(b.amount) || 0);
  if (!telegramId || !transferId || !(amount > 0)) return res.status(400).json({ ok: false, error: 'missing_fields' });

  const seen = loadMap(GRANTS_IN_KEY);
  const prior = seen[String(transferId)];
  if (prior) return res.json({ ok: true, replay: true, gold: prior.balance, totalGold: prior.totalGold });

  const player = db.getPlayer(String(telegramId));
  if (!player) return res.status(404).json({ ok: false, error: 'player_not_found' });
  // РАЗДАЧИ-1212: 4xx = не зачислено, Survivors возвращает золото игроку.
  if (!faucetOpen('cs_gold')) return res.status(409).json({ ok: false, error: 'temporarily_disabled', message: faucetMsg(player.languageCode) });

  const newGold = Math.floor(Number(player.resources?.gold) || 0) + amount;
  const resources = { ...(player.resources || {}), gold: newGold };
  db.updatePlayer(String(telegramId), { resources, _noLootSkim: true });
  const afterSnap = goldSnapshot(db.getPlayer(String(telegramId)) || { ...player, resources });

  seen[String(transferId)] = { telegramId: String(telegramId), amount, at: Math.floor(Date.now() / 1000), balance: newGold, totalGold: afterSnap.totalGold };
  db.setSetting(GRANTS_IN_KEY, seen);
  const ledIn = recordLedger('in', telegramId, amount);
  console.log(`[cs-gold-in] +${amount} gold for ${telegramId} -> ${newGold} transfer=${transferId} net=${ledIn.net}`);
  // Рутинные уведомления владельцу о переводах голда CV↔CS «туда-обратно» отключены (Олег, 2026-08-26).
  // Остаются только алерты об ОТКЛОНЁННЫХ переводах/расхождениях ниже — это защита от дубля золота, не спам.
  res.json({ ok: true, gold: newGold, totalGold: afterSnap.totalGold, credited: amount });
});

// ─── POST /api/internal/cs/debit-gold ─── Crownville -> CS (withdraw).
// Body: { telegramId|..., amount, transferId|id, source?, lang? }
// Idempotent by transferId. By default draws the main balance (on-hand gold only,
// bank excluded) so it stays in lockstep with `mainGold`. Set source:'nonbank' to
// also reach the loot vault, or source:'all' for the full hand→vault→bank cascade.
// Fails with 409 insufficient_gold if the selected source is short.
router.post('/debit-gold', (req, res) => {
  if (!authed(req)) return res.status(403).json({ ok: false, error: 'forbidden' });
  const b = req.body || {};
  const telegramId = pickTelegramId(b);
  const transferId = b.transferId ?? b.grantId ?? b.id;
  const amount = Math.floor(Number(b.amount) || 0);
  if (!telegramId || !transferId || !(amount > 0)) return res.status(400).json({ ok: false, error: 'missing_fields' });

  const seen = loadMap(DEBITS_OUT_KEY);
  const prior = seen[String(transferId)];
  if (prior) return res.json({ ok: true, replay: true, gold: prior.balance, totalGold: prior.totalGold, debited: prior.amount });

  const player = db.getPlayer(String(telegramId));
  if (!player) return res.status(404).json({ ok: false, error: 'player_not_found' });

  // Source of the debit, matching the read fields CS mirrors:
  //   source:'main'|'hand'  → on-hand only (the displayed main balance; bank excluded).
  //   source:'nonbank'      → on-hand + loot vault (bank excluded).
  //   source:'all'          → full cascade hand → loot vault → bank (legacy totalGold).
  // Default is 'main' so a plain debit stays in lockstep with mainGold (банк не в счёт).
  // `onlyHand:true` and legacy `source:'hand'` keep drawing on-hand only.
  let scope = 'main';
  if (b.source === 'nonbank' || b.source === 'non_bank') scope = 'nonbank';
  else if (b.source === 'all' || b.source === 'total') scope = 'all';
  else if (b.source === 'land' && /^new_lands/.test(String(b.reason || ''))) scope = 'land';   // только покупка земли/замка НЗ: на руках + копилка
  const draw = debitGoldCascade(player, amount, { scope });
  if (!draw.ok) {
    // Gold did NOT leave the Crownville account. If CS credits its side anyway, this is
    // the duplication-abuse vector Oleg flagged (2026-08-25) — record it and alert owner.
    const rej = loadMap(REJECTED_KEY);
    rej[String(transferId)] = { telegramId: String(telegramId), amount, scope, have: draw.have, need: draw.need, at: Math.floor(Date.now() / 1000) };
    db.setSetting(REJECTED_KEY, rej);
    const ledR = recordLedger('reject', telegramId, amount);
    console.warn(`[cs-gold-out][REJECT] insufficient_gold ${telegramId} need=${amount} have=${draw.have} scope=${scope} transfer=${transferId} rejects=${ledR.rejected}`);
    notifyOwner(`⚠️ <b>CS-мост: перевод ОТКЛОНЁН</b> (золото НЕ ушло со счёта)\n👤 <code>${telegramId}</code>\n💸 хотели: ${amount.toLocaleString('ru-RU')} голд · было доступно: ${Number(draw.have || 0).toLocaleString('ru-RU')} (scope=${scope})\n❗ Если в CS начислили — это дубль золота. Отклонений у игрока: ${ledR.rejected}\n🆔 transfer=<code>${transferId}</code>`);
    return res.status(409).json({ ok: false, error: 'insufficient_gold', have: draw.have, need: draw.need });
  }
  // Defensive: a "successful" draw that moves nothing must never look like a paid transfer.
  const drawn = (draw.fromHand || 0) + (draw.fromVault || 0) + (draw.fromBank || 0);
  if (drawn !== amount) {
    console.warn(`[cs-gold-out][MISMATCH] ${telegramId} asked=${amount} drawn=${drawn} transfer=${transferId} — refusing`);
    notifyOwner(`⚠️ <b>CS-мост: расхождение списания</b>\n👤 <code>${telegramId}</code> просили ${amount.toLocaleString('ru-RU')}, списалось ${drawn.toLocaleString('ru-RU')} — перевод отклонён.\n🆔 transfer=<code>${transferId}</code>`);
    return res.status(409).json({ ok: false, error: 'debit_mismatch', have: drawn, need: amount });
  }

  db.updatePlayer(String(telegramId), draw.updates);
  const afterSnap = goldSnapshot(db.getPlayer(String(telegramId)) || player);

  seen[String(transferId)] = { telegramId: String(telegramId), amount, at: Math.floor(Date.now() / 1000), balance: afterSnap.gold, totalGold: afterSnap.totalGold };
  db.setSetting(DEBITS_OUT_KEY, seen);
  const ledOut = recordLedger('out', telegramId, amount);
  console.log(`[cs-gold-out] -${amount} gold for ${telegramId} (hand ${draw.fromHand}/vault ${draw.fromVault}/bank ${draw.fromBank}) -> total ${afterSnap.totalGold} transfer=${transferId} net=${ledOut.net}`);
  // Рутинные уведомления владельцу о переводах голда CV↔CS «туда-обратно» отключены (Олег, 2026-08-26).
  res.json({ ok: true, gold: afterSnap.gold, totalGold: afterSnap.totalGold, debited: amount, source: { hand: draw.fromHand, lootVault: draw.fromVault, bank: draw.fromBank } });
});

// ─── GET /api/internal/cs/ledger(/:id) ─── Reconciliation view (abuse watch).
// Whole-map summary, or a single player's net flow + how many debits were rejected.
router.get('/ledger/:id?', (req, res) => {
  if (!authed(req)) return res.status(403).json({ ok: false, error: 'forbidden' });
  const led = loadMap(LEDGER_KEY);
  const rej = loadMap(REJECTED_KEY);
  const id = req.params.id ? String(req.params.id) : null;
  if (id) return res.json({ ok: true, telegramId: id, ledger: led[id] || null });
  const players = Object.keys(led);
  const totals = players.reduce((a, k) => {
    a.in += led[k].in || 0; a.out += led[k].out || 0; a.net += led[k].net || 0;
    a.rejected += led[k].rejected || 0; return a;
  }, { in: 0, out: 0, net: 0, rejected: 0 });
  res.json({ ok: true, players: players.length, totals, rejectedEvents: Object.keys(rej).length, ledger: led });
});

// ─── GET /api/internal/cs/ping ─── CS verifies the bridge is up and the shared
// secret matches (403 on mismatch). No player data; safe to poll during setup.
router.get('/gold-rate', (req, res) => {
  let goldTonPrice = 0;
  try {
    const orders = db.getActiveOrders('gold_ton') || [];
    if (orders.length) {
      const cheapest = [...orders].sort((a, b) => a.pricePerUnit - b.pricePerUnit).slice(0, 10);
      goldTonPrice = cheapest.reduce((s, o) => s + o.pricePerUnit, 0) / cheapest.length;
    }
  } catch (e) {}
  res.json({ ok: true, goldTonPrice, goldPerTon: goldTonPrice > 0 ? Math.round(1 / goldTonPrice) : 0 });
});
router.get('/ping', (req, res) => {
  if (!authed(req)) return res.status(403).json({ ok: false, error: 'forbidden' });
  res.json({ ok: true, service: 'crownville', bridge: 'cs-gold', at: Math.floor(Date.now() / 1000) });
});

// ─── GET /api/internal/cs/tournament-rosters ─── CS reads clan tournament rosters.
// Clan leaders nominate up to 5 members (Crownville side) to represent the clan in
// the CS tournament. CS pulls the rosters here to seed brackets. Pure metadata, no
// gold/TON movement. Only clans with a submitted roster are returned.
router.get('/tournament-rosters', (req, res) => {
  if (!authed(req)) return res.status(403).json({ ok: false, error: 'forbidden' });
  const clans = (typeof db.getAllClans === 'function' ? db.getAllClans() : []) || [];
  const rosters = [];
  for (const clan of clans) {
    const r = clan?.csTournamentRoster;
    if (!r || !Array.isArray(r.memberIds) || r.memberIds.length === 0) continue;
    rosters.push({
      clanId: clan.id,
      clanName: clan.name,
      submittedBy: String(r.submittedBy),
      submittedAt: r.submittedAt || 0,
      members: r.memberIds.map(id => {
        const p = db.getPlayer(String(id));
        return { telegramId: String(id), name: p?.displayName || p?.username || null };
      }),
    });
  }
  res.json({ ok: true, count: rosters.length, rosters });
});

export default router;

// Reused by the CrownLands gold-spend bridge (routes/internal-crownlands.js).
export { goldSnapshot, debitGoldCascade };
