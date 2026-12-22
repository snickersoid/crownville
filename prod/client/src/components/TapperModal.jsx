// «Royal Tap» (было «Королевский тап», переименовал Олег 08.12) — тапалка Кроунвиля (задача Олега 07.12.2026, СТЕЙДЖ).
// Сервер: /api/tapper (server/routes/tapper.js). Клиент показывает тапы сразу,
// а пачкой раз в секунду отправляет их серверу; окончательный счёт — серверный.
import { trx, trResponse, dloc } from '../i18n/tx.js';
import { useEffect, useMemo, useRef, useState, useCallback, forwardRef } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';
import { useSkin, SKINS, skinPreview, setOwnedSkins, skinBonusLabel } from '../skins';
import './tapper.css';
import MintGate from './NftPuzzle'; // 14.12: минт NFT только после головоломки
import TapperTasks, { TasksButton } from './TapperTasks'; // 12.12: задания за очки
import { TAPPER_MORE } from './tapperMoreText';
import { BOOST_TXT, BoostShop, BoostBadges, ShieldRing, boostLeft } from './TapperBoosts';

const TXT = {
  ru: {
    ...BOOST_TXT.ru,
    inGame: 'в игре', nowPlaying: 'сейчас играют',
    title: 'Royal Tap', season: 'Зимний сезон до {d}',
    energy: 'Энергия', tapTab: 'Тап', boostTab: 'Бусты', topTab: 'Рейтинг', perTap: 'за тап',
    noEnergy: 'Энергия кончилась — отдохни минутку или возьми «Полный запас»', crit: 'КРИТ ×10!',
    daily: 'Бесплатно сегодня', fill: 'Полный запас', fillD: 'Энергия до краёв', back: 'Город', dockHint: 'Тапни шар!', dockHintAny: 'Тапай!',alreadyFull: 'Энергия и так полная — запас сохранён, потрать её сначала', noneLeft: 'На сегодня запасы кончились',turbo: 'Ракета', turboD: '×5 очков и без расхода энергии 20 с',
    left: 'осталось {n}', upgrades: 'Улучшения', tap: 'Сила удара', tapD: '+1 очко за тап', cap: 'Казна энергии', capD: '+500 к запасу',
    regen: 'Быстрый отдых', regenD: '+0,2 энергии в секунду', regenRefund: 'Быстрый отдых стал медленнее: теперь +0,2 энергии в секунду за уровень. Уровни сброшены, {n} очков вернули — потрать их заново', bot: 'Дворцовый слуга', botD: 'Копит очки, пока тебя нет в игре, до {h} ч. На экране не тапает', bsNightD: '7 дней: слуга копит очки до 8 часов, пока вас нет в игре (обычно 3). Включится, если его нет, и останется после срока', bsPassD: 'До конца сезона: +25% к очкам за тапы, слуга копит очки до 8 часов, пока вас нет (включится, если его нет), ежедневно запасы и ракеты в подарок', bsr_pass_covers_night: 'Не нужен: Сезонный пропуск уже включает ночного слугу',
    skinShop: 'Скины за очки', skinOwned: 'Твой ✓', skinGot: 'Скин «{s}» твой! Включи его в окне «Скины»', skinHad: 'Этот скин уже твой',
    skinNames: { ice: 'Ледяное царство', goth: 'Готика', cyber: 'Киберпанк', zone: 'Аномальная зона', atlantis: 'Атлантида', coast: 'Неоновый берег', istanbul: 'Стамбул' },
    lvl: 'ур. {n}', max: 'макс.', bought: 'Куплено', notEnough: 'Не хватает очков', botEarned: 'Пока тебя не было, слуга накопил: +{n}',
    players: 'Игроки', clans: 'Сквады (кланы)', myRank: 'Твоё место: {n}', noClan: 'Вступи в клан — твои очки пойдут в копилку сквада',
    clan: 'Сквад: {c}', golden: 'Золотая снежинка! +{n}', goldenMiss: 'Улетела…', crabGold: 'Поймал краба! +{n}', crabMiss: 'Убежал…', turboOn: 'РАКЕТА ×5', members: '{n} игр.',
    leagues: { squire: 'Оруженосец', knight: 'Рыцарь', baron: 'Барон', count: 'Граф', duke: 'Герцог', king: 'Король' },
    next: 'до лиги «{l}»: {n}', over: 'Сезон закончился', btn: 'Тап',
    inBall: 'Под риском: {n} — отдохни 2 с, и они в безопасности', inBallSafe: 'Очки серии под страховкой: {n}', savedN: '✓ {n} сохранено', cracking: 'Трещит! Дай остыть пару секунд',
    broke: 'Шар разбился! Сгорело {n}', smashed: 'Шар разбил экран! Сгорело {n}', flock: 'Фонарь разбит — стая вырвалась! Сгорело {n}', snapped: 'Краб перекусил верёвку — ракушка упала! Сгорело {n}', nailed: 'Гвоздь вылетел — щит упал! Сгорело {n}', genie: 'Лампа треснула — сгорело {n}', genieSay: 'Тереть надо было! Теперь все твои желания сгорели.',
    needAll: 'Лампа оживает только у хозяина всех шести скинов', lampLock: 'Сначала 6 скинов',
    rub1: 'Ну наконец-то хоть кто-то догадался потереть! Я тебя запомнил…', rubAgain: 'Я тебя уже запомнил. Не три зря — щекотно!',
    mintH: '«{s}» — сделай NFT', mintD: 'NFT скина хранится в твоём кошельке: его можно продать или подарить на NoobGems.',
    mintPrice: 'Минт на NoobGems:', mintGo: 'Сделать NFT на NoobGems', mintLater: 'Позже',
    mintLampNeed: 'Лампу можно сделать NFT, только когда у тебя есть все предыдущие NFT',
    mintNotOwned: 'Этого скина у тебя нет — сначала получи его в игре', mintOnSale: 'NFT этого скина выставлен на продажу — скин вернётся, когда снимешь его с продажи', mintUnavail: 'Минт временно недоступен, попробуй позже',
    mintUsed: 'Из этого скина NFT выпустить нельзя: ты его уже выпускал или получил по NFT', bindNft: 'Купил NFT скина? Привязать кошелёк NFT ›', onSaleShort: 'на продаже',
    testGrant: 'Тест: выдать 6 скинов + очки на лампу', testReset: 'Тест: сбросить лампу', snapWord: 'КЛАЦ!', brokeRobot: 'Слишком ровно тапаешь — не выдержало. Сгорело {n}',
    newBall: 'Новый шар через {s} с', brokenWait: 'Шар ещё собирается…', newAny: 'Снова тапать через {s} с', waitAny: 'Ещё не готово — подожди немного…',
    walker: 'Поймал Ходока! +{n} в Royal Tap', walkerCd: 'Ходок уже одарил тебя — лови в следующий раз', walkerLimit: 'На сегодня Ходок больше не дарит',
    friendsTab: 'Друзья', friendsH: 'Зови друзей — тапайте вместе',
    friendsRule: 'Друг сделал {t} тапов — тебе +{b}, ему +{f}. А дальше {p}% от его тапов капает тебе.',
    invite: 'Пригласить', copy: 'Ссылка', copied: 'Ссылка скопирована',
    story: 'В сторис', storyText: 'Тапай со мной в Royal Tap 👑 +{f} очков на старте! {u}', storyNo: 'Сторис из игры не поддерживаются в этой версии Telegram — обнови приложение',
    shareText: 'Тапай со мной в Royal Tap в Кроунвиле — бонус +{f} очков на старте! Только не перегрей 😉',
    fInvited: 'Пришли', fTapping: 'Тапают', fPaid: 'Засчитаны', fEarned: 'Капнуло тебе',
    noFriends: 'Пока никого. Отправь ссылку другу — бонус придёт, как только он начнёт тапать.',
    fWait: '{n}%', fOk: '✓ засчитан',
    refIncome: 'Друзья натапали тебе: +{n}', refBonus: 'Бонус за приглашение: +{n}',
    squadsH: 'Сквады недели', squadEnds: 'до конца: {t}', squadPrizes: 'Призы каждому активному (от {m} за неделю):',
    mySquad: 'Твой сквад', place: '{n} место', squadActive: 'активных: {n}', myWeek: 'Твой вклад: {n}',
    squadInvite: 'Позвать в сквад', squadShare: 'Вступай в наш клан в Кроунвиле — вместе берём приз недели в Royal Tap!',
    noSquad: 'Ты не в клане. Вступи в клан игры — твои тапы пойдут в копилку сквада, а топ-3 недели получают призы.',
    pickClan: 'Выбрать клан', squadMembers: 'Участники сквада', lastWeek: 'Прошлая неделя', noSquads: 'На этой неделе ещё никто не тапал — твой клан может стать первым!',
    squadPrize: 'Сквад «{c}» — {p} место недели! Тебе +{n}', dh: '{d} д {h} ч', hm: '{h} ч {m} мин',
  },
  en: {
    ...BOOST_TXT.en,
    inGame: 'in the game', nowPlaying: 'playing now',
    title: 'Royal Tap', season: 'Winter season until {d}',
    energy: 'Energy', tapTab: 'Tap', boostTab: 'Boosts', topTab: 'Top', perTap: 'per tap',
    noEnergy: 'Out of energy — rest a minute or use “Full tank”', crit: 'CRIT ×10!',
    daily: 'Free today', fill: 'Full tank', fillD: 'Energy to the brim', back: 'City', dockHint: 'Tap the ball!', dockHintAny: 'Tap!',alreadyFull: 'Energy is already full — refill saved, spend some first', noneLeft: 'No more refills today',turbo: 'Rocket', turboD: '×5 points, no energy cost for 20 s',
    left: '{n} left', upgrades: 'Upgrades', tap: 'Strike power', tapD: '+1 point per tap', cap: 'Energy vault', capD: '+500 capacity',
    regen: 'Quick rest', regenD: '+0.2 energy per second', regenRefund: 'Quick rest is now slower: +0.2 energy per second per level. Your levels were reset and {n} points refunded — spend them again', bot: 'Palace servant', botD: 'Saves points while you are away, up to {h} h. Does not tap on screen while you play', bsNightD: '7 days: the servant saves points for up to 8 hours while you are away (normally 3). Switched on if you have none, and kept after the term ends', bsPassD: 'Until the season ends: +25% points per tap, the servant saves points for up to 8 hours while you are away (switched on if you have none), daily refills and rockets as a gift', bsr_pass_covers_night: 'Not needed: the Season pass already includes the night servant',
    skinShop: 'Skins for points', skinOwned: 'Yours ✓', skinGot: '“{s}” is yours! Turn it on in the Skins window', skinHad: 'You already own this skin',
    skinNames: { ice: 'Ice Kingdom', goth: 'Gothic', cyber: 'Cyberpunk', zone: 'Anomaly Zone', atlantis: 'Atlantis', coast: 'Neon Coast', istanbul: 'Istanbul' },
    lvl: 'lvl {n}', max: 'max', bought: 'Bought', notEnough: 'Not enough points', botEarned: 'While you were away, your servant saved: +{n}',
    players: 'Players', clans: 'Squads (clans)', myRank: 'Your rank: {n}', noClan: 'Join a clan — your points go to the squad',
    clan: 'Squad: {c}', golden: 'Golden snowflake! +{n}', goldenMiss: 'Gone…', crabGold: 'Caught the crab! +{n}', crabMiss: 'It ran away…', turboOn: 'ROCKET ×5', members: '{n} pl.',
    leagues: { squire: 'Squire', knight: 'Knight', baron: 'Baron', count: 'Count', duke: 'Duke', king: 'King' },
    next: 'to {l}: {n}', over: 'Season is over', btn: 'Tap',
    inBall: 'At risk: {n} — rest 2 s to make them safe', inBallSafe: 'Series points are insured: {n}', savedN: '✓ {n} safe', cracking: 'It’s cracking! Let it cool for a sec',
    broke: 'The ornament shattered! Lost {n}', smashed: 'The ball smashed your screen! Lost {n}', flock: 'The lantern broke — the flock is out! Lost {n}', snapped: 'A crab cut the rope — the shell fell! Lost {n}', nailed: 'The nail flew out — the shield fell! Lost {n}', genie: 'The lamp cracked — lost {n}', genieSay: 'You should have rubbed it! Now all your wishes are gone.',
    needAll: 'The lamp comes alive only for owners of all six skins', lampLock: 'Own 6 skins first',
    rub1: 'Finally, someone figured out to rub it! I will remember you…', rubAgain: 'I already remember you. Stop it — that tickles!',
    mintH: '“{s}” — make it an NFT', mintD: 'The skin NFT lives in your wallet: you can sell or gift it on NoobGems.',
    mintPrice: 'Mint on NoobGems:', mintGo: 'Make NFT on NoobGems', mintLater: 'Later',
    mintLampNeed: 'The lamp can become an NFT only when you have all the previous NFTs',
    mintNotOwned: 'You do not own this skin yet — get it in the game first', mintOnSale: 'The NFT of this skin is listed for sale — the skin returns when you cancel the listing', mintUnavail: 'Minting is temporarily unavailable, try later',
    mintUsed: 'This skin cannot be minted: you have already minted it or you hold it through an NFT', bindNft: 'Bought a skin NFT? Link your NFT wallet ›', onSaleShort: 'on sale',
    testGrant: 'Test: grant 6 skins + lamp points', testReset: 'Test: reset the lamp', snapWord: 'SNAP!', brokeRobot: 'Too machine-like — it broke. Lost {n}',
    newBall: 'New ornament in {s} s', brokenWait: 'The ornament is being rebuilt…', newAny: 'Tap again in {s} s', waitAny: 'Not ready yet — wait a moment…',
    walker: 'You caught the Walker! +{n} to Royal Tap', walkerCd: 'The Walker already gave you a gift — catch him next time', walkerLimit: 'No more Walker gifts today',
    friendsTab: 'Friends', friendsH: 'Invite friends — tap together',
    friendsRule: 'When a friend makes {t} taps you get +{b}, they get +{f}. After that {p}% of their taps go to you.',
    invite: 'Invite', copy: 'Link', copied: 'Link copied',
    story: 'To story', storyText: 'Tap with me in Royal Tap 👑 +{f} points to start! {u}', storyNo: 'Stories from games aren’t supported in this Telegram version — please update the app',
    shareText: 'Tap with me in Royal Tap in Crownville — +{f} points bonus to start! Just don’t overheat it 😉',
    fInvited: 'Joined', fTapping: 'Tapping', fPaid: 'Counted', fEarned: 'Earned for you',
    noFriends: 'No one yet. Send the link to a friend — the bonus comes as soon as they get going.',
    fWait: '{n}%', fOk: '✓ counted',
    refIncome: 'Your friends tapped for you: +{n}', refBonus: 'Invite bonus: +{n}',
    squadsH: 'Squads of the week', squadEnds: 'ends in {t}', squadPrizes: 'Prize for every active member ({m}+ this week):',
    mySquad: 'Your squad', place: '#{n}', squadActive: 'active: {n}', myWeek: 'Your share: {n}',
    squadInvite: 'Invite to squad', squadShare: 'Join our clan in Crownville — let’s win the weekly Royal Tap prize together!',
    noSquad: 'You’re not in a clan. Join a game clan — your taps go to the squad, and the weekly top 3 win prizes.',
    pickClan: 'Choose a clan', squadMembers: 'Squad members', lastWeek: 'Last week', noSquads: 'No one has tapped this week yet — your clan can be first!',
    squadPrize: 'Squad “{c}” took #{p} this week! +{n} for you', dh: '{d} d {h} h', hm: '{h} h {m} min',
  },
};
// Значки нарисованы во Flow (07.12, Олег: «красиво отрисуй все мелкие детальки»):
// /assets/tapper/ic/<имя>.webp, 192×192 с альфой. Эмодзи остались только для искр и запасного золотого режима.
const Ic = ({ n, cls = '' }) => <img className={`tp-ic ${cls}`} src={`/assets/tapper/ic/${n}.webp`} alt="" draggable={false} />;
const LgIc = ({ id }) => <Ic n={'lg-' + id} cls="tp-ic--lg" />;
const fmt = (n) => {
  n = Math.floor(n || 0);
  if (n >= 1e9) return (n / 1e9).toFixed(2).replace(/\.?0+$/, '') + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2).replace(/\.?0+$/, '') + 'M';
  if (n >= 1e4) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
  return n.toLocaleString('ru-RU');
};
// Тексты тапалки: uk / es / pt / tr / ar (12.12, «проверь языки»). Недостающее берётся из ru (uk) или en (остальные).
const TXT_MORE = {
  uk: {
    inGame: 'у грі', nowPlaying: 'зараз грають', season: 'Зимовий сезон до {d}',
    energy: 'Енергія', tapTab: 'Тап', boostTab: 'Бусти', topTab: 'Рейтинг', perTap: 'за тап',
    noEnergy: 'Енергія скінчилася — відпочинь хвилинку або візьми «Повний запас»', crit: 'КРИТ ×10!',
    daily: 'Безкоштовно сьогодні', fill: 'Повний запас', fillD: 'Енергія до краю', back: 'Місто', dockHint: 'Тапай кулю!', dockHintAny: 'Тапай!',
    alreadyFull: 'Енергія вже повна — заряд збережено, спершу витрать її', noneLeft: 'На сьогодні запасів більше немає', turbo: 'Ракета', turboD: '×5 очок, енергія не витрачається 20 с',
    left: 'лишилося {n}', upgrades: 'Прокачка', tap: 'Сила удару', tapD: '+1 очко за тап', cap: 'Сховище енергії', capD: '+500 до запасу',
    regen: 'Швидкий відпочинок', regenD: '+0,2 енергії за секунду', bot: 'Палацовий слуга', botD: 'Копичить очки, поки тебе немає в грі, до {h} год. На екрані не тапає', bsNightD: '7 днів: слуга копичить очки до 8 годин, поки вас немає в грі (зазвичай 3). Увімкнеться, якщо його немає, і залишиться після терміну', bsPassD: 'До кінця сезону: +25% до очок за тапи, слуга копичить очки до 8 годин, поки вас немає (увімкнеться, якщо його немає), щодня запаси та ракети в подарунок', bsr_pass_covers_night: 'Не потрібен: Сезонний пропуск уже містить нічного слугу',
    skinShop: 'Скіни за очки', skinOwned: 'Твій ✓', skinGot: '«{s}» твій! Увімкни його у вікні «Скіни»', skinHad: 'Цей скін у тебе вже є',
    skinNames: { ice: 'Крижане царство', goth: 'Готика', cyber: 'Кіберпанк', zone: 'Аномальна зона', atlantis: 'Атлантида', coast: 'Неонове узбережжя', istanbul: 'Стамбул' },
    lvl: 'рів. {n}', max: 'макс.', bought: 'Куплено', notEnough: 'Не вистачає очок', botEarned: 'Поки тебе не було, слуга накопичив: +{n}',
    players: 'Гравці', clans: 'Сквади (клани)', myRank: 'Твоє місце: {n}', noClan: 'Вступи до клану — твої очки підуть у сквад',
    clan: 'Сквад: {c}', golden: 'Золота сніжинка! +{n}', goldenMiss: 'Зникла…', crabGold: 'Спіймав краба! +{n}', crabMiss: 'Утік…', turboOn: 'РАКЕТА ×5', members: '{n} грав.',
    leagues: { squire: 'Зброєносець', knight: 'Лицар', baron: 'Барон', count: 'Граф', duke: 'Герцог', king: 'Король' },
    next: 'до {l}: {n}', over: 'Сезон завершено', btn: 'Тап',
    inBall: 'Накопичено: {n} — відпочинь 2 с, щоб зберегти', cracking: 'Тріщить! Дай охолонути пару секунд',
    broke: 'Куля розбилася! Згоріло {n}', smashed: 'Куля розбила екран! Згоріло {n}', flock: 'Ліхтар розбито — зграя вирвалася! Згоріло {n}', snapped: 'Краб перекусив мотузку — мушля впала! Згоріло {n}', nailed: 'Цвях вилетів — щит упав! Згоріло {n}', genie: 'Лампа тріснула — згоріло {n}', genieSay: 'Терти треба було! Тепер усі твої бажання згоріли.',
    needAll: 'Лампа оживає лише у власника всіх шести скінів', lampLock: 'Спершу 6 скінів',
    rub1: 'Нарешті хтось здогадався потерти! Я тебе запам’ятав…', rubAgain: 'Я тебе вже пам’ятаю. Досить терти — лоскотно!',
    snapWord: 'КЛАЦ!', brokeRobot: 'Надто рівно, як робот, — не витримало. Згоріло {n}',
    newBall: 'Нова куля через {s} с', brokenWait: 'Куля ще збирається…', newAny: 'Знову тапати через {s} с', waitAny: 'Ще не готово — зачекай трохи…',
    walker: 'Ти спіймав Ходока! +{n} у Royal Tap', walkerCd: 'Ходок уже дарував тобі подарунок — лови наступного разу', walkerLimit: 'На сьогодні подарунків Ходока більше немає',
    friendsTab: 'Друзі', friendsH: 'Клич друзів — тапайте разом',
    friendsRule: 'Коли друг зробить {t} тапів, ти отримаєш +{b}, а він +{f}. Далі {p}% його тапів — тобі.',
    invite: 'Запросити', copy: 'Посилання', copied: 'Скопійовано',
    story: 'У сторіс', storyText: 'Тапай зі мною в Royal Tap 👑 +{f} очок на старт! {u}', storyNo: 'Сторіс з ігор не підтримуються в цій версії Telegram — онови застосунок',
    shareText: 'Тапай зі мною в Royal Tap у Кроунвілі — +{f} очок на старт! Тільки не перегрій 😉',
    fInvited: 'Приєдналися', fTapping: 'Тапають', fPaid: 'Зараховано', fEarned: 'Принесли тобі',
    noFriends: 'Поки нікого. Надішли посилання другові — бонус прийде, щойно він почне тапати.', fOk: '✓ зараховано',
    refIncome: 'Друзі натапали для тебе: +{n}', refBonus: 'Бонус за запрошення: +{n}',
    squadsH: 'Сквади тижня', squadEnds: 'кінець через {t}', squadPrizes: 'Приз кожному активному ({m}+ за тиждень):',
    mySquad: 'Твій сквад', squadActive: 'активних: {n}', myWeek: 'Твій внесок: {n}',
    squadInvite: 'Покликати в сквад', squadShare: 'Вступай до нашого клану в Кроунвілі — виграємо тижневий приз Royal Tap разом!',
    noSquad: 'Ти не в клані. Вступи до клану гри — твої тапи підуть у сквад, а трійка кращих за тиждень отримує призи.',
    pickClan: 'Обрати клан', squadMembers: 'Учасники скваду', lastWeek: 'Минулий тиждень', noSquads: 'Цього тижня ще ніхто не тапав — твій клан може бути першим!',
    squadPrize: 'Сквад «{c}» посів #{p} місце за тиждень! Тобі +{n}', dh: '{d} дн {h} год', hm: '{h} год {m} хв',
  },
  es: {
    inGame: 'en el juego', nowPlaying: 'jugando ahora', season: 'Temporada de invierno hasta el {d}',
    energy: 'Energía', tapTab: 'Tap', boostTab: 'Mejoras', topTab: 'Ranking', perTap: 'por tap',
    noEnergy: 'Sin energía: descansa un minuto o usa «Tanque lleno»', crit: '¡CRÍTICO ×10!',
    daily: 'Gratis hoy', fill: 'Tanque lleno', fillD: 'Energía al máximo', back: 'Ciudad', dockHint: '¡Toca la bola!', dockHintAny: '¡Toca!',
    alreadyFull: 'La energía ya está llena: la recarga se guarda, gasta un poco primero', noneLeft: 'No quedan recargas hoy', turbo: 'Cohete', turboD: '×5 puntos, sin gastar energía durante 20 s',
    left: 'quedan {n}', upgrades: 'Mejoras', tap: 'Fuerza del golpe', tapD: '+1 punto por tap', cap: 'Depósito de energía', capD: '+500 de capacidad',
    regen: 'Descanso rápido', regenD: '+0,2 de energía por segundo', bot: 'Sirviente del palacio', botD: 'Acumula puntos mientras no estás en el juego, hasta {h} h. En pantalla no toca', bsNightD: '7 días: el sirviente acumula puntos hasta 8 horas mientras no estás (normalmente 3). Se activa si no lo tienes y se queda al terminar el plazo', bsPassD: 'Hasta el final de la temporada: +25% de puntos por toque, el sirviente acumula puntos hasta 8 horas mientras no estás (se activa si no lo tienes), recargas y cohetes diarios de regalo', bsr_pass_covers_night: 'No hace falta: el Pase de temporada ya incluye al sirviente nocturno',
    skinShop: 'Skins por puntos', skinOwned: 'Tuya ✓', skinGot: '¡«{s}» es tuya! Actívala en la ventana Skins', skinHad: 'Ya tienes esta skin',
    skinNames: { ice: 'Reino de hielo', goth: 'Gótico', cyber: 'Ciberpunk', zone: 'Zona anómala', atlantis: 'Atlántida', coast: 'Costa de neón', istanbul: 'Estambul' },
    lvl: 'niv. {n}', max: 'máx.', bought: 'Comprado', notEnough: 'No hay puntos suficientes', botEarned: 'Mientras no estabas, tu sirviente acumuló: +{n}',
    players: 'Jugadores', clans: 'Escuadrones (clanes)', myRank: 'Tu puesto: {n}', noClan: 'Únete a un clan: tus puntos irán al escuadrón',
    clan: 'Escuadrón: {c}', golden: '¡Copo de nieve dorado! +{n}', goldenMiss: 'Se fue…', crabGold: '¡Atrapaste al cangrejo! +{n}', crabMiss: 'Se escapó…', turboOn: 'COHETE ×5', members: '{n} jug.',
    leagues: { squire: 'Escudero', knight: 'Caballero', baron: 'Barón', count: 'Conde', duke: 'Duque', king: 'Rey' },
    next: 'para {l}: {n}', over: 'La temporada terminó', btn: 'Tap',
    inBall: 'Acumulado: {n} — descansa 2 s para guardarlo', cracking: '¡Se está agrietando! Déjalo enfriar un momento',
    broke: '¡La bola se rompió! Perdido {n}', smashed: '¡La bola rompió la pantalla! Perdido {n}', flock: '¡El farol se rompió y salió la bandada! Perdido {n}', snapped: '¡Un cangrejo cortó la cuerda y cayó la concha! Perdido {n}', nailed: '¡El clavo salió volando y cayó el escudo! Perdido {n}', genie: 'La lámpara se agrietó — perdido {n}', genieSay: '¡Había que frotarla! Ahora todos tus deseos se han esfumado.',
    needAll: 'La lámpara solo cobra vida para quien tiene las seis skins', lampLock: 'Primero 6 skins',
    rub1: '¡Por fin a alguien se le ocurrió frotarla! Te recordaré…', rubAgain: 'Ya te recuerdo. ¡Para, que hace cosquillas!',
    snapWord: '¡CHAC!', brokeRobot: 'Demasiado mecánico: no aguantó. Perdido {n}',
    newBall: 'Nueva bola en {s} s', brokenWait: 'La bola se está reconstruyendo…', newAny: 'Toca de nuevo en {s} s', waitAny: 'Aún no está listo, espera un momento…',
    walker: '¡Atrapaste al Caminante! +{n} en Royal Tap', walkerCd: 'El Caminante ya te dio un regalo: atrápalo la próxima vez', walkerLimit: 'Hoy ya no hay más regalos del Caminante',
    friendsTab: 'Amigos', friendsH: 'Invita a amigos y toquen juntos',
    friendsRule: 'Cuando un amigo haga {t} taps, tú recibes +{b} y él +{f}. Después, el {p}% de sus taps es para ti.',
    invite: 'Invitar', copy: 'Enlace', copied: 'Enlace copiado',
    story: 'A historia', storyText: 'Toca conmigo en Royal Tap 👑 ¡+{f} puntos para empezar! {u}', storyNo: 'Esta versión de Telegram no admite historias desde juegos: actualiza la app',
    shareText: 'Toca conmigo en Royal Tap en Crownville: ¡+{f} puntos para empezar! Pero no lo sobrecalientes 😉',
    fInvited: 'Se unieron', fTapping: 'Tocando', fPaid: 'Contados', fEarned: 'Ganado para ti',
    noFriends: 'Nadie todavía. Envía el enlace a un amigo: el bono llega en cuanto empiece a tocar.', fOk: '✓ contado',
    refIncome: 'Tus amigos tocaron para ti: +{n}', refBonus: 'Bono por invitación: +{n}',
    squadsH: 'Escuadrones de la semana', squadEnds: 'termina en {t}', squadPrizes: 'Premio para cada miembro activo ({m}+ esta semana):',
    mySquad: 'Tu escuadrón', squadActive: 'activos: {n}', myWeek: 'Tu aporte: {n}',
    squadInvite: 'Invitar al escuadrón', squadShare: '¡Únete a nuestro clan en Crownville y ganemos juntos el premio semanal de Royal Tap!',
    noSquad: 'No estás en un clan. Únete a uno: tus taps irán al escuadrón y los 3 mejores de la semana ganan premios.',
    pickClan: 'Elegir clan', squadMembers: 'Miembros del escuadrón', lastWeek: 'Semana pasada', noSquads: 'Nadie ha tocado esta semana: ¡tu clan puede ser el primero!',
    squadPrize: '¡El escuadrón «{c}» quedó #{p} esta semana! +{n} para ti', dh: '{d} d {h} h', hm: '{h} h {m} min',
  },
  pt: {
    inGame: 'no jogo', nowPlaying: 'jogando agora', season: 'Temporada de inverno até {d}',
    energy: 'Energia', tapTab: 'Tap', boostTab: 'Reforços', topTab: 'Ranking', perTap: 'por tap',
    noEnergy: 'Sem energia — descanse um minuto ou use “Tanque cheio”', crit: 'CRÍTICO ×10!',
    daily: 'Grátis hoje', fill: 'Tanque cheio', fillD: 'Energia no máximo', back: 'Cidade', dockHint: 'Toque na bola!', dockHintAny: 'Toque!',
    alreadyFull: 'A energia já está cheia — a recarga foi guardada, gaste um pouco antes', noneLeft: 'Sem mais recargas hoje', turbo: 'Foguete', turboD: '×5 pontos, sem gastar energia por 20 s',
    left: 'restam {n}', upgrades: 'Melhorias', tap: 'Força do golpe', tapD: '+1 ponto por tap', cap: 'Reserva de energia', capD: '+500 de capacidade',
    regen: 'Descanso rápido', regenD: '+0,2 de energia por segundo', bot: 'Servo do palácio', botD: 'Acumula pontos enquanto você está fora do jogo, por até {h} h. Na tela não toca', bsNightD: '7 dias: o servo acumula pontos por até 8 horas enquanto você está fora (normalmente 3). Liga se você não tiver e fica depois do prazo', bsPassD: 'Até o fim da temporada: +25% de pontos por toque, o servo acumula pontos por até 8 horas enquanto você está fora (liga se você não tiver), recargas e foguetes diários de presente', bsr_pass_covers_night: 'Não precisa: o Passe de temporada já inclui o servo noturno',
    skinShop: 'Skins por pontos', skinOwned: 'Sua ✓', skinGot: '“{s}” é sua! Ative na janela Skins', skinHad: 'Você já tem esta skin',
    skinNames: { ice: 'Reino de Gelo', goth: 'Gótico', cyber: 'Cyberpunk', zone: 'Zona Anômala', atlantis: 'Atlântida', coast: 'Costa Neon', istanbul: 'Istambul' },
    lvl: 'nív. {n}', max: 'máx.', bought: 'Comprado', notEnough: 'Pontos insuficientes', botEarned: 'Enquanto você estava fora, seu servo acumulou: +{n}',
    players: 'Jogadores', clans: 'Esquadrões (clãs)', myRank: 'Sua posição: {n}', noClan: 'Entre em um clã — seus pontos vão para o esquadrão',
    clan: 'Esquadrão: {c}', golden: 'Floco de neve dourado! +{n}', goldenMiss: 'Sumiu…', crabGold: 'Você pegou o caranguejo! +{n}', crabMiss: 'Fugiu…', turboOn: 'FOGUETE ×5', members: '{n} jog.',
    leagues: { squire: 'Escudeiro', knight: 'Cavaleiro', baron: 'Barão', count: 'Conde', duke: 'Duque', king: 'Rei' },
    next: 'para {l}: {n}', over: 'A temporada acabou', btn: 'Tap',
    inBall: 'Acumulado: {n} — descanse 2 s para guardar', cracking: 'Está rachando! Deixe esfriar um instante',
    broke: 'A bola quebrou! Perdido {n}', smashed: 'A bola quebrou a tela! Perdido {n}', flock: 'A lanterna quebrou — o bando escapou! Perdido {n}', snapped: 'Um caranguejo cortou a corda — a concha caiu! Perdido {n}', nailed: 'O prego voou — o escudo caiu! Perdido {n}', genie: 'A lâmpada rachou — perdido {n}', genieSay: 'Era só esfregar! Agora todos os seus desejos se foram.',
    needAll: 'A lâmpada só ganha vida para quem tem as seis skins', lampLock: 'Primeiro 6 skins',
    rub1: 'Finalmente alguém pensou em esfregar! Vou me lembrar de você…', rubAgain: 'Já me lembro de você. Pare, isso faz cócegas!',
    snapWord: 'CLAC!', brokeRobot: 'Mecânico demais — não aguentou. Perdido {n}',
    newBall: 'Nova bola em {s} s', brokenWait: 'A bola está sendo refeita…', newAny: 'Toque de novo em {s} s', waitAny: 'Ainda não está pronto — espere um pouco…',
    walker: 'Você pegou o Andarilho! +{n} no Royal Tap', walkerCd: 'O Andarilho já te deu um presente — pegue-o da próxima vez', walkerLimit: 'Sem mais presentes do Andarilho hoje',
    friendsTab: 'Amigos', friendsH: 'Convide amigos — toquem juntos',
    friendsRule: 'Quando um amigo fizer {t} taps, você ganha +{b} e ele +{f}. Depois, {p}% dos taps dele vão para você.',
    invite: 'Convidar', copy: 'Link', copied: 'Link copiado',
    story: 'Nos stories', storyText: 'Toque comigo no Royal Tap 👑 +{f} pontos para começar! {u}', storyNo: 'Stories de jogos não são suportados nesta versão do Telegram — atualize o app',
    shareText: 'Toque comigo no Royal Tap em Crownville — +{f} pontos para começar! Só não superaqueça 😉',
    fInvited: 'Entraram', fTapping: 'Tocando', fPaid: 'Contados', fEarned: 'Ganho para você',
    noFriends: 'Ninguém ainda. Envie o link a um amigo — o bônus chega assim que ele começar a tocar.', fOk: '✓ contado',
    refIncome: 'Seus amigos tocaram para você: +{n}', refBonus: 'Bônus por convite: +{n}',
    squadsH: 'Esquadrões da semana', squadEnds: 'termina em {t}', squadPrizes: 'Prêmio para cada membro ativo ({m}+ na semana):',
    mySquad: 'Seu esquadrão', squadActive: 'ativos: {n}', myWeek: 'Sua parte: {n}',
    squadInvite: 'Convidar para o esquadrão', squadShare: 'Entre no nosso clã em Crownville — vamos ganhar juntos o prêmio semanal do Royal Tap!',
    noSquad: 'Você não está em um clã. Entre em um — seus taps vão para o esquadrão, e os 3 melhores da semana ganham prêmios.',
    pickClan: 'Escolher clã', squadMembers: 'Membros do esquadrão', lastWeek: 'Semana passada', noSquads: 'Ninguém tocou esta semana ainda — seu clã pode ser o primeiro!',
    squadPrize: 'O esquadrão “{c}” ficou em #{p} nesta semana! +{n} para você', dh: '{d} d {h} h', hm: '{h} h {m} min',
  },
  tr: {
    inGame: 'oyunda', nowPlaying: 'şu an oynuyor', season: 'Kış sezonu {d} tarihine kadar',
    energy: 'Enerji', tapTab: 'Tap', boostTab: 'Güçlendirme', topTab: 'Sıralama', perTap: 'tap başına',
    noEnergy: 'Enerji bitti — bir dakika dinlen ya da “Dolu depo” kullan', crit: 'KRİTİK ×10!',
    daily: 'Bugün ücretsiz', fill: 'Dolu depo', fillD: 'Enerji ağzına kadar', back: 'Şehir', dockHint: 'Topa dokun!', dockHintAny: 'Dokun!',
    alreadyFull: 'Enerji zaten dolu — dolum saklandı, önce biraz harca', noneLeft: 'Bugün başka dolum yok', turbo: 'Roket', turboD: '20 sn boyunca ×5 puan, enerji harcamaz',
    left: '{n} kaldı', upgrades: 'Geliştirmeler', tap: 'Vuruş gücü', tapD: 'tap başına +1 puan', cap: 'Enerji deposu', capD: '+500 kapasite',
    regen: 'Hızlı dinlenme', regenD: 'saniyede +0,2 enerji', bot: 'Saray hizmetkârı', botD: 'Sen oyunda yokken {h} saate kadar puan biriktirir. Ekranda dokunmaz', bsNightD: '7 gün: hizmetkâr sen yokken 8 saate kadar puan biriktirir (normalde 3). Yoksa açılır, süre bitince de kalır', bsPassD: 'Sezon sonuna kadar: dokunuş başına +%25 puan, hizmetkâr sen yokken 8 saate kadar puan biriktirir (yoksa açılır), her gün hediye yenileme ve roket', bsr_pass_covers_night: 'Gerek yok: Sezon Geçidi gece hizmetkârını zaten içeriyor',
    skinShop: 'Puanla görünüm', skinOwned: 'Senin ✓', skinGot: '“{s}” artık senin! Görünümler penceresinde aç', skinHad: 'Bu görünüm zaten sende',
    skinNames: { ice: 'Buz Krallığı', goth: 'Gotik', cyber: 'Siberpunk', zone: 'Anomali Bölgesi', atlantis: 'Atlantis', coast: 'Neon Sahil', istanbul: 'İstanbul' },
    lvl: 'sv. {n}', max: 'maks.', bought: 'Satın alındı', notEnough: 'Yeterli puan yok', botEarned: 'Sen yokken hizmetkârın biriktirdi: +{n}',
    players: 'Oyuncular', clans: 'Takımlar (klanlar)', myRank: 'Sıran: {n}', noClan: 'Bir klana katıl — puanların takıma gitsin',
    clan: 'Takım: {c}', golden: 'Altın kar tanesi! +{n}', goldenMiss: 'Kaçtı…', crabGold: 'Yengeci yakaladın! +{n}', crabMiss: 'Kaçtı…', turboOn: 'ROKET ×5', members: '{n} oy.',
    leagues: { squire: 'Silahtar', knight: 'Şövalye', baron: 'Baron', count: 'Kont', duke: 'Dük', king: 'Kral' },
    next: '{l} için: {n}', over: 'Sezon bitti', btn: 'Tap',
    inBall: 'Birikti: {n} — saklamak için 2 sn dinlen', cracking: 'Çatlıyor! Biraz soğumasını bekle',
    broke: 'Top kırıldı! {n} gitti', smashed: 'Top ekranı kırdı! {n} gitti', flock: 'Fener kırıldı — sürü kaçtı! {n} gitti', snapped: 'Yengeç ipi kesti — kabuk düştü! {n} gitti', nailed: 'Çivi fırladı — kalkan düştü! {n} gitti', genie: 'Lamba çatladı — {n} gitti', genieSay: 'Ovalaman gerekirdi! Şimdi tüm dileklerin uçup gitti.',
    needAll: 'Lamba yalnızca altı görünümün hepsine sahip olana canlanır', lampLock: 'Önce 6 görünüm',
    rub1: 'Sonunda biri ovalamayı akıl etti! Seni unutmayacağım…', rubAgain: 'Seni zaten hatırlıyorum. Yeter, gıdıklanıyorum!',
    snapWord: 'ÇAT!', brokeRobot: 'Fazla robot gibi — dayanamadı. {n} gitti',
    newBall: 'Yeni top {s} sn sonra', brokenWait: 'Top yeniden yapılıyor…', newAny: '{s} sn sonra tekrar dokun', waitAny: 'Henüz hazır değil — biraz bekle…',
    walker: 'Yürüyeni yakaladın! Royal Tap’e +{n}', walkerCd: 'Yürüyen sana zaten hediye verdi — bir dahaki sefere yakala', walkerLimit: 'Bugün başka Yürüyen hediyesi yok',
    friendsTab: 'Arkadaşlar', friendsH: 'Arkadaşlarını çağır — birlikte dokunun',
    friendsRule: 'Arkadaşın {t} tap yapınca sana +{b}, ona +{f}. Sonra dokunuşlarının %{p} kadarı sana.',
    invite: 'Davet et', copy: 'Bağlantı', copied: 'Bağlantı kopyalandı',
    story: 'Hikâyeye', storyText: 'Royal Tap’te benimle dokun 👑 Başlangıçta +{f} puan! {u}', storyNo: 'Bu Telegram sürümü oyunlardan hikâyeyi desteklemiyor — uygulamayı güncelle',
    shareText: 'Crownville’de Royal Tap’te benimle dokun — başlangıçta +{f} puan! Sakın aşırı ısıtma 😉',
    fInvited: 'Katılan', fTapping: 'Dokunan', fPaid: 'Sayılan', fEarned: 'Sana kazandırdı',
    noFriends: 'Henüz kimse yok. Bağlantıyı bir arkadaşına gönder — dokunmaya başlar başlamaz bonus gelir.', fOk: '✓ sayıldı',
    refIncome: 'Arkadaşların senin için dokundu: +{n}', refBonus: 'Davet bonusu: +{n}',
    squadsH: 'Haftanın takımları', squadEnds: '{t} sonra bitiyor', squadPrizes: 'Her aktif üyeye ödül (bu hafta {m}+):',
    mySquad: 'Takımın', squadActive: 'aktif: {n}', myWeek: 'Payın: {n}',
    squadInvite: 'Takıma davet et', squadShare: 'Crownville’de klanımıza katıl — Royal Tap haftalık ödülünü birlikte kazanalım!',
    noSquad: 'Bir klanda değilsin. Oyunda bir klana katıl — dokunuşların takıma gitsin, haftanın ilk 3’ü ödül kazanır.',
    pickClan: 'Klan seç', squadMembers: 'Takım üyeleri', lastWeek: 'Geçen hafta', noSquads: 'Bu hafta henüz kimse dokunmadı — klanın birinci olabilir!',
    squadPrize: '“{c}” takımı bu hafta #{p} oldu! Sana +{n}', dh: '{d} g {h} sa', hm: '{h} sa {m} dk',
  },
  ar: {
    inGame: 'في اللعبة', nowPlaying: 'يلعبون الآن', season: 'الموسم الشتوي حتى {d}',
    energy: 'الطاقة', tapTab: 'نقر', boostTab: 'تعزيزات', topTab: 'الترتيب', perTap: 'لكل نقرة',
    noEnergy: 'نفدت الطاقة — استرح دقيقة أو استخدم «خزان ممتلئ»', crit: 'ضربة حرجة ×10!',
    daily: 'مجانًا اليوم', fill: 'خزان ممتلئ', fillD: 'الطاقة حتى الحد الأقصى', back: 'المدينة', dockHint: 'انقر الكرة!', dockHintAny: 'انقر!',
    alreadyFull: 'الطاقة ممتلئة بالفعل — حُفظت التعبئة، أنفق القليل أولًا', noneLeft: 'لا توجد تعبئات أخرى اليوم', turbo: 'صاروخ', turboD: '×5 نقاط دون استهلاك الطاقة لمدة 20 ث',
    left: 'متبقٍ {n}', upgrades: 'ترقيات', tap: 'قوة الضربة', tapD: '+1 نقطة لكل نقرة', cap: 'مخزن الطاقة', capD: '+500 سعة',
    regen: 'راحة سريعة', regenD: '+0.2 طاقة في الثانية', bot: 'خادم القصر', botD: 'يجمع النقاط أثناء غيابك عن اللعبة حتى {h} س. لا ينقر على الشاشة أثناء لعبك', bsNightD: '7 أيام: يجمع الخادم النقاط حتى 8 ساعات أثناء غيابك (عادةً 3). يُفعَّل إن لم يكن لديك ويبقى بعد انتهاء المدة', bsPassD: 'حتى نهاية الموسم: +25% نقاط لكل نقرة، يجمع الخادم النقاط حتى 8 ساعات أثناء غيابك (يُفعَّل إن لم يكن لديك)، وتعبئات وصواريخ يومية هدية', bsr_pass_covers_night: 'غير لازم: تصريح الموسم يشمل الخادم الليلي بالفعل',
    skinShop: 'مظاهر مقابل النقاط', skinOwned: 'لك ✓', skinGot: '«{s}» أصبح لك! فعّله في نافذة المظاهر', skinHad: 'هذا المظهر لديك بالفعل',
    skinNames: { ice: 'مملكة الجليد', goth: 'قوطي', cyber: 'سايبربانك', zone: 'المنطقة الشاذة', atlantis: 'أطلانتس', coast: 'ساحل النيون', istanbul: 'إسطنبول' },
    lvl: 'مستوى {n}', max: 'الأقصى', bought: 'تم الشراء', notEnough: 'نقاط غير كافية', botEarned: 'أثناء غيابك جمع خادمك: +{n}',
    players: 'اللاعبون', clans: 'الفرق (العشائر)', myRank: 'ترتيبك: {n}', noClan: 'انضم إلى عشيرة — تذهب نقاطك إلى الفريق',
    clan: 'الفريق: {c}', golden: 'ندفة ثلج ذهبية! +{n}', goldenMiss: 'اختفت…', crabGold: 'أمسكت السلطعون! +{n}', crabMiss: 'هرب…', turboOn: 'صاروخ ×5', members: '{n} لاعب',
    leagues: { squire: 'حامل السلاح', knight: 'فارس', baron: 'بارون', count: 'كونت', duke: 'دوق', king: 'ملك' },
    next: 'إلى {l}: {n}', over: 'انتهى الموسم', btn: 'نقر',
    inBall: 'تراكم: {n} — استرح ثانيتين للاحتفاظ به', cracking: 'يتشقق! دعه يبرد قليلًا',
    broke: 'انكسرت الكرة! ضاع {n}', smashed: 'كسرت الكرة الشاشة! ضاع {n}', flock: 'انكسر الفانوس وخرج السرب! ضاع {n}', snapped: 'قطع السلطعون الحبل وسقطت الصدفة! ضاع {n}', nailed: 'طار المسمار وسقط الدرع! ضاع {n}', genie: 'تشقق المصباح — ضاع {n}', genieSay: 'كان عليك أن تفركه! الآن احترقت كل أمنياتك.',
    needAll: 'لا يدبّ في المصباح الحياة إلا لمن يملك المظاهر الستة', lampLock: '6 مظاهر أولًا',
    rub1: 'أخيرًا خطر لأحدهم أن يفركه! سأتذكرك…', rubAgain: 'أتذكرك بالفعل. توقف، هذا يدغدغ!',
    snapWord: 'طَق!', brokeRobot: 'نقر آلي جدًا — لم يتحمل. ضاع {n}',
    newBall: 'كرة جديدة بعد {s} ث', brokenWait: 'يجري إصلاح الكرة…', newAny: 'انقر مجددًا بعد {s} ث', waitAny: 'ليس جاهزًا بعد — انتظر قليلًا…',
    walker: 'أمسكت السائر! +{n} في Royal Tap', walkerCd: 'سبق أن أعطاك السائر هدية — أمسكه في المرة القادمة', walkerLimit: 'لا مزيد من هدايا السائر اليوم',
    friendsTab: 'الأصدقاء', friendsH: 'ادعُ أصدقاءك — انقروا معًا',
    friendsRule: 'عندما يصل صديقك إلى {t} نقرة تحصل أنت على +{b} وهو على +{f}. بعدها {p}٪ من نقراته لك.',
    invite: 'دعوة', copy: 'رابط', copied: 'تم نسخ الرابط',
    story: 'إلى القصة', storyText: 'انقر معي في Royal Tap 👑 +{f} نقطة للبداية! {u}', storyNo: 'هذا الإصدار من تيليجرام لا يدعم القصص من الألعاب — حدّث التطبيق',
    shareText: 'انقر معي في Royal Tap في كراونفيل — +{f} نقطة للبداية! فقط لا تسخّنه أكثر من اللازم 😉',
    fInvited: 'انضموا', fTapping: 'ينقرون', fPaid: 'محتسب', fEarned: 'كسبوا لك',
    noFriends: 'لا أحد بعد. أرسل الرابط إلى صديق — تصل المكافأة فور أن يبدأ النقر.', fOk: '✓ محتسب',
    refIncome: 'نقر أصدقاؤك لك: +{n}', refBonus: 'مكافأة الدعوة: +{n}',
    squadsH: 'فرق الأسبوع', squadEnds: 'ينتهي بعد {t}', squadPrizes: 'جائزة لكل عضو نشط ({m}+ هذا الأسبوع):',
    mySquad: 'فريقك', squadActive: 'نشطون: {n}', myWeek: 'مساهمتك: {n}',
    squadInvite: 'دعوة إلى الفريق', squadShare: 'انضم إلى عشيرتنا في كراونفيل — لنفز معًا بجائزة Royal Tap الأسبوعية!',
    noSquad: 'أنت لست في عشيرة. انضم إلى عشيرة في اللعبة — تذهب نقراتك إلى الفريق، ويفوز أفضل 3 فرق في الأسبوع بجوائز.',
    pickClan: 'اختر عشيرة', squadMembers: 'أعضاء الفريق', lastWeek: 'الأسبوع الماضي', noSquads: 'لم ينقر أحد هذا الأسبوع بعد — يمكن لعشيرتك أن تكون الأولى!',
    squadPrize: 'حلّ فريق «{c}» في المركز #{p} هذا الأسبوع! +{n} لك', dh: '{d} ي {h} س', hm: '{h} س {m} د',
  },
};
const TXT_ALL = { ru: TXT.ru, en: TXT.en, uk: { ...TXT.ru, ...TXT_MORE.uk, ...TAPPER_MORE.uk } };
for (const l of ['es', 'pt', 'tr', 'ar']) TXT_ALL[l] = { ...TXT.en, ...TXT_MORE[l], ...TAPPER_MORE[l] };
const pickTxt = (lang) => TXT_ALL[lang] || TXT.en;
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => (v[k] ?? ''));

