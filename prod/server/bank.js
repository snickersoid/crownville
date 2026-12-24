import { faucetOpen } from './faucets.js'; // РАЗДАЧИ-1212
import db from './db.js';
import crypto from 'crypto';
import { addSpendEntry } from './wallet-history.js';
import { isWinter, winterProductionMult, isWarm } from './winter.js';
import { seasonBankRateMult } from './season.js';

const BANK_RATES = {
  // Olegka 2026-08-09: GRAM (tons) profitability cut ×3 (0.001/0.002/0.005 → ÷3).
  // Olegka 2026-08-20: срезаем ВСЕ депозитные проценты ×2 (дефляция эмиссии).
  // Olegka 2026-08-25: понижаем ВСЕ депозитные проценты ещё ×2 (−50% на все вклады).
  // 7-дн. был 0.5%/сут → стал 0.25%/сут и т.д. Демередж-налог удалён полностью.
  // Olegka 2026-08-27: срезаем ВСЕ депозитные проценты ещё ×2 (−50% на все вклады).
  // 7-дн. был 0.25%/сут → стал 0.125%/сут и т.д.
  // ─── Olegka 2026-08-30: РАЗВОРОТ. Голд теперь ДЕФИЦИТЕН (не инфляция) — банк
  // должен «сосать» дампы и оживить АММ через carry. Поднимаем депозиты ×3.2
  // (7-дн. 0.125%/сут → 0.4%/сут) и одновременно роняем кредит банка 2%→0.5%/сут
  // (см. credit.js BANK_RATE_PER_DAY), сжимая спред депозит↔кредит до ~0.1%.
  // Существующие вклады пересчитаны ×3.2 миграцией _migrateBankRatesRaise20260830.
  // ─── Olegka 2026-09-16: срезаем ВСЕ депозитные проценты ×2 (и ресурсы, и TON).
  // «0.3%/сут — огромный процент, режем минимум вдвое». 7-дн. 0.4%/сут → 0.2%/сут,
  // 3-дн. 0.2% → 0.1%, 1-дн. 0.12% → 0.06%; TON аналогично ÷2. Ставка фиксируется
  // при открытии вклада → старые вклады доживут по своей ставке, авто-реинвест при
  // продлении подхватит новую (см. accrueInterest → curRate).
  // ─── BANKGOLD-1412 (Олег 14.12.2026): золото снова принимаем во вклады, ставка ресурсов ÷3 к дорелизной,
  // GRAM ÷2. Открытые вклады доживают срок по своей ставке, при авто-реинвесте берут новую.
  1: { resources: 0.0006 / 3, tons: 0.0000334 },
  3: { resources: 0.001 / 3, tons: 0.0000666 },
  7: { resources: 0.002 / 3, tons: 0.0001666 },
};

// ─── Банковский штат (Olegka 2026-08-21) ───────────────────────────────────
// Банк не работает без сотрудников. Игроку нужно назначить по 30 «свободных»
// жителей (idle workers) в каждый из трёх отделов: Кредитный, Депозитный, Бинарку.
// Пока хотя бы в одном отделе < 30 — банк ЗАКРЫТ (депозиты/кредиты/бинарка недоступны).
export const BANK_DEPTS = ['deposit', 'credit', 'binary'];
export const BANK_STAFF_PER_DEPT = 30;

// Нормализованный штат банка игрока: { deposit, credit, binary } (число ≥ 0).
export function getBankStaff(player) {
  const raw = (player && player.bankStaff) || {};
  const out = {};
  for (const d of BANK_DEPTS) out[d] = Math.max(0, Math.floor(Number(raw[d]) || 0));
  return out;
}

// Сколько всего жителей числится в банке (все три отдела).
export function getBankStaffTotal(player) {
  const s = getBankStaff(player);
  return BANK_DEPTS.reduce((sum, d) => sum + (s[d] || 0), 0);
}

// Банк открыт, только если КАЖДЫЙ отдел укомплектован (≥ 30).
export function isBankStaffed(player) {
  const s = getBankStaff(player);
  return BANK_DEPTS.every((d) => (s[d] || 0) >= BANK_STAFF_PER_DEPT);
}

