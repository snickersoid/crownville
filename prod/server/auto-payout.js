import db from './db.js';
import fs from 'node:fs';
import { notifyPlayer } from './notify.js';
import {
  sendFromPayoutWallet, sendFromRefPayoutWallet, sendTon,
  getPayoutWalletAddress, getPayoutWalletBalance,
  getRefPayoutWalletAddress, getRefPayoutWalletBalance,
  getGameWalletAddress, getWalletBalance, getExplorerBase,
  sendCrownFromPayoutWallet, getPayoutCrownBalance,
} from './wallet.js';
import { Address } from '@ton/core';
import { crownComment, fetchCrownOutgoing, tonapiFetchRetry, findCrownPayment, crownWithdrawFor, crownPayoutRate } from './crown-payout.js';

// 21.10.2026 владелец: порог автовыплаты для выводов в CROWN — 4000 CROWN в сутки на игрока (и на кошелёк).
// Можно поменять в настройках вывода: autoWithdrawLimitCrown.
const AUTO_WITHDRAW_LIMIT_CROWN_DEFAULT = 4000;
function getAutoWithdrawLimitCrown() {
  const v = Number(db.getWithdrawalSettings?.()?.autoWithdrawLimitCrown);
  return Number.isFinite(v) && v > 0 ? v : AUTO_WITHDRAW_LIMIT_CROWN_DEFAULT;
}
// Сумма заявки в CROWN: зафиксированная при одобрении или по текущему курсу. null — курса нет.
function crownOf(w, rate) {
  if (Number(w.crownAmount) > 0) return Number(w.crownAmount);
  return rate ? Number(w.amount || 0) * rate : null;
}

// Заявка в CROWN (Олег 06.10.2026): баланс списан в GRAM (w.amount / w.sendAmount),
// а на кошелёк уходит w.crownAmount жетонов по курсу, зафиксированному в заявке.
const isCrownWithdrawal = (w) => w && w.currency === 'crown' && Number(w.crownAmount) > 0;
const CROWN_RETRY_QUIET_SEC = 180; // после попытки ждём, пока перевод жетона появится в истории

// TON — above this auto-payout is skipped and the withdrawal waits for
// manual approval. Kept as a hard default; admin can tighten/loosen it
// through the withdrawal settings (`db.getWithdrawalSettings().autoWithdrawLimit`).
const AUTO_WITHDRAW_LIMIT_DEFAULT = 10;
function getAutoWithdrawLimit() {
  const s = db.getWithdrawalSettings?.();
  const v = Number(s?.autoWithdrawLimit);
  return Number.isFinite(v) && v > 0 ? v : AUTO_WITHDRAW_LIMIT_DEFAULT;
}

// Shared wallet queue: serializes all TON sends per wallet address
// to prevent seqno conflicts on the blockchain.
// Both admin approvals and auto-payouts MUST use this queue.
const walletQueues = new Map();

function getWalletQueue(addr) {
  if (!walletQueues.has(addr)) walletQueues.set(addr, Promise.resolve());
  return walletQueues.get(addr);
}

export function chainWalletQueue(walletAddr, fn) {
  const prev = getWalletQueue(walletAddr);
  const next = prev.then(fn, fn);
  walletQueues.set(walletAddr, next);
  return next;
}


// ─────────────────────────────────────────────────────────────────────────────
// 2026-09-08 СТОП-КРАН. Автоматические выплаты выключены по решению владельца
// на время разбора кэш-аут-петли через клан-казну. Пока переменная включена,
// НИ ОДНА заявка не уходит сама: всё ждёт ручного подтверждения админом.
// Выплата, отправленная админом вручную, работает как обычно.
// Вернуть автовыплаты: убрать AUTO_PAYOUT_DISABLED из окружения и перезапустить.
// ─────────────────────────────────────────────────────────────────────────────
const AUTO_PAYOUT_DISABLED = String(process.env.AUTO_PAYOUT_DISABLED || '') === 'true';
if (AUTO_PAYOUT_DISABLED) {
  console.log('[auto-payout] СТОП-КРАН: автоматические выплаты выключены, всё уходит на ручное подтверждение');
}

