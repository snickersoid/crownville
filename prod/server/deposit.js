import db from './db.js';
import { packCodeOf } from './tx-comments.js';
import { getRecentTransactions, getRecentTransactionsToncenter, getGameWalletAddress } from './wallet.js';
import { PACK_CONFIG, getPackPrice, applyPack, isEarlyPlayer } from './packs.js';
import { notifyPackPurchase, notifyDeposit } from './notifications.js';
import { isDemo } from './demo.js';
import { pushPlayerStatus } from './event-bridge.js';


const POLL_INTERVAL = 30_000;
const POLL_FETCH_TIMEOUT_MS = 20_000;
// Watchdog: if `polling` stays true for longer than this, we force-reset it.
// Defends against unforeseen async hangs that bypass the per-call timeouts
// (e.g. a sync infinite loop, future rewrites, etc.). Without this guard the
// poller is permanently dead for the lifetime of the container — exactly
// the failure mode that hit prod 2026-04-28: TonAPI hung inside
// `api.accounts.getAccountEvents` (no fetch timeout in the SDK), allSettled
// never resolved, polling stayed true, all subsequent ticks bailed at the
// `if (polling) return;` guard. 13h of payments queued up.
const POLL_STUCK_TIMEOUT_MS = 90_000;

const DEPOSIT_PREFIX = 'dep_';
const DEPOSIT_PREFIX_V2 = 'Crownville deposit #';
const PACK_PREFIX = 'pack_';

let lastLt = null;
let polling = false;
let pollingStartedAt = 0;

function _withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// In-memory fingerprint set: prevents crediting the same logical deposit twice
// even if two APIs return it with different hashes in the same or adjacent polls.
const _recentFingerprints = new Map(); // key → timestamp
const FP_TTL = 600_000; // 10 min

function _depositFingerprint(tx) {
  return `${tx.from}|${tx.value}|${Math.floor(tx.timestamp / 120)}`;
}

function _isRecentlyFingerprinted(tx) {
  const fp = _depositFingerprint(tx);
  const fpAdj = `${tx.from}|${tx.value}|${Math.floor(tx.timestamp / 120) + 1}`;
  return _recentFingerprints.has(fp) || _recentFingerprints.has(fpAdj);
}

function _markFingerprint(tx) {
  const fp = _depositFingerprint(tx);
  _recentFingerprints.set(fp, Date.now());
}

function _cleanFingerprints() {
  const cutoff = Date.now() - FP_TTL;
  for (const [k, ts] of _recentFingerprints) {
    if (ts < cutoff) _recentFingerprints.delete(k);
  }
}