function useTxt() {
  const { lang } = useT();
  return pickTxt(lang);
}

// Трещины поверх шара: проявляются по мере нагрева (0..100).
function Cracks({ level }) {
  const op = (from) => Math.max(0, Math.min(1, (level - from) / 15));
  const D = [
    [30, 'M100 128 L86 110 L92 96 L78 80 M86 110 L66 112'],
    [50, 'M100 128 L124 116 L132 92 L150 84 M124 116 L146 132 L168 128'],
    [65, 'M100 128 L96 156 L110 176 L102 204 M96 156 L72 166 L52 160'],
    [80, 'M100 128 L70 136 L48 128 L30 140 M124 116 L118 70 L128 48 M110 176 L140 186 L160 176'],
  ];
  return (
    <svg viewBox="0 0 200 230" className="tp-cracks" aria-hidden="true">
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        {D.map(([f, d]) => (
          <g key={f} style={{ opacity: op(f) }}>
            <path d={d} stroke="#2a0005" strokeWidth="6" opacity=".55" />
            <path d={d} stroke="#fff" strokeWidth="2.8" />
          </g>
        ))}
      </g>
    </svg>
  );
}

// Пойманный Ходок (зовётся из GardenWalker на главном экране).
export async function catchWalkerPrize(lang) {
  const T = pickTxt(lang);
  const j = await api('/walker', {}).catch(() => null);
  let text, kind = 'gold';
  if (j && j.ok !== false && j.walker) { text = fill(T.walker, { n: fmt(j.walker) }); haptic('heavy'); }
  else if (j && j.error === 'walker_day_limit') { text = T.walkerLimit; kind = ''; }
  else { text = T.walkerCd; kind = ''; }
  const el = document.createElement('div');
  el.className = `tp-walker-toast tp-toast--${kind}`;
  if (kind === 'gold') { const g = document.createElement('img'); g.className = 'tp-ic'; g.src = '/assets/tapper/ic/gift.webp'; g.alt = ''; el.appendChild(g); }
  el.appendChild(document.createTextNode(text));
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3200);
  return j;
}