export function shouldAutoWithdraw(withdrawal, opts = {}) {
  if (AUTO_PAYOUT_DISABLED) return false;   // стоп-кран
  const crownMode = crownWithdrawFor(withdrawal.telegramId);
  if (!crownMode && withdrawal.amount >= getAutoWithdrawLimit()) return false;

  const player = db.getPlayer(withdrawal.telegramId);
  if (player?.withdrawBlocked) { console.log(`[auto-payout] manual review: ${withdrawal.telegramId} #${withdrawal.id} withdrawBlocked`); return false; }

  // 11.12.2026 слово владельца: все заявки по CROWN проводить автоматически. Флаг crownFullAuto
  // (настройки вывода, по умолчанию true) снимает суточный лимит CROWN и проверку «деньги дома» только для CROWN.
  // Вернуть ручную проверку: saveWithdrawalSettings({ crownFullAuto: false }) — без передеплоя.
  const crownFullAuto = crownMode && db.getWithdrawalSettings?.()?.crownFullAuto !== false;

  // Игрок помечен админом как «доверенный» — обходим блокировку по freeSpinTonWon
  // (лимит 10 TON и withdrawBlocked по-прежнему действуют).
  const trusted = !!player?.autoWithdrawTrusted;

  // House-money TON that must be covered by real deposits before it can be
  // auto-paid out: free-spin winnings + net gambling winnings. If the player
  // is up on the house beyond what they ever deposited, route to manual review.
  // 2026-09-08: сюда же добавлен TON, полученный из клан-казны. Это деньги
  // других игроков, прошедшие через казну, и уходить автоматом они не должны.
  const houseMoneyTon = (player?.freeSpinTonWon || 0) + (player?.gameTonWon || 0)
    + (player?.clanTonIn || 0);
  // 2026-09-11 (владелец): мелкие казино-выигрыши до houseMoneyFreeTon (по умолчанию 1 TON) не считаем,
  // иначе каждая заявка с копейками из казино вставала на ручное подтверждение.
  const freeTon = Number(db.getWithdrawalSettings?.()?.houseMoneyFreeTon);
  const houseFree = Number.isFinite(freeTon) && freeTon >= 0 ? freeTon : 1;
  if (houseMoneyTon > houseFree && !trusted && !crownFullAuto) {
    // Чистый вклад, а не сумма за всю жизнь: иначе покрытие докупается депозитом.
    const netDeposited = db.getPlayerNetDeposited(withdrawal.telegramId);
    if (netDeposited < houseMoneyTon) { console.log(`[auto-payout] manual review: ${withdrawal.telegramId} #${withdrawal.id} деньги дома ${houseMoneyTon.toFixed(2)} > чистый вклад ${netDeposited}`); return false; }
  }

  // 2026-09-08: порог считался ТОЛЬКО по разовой сумме, поэтому вывод резали на
  // куски по 9.49 TON и четыре заявки подряд уходили без единой проверки.
  // Теперь смотрим сутки целиком: как только суточная сумма выходит за тот же
  // порог, остальное идёт на ручное подтверждение.
  const dayAgo = Math.floor(Date.now() / 1000) - 86400;
  const dayTotal = db.getAllWithdrawals()
    .filter((w) => w.telegramId === withdrawal.telegramId
      && w.id !== withdrawal.id
      && w.status !== 'rejected'
      && Number(w.createdAt || w.timestamp || 0) >= dayAgo)
    .reduce((s, w) => s + Number(w.amount || 0), 0);
  if (!crownMode && dayTotal + withdrawal.amount >= getAutoWithdrawLimit()) {
    console.log(`[auto-payout] manual review: ${withdrawal.telegramId} за сутки ${dayTotal.toFixed(2)} + ${withdrawal.amount} >= ${getAutoWithdrawLimit()} TON`);
    return false;
  }

  // Выводы в CROWN: сутки считаем в CROWN по игроку (фермы на один кошелёк разрешены — владелец 21.10.2026).
  {
    const all0 = db.getAllWithdrawals();
    if (crownMode) {
      const rate = crownPayoutRate()?.rate || null;
      const own = crownOf(withdrawal, rate);
      if (own == null) { console.log(`[auto-payout] manual review: #${withdrawal.id} нет курса CROWN`); return false; }                      // курса нет — не рискуем
      const limitC = getAutoWithdrawLimitCrown();
      let dayC = 0;
      for (const w of all0) {
        if (!w || w.id === withdrawal.id || w.status === 'rejected') continue;
        if (Number(w.createdAt || w.timestamp || 0) < dayAgo) continue;
        if (String(w.telegramId) !== String(withdrawal.telegramId)) continue;
        const c = crownOf(w, rate);
        if (c == null) return false;
        dayC += c;
      }
      if (dayC + own > limitC && !crownFullAuto) {
        console.log(`[auto-payout] manual review: ${withdrawal.telegramId} за сутки ${dayC.toFixed(0)} + ${own.toFixed(0)} > ${limitC} CROWN`);
        return false;
      }
    }
  }

  if (opts.ignoreInFlight) return true;   // oldestOf(): все гейты пройдены, правило «одна в работе» решает вызывающий
  const all = db.getAllWithdrawals();

  const hasInFlight = all.some(w => {
    if (w.id === withdrawal.id) return false;
    if (w.telegramId !== withdrawal.telegramId) return false;
    return w.status === 'pending' || w.status === 'queued' || w.status === 'processing';
  });

  return !hasInFlight;
}

