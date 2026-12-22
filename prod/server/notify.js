// Telegram-уведомления игрокам о важных событиях (продажа на рынке, вывод,
// реферальные награды). Fire-and-forget, через основной бот (BOT_TOKEN).
// Уважает тумблер player.notifications (по умолчанию включено).
import db from './db.js';
import { trMsg, msgLang } from './tr-msg.js';

const BOT_TOKEN = process.env.BOT_TOKEN || '';

async function tgSend(chatId, text) {
  if (!BOT_TOKEN) return;
  try {
    await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: Number(chatId), text, parse_mode: 'HTML' }),
    });
  } catch (_) { /* сеть/бот заблокирован — игнор */ }
}

/** Уведомить игрока по его telegram id. Не бросает, не ждёт. */
export function notifyPlayer(playerId, text) {
  try {
    if (!playerId) return;
    const p = db.getPlayer(String(playerId));
    if (p && p.notifications === false) return; // игрок отключил
    void tgSend(playerId, trMsg(text, msgLang(p))); // на языке игрока
  } catch (_) { /* ignore */ }
}

/**
 * Уведомления «💰 твой лот на рынке продан / выкупил рынок».
 * Автоматика MM выкупает лоты постоянно → это спам, не важные события.
 * Отключены глобально по задаче владельца (2026-08-26).
 * Вернуть можно тумблером: db.setSetting('marketSaleNotifs', true).
 */
export function notifyPlayerMarketSale(playerId, text) {
  try {
    if (db.getSetting('marketSaleNotifs') !== true) return; // по умолчанию выключено
  } catch (_) { return; }
  notifyPlayer(playerId, text);
}

/**
 * Уведомление «💰 твой лот куплен / продан» для ОСМЫСЛЕННЫХ сделок:
 *  • живой игрок купил чужой лот на рынке (routes/market.js),
 *  • артефакт игрока выкуплен на рынке артефактов (mm-items.js).
 * Шлём ВСЕГДА, минуя глобальный мьют marketSaleNotifs (задача Олега 2026-08-30:
 * «уведы о покупке/продаже их лотов шли людям»). Личный тумблер игрока
 * (notifications) уважается внутри notifyPlayer. Резервный авто-выкуп потока
 * ресурсов (mm-engine/mm-market-sim) продолжает молчать через notifyPlayerMarketSale,
 * чтобы не спамить.
 */
export function notifyPlayerLotSale(playerId, text) {
  notifyPlayer(playerId, text);
}

/**
 * Уведомление о продаже ЯИЦ Василиска.
 * Яйца — редкий, дефицитный и осмысленный актив (не поток ресурсов, который
 * авто-выкупает MM), поэтому продажа яичного лота — важное событие для игрока.
 * Шлём ВСЕГДА, минуя глобальный мьют marketSaleNotifs (жалоба Олега 2026-08-28:
 * «яйца продал, а уведомления нет»). Личный тумблер игрока (notifications) всё
 * равно уважается — он проверяется внутри notifyPlayer.
 */
export function notifyPlayerEggSale(playerId, text) {
  notifyPlayer(playerId, text);
}

// Языки, для которых шлём русский текст (остальным — английский).
const RU_LANGS = new Set(['ru', 'uk', 'be', 'kk', 'ky', 'tg', 'uz']);
const PLAY_LINK = 'https://t.me/Crownvillebot?start=ref_440961021';

/**
 * Широковещательное оповещение ВСЕМ игрокам через игровой бот (BOT_TOKEN).
 * Fire-and-forget (не ждём), с троттлингом 40мс/сообщение, уважает личный
 * тумблер notifications и пропускает ботов/npc/SYSTEM. skipId — не слать этому
 * игроку (напр. самому арендодателю, он получает личное уведомление).
 * ruText/enText — по языку игрока (кириллица в нике = русский).
 */
export function broadcastAll({ ruText, enText, skipId }) {
  if (!BOT_TOKEN) return;
  (async () => {
    let players;
    try {
      players = Object.values(db.data?.players || {}).filter(
        p => p.telegramId && !p.isBot && p.notifications !== false
          && !String(p.id).startsWith('npc_') && !String(p.id).startsWith('bot_')
          && String(p.id) !== 'SYSTEM' && String(p.id) !== String(skipId || '')
      );
    } catch { return; }
    let sent = 0, failed = 0;
    for (const p of players) {
      const lang = (p.languageCode || '').split('-')[0].toLowerCase();
      const isRu = RU_LANGS.has(lang) || /[а-яёА-ЯЁ]/.test(p.username || '');
      const text = isRu ? ruText : (enText || ruText);
      try {
        const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: Number(p.telegramId), text, parse_mode: 'HTML', disable_web_page_preview: true }),
        });
        const data = await res.json();
        if (data.ok) sent++; else failed++;
      } catch { failed++; }
      await new Promise(r => setTimeout(r, 40));
    }
    console.log(`[broadcastAll] sent=${sent} failed=${failed} total=${players.length}`);
  })();
}

/** Оповестить всех: игрок выставил NFT в аренду (задача Дрона 2026-09-21). */
export function broadcastNftRentalListed({ artLabel, artName, priceTon, days, skipId }) {
  const nameRu = artName ? ` «${artName}»` : '';
  broadcastAll({
    skipId,
    ruText: [
      `🏷️ <b>Новый NFT в аренду!</b>`,
      ``,
      `Игрок выставил <b>${artLabel}${nameRu}</b> в аренду.`,
      `💰 Цена: <b>${priceTon} GRAM</b> за ${days} сут.`,
      ``,
      `⚡ Успей взять первым — <a href="${PLAY_LINK}">открыть Crownville</a>`,
    ].join('\n'),
    enText: [
      `🏷️ <b>New NFT for rent!</b>`,
      ``,
      `A player listed <b>${artLabel}${nameRu}</b> for rent.`,
      `💰 Price: <b>${priceTon} GRAM</b> for ${days} day(s).`,
      ``,
      `⚡ Grab it first — <a href="${PLAY_LINK}">open Crownville</a>`,
    ].join('\n'),
  });
}
