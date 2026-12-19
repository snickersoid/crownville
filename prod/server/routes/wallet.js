import { Router } from 'express';
import fs from 'fs';
import db from '../db.js';
import { getGameWalletAddress, getWalletBalance, getExplorerBase } from '../wallet.js';
import { shouldAutoWithdraw, executeWithdrawalSend } from '../auto-payout.js';
import { assertNotDemo } from '../demo.js';
import { notifyPlayer } from '../notify.js';
import { xferSentMsg } from '../xfer-i18n.js';
import { claimCrownWallet } from '../economy-cap.js';
import { isServiceWallet, SERVICE_WALLET_MESSAGE } from '../service-wallets.js'; // SVCWALLET-1212
import { WITHDRAW_CROWN_ENABLED, WITHDRAW_CROWN_REFERRAL, crownPayoutRate, gramToCrown, startCrownRateSampler, crownWithdrawFor } from '../crown-payout.js';

startCrownRateSampler();

// Вывод в CROWN (Олег 06.10.2026): сколько жетонов уйдёт за sendAmount GRAM.
// null = выводим по-старому, в GRAM; { error } = курсу сейчас нельзя верить.
function crownQuote(withdrawType, sendAmount, telegramId) {
  if (!WITHDRAW_CROWN_ENABLED || !crownWithdrawFor(telegramId)) return null;
  if (withdrawType === 'referral' && !WITHDRAW_CROWN_REFERRAL) return null;
  const q = crownPayoutRate();
  if (!q) return { error: 'crown_rate_unavailable' };
  const crownAmount = gramToCrown(sendAmount, q.rate);
  if (!(crownAmount > 0)) return { error: 'crown_amount_too_small' };
  return { currency: 'crown', crownAmount, crownRate: +q.rate.toFixed(6) };
}

const router = Router();

const lastWithdrawTime = {};
const withdrawLocks = new Set();