// ─── Тиры отделов (Olegka 2026-08-21 v2) ─────────────────────────────────────
// Функции отдела открываются постепенно по числу назначенных жителей:
//   10 → тир 1, 20 → тир 2, 30 → тир 3 (максимум).
// Депозитный отдел: 10 — еда/дерево/руда, 20 — +золото, 30 — +TON.
// Кредитный отдел:  10 — кредит у банка, 20 — +кредит у людей, 30 — +давать в кредит.
// Бинарка:          10 — только пара GOLD/TON, 20 — все пары, 30 — +история ставок.
export const BANK_TIER_THRESHOLDS = [10, 20, 30];
export function getDeptTier(player, dept) {
  const n = getBankStaff(player)[dept] || 0;
  if (n >= 30) return 3;
  if (n >= 20) return 2;
  if (n >= 10) return 1;
  return 0;
}
export function getBankTiers(player) {
  return {
    deposit: getDeptTier(player, 'deposit'),
    credit: getDeptTier(player, 'credit'),
    binary: getDeptTier(player, 'binary'),
  };
}
// Ресурсы, доступные для вклада по тиру депозитного отдела.
export const DEPOSIT_RES_BY_TIER = {
  0: [],
  1: ['food', 'wood', 'ore'],
  2: ['food', 'wood', 'ore', 'gold'],
  3: ['food', 'wood', 'ore', 'gold', 'tons'],
};
export function depositAllowedResources(player) {
  return DEPOSIT_RES_BY_TIER[getDeptTier(player, 'deposit')] || [];
}

const VALID_TERMS = [1, 3, 7];
// Owner 2026-08-06: non-spendable floor — gold/food/wood/ore can't be taken below
// 50k by bank/clan/market/roulette actions. Exported for reuse in other routes.
// Oleg 2026-08-14: floor removed (0) — now there's a separate PvP loot vault, so
// players may spend any resource down to 0 (bank/market/roulette/top-up).
// Olegka 2026-08-18 (v2): floor убран (0). Владелец: обычный баланс тоже можно
// сливать под ноль — от грабежа теперь защищает Склад грабежа, поэтому держать
// неснижаемый остаток на депозитах больше не нужно. Проверки ниже остаются, но
// с порогом 0 никогда не срабатывают (баланс-amount ≥ 0 всегда).
export const MIN_RESOURCE_BALANCE = 0;
// Olegka 2026-08-10: enabling auto-reinvest costs 1% of the deposit principal,
// paid from the player's balance in the deposit's own resource (a gold/res sink).
export const REINVEST_FEE_PCT = 0.01;
// Owner 2026-08-04/05: 10 active deposit slots.
export const MAX_DEPOSITS = 10;
const RESOURCE_TYPES = ['gold', 'food', 'wood', 'ore', 'tons'];

// Компенсационная бронь (player.lockedTons, Olegka 2026-08-16): её МОЖНО тратить
// в игре, но НЕЛЬЗЯ прятать в банковский вклад — депозит возвращается ВЫВОДИМЫМ
// TON + процент, т.е. это обход брони (как рынок/xfer, где бронь уже закрыта).
// В банк принимаем только не-бронированные TON.
function spendableTons(player) {
  const t = Number(player?.tons) || 0;
  const locked = Math.max(0, Number(player?.lockedTons) || 0);
  return Math.max(0, +(t - locked).toFixed(6));
}

// BANKGOLD-1412: проценты по золоту — свой ключ bank_gold_interest, еда/дерево/руда — прежний bank_interest (закрыт).
// BANKRES-2412 (Олег 24.12.2026): проценты по еде/дереву/руде снова включены по той же сниженной ставке, что у золота
// (BANK_RATES.resources, ÷3 к дорелизной). Откат: RES_INTEREST_ON = false.
const RES_INTEREST_ON = true;
function interestOpen(resource) {
  if (resource === 'tons') return true;
  if (resource === 'gold') return faucetOpen('bank_gold_interest');
  return RES_INTEREST_ON || faucetOpen('bank_interest');
}
const pctStr = (x) => `${+(x * 100).toFixed(4)}%`;   // ставки мелкие: 0.0333%, а не 0.0%

