// «Витрина королевств» — подключение к игре (логика и пояснения в ../kingdom.js).
// Подарки GRAM с баланса игры: KINGDOM_GIFTS=on — всем, KINGDOM_GIFTS_IDS=id1,id2 — проба. По умолчанию выключены.
import db from '../db.js';
import { createKingdom } from '../kingdom.js';
import { ownedCitySkins } from './city-skins.js';
import { getBuildingIcon, BUILDING_CONFIG } from '../game.js';
import { isGoldFrozen } from '../economy-cap.js';
import { getGardenCatalog } from '../garden.js';
import { notifyPlayer } from '../notify.js';
import { invalidateStateCache } from './game.js';

const garden = new Map(getGardenCatalog().map((g) => [g.id, g.img]));
// Тексты уведомлений в Telegram. who — имя как в рейтинге (замаскировано), n — новых, t — всего, a — GRAM.
const LIKE_ONE = {
  ru: (who, t) => `❤️ Вашему королевству поставили лайк: ${who}. Всего лайков: ${t}.`,
  en: (who, t) => `❤️ Your kingdom got a like from ${who}. Total likes: ${t}.`,
  uk: (who, t) => `❤️ Вашому королівству поставили лайк: ${who}. Усього лайків: ${t}.`,
  es: (who, t) => `❤️ A ${who} le gusta tu reino. Me gusta en total: ${t}.`,
  pt: (who, t) => `❤️ ${who} curtiu seu reino. Total de curtidas: ${t}.`,
  tr: (who, t) => `❤️ ${who} krallığını beğendi. Toplam beğeni: ${t}.`,
  ar: (who, t) => `❤️ أُعجب ${who} بمملكتك. مجموع الإعجابات: ${t}.`,
};
const LIKE_MANY = {
  ru: (who, n, t) => `❤️ Новых лайков вашему королевству: ${n} (${who}${n > 3 ? " и другие" : ""}). Всего: ${t}.`,
  en: (who, n, t) => `❤️ New likes for your kingdom: ${n} (${who}${n > 3 ? " and others" : ""}). Total: ${t}.`,
  uk: (who, n, t) => `❤️ Нових лайків вашому королівству: ${n} (${who}${n > 3 ? " та інші" : ""}). Усього: ${t}.`,
  es: (who, n, t) => `❤️ Nuevos me gusta para tu reino: ${n} (${who}${n > 3 ? " y otros" : ""}). Total: ${t}.`,
  pt: (who, n, t) => `❤️ Novas curtidas no seu reino: ${n} (${who}${n > 3 ? " e outros" : ""}). Total: ${t}.`,
  tr: (who, n, t) => `❤️ Krallığına yeni beğeniler: ${n} (${who}${n > 3 ? " ve diğerleri" : ""}). Toplam: ${t}.`,
  ar: (who, n, t) => `❤️ إعجابات جديدة بمملكتك: ${n} (${who}${n > 3 ? " وآخرون" : ""}). المجموع: ${t}.`,
};
const GIFT_TEXT = {
  ru: (who, a) => `🎁 ${who} дарит вашему королевству ${a} GRAM! Подарок уже на вашем балансе в игре.`,
  en: (who, a) => `🎁 ${who} gifted your kingdom ${a} GRAM! It is already on your in-game balance.`,
  uk: (who, a) => `🎁 ${who} дарує вашому королівству ${a} GRAM! Подарунок уже на вашому балансі в грі.`,
  es: (who, a) => `🎁 ${who} regaló ${a} GRAM a tu reino. Ya están en tu saldo del juego.`,
  pt: (who, a) => `🎁 ${who} presenteou seu reino com ${a} GRAM! Já está no seu saldo do jogo.`,
  tr: (who, a) => `🎁 ${who} krallığına ${a} GRAM hediye etti! Oyun bakiyene eklendi.`,
  ar: (who, a) => `🎁 أهدى ${who} مملكتك ${a} GRAM! الهدية في رصيدك داخل اللعبة.`,
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');   // сообщения уходят в HTML
const inLang = (set, tid) => { const p = db.getPlayer(tid); return set[String((p && p.languageCode) || 'ru').slice(0, 2)] || set.en; };

const kingdom = createKingdom({
  db,
  ownedSkins: ownedCitySkins,
  buildingIcon: getBuildingIcon,
  goldFrozen: isGoldFrozen,
  knownBuilding: (t) => Object.prototype.hasOwnProperty.call(BUILDING_CONFIG, t),
  gardenImg: (id) => garden.get(id) || null,
  excludeIds: [process.env.MM_PLAYER_ID],
  gifts: {
    on: String(process.env.KINGDOM_GIFTS || 'off').trim().toLowerCase() === 'on',
    ids: String(process.env.KINGDOM_GIFTS_IDS || '').split(',').map((s) => s.trim()).filter(Boolean),
  },
  netDeposited: (tid) => db.getPlayerNetDeposited(tid),
  onBalance: (tid) => invalidateStateCache(tid),
  // notifyPlayer сам учитывает выключенные уведомления игрока
  notify: (tid, gram, from) => notifyPlayer(tid, inLang(GIFT_TEXT, tid)(esc(from), gram)),
  notifyLikes: (tid, names, n, total) => { const who = names.map(esc).join(', '); notifyPlayer(tid, n === 1 ? inLang(LIKE_ONE, tid)(who, total) : inLang(LIKE_MANY, tid)(who, n, total)); },
});
setTimeout(() => { kingdom.ensure().catch((e) => console.error('[kingdom] миграция', e.message)); }, 6000);
setInterval(() => { kingdom.likesTick(); }, 30000);

export default kingdom.router;