function sanitizeAmount(raw) {
  const n = parseFloat(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.floor(n * 100) / 100;
}

// Выводимый на кошелёк (и переводимый) баланс = общий TON минус неснимаемый
// компенсационный пул (player.lockedTons, Olegka 2026-08-16). Пулом можно
// расплачиваться в игре, но НЕЛЬЗЯ выводить/переводить наружу.
function withdrawableTons(player) {
  const tons = Number(player?.tons) || 0;
  const locked = Number(player?.lockedTons) || 0;
  return Math.max(0, +(tons - Math.max(0, locked)).toFixed(6));
}

router.get('/address', (req, res) => {
  const addr = getGameWalletAddress();
  const network = process.env.TON_NETWORK || 'testnet';
  const explorer = getExplorerBase();
  res.json({ address: addr || null, network, explorer });
});

router.get('/balance', async (req, res) => {
  try {
    const bal = await getWalletBalance();
    res.json({ balance: bal });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch wallet balance' });
  }
});

router.get('/history', (req, res) => {
  const telegramId = req.telegramId;
  const player = db.getOrCreatePlayer(telegramId);

  // Само-лечение статуса вывода: если запись в walletHistory осталась 'pending',
  // а мастер-реестр (pendingWithdrawals) показывает 'completed' — вывод уже
  // оплачен ончейн (напр. досыл/сверка reconciled-onchain-already-paid не
  // синкала историю). Игрок видел «в ожидании» навсегда (через Олега: id
  // 5351850379, #3560, 2026-09-05). Подтягиваем completed на чтении и
  // персистим в тот же in-process db (без гонки с флашем).
  let wh = player.walletHistory || [];
  const hasPendingWd = wh.some((h) => h && h.type === 'withdraw' && h.status === 'pending' && h.withdrawalId != null);
  if (hasPendingWd) {
    const completedIds = new Set(
      (db.getAllWithdrawals() || []).filter((w) => w && w.status === 'completed').map((w) => w.id)
    );
    let changed = false;
    const synced = wh.map((h) => {
      if (h && h.type === 'withdraw' && h.status === 'pending' && h.withdrawalId != null
          && completedIds.has(h.withdrawalId)) {
        changed = true;
        return { ...h, status: 'completed' };
      }
      return h;
    });
    if (changed) { db.updatePlayer(telegramId, { walletHistory: synced }); wh = synced; }
  }

  const history = wh.slice().reverse();
  res.json({ history });
});

router.get('/finance-stats', (req, res) => {
  const telegramId = req.telegramId;
  const player = db.getOrCreatePlayer(telegramId);
  const wh = player.walletHistory || [];

  const deposits = wh.filter(h => h.type === 'deposit' && h.status === 'completed');
  const packPurchases = wh.filter(h => h.type === 'pack_purchase' && h.status === 'completed');
  const withdrawals = wh.filter(h => h.type === 'withdraw' && h.status === 'completed');
  const pendingWithdrawals = wh.filter(h => h.type === 'withdraw' && h.status === 'pending');
  const referralBonuses = wh.filter(h => h.type === 'referral_bonus');

  const totalDeposited = deposits.reduce((s, h) => s + (h.amount || 0), 0);
  const totalPacks = packPurchases.reduce((s, h) => s + (h.amount || 0), 0);
  const totalWithdrawn = withdrawals.reduce((s, h) => s + (h.amount || 0), 0);
  const totalPendingWithdraw = pendingWithdrawals.reduce((s, h) => s + (h.amount || 0), 0);
  const totalReferralBonus = referralBonuses.reduce((s, h) => s + (h.amount || 0), 0);

  // Все типы, которыми игрок ТРАТИТ TON внутри игры («прокачка за TON» и пр.).
  // Держим список в синхроне с реальными type в addSpendEntry (server/*.js):
  // раньше тут были несуществующие 'research_buy'/'research_boost'/'fortress_upgrade',
  // а фактически исследования пишутся типом 'research_start' и т.д. — из-за этого
  // прокачка за TON (исследования/бусты/лавка) НЕ попадала в «Потрачено в игре»
  // (жалоба @jeybo1 652614590, 2026-08-23). Валюта этих трат — TON; ресурсные
  // (bank_deposit/reinvest_burn) и доходные (deposit/withdraw/*_sell/*_receive/
  // referral_bonus/tournament_prize) типы сюда НЕ входят.
  const IN_GAME_SPEND_TYPES = new Set([
    'building_buy', 'building_upgrade',
    'research_start', 'research_slot',
    'hero_upgrade', 'hero_boost',
    'boost_upgrade', 'boost_training', 'boost_research', 'boost_repair', 'boost_hero', 'boost_fortress',
    'market_buy', 'item_market_buy', 'market_cancel_fee',
    'clan_create', 'clan_donate', 'clan_upgrade', 'clan_rename', 'clan_avatar',
    'name_change', 'avatar_change',
    'shop_buy', 'shop_pack', 'spin_pack', 'trader_buy', 'artifact_shop', 'pack_buy_ingame',
    'troop_exchange_unlock', 'troop_train', 'auto_train', 'hydra_mint', 'army_lend',
    'tournament_pack_ton', 'tournament_power_boost', 'vip_purchase',
    'repair', 'repair_boost', 'scout', 'scout_ticket', 'scouting_level',
    'fair_rolls', 'fair_roulette',
  ]);
  const inGameSpending = wh.filter(h =>
    IN_GAME_SPEND_TYPES.has(h.type) &&
    (h.currency === 'tons' || h.currency == null) &&
    h.status !== 'rejected' && h.status !== 'pending'
  );
  const totalSpentInGame = inGameSpending.reduce((s, h) => s + (h.amount || 0), 0);

  res.json({
    totalDeposited: +totalDeposited.toFixed(4),
    totalPacks: +totalPacks.toFixed(4),
    totalIn: +(totalDeposited + totalPacks + totalReferralBonus).toFixed(4),
    totalWithdrawn: +totalWithdrawn.toFixed(4),
    totalPendingWithdraw: +totalPendingWithdraw.toFixed(4),
    totalReferralBonus: +totalReferralBonus.toFixed(4),
    totalSpentInGame: +totalSpentInGame.toFixed(4),
    depositCount: deposits.length,
    packCount: packPurchases.length,
    withdrawCount: withdrawals.length,
    gameBalance: +(player.tons || 0).toFixed(4),
  });
});

const TON_ADDR_RE = /^(UQ|EQ|kQ|0Q)[A-Za-z0-9_-]{46}$/;

router.post('/save-address', (req, res) => {
  const telegramId = req.telegramId;
  const { address } = req.body;
  if (!address || typeof address !== 'string') return res.status(400).json({ error: 'Address required' });
  const trimmed = address.trim();
  if (!TON_ADDR_RE.test(trimmed)) {
    return res.status(400).json({ error: 'Invalid TON address format' });
  }
  if (isServiceWallet(trimmed)) { // SVCWALLET-1212: уже привязанное не трогаем, новое не принимаем
    console.log(`[wallet] служебный кошелёк отклонён: ${telegramId}`);
    return res.status(400).json({ error: SERVICE_WALLET_MESSAGE, code: 'service_wallet', message: SERVICE_WALLET_MESSAGE });
  }

  // Клиент сохраняет адрес при каждом открытии игры (TON Connect восстанавливает
  // сессию), поэтому перехват закреплений делаем ТОЛЬКО при реальной смене адреса.
  // Иначе у человека с двумя аккаунтами на одном кошельке предметы переезжали
  // туда, где он открыл игру последним, и на другом аккаунте отзывались.
  let prevAddr = '';
  try { prevAddr = String((db.getPlayer(telegramId) || {}).walletAddress || ''); } catch (_) {}
  db.updatePlayer(telegramId, { walletAddress: trimmed });
  // explicit=true шлёт клиент только после клика «Подключить кошелёк» (не при восстановлении сессии):
  // «работают на том аккаунте, где кошелёк подключили последним» — даже если адрес тот же, что и раньше.
  const explicit = req.body && req.body.explicit === true;
  if (prevAddr !== trimmed || explicit) {
    console.log(`[hydra-bind] ${telegramId} ${prevAddr !== trimmed ? 'кошелёк сменился' : 'явное подключение'}, забираем закрепления`);
    takeoverHydraOnBind(telegramId, trimmed).catch((e) => console.error('[hydra-bind]', e.message));
  }
  // Олег 28.09: растопка золота за CROWN — один кошелёк = один аккаунт одновременно.
  try { claimCrownWallet(telegramId, trimmed, prevAddr !== trimmed || explicit); } catch (e) { console.error('[crown-thaw] claim', e.message); }
  res.json({ ok: true });
});

async function takeoverHydraOnBind(telegramId, wallet) {
  // Тот же адрес MemberRewards, что использует сверка Гидры, из общего конфига.
  let mrUrl = 'https://nft.memberrewards.pro';
  try { mrUrl = (JSON.parse(fs.readFileSync('/app/server/data/hydra-mr.json', 'utf8')).url || mrUrl); } catch (_) {}
  mrUrl = mrUrl.replace(/\/$/, '');
  let holdings = [];
  try {
    const r = await fetch(`${mrUrl}/api/nft/hydra/holdings?owner=${encodeURIComponent(wallet)}`, { signal: AbortSignal.timeout(12000) });
    const d = await r.json();
    if (!d || !d.ok || !Array.isArray(d.holdings)) return;
    holdings = d.holdings;
  } catch (e) { return; }
  if (!holdings.length) return;

  const KEY = 'hydraIndexOwner';
  let map;
  try { map = db.getSetting(KEY); } catch (_) { return; }
  if (!map || typeof map !== 'object') map = {};
  let moved = 0; const prevOwners = new Set();
  for (const h of holdings) {
    const idx = Number(h.index);
    if (!Number.isFinite(idx)) continue;
    const cur = map[String(idx)];
    const curTid = (cur && typeof cur === 'object') ? String(cur.tid || '') : String(cur || '');
    if (curTid === String(telegramId)) continue;
    if (curTid) prevOwners.add(curTid);
    map[String(idx)] = { tid: String(telegramId), wallet: String(wallet) };
    moved++;
  }
  if (!moved) return;
  try { db.setSetting(KEY, map); } catch (e) { return; }
  console.log(`[hydra-bind] ${telegramId} подключил кошелёк, забрал индексов: ${moved}` + (prevOwners.size ? ` (у ${[...prevOwners].join(',')})` : ''));
  // Сразу переносим предметы: новому владельцу выдать, у прежних (тот же кошелёк) снять — не ждать их следующего входа.
  try {
    const { syncHydraHoldings } = await import('./hero.js');
    const np = db.getPlayer(telegramId); if (np) await syncHydraHoldings(np, telegramId);
    for (const t of prevOwners) { const pp = db.getPlayer(t); if (pp) await syncHydraHoldings(pp, t); }
  } catch (e) { console.error('[hydra-bind] sync after takeover:', e.message); }
}
export { takeoverHydraOnBind };

function getPlayerReferralWithdrawable(player) {
  const earned = player.referralTonEarned || 0;
  const alreadyWithdrawn = (player.walletHistory || [])
    .filter(h => h.withdrawType === 'referral' && (h.status === 'pending' || h.status === 'completed'))
    .reduce((s, h) => s + (h.amount || 0), 0);
  return Math.max(0, +(earned - alreadyWithdrawn).toFixed(4));
}

router.get('/referral-balance', (req, res) => {
  const player = db.getOrCreatePlayer(req.telegramId);
  const refAvailable = getPlayerReferralWithdrawable(player);
  const actualAvailable = Math.min(refAvailable, withdrawableTons(player));
  const settings = db.getReferralWithdrawalSettings();
  res.json({
    referralTonEarned: +(player.referralTonEarned || 0).toFixed(4),
    referralWithdrawable: +actualAvailable.toFixed(4),
    enabled: settings.enabled !== false,
    minWithdraw: settings.minWithdraw,
  });
});

// Сколько игрок получит на кошелёк (для окна вывода). Ничего не списывает.
router.get('/withdraw-quote', (req, res) => {
  const withdrawType = req.query.type === 'referral' ? 'referral' : 'player';
  const settings = withdrawType === 'referral' ? db.getReferralWithdrawalSettings() : db.getWithdrawalSettings();
  const amount = sanitizeAmount(req.query.amount);
  const sendAmount = amount ? +(amount - settings.gasFee).toFixed(4) : 0;
  const crown = sendAmount > 0 ? crownQuote(withdrawType, sendAmount, req.telegramId) : null;
  if (!crown) return res.json({ ok: true, currency: 'ton', amount: amount || 0, sendAmount: Math.max(0, sendAmount) });
  if (crown.error) return res.json({ ok: false, currency: 'crown', code: crown.error });
  res.json({ ok: true, currency: 'crown', amount, sendAmount, crownAmount: crown.crownAmount, crownRate: crown.crownRate });
});

router.post('/withdraw', async (req, res) => {
  const telegramId = req.telegramId;
  const withdrawType = req.body.type === 'referral' ? 'referral' : 'player';
  const settings = withdrawType === 'referral' ? db.getReferralWithdrawalSettings() : db.getWithdrawalSettings();

  if (settings.enabled === false) {
    return res.status(403).json({ error: withdrawType === 'referral' ? 'Referral withdrawals are temporarily disabled' : 'Withdrawals are temporarily disabled' });
  }

  const lockKey = `${telegramId}_${withdrawType}`;
  if (withdrawLocks.has(lockKey)) {
    return res.status(429).json({ error: 'Withdrawal already in progress' });
  }

  const amount = sanitizeAmount(req.body.amount);
  if (!amount) {
    return res.status(400).json({ error: 'Invalid amount' });
  }

  if (amount < settings.minWithdraw) {
    return res.status(400).json({ error: `Minimum withdrawal: ${settings.minWithdraw} GRAM` });
  }

  if (amount > settings.maxWithdraw) {
    return res.status(400).json({ error: `Maximum withdrawal: ${settings.maxWithdraw} GRAM` });
  }

  const player = db.getOrCreatePlayer(telegramId);
  if (assertNotDemo(player, res)) return;
  if (player.withdrawBlocked) {
    return res.status(403).json({ error: 'Withdrawals are blocked for your account. Contact support.' });
  }

  // Гейт: вывод доступен только тем, у кого Ратуша и Рынок прокачены до 5 ур. (Oleg 2026-08-22).
  {
    const WITHDRAW_MIN_BUILDING_LEVEL = 5;
    const buildings = db.getPlayerBuildings(telegramId) || [];
    const townhall = buildings.find((b) => b.type === 'townhall');
    const market = buildings.find((b) => b.type === 'market');
    const townhallLvl = townhall ? (townhall.level || 1) : 0;
    const marketLvl = market ? (market.level || 1) : 0;
    if (townhallLvl < WITHDRAW_MIN_BUILDING_LEVEL || marketLvl < WITHDRAW_MIN_BUILDING_LEVEL) {
      return res.status(403).json({
        error: `Для вывода нужны Ратуша и Рынок ${WITHDRAW_MIN_BUILDING_LEVEL} уровня (Ратуша: ${townhallLvl}, Рынок: ${marketLvl})`,
        code: 'withdraw_building_level',
      });
    }
  }
  if (!player.walletAddress || typeof player.walletAddress !== 'string') {
    return res.status(400).json({ error: 'Connect wallet first' });
  }

  const freshPlayer = db.getPlayer(telegramId);
  if (!freshPlayer) {
    return res.status(400).json({ error: 'Player not found' });
  }

  if ((freshPlayer.tons || 0) < 0) {
    const debt = Math.abs(freshPlayer.tons).toFixed(2);
    return res.status(403).json({ error: `Your balance is negative (−${debt} GRAM). Top up to cover the debt before withdrawing.` });
  }

  if (withdrawType === 'referral') {
    const available = getPlayerReferralWithdrawable(freshPlayer);
    if (amount > available) {
      return res.status(400).json({ error: `Referral balance: ${available} GRAM` });
    }
  }

  if (amount > withdrawableTons(freshPlayer)) {
    return res.status(400).json({ error: 'Insufficient balance' });
  }

  const now = Math.floor(Date.now() / 1000);
  const cooldownKey = `${telegramId}_${withdrawType}`;
  if (lastWithdrawTime[cooldownKey] && now - lastWithdrawTime[cooldownKey] < settings.cooldownSec) {
    const wait = settings.cooldownSec - (now - lastWithdrawTime[cooldownKey]);
    return res.status(429).json({ error: `Wait ${wait}s before next withdrawal` });
  }

  if (withdrawType === 'player') {
    if (settings.dailyLimitPerUser > 0) {
      const dailyWithdrawn = db.getPlayerDailyWithdrawn(telegramId);
      if (dailyWithdrawn + amount > settings.dailyLimitPerUser) {
        const remaining = Math.max(0, +(settings.dailyLimitPerUser - dailyWithdrawn).toFixed(2));
        return res.status(400).json({ error: `Daily limit ${settings.dailyLimitPerUser} GRAM. Remaining today: ${remaining} GRAM` });
      }
    }

    if (settings.requireMinDeposit > 0) {
      const totalDeposited = db.getPlayerTotalDeposited(telegramId);
      if (totalDeposited < settings.requireMinDeposit) {
        return res.status(400).json({ error: `Minimum deposit of ${settings.requireMinDeposit} GRAM required before withdrawal` });
      }
    }
  }

  const gasFee = settings.gasFee;
  const sendAmount = +(amount - gasFee).toFixed(4);
  if (sendAmount <= 0) {
    return res.status(400).json({ error: 'Amount too small after gas fee' });
  }

  // Курс фиксируем ДО списания: если ему нельзя верить, баланс не трогаем.
  const crown = crownQuote(withdrawType, sendAmount, telegramId);
  if (crown && crown.error) {
    return res.status(503).json({
      error: crown.error === 'crown_rate_unavailable'
        ? 'Курс CROWN обновляется, попробуйте через несколько минут'
        : 'Amount too small after conversion to CROWN',
      code: crown.error,
    });
  }

  withdrawLocks.add(lockKey);

  try {
    const lockedPlayer = db.getPlayer(telegramId);
    if (!lockedPlayer || amount > withdrawableTons(lockedPlayer)) {
      return res.status(400).json({ error: 'Insufficient balance' });
    }

    if (withdrawType === 'referral') {
      const available = getPlayerReferralWithdrawable(lockedPlayer);
      if (amount > available) {
        return res.status(400).json({ error: `Referral balance: ${available} GRAM` });
      }
    }

    const newTons = Math.max(0, +(lockedPlayer.tons - amount).toFixed(4));
    db.updatePlayer(telegramId, { tons: newTons });
    lastWithdrawTime[cooldownKey] = now;

    const historyBase = { type: 'withdraw', withdrawType, amount, sendAmount, gasFee, to: lockedPlayer.walletAddress, timestamp: now, ...(crown || {}) };

    const freeSpinTon = lockedPlayer.freeSpinTonWon || 0;
    const gameTon = lockedPlayer.gameTonWon || 0;
    const withdrawal = db.addPendingWithdrawal({
      telegramId, username: lockedPlayer.username, amount, sendAmount, gasFee,
      toAddress: lockedPlayer.walletAddress,
      withdrawType,
      ...(crown || {}),
      ...(freeSpinTon > 0 && { freeSpinTon: true, freeSpinTonAmount: freeSpinTon }),
      ...(gameTon > 0 && { gameTon: true, gameTonAmount: gameTon }),
    });
    const h = [...(lockedPlayer.walletHistory || []), { ...historyBase, status: 'pending', withdrawalId: withdrawal.id }];
    db.updatePlayer(telegramId, { walletHistory: h });

    const payInfo = crown ? { currency: 'crown', crownAmount: crown.crownAmount, crownRate: crown.crownRate } : { currency: 'ton' };
    if (shouldAutoWithdraw(withdrawal)) {
      console.log(`[auto-payout] Auto-approving withdrawal #${withdrawal.id}: ${sendAmount} TON${crown ? ` = ${crown.crownAmount} CROWN по курсу ${crown.crownRate}` : ''} to ${lockedPlayer.walletAddress} (${lockedPlayer.username || telegramId})`);
      executeWithdrawalSend(withdrawal.id, 'auto');
      res.json({ ok: true, status: 'auto_approved', message: 'Withdrawal approved and processing', ...payInfo });
    } else {
      res.json({ ok: true, status: 'pending', message: 'Withdrawal request submitted for admin approval', ...payInfo });
    }
  } finally {
    withdrawLocks.delete(lockKey);
  }
});


// ─── Внутренний перевод TON: Crownville → Basilisk (Oleg 2026-08-11) ───
// Комиссия XFER_FEE_PCT (1%), 1:1. Гейт XFER_ENABLED (по умолчанию выкл до продакшн-теста).
const XFER_ENABLED = process.env.XFER_ENABLED === 'true';
const XFER_FEE_PCT = Number(process.env.XFER_FEE_PCT || 0.01);
const XFER_MIN_TON = Number(process.env.XFER_MIN_TON || 0.1);
const XFER_MAX_TON = Number(process.env.XFER_MAX_TON || 500);
const XFER_TARGET_URL = (process.env.BASILISK_TRACK_URL || '').replace(/\/$/, '');
const XFER_SECRET = process.env.EVENT_BRIDGE_SECRET || process.env.EVENT_MINT_SECRET || '';
const XFER_OUT_KEY = 'xferTonOut'; // ledger исходящих: transferId -> запись
const xferLocks = new Set();

function xferSanitize(raw) {
  const n = parseFloat(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.floor(n * 10000) / 10000; // 4 знака
}
function xferQuote(amount) {
  const fee = +(amount * XFER_FEE_PCT).toFixed(6);
  const net = +(amount - fee).toFixed(6);
  return { amount, fee, net, feePct: XFER_FEE_PCT };
}
// Идемпотентный вызов кредита в Basilisk. Возвращает {ok} | {reject} | {indeterminate}.
async function xferRemoteCredit(telegramId, transferId, net, lang) {
  const url = `${XFER_TARGET_URL}/api/internal/xfer-credit`;
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 12000);
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Event-Secret': XFER_SECRET },
        body: JSON.stringify({ telegramId: String(telegramId), transferId, amount: net, lang }),
        signal: ctrl.signal,
      });
      clearTimeout(to);
      if (resp.status === 200) { const j = await resp.json().catch(() => ({})); return { ok: true, balance: j.balance }; }
      if (resp.status === 400 || resp.status === 404) { const j = await resp.json().catch(() => ({})); return { reject: true, error: j.error || `http_${resp.status}` }; }
      lastErr = `http_${resp.status}`; // 5xx/прочее — пробуем ещё
    } catch (e) { lastErr = e && e.message ? e.message : 'network_error'; }
    await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
  }
  return { indeterminate: true, error: lastErr };
}