function creditAsDeposit(telegramId, tx, reason) {
  const player = db.getPlayer(telegramId);
  if (!player) return;

  // Demo accounts: a direct TON deposit was incoming but the player has
  // not yet purchased the starter pack. Previously the poller silently
  // dropped such payments — real users were losing their money (audit
  // 2026-05-04 uncovered 4 such cases). New policy:
  //
  //   - If the payment is >= starter price (2 TON): auto-activate the
  //     account and credit the entire amount to player.tons. Equivalent to
  //     buying the starter pack with the excess going to balance.
  //   - Otherwise (amount < 2 TON): credit to tons anyway but keep the
  //     account in demo state. The player can pay the rest later via the
  //     normal starter flow to activate.
  //
  // Either way the transaction is recorded as a real deposit so the player
  // sees their money on-balance and the tx hash is marked processed.
  if (isDemo(player)) {
    const STARTER_PRICE = 2;
    const activating = tx.value >= STARTER_PRICE;
    const creditHistory = [...(player.walletHistory || [])];
    creditHistory.push({
      type: 'deposit',
      amount: tx.value,
      txHash: tx.hash,
      from: tx.from,
      timestamp: tx.timestamp || Math.floor(Date.now() / 1000),
      status: 'completed',
      note: activating ? `${reason}:demo_auto_activate` : `${reason}:demo_partial`,
    });
    const updates = {
      tons: +(Number(player.tons || 0) + tx.value).toFixed(4),
      walletHistory: creditHistory,
      totalDeposited: +(Number(player.totalDeposited || 0) + tx.value).toFixed(4),
    };
    if (activating) updates.demo = false;
    db.updatePlayer(telegramId, updates);
    db.markDepositProcessed(tx.hash, {
      telegramId,
      amount: tx.value,
      type: activating ? 'deposit_demo_activated' : 'deposit_demo_partial',
      from: tx.from,
      lt: tx.lt,
      timestamp: tx.timestamp,
      note: reason,
    });
    console.log(`[deposit] Demo ${activating ? 'ACTIVATED' : 'partial-credit'}: ${tx.value} TON → ${player.username || telegramId} (tx: ${tx.hash.slice(0, 12)}...)`);
    // 2026-05-23: demo branch was silently skipping the public-channel
    // notification — Drone (Autorebus, 6740860635) topped up 7 TON on
    // 22.05 to auto-activate, but the channel "купил/пополнил" card never
    // appeared, so the player thought the payment was lost. The regular
    // (non-demo) branch below calls notifyDeposit; mirror that here so
    // every credited TON gets the same public footprint.
    notifyDeposit({
      username: player.username || player.displayName,
      amount: tx.value,
    }).catch(e => console.error('[notify] Error in demo deposit handler:', e.message));
    pushPlayerStatus(telegramId, { force: true });
    return;
  }

  const newHistory = [...(player.walletHistory || [])];
  newHistory.push({
    type: 'deposit',
    amount: tx.value,
    txHash: tx.hash,
    from: tx.from,
    timestamp: tx.timestamp || Math.floor(Date.now() / 1000),
    status: 'completed',
    note: reason,
  });

  // 2026-05-20: denormalise totalDeposited on every credit. Used by
  // economy-cap _totalDeposited() to decide freeMult (paid vs throttled).
  // Without this, only the wallet history scan picked it up, and any
  // legacy/edge code path that bypassed walletHistory would leave the
  // player as "free" forever.
  db.updatePlayer(telegramId, {
    tons: +(player.tons + tx.value).toFixed(4),
    walletHistory: newHistory,
    totalDeposited: +(Number(player.totalDeposited || 0) + tx.value).toFixed(4),
  });

  db.markDepositProcessed(tx.hash, {
    telegramId,
    amount: tx.value,
    type: 'deposit',
    from: tx.from,
    lt: tx.lt,
    timestamp: tx.timestamp,
    note: reason,
  });
  console.log(`[deposit] Credited ${tx.value} TON to ${player.username || telegramId} (${reason}, tx: ${tx.hash.slice(0, 12)}...)`);

  notifyDeposit({
    username: player.username || player.displayName,
    amount: tx.value,
  }).catch(e => console.error('[notify] Error in deposit handler:', e.message));

  pushPlayerStatus(telegramId, { force: true });
}

let walletIndex = null;
let walletIndexBuiltAt = 0;
const WALLET_INDEX_TTL = 60_000;

function findPlayerByWallet(fromAddress) {
  if (!fromAddress) return null;
  const now = Date.now();
  if (!walletIndex || (now - walletIndexBuiltAt) > WALLET_INDEX_TTL) {
    walletIndex = new Map();
    for (const p of db.getAllPlayers()) {
      if (p.walletAddress) walletIndex.set(p.walletAddress, p);
    }
    walletIndexBuiltAt = now;
  }
  return walletIndex.get(fromAddress) || null;
}