export function getBankRates() {
  // 🌱 Весенний банковский кризис (Олег 2026-08-24): после зимы приток иссяк,
  // банк режет ставку по депозитам — весна ×0.5 (−50%), лето ×0.75 (−25%),
  // осень/норма ×1 (как сейчас). Показываем РЕАЛЬНУЮ (сезонную) ставку, чтобы
  // цифры в UI совпадали с тем, что фактически капает (см. accrueInterest).
  const sMult = seasonBankRateMult();
  return VALID_TERMS.map(t => ({
    termDays: t,
    goldRate: interestOpen('gold') ? +(BANK_RATES[t].resources * sMult).toFixed(8) : 0,
    goldPctDaily: pctStr(interestOpen('gold') ? BANK_RATES[t].resources * sMult : 0),
    resourceRate: interestOpen('food') ? +(BANK_RATES[t].resources * sMult).toFixed(6) : 0,
    tonRate: +(BANK_RATES[t].tons * sMult).toFixed(8),
    resourcePctDaily: pctStr(interestOpen('food') ? BANK_RATES[t].resources * sMult : 0),
    tonPctDaily: pctStr(BANK_RATES[t].tons * sMult),
    seasonRateMult: sMult,
  }));
}

export function createDeposit(player, resource, amount, termDays) {
  // BANKGOLD-1412: золото на руках (добыто после 12.12) можно класть во вклад; старое заперто в копилке на землю.
  if (!Number.isFinite(amount)) return { error: 'Amount must be > 0' };
  if (resource === 'gold') amount = Math.floor(amount);
  if (!RESOURCE_TYPES.includes(resource)) return { error: 'Invalid resource type' };
  if (!VALID_TERMS.includes(termDays)) return { error: 'Invalid deposit term' };
  if (amount <= 0) return { error: 'Amount must be > 0' };

  // Гейт по штату депозитного отдела (Olegka 2026-08-21): 10 — еда/дерево/руда,
  // 20 — +золото, 30 — +TON. Отдел без сотрудников (тир 0) вкладов не принимает.
  const allowed = depositAllowedResources(player);
  if (!allowed.includes(resource)) {
    const tier = getDeptTier(player, 'deposit');
    const message = tier === 0
      ? 'Депозитный отдел закрыт. Назначьте в него минимум 10 жителей.'
      : resource === 'gold'
        ? 'Вклады в золоте открываются при 20 сотрудниках депозитного отдела.'
        : resource === 'tons'
          ? 'Вклады в GRAM открываются при 30 сотрудниках депозитного отдела.'
          : 'Этот ресурс сейчас недоступен для вклада.';
    return { error: 'dept_locked', code: 'dept_locked', message };
  }

  const deposits = player.bankDeposits || [];
  if (deposits.filter((d) => !d.locked).length >= MAX_DEPOSITS) return { error: `Maximum ${MAX_DEPOSITS} active deposits` };

  const isTon = resource === 'tons';
  if (isTon) {
    if (spendableTons(player) < amount) {
      return { error: 'Not enough GRAM', need: amount, have: spendableTons(player), code: 'locked_ton', message: 'Бонусные (компенсационные) GRAM нельзя класть в банк' };
    }
  } else {
    if ((player.resources?.[resource] || 0) < amount) {
      return { error: `Not enough ${resource}`, need: amount, have: player.resources?.[resource] || 0 };
    }
    if (((player.resources?.[resource] || 0) - amount) < MIN_RESOURCE_BALANCE) {
      return { error: 'min_balance', message: `Нельзя опускать ${resource} ниже ${MIN_RESOURCE_BALANCE.toLocaleString('ru-RU')}`, floor: MIN_RESOURCE_BALANCE };
    }
  }

  const now = Math.floor(Date.now() / 1000);
  const rate = isTon ? BANK_RATES[termDays].tons : BANK_RATES[termDays].resources;

  const deposit = {
    id: crypto.randomBytes(6).toString('hex'),
    resource,
    amount: +amount.toFixed(2),
    termDays,
    rate,
    startedAt: now,
    maturesAt: now + termDays * 86400,
    interest: 0,
    lastAccrualAt: now,
    reinvest: false, // Olegka 2026-08-10: auto-reinvest is a paid opt-in (1% fee), off by default
    // Olegka 2026-08-10 (v2): the reinvest fee is now charged FROM the deposit body
    // (тело вклада), not the player's balance. reinvestFeeBase = the portion of the
    // principal that hasn't yet paid the reinvest fee. On a fresh deposit that's the
    // whole amount; enabling reinvest charges 1% of this base and zeroes it. A top-up
    // turns reinvest OFF and adds the top-up to this base, so re-enabling costs 1% of
    // the top-up only (уже оплаченное тело второй раз не облагается).
    reinvestFeeBase: +amount.toFixed(2),
  };

  const updates = {};
  if (isTon) {
    updates.tons = Math.max(0, +((player.tons || 0) - amount).toFixed(2));
    player.tons = updates.tons;
    updates.walletHistory = addSpendEntry(player, { type: 'bank_deposit', amount, note: `${termDays}d deposit` });
  } else {
    const res = { ...player.resources };
    res[resource] = +((res[resource] || 0) - amount).toFixed(1);
    updates.resources = res;
    player.resources = res;
    // Ledger resource deposits too (was TON-only). A gold-deposit dispute
    // (Lidiya 2026-08-10) was unverifiable because gold/food/wood/ore deposit
    // moves left no walletHistory trail. bank_deposit is in SKIP_REFERRAL_TYPES,
    // so this won't mint phantom referral TON.
    updates.walletHistory = addSpendEntry(player, { type: 'bank_deposit', amount, note: `${termDays}d deposit (${resource})`, currency: resource });
    player.walletHistory = updates.walletHistory;
  }

  deposits.push(deposit);
  updates.bankDeposits = deposits;
  player.bankDeposits = deposits;

  return { success: true, deposit, updates };
}