async function api(path, body) {
  const h = { 'Content-Type': 'application/json' };
  try { const d = window.Telegram?.WebApp?.initData; if (d) h['X-Telegram-Init-Data'] = d; } catch { /* */ }
  const r = await fetch('/api/tapper' + path, {
    method: body ? 'POST' : 'GET', headers: h, cache: 'no-store', body: body ? JSON.stringify(body) : undefined,
  });
  const j = await trResponse(await r.json().catch(() => ({ ok: false, error: 'bad_response' })));
  if (!r.ok && j.ok !== false) j.ok = false;
  return j;
}
const haptic = (kind = 'light') => {
  try { window.Telegram?.WebApp?.HapticFeedback?.impactOccurred(kind); } catch { /* */ }
};
// Поделиться ссылкой через окно «Переслать» Телеграма.
const shareLink = (url, text) => {
  const u = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
  const tg = window.Telegram?.WebApp;
  if (tg && tg.initData && typeof tg.openTelegramLink === 'function') tg.openTelegramLink(u); else window.open(u, '_blank');
};
// Приглашение с картинкой (Олег 08.12): сервер готовит сообщение-открытку (savePreparedInlineMessage),
// Телеграм показывает окно выбора чата (WebApp.shareMessage, Bot API 8.0). Нет поддержки или ошибка — обычная ссылка.
// Сторис (Олег 08.12): вертикальная открытка 1080×1920 + текст со ссылкой (обычным пользователям ссылка
// только в тексте, до 200 знаков); у Premium — ещё и кнопка-виджет со ссылкой на картинке.
function shareStory(url, text, lang) {
  const tg = window.Telegram?.WebApp;
  if (!tg || typeof tg.shareToStory !== 'function' || !tg.isVersionAtLeast?.('7.8')) return false;
  const params = { text: text.slice(0, 200) };
  if (tg.initDataUnsafe?.user?.is_premium) params.widget_link = { url, name: 'Royal Tap' };
  try { tg.shareToStory(`${location.origin}/assets/tapper/invite/story-friend-${lang}.jpg`, params); return true; } catch { return false; }
}
async function shareInvite(kind, url, text, lang) {
  const tg = window.Telegram?.WebApp;
  if (tg && tg.initData && typeof tg.shareMessage === 'function' && tg.isVersionAtLeast?.('8.0')) {
    const j = await api('/invite-msg', { kind, lang }).catch(() => null);
    if (j && j.ok && j.id) {
      try { tg.shareMessage(j.id); return; } catch { /* ниже — обычная ссылка */ }
    }
  }
  shareLink(url, text);
}
const copyText = async (t) => {
  try { await navigator.clipboard.writeText(t); return true; } catch { /* */ }
  try {
    const a = document.createElement('textarea'); a.value = t; a.style.position = 'fixed'; a.style.opacity = '0';
    document.body.appendChild(a); a.select(); const ok = document.execCommand('copy'); a.remove(); return ok;
  } catch { return false; }
};
const leftTime = (T, iso) => {
  const ms = Math.max(0, Date.parse(iso) - Date.now());
  const d = Math.floor(ms / 864e5), h = Math.floor((ms % 864e5) / 36e5), m = Math.floor((ms % 36e5) / 6e4);
  return d > 0 ? fill(T.dh, { d, h }) : fill(T.hm, { h, m });
};

// ── Предмет для тапа: настоящий стеклянный шар (арт Flow, 07.12) — три слоя:
// целый, лёгкие трещины, паутина трещин; трещины проявляются по нагреву.
const BALL = ['/assets/tapper/ball-0.webp', '/assets/tapper/ball-1.webp', '/assets/tapper/ball-2.webp'];
function GlassBall({ crack }) {
  const k = (a, b) => Math.max(0, Math.min(1, (crack - a) / (b - a)));
  return (
    <div className="tp-glass">
      <img src={BALL[0]} alt="" draggable={false} />
      <img src={BALL[1]} alt="" draggable={false} style={{ opacity: k(20, 50) }} />
      <img src={BALL[2]} alt="" draggable={false} style={{ opacity: k(50, 88) }} />
      <i className="tp-glass-shine" />
    </div>
  );
}
// Свой предмет для тапа в каждом скине (Олег 08.12; арт Flow, три стадии трещин на одном листе):
// лёд — стеклянный шар с бантом, остальные — /assets/tapper/obj/<kind>-0..2.webp (600×720, ушко сверху).
// Звук без файлов (WebAudio): ничего не качаем, синтез занимает доли миллисекунды.
// Контекст создаём на первом тапе (жест пользователя), иначе мобильные браузеры держат его на паузе.
let AC = null;
function audioUnlock() {
  try {
    if (!AC) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return; AC = new C(); }
    if (AC.state === 'suspended') AC.resume();
  } catch { /* без звука */ }
}
function noiseBuf(sec) {
  const b = AC.createBuffer(1, Math.floor(AC.sampleRate * sec), AC.sampleRate);
  const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
function sndWhoosh() { // шар уходит вдаль и разгоняется обратно
  if (!AC) return;
  try {
    const t = AC.currentTime, src = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain();
    src.buffer = noiseBuf(0.5); f.type = 'bandpass'; f.Q.value = 1.2;
    f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(2400, t + 0.42);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + 0.38); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.48);
    src.connect(f).connect(g).connect(AC.destination); src.start(t); src.stop(t + 0.5);
  } catch { /* */ }
}
function sndGlass() { // глухой удар + треск стекла + звон осколков
  if (!AC) return;
  try {
    const t = AC.currentTime, out = AC.createGain(); out.gain.value = 0.8; out.connect(AC.destination);
    const o = AC.createOscillator(), og = AC.createGain();
    o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.25);
    og.gain.setValueAtTime(0.9, t); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(og).connect(out); o.start(t); o.stop(t + 0.32);
    const n = AC.createBufferSource(), hp = AC.createBiquadFilter(), ng = AC.createGain();
    n.buffer = noiseBuf(0.7); hp.type = 'highpass'; hp.frequency.value = 2200;
    ng.gain.setValueAtTime(0.7, t); ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    n.connect(hp).connect(ng).connect(out); n.start(t); n.stop(t + 0.7);
    for (let i = 0; i < 7; i++) {
      const at = t + 0.04 + Math.random() * 0.55, p = AC.createOscillator(), pg = AC.createGain();
      p.type = 'sine'; p.frequency.value = 2600 + Math.random() * 3800;
      pg.gain.setValueAtTime(0.0001, at); pg.gain.exponentialRampToValueAtTime(0.12, at + 0.005); pg.gain.exponentialRampToValueAtTime(0.0001, at + 0.09);
      p.connect(pg).connect(out); p.start(at); p.stop(at + 0.1);
    }
  } catch { /* */ }
}

