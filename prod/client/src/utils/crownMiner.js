// Портал в бота-майнер CrownMiner (задача Олега 2026-08-31): тап по Руднику 6-го
// уровня (в карточке здания и на титульной, если закреплён) открывает этого бота
// по реферальной ссылке владельца. Реф — как у остальных промо-порталов (CS).
export const CROWN_MINER_URL = 'https://t.me/CrownMinerBot?start=ref393596785';

export function openCrownMiner() {
  const tg = window.Telegram?.WebApp;
  if (tg?.openTelegramLink) tg.openTelegramLink(CROWN_MINER_URL);
  else window.open(CROWN_MINER_URL, '_blank');
}