// Add more of the SAME resource to an existing deposit (owner 2026-08-05).
// Interest already accrued stays; future compound interest grows on the bigger base.
export function topUpDeposit(player, depositId, amount) {
  { const d0 = (player.bankDeposits || []).find(d => d.id === depositId); if (d0 && d0.locked) return { error: 'Use land savings' }; }
  const deposits = player.bankDeposits || [];
  const dep = deposits.find(d => d.id === depositId);
  if (!dep) return { error: 'Deposit not found' };
  amount = +amount;
  if (dep.resource === 'gold') amount = Math.floor(amount);
  if (!(amount > 0)) return { error: 'Amount must be > 0' };

  // Пополнять можно только тем ресурсом, что открыт по текущему штату отдела.
  if (!depositAllowedResources(player).includes(dep.resource)) {
    return { error: 'dept_locked', code: 'dept_locked', message: 'Этот ресурс сейчас недоступен для пополнения вклада — не хватает сотрудников депозитного отдела.' };
  }

  // Settle interest on the OLD base before enlarging the principal.
  accrueInterest(player);

  const isTon = dep.resource === 'tons';
  const updates = {};
  if (isTon) {
    if (spendableTons(player) < amount) {
      return { error: 'Not enough GRAM', need: amount, have: spendableTons(player), code: 'locked_ton', message: 'Бонусные (компенсационные) GRAM нельзя класть в банк' };
    }
    updates.tons = Math.max(0, +((player.tons || 0) - amount).toFixed(2));
    player.tons = updates.tons;
    updates.walletHistory = addSpendEntry(player, { type: 'bank_deposit', amount, note: `пополнение вклада ${dep.termDays}d` });
  } else {
    if ((player.resources?.[dep.resource] || 0) < amount) {
      return { error: `Not enough ${dep.resource}`, need: amount, have: player.resources?.[dep.resource] || 0 };
    }
    // Owner/Olegka 2026-08-07: top-up must respect the same non-spendable floor as
    // createDeposit — a top-up can't take gold/food/wood/ore below 50k (players were
    // able to zero their balance via "докинуть в депозит"; the floor was only on
    // createDeposit, missing here).
    if (((player.resources?.[dep.resource] || 0) - amount) < MIN_RESOURCE_BALANCE) {
      return { error: 'min_balance', message: `Нельзя опускать ${dep.resource} ниже ${MIN_RESOURCE_BALANCE.toLocaleString('ru-RU')} — на балансе должно оставаться не менее ${MIN_RESOURCE_BALANCE.toLocaleString('ru-RU')}`, floor: MIN_RESOURCE_BALANCE };
    }
    const res = { ...player.resources };
    res[dep.resource] = +((res[dep.resource] || 0) - amount).toFixed(1);
    updates.resources = res;
    player.resources = res;
    // Ledger resource top-ups too (was TON-only) for traceability.
    updates.walletHistory = addSpendEntry(player, { type: 'bank_deposit', amount, note: `пополнение вклада ${dep.termDays}d (${dep.resource})`, currency: dep.resource });
    player.walletHistory = updates.walletHistory;
  }

  dep.amount = +(dep.amount + amount).toFixed(2);
  // Olegka 2026-08-10 (v2): each top-up turns auto-reinvest OFF (плашка выключается)
  // and marks the added amount as fee-unpaid, so re-enabling costs 1% of this top-up
  // (charged from the deposit body). Any previously-unpaid base carries over.
  dep.reinvestFeeBase = +(((dep.reinvestFeeBase || 0)) + amount).toFixed(2);
  dep.reinvest = false;
  updates.bankDeposits = deposits;
  player.bankDeposits = deposits;
  return { success: true, deposit: dep, updates, reinvestDisabled: true };
}

