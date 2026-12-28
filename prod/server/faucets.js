// РАЗДАЧИ-1212 (слово владельца 12.12.2026 ~21:40): всё, что создаёт ресурсы/золото помимо добычи зданиями,
// временно закрыто. Открыть по одному — без пересборки и перезапуска: data-prod/faucets.json,
// например {"quests": true}. Файл перечитывается каждые 5 секунд. Нет файла / ключа / ошибка = ЗАКРЫТО.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data', 'faucets.json');

export const FAUCET_KEYS = [
  'quests',            // квесты новичка
  'pool_exchange',     // обмен времени ускорений/куполов на золото
  'league_chest',      // открытие сундуков лиг И выдача новых (пока закрыто: новые не выдаются, выданные лежат)
  'founder_chest',     // открытие сундуков основателей (Survivors presale); сундуки у владельцев, содержимое не меняется
  'treasure',          // Хранитель сокровищ (кладоискатель)
  'fair',              // колесо, таро, golden-rolls с ботами, проходы ярмарки
  'games',             // игры на золото (crash, mines, ladder, plinko)
  'bank_interest',     // проценты по вкладам ресурсов (еда/дерево/руда)
  'bank_gold_interest', // BANKGOLD-1412: проценты по вкладам в золоте (Олег 14.12)
  'bank_credit',       // кредит банка под залог артефактов
  'battle_reward',     // награда за бой «из воздуха» (грабёж склада защитника работает всегда)
  'ruins',             // разграбление руин
  'cs_gold',           // золото из Survivors
  'bsk_eggs',          // яйца из Basilisk
  'free_entry_bonus',  // приветственные ресурсы за Basilisk
  'referral_res',      // ресурсы за вход по ссылке амбассадора
  'golden_eggs',       // изготовление золотых яиц и их отправка в Basilisk (продажа за CROWN) и в Miner
  'rubezh',            // RUBEZH-2612: золото за победы в квесте «Рубеж» (без него бои идут, но выдаются только искры)
];

let cache = {};
let readAt = 0;

export function faucetOpen(key) {
  const now = Date.now();
  if (now - readAt > 5000) {
    readAt = now;
    try { cache = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { cache = {}; }
  }
  return cache[key] === true;
}

const MSG = {
  en: 'Temporarily disabled',
  ru: 'Временно выключено',
  uk: 'Тимчасово вимкнено',
  es: 'Desactivado temporalmente',
  pt: 'Temporariamente desativado',
  tr: 'Geçici olarak kapalı',
  ar: 'متوقف مؤقتًا',
};

export function faucetMsg(languageCode) {
  return MSG[String(languageCode || '').slice(0, 2).toLowerCase()] || MSG.en;
}

// Отвечает отказом и возвращает true, если раздача закрыта. player — для языка игрока.
export function faucetClosed(res, key, player) {
  if (faucetOpen(key)) return false;
  const message = faucetMsg(player?.languageCode);
  res.status(403).json({ ok: false, error: message, message, code: 'faucet_closed', faucet: key });
  return true;
}

// СУНДУКИ-1312 (слово владельца 13.12.2026): сундуки основателей и лиг остаются у игроков, но открыть их пока нельзя.
// Откроем позже, когда ресурсы в игре выровняются: в data-prod/faucets.json поставить "founder_chest": true и/или "league_chest": true.
const CHEST_MSG = {
  ru: 'Сундук ваш и никуда не денется. Откроем позже, когда ресурсы в игре выровняются',
  en: 'The chest is yours and it is not going anywhere. We will open it later, once the resources in the game even out',
  uk: 'Скриня ваша й нікуди не дінеться. Відкриємо пізніше, коли ресурси в грі вирівняються',
  es: 'El cofre es tuyo y no se va a ninguna parte. Lo abriremos más adelante, cuando los recursos del juego se equilibren',
  pt: 'O baú é seu e não vai a lugar nenhum. Vamos abri-lo mais tarde, quando os recursos do jogo se equilibrarem',
  tr: 'Sandık senin ve hiçbir yere gitmiyor. Oyundaki kaynaklar dengelendiğinde, daha sonra açacağız',
  ar: 'الصندوق لك ولن يذهب إلى أي مكان. سنفتحه لاحقًا، عندما تتوازن الموارد في اللعبة',
};
export function chestLockedMsg(languageCode) {
  return CHEST_MSG[String(languageCode || '').slice(0, 2).toLowerCase()] || CHEST_MSG.en;
}
// Отвечает понятным отказом и возвращает true, если открытие сундука этого вида закрыто.
export function chestClosed(res, key, player) {
  if (faucetOpen(key)) return false;
  const message = chestLockedMsg(player?.languageCode);
  res.status(403).json({ ok: false, error: message, message, code: 'chest_locked', faucet: key });
  return true;
}