function sndFlock() { // хлопанье крыльев стаи + писк мышей
  if (!AC) return;
  try {
    const t0 = AC.currentTime, out = AC.createGain(); out.gain.value = 0.55; out.connect(AC.destination);
    const nb = noiseBuf(0.06);
    for (let i = 0; i < 26; i++) {
      const at = t0 + i * 0.055 + Math.random() * 0.03, s = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain();
      s.buffer = nb; f.type = 'bandpass'; f.frequency.value = 500 + Math.random() * 700; f.Q.value = 0.9;
      const v = 0.25 + 0.6 * Math.min(1, i / 16);  // стая приближается — громче
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(v, at + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
      s.connect(f).connect(g).connect(out); s.start(at); s.stop(at + 0.06);
    }
    for (let i = 0; i < 4; i++) {
      const at = t0 + 0.2 + Math.random() * 1.2, o = AC.createOscillator(), g = AC.createGain();
      o.type = 'triangle'; o.frequency.setValueAtTime(5200 + Math.random() * 1500, at); o.frequency.exponentialRampToValueAtTime(3400, at + 0.07);
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.06, at + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.08);
      o.connect(g).connect(out); o.start(at); o.stop(at + 0.09);
    }
  } catch { /* */ }
}

function sndSnap() { // резкий «КЛАЦ» створок: щелчок + деревянный резонанс + глухой удар
  if (!AC) return;
  try {
    const t = AC.currentTime, out = AC.createGain(); out.gain.value = 1; out.connect(AC.destination);
    const c = AC.createBufferSource(), ch = AC.createBiquadFilter(), cg = AC.createGain();
    c.buffer = noiseBuf(0.03); ch.type = 'highpass'; ch.frequency.value = 1800;
    cg.gain.setValueAtTime(1, t); cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.025);
    c.connect(ch).connect(cg).connect(out); c.start(t); c.stop(t + 0.03);
    [[950, 7, 0.14, 0.9], [2300, 9, 0.07, 0.4]].forEach(([fr, q, len, v]) => {
      const n = AC.createBufferSource(), bp = AC.createBiquadFilter(), g = AC.createGain();
      n.buffer = noiseBuf(len); bp.type = 'bandpass'; bp.frequency.value = fr; bp.Q.value = q;
      g.gain.setValueAtTime(v * 2.5, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      n.connect(bp).connect(g).connect(out); n.start(t); n.stop(t + len);
    });
    const o = AC.createOscillator(), og = AC.createGain();
    o.frequency.setValueAtTime(180, t); o.frequency.exponentialRampToValueAtTime(55, t + 0.12);
    og.gain.setValueAtTime(0.9, t); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
    o.connect(og).connect(out); o.start(t); o.stop(t + 0.16);
  } catch { /* */ }
}
function tick(at, fr, len, v, q = 4, out = AC.destination) {
  const n = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain();
  n.buffer = noiseBuf(len); f.type = 'bandpass'; f.frequency.value = fr; f.Q.value = q;
  g.gain.setValueAtTime(v, at); g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  n.connect(f).connect(g).connect(out); n.start(at); n.stop(at + len);
}
function sndScuttle() { // металлические лапки краба: быстрые «тик-тик»
  if (!AC) return;
  try { const t = AC.currentTime; for (let i = 0; i < 12; i++) tick(t + i * 0.06 + Math.random() * 0.015, 3000 + Math.random() * 1500, 0.025, 0.35, 6); } catch { /* */ }
}
function sndSnip() { // «чик» клешни-ножниц
  if (!AC) return;
  try {
    const t = AC.currentTime; tick(t, 4200, 0.05, 1.2, 3); tick(t + 0.045, 6500, 0.04, 0.8, 3);
    const o = AC.createOscillator(), g = AC.createGain(); o.frequency.value = 3100;
    g.gain.setValueAtTime(0.15, t + 0.04); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g).connect(AC.destination); o.start(t + 0.04); o.stop(t + 0.32);
  } catch { /* */ }
}
function sndFall() { // свист падения вниз
  if (!AC) return;
  try {
    const t = AC.currentTime, o = AC.createOscillator(), g = AC.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(1400, t); o.frequency.exponentialRampToValueAtTime(220, t + 0.9);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.1); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.95);
    o.connect(g).connect(AC.destination); o.start(t); o.stop(t + 1);
  } catch { /* */ }
}
function sndGlitch() { // цифровой треск: рваный «квадрат» со скачущей частотой
  if (!AC) return;
  try {
    const t = AC.currentTime, o = AC.createOscillator(), g = AC.createGain();
    o.type = 'square';
    for (let i = 0; i < 18; i++) o.frequency.setValueAtTime(60 + Math.random() * 900, t + i * 0.05);
    for (let i = 0; i < 18; i++) g.gain.setValueAtTime(Math.random() < 0.3 ? 0 : 0.12, t + i * 0.05);
    g.gain.setValueAtTime(0.0001, t + 0.92);
    o.connect(g).connect(AC.destination); o.start(t); o.stop(t + 0.95);
  } catch { /* */ }
}
// встряска (один короткий WAAPI-ролик). 11.12: трясём корни тапалки [data-tp-jolt], НЕ body —
// transform на body делает его опорой для position:fixed, и экран на долю секунды пропадал.
function jolt(px) {
  try {
    document.querySelectorAll('[data-tp-jolt]').forEach((el) => el.animate([
      { transform: 'none' }, { transform: `translate(${-px}px, ${px * 0.6}px)` }, { transform: `translate(${px * 0.8}px, ${-px * 0.5}px)` },
      { transform: `translate(${-px * 0.4}px, ${px * 0.3}px)` }, { transform: 'none' },
    ], { duration: 280, easing: 'ease-out' }));
  } catch { /* */ }
}
// Киберпанк: экран «сыплется» полосами помех (циан/пурпур), сканлайны.
function Glitch() {
  const bars = useMemo(() => Array.from({ length: 16 }, () => ({
    top: (Math.random() * 100).toFixed(1) + '%', height: (1 + Math.random() * 9).toFixed(1) + '%',
    '--gx': ((Math.random() - 0.5) * 60).toFixed(0) + 'px',
    background: Math.random() < 0.5 ? 'rgba(0,255,240,.55)' : 'rgba(255,0,200,.5)',
    animationDelay: (Math.random() * 0.5).toFixed(2) + 's', animationDuration: (0.12 + Math.random() * 0.2).toFixed(2) + 's',
  })), []);
  return (
    <div className="tp-glitch" aria-hidden="true">
      {bars.map((st, i) => <i key={i} style={st} />)}
    </div>
  );
}

function sndGenie() { // волшебный звон вверх + «вдох» дыма
  if (!AC) return;
  try {
    const t = AC.currentTime, out = AC.createGain(); out.gain.value = 0.7; out.connect(AC.destination);
    [523, 659, 784, 988, 1175, 1568, 1976].forEach((fr, i) => {
      const at = t + i * 0.09, o = AC.createOscillator(), g = AC.createGain();
      o.type = 'sine'; o.frequency.value = fr;
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.16, at + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.7);
      o.connect(g).connect(out); o.start(at); o.stop(at + 0.72);
    });
    const n = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain();
    n.buffer = noiseBuf(1.6); f.type = 'lowpass'; f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(1800, t + 1.2);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.5); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
    n.connect(f).connect(g).connect(out); n.start(t); n.stop(t + 1.6);
  } catch { /* */ }
}
// Стамбул (Олег 08.12): лампа Аладдина треснула — из носика вырывается дым джинна, закручивается и тает, золотые искры.
function Genie({ x, y, say, long }) {
  const puffs = useMemo(() => Array.from({ length: 22 }, (_, i) => {
    const s = 60 + Math.random() * 120;
    return {
      width: s + 'px', height: s + 'px', left: x + 'px', top: y + 'px', marginLeft: -s / 2 + 'px', marginTop: -s / 2 + 'px',
      '--dx': ((Math.random() - 0.5) * 260 + (i % 2 ? 60 : -60)).toFixed(0) + 'px', '--dy': (-200 - Math.random() * 380).toFixed(0) + 'px',
      '--rot': ((Math.random() - 0.5) * 540).toFixed(0) + 'deg',
      background: `radial-gradient(circle, ${['rgba(140,70,230,.85)', 'rgba(40,190,230,.75)', 'rgba(220,80,200,.7)'][i % 3]}, rgba(120,60,200,0) 70%)`,
      animationDelay: (i * 0.05).toFixed(2) + 's', animationDuration: (1.7 + Math.random() * 0.8).toFixed(2) + 's',
    };
  }), [x, y]);
  const sparks = useMemo(() => Array.from({ length: 26 }, () => ({
    left: x + 'px', top: y + 'px', '--dx': ((Math.random() - 0.5) * 340).toFixed(0) + 'px', '--dy': (-120 - Math.random() * 420).toFixed(0) + 'px',
    animationDelay: (0.1 + Math.random() * 0.7).toFixed(2) + 's',
  })), [x, y]);
  return (
    <div className={`tp-genie ${long ? 'tp-genie--long' : ''}`} aria-hidden="true">
      {puffs.map((st, i) => <i key={'p' + i} className="tp-genie-puff" style={st} />)}
      {sparks.map((st, i) => <b key={'s' + i} className="tp-genie-spark" style={st}>✦</b>)}
      {/* Олег 08.12: из дыма вылезает джинн и говорит игроку */}
      {/* 08.12: на телефоне джинн стоял слишком высоко — облачко уходило за верх экрана. Держим его ниже середины. */}
      <div className="tp-genie-who" style={{ left: Math.min(Math.max(x + 40, window.innerWidth * 0.5 - 40), window.innerWidth * 0.5 + 40) + 'px', top: Math.min(Math.max(y - 40, window.innerHeight * 0.6), window.innerHeight * 0.66) + 'px' }}>
        <div className="tp-genie-say">{say}</div>
        <img src="/assets/tapper/genie.webp" alt="" draggable={false} />
      </div>
    </div>
  );
}

// Стая из разбитого готического фонаря: летят из фонаря прямо на зрителя (растут), экран темнеет.
// Картинки — уже нарисованные для скина goth (2–4 КБ каждая).
const FLYERS = ['bat-1', 'bat-2', 'bat-3', 'raven-1', 'raven-2'].map((n) => `/assets/skins/goth/scene/${n}.webp`);
function Swarm({ x, y }) {
  const birds = useMemo(() => {
    const w = window.innerWidth, h = window.innerHeight;
    return Array.from({ length: 42 }, (_, i) => {
      const raven = Math.random() < 0.35;
      const size = (raven ? 150 : 110) + Math.random() * (raven ? 140 : 110);
      // цель — по всему экрану, плотнее к центру (там «удар в стекло»)
      const tx = w * (0.5 + (Math.random() - 0.5) * (i < 14 ? 0.6 : 1.3));
      const ty = h * (0.45 + (Math.random() - 0.5) * (i < 14 ? 0.5 : 1.2));
      return {
        src: FLYERS[raven ? 3 + (i % 2) : i % 3], size,
        style: {
          width: size + 'px', marginLeft: -size / 2 + 'px', marginTop: -size / 2 + 'px',
          '--x0': x + 'px', '--y0': y + 'px', '--x1': tx.toFixed(0) + 'px', '--y1': ty.toFixed(0) + 'px',
          '--r': ((Math.random() - 0.5) * 50).toFixed(0) + 'deg', '--flip': Math.random() < 0.5 ? -1 : 1,
          animationDelay: (Math.random() * 0.55).toFixed(2) + 's', animationDuration: (1.1 + Math.random() * 0.4).toFixed(2) + 's',
        },
        flap: (0.09 + Math.random() * 0.07).toFixed(2) + 's',
      };
    });
  }, [x, y]);
  return (
    <div className="tp-swarm" aria-hidden="true">
      <div className="tp-swarm-dark" />
      {/* две вороны после удара «сидят» на треснувшем стекле и улетают */}
      <img className="tp-perch" src={FLYERS[3]} alt="" draggable={false} style={{ left: '22%', top: '30%', '--fx': '-70vw', '--fy': '-40vh' }} />
      <img className="tp-perch" src={FLYERS[4]} alt="" draggable={false} style={{ left: '58%', top: '52%', '--fx': '60vw', '--fy': '-55vh', '--flip': -1, animationDelay: '.12s' }} />
      {birds.map((b, i) => (
        <div key={i} className="tp-flyer" style={b.style}>
          <img src={b.src} alt="" draggable={false} style={{ animationDuration: b.flap }} />
        </div>
      ))}
    </div>
  );
}

// Кованый гвоздь из щита (классика, Олег 11.12): вылетает, крутится и летит остриём в экран — втыкается в стекло.
function Nail({ x0, y0, x1, y1 }) {
  const style = { '--x0': x0 + 'px', '--y0': y0 + 'px', '--x1': x1 + 'px', '--y1': y1 + 'px', '--xm': ((x0 + x1) / 2 + (x1 > x0 ? 60 : -60)) + 'px', '--ym': (Math.min(y0, y1) - 70) + 'px' };
  return (
    <div className="tp-nail" aria-hidden="true">
      <div className="tp-nail-fly" style={style}>
        <svg viewBox="0 0 40 160" width="40" height="160">
          <defs>
            <linearGradient id="tpNailShaft" x1="0" x2="1"><stop offset="0" stopColor="#2b2622" /><stop offset=".45" stopColor="#8d857c" /><stop offset=".6" stopColor="#5a524a" /><stop offset="1" stopColor="#1d1916" /></linearGradient>
            <linearGradient id="tpNailHead" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#9a9187" /><stop offset=".5" stopColor="#4a433c" /><stop offset="1" stopColor="#221e1a" /></linearGradient>
          </defs>
          <path d="M13 20 L27 20 L24 128 L20 158 L16 128 Z" fill="url(#tpNailShaft)" stroke="#120f0c" strokeWidth="1" />
          <path d="M16 40 l8 2 M16 70 l8 -2 M17 100 l6 2" stroke="#2a2420" strokeWidth="1.4" opacity=".7" />
          <path d="M3 6 Q20 -2 37 6 L35 21 Q20 25 5 21 Z" fill="url(#tpNailHead)" stroke="#120f0c" strokeWidth="1.2" />
          <path d="M9 9 l7 -3 M21 6 l8 2 M10 16 l20 0" stroke="#b8ada0" strokeWidth="1" opacity=".55" />
        </svg>
      </div>
      <i className="tp-nail-dust" style={{ left: x1 + 'px', top: y1 + 'px' }} />
    </div>
  );
}

// «Лопнувшее стекло смартфона» от удара шара-бабы (скин сталкера): лучи от точки удара + кольца между ними.
function ScreenCrack({ x, y }) {
  const w = window.innerWidth, h = window.innerHeight;
  const g = useMemo(() => {
    const rnd = (a, b) => a + Math.random() * (b - a);
    const N = 15, far = Math.hypot(w, h);
    const rays = [];
    for (let i = 0; i < N; i++) {
      let a = (i / N) * Math.PI * 2 + rnd(-0.18, 0.18);
      const len = far * rnd(0.45, 1.05), step = len / 10;
      const pts = [[x, y]]; let px = x, py = y;
      for (let k = 0; k < 10; k++) {
        a += rnd(-0.22, 0.22);
        px += Math.cos(a) * step * rnd(0.6, 1.3); py += Math.sin(a) * step * rnd(0.6, 1.3);
        pts.push([px, py]);
      }
      rays.push(pts);
    }
    const lines = rays.map((p) => p.map((q) => q.map((v) => v.toFixed(1)).join(',')).join(' '));
    // ветки от лучей
    rays.forEach((p) => {
      for (let k = 2; k < 9; k += 3) {
        if (Math.random() < 0.55) continue;
        const [bx, by] = p[k]; const [nx, ny] = p[k + 1];
        const a = Math.atan2(ny - by, nx - bx) + (Math.random() < 0.5 ? -1 : 1) * rnd(0.5, 0.9);
        const l = rnd(30, 110);
        lines.push(`${bx.toFixed(1)},${by.toFixed(1)} ${(bx + Math.cos(a) * l * 0.5).toFixed(1)},${(by + Math.sin(a) * l * 0.5 + rnd(-6, 6)).toFixed(1)} ${(bx + Math.cos(a) * l).toFixed(1)},${(by + Math.sin(a) * l).toFixed(1)}`);
      }
    });
    // кольца: соединяем соседние лучи на одном шаге (не все — стекло бьётся неровно)
    [1, 2, 4].forEach((k) => {
      for (let i = 0; i < N; i++) {
        if (k > 1 && Math.random() < 0.35) continue;
        const a = rays[i][k], b = rays[(i + 1) % N][k];
        lines.push(`${a[0].toFixed(1)},${a[1].toFixed(1)} ${((a[0] + b[0]) / 2 + rnd(-5, 5)).toFixed(1)},${((a[1] + b[1]) / 2 + rnd(-5, 5)).toFixed(1)} ${b[0].toFixed(1)},${b[1].toFixed(1)}`);
      }
    });
    return lines;
  }, [x, y, w, h]);
  return (
    <div className="tp-screencrack" aria-hidden="true">
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
        <defs>
          <radialGradient id="tpScr">
            <stop offset="0" stopColor="#fff" stopOpacity=".95" /><stop offset=".35" stopColor="#dfe8ee" stopOpacity=".55" /><stop offset="1" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx={x} cy={y} r="70" fill="url(#tpScr)" />
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {g.map((p, i) => <polyline key={'s' + i} points={p} stroke="rgba(0,0,0,.45)" strokeWidth="3" />)}
          {g.map((p, i) => <polyline key={'w' + i} points={p} stroke="rgba(255,255,255,.92)" strokeWidth={i < 15 ? 1.6 : 1} />)}
        </g>
      </svg>
    </div>
  );
}