function resolveWallet(w) {
  const isRef = w.withdrawType === 'referral';
  // CROWN платим только с выплатного кошелька, без запасного пути: на игровом
  // кошельке жетонов нет, а «откат» на GRAM означал бы выплату не той суммы.
  if (isCrownWithdrawal(w)) {
    if (!getPayoutWalletAddress()) throw new Error('Payout wallet not initialized (CROWN)');
    return {
      sendFn: (to, _amount, comment) => sendCrownFromPayoutWallet(to, Number(w.crownAmount), comment, w.id),
      balanceFn: getPayoutCrownBalance,
      label: 'payout CROWN',
      address: getPayoutWalletAddress(),
      crown: true,
    };
  }
  if (isRef && getRefPayoutWalletAddress()) {
    return {
      sendFn: sendFromRefPayoutWallet,
      balanceFn: getRefPayoutWalletBalance,
      label: 'referral payout',
      address: getRefPayoutWalletAddress(),
    };
  }
  if (!isRef && getPayoutWalletAddress()) {
    return {
      sendFn: sendFromPayoutWallet,
      balanceFn: getPayoutWalletBalance,
      label: 'payout',
      address: getPayoutWalletAddress(),
    };
  }
  return {
    sendFn: sendTon,
    balanceFn: getWalletBalance,
    label: 'game (fallback)',
    address: getGameWalletAddress(),
  };
}

