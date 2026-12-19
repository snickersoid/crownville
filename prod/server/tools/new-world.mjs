// «Новый мир» — обнуление прогресса всех игроков к релизу К1.0 12.12.2026 12:12 UTC.
// ЗАПУСКАТЬ ТОЛЬКО ПРИ ОСТАНОВЛЕННОЙ ИГРЕ (игроки держатся в памяти процесса и иначе перезапишут базу).
//   node tools/new-world.mjs            — холостой прогон: только цифры, база не меняется
//   node tools/new-world.mjs --apply    — применить (одна транзакция; перед этим go.sh делает свежий pg_dump)
// ИТОГ ПРАВИЛ (Олег 11.12, поздний вечер: «всё обнулено, кроме артефактов»; анонс просит потратить голду и ресурсы до 12:12):
//   ГОЛДА (Олег 12.12): вся голда игрока (руки, склад грабежа, вклады, заявки рынка) → «копилка на землю»; ничего не сгорает.
//   С НУЛЯ: здания, армия и обучение, ВСЕ ресурсы (голда, еда, дерево, руда) и склад грабежа, исследования,
//     бои, рейтинги, квесты, лиги/руины/зима и прочие счётчики.
//   Рынок: активные заявки по голде и ресурсам (food/wood/ore_gold, gold_ton) снимаются; голда/ресурсы в них сгорают
//     вместе с остальными, а TON из заявок на покупку голды ВОЗВРАЩАЕТСЯ на баланс владельца. Заявки по яйцам не трогаются.
//   БАНК: голдовые вклады (тело+проценты) → «копилка на землю» Кроунвиль 2.0 (снять нельзя, без процентов, тратится на землю/замок НЗ);
//     вклады еды/дерева/руды обнуляются; вклады TON остаются.
//   ГЕРОИ (Олег 12.12 00:10): уровни героев ОСТАЮТСЯ, как у кого есть (вместе со снаряжением).
//   ОСТАЁТСЯ: артефакты (в инвентаре и надетые на героев), всё денежное и купленное — TON/GRAM (tons, lockedTons, банк,
//     AMM, кредиты), CROWN Hold, кошелёк и его история, депозиты и выводы, рефералы и амбассадоры, скины, NFT/реликты/Hydra,
//     яйца Basilisk, VIP и тарифы, купленные паки, бусты, пулы времени, инвентарь, клан, имя, дата регистрации
//     (значок «Основатель» и бесплатный лёд), журнал переводов в Василиска (feedOut — чтобы досчитались переводы последней минуты).
//   Боты и системные аккаунты не трогаются. При первом входе игра выдаёт стартовый набор новичка; купол NEW_WORLD_DOME_DAYS (3 дня).
import pg from 'pg';
const sn = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const APPLY = process.argv.includes('--apply');
const now = Math.floor(Date.now() / 1000);
const DOME_SEC = Number(process.env.NEW_WORLD_DOME_DAYS || 3) * 24 * 3600;
const START_RES = { gold: 0, food: 0, ore: 2000, wood: 3000 };   // как у нового игрока (db.js BETA_START_RESOURCES)

const DROP = [
  'lootVaultNextTransferAt', 'autoTrainLastAt',
  'dailyAttackDate', 'dailyAttacks', 'pvpAttackAt', 'pvpAttackedAt', 'pvpEntered', 'offenders', 'repairing', 'decayBase',
  'domeCooldownUntil', 'domeLastActivatedAt', 'domeLastActivationSource', 'domePoolPaused',
  'forgotten', 'forgottenAt', 'ruinDropTarget', 'ruinForgotten', 'ruinGradeDropsOnDay', 'ruinHitCount', 'ruinLastGradeDropAt',
  'ruinLastRaidAt', 'ruinRaidDay', 'ruinRaidsOnDay', 'ruinRaidsTotal', 'ruinRazed',
  'winterAbandoned', 'winterAbandonedPop', 'winterAbandonedResolved', 'winterDonorSpared', 'winterEggRefundResolved', 'winterEggsBurned',
  'winterTroopWarmUntil', 'winterUnemployedLeaveCheckedAt', 'winterUnemployedWarmUntil', 'winterWarmUntil', 'spearHearthWinters',
  'wallLaborDay', 'wallLaborDebt', 'wallLaborDebtLastAt', 'wallLaborRepayDaily', 'wallLaborUsed', 'wallLaborUsesTotal',
  'leagueChests', 'leagueDropClaimedAt', 'leagueDropMaxIdx', 'pendingLeagueChest', 'questsClaimed', 'pveFarm',
  'traderBought', 'personalTroopCap', 'extraAttacksBought',
];

