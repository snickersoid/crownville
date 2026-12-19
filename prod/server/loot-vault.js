// ═══════════════════════════════════════════════════════════════════════════
//  СКЛАД ГРАБЕЖА — еженедельная перекидка на основной баланс (Olegka 2026-08-23)
//
//  Правило: раз в неделю у каждого игрока содержимое «склада грабежа»
//  (gold/food/wood/ore + накопленный TON) переливается на ОСНОВНОЙ баланс,
//  в складе остаётся только LOOT_TRANSFER_KEEP (10% от того, что лежало).
//
//  Срок у каждого игрока СВОЙ и размазан рандомно по неделе (lootVaultNextTransferAt),
//  чтобы не все опустошались одновременно: у кого-то отсчёт кончается сегодня, у
//  кого-то завтра, у кого-то после обеда и т.д. Первая перекидка не раньше
//  LOOT_TRANSFER_FIRST_START_MS (сегодня 12:00 по МСК). После перекидки следующий
//  срок — ровно через неделю (личная фаза игрока сохраняется).
//
//  TON в складе копится из PvP-обороны в двух высших лигах (см. routes/battle.js);
//  грабежу при проигрыше он НЕ подлежит (грабят только 4 ресурса), только тут
//  переливается в общий баланс TON. Это ЭМИССИЯ внутриигрового TON, не вывод.
// ═══════════════════════════════════════════════════════════════════════════
import db from './db.js';

const LOOT_TRANSFER_KEEP = 0.10;                          // сколько остаётся в складе (10%)
const LOOT_TRANSFER_PERIOD_MS = 7 * 24 * 60 * 60 * 1000;  // неделя
// Первая перекидка — 12:00 МСК 23.08.2026 (= 09:00 UTC). Раньше неё срок не назначается,
// значит перекидок до этого момента не будет ни у кого.
export const LOOT_TRANSFER_FIRST_START_MS = Date.parse('2026-08-23T09:00:00Z');
const LOOT_RES_KEYS = ['gold', 'food', 'wood', 'ore'];

function eligible(player) {
  if (!player) return false;
  const tid = String(player.id || player.telegramId || '');
  if (!tid || tid.startsWith('bot_') || tid.startsWith('npc_') || tid === 'SYSTEM' || player.isBot) return false;
  return true;
}

// Назначить срок первой перекидки. Якорь — не раньше первой даты (12:00 МСК сегодня),
// иначе от текущего момента (для игроков, заведённых позже). Случайный сдвиг 0..неделя
// размазывает игроков по всей неделе.
function scheduleFirst(now) {
  const anchor = Math.max(LOOT_TRANSFER_FIRST_START_MS, now);
  return anchor + Math.floor(Math.random() * LOOT_TRANSFER_PERIOD_MS);
}

export function tickLootVaultTransfer() {
  const players = db.getAllPlayers ? db.getAllPlayers() : [];
  const now = Date.now();
  let count = 0;
  for (const player of players) {
    if (!eligible(player)) continue;
    const pid = player.id || player.telegramId;

    // Ленивая инициализация срока (первый выкат + новые игроки). В этот тик не
    // переливаем — ждём наступления назначенного срока.
    if (typeof player.lootVaultNextTransferAt !== 'number' || !(player.lootVaultNextTransferAt > 0)) {
      const next = scheduleFirst(now);
      player.lootVaultNextTransferAt = next;
      db.updatePlayer(pid, { lootVaultNextTransferAt: next });
      continue;
    }
    if (now < player.lootVaultNextTransferAt) continue;

    const vault = { gold: 0, food: 0, wood: 0, ore: 0, tons: 0, ...(player.lootVault || {}) };
    const res = { ...(player.resources || { gold: 0, food: 0, wood: 0, ore: 0 }) };
    const newVault = { ...vault };
    let resMoved = false;
    for (const r of LOOT_RES_KEYS) {
      const have = Number(vault[r]) || 0;
      if (have <= 0) { newVault[r] = 0; continue; }
      const keep = +(have * LOOT_TRANSFER_KEEP).toFixed(1);
      const move = +(have - keep).toFixed(1);
      newVault[r] = keep;
      if (move > 0) {
        res[r] = +(((Number(res[r]) || 0) + move)).toFixed(1);
        resMoved = true;
      }
    }

    // TON: тоже 90% на основной баланс, 10% остаётся в складе.
    let tonsUpdate;
    const vaultTons = Number(vault.tons) || 0;
    if (vaultTons > 0) {
      const keepTon = +(vaultTons * LOOT_TRANSFER_KEEP).toFixed(6);
      const moveTon = +(vaultTons - keepTon).toFixed(6);
      newVault.tons = keepTon;
      if (moveTon > 0) tonsUpdate = +(((Number(player.tons) || 0) + moveTon)).toFixed(6);
    }

    const next = now + LOOT_TRANSFER_PERIOD_MS;
    const updates = { lootVault: newVault, lootVaultNextTransferAt: next, _noLootSkim: true };
    if (resMoved) updates.resources = res;
    if (tonsUpdate !== undefined) updates.tons = tonsUpdate;

    // Локальная копия в памяти + запись в БД.
    player.lootVault = newVault;
    player.lootVaultNextTransferAt = next;
    if (resMoved) player.resources = res;
    if (tonsUpdate !== undefined) player.tons = tonsUpdate;
    db.updatePlayer(pid, updates);
    if (resMoved || tonsUpdate !== undefined) {
      count++;
      console.log(`[loot-transfer] ${pid} vault→balance (keep 10%)${tonsUpdate !== undefined ? ` +${(vaultTons * (1 - LOOT_TRANSFER_KEEP)).toFixed(3)}TON` : ''}`);
    }
  }
  if (count > 0) console.log(`[loot-transfer] processed ${count} player vault(s)`);
  return count;
}
