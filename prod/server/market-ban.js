// Ручной бан Рынка (Дрон 2026-11-13): @Grafak477 и его твины лишены права
// торговать на Рынке (ресурсы, яйца, артефакты). Отмена своих лотов разрешена.
// Можно банить и флагом player.marketBanned = true.
import db from './db.js';

const MARKET_BANNED_IDS = new Set([
  '5943995738', // @Grafak477 и твины (штраф 11.11)
  '8202303990',
  '8827812134',
  '8598539718', // 4-й твин (Дрон 13.11: блок + минус 300 TON)
]);

export const MARKET_BAN_ERROR = '⛔ Рынок для тебя закрыт администрацией.';

export function isMarketBanned(telegramId) {
  if (!telegramId) return false;
  const id = String(telegramId);
  if (MARKET_BANNED_IDS.has(id)) return true;
  try { return !!db.getPlayer(id)?.marketBanned; } catch { return false; }
}