// Toggle reinvest (compound interest) on a deposit (owner 2026-08-05).
// Olegka 2026-08-10 (v2): turning auto-reinvest ON costs 1% — charged DIRECTLY from
// the deposit body (тело вклада), not the player's balance. The fee base is
// dep.reinvestFeeBase (the not-yet-charged portion of the principal): the full
// principal on first enable, or just the last top-up if reinvest was re-enabled
// after a top-up. Turning OFF is free. It's a pure sink: the 1% leaves the deposit
// (and the game) entirely.
export function setDepositReinvest(player, depositId, enabled) {
  { const d0 = (player.bankDeposits || []).find(d => d.id === depositId); if (d0 && d0.locked) return { error: 'Land savings: no reinvest' }; }
  const deposits = player.bankDeposits || [];
  const dep = deposits.find(d => d.id === depositId);
  if (!dep) return { error: 'Deposit not found' };
  accrueInterest(player); // settle interest under the current mode before switching

  enabled = !!enabled;
  const updates = {};
  let fee = 0;

  // Charge the fee only on an OFF→ON transition (idempotent re-enable is free).
  if (enabled && dep.reinvest === false) {
    const isTon = dep.resource === 'tons';
    // Legacy deposits (created before reinvestFeeBase existed) fall back to the full
    // principal, so their first enable still costs 1% of the whole body.
    const feeBase = (dep.reinvestFeeBase != null) ? dep.reinvestFeeBase : dep.amount;
    fee = +(feeBase * REINVEST_FEE_PCT).toFixed(isTon ? 4 : 1);
    // Fee comes out of the body; never let it exceed the principal.
    if (fee > dep.amount) fee = +dep.amount.toFixed(isTon ? 4 : 1);
    if (fee > 0) {
      dep.amount = +(dep.amount - fee).toFixed(isTon ? 4 : 1);
      // Record the burn for traceability. Plain push (NOT addSpendEntry): the fee is
      // taken from the deposit body, not the player's balance/TON, so it must not run
      // the referral onSpend callback (would mint phantom referral TON — 2026-05-14).
      updates.walletHistory = [
        ...(player.walletHistory || []),
        { type: 'bank_reinvest_fee', amount: fee, note: `авто-реинвест ${dep.termDays}d (${dep.resource}) — 1% с тела вклада`, currency: dep.resource, timestamp: Math.floor(Date.now() / 1000), status: 'completed' },
      ];
      player.walletHistory = updates.walletHistory;
    }
    dep.reinvestFeeBase = 0; // this body is now paid up
  }

  dep.reinvest = enabled;
  updates.bankDeposits = deposits;
  player.bankDeposits = deposits;
  return { success: true, deposit: dep, updates, fee };
}