// Вся голда игрока, которая уходит в копилку: на руках + склад грабежа + вклады (тело+проценты) + голда из его заявок рынка.
const pos = (v) => Math.max(0, sn(v));
function goldOfPlayer(d, orderGold) {
  let g = pos(d.resources?.gold) + pos(d.lootVault?.gold) + pos(orderGold);
  for (const dep of (d.bankDeposits || [])) {
    if (!dep) continue;
    if (dep.locked) g += pos(dep.amount);
    else if (dep.resource === 'gold') g += pos(dep.amount) + pos(dep.interest);
  }
  return g;
}
function resetPlayer(d, tonRefund, orderGold = 0) {
  const n = { ...d };
  for (const k of DROP) delete n[k];
  n.resources = { ...(d.resources || {}), ...START_RES };
  n.lootVault = { gold: 0, food: 0, wood: 0, ore: 0 };
  n.troops = { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };
  n.training = {};
  n.battleHistory = [];
  n.battlesTotal = 0;
  n.battlesWon = 0;
  // Банк (Олег 11.12): голдовые вклады (тело + проценты) → одна «копилка на землю» (снять нельзя, без процентов);
  // вклады еды/дерева/руды обнуляются; вклады TON не трогаем.
  // Олег 12.12: голда на руках, со склада грабежа и из заявок рынка — тоже в копилку (goldOfPlayer).
  const keep = (d.bankDeposits || []).filter((dep) => dep && !dep.locked && dep.resource === 'tons');
  const land = Math.floor(goldOfPlayer(d, orderGold));
  if (land > 0) keep.unshift({ id: 'land', resource: 'gold', locked: 'land', amount: land, interest: 0, rate: 0, termDays: 0, startedAt: now, maturesAt: 4102444800, lastAccrualAt: now, reinvest: false, reinvestFeeBase: 0 });
  n.bankDeposits = keep;
  if (tonRefund > 0) n.tons = +((Number(d.tons) || 0) + tonRefund).toFixed(4);
  n.demo = false;
  n.demoSeeded = false;
  // Олег 12.12: накопленные купола и ускорения — в ноль у всех; у каждого ровно объявленный купол на 3 дня.
  n.domeExpiresAt = now + DOME_SEC;
  n.domeTimeSec = 0; n.speedupTimeSec = 0; n.domeHours = 0; n.speedupHours = 0;
  if (n.inventory && typeof n.inventory === 'object' && !Array.isArray(n.inventory)) {
    n.inventory = { ...n.inventory };
    for (const k of Object.keys(n.inventory)) if (/^(dome|speedup|boost)_/.test(k)) delete n.inventory[k];
  }
  n.lastCollectedAt = now;
  n.lastDropCheckAt = now;
  n.newWorldAt = now;
  return n;
}
const isProtected = (id, d) => d.isBot === true || String(id).startsWith('bot_') || String(id).startsWith('npc_') || d.systemAccount;
const RES_PAIRS = new Set(['food_gold', 'wood_gold', 'ore_gold', 'gold_ton']);

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
const c = await pool.connect();
try {
  await c.query('BEGIN');
  // 1) заявки рынка: снимаем голду/ресурсы, TON-эскроу покупок голды — вернуть владельцу
  const o = await c.query("SELECT id, data FROM orders WHERE data->>'status' = 'active'" + (APPLY ? ' FOR UPDATE' : ''));
  const pr = await c.query('SELECT id, data FROM players' + (APPLY ? ' FOR UPDATE' : ''));
  const human = new Set(pr.rows.filter((x) => !isProtected(x.id, x.data || {})).map((x) => String(x.id)));
  const refund = {}, goldFromOrders = {}; let oc = 0, tonRefundTotal = 0, orderGoldTotal = 0; const other = {};
  for (const r of o.rows) {
    const od = r.data;
    if (!RES_PAIRS.has(od.pair)) { other[od.pair || '(без пары)'] = (other[od.pair || '(без пары)'] || 0) + 1; continue; }
    if (!human.has(String(od.playerId))) { other['бот/система'] = (other['бот/система'] || 0) + 1; continue; }
    oc++;
    // голда в заявке: продажа голды — как при обычной отмене (originalAmount || amount), покупка за голду — остаток эскроу
    const og = od.side === 'buy' ? (od.escrowCurrency === 'ton' ? 0 : pos(od.escrow)) : (od.pair === 'gold_ton' ? pos(od.originalAmount || od.amount) : 0);
    if (og > 0) { goldFromOrders[od.playerId] = (goldFromOrders[od.playerId] || 0) + og; orderGoldTotal += og; }
    if (od.side === 'buy' && od.escrowCurrency === 'ton' && sn(od.escrow) > 0) {
      refund[od.playerId] = (refund[od.playerId] || 0) + sn(od.escrow); tonRefundTotal += sn(od.escrow);
    }
    if (APPLY) await c.query('UPDATE orders SET data = $2 WHERE id = $1', [r.id, { ...od, status: 'cancelled', escrow: od.side === 'buy' ? 0 : od.escrow, cancelledAt: now, cancelReason: 'new_world_1212' }]);
  }
  // 2) игроки
  const rows = pr.rows;
  let orderGoldUsed = 0, wiped = 0, kept = 0, tons = 0, tonsAfter = 0, gold = 0, art = 0, artAfter = 0, refunded = 0, landBefore = 0, landAfter = 0, landPlayers = 0, bankResWiped = 0, tonDepBefore = 0, tonDepAfter = 0;
  const ids = [];
  for (const r of rows) {
    const d = r.data || {};
    if (isProtected(r.id, d)) { kept++; if (refund[r.id]) throw new Error('возврат TON боту/системе ' + r.id + ' — разобрать вручную'); continue; }
    const rf = refund[r.id] || 0; refunded += rf;
    const ogp = goldFromOrders[r.id] || 0; orderGoldUsed += ogp;
    const n = resetPlayer(d, rf, ogp);
    landBefore += goldOfPlayer(d, ogp);
    tons += sn(d.tons); tonsAfter += sn(n.tons);
    gold += sn(d.resources?.gold) + sn(d.lootVault?.gold);
    art += (d.artifactInventory || []).length; artAfter += (n.artifactInventory || []).length;
    for (const dep of (d.bankDeposits || [])) { if (!dep) continue; if (dep.locked || dep.resource === 'gold') continue; else if (dep.resource === 'tons') tonDepBefore += sn(dep.amount); else bankResWiped += sn(dep.amount); }
    for (const dep of (n.bankDeposits || [])) { if (dep.locked) { landAfter += sn(dep.amount); landPlayers++; } else if (dep.resource === 'tons') tonDepAfter += sn(dep.amount); }
    ids.push(r.id); wiped++;
    if (APPLY) await c.query('UPDATE players SET data = $2 WHERE id = $1', [r.id, n]);
  }
  if (Math.abs(orderGoldUsed - orderGoldTotal) > 1e-3) throw new Error('не вся голда из заявок нашла владельца — отмена');
  if (Math.abs(refunded - tonRefundTotal) > 1e-6) throw new Error('не все возвраты TON нашли владельца — отмена');
  // 2b) ЧТО ЗАБЫЛИ 12.12: казны кланов (золото → копилки участников по вкладу, остальное сгорает) и незакрытые игры/ставки.
  const all = new Map((await c.query('SELECT id, data FROM players WHERE id = ANY($1)', [ids])).rows.map((x) => [String(x.id), x.data]));
  let treasuryGold = 0;
  for (const cl of (await c.query('SELECT id, data FROM clans' + (APPLY ? ' FOR UPDATE' : ''))).rows) {
    const d = cl.data, t = d.treasury || {};
    const members = (d.members || []).map((m) => String(m.id)).filter((id) => all.has(id));
    let w = members.map((id) => [id, pos(d.memberContributions?.[id]?.gold)]);
    let sum = w.reduce((a, x) => a + x[1], 0);
    if (!sum) { w = members.filter((id) => id === String(d.leaderId)).map((id) => [id, 1]); sum = w.length; }
    for (const [id, x] of (sum ? w : [])) {
      const share = Math.floor(pos(t.gold) * x / sum); if (!share) continue;
      treasuryGold += share;
      const p = all.get(id); let dep = (p.bankDeposits || []).find((q) => q && q.locked === 'land');
      if (!dep) { dep = { id: 'land', resource: 'gold', locked: 'land', amount: 0, interest: 0, rate: 0, termDays: 0, startedAt: now, maturesAt: 4102444800, lastAccrualAt: now, reinvest: false, reinvestFeeBase: 0 }; p.bankDeposits = [dep, ...(p.bankDeposits || [])]; }
      dep.amount = Number(dep.amount || 0) + share;
      if (APPLY) await c.query("UPDATE players SET data = jsonb_set(data, '{bankDeposits}', $2::jsonb, true) WHERE id = $1", [id, JSON.stringify(p.bankDeposits)]);
    }
    if (APPLY) await c.query("UPDATE clans SET data = jsonb_set(data, '{treasury}', $2::jsonb, true) WHERE id = $1", [cl.id, JSON.stringify({ ...t, gold: 0, food: 0, wood: 0, ore: 0 })]);
  }
  if (APPLY) await c.query("UPDATE players SET data = data - 'gamesActive' - 'binaryBets' WHERE id = ANY($1)", [ids]);
  console.log('казны кланов: золота в копилки', Math.round(treasuryGold));
  const b = await c.query('SELECT count(*)::int n FROM buildings WHERE player_id = ANY($1)', [ids]);
  if (APPLY) await c.query('DELETE FROM buildings WHERE player_id = ANY($1)', [ids]);
  if (APPLY) await c.query("INSERT INTO settings(key, value) VALUES ('newWorldAt', $1) ON CONFLICT (key) DO UPDATE SET value = $1", [JSON.stringify(now)]).catch(() => {});
  console.log(JSON.stringify({ mode: APPLY ? 'APPLY' : 'DRY-RUN', players: rows.length, wiped, keptBotsSystem: kept,
    buildingsDeleted: b.rows[0].n, ordersCancelled: oc, ordersKept: other, tonRefundFromOrders: +tonRefundTotal.toFixed(4), playersRefunded: Object.keys(refund).length,
    tonsBefore: +tons.toFixed(4), tonsAfter: +tonsAfter.toFixed(4), goldHandToLand: Math.round(gold), goldOrdersToLand: Math.round(orderGoldTotal), landSavingsBefore: Math.round(landBefore), landSavingsAfter: Math.round(landAfter), landPlayers, bankResourcesWiped: Math.round(bankResWiped), tonDepositsBefore: +tonDepBefore.toFixed(4), tonDepositsAfter: +tonDepAfter.toFixed(4),
    artifactsBefore: art, artifactsAfter: artAfter }, null, 1));
  if (Math.abs(landBefore - landAfter) > landPlayers + 1 || Math.abs(tonDepBefore - tonDepAfter) > 1e-6) throw new Error('копилка/TON-вклады не сошлись — отмена');
  if (Math.abs(tons + tonRefundTotal - tonsAfter) > 0.001 || art !== artAfter) throw new Error('проверка TON/артефактов не сошлась — отмена');
  await c.query(APPLY ? 'COMMIT' : 'ROLLBACK');
  console.log(APPLY ? 'ПРИМЕНЕНО' : 'холостой прогон: ничего не изменено');
} catch (e) {
  await c.query('ROLLBACK').catch(() => {});
  console.error('ОШИБКА, всё отменено:', e.message); process.exitCode = 1;
} finally { c.release(); await pool.end(); }
