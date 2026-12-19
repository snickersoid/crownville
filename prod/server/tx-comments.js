// Подписи переводов для кошелька (слово владельца 12.12.2026): понятный текст, служебный код - коротким хвостом.
// Разбор принимает и новый, и старый формат. Тесты: server/tests/tx-comments.test.mjs

// Покупка набора: «Crownville: starter pack · pack_starter_<tgid>» и старый «pack_starter_<tgid>».
export function packCodeOf(comment) {
  const m = String(comment || '').trim().match(/(?:^|· )(pack_[^\s_]+_\S+)$/);
  return m ? m[1] : '';
}

// Минт HydraNFT за CROWN: «Crownville: Hydra NFT mint · HCV-xxxxxxxx» и старый «HCV-xxxxxxxx».
export const hydraCrownComment = (memo) => `Crownville: Hydra NFT mint · ${memo}`;
export function hydraInvoiceOf(comment) {
  const m = String(comment || '').match(/(?:^|· )(HCV-[0-9a-f]{8})$/);
  return m ? m[1] : '';
}