export function executeWithdrawalSend(withdrawalId, source = 'auto') {
  const w = db.updateWithdrawal(withdrawalId, {});
  if (!w || w.status !== 'pending') return;
  // Номер транзакции = деньги по этой заявке уже уходили. Такую заявку не шлём
  // повторно ни при каких условиях: 06.09.2026 я вернул в очередь две уже
  // оплаченные заявки и оплатил их второй раз (17.98 TON).
  if (w.seqno || w.txSeqno) {
    db.updateWithdrawal(withdrawalId, { status: 'completed', note: 'уже отправлено ранее, повтор отклонён' });
    console.warn('[payout] #' + withdrawalId + ' уже имеет номер транзакции — повторная отправка отклонена');
    return;
  }

  const blockedPlayer = db.getPlayer(w.telegramId);
  if (blockedPlayer?.withdrawBlocked) {
    console.log(`[payout] BLOCKED: #${withdrawalId} for ${w.telegramId} — withdrawals disabled`);
    return;
  }

  let resolved;
  try { resolved = resolveWallet(w); } catch (e) {
    console.error(`[${source}-payout] #${withdrawalId} не отправлена: ${e.message}`);
    return;
  }
  const { sendFn, balanceFn, label, address: fromAddress } = resolved;
  const isRef = w.withdrawType === 'referral';
  // В какой валюте и сколько реально уходит на кошелёк игрока.
  const isCrown = !!resolved.crown;
  const cur = isCrown ? 'CROWN' : 'TON';
  const payAmount = isCrown ? Number(w.crownAmount) : w.sendAmount;

  // Отмечаем факт отправки: по нему добор зависших понимает, что решение по
  // заявке уже принято, и её можно доотправить, не проверяя лимит заново.
  db.updateWithdrawal(withdrawalId, { status: 'queued', dispatchedBy: source, queuedAt: Math.floor(Date.now() / 1000),
    ...(source === 'auto' ? { autoApproved: true } : {}) });

  chainWalletQueue(fromAddress, async () => {
    try {
      const fresh = db.updateWithdrawal(withdrawalId, {});
      if (!fresh || (fresh.status !== 'queued' && fresh.status !== 'pending')) return;

      db.updateWithdrawal(withdrawalId, { status: 'processing', processingAt: Math.floor(Date.now() / 1000) });

      const balance = await balanceFn();
      // Запас 0.05 нужен только для GRAM (комиссия сети); газ за жетон проверяет сама отправка.
      if (balance < payAmount + (isCrown ? 0 : 0.05)) {
        db.updateWithdrawal(withdrawalId, { status: 'pending' });
        console.error(`[${source}-payout] Insufficient ${label} balance: ${balance} ${cur} for ${payAmount} ${cur}`);
        return;
      }

      const comment = isCrown
        ? crownComment(withdrawalId)
        : isRef
          ? `Crownville: Referral reward withdrawal ${w.sendAmount} GRAM`
          : `Crownville: Game balance withdrawal ${w.sendAmount} GRAM`;
      console.log(`[${source}-payout] Sending ${payAmount} ${cur} (${label}) to ${w.toAddress} from ${fromAddress}`);
      const result = await sendFn(w.toAddress, payAmount, comment);

      const explorer = getExplorerBase();
      db.updateWithdrawal(withdrawalId, {
        status: 'completed',
        approvedAt: Math.floor(Date.now() / 1000),
        seqno: result.seqno,
        fromAddress,
        explorerUrl: `${explorer}/${fromAddress}`,
        ...(source === 'auto' ? { autoApproved: true } : {}),
      });

      const player = db.getPlayer(w.telegramId);
      if (player) {
        const newHistory = (player.walletHistory || []).map(h =>
          h.withdrawalId === withdrawalId ? { ...h, status: 'completed' } : h
        );
        db.updatePlayer(w.telegramId, { walletHistory: newHistory });
      }

      try {   // RIGHTS-20261204: журнал финансовых операций on-chain (кто велел, сумма, кошелёк/tx)
        fs.appendFileSync('/app/server/data/fin-journal.jsonl', JSON.stringify({ ts: new Date().toISOString(), project: 'crownville', event: 'withdrawal_sent', by: source === 'auto' ? 'auto' : 'admin-panel', requestedBy: String(w.telegramId), withdrawalId, amount: payAmount, currency: cur, wallet: w.toAddress, fromWallet: fromAddress, seqno: result.seqno }) + '\n');
      } catch (_) { /* журнал не должен ронять выплату */ }
      notifyPlayer(w.telegramId, `✅ Вывод <b>${payAmount} ${cur === 'TON' ? 'GRAM' : cur}</b> отправлен на кошелёк.\nТранзакция подтверждена (seqno ${result.seqno}).`);
      console.log(`[${source}-payout] #${withdrawalId} completed: ${payAmount} ${cur}, seqno=${result.seqno}`);
    } catch (err) {
      console.error(`[${source}-payout] #${withdrawalId} failed:`, err.message);
      db.updateWithdrawal(withdrawalId, { status: 'pending', ...(source === 'auto' ? { autoApproved: false } : {}) });
    }
  });
}

export { resolveWallet };

// ── Периодический ретрай ЗАВИСШИХ выводов (владелец 2026-09-03) ──────────────
// Раньше: авто-отправка пробуется ОДИН раз при создании; при неудаче (429 / seqno-
// гонка / временный баланс) вывод откатывается в 'pending' и БОЛЬШЕ НЕ РЕТРАИТСЯ —
// доплатить мог только ручной админ-триггер (9 выводов зависли на 15 ч). Теперь раз
// в 5 мин находим 'pending' без seqno старше N минут и ДООТПРАВЛЯЕМ. Перед отправкой —
// ОНЧЕЙН-СВЕРКА (адрес+сумма в исходящих payout-кошельков): уже оплаченный (но не
// записанный) вывод помечаем completed, а НЕ задваиваем.
const STUCK_RETRY_MIN = Number(process.env.WITHDRAW_RETRY_MIN) || 10; // возраст до ретрая, мин
const STUCK_RETRY_MAX = Number(process.env.WITHDRAW_RETRY_MAX) || 8;  // потолок авто-попыток

