// Мост Crown Miner → Crownville: намытые в шахте РУДА и ЗОЛОТО переезжают в город.
//
// Ключ и стиль те же, что у мостов Basilisk и CS (routes/internal-cs.js): общий
// секрет в заголовке, сверка timing-safe, перевод идемпотентен по transferId —
// повтор запроса возвращает прежний результат и НЕ начисляет второй раз. Это
// важно: майнер списывает ресурс у себя до вызова и при обрыве связи повторит
// запрос тем же id.
//
// Движение только в одну сторону (шахта → город) и только по игровой экономике,
// TON здесь не участвует.
import express from 'express';
import crypto from 'crypto';
import db from '../db.js';
import { addToLandSavings } from '../bank.js';
import { feedRemoteCredit } from './xgame.js';

const router = express.Router();

const SECRET = process.env.MINER_BRIDGE_SECRET
  || process.env.EVENT_BRIDGE_SECRET
  || process.env.EVENT_MINT_SECRET
  || '';

const GRANTS_KEY = 'minerGrantsIn';        // журнал переводов, он же защита от дубля
const ALLOWED = ['gold', 'ore'];           // что шахта умеет отдавать
const MAX_PER_TRANSFER = 100000000;        // потолок одной операции, страховка от опечатки

function authed(req) {
  if (!SECRET) return false;
  const got = String(req.get('X-Event-Secret') || req.get('X-Sync-Key') || '');
  const want = String(SECRET);
  if (got.length !== want.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want)); } catch (e) { return false; }
}

function loadMap(key) {
  try { const v = db.getSetting(key); return (v && typeof v === 'object') ? v : {}; } catch (e) { return {}; }
}

// Есть ли у игрока город: шахта спрашивает до вывода, чтобы не списать ресурс в пустоту.
router.get('/has-player', (req, res) => {
  if (!authed(req)) return res.status(403).json({ ok: false, error: 'forbidden' });
  const id = String(req.query.telegramId || req.query.tgid || '');
  if (!id) return res.status(400).json({ ok: false, error: 'missing_fields' });
  const p = db.getPlayer(id);
  res.json({ ok: true, exists: !!p });
});

// Олег 12.12.2026: намытое в шахте не попадает в город напрямую. Голда → «копилка на землю» (Кроунвиль 2.0),
// руда → корм в Basilisk. Майнер: 404/400 — вернёт ресурс игроку, любая другая ошибка — повторит с тем же transferId.
const oreBusy = new Set();
router.post('/grant-res', async (req, res) => {
  if (!authed(req)) return res.status(403).json({ ok: false, error: 'forbidden' });
  const b = req.body || {};
  const telegramId = String(b.telegramId || b.tgid || '');
  const transferId = String(b.transferId || '');
  const kind = String(b.res || '');
  const amount = Math.floor(Number(b.amount) || 0);
  // 12.12.2026 слово владельца: майнинг закончен, руда и золото из майнера в Кроунвиль больше не переводятся
  if (ALLOWED.includes(kind)) return res.status(400).json({ ok: false, error: 'mining_ended', miningEnded: true });
  if (!telegramId || !transferId || !ALLOWED.includes(kind) || !(amount > 0) || amount > MAX_PER_TRANSFER) {
    return res.status(400).json({ ok: false, error: 'missing_fields' });
  }

  const seen = loadMap(GRANTS_KEY);
  const prior = seen[transferId];
  if (prior) return res.json({ ok: true, replay: true, res: prior.res, balance: prior.balance });

  const player = db.getPlayer(telegramId);
  if (!player) return res.status(404).json({ ok: false, error: 'player_not_found' });

  let next; let to;
  if (kind === 'gold') {
    const own = { ...(player.resources || {}) };
    const r = addToLandSavings({ ...player, resources: { ...own, gold: (Number(own.gold) || 0) + amount } }, amount);
    if (!r.success) return res.status(500).json({ ok: false, error: r.error || 'land_savings' });
    db.updatePlayer(telegramId, { bankDeposits: r.updates.bankDeposits, _noLootSkim: true });   // голда на руках не меняется
    next = r.landSavings; to = 'land_savings';
  } else {
    if (oreBusy.has(transferId)) return res.status(409).json({ ok: false, error: 'in_progress' });
    oreBusy.add(transferId);
    try {
      const r = await feedRemoteCredit(telegramId, `miner-${transferId}`, { [kind]: amount });
      if (r.reject) return res.status(404).json({ ok: false, error: r.error === 'player_not_found' ? 'no_basilisk_account' : r.error });
      if (!r.ok) return res.status(502).json({ ok: false, error: 'basilisk_unreachable' });
      next = Math.floor(Number((r.feed || {})[kind]) || 0); to = 'basilisk_feed';
    } finally { oreBusy.delete(transferId); }
  }

  seen[transferId] = { to, telegramId, res: kind, amount, balance: next, at: Math.floor(Date.now() / 1000) };
  db.setSetting(GRANTS_KEY, seen);
  console.log(`[miner-in] +${amount} ${kind} → ${to} for ${telegramId} -> ${next} transfer=${transferId}`);
  res.json({ ok: true, res: kind, credited: amount, balance: next, to });
});