export function withdrawDeposit(player, depositId) {
  const deposits = player.bankDeposits || [];
  const idx = deposits.findIndex(d => d.id === depositId);
  if (idx === -1) return { error: 'Deposit not found' };

  const deposit = deposits[idx];
  if (deposit.locked) return { error: 'Land savings cannot be withdrawn', locked: true };   // копилка на землю
  const now = Math.floor(Date.now() / 1000);
  const isMature = now >= deposit.maturesAt;
  const isTon = deposit.resource === 'tons';

  const returnAmount = deposit.amount;
  const interestAmount = isMature ? +deposit.interest.toFixed(2) : 0;
  const total = +(returnAmount + interestAmount).toFixed(2);

  const updates = {};
  if (isTon) {
    updates.tons = +((player.tons || 0) + total).toFixed(2);
    player.tons = updates.tons;
    // Re-lock escaped compensation TON on return (Olegka 2026-08-16): if this
    // player carries a pending re-lock (компенсационная бронь, утёкшая в банк ДО
    // добавления гейта на вклад), re-designate up to the returned PRINCIPAL as
    // non-withdrawable lockedTons по мере возврата в spendable-баланс. Проценты
    // (мелочь) не запираем. lockedTons ≤ tons держит кламп в db.updatePlayer.
    const pending = Math.max(0, Number(player.lockedTonsPending) || 0);
    if (pending > 0) {
      const relock = Math.min(pending, returnAmount);
      updates.lockedTons = +(((Number(player.lockedTons) || 0) + relock)).toFixed(6);
      updates.lockedTonsPending = +((pending - relock)).toFixed(6);
      player.lockedTons = updates.lockedTons;
      player.lockedTonsPending = updates.lockedTonsPending;
    }
    updates.walletHistory = [
      ...(player.walletHistory || []),
      { type: 'bank_withdraw', amount: total, note: `${deposit.termDays}d ${isMature ? 'matured' : 'early'} (+${interestAmount.toFixed(2)} interest)`, timestamp: Math.floor(Date.now() / 1000), status: 'completed' },
    ];
  } else {
    const res = { ...player.resources };
    res[deposit.resource] = +((res[deposit.resource] || 0) + total).toFixed(1);
    updates.resources = res;
    player.resources = res;
    // Push directly (NOT addSpendEntry): a resource bank_withdraw amount is in
    // gold/food/wood/ore, not TON — routing it through the referral onSpend
    // callback would mint phantom referral TON (2026-05-14 incident). Ledger it
    // so accidental/early resource withdrawals (Lidiya 6M) are traceable.
    updates.walletHistory = [
      ...(player.walletHistory || []),
      { type: 'bank_withdraw', amount: total, note: `${deposit.termDays}d ${deposit.resource} ${isMature ? 'matured' : 'early'} (+${interestAmount} interest)`, currency: deposit.resource, timestamp: Math.floor(Date.now() / 1000), status: 'completed' },
    ];
    player.walletHistory = updates.walletHistory;
  }

  deposits.splice(idx, 1);
  updates.bankDeposits = deposits;
  player.bankDeposits = deposits;

  return { success: true, returned: total, interest: interestAmount, early: !isMature, updates };
}