async function fetchWalletOutgoing(addr, pages = 3) {
  const out = [];
  let before = null;
  for (let i = 0; i < pages; i++) {
    let d;
    try {
      const u = `https://tonapi.io/v2/blockchain/accounts/${addr}/transactions?limit=100${before ? `&before_lt=${before}` : ''}`;
      const r = await tonapiFetchRetry(u);   // TONAPI_HDR: ключ tonapi; TONRETRY 23.11: 429 -> пауза и повтор
      if (!r || !r.ok) break;
      d = await r.json();
    } catch { break; }
    const txs = (d && d.transactions) || [];
    if (!txs.length) break;
    for (const t of txs) {
      before = t.lt;
      const utime = Number(t.utime) || 0;
      for (const om of (t.out_msgs || [])) {
        const dest = (om.destination || {}).address;
        const val = (om.value || 0) / 1e9;
        // lt+dest = стабильный ключ конкретной ончейн-выплаты: по нему исключаем
        // повторный «зачёт» одного и того же перевода двум одинаковым заявкам.
        if (dest && val > 0) { try { out.push({ dest: Address.parse(dest).toRawString(), val, utime, key: `${t.lt}:${om.destination.address}` }); } catch { /* skip */ } }
      }
    }
  }
  return out;
}

// Самая старая незавершённая заявка игрока. Проверка «не больше одной заявки в
// работе» иначе запирает очередь: соседние зависшие заявки того же игрока видят
// друг друга, и ни одна не проходит. Пропускаем вперёд старшую, остальные ждут её.
function oldestOf(all, w) {
  // Те же гейты, что у автовывода (стоп-кран, лимит, withdrawBlocked, деньги дома против чистого
  // вклада, суточная сумма) — обходим ТОЛЬКО правило «одна заявка в работе». Раньше здесь проверялись
  // лишь сумма и блокировка, и отложенное на ручную проверку уходило поллером через 10 минут.
  if (!shouldAutoWithdraw(w, { ignoreInFlight: true })) return false;
  const mine = all.filter((x) => x && String(x.telegramId) === String(w.telegramId)
    && (x.status === 'pending' || x.status === 'queued' || x.status === 'processing'));
  if (!mine.length) return false;
  const first = mine.reduce((a, b) => (Number(a.createdAt) <= Number(b.createdAt) ? a : b));
  return first.id === w.id;
}