// CYBERBOT-2012 v2 (Олег 20.12): киберпанк-игрушка при перегреве медленно раскрывается в боевого бота (свой дизайн из нашей
// кибер-игрушки), бот стреляет из-за стекла — пробоины появляются по одной, центральная последней.
// Арт из Flow: /assets/tapper/bot/cyber-half|cyber-open|cyber-fire.webp, пробоины hole-0..5.webp (порядок выстрелов).
const CB_HOLES = 6;
const CBOT_CSS = '.tp-cbheat{animation:tpCbHeat 1.1s ease-in both}'
  + '@keyframes tpCbHeat{0%{filter:none}30%{transform:translate(-2px,1px) rotate(-3deg)}50%{transform:translate(2px,-1px) rotate(3deg)}70%{transform:translate(-3px,2px) rotate(-4deg)}100%{transform:translate(3px,-2px) rotate(4deg);filter:drop-shadow(0 0 18px #ff2bd6) drop-shadow(0 0 30px #00e5ff) brightness(1.5)}}'
  + '.tp-cbot{position:fixed;z-index:99997;pointer-events:none}.tp-cbot img{width:100%;height:100%;display:block;filter:drop-shadow(0 0 14px rgba(0,229,255,.55))}'
  + '.tp-cbot--half{animation:tpCbHalf .6s cubic-bezier(.2,1.5,.4,1) both}.tp-cbot--open{animation:tpCbOpen .5s cubic-bezier(.2,1.6,.4,1) both}'
  + '.tp-cbot--fire{animation:tpCbFire .09s linear infinite alternate}.tp-cbot--out{animation:tpCbOut .45s ease-in both}'
  + '@keyframes tpCbHalf{0%{transform:scale(.8);opacity:.3}100%{transform:scale(1);opacity:1}}'
  + '@keyframes tpCbOpen{0%{transform:scale(1)}50%{transform:scale(1.12)}100%{transform:scale(1)}}'
  + '@keyframes tpCbFire{0%{transform:translate(0,0) scale(1)}100%{transform:translate(-3px,4px) scale(1.03)}}'
  + '@keyframes tpCbOut{to{transform:scale(.4) rotate(20deg);opacity:0}}'
  + '.tp-cbcr{position:fixed;inset:0;z-index:99999;pointer-events:none}.tp-cbcr--fade{animation:tpCbFade 1.4s ease-in both}'
  + '.tp-cbcr img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;animation:tpCbHole .22s ease-out both}'
  + '@keyframes tpCbHole{0%{opacity:0;transform:scale(1.08)}100%{opacity:1;transform:scale(1)}}'
  + '@keyframes tpCbFade{to{opacity:0}}';
function CyberBot({ x, y, w, phase }) {
  const z = Math.max(200, Math.min(380, w * 1.9));
  const src = phase === 'half' ? 'cyber-half' : phase === 'open' ? 'cyber-open' : phase === 'fire' ? 'cyber-fire' : 'cyber-open';
  return (
    <div className={`tp-cbot tp-cbot--${phase}`} style={{ left: x - z / 2, top: y - z / 2, width: z, height: z }} aria-hidden="true">
      <img src={`/assets/tapper/bot/${src}.webp`} alt="" draggable={false} />
    </div>
  );
}
function CyberCracks({ n, fade }) {
  return (
    <div className={`tp-cbcr${fade ? ' tp-cbcr--fade' : ''}`} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => <img key={i} src={`/assets/tapper/bot/hole-${i}.webp`} alt="" draggable={false} />)}
    </div>
  );
}

// Классика (Олег 09.12): вместо короны — щит с аватарки Кроунвиля, прибитый большим кованым гвоздём,
// без нитки, просто по центру экрана.
const SKIN_OBJ = { classic: 'shield', ice: 'ball', goth: 'goth', cyber: 'cyber', zone: 'zone', atlantis: 'atlantis', coast: 'coast', istanbul: 'istanbul' };
const NO_THREAD = new Set(['shield']);
function TapObj({ kind, crack, snap, crab, nailOut }) {
  if (kind === 'ball') return <GlassBall crack={crack} />;
  const k = (a, b) => Math.max(0, Math.min(1, (crack - a) / (b - a)));
  const src = (n) => `/assets/tapper/obj/${kind}-${n}.webp`;
  return (
    <div className="tp-glass tp-glass--obj">
      <img src={src(0)} alt="" draggable={false} />
      <img src={src(1)} alt="" draggable={false} style={{ opacity: k(20, 50) }} />
      <img src={src(2)} alt="" draggable={false} style={{ opacity: k(50, 88) }} />
      {/* готика: перед тем как фонарь лопнет, в нём мелькают красные глаза — пора остановиться */}
      {kind === 'goth' && crack >= 60 && <div className="tp-eyes" style={{ '--eo': k(60, 90).toFixed(2) }}><i /><i /></div>}
      {/* классика: гвоздь вылетел — на его месте дыра в дереве */}
      {kind === 'shield' && nailOut && <i className="tp-nail-hole" />}
      {/* море: вторая створка резко захлопывается на шарнире и накрывает жемчужину */}
      {kind === 'atlantis' && snap && <div className="tp-lid"><img src={`/assets/tapper/obj/atlantis-shut.webp`} alt="" draggable={false} /></div>}
      {/* стимпанк-краб вылезает на край ракушки и перекусывает верёвку (Олег 08.12) */}
      {kind === 'atlantis' && crab && (
        <div className={`tp-crab tp-crab--${crab}`}>
          <img src="/assets/tapper/crab-open.webp" alt="" draggable={false} className="tp-crab-open" />
          <img src="/assets/tapper/crab-shut.webp" alt="" draggable={false} className="tp-crab-shut" />
        </div>
      )}
    </div>
  );
}

// Подвес (Олег 07.12: шар висит на золотой нитке над ледяным замком, а не «просто в воздухе»;
// «где привязан шар — красивый новогодний бант»). Нитка от верха экрана → петля банта (арт Flow:
// красный атлас с золотой каймой, остролист, бубенчик) → золотые шнурки из узла держат ушко шара.
function GoldThread({ bow = true }) {
  return (
    <>
      <i className="tp-thread" aria-hidden="true" />
      {bow && <img className="tp-bow" src="/assets/tapper/bow.webp" alt="" draggable={false} aria-hidden="true" />}
    </>
  );
}
// Запасной векторный шар — больше не используется (Олег: «детский мячик»).
function Ornament() {
  return (
    <svg viewBox="0 0 200 230" className="tp-obj-svg" aria-hidden="true">
      <defs>
        <radialGradient id="tpBall" cx="38%" cy="34%" r="70%">
          <stop offset="0" stopColor="#ff8a7a" /><stop offset=".35" stopColor="#e3262e" /><stop offset=".8" stopColor="#8e0d18" /><stop offset="1" stopColor="#5a0610" />
        </radialGradient>
        <linearGradient id="tpGold" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#fff3b0" /><stop offset=".45" stopColor="#f2c14e" /><stop offset="1" stopColor="#a8701a" />
        </linearGradient>
      </defs>
      <rect x="84" y="10" width="32" height="26" rx="5" fill="url(#tpGold)" stroke="#7a4f10" strokeWidth="2" />
      <circle cx="100" cy="10" r="8" fill="none" stroke="url(#tpGold)" strokeWidth="4" />
      <circle cx="100" cy="128" r="92" fill="url(#tpBall)" />
      <path d="M12 118 Q100 150 188 118" stroke="url(#tpGold)" strokeWidth="7" fill="none" />
      <path d="M16 150 Q100 182 184 150" stroke="url(#tpGold)" strokeWidth="4" fill="none" opacity=".85" />
      <g transform="translate(100 96)" stroke="#fff3c4" strokeWidth="4" strokeLinecap="round" opacity=".95">
        {[0, 60, 120].map((a) => (
          <g key={a} transform={`rotate(${a})`}>
            <line x1="0" y1="-22" x2="0" y2="22" /><line x1="0" y1="-14" x2="-7" y2="-20" /><line x1="0" y1="-14" x2="7" y2="-20" />
            <line x1="0" y1="14" x2="-7" y2="20" /><line x1="0" y1="14" x2="7" y2="20" />
          </g>
        ))}
      </g>
      <ellipse cx="66" cy="78" rx="26" ry="16" fill="#fff" opacity=".35" transform="rotate(-30 66 78)" />
    </svg>
  );
}
function Crown() {
  return (
    <svg viewBox="0 0 220 200" className="tp-obj-svg" aria-hidden="true">
      <defs>
        <linearGradient id="tpCr" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#fff6c2" /><stop offset=".4" stopColor="#f5c542" /><stop offset="1" stopColor="#9a6410" />
        </linearGradient>
      </defs>
      <path d="M20 150 L30 60 L72 108 L110 30 L148 108 L190 60 L200 150 Z" fill="url(#tpCr)" stroke="#6e440a" strokeWidth="4" strokeLinejoin="round" />
      <rect x="18" y="146" width="184" height="32" rx="8" fill="url(#tpCr)" stroke="#6e440a" strokeWidth="4" />
      {[[30, 56], [110, 26], [190, 56]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="11" fill="#e3262e" stroke="#6e440a" strokeWidth="3" />)}
      {[60, 110, 160].map((x, i) => <circle key={x} cx={x} cy="162" r="9" fill={['#2fb3ff', '#3ddc84', '#b85cff'][i]} stroke="#6e440a" strokeWidth="2" />)}
      <path d="M44 132 L176 132" stroke="#fff" strokeWidth="5" opacity=".35" strokeLinecap="round" />
    </svg>
  );
}

// Кнопка на главном экране
export const TapperFab = forwardRef(function TapperFab({ onClick }, ref) {
  const T = useTxt();
  return (
    <button ref={ref} className="tapper-fab" onClick={onClick} type="button" title={T.title}>
      <span className="tapper-fab__ic"><Ic n="nav-tap" /></span>
      <span className="tapper-fab__tag">{T.btn}</span>
    </button>
  );
});

// Шар на главном экране (Олег 08.12): висит на картинке ледяного скина, координаты — в % портретного
// фона 1080×2338 (как ёлка и снеговик в SkinDecor: cover, center top); wide — десктоп/альбом.
// Олег 08.12: шар большой и посередине (как в первом варианте), а не маленький сбоку у замка.
const DOCK_SPOT = { w: 50, wide: { w: 22 } }; // ширина шара в % ширины экрана; центр — середина экрана
const PEND_KEY = 'tp_pending_v1'; // неотправленные тапы в памяти телефона
// Олег 09.12: цена минта NFT скина на NoobGems (первый копеечный — от ботов; газ сверх — наш)
const MINT_TON = { ice: 0.05, goth: 0.1, cyber: 0.2, zone: 0.4, atlantis: 0.8, coast: 1.6, istanbul: 5 };
// 14.12 (Олег, «слуга натапал +1, хотя меня 2 часа не было»): разовые суммы из /state копим здесь, вне компонента.
// Раньше первый ответ (настоящий доход слуги за часы) выбрасывался, если пока он шёл, панель успевала выдвинуться
// первым тапом или шар пересоздавался: второй /state давал +1 за доли секунды, и показывали только его. Очки начислялись.
const PENDING_MSG = { bot: 0, ref: 0, squad: null, regen: null };
const DOCK_THREAD = 150; // видимая часть нитки над бантом (дальше тает)

