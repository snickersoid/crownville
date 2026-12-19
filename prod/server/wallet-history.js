const _onSpendCallbacks = [];

export function setOnSpendCallback(fn) {
  _onSpendCallbacks.push(fn);
}

// REFBONUS-1212 (12.12.2026): бонусный (компенсационный) TON — player.lockedTons — не деньги:
// с этой части траты рефералка и комиссия Короля НЕ начисляются, иначе бонус превращается
// в выводимый баланс у реферера. Вызывать addSpendEntry ДО изменения player.tons/lockedTons.
// Здесь бонусом платить нельзя (гейты на местах) — доля всегда 0:
const BONUS_FORBIDDEN_TYPES = new Set([
  'shop_buy', 'pack_buy_ingame', 'trader_buy', 'spin_pack', 'artifact_shop', 'name_change',
  'troop_exchange_unlock', 'vip_purchase', 'army_lend',
  'clan_create', 'clan_upgrade', 'clan_rename', 'clan_avatar',
]);
// Здесь бонус списывается первым (chargeTonFundFirst):
const BONUS_FIRST_TYPES = new Set([
  'building_buy', 'building_upgrade', 'hero_upgrade', 'research_start', 'research_slot', 'auto_train',
  'boost_upgrade', 'boost_training', 'boost_research', 'boost_repair', 'boost_hero', 'boost_fortress',
]);

// Сколько из суммы траты оплачено бонусным TON.
export function bonusSpendPart(player, type, amount) {
  const amt = Math.max(0, Number(amount) || 0);
  const locked = Math.max(0, Number(player?.lockedTons) || 0);
  if (!amt || !locked || BONUS_FORBIDDEN_TYPES.has(type)) return 0;
  if (BONUS_FIRST_TYPES.has(type)) return Math.min(locked, amt);
  // остальное: сначала обычный баланс, бонус — только на остаток
  const free = Math.max(0, (Number(player?.tons) || 0) - locked);
  return Math.min(locked, Math.max(0, amt - free));
}

export function addSpendEntry(player, entry) {
  const history = [...(player.walletHistory || [])];
  history.push({
    type: entry.type,
    amount: entry.amount,
    note: entry.note || null,
    // currency of `amount`: 'tons' (default) or a resource (gold/food/wood/ore).
    // Bank resource deposits/top-ups carry resource amounts — without this the
    // client rendered every entry as "TON" (Olegka 2026-08-14: "Что это у людей?").
    currency: entry.currency || 'tons',
    timestamp: Math.floor(Date.now() / 1000),
    status: 'completed',
  });

  // ─────────────────────────────────────────────────────────────────────────
  // РЕФЕРАЛЬНЫЕ НАЧИСЛЕНИЯ: БЕЛЫЙ СПИСОК (переделано 2026-09-05).
  //
  // Раньше здесь был ЧЁРНЫЙ список: рефералка капала на всё подряд, кроме явно
  // перечисленного. Любой новый тип операции автоматически становился дырой,
  // пока кто-то не заметит. За три месяца это выстрелило трижды:
  //   • 2026-05-14 'reinvest_burn' — amount был в РЕСУРСАХ, не в TON: сжигание
  //     1.27M золота дало амбассадору 127k TON, система раздулась 404 → 638 876 TON;
  //   • 'clan_donate' / 'bank_deposit' — деньги возвращаются отправителю,
  //     пара «реферер + реферал» крутила их по кругу и доила бонус;
  //   • 2026-09-05 'market_bid_escrow' (эскроу ордера на покупку, возвращается
  //     при отмене) и 'item_market_buy' (TON уходит ПРОДАВЦУ, это перевод между
  //     игроками) — намиччено 47.81 TON за 15.06–05.09.
  //
  // Теперь наоборот: платим ТОЛЬКО за операции, где TON реально ПОКИДАЕТ игрока
  // и уходит в игру (магазин, стройка, исследования, бусты, кланы, ярмарка, минт).
  // Всё остальное — переводы между игроками, резервы, возвраты, ресурсные суммы —
  // по умолчанию НЕ платит. Незнакомый тип тоже не платит и ПИШЕТ ПРЕДУПРЕЖДЕНИЕ,
  // чтобы новая механика не открыла дыру молча: увидел варнинг — реши осознанно,
  // это трата (добавить сюда) или внутренний перевод (оставить как есть).
  const REFERRAL_PAID_TYPES = new Set([
    // покупки за TON
    'shop_buy', 'pack_buy_ingame', 'trader_buy', 'spin_pack', 'artifact_shop', 'hydra_mint',
    // стройка и развитие
    'building_buy', 'building_upgrade', 'hero_upgrade',
    'research_start', 'research_slot', 'troop_exchange_unlock',
    // ускорения
    'boost_upgrade', 'boost_training', 'boost_research',
    'boost_repair', 'boost_hero', 'boost_fortress',
    // клан (взносы в казну игры, НЕ clan_donate — тот возвращается через лидера)
    'clan_create', 'clan_upgrade', 'clan_rename', 'clan_avatar',
    // прочее, где TON уходит в казну
    'garden_buy', 'garden_path', 'name_change', 'army_lend',
    // добраны 2026-09-05 после полного пересчёта типов: эти вызовы многострочные,
    // первый поиск их пропустил, и рефералка по ним ~20 минут не начислялась
    'shop_pack', 'vip_purchase', 'auto_train',
    'tournament_pack_ton', 'tournament_power_boost',
  ]);
  // Типы, про которые мы ЗНАЕМ, что они не платят. Нужны только чтобы не сыпать
  // предупреждениями в лог на каждой покупке на рынке.
  const REFERRAL_KNOWN_UNPAID = new Set([
    'market_buy', 'market_sell', 'market_cancel_fee', 'market_bid_escrow', 'item_market_buy',
    'clan_donate', 'bank_deposit', 'bank_withdraw', 'reinvest_burn',
    'deposit', 'withdraw', 'referral_bonus', 'tournament_prize',
  ]);

  const isTon = (entry.currency || 'tons') === 'tons';
  // REFBONUS-1212: в колбэки (рефералка, комиссия Короля) уходит только «живая» часть траты.
  const bonusPart = isTon ? bonusSpendPart(player, entry.type, entry.amount) : 0;
  if (bonusPart > 0) history[history.length - 1].bonusPart = +bonusPart.toFixed(6);
  const realAmount = +Math.max(0, (Number(entry.amount) || 0) - bonusPart).toFixed(6);
  if (_onSpendCallbacks.length > 0 && entry.amount > 0 && player.telegramId && isTon) {
    if (REFERRAL_PAID_TYPES.has(entry.type)) {
      for (const cb of _onSpendCallbacks) {
        if (realAmount <= 0) break;
        try { cb(realAmount, player.telegramId); } catch (e) {
          console.error('[wallet-history] onSpend callback error:', e.message);
        }
      }
    } else if (!REFERRAL_KNOWN_UNPAID.has(entry.type)) {
      console.warn(`[wallet-history] тип '${entry.type}' не в белом списке рефералки — бонус НЕ начислен (${entry.amount} TON, игрок ${player.telegramId}). Если это реальная трата, добавь тип в REFERRAL_PAID_TYPES.`);
    }
  }

  return history;
}