function handlePackPurchase(tx, comment) {
  const parts = comment.slice(PACK_PREFIX.length).split('_');
  const packId = parts[0];
  const telegramId = parts.slice(1).join('_');
  if (!packId || !telegramId) return false;

  const player = db.getPlayer(telegramId);
  if (!player) {
    console.log(`[deposit] Pack: unknown player ${telegramId}`);
    return false;
  }

  // Demo players are only allowed to receive a `pack_starter_*` payment — that
  // payment activates them. Any other pack payload coming in for a demo
  // account is bounced (marked processed, not credited) to keep the demo gate
  // economically airtight.
  if (isDemo(player) && packId !== 'starter') {
    db.markDepositProcessed(tx.hash, {
      telegramId,
      amount: tx.value,
      type: 'rejected_demo_pack',
      packId,
      from: tx.from,
      lt: tx.lt,
      timestamp: tx.timestamp,
    });
    console.warn(`[deposit] REJECTED demo pack purchase: pack=${packId} for ${telegramId} (only 'starter' allowed for demo accounts)`);
    return true;
  }

  const pack = PACK_CONFIG[packId];
  if (!pack) {
    console.log(`[deposit] Pack ${packId}: unknown pack, crediting ${tx.value} TON as deposit to ${telegramId}`);
    creditAsDeposit(telegramId, tx, `unknown_pack_${packId}`);
    return true;
  }

  if (!pack.launchPack && !pack.shopPack) {
    console.log(`[deposit] Pack ${packId}: packs disabled, crediting ${tx.value} TON as deposit to ${telegramId}`);
    creditAsDeposit(telegramId, tx, `pack_disabled_${packId}`);
    return true;
  }

  if (player.purchasedPacks?.[packId] && !pack.repeatable) {
    console.log(`[deposit] Pack ${packId} already purchased by ${telegramId}, crediting ${tx.value} TON as deposit`);
    creditAsDeposit(telegramId, tx, `pack_already_purchased_${packId}`);
    return true;
  }

  if (pack.cooldownSec && player.purchasedPacks?.[packId]) {
    const lastBuy = player.purchasedPacks[packId];
    const now = Math.floor(Date.now() / 1000);
    if (now - lastBuy < pack.cooldownSec) {
      console.log(`[deposit] Pack ${packId}: cooldown active for ${telegramId}, crediting ${tx.value} TON as deposit`);
      creditAsDeposit(telegramId, tx, `pack_cooldown_${packId}`);
      return true;
    }
  }

  const expectedPrice = getPackPrice(packId, player);
  if (tx.value < expectedPrice * 0.95) {
    console.log(`[deposit] Pack ${packId}: insufficient ${tx.value} < ${expectedPrice}, crediting as deposit to ${telegramId}`);
    creditAsDeposit(telegramId, tx, `pack_underpaid_${packId}`);
    return true;
  }

  applyPack(player, packId);

  const freshPlayer = db.getPlayer(telegramId);
  const excess = +(tx.value - expectedPrice).toFixed(4);
  const newHistory = [...(freshPlayer.walletHistory || [])];
  newHistory.push({
    type: 'pack_purchase',
    packId,
    amount: tx.value,
    txHash: tx.hash,
    from: tx.from,
    timestamp: tx.timestamp || Math.floor(Date.now() / 1000),
    status: 'completed',
  });
  // 2026-05-20: pack purchases are real TON in. Increment the
  // denormalised totalDeposited so the player counts as "paid" (freeMult=1)
  // for the emission pool throttle, same as a direct deposit.
  const updates = {
    walletHistory: newHistory,
    totalDeposited: +(Number(freshPlayer.totalDeposited || 0) + tx.value).toFixed(4),
  };
  if (excess > 0) {
    updates.tons = +((freshPlayer.tons || 0) + excess).toFixed(4);
    console.log(`[deposit] Pack "${packId}": overpayment ${excess} TON credited to ${telegramId}`);
  }
  db.updatePlayer(telegramId, updates);

  db.markDepositProcessed(tx.hash, {
    telegramId,
    amount: tx.value,
    type: 'pack',
    packId,
    from: tx.from,
    lt: tx.lt,
    timestamp: tx.timestamp,
  });
  console.log(`[deposit] Pack "${packId}" applied to ${player.username || telegramId} (${tx.value} TON, tx: ${tx.hash.slice(0, 12)}...)`);

  notifyPackPurchase({
    username: player.username || player.displayName,
    packId,
    price: tx.value,
    isEarly: packId === 'starter' && isEarlyPlayer(player),
  }).catch(e => console.error('[notify] Error in deposit handler:', e.message));

  return true;
}

let pollCount = 0;

