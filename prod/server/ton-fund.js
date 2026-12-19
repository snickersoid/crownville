// Fund-first TON charge (Дрон 2026-09-26): «при оплате того, на что МОЖНО тратить
// компенсационный фонд — списывать сначала с фонда, если не хватает, добирать с баланса».
//
// Модель: player.tons = весь TON-баланс; player.lockedTons = несъёмная бронь
// (компенсационный/игровой TON), которой можно платить в игре, но нельзя вывести/
// торговать. Раньше СПИСАНИЕ уменьшало tons, а бронь падала лишь когда tons
// проваливался ниже неё (кламп в db.updatePlayer) → по факту тратился СНАЧАЛА
// свободный (выводимый) баланс, а фонд лежал нетронутым. Теперь для сумм, которые
// фондом оплачивать РАЗРЕШЕНО (внутриигровые стройка/исследования/герои/ускорения/
// авто-тренировка), тратим фонд ПЕРВЫМ.
//
// Возвращает патч { tons, lockedTons } для db.updatePlayer:
//   newLocked = max(0, locked − amount)  → фонд «съедается» на всю сумму (до нуля);
//   newTons   = max(0, tons − amount)    → обычный баланс падает лишь на остаток
//                                          суммы сверх фонда.
// Инвариант 0≤lockedTons≤tons цел: locked≤tons ⇒ locked−amount ≤ tons−amount.
export function chargeTonFundFirst(player, amount, precision = 6) {
  const amt = Math.max(0, Number(amount) || 0);
  const tons = Math.max(0, +(((Number(player?.tons) || 0) - amt)).toFixed(precision));
  const lockedTons = Math.max(0, +(((Number(player?.lockedTons) || 0) - amt)).toFixed(precision));
  return { tons, lockedTons };
}