router.get('/xfer/quote', (req, res) => {
  const amount = xferSanitize(req.query.amount);
  const player = db.getPlayer(req.telegramId) || {};
  res.json({
    enabled: XFER_ENABLED, target: 'basilisk', feePct: XFER_FEE_PCT,
    min: XFER_MIN_TON, max: XFER_MAX_TON, balance: withdrawableTons(player),
    quote: amount ? xferQuote(amount) : null,
  });
});

router.post('/xfer/send', async (req, res) => {
  const telegramId = req.telegramId;
  const xferLang = (req.telegramUser && req.telegramUser.language_code) || (db.getPlayer(telegramId) && db.getPlayer(telegramId).languageCode) || 'en';
  if (!XFER_ENABLED) return res.status(403).json({ error: 'Transfers are temporarily disabled' });
  if (!XFER_TARGET_URL || !XFER_SECRET) return res.status(503).json({ error: 'Transfer bridge not configured' });

  const amount = xferSanitize(req.body.amount);
  if (!amount) return res.status(400).json({ error: 'Invalid amount' });
  if (amount < XFER_MIN_TON) return res.status(400).json({ error: `Minimum transfer: ${XFER_MIN_TON} GRAM` });
  if (amount > XFER_MAX_TON) return res.status(400).json({ error: `Maximum transfer: ${XFER_MAX_TON} GRAM` });

  const lockKey = `xfer_${telegramId}`;
  if (xferLocks.has(lockKey)) return res.status(429).json({ error: 'Transfer already in progress' });

  const player = db.getOrCreatePlayer(telegramId);
  if (assertNotDemo(player, res)) return;
  if (player.withdrawBlocked) return res.status(403).json({ error: 'Transfers are blocked for your account' });

  xferLocks.add(lockKey);
  try {
    const locked = db.getPlayer(telegramId);
    if (!locked || withdrawableTons(locked) < amount) return res.status(400).json({ error: 'Insufficient balance' });

    // 2026-09-08: перевод в соседнюю игру не смотрел на «деньги дома» вообще,
    // и выигрыш у казино, которому закрыт вывод, уезжал в Basilisk и выводился
    // уже там. Ставим ровно ту же проверку, что и на вывод: пока свои депозиты
    // не покрывают выигранное у дома и полученное из клан-казны, канал закрыт.
    const houseMoneyTon = (locked.freeSpinTonWon || 0) + (locked.gameTonWon || 0)
      + (locked.clanTonIn || 0);
    if (houseMoneyTon > 0 && !locked.autoWithdrawTrusted) {
      const deposited = db.getPlayerNetDeposited(telegramId);
      if (deposited < houseMoneyTon) {
        console.log(`[xfer] blocked ${telegramId}: house money ${houseMoneyTon.toFixed(2)} > deposits ${deposited.toFixed(2)}`);
        return res.status(403).json({
          error: 'Часть баланса выиграна у игры и пока не покрыта вашими пополнениями. Такой перевод требует ручной проверки, напишите в поддержку.',
          code: 'HOUSE_MONEY_LOCK',
        });
      }
    }

    const { fee, net } = xferQuote(amount);
    if (!(net > 0)) return res.status(400).json({ error: 'Amount too small after fee' });

    const now = Math.floor(Date.now() / 1000);
    const transferId = `CB-${now}-${telegramId}-${Math.random().toString(36).slice(2, 8)}`;

    // 1) Атомарное списание ПЕРЕД удалённым кредитом.
    const newTons = +(locked.tons - amount).toFixed(6);
    db.updatePlayer(telegramId, { tons: newTons });

    // 2) Ledger: помечаем как sent (на случай падения между шагами).
    let out = db.getSetting(XFER_OUT_KEY); if (!out || typeof out !== 'object') out = {};
    out[transferId] = { telegramId: String(telegramId), amount, fee, net, dir: 'crown->basilisk', status: 'sent', at: now };
    db.setSetting(XFER_OUT_KEY, out);

    const hBase = { type: 'xfer_out', to: 'basilisk', amount, fee, net, transferId, timestamp: now };
    const pushHist = (status) => {
      const p = db.getPlayer(telegramId);
      const h = [...(p.walletHistory || []), { ...hBase, status }];
      db.updatePlayer(telegramId, { walletHistory: h });
    };

    // 3) Идемпотентный кредит в Basilisk.
    const r = await xferRemoteCredit(telegramId, transferId, net, xferLang);
    out = db.getSetting(XFER_OUT_KEY) || {};

    if (r.ok) {
      out[transferId] = { ...out[transferId], status: 'completed', remoteBalance: r.balance, doneAt: Math.floor(Date.now() / 1000) };
      db.setSetting(XFER_OUT_KEY, out);
      // Комиссия в казну (учёт).
      const feePool = +(((db.getSetting('xferFeeCollected') || 0)) + fee).toFixed(6);
      db.setSetting('xferFeeCollected', feePool);
      pushHist('completed');
      try { notifyPlayer(telegramId, xferSentMsg(xferLang, { amount, net, feePct: XFER_FEE_PCT, to: 'Basilisk' })); } catch (_) {}
      console.log(`[xfer-out] ${telegramId} -${amount} TON (fee ${fee}) -> Basilisk net ${net} transfer=${transferId}`);
      return res.json({ ok: true, status: 'completed', amount, fee, net, transferId, newBalance: newTons });
    }

    if (r.reject) {
      // Точный отказ (нет игрока в Basilisk / bad request) — безопасно рефандим.
      const p = db.getPlayer(telegramId);
      const refunded = +((p.tons || 0) + amount).toFixed(6);
      db.updatePlayer(telegramId, { tons: refunded });
      out[transferId] = { ...out[transferId], status: 'refunded', error: r.error, doneAt: Math.floor(Date.now() / 1000) };
      db.setSetting(XFER_OUT_KEY, out);
      pushHist('refunded');
      console.log(`[xfer-out] REFUND ${telegramId} +${amount} TON (reject: ${r.error}) transfer=${transferId}`);
      const msg = r.error === 'player_not_found' ? 'Recipient has no Basilisk account yet' : 'Transfer rejected, funds returned';
      return res.status(400).json({ error: msg, refunded: true });
    }

    // Неопределённость (сеть/таймаут/5xx): кредит МОГ пройти — НЕ рефандим, оставляем pending.
    out[transferId] = { ...out[transferId], status: 'pending', error: r.error };
    db.setSetting(XFER_OUT_KEY, out);
    pushHist('pending');
    console.log(`[xfer-out] PENDING ${telegramId} ${amount} TON (indeterminate: ${r.error}) transfer=${transferId}`);
    return res.status(202).json({ ok: false, status: 'pending', message: 'Transfer is processing and will settle shortly', transferId });
  } finally {
    xferLocks.delete(lockKey);
  }
});

export default router;