export function accrueInterest(player, buildingsOverride = null) {
  const deposits = player.bankDeposits;
  if (!deposits || deposits.length === 0) return false;

  const now = Math.floor(Date.now() / 1000);
  let changed = false;

  // ❄️ Зима (задача Олега 2026-08-17): банковские проценты капают только за
  // «тёплое» (оплаченное яйцами Василиска) время — ровно как добыча из пула.
  // Замороженную (холодную) долю окна начисления не платим. За пределами зимы
  // и у «тёплых» королевств множитель = 1, поведение прежнее.
  const winterOn = isWinter(now * 1000);
  const wBuildings = winterOn
    ? (buildingsOverride || db.getPlayerBuildings(player.id || player.telegramId))
    : null;
  const warmMult = (fromSec, toSec) =>
    winterOn ? winterProductionMult(player, wBuildings, fromSec, toSec) : 1;

  // 🌱 Весенний банковский кризис (Олег 2026-08-24): вне зимы ставка режется по
  // сезону — весна ×0.5, лето ×0.75, осень/норма ×1. Зимой seasonBankRateMult=1
  // (заморозку держит warmMult) — не задваиваем. Тики частые → берём множитель
  // на «сейчас» (окна начисления короткие, погрешность на стыке сезонов мала).
  const seasonMult = seasonBankRateMult(now * 1000);

  // ❄️ Зима (Олег 2026-08-17): пока королевство «холодное» (очаг не оплачен) —
  // проценты НЕ капают ВООБЩЕ. Продвигаем часы начисления к «сейчас» (но не
  // дальше срока), чтобы после оттепели не выплатить проценты задним числом за
  // замороженный период. Раньше замораживали лишь долю окна — до-зимний «хвост»
  // размывал заморозку и банк продолжал платить (жалоба владельца).
  if (winterOn && !isWarm(player, wBuildings, now * 1000)) {
    for (const dep of deposits) {
      if (dep.locked) continue;
      const cap = Math.min(now, dep.maturesAt);
      if ((Number(dep.lastAccrualAt) || 0) < cap) { dep.lastAccrualAt = cap; changed = true; }
    }
    if (changed) db.updatePlayer(player.id || player.telegramId, { bankDeposits: deposits });
    return changed;
  }

  for (const dep of deposits) {
    if (dep.locked) continue;   // копилка на землю — без процентов
    const isReinvest = dep.reinvest !== false; // default ON (compound + auto-renew)
    // РАЗДАЧИ-1212: проценты на ресурсы закрыты (часы начисления идут, задним числом не выплатим).
    const rateMult = interestOpen(dep.resource) ? seasonMult : 0;
    let guard = 0;
    // Accrue in term-slices. Банана Вод/owner 2026-08-07: when reinvest is ON and
    // the term MATURES, roll over — fold accrued interest into the principal and
    // open a fresh term, so the next period earns on the bigger sum (before this
    // fix accrual stopped dead at maturity → "5М как лежало, так и лежит").
    // reinvest OFF keeps simple interest that stops at maturity (withdrawable).
    while (guard++ < 4000) {
      // ── TERM MATURED ──────────────────────────────────────────────────────
      // Olegka 2026-08-13: when the term is over, the accrued interest must fold
      // into the deposit body and (reinvest ON) a fresh term opens on the bigger
      // sum. The old rollover required lastAccrualAt to reach maturesAt, but the
      // <1h "accrue later" guard below always left a sub-hour remainder → the
      // deposit got stuck on "Готово" with interest that never moved into the
      // body. Now we settle that final remainder here WITHOUT the 1h guard so the
      // rollover always fires exactly at maturity.
      if (now >= dep.maturesAt) {
        if (dep.lastAccrualAt < dep.maturesAt) {             // settle interest up to maturity
          const days = (dep.maturesAt - dep.lastAccrualAt) / 86400;
          const base = isReinvest ? (dep.amount + (dep.interest || 0)) : dep.amount;
          const earned = +(base * dep.rate * days * warmMult(dep.lastAccrualAt, dep.maturesAt) * rateMult).toFixed(4);
          if (earned > 0) dep.interest = +(dep.interest + earned).toFixed(4);
          dep.lastAccrualAt = dep.maturesAt;
          changed = true;
        }
        if (!isReinvest) break;                              // simple interest: stop at maturity (withdrawable)
        // reinvest ON: проценты → тело вклада, следующий период капает на новое тело
        if ((dep.interest || 0) > 0) { dep.amount = +(dep.amount + dep.interest).toFixed(4); dep.interest = 0; }
        dep.maturesAt += dep.termDays * 86400;               // renew term
        // Olegka 2026-08-16: ставка фиксируется при открытии вклада, но при
        // АВТО-РЕИНВЕСТЕ (продлении срока) вклад пересчитывается по ТЕКУЩЕЙ ставке.
        // Старые 7-дневные вклады на 0.5%/сут (открыты до урезания ×3 от 09.08) с
        // этого продления идут уже по актуальной BANK_RATES.
        {
          const curRate = dep.resource === 'tons'
            ? BANK_RATES[dep.termDays]?.tons
            : BANK_RATES[dep.termDays]?.resources;
          if (curRate != null && dep.rate !== curRate) dep.rate = curRate;
        }
        changed = true;
        continue;                                            // re-evaluate against the new term
      }
      // ── STILL RUNNING ─────────────────────────────────────────────────────
      const elapsed = now - dep.lastAccrualAt;
      if (elapsed < 3600) break;                             // <1h — accrue on a later tick
      const days = elapsed / 86400;
      // Compound (reinvest ON) grows on principal+accrued; simple grows on principal.
      const base = isReinvest ? (dep.amount + (dep.interest || 0)) : dep.amount;
      const earned = +(base * dep.rate * days * warmMult(dep.lastAccrualAt, now) * rateMult).toFixed(4);
      if (earned > 0 || rateMult === 0) {
        dep.interest = +(dep.interest + earned).toFixed(4);
        dep.lastAccrualAt = now;
        changed = true;
      }
      break;                                                 // caught up to the present
    }
  }

  if (changed) {
    db.updatePlayer(player.id || player.telegramId, { bankDeposits: deposits });
  }
  return changed;
}

