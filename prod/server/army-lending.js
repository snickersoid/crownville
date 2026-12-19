import db from './db.js';
import crypto from 'crypto';
import { addSpendEntry } from './wallet-history.js';
import { creditSystem } from './system-treasury.js';

const VALID_DURATIONS = [4, 8, 12, 24];
const MAX_LEND_PCT = 0.5;
const EXTERNAL_COST_PER_100_PER_24H = 0.1;
const TROOP_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];

function areSameClan(senderId, receiverId) {
  const sender = db.getPlayer(senderId);
  const receiver = db.getPlayer(receiverId);
  return sender?.clanId && receiver?.clanId && sender.clanId === receiver.clanId;
}

export function lendTroops(senderId, targetId, type, count, durationHours) {
  if (senderId === targetId) return { error: 'Cannot send to yourself' };
  if (!TROOP_TYPES.includes(type)) return { error: 'Invalid troop type' };
  if (!VALID_DURATIONS.includes(durationHours)) return { error: 'Invalid duration (4, 8, 12, 24h)' };
  if (count <= 0 || !Number.isInteger(count)) return { error: 'Invalid quantity' };

  const sender = db.getPlayer(senderId);
  const receiver = db.getPlayer(targetId);
  if (!sender) return { error: 'Sender not found' };
  if (!receiver) return { error: 'Receiver not found' };

  const available = (sender.troops?.[type] || 0);
  const totalTroops = TROOP_TYPES.reduce((s, t) => s + (sender.troops?.[t] || 0), 0);
  const maxLend = Math.floor(totalTroops * MAX_LEND_PCT);
  const alreadyLent = (sender.lentOut || []).reduce((s, l) => s + l.count, 0);

  if (count > available) return { error: `Not enough ${type}: ${available}` };
  if (alreadyLent + count > maxLend) return { error: `Max lendable: ${maxLend - alreadyLent} (50% of all troops)` };

  const isClan = areSameClan(senderId, targetId);
  let tonCost = 0;
  if (!isClan) {
    tonCost = +(EXTERNAL_COST_PER_100_PER_24H * (count / 100) * (durationHours / 24)).toFixed(2);
    if (tonCost < 0.01) tonCost = 0.01;
    // Olegka 2026-09-20: компенсационным TON (lockedTons) аренду войск не оплатить — только реальным.
    const _lockedL = Math.max(0, Number(sender.lockedTons) || 0);
    const _spendL = Math.max(0, +(((sender.tons || 0) - _lockedL)).toFixed(4));
    if (_spendL < tonCost) {
      return { error: `Cost: ${tonCost} GRAM (компенсационным нельзя). You have: ${_spendL.toFixed(2)}`, code: 'COMP_TON_NOT_ALLOWED' };
    }
  }

  const now = Math.floor(Date.now() / 1000);
  const returnAt = now + durationHours * 3600;
  const lendId = crypto.randomBytes(6).toString('hex');

  const senderTroops = { ...sender.troops };
  senderTroops[type] = (senderTroops[type] || 0) - count;

  const lentOut = [...(sender.lentOut || [])];
  lentOut.push({ id: lendId, to: targetId, type, count, returnAt, isClan });

  const senderUpdates = { troops: senderTroops, lentOut };
  if (tonCost > 0) {
    senderUpdates.tons = Math.max(0, +((sender.tons || 0) - tonCost).toFixed(2));
    senderUpdates.walletHistory = addSpendEntry(sender, { type: 'army_lend', amount: tonCost, note: `${count}x ${type} → ${targetId}` });
  }

  const lentIn = [...(receiver.lentIn || [])];
  lentIn.push({ id: lendId, from: senderId, type, count, returnAt, isClan });

  db.updatePlayer(senderId, senderUpdates);
  db.updatePlayer(targetId, { lentIn });

  if (tonCost > 0) creditSystem({ tons: tonCost, source: `army_lend ${count}x ${type}` });

  console.log(`[army-lend] ${senderId} -> ${targetId}: ${count}x ${type} for ${durationHours}h (clan=${isClan}, cost=${tonCost})`);

  return { success: true, lendId, tonCost, returnAt };
}

export function recallTroops(senderId, lendId) {
  const sender = db.getPlayer(senderId);
  if (!sender) return { error: 'Player not found' };

  const lentOut = [...(sender.lentOut || [])];
  const idx = lentOut.findIndex(l => l.id === lendId);
  if (idx === -1) return { error: 'Lending not found' };

  const lend = lentOut[idx];
  lentOut.splice(idx, 1);

  const senderTroops = { ...sender.troops };
  senderTroops[lend.type] = (senderTroops[lend.type] || 0) + lend.count;

  db.updatePlayer(senderId, { troops: senderTroops, lentOut });

  const receiver = db.getPlayer(lend.to);
  if (receiver) {
    const lentIn = (receiver.lentIn || []).filter(l => l.id !== lendId);
    db.updatePlayer(lend.to, { lentIn });
  }

  console.log(`[army-lend] Recalled ${lend.count}x ${lend.type} from ${lend.to} back to ${senderId}`);
  return { success: true, returned: lend.count, type: lend.type };
}

export function getLendingStatus(telegramId) {
  const player = db.getPlayer(telegramId);
  if (!player) return { lentOut: [], lentIn: [] };

  const enrichLend = (lends, field) => (lends || []).map(l => {
    const other = db.getPlayer(l[field]);
    return { ...l, username: other?.displayName || other?.username || l[field] };
  });

  return {
    lentOut: enrichLend(player.lentOut, 'to'),
    lentIn: enrichLend(player.lentIn, 'from'),
    troops: player.troops || {},
    totalTroops: TROOP_TYPES.reduce((s, t) => s + (player.troops?.[t] || 0), 0),
    maxLendable: Math.floor(TROOP_TYPES.reduce((s, t) => s + (player.troops?.[t] || 0), 0) * MAX_LEND_PCT),
    alreadyLent: (player.lentOut || []).reduce((s, l) => s + l.count, 0),
  };
}

export function tickArmyLending() {
  const now = Math.floor(Date.now() / 1000);
  const players = db.getAllPlayers();
  let returned = 0;

  for (const player of players) {
    const lentOut = player.lentOut;
    if (!lentOut || lentOut.length === 0) continue;

    const expired = lentOut.filter(l => now >= l.returnAt);
    if (expired.length === 0) continue;

    const remaining = lentOut.filter(l => now < l.returnAt);
    const troops = { ...player.troops };

    for (const lend of expired) {
      troops[lend.type] = (troops[lend.type] || 0) + lend.count;

      const receiver = db.getPlayer(lend.to);
      if (receiver) {
        const lentIn = (receiver.lentIn || []).filter(l => l.id !== lend.id);
        db.updatePlayer(lend.to, { lentIn });
      }

      returned++;
    }

    db.updatePlayer(player.id || player.telegramId, { troops, lentOut: remaining });
  }

  if (returned > 0) console.log(`[army-lend] Tick: returned ${returned} lending(s)`);
  return returned;
}