// ─── Перенос золота майнера в «копилку на землю» (12.12.2026, слово владельца) ───
// Одна внутренняя операция, идемпотентная по transferId (журнал settings.minerLandIn, повтор ничего не начисляет).
//  • обычный режим: amount золота прибавляется к копилке игрока (копилка создаётся, если её нет); руда/золото на руках не трогаются;
//  • fromHand: золото берётся С РУК (не больше, чем есть) и кладётся в копилку, oreDebit списывается с рук (не ниже нуля) —
//    для игроков, которым майнер перевёл ресурсы уже ПОСЛЕ обнуления Кроунвиля.
// Структура вклада та же, что у bank.js addToLandSavings.
// Игрокам без города сумма откладывается в settings.minerLandPending и сама падает в копилку, когда город появится (проверка раз в минуту).
const LAND_KEY = 'minerLandIn';
const PENDING_KEY = 'minerLandPending';

function landApply(telegramId, transferId, amount, oreDebit, fromHand) {
  const seen = loadMap(LAND_KEY);
  const prior = seen[transferId];
  if (prior) return { ok: true, replay: true, credited: prior.credited, oreTaken: prior.oreTaken, landSavings: prior.landSavings };
  const player = db.getPlayer(telegramId);
  if (!player) return { ok: false, status: 404, error: 'player_not_found' };
  const r0 = player.resources || {};
  const hand = Math.floor(Number(r0.gold) || 0);
  const credited = fromHand ? Math.min(amount, Math.max(0, hand)) : amount;
  const oreTaken = oreDebit ? Math.min(oreDebit, Math.max(0, Math.floor(Number(r0.ore) || 0))) : 0;
  const now = Math.floor(Date.now() / 1000);
  const deposits = (player.bankDeposits || []).map((d) => ({ ...d }));
  let dep = deposits.find((d) => d && d.locked);
  if (!dep && credited > 0) {
    dep = { id: 'land', resource: 'gold', locked: 'land', amount: 0, interest: 0, rate: 0, termDays: 0,
      startedAt: now, maturesAt: 4102444800, lastAccrualAt: now, reinvest: false, reinvestFeeBase: 0 };
    deposits.unshift(dep);
  }
  if (dep && credited > 0) dep.amount = Math.floor(Number(dep.amount) || 0) + credited;
  const resources = { ...r0 };
  if (fromHand && credited > 0) resources.gold = +((Number(r0.gold) || 0) - credited).toFixed(1);
  if (oreTaken > 0) resources.ore = +((Number(r0.ore) || 0) - oreTaken).toFixed(1);
  db.updatePlayer(telegramId, { resources, bankDeposits: deposits, _noLootSkim: true });
  const landSavings = dep ? Math.floor(Number(dep.amount) || 0) : 0;
  seen[transferId] = { telegramId, credited, oreTaken, fromHand, landSavings, at: now };
  db.setSetting(LAND_KEY, seen);
  console.log(`[miner-land] ${telegramId} +${credited} gold -> land savings ${landSavings}, ore -${oreTaken}, fromHand=${fromHand} transfer=${transferId}`);
  return { ok: true, credited, oreTaken, landSavings };
}