export function tickBankInterest() {
  const players = db.getAllPlayers ? db.getAllPlayers() : [];
  let count = 0;
  // ❄️ Зимой начисление проверяет «тепло» очага → нужны здания игрока. Строим
  // карту зданий по владельцу ОДИН раз за тик (getPlayerBuildings сканирует все
  // здания — на сотнях вкладчиков это был бы полный скан ×N, см. scout-perf-fix).
  let bldByOwner = null;
  if (isWinter() && db.getAllBuildings) {
    bldByOwner = new Map();
    for (const b of db.getAllBuildings()) {
      let arr = bldByOwner.get(b.playerId);
      if (!arr) { arr = []; bldByOwner.set(b.playerId, arr); }
      arr.push(b);
    }
  }
  for (const player of players) {
    if (player.bankDeposits && player.bankDeposits.length > 0) {
      const bld = bldByOwner ? (bldByOwner.get(player.id || player.telegramId) || []) : null;
      if (accrueInterest(player, bld)) count++;
    }
  }
  return count;
}

// ── Демередж (Olegka 2026-08-20 → 2026-08-25) ────────────────────────────────
// Olegka 2026-08-25: ДЕМЕРЕДЖ ПОЛНОСТЬЮ ОТМЕНЁН. Механизм «золото >100M тает
// 0.4%/сутки» изжил себя — вместо дефляционного налога на китов будем продавать
// им плюшки. tickDemurrage оставлен как no-op, чтобы не трогать импорт в index.js;
// золото у игроков больше НЕ списывается. Логику налога (порог/ставка/списание с
// рук и вкладов) удалили целиком.
export function tickDemurrage() {
  return 0;
}

// ─── Копилка на землю (Олег 11.12.2026) ───
// Один вклад на игрока: { id:'land', resource:'gold', locked:'land', amount }. Без процентов и срока.
// Снять нельзя; тратится только на владение/замок Новых Земель через мост (internal-cs source:'land').
export const LAND_SAVINGS_ID = 'land';
export function landSavingsOf(player) {
  const d = (player.bankDeposits || []).find((x) => x && x.locked);
  return d ? Math.floor(Number(d.amount) || 0) : 0;
}
export function addToLandSavings(player, amount) {
  amount = Math.floor(Number(amount) || 0);
  if (!(amount > 0)) return { error: 'Amount must be > 0' };
  const gold = Math.floor(Number(player.resources?.gold) || 0);
  if (gold < amount) return { error: 'Not enough gold' };
  const now = Math.floor(Date.now() / 1000);
  const deposits = (player.bankDeposits || []).map((d) => ({ ...d }));
  let dep = deposits.find((d) => d.locked);
  if (!dep) {
    dep = { id: LAND_SAVINGS_ID, resource: 'gold', locked: 'land', amount: 0, interest: 0, rate: 0, termDays: 0,
      startedAt: now, maturesAt: 4102444800, lastAccrualAt: now, reinvest: false, reinvestFeeBase: 0 };
    deposits.unshift(dep);
  }
  dep.amount = Math.floor(Number(dep.amount) || 0) + amount;
  const updates = { resources: { ...(player.resources || {}), gold: gold - amount }, bankDeposits: deposits, _noLootSkim: true };
  return { success: true, updates, landSavings: dep.amount };
}