let _retryScanRunning = false;
let _lowBalanceLogged = false;   // чтобы не заваливать лог одинаковыми сообщениями
export async function retryStuckWithdrawals() {
  if (_retryScanRunning) return;
  _retryScanRunning = true;
  try {
    const now = Math.floor(Date.now() / 1000);
    const all = db.data.pendingWithdrawals || [];
    const stuck = all.filter((w) => w && w.status === 'pending' && !w.seqno
      && (now - (Number(w.createdAt) || now)) >= STUCK_RETRY_MIN * 60
      && (Number(w.retryCount) || 0) < STUCK_RETRY_MAX
      // Раньше здесь не было проверки суммы, и крупный вывод, отложенный на
      // ручную проверку, всё равно уходил сам через 10 минут. Теперь досылаем
      // только то, что уже отправляли штатно, либо то, что проходит проверки
      // сейчас (например, освободилась очередь игрока).
      && (w.dispatchedBy || w.autoApproved || shouldAutoWithdraw(w) || oldestOf(all, w)));
    if (!stuck.length) return;
    const addrs = [getPayoutWalletAddress(), getRefPayoutWalletAddress()].filter(Boolean);
    let out = [];
    for (const a of addrs) out = out.concat(await fetchWalletOutgoing(a));
    // Каждую ончейн-выплату можно зачесть ТОЛЬКО ОДИН РАЗ. Без этого повторная
    // заявка на ту же сумму на тот же адрес (у игрока их бывает несколько
    // подряд) ложно матчилась на СТАРУЮ выплату и помечалась completed без
    // реальной отправки. Так «утонул» вывод #3560 (id 5351850379, 8.99 TON,
    // 2026-09-05): зачёлся на #3519 (та же 8.99 на тот же кошелёк 2 днями
    // раньше). Фикс: (а) tx новее заявки, (б) один tx — одна заявка.
    // ПРАВИЛО СВЕРКИ. Закрыть заявку как «уже оплаченную» можно только если
    // мы её ДЕЙСТВИТЕЛЬНО отправляли и платёж прошёл ПОСЛЕ этой попытки.
    // Прежние варианты (допуск пять минут назад, затем «ушло минус закрыто»)
    // дважды закрывали неотправленные заявки Дрона: повторный вывод той же
    // суммы засчитывался на платёж по предыдущей заявке.
    const claimed = new Set();
    let crownOut;   // undefined = историю CROWN ещё не читали, null = цепочка недоступна
    for (const w of stuck) {
      const crownW = isCrownWithdrawal(w);
      const cur = crownW ? 'CROWN' : 'TON';
      let dr = null; try { dr = Address.parse(w.toAddress).toRawString(); } catch { /* bad addr */ }
      const amt = crownW ? Number(w.crownAmount) : (Number(w.sendAmount) || 0);
      // момент, когда мы впервые пытались отправить именно эту заявку
      const tried = Number(w.processingAt || w.queuedAt || 0);
      let paid = null;
      if (crownW) {
        // Перевод жетона ищем по номеру заявки в комментарии. Пока не знаем точно,
        // ушёл он или нет, НЕ досылаем: двойная выплата хуже задержки.
        if (tried) {
          if (now - tried < CROWN_RETRY_QUIET_SEC) continue;
          if (crownOut === undefined) crownOut = await fetchCrownOutgoing(getPayoutWalletAddress());
          if (!crownOut) { console.warn(`[retry-payout] #${w.id}: история CROWN недоступна, доотправка отложена`); continue; }
          paid = findCrownPayment(crownOut, w);
        }
      } else {
        paid = tried && dr && out.find((o) => o.dest === dr
          && Math.abs(o.val - amt) <= 0.03
          && !claimed.has(o.key)
          && o.utime && o.utime >= tried);
      }
      if (paid) {
        claimed.add(paid.key);
        db.updateWithdrawal(w.id, { status: 'completed', reconciledAt: now, note: 'reconciled-onchain-already-paid' });
        // Синкаем историю игрока: без этого запись в walletHistory навсегда
        // застревает на 'pending', игрок видит «в ожидании», хотя TON уже
        // оплачен ончейн (жалоба через Олега: id 5351850379, #3560, 2026-09-05).
        const rp = db.getPlayer(w.telegramId);
        if (rp) {
          const nh = (rp.walletHistory || []).map((h) =>
            h.withdrawalId === w.id ? { ...h, status: 'completed' } : h
          );
          db.updatePlayer(w.telegramId, { walletHistory: nh });
        }
        console.log(`[retry-payout] #${w.id} уже оплачен ончейн (${amt} ${cur}) — помечен completed, НЕ переслан`);
        continue;
      }
      // Нет денег на кошельке — это не неудачная попытка, а нечего отправлять.
      // Не тратим на это лимит попыток, иначе после пополнения заявка уже не уйдёт.
      try {
        const { balanceFn } = resolveWallet(w);
        const bal = await balanceFn();
        if (bal < amt + (crownW ? 0 : 0.05)) {
          if (!_lowBalanceLogged) { _lowBalanceLogged = true;
            console.warn('[retry-payout] на кошельке выплат ' + bal.toFixed(3) + ' ' + cur + ', в очереди заявка на ' + amt + ' ' + cur + ' — жду пополнения'); }
          continue;
        }
        _lowBalanceLogged = false;
      } catch (e) { /* баланс не прочитался — пробуем как обычно */ }
      db.updateWithdrawal(w.id, { retryCount: (Number(w.retryCount) || 0) + 1 });
      console.log(`[retry-payout] #${w.id} завис ${Math.round((now - (Number(w.createdAt) || now)) / 60)}м — доотправка (попытка ${(Number(w.retryCount) || 0) + 1}/${STUCK_RETRY_MAX})`);
      executeWithdrawalSend(w.id, 'retry');
    }
  } catch (e) { console.error('[retry-payout] scan error:', e && e.message); }
  finally { _retryScanRunning = false; }
}