// Dedup strategy. Each on-chain transfer to our game wallet is reported by
// TWO sources with completely different metadata:
//
//   • toncenter `getTransactions(gameWallet)` →
//       hash = tx.transaction_id.hash    (the tx ON OUR wallet)
//       lt   = receiver-account LT       (ends with ...000003 in the
//                                         6420904362 case)
//
//   • TonAPI    `getAccountEvents(gameWallet)` →
//       hash = ev.eventId                (= trace root = src-account tx
//                                          hash, ends with ...000001)
//       lt   = event-level LT            (also src-account)
//
// So the SAME transfer ships as two records that share NOTHING except the
// human-meaningful fields: `from`, `value`, `timestamp` (both sources
// inherit `utime` from the same blockchain block, so timestamps match to
// the second).
//
// Layers:
//   1. `processed[tx.hash]`  — catches the trivial "same source, same
//      tick" duplicate.
//   2. LT exact match        — catches identical LT from same source.
//   3. NEW: from+value+|Δts|≤10s scan of persisted `processed` — catches
//      the cross-source case (toncenter zaps it first, TonAPI re-zaps
//      it later, sometimes 30-60 min later, hash + LT both different).
//      This is the bug that hit player 6420904362 on 2026-05-21:
//      toncenter credited 3 TON at 14:30:09 UTC, TonAPI re-credited the
//      same 3 TON at 15:18:25 UTC, ~48 min later.
//
// The previous in-memory `_recentFingerprints` had TTL=10min and was
// lost on restart. The persisted scan below replaces it and works even
// if the second source reports the transfer hours later.
function isDuplicateDeposit(tx, processed) {
  for (const [, entry] of Object.entries(processed)) {
    if (tx.lt && entry.lt && String(entry.lt) === String(tx.lt)) return true;

    if (
      entry.from && tx.from && entry.from === tx.from &&
      Number(entry.amount) === Number(tx.value) &&
      entry.timestamp && tx.timestamp &&
      Math.abs(Number(entry.timestamp) - Number(tx.timestamp)) <= 10
    ) {
      // Sanity: ignore "duplicate_skipped" / "unverified_skipped" / etc.
      // — those are records of refused payments, not real credits. If
      // the same transfer was first refused and then came back valid we
      // do want to credit it.
      const refused = ['duplicate_skipped', 'unverified_skipped', 'rejected_demo_pack', 'unmatched'];
      if (!refused.includes(entry.type)) return true;
    }
  }
  return false;
}