router.post('/land-credit', (req, res) => {
  if (!authed(req)) return res.status(403).json({ ok: false, error: 'forbidden' });
  const b = req.body || {};
  const telegramId = String(b.telegramId || '');
  const transferId = String(b.transferId || '');
  const amount = Math.floor(Number(b.amount) || 0);
  const oreDebit = Math.floor(Number(b.oreDebit) || 0);
  if (!telegramId || transferId.length < 6 || amount < 0 || oreDebit < 0 || (amount === 0 && oreDebit === 0) || amount > MAX_PER_TRANSFER || oreDebit > MAX_PER_TRANSFER) {
    return res.status(400).json({ ok: false, error: 'missing_fields' });
  }
  const r = landApply(telegramId, transferId, amount, oreDebit, !!b.fromHand);
  if (!r.ok) return res.status(r.status || 400).json({ ok: false, error: r.error });
  res.json(r);
});

// Пакет сумм для игроков без города: { batchId, items: [{ telegramId, amount }] }. Идемпотентно по batchId+telegramId.
router.post('/land-pending', (req, res) => {
  if (!authed(req)) return res.status(403).json({ ok: false, error: 'forbidden' });
  const b = req.body || {};
  const batchId = String(b.batchId || '');
  const items = Array.isArray(b.items) ? b.items : [];
  if (batchId.length < 6 || !items.length || items.length > 2000) return res.status(400).json({ ok: false, error: 'missing_fields' });
  const seen = loadMap(LAND_KEY);
  const pend = loadMap(PENDING_KEY);
  let added = 0, sum = 0, skipped = 0, hasCity = [];
  for (const it of items) {
    const id = String(it.telegramId || ''); const amt = Math.floor(Number(it.amount) || 0);
    if (!id || !(amt > 0) || amt > MAX_PER_TRANSFER * 10) { skipped++; continue; }
    const key = batchId + ':' + id;
    if (seen[key]) { skipped++; continue; }
    if (db.getPlayer(id)) hasCity.push(id);   // город уже есть: сразу в копилку обычной операцией, а не в ожидание
    pend[id] = (Number(pend[id]) || 0) + amt;
    seen[key] = { telegramId: id, pending: amt, at: Math.floor(Date.now() / 1000) };
    added++; sum += amt;
  }
  db.setSetting(LAND_KEY, seen);
  db.setSetting(PENDING_KEY, pend);
  console.log(`[miner-land] pending batch ${batchId}: +${added} players, ${sum} gold, skipped ${skipped}`);
  res.json({ ok: true, added, sum, skipped, alreadyHaveCity: hasCity.length });
});

// Раз в минуту: у кого появился город — отложенное золото в копилку (идемпотентно по ключу pend-<id>-<n>), запись из ожидания убирается.
function landPendingSweep() {
  try {
    const pend = loadMap(PENDING_KEY);
    const ids = Object.keys(pend);
    if (!ids.length) return;
    let changed = false;
    for (const id of ids) {
      if (!db.getPlayer(id)) continue;
      const amt = Math.floor(Number(pend[id]) || 0);
      if (amt > 0) {
        const r = landApply(id, 'pend-' + id + '-' + amt, amt, 0, false);
        if (!r.ok) continue;
      }
      delete pend[id]; changed = true;
    }
    if (changed) db.setSetting(PENDING_KEY, pend);
  } catch (e) { console.error('[miner-land] sweep', e.message); }
}
setInterval(landPendingSweep, 60 * 1000).unref();

export default router;