// dock — режим «на главном экране»: шар в слое фона, а при первом тапе нижняя панель Кроунвиля
// уезжает и вместо неё выезжает панель тапалки (Тап / Бусты / Рейтинг / ✕).
export default function TapperModal({ onClose, dock = false, onOpenClan }) {
  const T = useTxt();
  const { id: skinId, xmas, bg: skinBg } = useSkin();
  const winter = xmas || skinId === 'ice' || new Date().getMonth() === 11 || new Date().getMonth() === 0;
  const objKind = SKIN_OBJ[skinId] || 'shield';
  const [s, setS] = useState(null);          // последний ответ сервера
  const [tab, setTab] = useState('tap');
  const { lang: uiLang } = useT();
  const [tasks, setTasks] = useState(null);  // задания: список с сервера (для кнопки и листа)
  const loadTasks = useCallback(() => api('/tasks').then((j) => { if (j && j.ok) setTasks(j); else setTasks((o) => o || j); }).catch(() => {}), []);
  const [open, setOpen] = useState(!dock);   // в dock — панель тапалки выдвинута
  const layerRef = useRef(null);
  const [spot, setSpot] = useState(null);    // {left, top, width} шара на главном экране
  const [shop, setShop] = useState(null);    // скины за очки [{id, price, owned}]
  const [toast, setToast] = useState(null);
  const [top, setTop] = useState(null);
  const [squad, setSquad] = useState(null);
  const [friends, setFriends] = useState(null);
  const [gold, setGold] = useState(null);    // {x, key}
  const [goldAt, setGoldAt] = useState(null);
  const flakes = useMemo(() => Array.from({ length: 34 }, () => {
    const sz = 2 + Math.random() * 6;
    return {
      left: (Math.random() * 100).toFixed(1) + '%', width: sz + 'px', height: sz + 'px', opacity: (0.35 + Math.random() * 0.6).toFixed(2),
      animationDuration: (5 + Math.random() * 9).toFixed(1) + 's', animationDelay: (-Math.random() * 14).toFixed(1) + 's',
      '--drift': ((Math.random() * 2 - 1) * 50).toFixed(0) + 'px',
    };
  }), []);
  const objRef = useRef(null);
  const local = useRef({ points: 0, energy: 0, pending: 0, inflight: 0, at: Date.now(), sAt: Date.now(),
    iv: [], lastTap: 0, lastTs: 0, clAt: -1e9, clN: 0, tokens: 42, tokAt: 0, crack: 0, streak: 0, brokenUntil: 0, warned: false });
  const [shattered, setShattered] = useState(false);
  const [fxBusy, setFxBusy] = useState(false); // идёт анимация удара — предмет ещё не прячем
  const [snap, setSnap] = useState(false);
  const [crab, setCrab] = useState(null);     // 'in' → 'cut' (краб у ракушки)   // ракушка захлопнулась (море)
  const [glitch, setGlitch] = useState(null); // цифровые помехи (киберпанк)
  const [cbot, setCbot] = useState(null);     // {x, y, w, phase} — боевой бот из кибер-игрушки (CYBERBOT-2012)
  const [cbCracks, setCbCracks] = useState(null); // {n, fade} — пробоины в стекле от выстрелов бота
  const [genie, setGenie] = useState(null);  // {x, y, key} — дым джинна (Стамбул)
  const [swarm, setSwarm] = useState(null);  // {x, y, key} — стая из фонаря (готика)
  const [nail, setNail] = useState(null);    // {x0,y0,x1,y1,key} — гвоздь из щита летит в экран (классика)
  useEffect(() => { // 11.12: сменили скин посреди разлома — эффекты старого предмета гасим
    setNail(null); setSwarm(null); setSmash(null); setGenie(null); setGlitch(null); setCbot(null); setCbCracks(null); setSnap(false); setCrab(null); setFxBusy(false);
    kickRef.current?.classList.remove('tp-smashing', 'tp-fall');
  }, [objKind]); // eslint-disable-line react-hooks/exhaustive-deps
  const [online, setOnline] = useState(null); // {players, now} — счётчик «в игре»
  const [finale, setFinale] = useState(null); // лампа: есть ли все 6 скинов (тогда её можно потереть), тест-режим стейджа
  useEffect(() => { if (objKind === 'cyber') ['cyber-half', 'cyber-open', 'cyber-fire', ...Array.from({ length: CB_HOLES }, (_, i) => 'hole-' + i)].forEach((n) => { const im = new Image(); im.src = `/assets/tapper/bot/${n}.webp`; }); }, [objKind]); // CYBERBOT-2012
  useEffect(() => { if (objKind === 'atlantis') ['crab-open', 'crab-shut', 'obj/atlantis-shut'].forEach((n) => { const im = new Image(); im.src = `/assets/tapper/${n}.webp`; }); }, [objKind]);
  useEffect(() => { if (objKind === 'istanbul') { const im = new Image(); im.src = '/assets/tapper/genie.webp'; }
    if (objKind === 'goth') FLYERS.forEach((u) => { const im = new Image(); im.src = u; }); }, [objKind]); // 5 картинок по 2–4 КБ
  const [smash, setSmash] = useState(null);  // {x, y, key} — «разбитое стекло» экрана (сталкер)
  const [, force] = useState(0);
  const stageRef = useRef(null);
  const hangRef = useRef(null);   // точка подвеса: нитка тянется от верха экрана до шара
  const kickRef = useRef(null);   // толчок от тапа — шар отлетает и раскачивается на нитке
  const [hang, setHang] = useState(320);
  const [flash, setFlash] = useState(0); // вспышка полоски энергии после «Полного запаса»
  const fxRef = useRef(null);
  const sRef = useRef(null);
  sRef.current = s;
  const shatRef = useRef(false); shatRef.current = shattered || fxBusy;

  const say = useCallback((text, kind = '') => {
    setToast({ text, kind, key: Math.random() });
  }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2600); return () => clearTimeout(t); }, [toast]);

  const gapRef = useRef(3000); // через сколько слать следующую пачку тапов (подсказка сервера)
  const applyServer = useCallback((j) => {
    if (j && j.nextMs) gapRef.current = Math.min(15000, Math.max(1500, j.nextMs));
    if (!j || j.ok === false) return;
    setS(j);
    if (j.skins) setShop(j.skins);
    if (j.finale) setFinale(j.finale);
    const L = local.current;
    const extra = L.pending * j.tapValue * ((j.turboMs > 0) ? j.turboMult : 1) * (j.payMult || 1);
    L.points = j.points + extra;
    L.energy = Math.max(0, j.energy - (j.turboMs > 0 ? 0 : L.pending));
    L.at = Date.now(); L.sAt = L.at;
    if (j.crack != null) {
      L.crack = j.crack + L.pending * (j.heat ? j.heat.tap : 0.12);
      // серия после отдыха уже закрыта (показали «✓ сохранено») — сервер сбросит её на следующем тапе, не мигаем повторно.
      // 15.12 (Олег/Ната: «останавливаюсь, очки исчезают не сохранившись»): если ответ на последнюю пачку пришёл позже 2 с отдыха,
      // серию ещё не закрывали — не обнуляем молча, а оставляем, чтобы таймер отдыха показал «✓ сохранено».
      const rested = Date.now() - (L.lastTap || 0) >= 2000 && !L.pending;
      L.streak = rested && !(L.streak > 0) ? 0 : j.streakPts + extra;
      L.brokenUntil = j.brokenMs > 0 ? L.at + j.brokenMs : 0;
    }
    if (j.goldInMs != null) {
      const ga = L.at + j.goldInMs;
      setGoldAt((old) => (old && Math.abs(old - ga) < 3000 ? old : ga));
    }
    force((x) => x + 1);
  }, []);

  // загрузка. Олег 08.12: «открываться должно очень быстро» — в dock тянем /state заранее, через 1.2 с
  // после показа главного экрана (лёгкий запрос), поэтому первый же тап сразу идёт в очки.
  // Разовые сообщения (приз сквада, доход рефералов, бот) копим и показываем, когда панель открыта.
  useEffect(() => {
    if (sRef.current || (!open && !dock)) return undefined;
    let dead = false;
    const go = () => api('/state').then((j) => {
      // начисленное сервером запоминаем всегда, даже если этот ответ уже не нужен экрану
      if (j && j.ok !== false) {
        const P = PENDING_MSG;
        if (j.botEarned > 0) P.bot += j.botEarned;
        if (j.refIncome > 0) P.ref += j.refIncome;
        if (j.squadPrize) P.squad = j.squadPrize;
        if (j.regenRefund) P.regen = j.regenRefund;
      }
      if (dead) return;
      if (j.ok === false) { if (open) say(j.error === 'season_over' ? T.over : trx('Server error'), 'bad'); return; }
      applyServer(j);
      force((x) => x + 1);
    });
    const t = setTimeout(go, open ? 0 : 1200);
    return () => { dead = true; clearTimeout(t); };
  }, [applyServer, say, T, open, dock]);
  const msgTimers = useRef([]);
  useEffect(() => () => msgTimers.current.forEach(clearTimeout), []);
  useEffect(() => {
    const P = PENDING_MSG;
    if (!open || !(P.bot > 0 || P.ref > 0 || P.squad || P.regen)) return undefined;
    const msgs = [];
    if (P.squad) msgs.push([fill(T.squadPrize, { c: P.squad.name || '', p: P.squad.place, n: fmt(P.squad.prize) }), 'gold']);
    if (P.ref > 0) msgs.push([fill(T.refIncome, { n: fmt(P.ref) }), 'good']);
    if (P.bot > 0) msgs.push([fill(T.botEarned, { n: fmt(P.bot) }), 'good']);
    if (P.regen && T.regenRefund) msgs.push([fill(T.regenRefund, { n: fmt(P.regen.pts) }), 'gold']);
    P.bot = 0; P.ref = 0; P.squad = null; P.regen = null;
    // таймеры не сбрасываем на каждом ответе /tap (s меняется раз в секунду) — только при закрытии
    msgs.forEach(([m, k], i) => msgTimers.current.push(setTimeout(() => say(m, k), 600 + i * 2800)));
    return undefined;
  }, [open, s, say]);

  // счётчик «в игре»: при открытии и раз в минуту, пока панель открыта
  useEffect(() => {
    if (!open) return undefined;
    let dead = false;
    const go = () => api('/online').then((j) => { if (!dead && j && j.ok) setOnline(j); }).catch(() => {});
    go();
    const t = setInterval(go, 60000);
    return () => { dead = true; clearInterval(t); };
  }, [open]);
  useEffect(() => { if (open) loadTasks(); }, [open, loadTasks]);
  // dock: панель тапалки вместо нижней панели Кроунвиля (класс на body прячет .bottom-nav)
  useEffect(() => {
    if (!dock) return undefined;
    document.body.classList.toggle('tp-docked', open);
    return () => document.body.classList.remove('tp-docked');
  }, [dock, open]);

  // dock: место шара на картинке фона (та же математика, что у ёлки в SkinDecor)
  useEffect(() => {
    if (!dock) return undefined;
    const el = layerRef.current; if (!el) return undefined;
    const upd = () => {
      const r = el.getBoundingClientRect(); if (!r.width || !r.height) return;
      // Олег 08.12: шар визуально ровно по центру экрана (центр шара = середина высоты), а не по картинке фона
      const it = r.width / r.height > 0.6 ? DOCK_SPOT.wide : DOCK_SPOT;
      const width = Math.min((it.w / 100) * r.width, r.height * 0.3);
      const h = width * 1.22;
      setSpot({ left: Math.round(r.width / 2 - width / 2), top: Math.round(r.height / 2 - h / 2), width: Math.round(width) });
    };
    upd();
    let ro = null;
    try { ro = new ResizeObserver(upd); ro.observe(el); } catch { window.addEventListener('resize', upd); }
    return () => { if (ro) ro.disconnect(); else window.removeEventListener('resize', upd); };
  }, [dock]);

  const closeDock = async () => { await flushRef.current?.(); setTab('tap'); setOpen(false); };
  // Олег 08.12: 20 с без тапов — панель тапалки уезжает, возвращается обычная панель Кроунвиля
  const openedAt = useRef(0);
  useEffect(() => { if (open) openedAt.current = Date.now(); }, [open, tab]); // вернулся из Бустов — отсчёт заново
  useEffect(() => {
    if (!dock || !open || tab !== 'tap') return undefined;
    const iv = setInterval(() => {
      const idle = Date.now() - Math.max(local.current.lastTap || 0, openedAt.current);
      if (idle > 20000) closeDock();
    }, 1000);
    return () => clearInterval(iv);
  }, [dock, open, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  // отдых энергии на глазах
  useEffect(() => {
    const iv = setInterval(() => {
      const j = sRef.current; if (!j) return;
      const L = local.current; const now = Date.now();
      const dt = (now - L.at) / 1000;
      L.energy = Math.min(j.energyCap, L.energy + dt * j.regen);
      const rest = now - (L.lastTap || 0);
      const H = j.heat || { restMs: 1500, cool: 20 };
      if (rest >= H.restMs) L.crack = Math.max(0, L.crack - dt * H.cool);
      if (rest >= 2000 && !L.pending && !L.inflight) {
        if (L.streak > 0 && !L.brokenUntil && !shatRef.current) { L.saved = { n: L.streak, until: now + 1500 }; try { haptic('light'); } catch { /* */ } } // «✓ сохранено» один раз на серию
        L.streak = 0;
      }
      if (L.crack < 40) L.warned = false;
      if (L.brokenUntil && now >= L.brokenUntil) { L.brokenUntil = 0; setShattered(false); }
      L.at = now;
      force((x) => x + 1);
    }, 200);
    return () => clearInterval(iv);
  }, []);

  // 11.12: разлом берём через ref — иначе flush (useCallback) держит shatter от первого рендера со СТАРЫМ скином
  // (джинн вылезал в классике, у готики пропадали мыши, у сталкера не летела гиря).
  const shatterRef = useRef(null);
  const aliveRef = useRef(true);   // окно закрыто — разлом не играем (звук, вибрация, тряска)
  useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false; }; }, []);
  // пачка тапов на сервер раз в секунду
  const flush = useCallback(async () => {
    const L = local.current;
    if (!L.pending || L.inflight) return;
    const count = L.pending; const iv = L.iv.slice(0, count);
    L.pending = 0; L.iv = L.iv.slice(count); L.inflight = count;
    const j = await api('/tap', { count, iv }).catch(() => null);
    L.inflight = 0;
    if (!j || j.ok === false) { L.pending += count; L.iv = iv.concat(L.iv); return; }
    if (j.broken) { L.pending = 0; L.iv = []; }
    if (j.botEarned > 0) PENDING_MSG.bot += j.botEarned; // слуга, собранный первым тапом после паузы
    applyServer(j);
    if (j.broken && j.lost != null) shatterRef.current?.(j.lost, j.robot);
    const T = tRef.current;
    if (j.broken && j.insured) setTimeout(() => say(T.bsInsured, 'gold'), 350);
    if (j.refBonus > 0) { say(fill(T.refBonus, { n: fmt(j.refBonus) }), 'gold'); haptic('heavy'); }
    if (j.crits > 0) {
      if (!j.broken) for (let i = 0; i < Math.min(3, j.crits); i++) setTimeout(() => critRef.current?.(), i * 250); // при разломе крит не показываем
    }
  }, [applyServer]); // eslint-disable-line react-hooks/exhaustive-deps
  const flushRef = useRef(null);
  const tRef = useRef(T); tRef.current = T;
  const critRef = useRef(null);
  flushRef.current = flush;
  // Олег 09.12 (нагрузочный тест: потолок ~700 пачек/с): тапы копятся на телефоне и уходят пачкой
  // раз в 3–6 с (интервал подсказывает сервер: занят — реже) со случайным разбросом, чтобы тысячи телефонов
  // не били в одну секунду; в затишье (пауза ≥1.5 с) — сразу. Неотправленное лежит в памяти телефона
  // и уходит при следующем входе (старше 5 мин сервер всё равно срежет по энергии/скорости).
  useEffect(() => {
    const L = local.current;
    let nextAt = 0, lastSent = Date.now(), savedN = -1;
    const savePending = () => {
      if (L.pending === savedN) return;
      savedN = L.pending;
      try {
        if (L.pending > 0) localStorage.setItem(PEND_KEY, JSON.stringify({ n: L.pending, iv: L.iv.slice(0, L.pending), at: Date.now() }));
        else localStorage.removeItem(PEND_KEY);
      } catch { /* приватный режим */ }
    };
    const go = () => { nextAt = 0; lastSent = Date.now(); flush().then(savePending); };
    const tick = () => {
      savePending();
      if (!L.pending || L.inflight) return;
      const now = Date.now();
      if (!nextAt) nextAt = now + gapRef.current + Math.random() * 1500;
      const idle = now - (L.lastTap || 0);
      if (L.pending >= 90 || now >= nextAt || (idle >= 1500 && now - lastSent >= 1500)) go();
    };
    const iv = setInterval(tick, 300);
    const onHide = () => { savePending(); if (document.visibilityState === 'hidden' && L.pending) go(); };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', savePending);
    return () => {
      clearInterval(iv);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', savePending);
      savePending(); flush();
    };
  }, [flush]);
  // при входе: дослать тапы, которые не успели уйти в прошлый раз
  const pendDone = useRef(false);
  useEffect(() => {
    if (!s || pendDone.current) return;
    pendDone.current = true;
    try {
      const raw = localStorage.getItem(PEND_KEY);
      if (!raw) return;
      localStorage.removeItem(PEND_KEY);
      const o = JSON.parse(raw);
      if (!o || !(o.n > 0) || Date.now() - o.at > 5 * 60 * 1000) return;
      const L = local.current;
      L.pending += o.n; L.iv = (o.iv || []).concat(L.iv);
      flush();
    } catch { /* битая запись — пропускаем */ }
  }, [s, flush]);

  // золотая снежинка — когда скажет сервер
  useEffect(() => {
    if (!goldAt) return;
    const ms = goldAt - Date.now();
    if (ms < -5000) return;
    const t = setTimeout(() => setGold({ x: 10 + Math.random() * 70, key: Math.random() }), Math.max(200, ms));
    return () => clearTimeout(t);
  }, [goldAt]);
  useEffect(() => { if (!gold) return undefined; if (objKind === 'atlantis') sndScuttle(); const t = setTimeout(() => setGold(null), 6000); return () => clearTimeout(t); }, [gold]); // eslint-disable-line react-hooks/exhaustive-deps

  const catchGold = async (e) => {
    e.stopPropagation();
    setGold(null); haptic('heavy');
    const j = await api('/golden', {});
    if (j.ok === false) { say(objKind === 'atlantis' ? T.crabMiss : T.goldenMiss); return; }
    applyServer(j);
    say(fill(objKind === 'atlantis' ? T.crabGold : T.golden, { n: fmt(j.golden) }), 'gold');
    burst(window.innerWidth / 2, window.innerHeight / 2, 28, 'gold');
  };

  // эффекты
  const spawn = (cls, x, y, text, life = 900) => {
    const host = fxRef.current; if (!host) return;
    const el = document.createElement('div');
    el.className = cls; el.textContent = text || '';
    el.style.left = x + 'px'; el.style.top = y + 'px';
    el.style.setProperty('--dx', (Math.random() * 2 - 1).toFixed(2));
    el.style.setProperty('--rot', (Math.random() * 360).toFixed(0) + 'deg');
    host.appendChild(el);
    setTimeout(() => el.remove(), life);
  };
  const burst = (x, y, n, kind) => {
    for (let i = 0; i < n; i++) spawn(`tp-spark tp-spark--${kind}`, x, y, kind === 'snow' || kind === 'gold' ? (winter ? '❄' : '✦') : '✦', 900);
  };
  critRef.current = () => critFx();
  const critFx = () => {
    const r = stageRef.current?.getBoundingClientRect(); if (!r) return;
    spawn('tp-crit', r.left + r.width / 2, r.top + r.height * 0.3, T.crit, 1200);
    burst(r.left + r.width / 2, r.top + r.height / 2, 18, 'gold');
    haptic('heavy');
  };

  // Шар разбился: осколки, вспышка, сгоревшие очки.
  const shatter = (lost, robot) => {
    if (!aliveRef.current) return;
    // Сталкер (Олег 08.12): чугунный шар не бьётся сам — отлетает вдаль и с размаху бьёт «стекло смартфона».
    const kb = kickRef.current;
    if (objKind === 'zone' && !robot && kb) {
      const r0 = objRef.current?.getBoundingClientRect();
      const x = r0 ? r0.left + r0.width / 2 : window.innerWidth / 2;
      const y = r0 ? r0.top + r0.height / 2 : window.innerHeight / 2;
      setFxBusy(true);
      kb.classList.remove('kick', 'tp-smashing'); void kb.offsetWidth; kb.classList.add('tp-smashing');
      haptic('rigid');
      setTimeout(sndWhoosh, 2050);
      setTimeout(() => {
        setSmash({ x, y, key: Date.now() });
        sndGlass();
        haptic('heavy');
        try { window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('error'); } catch { /* */ }
      }, 2640);
      setTimeout(() => {
        kb.classList.remove('tp-smashing');
        setFxBusy(false); setShattered(true);
        spawn('tp-crit tp-crit--bad', x, y - 60, '−' + fmt(lost), 1800);
        say(fill(T.smashed, { n: fmt(lost) }), 'bad');
      }, 2840);
      setTimeout(() => setSmash(null), 5600);
      return;
    }
    // Море (Олег 08.12): ракушка просто резко захлопывается — «клац!», чтобы аж вздрогнуть.
    if (objKind === 'atlantis' && !robot) {
      setFxBusy(true); setSnap(true); sndSnap(); haptic('heavy');
      try { window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('error'); } catch { /* */ }
      jolt(12);
      const r1 = stageRef.current?.getBoundingClientRect();
      if (r1) spawn('tp-crit tp-crit--bad tp-crit--snap', r1.left + r1.width / 2, r1.top + r1.height * 0.3, T.snapWord, 1200);
      // краб выбегает (0.6 с), щёлк клешнёй (1.6 с) — верёвка лопается, ракушка с крабом падает вниз
      setTimeout(() => { setCrab('in'); sndScuttle(); }, 600);
      setTimeout(() => { setCrab('cut'); sndSnip(); haptic('rigid'); }, 1600);
      setTimeout(() => { const k2 = kickRef.current; if (k2) k2.classList.add('tp-fall'); sndFall(); }, 1720);
      setTimeout(() => {
        kickRef.current?.classList.remove('tp-fall');
        setFxBusy(false); setShattered(true); setSnap(false); setCrab(null);
        say(fill(T.snapped, { n: fmt(lost) }), 'bad');
      }, 2900);
      return;
    }
    // Классика (Олег 11.12): из щита вырывается гвоздь — крутится, летит в экран и втыкается в стекло,
    // стекло трескается от острия, щит без гвоздя падает вниз.
    if (objKind === 'shield' && !robot) {
      const r0 = objRef.current?.getBoundingClientRect();
      const w = window.innerWidth, h = window.innerHeight;
      const x0 = r0 ? r0.left + r0.width * 0.496 : w / 2, y0 = r0 ? r0.top + r0.height * 0.22 : h * 0.3; // шляпка гвоздя на арте: 49.6% / 22%
      const x1 = w * (0.42 + Math.random() * 0.16), y1 = Math.max(260, h * (0.36 + Math.random() * 0.1));
      setFxBusy(true); haptic('rigid');
      setNail({ x0, y0, x1, y1, key: Date.now() });
      sndWhoosh();
      setTimeout(() => { const k2 = kickRef.current; if (k2) { k2.classList.remove('kick'); k2.classList.add('tp-fall'); } sndFall(); }, 380);
      setTimeout(() => {
        setSmash({ x: x1, y: y1, key: Date.now() }); sndGlass(); jolt(10); haptic('heavy');
        try { window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('error'); } catch { /* */ }
      }, 950);
      setTimeout(() => {
        kickRef.current?.classList.remove('tp-fall');
        setFxBusy(false); setShattered(true);
        spawn('tp-crit tp-crit--bad', x1, y1 + 90, '−' + fmt(lost), 1800);
        say(fill(T.nailed, { n: fmt(lost) }), 'bad');
      }, 1500);
      setTimeout(() => setNail(null), 4300);
      setTimeout(() => setSmash(null), 4400);
      return;
    }
    // Стамбул: лампа Аладдина треснула — из носика вырывается джинн (дым + искры); дальше обычные осколки ниже
    if (objKind === 'istanbul' && !robot) {
      const r2 = objRef.current?.getBoundingClientRect();
      if (r2) setGenie({ x: r2.left + r2.width * 0.13, y: r2.top + r2.height * 0.9, key: Date.now() }); // носик лампы (висит за ручку, носик вниз-влево)
      sndGenie(); setTimeout(() => setGenie(null), 5600);
    }
    // Киберпанк: шар «сгорает» — экран идёт цифровыми помехами.
    if (objKind === 'cyber' && !robot) { // CYBERBOT-2012: перегрев → раскрытие → очередь из-за стекла → пробоины по одной → помехи
      const el = objRef.current;
      const r0 = el?.getBoundingClientRect();
      const x = r0 ? r0.left + r0.width / 2 : window.innerWidth / 2;
      const y = r0 ? r0.top + r0.height / 2 : window.innerHeight / 2;
      const w = r0 ? r0.width : 200;
      setFxBusy(true); haptic('rigid');
      if (el) { el.classList.remove('tp-cbheat'); void el.offsetWidth; el.classList.add('tp-cbheat'); }
      sndGlitch();
      const T0 = 1100, T1 = T0 + 700, TF = T1 + 700, STEP = 420;
      setTimeout(() => { if (el) { el.classList.remove('tp-cbheat'); el.style.visibility = 'hidden'; } setCbot({ x, y, w, phase: 'half', key: Date.now() }); jolt(4); haptic('rigid'); }, T0);
      setTimeout(() => { setCbot((b) => b && { ...b, phase: 'open' }); sndGlitch(); jolt(5); }, T1);
      setTimeout(() => setCbot((b) => b && { ...b, phase: 'fire' }), TF);
      for (let i = 0; i < CB_HOLES; i++) {
        setTimeout(() => { setCbCracks({ n: i + 1, fade: false }); sndGlass(); jolt(i === CB_HOLES - 1 ? 14 : 7); haptic(i === CB_HOLES - 1 ? 'heavy' : 'medium'); }, TF + 120 + i * STEP);
      }
      const TE = TF + 120 + CB_HOLES * STEP + 300;
      setTimeout(() => { setCbot((b) => b && { ...b, phase: 'out' }); try { window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('error'); } catch { /* */ } }, TE);
      setTimeout(() => {
        setCbot(null); setGlitch(Date.now()); sndGlitch();
        if (el) el.style.visibility = '';
        setFxBusy(false); setShattered(true);
        spawn('tp-crit tp-crit--bad', x, y - 60, '−' + fmt(lost), 1800);
        say(fill(T.smashed, { n: fmt(lost) }), 'bad');
      }, TE + 450);
      setTimeout(() => setGlitch(null), TE + 1700);
      setTimeout(() => setCbCracks({ n: CB_HOLES, fade: true }), TE + 2200);
      setTimeout(() => setCbCracks(null), TE + 3700);
      return;
    }
    setShattered(true);
    haptic('heavy');
    try { window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('error'); } catch { /* */ }
    const r = stageRef.current?.getBoundingClientRect();
    if (r) {
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      for (let i = 0; i < 26; i++) spawn(`tp-shard tp-shard--${i % 3}`, cx, cy, '', 1300);
      spawn('tp-crit tp-crit--bad', cx, r.top + r.height * 0.25, '−' + fmt(lost), 1600);
    }
    // Готика (Олег 08.12): фонарь разбился — из него вырывается стая ворон и летучих мышей прямо в экран,
    // экран чернеет, они бьются в стекло, и стекло трескается.
    if (objKind === 'goth' && !robot) {
      const x = r ? r.left + r.width / 2 : window.innerWidth / 2;
      const y = r ? r.top + r.height / 2 : window.innerHeight / 2;
      setSwarm({ x, y, key: Date.now() });
      sndFlock();
      setTimeout(() => {
        setSmash({ x: window.innerWidth / 2, y: window.innerHeight * 0.45, key: Date.now() });
        sndGlass(); haptic('heavy');
      }, 1750);
      setTimeout(() => setSwarm(null), 4400);
      setTimeout(() => setSmash(null), 4700);
      say(fill(T.flock, { n: fmt(lost) }), 'bad');
      return;
    }
    say(fill(robot ? T.brokeRobot : objKind === 'istanbul' ? T.genie : T.broke, { n: fmt(lost) }), 'bad');
  };
  shatterRef.current = shatter;

  // длина нитки = от верха экрана до шара (меряем при открытии и повороте экрана)
  useEffect(() => {
    if (dock) return undefined; // на главном экране нитка своей длины и тает вверху
    const m = () => {
      const el = hangRef.current; if (!el) return;
      const top = el.parentElement.getBoundingClientRect().top + el.offsetTop;
      setHang(Math.max(40, Math.round(top) + 8));
    };
    m();
    const t = setTimeout(m, 300);
    window.addEventListener('resize', m);
    return () => { clearTimeout(t); window.removeEventListener('resize', m); };
  }, [tab, !!s, shattered, dock]);

  const onTap = (e) => {
    e.preventDefault();
    if (dock) e.stopPropagation();
    audioUnlock(); // звук ударов скинов: контекст включаем на жесте (дёшево, создаётся один раз)
    if (dock && !open) { setOpen(true); haptic('medium'); }   // первый тап — выдвигаем панель тапалки
    const j = sRef.current; if (!j) return;
    const L = local.current;
    const now = Date.now();
    if (L.brokenUntil && now < L.brokenUntil) { say(objKind === 'ball' ? T.brokenWait : T.waitAny, 'bad'); return; }
    const turbo = j.turboMs > 0 && now - L.sAt < j.turboMs;
    if (!turbo && L.energy < 1) { say(T.noEnergy, 'bad'); haptic('rigid'); return; }
    // 12.12: считаем не больше, чем могут пальцы и сервер: разом (в пределах 40 мс) — до 4 касаний,
    // дольше 3 с подряд — не быстрее 14 в секунду (MAX_TPS). Жесты-повторы («одно касание = 10») не умножают.
    // Время берём из самого касания (timeStamp): на подтормаживающем телефоне обработка не «слипает» тапы.
    const ts = e.timeStamp || performance.now();
    L.tokens = Math.min(42, L.tokens + (Math.max(0, ts - L.tokAt) / 1000) * 14); L.tokAt = Math.max(ts, L.tokAt);
    if (ts - L.clAt < 40) L.clN += 1; else { L.clAt = ts; L.clN = 1; }
    if (L.clN > 4 || L.tokens < 1) return;
    L.tokens -= 1;
    const gain = j.tapValue * (turbo ? j.turboMult : 1) * (j.payMult || 1);
    const x2 = boostLeft(j, 'doubleMs', L.sAt) > 0;
    L.pending += 1; L.points += gain; if (!turbo) L.energy -= 1;
    L.iv.push(L.lastTs ? Math.max(0, Math.round(ts - L.lastTs)) : (L.lastTap ? now - L.lastTap : 99999)); L.lastTs = ts; L.lastTap = now;
    L.streak += gain; L.saved = null;
    L.crack += (j.heat ? j.heat.tap : 0.12);
    if (L.crack >= 60 && !L.warned) { L.warned = true; say(T.cracking, 'bad'); haptic('rigid'); }
    const ob = objRef.current;
    if (ob) {
      const r = ob.getBoundingClientRect();
      ob.style.setProperty('--tx', (((e.clientX - r.left) / r.width - 0.5) * -14).toFixed(1) + 'deg');
      ob.style.setProperty('--ty', (((e.clientY - r.top) / r.height - 0.5) * 14).toFixed(1) + 'deg');
      ob.classList.remove('hit'); void ob.offsetWidth; ob.classList.add('hit');
      const kb = kickRef.current;
      if (kb) { // тап слева толкает шар вправо и наоборот
        kb.style.setProperty('--kick', (((e.clientX - r.left) / r.width - 0.5) * 7).toFixed(2) + 'deg');
        kb.classList.remove('kick'); void kb.offsetWidth; kb.classList.add('kick');
      }
    }
    haptic('light');
    spawn('tp-plus' + (turbo ? ' tp-plus--turbo' : '') + (x2 ? ' tp-plus--x2' : ''), e.clientX, e.clientY, '+' + Math.max(1, Math.floor(gain)), 1000); // 16.12 (Дрон): как сервер — дробь отбрасываем (пропуск +25%: 14×1.25=17.5 → 17, не 18)
    for (let i = 0; i < 3; i++) spawn('tp-spark tp-spark--snow', e.clientX, e.clientY, winter ? '❄' : '✦', 800);
    if (L.pending >= 100) flush(); // предохранитель (сервер берёт до 112 за пачку)
    force((x) => x + 1);
  };

  // dock: шар лежит в слое фона, а поверх него на главном экране другие слои Кроунвиля — они съедали тап
  // (Олег 08.12: «при нажатии ничего не происходит»). Ловим касание на всём документе: попал в круг шара
  // и не в кнопку/ссылку — это тап по шару; следующий за ним click глушим, чтобы не открылось то, что под шаром.
  const tapRef = useRef(null);
  tapRef.current = onTap;
  useEffect(() => {
    if (!dock) return undefined;
    let ate = 0, ax = 0, ay = 0;
    const down = (e) => {
      const ob = objRef.current; const t = e.target;
      if (!ob || !t || !t.closest) return;
      if (t.closest('.tp-obj')) return; // попали прямо в шар — сработает его собственный обработчик
      if (t.closest('button, a, input, select, textarea, label, [role="button"], .bottom-nav, .tp-dock-portal, .tp-sheet, .float-remove-x, .npz')) return;
      const r = ob.getBoundingClientRect(); if (!r.width) return;
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2, rad = Math.min(r.width, r.height) / 2;
      if ((e.clientX - cx) ** 2 + (e.clientY - cy) ** 2 > rad * rad) return;
      ate = Date.now(); ax = e.clientX; ay = e.clientY;
      tapRef.current(e);
    };
    const click = (e) => { if (Date.now() - ate < 700 && Math.abs(e.clientX - ax) < 40 && Math.abs(e.clientY - ay) < 40) { e.stopPropagation(); e.preventDefault(); } };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('click', click, true);
    return () => { document.removeEventListener('pointerdown', down, true); document.removeEventListener('click', click, true); };
  }, [dock]);

  // Лампа (Олег 08.12): у кого все 6 скинов — лампу можно ПОТЕРЕТЬ (провести пальцем туда-сюда по лампе).
  // Это секрет: подсказок нет, призов и обещаний на экране нет; сервер молча пишет, кто догадался и в каком порядке.
  const rubBusy = useRef(false);
  const genieFromLamp = (say, long) => {
    const r2 = objRef.current?.getBoundingClientRect();
    const x = r2 ? r2.left + r2.width * 0.13 : window.innerWidth / 2;
    const y = r2 ? r2.top + r2.height * 0.9 : window.innerHeight / 2;
    setGenie({ x, y, key: Date.now(), say, long });
    sndGenie();
    setTimeout(() => setGenie(null), long ? 9400 : 5600);
  };
  const doRub = async () => {
    if (rubBusy.current) return;
    rubBusy.current = true; setTimeout(() => { rubBusy.current = false; }, 4000);
    haptic('heavy');
    await flushRef.current?.();
    const j = await api('/rub', {}).catch(() => null);
    if (!j || j.ok === false) { say(j && j.error === 'need_all' ? T.needAll : trx('Server error'), 'bad'); return; }
    applyServer(j);
    // Олег 08.12: никаких обещаний и призов на экране — джинн только загадочно «запоминает» догадливого
    const again = !!(j.rub && j.rub.again);
    genieFromLamp(again ? T.rubAgain : T.rub1, !again);
    if (!again) {
      const r = objRef.current?.getBoundingClientRect();
      if (r) burst(r.left + r.width / 2, r.top + r.height / 2, 40, 'gold');
      try { window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('success'); } catch { /* */ }
    }
  };
  // NFT скина на NoobGems (минт открыт всем 12.12): игра подписывает запрос, страница /nft-mint/ открывается в браузере (там кошелёк)
  const [mintOffer, setMintOffer] = useState(null); // id скина
  const openMint = async (body, params) => {
    setMintOffer(null);
    let ticket = '';
    try {
      const h = { 'Content-Type': 'application/json' }; const d = window.Telegram?.WebApp?.initData; if (d) h['X-Telegram-Init-Data'] = d;
      const j = await fetch('/api/nft-mint/ticket', { method: 'POST', headers: h, cache: 'no-store', body: JSON.stringify(body) }).then((r) => r.json());
      if (!j || !j.ok) {
        const e = j && j.error;
        say(e === 'skin_not_owned' ? (j.paused ? T.mintOnSale : T.mintNotOwned) : e === 'lamp_needs_all_previous' ? T.mintLampNeed : e === 'already_minted' || e === 'nft_only' ? T.mintUsed : T.mintUnavail, 'bad');
        return;
      }
      ticket = j.ticket;
    } catch { say(T.mintUnavail, 'bad'); return; }
    const lang = (T === TXT.ru || T === TXT_ALL.uk) ? 'ru' : 'en';
    const url = `${window.location.origin}/nft-mint/?${params}&lang=${lang}&t=${encodeURIComponent(ticket)}`;
    try { if (window.Telegram?.WebApp?.openLink) { window.Telegram.WebApp.openLink(url); return; } } catch { /* */ }
    window.open(url, '_blank');
  };
  const goMint = (id) => openMint({ skin: id }, `skin=${encodeURIComponent(id)}`);
  const goBind = () => openMint({ bind: true }, 'bind=1');
  const doFinaleTest = async (kind) => {
    await flush();
    const j = await api('/finale-test', { kind }).catch(() => null);
    if (!j || j.ok === false) { say((j && j.error) || trx('Server error'), 'bad'); return; }
    applyServer(j); say(kind === 'grant' ? T.testGrant + ' ✓' : T.testReset + ' ✓', 'good');
  };
  const rubOk = objKind === 'istanbul' && !!finale && finale.all;
  const rubRef = useRef(null);
  rubRef.current = { ok: rubOk, go: doRub };
  useEffect(() => {
    let st = null;
    const near = (e) => {
      const ob = objRef.current; if (!ob) return false;
      const r = ob.getBoundingClientRect(); if (!r.width) return false;
      const pad = r.width * 0.25;
      return e.clientX > r.left - pad && e.clientX < r.right + pad && e.clientY > r.top - pad && e.clientY < r.bottom + pad;
    };
    // Олег 08.12: тереть надо долго — зажать левую кнопку мыши (или палец) и тереть туда-сюда не меньше 30 с.
    // Время копится, только пока реально трёшь (разворот был не позже 0.7 с назад) и палец у лампы; отпустил — сначала.
    // Подсказок нет — только лампа понемногу разгорается золотом (--rub 0..1).
    const RUB_MS = 30000;
    const glow = (v) => { const ob = objRef.current; if (ob) ob.style.setProperty('--rub', v.toFixed(3)); };
    const down = (e) => {
      const now = Date.now();
      st = rubRef.current.ok && near(e) ? { x: e.clientX, dir: 0, lastFlip: 0, t: now, ms: 0 } : null;
    };
    const move = (e) => {
      if (!st) return;
      const now = Date.now(); const dt = Math.min(100, now - st.t); st.t = now;
      if (!near(e)) return;
      const dx = e.clientX - st.x;
      if (Math.abs(dx) >= 8) {
        const d = Math.sign(dx);
        if (st.dir && d !== st.dir) st.lastFlip = now;
        st.dir = d; st.x = e.clientX;
      }
      if (st.lastFlip && now - st.lastFlip < 700) st.ms += dt;
      glow(Math.min(1, st.ms / RUB_MS));
      if (st.ms >= RUB_MS) { st = null; glow(0); rubRef.current.go(); }
    };
    const up = () => { st = null; glow(0); };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', up, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', up, true);
    };
  }, []);

  const doUpgrade = async (kind) => {
    await flush();
    const j = await api('/upgrade', { kind });
    if (j.ok === false) { say(j.error === 'not_enough' ? T.notEnough : j.error, 'bad'); return; }
    applyServer(j); say(T.bought + ' ✓', 'good'); haptic('medium');
  };
  const buySkin = async (id) => {
    await flush();
    const j = await api('/buy-skin', { skin: id });
    if (j.ok === false) { say(j.error === 'not_enough' ? T.notEnough : j.error === 'already_owned' ? T.skinHad : j.error === 'on_sale' ? T.mintOnSale : j.error === 'need_all' ? T.needAll : j.error, 'bad'); return; }
    applyServer(j); haptic('heavy');
    say(fill(T.skinGot, { s: T.skinNames[id] || id }), 'gold');
    if (!((j.skins || []).find((x) => x.id === id) || {}).nomint) setMintOffer(id); // Олег 09.12: купил за очки — предложение сделать NFT (после повторной покупки - без него)
    // окно «Скины» перечитает владение (купленное за очки сервер добавляет в /api/city-skins/owned)
    try {
      const h = {}; const d = window.Telegram?.WebApp?.initData; if (d) h['X-Telegram-Init-Data'] = d;
      const o = await fetch('/api/city-skins/owned', { headers: h, cache: 'no-store' }).then((r) => r.json());
      if (o && o.owned) setOwnedSkins(o.owned);
    } catch { /* окно скинов перечитает само при следующем открытии */ }
  };
  const doDaily = async (kind) => {
    await flush();
    const j = await api('/daily', { kind });
    if (j.ok === false) {
      say(j.error === 'already_full' ? T.alreadyFull : j.error === 'none_left' ? T.noneLeft : j.error, 'bad');
      return;
    }
    applyServer(j); haptic('medium');
    // 08.12: после запаса сразу на «Тап» и вспышка полоски энергии — иначе казалось, что ничего не произошло
    setTab('tap');
    if (kind === 'turbo') say(T.turboOn, 'gold');
    else { say(T.fill + ' ✓', 'good'); setFlash(Date.now()); }
  };
  useEffect(() => {
    if (tab === 'top') { setTop(null); setSquad(null); flush().then(() => Promise.all([api('/top').then(setTop), api('/squad').then(setSquad)])); }
    if (tab === 'friends') { setFriends(null); flush().then(() => api('/friends').then(setFriends)); }
  }, [tab]); // eslint-disable-line
  const openClan = async () => {
    if (!onOpenClan) return;
    await flush();
    if (dock) { setTab('tap'); setOpen(false); }
    onOpenClan();
  };
  const doCopy = async (t) => { say((await copyText(t)) ? T.copied : t, 'good'); };

  const L = local.current;
  const lg = useMemo(() => {
    if (!s) return null;
    const pts = L.points;
    let cur = s.leagues[0], nxt = null;
    for (const x of s.leagues) { if (pts >= x.min) cur = x; else { nxt = x; break; } }
    return { cur, nxt, pct: nxt ? Math.min(100, ((pts - cur.min) / (nxt.min - cur.min)) * 100) : 100 };
  }, [s, L.points]);
  const seasonDate = s ? new Intl.DateTimeFormat(dloc(), { day: 'numeric', month: 'long' }).format(new Date(s.seasonEnd)) : '';
  const turboOn = s && s.turboMs > 0 && Date.now() - L.sAt < s.turboMs;
  const brokenLeft = L.brokenUntil ? Math.max(0, Math.ceil((L.brokenUntil - Date.now()) / 1000)) : 0;

  const broken = !fxBusy && (shattered || brokenLeft > 0);
  const objCls = `tp-obj ${L.crack >= 60 ? 'tp-obj--hot' : ''} ${L.crack >= 85 ? 'tp-obj--critical' : ''}`;
  const ball = (
    <div className={`tp-kick ${objKind !== 'ball' ? 'tp-kick--plain' : ''} tp-kick--${objKind}`} ref={kickRef}>
      {!NO_THREAD.has(objKind) && <GoldThread bow={objKind === 'ball'} />}
      <ShieldRing on={boostLeft(s, 'shieldMs', L.sAt) > 0} skin={skinId} />
      <button type="button" className={objCls} ref={objRef} onPointerDown={onTap} onContextMenu={(e) => e.preventDefault()}>
        <TapObj kind={objKind} crack={L.crack} snap={snap} crab={crab} nailOut={!!nail} />
      </button>
    </div>
  );
  const inBall = (
    <div className={`tp-inball ${L.streak > 0 && L.crack >= 30 ? 'tp-inball--risk' : ''}`}>
      {L.streak > 0 ? fill(boostLeft(s, 'shieldMs', L.sAt) > 0 ? T.inBallSafe : T.inBall, { n: fmt(L.streak) })
        : (L.saved && Date.now() < L.saved.until && !L.brokenUntil) ? <span className="tp-inball-saved">{fill(T.savedN, { n: fmt(L.saved.n) })}</span> : ' '}
    </div>
  );
  // Счётчик «в игре / сейчас играют» (Олег 09.12) — настоящие цифры с сервера, раз в минуту.
  const onlineEl = online && online.ok && (
    <div className="tp-online">
      <span>👑 {Number(online.players).toLocaleString(T === TXT.ru ? 'ru-RU' : 'en-US')} {T.inGame}</span>
      <span><i className="tp-online-dot" /> {Number(online.now).toLocaleString(T === TXT.ru ? 'ru-RU' : 'en-US')} {T.nowPlaying}</span>
    </div>
  );
  const energy = s && (
    <div className="tp-energy">
      <div className="tp-energy-row"><span className="tp-en-n"><Ic n="bolt" /> {Math.floor(L.energy)} / {s.energyCap}</span><span>+{Math.floor(s.tapValue * (s.payMult || 1))} {T.perTap}</span></div>
      <div className={`tp-energy-bar ${Date.now() - flash < 1600 ? 'tp-energy-bar--flash' : ''}`} key={flash}><i style={{ width: (L.energy / s.energyCap) * 100 + '%' }} /></div>
    </div>
  );
  // Быстрые кнопки «Восстановление энергии» и «Ракета» прямо на экране тапа (Дрон 14.12):
  // те же действия, что во вкладке «Бусты» (doDaily), с остатком зарядов.
  const quickBoosts = s && (
    <div className="tp-quick">
      <button type="button" className="tp-quick-b" disabled={!s.daily.fill} onClick={() => doDaily('fill')}>
        <Ic n="fill" cls="tp-ic--quick" /><span>{T.fill}</span><em>{s.daily.fill}</em>
      </button>
      <button type="button" className="tp-quick-b" disabled={!s.daily.turbo} onClick={() => doDaily('turbo')}>
        <Ic n="turbo" cls="tp-ic--quick" /><span>{T.turbo}</span><em>{s.daily.turbo}</em>
      </button>
    </div>
  );
  const tabsNav = (cls = '') => (
    <nav className={`tp-tabs ${cls}`}>
      {[['tap', 'nav-tap', T.tapTab], ['boost', 'nav-boost', T.boostTab], ['friends', 'gift', T.friendsTab], ['top', 'nav-top', T.topTab]].map(([k, ic, n]) => (
        <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => setTab(k)}><span><Ic n={ic} cls="tp-ic--nav" /></span>{n}</button>
      ))}
      {dock && <button type="button" className="tp-tabs-close" onClick={closeDock} aria-label={trx("Закрыть")}><span>✕</span>{T.back}</button>}
    </nav>
  );

  const boostMain = s && (
    <main className="tp-main tp-scroll">
      <div className="tp-score tp-score--small"><span className="tp-coin">{winter ? <Ic n="coin" /> : '👑'}</span><span className="tp-score-n">{fmt(L.points)}</span></div>
      <h3 className="tp-h">{T.daily}</h3>
      <div className="tp-cards">
        <button className="tp-card" disabled={!s.daily.fill} onClick={() => doDaily('fill')} type="button">
          <Ic n="fill" cls="tp-ic--card" /><b>{T.fill}</b><small>{T.fillD} · ⚡ {Math.floor(L.energy)} / {s.energyCap}</small><em>{fill(T.left, { n: s.daily.fill })}</em>
        </button>
        <button className="tp-card" disabled={!s.daily.turbo} onClick={() => doDaily('turbo')} type="button">
          <Ic n="turbo" cls="tp-ic--card" /><b>{T.turbo}</b><small>{T.turboD}</small><em>{fill(T.left, { n: s.daily.turbo })}</em>
        </button>
      </div>
      <h3 className="tp-h">{T.upgrades}</h3>
      {[['tap', <Ic n="tap" />, T.tap, T.tapD], ['cap', <Ic n="cap" />, T.cap, T.capD], ['regen', <Ic n="regen" />, T.regen, T.regenD]].map(([k, ic, name, d]) => (
        <button key={k} className="tp-row" type="button" disabled={s.cost[k] == null} onClick={() => doUpgrade(k)}>
          <span className="tp-row-ic">{ic}</span>
          <span className="tp-row-txt"><b>{name}</b><small>{d} · {fill(T.lvl, { n: s.lvl[k] })}</small></span>
          <span className={`tp-row-cost ${s.cost[k] != null && L.points < s.cost[k] ? 'tp-dim' : ''}`}>{s.cost[k] == null ? T.max : fmt(s.cost[k])}</span>
        </button>
      ))}
      <button className="tp-row tp-row--bot" type="button" disabled={s.hasBot} onClick={() => doUpgrade('bot')}>
        <span className="tp-row-ic"><Ic n="bot" /></span>
        <span className="tp-row-txt"><b>{T.bot}</b><small>{fill(T.botD, { h: s.botHours })}</small></span>
        <span className={`tp-row-cost ${!s.hasBot && L.points < s.cost.bot ? 'tp-dim' : ''}`}>{s.hasBot ? '✓' : fmt(s.cost.bot)}</span>
      </button>
      {shop && shop.length > 0 && (
        <>
          <h3 className="tp-h">{T.skinShop}</h3>
          <div className="tp-skins">
            {shop.map((k) => {
              const sk = SKINS.find((x) => x.id === k.id);
              const prev = sk ? skinPreview(sk) : null;
              // Олег 09.12: Стамбул продаётся всем (скин работает), «живая» лампа — только со всеми предыдущими скинами
              const locked = false;
              return (
                <button key={k.id} type="button" className={`tp-skin ${k.owned ? 'tp-skin--own' : ''} ${locked ? 'tp-skin--lock' : ''}`} onClick={() => (k.owned ? (k.nomint ? say(T.mintUsed, 'bad') : setMintOffer(k.id)) : locked ? say(T.needAll, 'bad') : buySkin(k.id))}>
                  {prev && (
                    <span className="skin-bonus-pic">
                      <img src={prev} alt="" draggable={false} />
                      {skinBonusLabel(k.id, uiLang) && <span className="skin-bonus-tag">{skinBonusLabel(k.id, uiLang)}</span>}
                    </span>
                  )}
                  <b>{T.skinNames[k.id] || k.id}</b>
                  <em className={!k.owned && L.points < k.price ? 'tp-dim' : ''}>{k.owned ? T.skinOwned : k.paused ? T.onSaleShort : <><Ic n="coin" /> {fmt(k.price)}</>}</em>
                  {locked && <small className="tp-skin-lock">🔒 {T.lampLock}</small>}
                  {k.owned && !k.nomint && <span className="tp-skin-nft">NFT ›</span>}
                </button>
              );
            })}
          </div>
          <div className="tp-btns">
            <button type="button" className="tp-row" onClick={() => { haptic('medium'); goBind(); }}><span className="tp-row-txt"><small>{T.bindNft}</small></span></button>
          </div>
        </>
      )}
      {finale && finale.test && (
        // только стейдж (сервер отдаёт test лишь на stage.*): проверить лампу без 308 млн очков
        <div className="tp-btns tp-finale-test">
          <button type="button" className="tp-row" onClick={() => doFinaleTest('grant')}><span className="tp-row-txt"><small>{T.testGrant}</small></span></button>
          <button type="button" className="tp-row" onClick={() => doFinaleTest('reset')}><span className="tp-row-txt"><small>{T.testReset}</small></span></button>
        </div>
      )}
      {/* витрина подгружается отдельно - поэтому в конце вкладки: кнопки выше не прыгают */}
      <BoostShop api={api} skin={skinId} T={T} say={say} onGranted={() => api('/state').then(applyServer)} />
    </main>
  );

  const tasksMain = (
    <TapperTasks data={tasks} reload={loadTasks} lang={uiLang} api={api} flush={flush} applyServer={applyServer} say={say} haptic={haptic} />
  );

  const medal = (i) => (i < 3 ? <Ic n={'medal-' + (i + 1)} cls="tp-ic--medal" /> : i + 1);
  const friendsMain = s && (
    <main className="tp-main tp-scroll">
      {!friends ? <div className="tp-loading">✦</div> : friends.ok === false ? <div className="tp-hint">{trx('Server error')}</div> : (
        <>
          <div className="tp-promo">
            <Ic n="gift" cls="tp-promo-ic" />
            <b>{T.friendsH}</b>
            <small>{fill(T.friendsRule, { t: friends.rules.taps, b: fmt(friends.rules.bonus), f: fmt(friends.rules.friendBonus), p: Math.round(friends.rules.share * 100) })}</small>
            <div className="tp-btns">
              <button type="button" className="tp-btn tp-btn--gold" onClick={() => { haptic('medium'); shareInvite('friend', friends.link, fill(T.shareText, { f: fmt(friends.rules.friendBonus) }), (T === TXT.ru || T === TXT_ALL.uk) ? 'ru' : 'en'); }}>{T.invite}</button>
              <button type="button" className="tp-btn" onClick={() => { haptic('medium'); if (!shareStory(friends.link, fill(T.storyText, { f: fmt(friends.rules.friendBonus), u: friends.link.replace('https://', '') }), (T === TXT.ru || T === TXT_ALL.uk) ? 'ru' : 'en')) say(T.storyNo, 'bad'); }}>{T.story}</button>
              <button type="button" className="tp-btn" onClick={() => doCopy(friends.link)}>{T.copy}</button>
            </div>
          </div>
          <div className="tp-stats">
            <div><b>{friends.invited}</b><small>{T.fInvited}</small></div>
            <div><b>{friends.tapping}</b><small>{T.fTapping}</small></div>
            <div><b>{friends.paid}</b><small>{T.fPaid}</small></div>
            <div><b>{fmt(friends.earned + friends.pending)}</b><small>{T.fEarned}</small></div>
          </div>
          {friends.list.length === 0 ? <div className="tp-hint tp-hint--c">{T.noFriends}</div> : (
            <ol className="tp-list">
              {friends.list.map((f, i) => (
                <li key={i}>
                  <span className="tp-nm"><LgIc id={f.league} /> {f.name}</span>
                  {f.paid ? <small className="tp-ok">{T.fOk}</small> : (
                    <span className="tp-prog"><i style={{ width: Math.round(f.progress * 100) + '%' }} /><em>{fill(T.fWait, { n: Math.round(f.progress * 100) })}</em></span>
                  )}
                  <b>{fmt(f.points)}</b>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </main>
  );

  const squadBlock = squad && squad.ok !== false && (
    <>
      <h3 className="tp-h tp-h--row"><span><Ic n="clan" /> {T.squadsH}</span><small>{fill(T.squadEnds, { t: leftTime(T, squad.endsAt) })}</small></h3>
      <div className="tp-prizes">
        <small>{fill(T.squadPrizes, { m: fmt(squad.activeMin) })}</small>
        <div>{squad.prizes.map((p, i) => <span key={i}>{medal(i)} {fmt(p)}</span>)}</div>
      </div>
      {squad.my ? (
        <div className="tp-promo tp-promo--squad">
          <small>{T.mySquad}</small>
          <b><Ic n="clan" /> {squad.my.name}</b>
          <div className="tp-squad-row">
            <span>{squad.my.place ? fill(T.place, { n: squad.my.place }) : '—'}</span>
            <span>{fmt(squad.my.pts)}</span>
            <span>{fill(T.squadActive, { n: squad.my.active })}</span>
          </div>
          <small>{fill(T.myWeek, { n: fmt(squad.myPts) })}</small>
          {squad.my.invite && (
            <div className="tp-btns">
              <button type="button" className="tp-btn tp-btn--gold" onClick={() => { haptic('medium'); shareInvite('squad', squad.my.invite, T.squadShare, (T === TXT.ru || T === TXT_ALL.uk) ? 'ru' : 'en'); }}>{T.squadInvite}</button>
              <button type="button" className="tp-btn" onClick={() => doCopy(squad.my.invite)}>{T.copy}</button>
            </div>
          )}
        </div>
      ) : (
        <div className="tp-promo tp-promo--squad">
          <small>{T.noSquad}</small>
          {onOpenClan && <div className="tp-btns"><button type="button" className="tp-btn tp-btn--gold" onClick={openClan}>{T.pickClan}</button></div>}
        </div>
      )}
      {squad.clans.length === 0 ? <div className="tp-hint tp-hint--c">{T.noSquads}</div> : (
        <ol className="tp-list">
          {squad.clans.map((c, i) => (
            <li key={i} className={c.me ? 'tp-me' : ''}><span className="tp-pos">{medal(i)}</span><span className="tp-nm"><Ic n="clan" /> {c.name}</span><b>{fmt(c.pts)}</b></li>
          ))}
        </ol>
      )}
      {squad.members.length > 0 && (
        <>
          <h3 className="tp-h">{T.squadMembers}</h3>
          <ol className="tp-list">
            {squad.members.map((m, i) => (
              <li key={i} className={m.me ? 'tp-me' : ''}><span className="tp-pos">{i + 1}</span><span className="tp-nm">{m.name}</span>{m.active && <small className="tp-ok">✓</small>}<b>{fmt(m.pts)}</b></li>
            ))}
          </ol>
        </>
      )}
      {squad.last.length > 0 && (
        <div className="tp-last"><small>{T.lastWeek}:</small> {squad.last.map((c, i) => <span key={i}>{medal(i)} {c.name}</span>)}</div>
      )}
    </>
  );

  const topMain = s && (
    <main className="tp-main tp-scroll">
      {!top ? <div className="tp-loading">✦</div> : (
        <>
          {squadBlock}
          <h3 className="tp-h">{T.players}</h3>
          {top.myRank && <div className="tp-myrank">{fill(T.myRank, { n: top.myRank })}</div>}
          <ol className="tp-list">
            {top.players.map((p, i) => (
              <li key={i} className={p.me ? 'tp-me' : ''}>
                <span className="tp-pos">{i < 3 ? <Ic n={'medal-' + (i + 1)} cls="tp-ic--medal" /> : i + 1}</span>
                <span className="tp-nm"><LgIc id={p.league} /> {p.name}</span>
                <small>{p.clan || ''}</small><b>{fmt(p.points)}</b>
              </li>
            ))}
          </ol>
        </>
      )}
    </main>
  );

  const overlays = (
    <>
      {gold && (
        objKind === 'atlantis' ? (
          // море (Олег 08.12): вместо золотой снежинки по экрану пробегает стимпанк-краб — успей тапнуть (тот же серверный бонус /golden)
          <button type="button" className="tp-goldflake tp-runcrab" key={gold.key} style={{ top: (18 + gold.x * 0.6) + '%' }} onPointerDown={(e) => { sndSnip(); catchGold(e); }}>
            <img src="/assets/tapper/crab-open.webp" alt="" draggable={false} />
          </button>
        ) : (
          <button type="button" className="tp-goldflake" key={gold.key} style={{ left: gold.x + '%' }} onPointerDown={catchGold}>❄</button>
        )
      )}
      {toast && <div className={`tp-toast tp-toast--${toast.kind}`} key={toast.key}>{toast.text}</div>}
      <div className="tp-fx" ref={fxRef} />
      {glitch && createPortal(<Glitch key={glitch} />, document.body)}
      {objKind === 'cyber' && <style>{CBOT_CSS}</style>}
      {cbot && createPortal(<CyberBot key={cbot.key} x={cbot.x} y={cbot.y} w={cbot.w} phase={cbot.phase} />, document.body)}
      {cbCracks && createPortal(<CyberCracks n={cbCracks.n} fade={cbCracks.fade} />, document.body)}
      {genie && createPortal(<Genie key={genie.key} x={genie.x} y={genie.y} say={genie.say || T.genieSay} long={genie.long} />, document.body)}
      {mintOffer && createPortal(
        <div className="tp-mint" onPointerDown={(e) => e.stopPropagation()} onClick={() => setMintOffer(null)}>
          <div className="tp-mint-box" onClick={(e) => e.stopPropagation()}>
            <b>{fill(T.mintH, { s: T.skinNames[mintOffer] || mintOffer })}</b>
            <small>{T.mintD}</small>
            <div className="tp-mint-price">{T.mintPrice} <em>{MINT_TON[mintOffer] ?? '—'} GRAM</em></div>
            {mintOffer === 'istanbul' && !(finale && finale.prevAll)
              ? <small className="tp-mint-need">🔒 {T.mintLampNeed}</small>
              : <MintGate key={mintOffer} skin={mintOffer} lang={uiLang} mintLabel={T.mintGo} onMint={() => goMint(mintOffer)} />}
            <button type="button" className="tp-mint-later" onClick={() => setMintOffer(null)}>{T.mintLater}</button>
          </div>
        </div>, document.body)}      {swarm && createPortal(<Swarm key={swarm.key} x={swarm.x} y={swarm.y} />, document.body)}
      {nail && createPortal(<Nail key={nail.key} {...nail} />, document.body)}
      {smash && createPortal(<ScreenCrack key={smash.key} x={smash.x} y={smash.y} />, document.body)}
    </>
  );
  const rootCls = `tp-root ${winter ? 'tp-winter' : 'tp-gold'} ${winter && xmas ? 'tp-xmas' : ''} ${turboOn ? 'tp-turbo' : ''}`;
  const sheetHead = (onX) => (
    <header className="tp-head">
      <button className="tp-close" onClick={onX} type="button" aria-label={trx("Закрыть")}>✕</button>
      <div className="tp-title">{T.title}</div>
      {s && <div className="tp-season">{fill(T.season, { d: seasonDate })}</div>}
      {s && tab !== 'tasks' && <TasksButton data={tasks} lang={uiLang} onClick={() => setTab('tasks')} className="tpt-btn--head" />}
    </header>
  );

  // ── Режим «на главном экране» ──
  if (dock) {
    return (
      <>
        <div className="tp-dock-layer" ref={layerRef} aria-hidden={!open} data-tp-jolt="">
          {spot && (
            <div className="tp-dock-ball" ref={stageRef} style={{ left: spot.left, top: spot.top, width: spot.width, '--hang': (DOCK_THREAD + spot.width * 0.44) + 'px' }}>
              {broken ? (
                <div className="tp-dock-broken">{fill(objKind === 'ball' ? T.newBall : T.newAny, { s: brokenLeft })}</div>
              ) : (
                <div className="tp-hang">{ball}</div>
              )}
              {!open && !broken && <div className="tp-dock-hint">{objKind === 'ball' ? T.dockHint : T.dockHintAny}</div>}
              {turboOn && <div className="tp-turbo-badge"><Ic n="turbo" /> ×{s.turboMult}</div>}
              {s && <BoostBadges s={s} sAt={L.sAt} skin={skinId} T={T} dock lift={!!turboOn} />}
            </div>
          )}
        </div>
        {createPortal(
          <div className={`tp-dock-portal ${winter ? 'tp-winter' : 'tp-gold'}`}>
            {open && (
              <div className={`tp-dockbar ${turboOn ? 'tp-turbo' : ''}`}>
                {!s ? <div className="tp-dockbar-load">✦</div> : (
                  <>
                    <div className="tp-dockbar-top">
                      <div className="tp-score tp-score--dock">
                        <span className="tp-coin">{winter ? <Ic n="coin" /> : '👑'}</span>
                        <span className="tp-score-n">{fmt(L.points)}</span>
                      </div>
                      <div className="tp-dock-league"><LgIc id={lg.cur.id} /> {T.leagues[lg.cur.id]}</div>
                    </div>
                    {onlineEl}
                    {inBall}
                    {energy}
                    {quickBoosts}
                  </>
                )}
                {tabsNav('tp-tabs--dock')}
                {s && tab === 'tap' && <TasksButton data={tasks} lang={uiLang} onClick={() => { haptic('medium'); setTab('tasks'); }} className="tpt-btn--dock" />}
              </div>
            )}
            {open && s && tab !== 'tap' && (
              <div className={`${rootCls} tp-sheet`}>
                <div className="tp-bg" />
                {sheetHead(() => setTab('tap'))}
                {tab === 'boost' ? boostMain : tab === 'friends' ? friendsMain : tab === 'tasks' ? tasksMain : topMain}
                {tabsNav()}
              </div>
            )}
            {overlays}
          </div>,
          document.body,
        )}
      </>
    );
  }

  // ── Отдельное окно (не-зимние скины, кнопка «Тап») ──
  // фон окна — главная картинка текущего скина (лёд — из CSS, у него свой праздничный фон)
  const bgStyle = skinId !== 'ice' && skinBg && skinBg.portrait ? {
    backgroundImage: `linear-gradient(180deg, rgba(4,10,24,.62) 0%, rgba(4,10,24,.12) 26%, rgba(4,10,24,.1) 50%, rgba(4,10,24,.6) 78%, rgba(4,10,24,.88) 100%), url(${skinBg.portrait})`,
    backgroundSize: 'cover', backgroundPosition: 'center top',
  } : undefined;

  return createPortal(
    <div className={rootCls} data-tp-jolt="">
      <div className="tp-bg" style={bgStyle} />
      <div className="tp-snow" aria-hidden="true">{flakes.map((f, i) => <i key={i} style={f} />)}</div>
      {sheetHead(onClose)}

      {!s ? <div className="tp-loading">✦</div> : (
        <>
          {tab === 'tap' && (
            <main className="tp-main">
              <div className="tp-score">
                <span className="tp-coin">{winter ? <Ic n="coin" /> : '👑'}</span>
                <span className="tp-score-n">{fmt(L.points)}</span>
              </div>
              <div className="tp-league">
                <span className="tp-league-cur"><LgIc id={lg.cur.id} /> {T.leagues[lg.cur.id]}</span>
                {lg.nxt && <span className="tp-league-next">{fill(T.next, { l: T.leagues[lg.nxt.id], n: fmt(lg.nxt.min - L.points) })}</span>}
                <div className="tp-league-bar"><i style={{ width: lg.pct + '%' }} /></div>
              </div>
              {s.clan && <div className="tp-clan">{fill(T.clan, { c: s.clan })}</div>}
              {onlineEl}
              <div className="tp-stage" ref={stageRef}>
                <div className="tp-halo" />
                {broken ? (
                  <div className="tp-broken">
                    <div className="tp-broken-cap">{winter ? '🎄' : '👑'}</div>
                    <div className="tp-broken-t">{fill(objKind === 'ball' ? T.newBall : T.newAny, { s: brokenLeft })}</div>
                  </div>
                ) : (
                  <div className="tp-hang" ref={hangRef} style={{ '--hang': hang + 'px' }}>{ball}</div>
                )}
                {turboOn && <div className="tp-turbo-badge"><Ic n="turbo" /> {T.turboOn}</div>}
                {s && <BoostBadges s={s} sAt={L.sAt} skin={skinId} T={T} />}
              </div>
              {inBall}
              {energy}
              {quickBoosts}
            </main>
          )}
          {tab === 'boost' && boostMain}
          {tab === 'friends' && friendsMain}
          {tab === 'top' && topMain}
          {tab === 'tasks' && tasksMain}
          {tabsNav()}
        </>
      )}
      {overlays}
    </div>,
    document.body,
  );
}