async function processDeposits() {
  // Watchdog: if a previous tick set `polling=true` and never released it
  // (e.g. an upstream hang we didn't anticipate), force-reset after the
  // stuck-timeout so the poller can resume. Without this the queue-up that
  // hit prod 2026-04-28 (13h backlog of unprocessed payments) is invisible
  // until users start complaining.
  if (polling) {
    const stuckMs = Date.now() - pollingStartedAt;
    if (stuckMs > POLL_STUCK_TIMEOUT_MS) {
      console.error(`[deposit] WATCHDOG: previous poll stuck for ${(stuckMs/1000).toFixed(1)}s, force-resetting flag`);
      polling = false;
    } else {
      return;
    }
  }
  polling = true;
  pollingStartedAt = Date.now();
  pollCount++;

  try {
    const addr = getGameWalletAddress();
    if (!addr) return;

    _cleanFingerprints();

    // Dual-source: toncenter (canonical blockchain txs) as primary, TonAPI as
    // fallback. Each call wrapped in a hard timeout — the underlying TonAPI
    // SDK does not enforce a fetch timeout, so we can't trust it to settle.
    const [centerResult, apiResult] = await Promise.allSettled([
      _withTimeout(getRecentTransactionsToncenter(30), POLL_FETCH_TIMEOUT_MS, 'toncenter'),
      _withTimeout(getRecentTransactions(30), POLL_FETCH_TIMEOUT_MS, 'tonapi'),
    ]);

    const centerTxs = centerResult.status === 'fulfilled' ? centerResult.value : null;
    const apiTxs = apiResult.status === 'fulfilled' ? apiResult.value : [];

    const txs = centerTxs || apiTxs;
    const source = centerTxs ? 'toncenter' : 'tonapi';

    if (!centerTxs && pollCount % 10 === 0) {
      console.warn(`[deposit] ⚠ toncenter unavailable, using TonAPI only (less reliable dedup)`);
    }

    const processed = db.getProcessedDeposits();
    let newCount = 0;

    for (const tx of txs) {
      if (processed[tx.hash]) continue;
      if (lastLt && tx.lt && BigInt(tx.lt) <= BigInt(lastLt)) continue;

      // Layer 1: DB-persisted dedup (LT + from/amount/timestamp)
      if (isDuplicateDeposit(tx, processed)) {
        db.markDepositProcessed(tx.hash, {
          amount: tx.value, type: 'duplicate_skipped', from: tx.from,
          lt: tx.lt, comment: tx.comment, timestamp: tx.timestamp,
        });
        console.log(`[deposit] [DEDUP-DB] Skipped: ${tx.value} TON from ${tx.from?.slice(0, 12)}... (tx: ${tx.hash.slice(0, 12)}...)`);
        continue;
      }

      // Layer 2: In-memory fingerprint dedup (catches same-poll-cycle and cross-source dupes)
      if (_isRecentlyFingerprinted(tx)) {
        db.markDepositProcessed(tx.hash, {
          amount: tx.value, type: 'duplicate_skipped', from: tx.from,
          lt: tx.lt, comment: tx.comment, timestamp: tx.timestamp,
        });
        console.log(`[deposit] [DEDUP-FP] Skipped: ${tx.value} TON from ${tx.from?.slice(0, 12)}... (tx: ${tx.hash.slice(0, 12)}...)`);
        continue;
      }

      // Layer 3: If using TonAPI, cross-verify against toncenter set (when available)
      if (source === 'tonapi' && centerTxs) {
        const verified = centerTxs.some(ct =>
          ct.from === tx.from
          && ct.value === tx.value
          && Math.abs(ct.timestamp - tx.timestamp) <= 5
        );
        if (!verified) {
          db.markDepositProcessed(tx.hash, {
            amount: tx.value, type: 'unverified_skipped', from: tx.from,
            lt: tx.lt, comment: tx.comment, timestamp: tx.timestamp,
          });
          console.warn(`[deposit] [VERIFY] TonAPI-only event, no toncenter match: ${tx.value} TON (tx: ${tx.hash.slice(0, 12)}...)`);
          continue;
        }
      }

      const comment = (tx.comment || '').trim();
      const amount = tx.value;
      if (amount < 0.01) continue;

      newCount++;
      _markFingerprint(tx);

      const packCode = packCodeOf(comment);   // «… pack · pack_<id>_<tgid>» или старый «pack_<id>_<tgid>»
      if (packCode) {
        if (handlePackPurchase(tx, packCode)) continue;
      }

      let depositTelegramId = null;
      if (comment.startsWith(DEPOSIT_PREFIX_V2)) {
        depositTelegramId = comment.slice(DEPOSIT_PREFIX_V2.length).trim();
      } else if (comment.startsWith(DEPOSIT_PREFIX)) {
        depositTelegramId = comment.slice(DEPOSIT_PREFIX.length).trim();
      }

      if (depositTelegramId) {
        if (db.getPlayer(depositTelegramId)) {
          creditAsDeposit(depositTelegramId, tx, 'direct_deposit');
          continue;
        }
        console.log(`[deposit] Unknown player in deposit comment: "${comment}", id=${depositTelegramId}, tx ${tx.hash.slice(0, 12)}...`);
      }

      const playerByWallet = findPlayerByWallet(tx.from);
      if (playerByWallet) {
        creditAsDeposit(playerByWallet.id, tx, 'wallet_match');
        continue;
      }

      db.markDepositProcessed(tx.hash, {
        amount,
        type: 'unmatched',
        from: tx.from,
        lt: tx.lt,
        comment,
        timestamp: tx.timestamp,
      });
      console.log(`[deposit] Unmatched ${amount} TON from ${tx.from?.slice(0, 12)}... comment="${comment}" (tx: ${tx.hash.slice(0, 12)}...)`);
    }

    if (txs.length > 0 && txs[0].lt) {
      lastLt = txs[0].lt;
    }

    if (newCount > 0 || pollCount <= 3 || pollCount % 20 === 0) {
      console.log(`[deposit] Poll #${pollCount} [${source}]: ${txs.length} txs fetched, ${newCount} new`);
    }
  } catch (err) {
    console.error(`[deposit] Poll #${pollCount} error:`, err.message);
  } finally {
    polling = false;
  }
}

export function startDepositPoller() {
  const addr = getGameWalletAddress();
  if (!addr) {
    console.warn('[deposit] Wallet not initialized — deposit poller disabled');
    return;
  }

  console.log(`[deposit] Starting poller (every ${POLL_INTERVAL / 1000}s)`);
  processDeposits();
  setInterval(processDeposits, POLL_INTERVAL);
}
