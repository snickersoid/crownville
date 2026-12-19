import db from './db.js';
import { tt } from './_ticktimer.js';
import { SYSTEM_PLAYER_ID, isSystemPlayer } from './system-market.js';
import { getResearchBonuses } from './research.js';
import { getHeroBonuses, getPlayerHeroBonuses } from './heroes.js';
import { getClanBonuses } from './clan-research.js';
import { creditSystem, debitSystem } from './system-treasury.js';
import { notifyPlayer, notifyPlayerMarketSale, notifyPlayerEggSale } from './notify.js';
import { mmBuyExceedsSellerCap, recordMMBuy } from './market-guard.js';
import { getSimBand, getSimPrice } from './mm-market-sim.js';
import { SHOP_PRICES } from './artifacts.js';

// Аккаунт-владелец MM. По умолчанию из env, но может быть переопределён
// сохранённым конфигом (mm_auto_config.playerId) — так «свой» MM привязывается к
// нужному аккаунту без правки env (Olegka 2026-08-22: MM на аккаунт Олега для gold_ton).
let MM_PLAYER_ID = process.env.MM_PLAYER_ID || '<ADMIN_TG_ID>';
const MM_ALERT_CHAT = process.env.MM_PLAYER_ID || '<ADMIN_TG_ID>';
const STATS_BOT_TOKEN = process.env.STATS_BOT_TOKEN || '';
// Olegka 2026-08-27 (voice): «почему для торгов не используешь АММ из банка? на что
// я собираю там деньги? используй АММ и все ЛИКВИДНЫЕ пары». АММ (отдел банка)
// определяет 6 пар, а дирижёр торговал лишь 4 — яичные пары АММ (eggs_ton/eggs_gold)
// он игнорировал, хотя на них ЖИВАЯ ликвидность (аудит 27.08: 47 реальных лотов
// eggs_ton у флора 0.00035 TON ≈ 18.7 TON навеса + 16 лотов eggs_gold у 1499–1500
// голд). Добавляю обе egg-пары в дирижёр: eggs_gold — за голд (казна голда в избытке,
// TON не движется), eggs_ton — под ТЕМ ЖЕ суточным TON-капом (MAX_TON_PER_DAY) и
// анти-фармом по продавцу, что gold_ton → суммарный отток TON к живым НЕ растёт,
// просто дирижёр теперь абсорбирует и egg-навес, «поднимая» яйца по мере торгов.
const VALID_PAIRS = ['food_gold', 'wood_gold', 'ore_gold', 'gold_ton', 'eggs_ton', 'eggs_gold'];

// Balance reserves — never spend below these
const RESERVE = { gold: 50000, food: 50000, wood: 50000, ore: 50000, tons: 5 };
const MAX_ORDERS_PER_PAIR = 80;
// Olegka 2026-08-31: «выкупай с лимитом х2 от сейчас» — удваиваю пропускную
// способность выкупа за цикл (число лотов и TON/цикл), чтобы удвоенный суточный
// бюджет реально расходовался, а не упирался в цикловые лимиты.
const MAX_BUY_PER_CYCLE = 60;   // было 30
const MAX_TON_PER_CYCLE = 20;   // было 10
// «Ниже флора в 50% подбирай без страха»: лоты с ценой ≤ этой доли флора считаем
// ГЛУБОКИМ демпингом и выкупаем ДАЖЕ сверх анти-фарм лимита на продавца (общий
// суточный/цикловой TON-кап всё равно ограничивает совокупный отток).
const DEEP_DUMP_FLOOR_FRAC = 0.5;
// Суточный лимит выкупа по gold_ton. Olegka 2026-08-23 «регулируй коридор сам как
// лучший экономист, доверяю тебе и своей ММ». РЕШЕНИЕ ЭКОНОМИСТА: золото в игре
// ПЕРЕизбыточно (аудиты 21–23.08: ~1.5 млрд, инфляция, копится у китов), поэтому
// тратить дефицитный TON аккаунта на скупку абундантного золота нерационально —
// снижаю суточный лимит 10→5 TON (сохранение капитала, коридор поддерживаем мягче).
// Olegka 2026-08-24 (voice): «дирижёр может использовать для торгов TON из АММ и
// все активы… пора делать экономику, а не играться в печатный станок». Владелец
// разрешил ММ (руке дирижёра) торговать активами Дома — не только своим карманным
// балансом. Поэтому: (1) ММ подтягивает рабочий float TON/голда из казны SYSTEM
// (вход АММ + сборы площадки копятся именно там) — см. topUpFromTreasury; (2)
// суточный лимит выкупа поднят 5→25 TON, чтобы реально двигать рынок. Реальный
// отток TON Дома к ЖИВЫМ игрокам по-прежнему капается этим лимитом + анти-фармом
// по продавцу, а бо́льшая часть контрагентов — сим-ММ (mmk_/npc_), где TON просто
// крутится внутри системы. Казну не осушаем ниже SYSTEM_TON_FLOOR.
// Olegka 2026-08-27 (аудит): прежний тезис «золото ИЗБЫТОЧНО» опровергнут — реального
// золота у ЖИВЫХ игроков всего ~1.05 млрд (80.6M на руках + 970M в банке) и оно
// СЖИМАЕТСЯ (было 1.54 млрд 21.08, просело от срезки банк-ставок ×4); 11 млрд — это
// на 99.3% мёртвая казна SYSTEM. Раз золото у людей дефицитно, «чайки» сливают его
// по 1e-7…6e-7 TON/голд (спред к нашей перепродаже ~×3-4 — жирные, ПРИБЫЛЬНЫЕ выкупы).
// ММ упирался в лимит уже к полудню, а гора дешёвого золота висела невыкупленной →
// поднимаю суточный кап 25→40, чтобы дирижёр весь день «потихоньку» абсорбировал
// дампы и переставлял выше (задача Олега «откупай дешёвое золото у чаек и переставляй
// выше, создавай экономику»). Реальный отток TON к живым по-прежнему бьётся анти-фармом
// (1 TON/продавца/сутки) и этим капом, а на релисте TON возвращается в казну со спредом.
// Olegka 2026-08-31: «выкупай с лимитом х2 от сейчас» — удваиваю суточный кап
// выкупа 40→80. Голд у живых дефицитен, чайки сливают его дёшево (спред к
// перепродаже ×2-4, прибыльные выкупы); дирижёр должен весь день абсорбировать
// дампы, не упираясь в кап к полудню. Отток реального TON к живым по-прежнему
// бьётся анти-фармом (кроме глубоких дампов ≤50% флора) и этим капом, на релисте
// TON возвращается в казну со спредом.
const MAX_TON_PER_DAY = 80;
// Казна Дома как источник капитала ММ («TON из АММ и все активы»). ММ поднимает
// свой рабочий баланс до float'а, забирая недостачу из SYSTEM, но НИКОГДА не
// опускает казну ниже флора (буфер под доход АММ/биржи и обязательства Дома).
const SYSTEM_TON_FLOOR = 150;              // не трогаем последние 150 TON казны
const SYSTEM_GOLD_FLOOR = 1_000_000_000;   // и последний 1 млрд голда казны
const MM_TON_FLOAT = 20;                    // рабочий запас TON у ММ-аккаунта
const MM_GOLD_FLOAT = 5_000_000;           // рабочий запас голда у ММ-аккаунта
// Пол цены продажи золота по паре gold_ton (Olegka 2026-08-22): MM должен «немного
// смещать цену выше 0.000001 TON за 1 голд, примерно 0.0000015–0.000002». Ставим
// нижнюю планку выставления так, чтобы наши лоты не падали ниже этого коридора.
// Рынок поддерживает 7 знаков после запятой (0.0000001), MM округляет цены gold_ton
// до 7 знаков (остальные пары — до 6).
// Olegka 2026-08-23 (регулирование коридора «как экономист»): пол 0.0000015 был
// ~2× выше реальной клиринговой цены рынка (~7e-7) и ~1.5× выше коридора sim-ММ
// (~1.03e-6) → перевыставленное золото НИКОГДА не продавалось, аккаунт лишь копил
// золото и сливал TON. Опускаю пол до 0.0000011 (чуть выше коридора sim-ММ): теперь
// скупленное золото может РАУНД-ТРИПНУТЬ обратно в TON (ММ зарабатывает спред, а не
// хоардит), сохраняя премию над дешёвыми дамперами.
const GOLD_TON_MIN_SELL_PRICE = 0.0000011;
// Olegka 2026-08-23: «если будет очень низко ставить — то откупай». Исключение из
// правила «ММ торгует только с друзьями (mmk_*)»: если СТОРОННИЙ игрок выставляет
// золото по gold_ton очень дёшево (≤ 0.0000001 TON за 1 голд — «дно», т.е. ниже
// коридора 0.0000015–0.000002, «1/1»), MM всё же выкупает такой лот — чтобы дампер не
// ронял цену золота и дешёвое золото уходило системе, а не «чайкам». Обычные (не
// дешёвые) лоты чужаков по-прежнему не трогаем. Бюджет ограничен суточным лимитом MAX_TON_PER_DAY.
const GOLD_TON_STRANGER_BUYOUT_MAX_PRICE = 0.0000001;
// Olegka 2026-08-28 (heads-up про раздачу сундуков CS): «делай ПРОСАДКУ, НЕ выкупай
// дорого» — тогда потолок выкупа опускали до 2e-7 (ММ не жёг TON на поддержку дна).
// Olegka 2026-08-30 (voice): «хочу чтобы АММ работал нормально, чтобы из открытых
// позиций людей брались деньги и торговались на реальном рынке; цена золота должна
// быть справедливой». Раздача давно прошла, а голд провалился в 5× (2e-7 при
// справедливой ~1.06e-6). ВОЗВРАЩАЮ защиту: потолок выкупа = GOLD_TON_MIN_SELL_PRICE
// (1.1e-6). Теперь дирижёр снова откупает дешёвые дампы деньгами КАЗНЫ Дома (вход
// AMM + сборы → topUpFromTreasury) и переторговывает их выше на РЕАЛЬНОМ рынке —
// именно это и есть «деньги из позиций людей работают на рынке». Отток реального TON
// к живым по-прежнему бьётся анти-фармом (1 TON/продавца/сутки) + суточным капом
// MAX_TON_PER_DAY, а на релисте TON возвращается в казну со спредом.
const GOLD_TON_BUYOUT_MAX_PRICE = GOLD_TON_MIN_SELL_PRICE;
// Olegka 2026-09-02 (voice/text): «откупай у людей ТОЛЬКО когда цена ниже 60-80% от
// нашего коридора, про который никому не надо знать». Секретный порог выкупа gold_ton:
// откупаем голд у ЖИВЫХ игроков ТОЛЬКО если цена лота глубоко ниже коридора — ≤ этой
// доли от ЦЕНТРА живого коридора ММ (getSimBand.center). Всё, что дороже — НЕ трогаем,
// пусть цена свободно гуляет/падает (Олег хочет непредсказуемый график до 1.9 TON/1М и
// обратно). Порог считается на сервере из живого коридора и НИКУДА не отдаётся (в фид/
// клиент/API не попадает) — «про который никому не надо знать». 0.70 — середина 60-80%.
const GOLD_TON_BUYOUT_CORRIDOR_FRAC = 0.70;
// Olegka 2026-08-24: «ММ на ресурсах пусть НЕ держат флор. Люди ставят какую хотят
// цену — просто откупай, если ставят на 50% ниже нашего коридора». Т.е. ресурсные
// ММ (wood/food/ore) больше НЕ выкупают всё, что дешевле нашего дна (не «держат
// флор»). Дампы выкупаем только при глубоком демпинге: цена лота ≤ 50% от ЦЕНТРА
// коридора (getSimBand). Перекупленное перевыставляем не ниже min коридора, чтобы
// не воссоздавать дешёвый флор. Для gold_ton логика не меняется (см. ниже).
// Olegka 2026-08-27 (voice): «удерживай коридор, НЕ в сторону роста, ДЕРЖИ ФЛОР».
// Разворот прежнего «ресурсные ММ НЕ держат флор»: теперь дирижёр АБСОРБИРУЕТ любой
// ресурс-лот, выставленный ПО или НИЖЕ нижней границы коридора (getSimBand.min), и
// переставляет его в [min..center] — так флор реально держится, а Дом снимает спред.
// Голд на выкуп берётся из float'а казны (перекладка внутри системы, не эмиссия TON);
// объём на продавца ограничен анти-фармом (MM_SELL_CAP_GOLD_PER_DAY), на цикл — MAX_BUY_PER_CYCLE.
const RES_BUYOUT_MAX_FRAC = 0.5; // (устар.) прежний порог «глубокий демпинг ≤50% центра»; теперь держим флор по band.min
// ── Egg-пары (Olegka 2026-08-27) ──────────────────────────────────────────────
// Авторитетный флор яиц (зеркалит routes/market.js EGG_FLOOR; совпадает с живым
// рынком). Sim-коридор яиц (~96 голд) ОТОРВАН от реальности (реальный рынок 1499
// голд / 0.00035 TON) — для egg-пар используем ЭТОТ флор, а не getSimBand.
// Яйца лежат в player.basiliskEggs, а НЕ в resources — все ветки ниже это учитывают.
const EGG_FLOOR = { eggs_ton: 0.000002, eggs_gold: 1 }; // EGGPRICE-1212, Олег 13.12.2026 (было 0.000175 / 750)
// Рынок жёстко держит флор → sub-флор лотов нет. Дирижёр абсорбирует НАВЕС у флора:
// выкупаем лоты ≤ флор×1.02 (кластер у флора) и перевыставляем выше на маркап, мягко
// поднимая цену яиц и расчищая дампы «чаек». Покупка ≠ эмиссия: ММ держит РЕАЛЬНЫЕ
// купленные яйца и продаёт их живым покупателям (спрос на яйца есть — зима/василиски).
const EGG_BUYOUT_MAX_MULT = 1.02;
function isEggPair(pair) { return pair === 'eggs_ton' || pair === 'eggs_gold'; }
const DIGEST_INTERVAL_MS = 30 * 60 * 1000; // 30 min periodic digest

function getMskDate() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' });
}

// Сколько TON уже потрачено на выкуп gold_ton за текущий MSK-день (персистентно,
// переживает рестарт контейнера). Сброс — при смене календарной даты.
function _getTonSpentToday() {
  const rec = db.getSetting('mm_ton_day');
  const today = getMskDate();
  if (!rec || rec.date !== today) return 0;
  return safeNum(rec.spent);
}

function _addTonSpentToday(amount) {
  const today = getMskDate();
  const rec = db.getSetting('mm_ton_day');
  const base = (rec && rec.date === today) ? safeNum(rec.spent) : 0;
  db.setSetting('mm_ton_day', { date: today, spent: +(base + safeNum(amount)).toFixed(4) });
}

async function sendAlert(text) {
  if (!STATS_BOT_TOKEN) return;
  try {
    await fetch(`https://api.telegram.org/bot${STATS_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: MM_ALERT_CHAT, text: '🤖 MM Alert\n\n' + text, parse_mode: 'HTML' }),
    });
  } catch (e) { console.error('[mm] alert send error:', e.message); }
}

let _lastAlertTime = {};
function alertThrottled(key, text, cooldownSec = 600) {
  const now = Date.now();
  if (_lastAlertTime[key] && now - _lastAlertTime[key] < cooldownSec * 1000) return;
  _lastAlertTime[key] = now;
  sendAlert(text);
}
const PAIR_META = {
  food_gold: { sell: 'food', quote: 'gold', name: 'Food / Gold' },
  wood_gold: { sell: 'wood', quote: 'gold', name: 'Wood / Gold' },
  ore_gold:  { sell: 'ore',  quote: 'gold', name: 'Ore / Gold' },
  gold_ton:  { sell: 'gold', quote: 'ton',  name: 'Gold / GRAM' },
  eggs_ton:  { sell: 'eggs', quote: 'ton',  name: 'Eggs / GRAM' },
  eggs_gold: { sell: 'eggs', quote: 'gold', name: 'Eggs / Gold' },
};

function safeNum(v) { return Number.isFinite(v) ? v : 0; }

// Olegka 2026-08-23: «ММ больше не откупаю у чужаков, только друг с другом торгуют».
// MM (аккаунт Олега) НЕ выкупает лоты сторонних живых игроков — торгует только с
// симуляционными ММ (mmk_*). Так TON/голд крутятся внутри системы, а не «уходят
// чайкам». Сторонний продавец нам продать не может.
function isMMFriendSeller(id) {
  return String(id).startsWith('mmk_');
}

// ─── Мульти-аккаунт ММ (Olegka 2026-08-24: «запусти ММ Заря тоже») ───
// Дирижёр ведёт рынок с НЕСКОЛЬКИХ аккаунтов Дома (Олег <ADMIN_TG_ID> + Заря <ADMIN_TG_ID>).
// Список берём из mm_auto_config.accounts (fallback — одиночный playerId). Кэшируем,
// чтобы не дёргать settings на каждый ордер в orderbook; обновляем в setAutoConfig,
// initMM и в начале каждого тика авто-стратегии.
let _mmAccountIds = null;
function refreshMMAccounts() {
  const cfg = getAutoConfig();
  _mmAccountIds = (Array.isArray(cfg.accounts) && cfg.accounts.length)
    ? cfg.accounts.map(String)
    : [String(cfg.playerId || MM_PLAYER_ID)];
  return _mmAccountIds;
}
function getMMAccountIds() { return _mmAccountIds || refreshMMAccounts(); }
// «Наш» ли это аккаунт (любой из ММ-аккаунтов Дома). Важно: ни один ММ-аккаунт не
// должен торговать с ДРУГИМ ММ-аккаунтом (иначе два бота гоняют активы Дома по кругу).
function isMMAccount(id) { return getMMAccountIds().includes(String(id)); }

// Подтянуть рабочий капитал ММ-аккаунта из казны Дома (SYSTEM = вход АММ + сборы).
// Реализует наказ Олега «дирижёр использует для торгов TON из АММ и все активы»:
// ММ больше не ограничен карманным балансом аккаунта — недостачу до float'а берём
// из казны, не опуская её ниже флора. Это перекладка ВНУТРИ системы (не эмиссия и
// не движение реального TON): реальный отток к живым игрокам ограничен суточным
// лимитом выкупа в самом цикле. Вызывается в начале runAutoOnce для текущего аккаунта.
function topUpFromTreasury(pairs) {
  try {
    const sys = db.getPlayer(SYSTEM_PLAYER_ID) || {};
    const sysTons = safeNum(Number(sys.tons));
    const sysGold = safeNum(Number(sys.resources?.gold));
    const bal = _getBalances();
    const list = Array.isArray(pairs) ? pairs : [];

    // TON — если торгуем любую TON-пару (gold_ton/eggs_ton) и своего TON меньше float'а.
    if ((list.includes('gold_ton') || list.includes('eggs_ton')) && bal.tons < MM_TON_FLOAT) {
      const want = MM_TON_FLOAT - bal.tons;
      const avail = Math.max(0, sysTons - SYSTEM_TON_FLOOR);
      const pull = +Math.min(want, avail).toFixed(4);
      if (pull > 0) {
        debitSystem({ tons: pull, source: 'mm_treasury_topup' });
        const p = db.getOrCreatePlayer(MM_PLAYER_ID);
        db.updatePlayer(MM_PLAYER_ID, { tons: +(safeNum(Number(p.tons)) + pull).toFixed(4) });
      }
    }

    // Голд — валюта покупки ресурс-пар (и quote голд-пар); держим рабочий float.
    if (bal.gold < MM_GOLD_FLOAT) {
      const want = MM_GOLD_FLOAT - bal.gold;
      const avail = Math.max(0, sysGold - SYSTEM_GOLD_FLOOR);
      const pull = Math.floor(Math.min(want, avail));
      if (pull > 0) {
        debitSystem({ gold: pull, source: 'mm_treasury_topup' });
        const p = db.getOrCreatePlayer(MM_PLAYER_ID);
        const res = { ...(p.resources || {}) };
        res.gold = +(safeNum(res.gold) + pull).toFixed(1);
        db.updatePlayer(MM_PLAYER_ID, { resources: res });
      }
    }
  } catch (e) { console.error('[mm] treasury top-up:', e.message); }
}

function getMarketLevel(telegramId) {
  const buildings = db.getPlayerBuildings(telegramId);
  const market = buildings.find(b => b.type === 'market');
  return market ? (market.level || 1) : 1;
}

function getCommissionRate(telegramId) {
  const marketLevel = getMarketLevel(telegramId);
  const player = db.getPlayer(telegramId);
  const researchBonus = player ? (getResearchBonuses(player.research).market_commission_reduce || 0) / 100 : 0;
  const heroBonus = player ? (getPlayerHeroBonuses(player).market_commission_reduce || 0) / 100 : 0;
  const clanBonus = (getClanBonuses(telegramId).market_commission_reduce || 0) / 100;
  return Math.max(0.01, 0.10 - (marketLevel - 1) * 0.0125 - researchBonus - heroBonus - clanBonus);
}

function getFloorPrice(pair) {
  const orders = db.getActiveOrders(pair)
    .filter(o => !isSystemPlayer(o.playerId) && !isMMAccount(o.playerId))
    .sort((a, b) => a.pricePerUnit - b.pricePerUnit);
  if (!orders.length) return 0;
  const top10 = orders.slice(0, 10);
  return +(top10.reduce((s, o) => s + o.pricePerUnit, 0) / top10.length).toFixed(6);
}

function getOrderbook(pair) {
  const all = db.getActiveOrders(pair).sort((a, b) => a.pricePerUnit - b.pricePerUnit);
  const orders = all.map(o => ({
    id: o.id,
    playerId: o.playerId,
    pair: o.pair,
    amount: o.amount,
    pricePerUnit: o.pricePerUnit,
    totalCost: +(o.amount * o.pricePerUnit).toFixed(4),
    createdAt: o.createdAt,
    isMM: isMMAccount(o.playerId),
    isSystem: isSystemPlayer(o.playerId),
    isNPC: String(o.playerId).startsWith('npc_'),
    sellerName: isSystemPlayer(o.playerId) ? 'SYSTEM' : (db.getPlayer(o.playerId)?.username || o.playerId),
  }));
  const nonMM = orders.filter(o => !o.isMM && !o.isSystem);
  const top10 = nonMM.slice(0, 10);
  const floorPrice = top10.length ? +(top10.reduce((s, o) => s + o.pricePerUnit, 0) / top10.length).toFixed(6) : 0;
  const totalVolume = nonMM.reduce((s, o) => s + o.amount, 0);
  const totalValue = +nonMM.reduce((s, o) => s + o.totalCost, 0).toFixed(4);
  return { orders, floorPrice, totalVolume, totalValue, orderCount: nonMM.length };
}

// ─── Buy order as MM player ───

function mmBuyOrder(orderId) {
  const order = db.getOrder(orderId);
  if (!order || order.status !== 'active') throw new Error('Order not found or already filled');
  if (isMMAccount(order.playerId)) throw new Error('Cannot buy own MM order');

  const buyer = db.getOrCreatePlayer(MM_PLAYER_ID);
  const sellerId = order.playerId;
  const isSystem = isSystemPlayer(sellerId);
  const seller = db.getOrCreatePlayer(sellerId);
  const pair = order.pair;
  const meta = PAIR_META[pair];
  if (!meta) throw new Error('Invalid pair');
  const isGoldTon = pair === 'gold_ton';

  const totalCost = +(order.amount * order.pricePerUnit).toFixed(4);
  // MM is exempt from commission (game-owner's account), other side pays theirs
  const sellerComm = isSystem ? 0 : getCommissionRate(sellerId);
  const isEgg = isEggPair(pair);

  if (isEgg) {
    // Egg-пары (Olegka 2026-08-27): продаваемый актив — ЯЙЦА (player.basiliskEggs),
    // оплата в TON (eggs_ton) или голде (eggs_gold). ММ освобождён от комиссии, берёт
    // полный объём яиц; продавец получает оплату за вычетом СВОЕЙ комиссии, комиссия
    // уходит в казну. MM держит реально купленные яйца в basiliskEggs (не эмиссия).
    const payTon = pair === 'eggs_ton';
    const buyerHas = payTon ? safeNum(buyer.tons) : safeNum(buyer.resources?.gold);
    if (buyerHas < totalCost) throw new Error(`Not enough ${payTon ? 'GRAM' : 'gold'}. Need: ${totalCost}, have: ${buyerHas.toFixed(4)}`);
    const eggsForBuyer = order.amount; // MM gets full amount, no commission
    const payForSeller = payTon ? +(totalCost * (1 - sellerComm)).toFixed(4) : Math.floor(totalCost * (1 - sellerComm));
    const buyerEggs = Math.floor(safeNum(Number(buyer.basiliskEggs)));

    // Списываем оплату с ММ и кладём ему яйца.
    if (payTon) {
      db.updatePlayer(MM_PLAYER_ID, {
        tons: Math.max(0, +(safeNum(buyer.tons) - totalCost).toFixed(4)),
        basiliskEggs: buyerEggs + eggsForBuyer,
      });
    } else {
      const buyerRes = { ...buyer.resources };
      buyerRes.gold = +(safeNum(buyerRes.gold) - totalCost).toFixed(1);
      db.updatePlayer(MM_PLAYER_ID, { resources: buyerRes, basiliskEggs: buyerEggs + eggsForBuyer });
    }

    // Зачисляем продавцу.
    if (isSystem) {
      if (payTon) {
        db.updatePlayer(SYSTEM_PLAYER_ID, { tons: +(safeNum(seller.tons) + totalCost).toFixed(4) });
      } else {
        const sysRes = { ...(seller.resources || {}) };
        sysRes.gold = +(safeNum(sysRes.gold) + totalCost).toFixed(1);
        db.updatePlayer(SYSTEM_PLAYER_ID, { resources: sysRes });
      }
    } else if (payTon) {
      db.updatePlayer(sellerId, {
        tons: +(safeNum(seller.tons) + payForSeller).toFixed(4),
        marketTonEarned: +((seller.marketTonEarned || 0) + payForSeller).toFixed(4),
      });
      notifyPlayerEggSale(sellerId, `💰 Твой лот яиц продан за ${totalCost} GRAM.\nЗачислено <b>${payForSeller} GRAM</b> на баланс.`);
    } else {
      const sellerRes = { ...(db.getOrCreatePlayer(sellerId)).resources };
      sellerRes.gold = +(safeNum(sellerRes.gold) + payForSeller).toFixed(1);
      db.updatePlayer(sellerId, { resources: sellerRes });
      notifyPlayerEggSale(sellerId, `💰 Твой лот яиц продан.\nЗачислено <b>${payForSeller} 🪙 золота</b> на баланс.`);
    }

    const commAmt = isSystem ? 0 : (payTon ? +(totalCost * sellerComm).toFixed(4) : Math.floor(totalCost * sellerComm));
    if (commAmt > 0) creditSystem(payTon ? { tons: commAmt, source: `mm_fill_${pair} #${orderId}` } : { gold: commAmt, source: `mm_fill_${pair} #${orderId}` });

    db.updateOrder(orderId, {
      status: 'filled', filledAt: Math.floor(Date.now() / 1000), filledBy: MM_PLAYER_ID,
      buyerName: 'MM', sellerName: isSystem ? 'SYSTEM' : (seller.username || sellerId),
      buyerCommission: 0, sellerCommission: commAmt, totalCost,
    });
    logAction('buy', pair, order.amount, order.pricePerUnit, totalCost, 0);
    console.log(`[mm] BUY #${orderId}: ${order.amount} ${pair} @ ${order.pricePerUnit} = ${totalCost} ${payTon ? 'TON' : 'gold'} (no MM fee)`);
    return { orderId, pair, amount: order.amount, price: order.pricePerUnit, totalCost, commission: 0, resourceReceived: order.amount };
  }

  if (isGoldTon) {
    if (safeNum(buyer.tons) < totalCost) throw new Error(`Not enough GRAM. Need: ${totalCost}, have: ${safeNum(buyer.tons).toFixed(4)}`);
    const goldForBuyer = order.amount; // MM gets full amount, no commission
    const tonForSeller = +(totalCost * (1 - sellerComm)).toFixed(4);

    const buyerRes = { ...buyer.resources };
    buyerRes.gold = +(safeNum(buyerRes.gold) + goldForBuyer).toFixed(1);
    db.updatePlayer(MM_PLAYER_ID, {
      tons: Math.max(0, +(safeNum(buyer.tons) - totalCost).toFixed(4)),
      resources: buyerRes,
    });

    if (isSystem) {
      db.updatePlayer(SYSTEM_PLAYER_ID, { tons: +(safeNum(seller.tons) + totalCost).toFixed(4) });
    } else {
      db.updatePlayer(sellerId, {
        tons: +(safeNum(seller.tons) + tonForSeller).toFixed(4),
        marketTonEarned: +((seller.marketTonEarned || 0) + tonForSeller).toFixed(4),
      });
      notifyPlayerMarketSale(sellerId, `💰 Твой лот на рынке продан: <b>${order.amount} 🪙 золота</b> за ${totalCost} GRAM.\nЗачислено <b>${tonForSeller} GRAM</b> на баланс.`);
    }
  } else {
    if (safeNum(buyer.resources?.gold) < totalCost) throw new Error(`Not enough gold. Need: ${totalCost}, have: ${safeNum(buyer.resources?.gold).toFixed(1)}`);
    const resourceForBuyer = order.amount; // MM gets full amount, no commission
    const goldForSeller = isSystem ? Math.floor(totalCost) : Math.floor(totalCost * (1 - sellerComm));

    const buyerRes = { ...buyer.resources };
    buyerRes.gold = +(safeNum(buyerRes.gold) - totalCost).toFixed(1);
    buyerRes[meta.sell] = +(safeNum(buyerRes[meta.sell]) + resourceForBuyer).toFixed(1);
    db.updatePlayer(MM_PLAYER_ID, { resources: buyerRes });

    if (isSystem) {
      const sysRes = { ...(seller.resources || {}) };
      sysRes.gold = +(safeNum(sysRes.gold) + totalCost).toFixed(1);
      db.updatePlayer(SYSTEM_PLAYER_ID, { resources: sysRes });
    } else {
      const sellerRes = { ...(db.getOrCreatePlayer(sellerId)).resources };
      sellerRes.gold = +(safeNum(sellerRes.gold) + goldForSeller).toFixed(1);
      db.updatePlayer(sellerId, { resources: sellerRes });
      notifyPlayerMarketSale(sellerId, `💰 Твой лот на рынке продан: <b>${order.amount} ${({ food: '🍖 еды', wood: '🪵 дерева', ore: '⛏️ руды' })[meta.sell] || meta.sell}</b>.\nЗачислено <b>${goldForSeller} 🪙 золота</b> на баланс.`);
    }
  }

  const sellerCommAmt = isSystem ? 0 : (isGoldTon ? +(totalCost * sellerComm).toFixed(4) : Math.floor(totalCost * sellerComm));

  if (sellerCommAmt > 0) {
    if (isGoldTon) {
      creditSystem({ tons: sellerCommAmt, source: `mm_fill_gold_ton #${orderId}` });
    } else {
      creditSystem({ gold: sellerCommAmt, source: `mm_fill_${pair} #${orderId}` });
    }
  }

  db.updateOrder(orderId, {
    status: 'filled',
    filledAt: Math.floor(Date.now() / 1000),
    filledBy: MM_PLAYER_ID,
    buyerName: 'MM',
    sellerName: isSystem ? 'SYSTEM' : (seller.username || sellerId),
    buyerCommission: 0,
    sellerCommission: sellerCommAmt,
    totalCost,
  });

  logAction('buy', pair, order.amount, order.pricePerUnit, totalCost, 0);
  console.log(`[mm] BUY #${orderId}: ${order.amount} ${pair} @ ${order.pricePerUnit} = ${totalCost} gold (no MM fee)`);

  return { orderId, pair, amount: order.amount, price: order.pricePerUnit, totalCost, commission: 0, resourceReceived: order.amount };
}

// ─── Create sell order as MM player ───

function mmCreateSellOrder(pair, amount, pricePerUnit) {
  if (!VALID_PAIRS.includes(pair)) throw new Error('Invalid pair');
  const meta = PAIR_META[pair];
  const amt = Math.floor(amount);
  const priceDec = (pair === 'gold_ton' || pair === 'eggs_ton') ? 7 : 6;
  const price = +(pricePerUnit.toFixed(priceDec));
  const minAmt = isEggPair(pair) ? 10 : 100; // яйца дефицитнее — минимальный лот меньше
  if (amt < minAmt) throw new Error(`Min amount: ${minAmt}`);
  if (price <= 0) throw new Error('Price must be > 0');

  const player = db.getOrCreatePlayer(MM_PLAYER_ID);
  const isGoldTon = pair === 'gold_ton';

  if (isEggPair(pair)) {
    // Продаём РЕАЛЬНО купленные яйца из basiliskEggs (эскроу до продажи/отмены).
    const bal = Math.floor(safeNum(Number(player.basiliskEggs)));
    if (bal < amt) throw new Error(`Not enough eggs. Have: ${bal}, need: ${amt}`);
    db.updatePlayer(MM_PLAYER_ID, { basiliskEggs: bal - amt });
  } else if (isGoldTon) {
    if (safeNum(player.resources?.gold) < amt) throw new Error(`Not enough gold. Have: ${safeNum(player.resources?.gold).toFixed(1)}, need: ${amt}`);
    const newRes = { ...player.resources, gold: +(safeNum(player.resources.gold) - amt).toFixed(1) };
    db.updatePlayer(MM_PLAYER_ID, { resources: newRes });
  } else {
    if (safeNum(player.resources?.[meta.sell]) < amt) throw new Error(`Not enough ${meta.sell}. Have: ${safeNum(player.resources?.[meta.sell]).toFixed(1)}, need: ${amt}`);
    const newRes = { ...player.resources };
    newRes[meta.sell] = +(safeNum(newRes[meta.sell]) - amt).toFixed(1);
    db.updatePlayer(MM_PLAYER_ID, { resources: newRes });
  }

  const order = db.createOrder(MM_PLAYER_ID, pair, amt, price);
  logAction('sell', pair, amt, price, +(amt * price).toFixed(4), 0);
  console.log(`[mm] SELL #${order.id}: ${amt} ${pair} @ ${price}`);
  return order;
}

// ─── Cancel MM order ───

function mmCancelOrder(orderId) {
  const order = db.getOrder(orderId);
  if (!order || order.status !== 'active') throw new Error('Order not found or not active');
  if (order.playerId !== MM_PLAYER_ID) throw new Error('Not an MM order');

  const player = db.getOrCreatePlayer(MM_PLAYER_ID);
  const meta = PAIR_META[order.pair];
  const isGoldTon = order.pair === 'gold_ton';

  if (isEggPair(order.pair)) {
    const bal = Math.floor(safeNum(Number(player.basiliskEggs)));
    db.updatePlayer(MM_PLAYER_ID, { basiliskEggs: bal + order.amount });
  } else if (isGoldTon) {
    const res = { ...player.resources, gold: +(safeNum(player.resources.gold) + order.amount).toFixed(1) };
    db.updatePlayer(MM_PLAYER_ID, { resources: res });
  } else {
    const res = { ...player.resources };
    res[meta.sell] = +(safeNum(res[meta.sell]) + order.amount).toFixed(1);
    db.updatePlayer(MM_PLAYER_ID, { resources: res });
  }

  db.updateOrder(orderId, { status: 'cancelled', cancelledAt: Math.floor(Date.now() / 1000) });
  console.log(`[mm] CANCEL #${orderId}: ${order.amount} ${order.pair} returned`);
  return { orderId, pair: order.pair, amount: order.amount };
}

// ─── Status ───

function getMMStatus() {
  const player = db.getPlayer(MM_PLAYER_ID);
  if (!player) return { error: 'MM player not found', playerId: MM_PLAYER_ID };

  const res = player.resources || {};
  const activeOrders = db.getPlayerOrders(MM_PLAYER_ID).filter(o => o.status === 'active');
  const commission = getCommissionRate(MM_PLAYER_ID);
  const marketLevel = getMarketLevel(MM_PLAYER_ID);

  const ordersByPair = {};
  for (const pair of VALID_PAIRS) {
    const pairOrders = activeOrders.filter(o => o.pair === pair);
    ordersByPair[pair] = {
      count: pairOrders.length,
      totalAmount: pairOrders.reduce((s, o) => s + o.amount, 0),
      totalValue: +pairOrders.reduce((s, o) => s + o.amount * o.pricePerUnit, 0).toFixed(4),
      orders: pairOrders.map(o => ({ id: o.id, amount: o.amount, price: o.pricePerUnit, createdAt: o.createdAt })),
    };
  }

  return {
    playerId: MM_PLAYER_ID,
    username: player.username || MM_PLAYER_ID,
    balances: {
      tons: +(player.tons || 0).toFixed(4),
      gold: Math.floor(safeNum(res.gold)),
      food: Math.floor(safeNum(res.food)),
      wood: Math.floor(safeNum(res.wood)),
      ore: Math.floor(safeNum(res.ore)),
    },
    commission: 0,
    commissionRate: 0,
    gameCommission: +(commission * 100).toFixed(2),
    marketLevel,
    activeOrders: activeOrders.length,
    ordersByPair,
    autoStrategy: getAutoConfig(),
  };
}

// ─── Price impact calculator ───

function calcPriceImpact(pair, targetMultiplier) {
  if (!VALID_PAIRS.includes(pair)) throw new Error('Invalid pair');
  const mult = parseFloat(targetMultiplier);
  if (!mult || mult <= 1) throw new Error('Multiplier must be > 1');

  const book = getOrderbook(pair);
  const floorPrice = book.floorPrice;
  if (!floorPrice) return { floorPrice: 0, targetPrice: 0, ordersToConsume: 0, totalCost: 0, totalResourcesAcquired: 0, effectiveNewFloor: 0, orders: [] };

  const targetPrice = +(floorPrice * mult).toFixed(6);

  const ordersBelow = book.orders
    .filter(o => o.pricePerUnit < targetPrice && !o.isMM && !o.isSystem)
    .sort((a, b) => a.pricePerUnit - b.pricePerUnit);

  let totalCost = 0;
  let totalResources = 0;
  const consumed = [];

  for (const o of ordersBelow) {
    const cost = +(o.amount * o.pricePerUnit).toFixed(4);
    totalCost += cost;
    totalResources += o.amount; // MM gets full amount, no commission
    consumed.push({ id: o.id, amount: o.amount, price: o.pricePerUnit, cost, received: o.amount, seller: o.sellerName });
  }

  const remaining = book.orders.filter(o => o.pricePerUnit >= targetPrice && !o.isMM && !o.isSystem);
  const newTop10 = remaining.slice(0, 10);
  const effectiveNewFloor = newTop10.length
    ? +(newTop10.reduce((s, o) => s + o.pricePerUnit, 0) / newTop10.length).toFixed(6)
    : targetPrice;

  return {
    floorPrice,
    targetPrice,
    targetMultiplier: mult,
    ordersToConsume: consumed.length,
    totalCost: +totalCost.toFixed(4),
    totalResourcesAcquired: totalResources,
    effectiveNewFloor,
    buyerCommission: '0% (MM exempt)',
    orders: consumed,
  };
}

// ─── MM trade log / stats ───

let _mmLog = null;
function _loadLog() {
  if (_mmLog) return _mmLog;
  _mmLog = db.getSetting('mm_log') || [];
  return _mmLog;
}
function _saveLog() {
  const log = _loadLog();
  if (log.length > 2000) log.splice(0, log.length - 2000);
  db.setSetting('mm_log', log);
}

function logAction(action, pair, amount, price, totalCost, commission) {
  const log = _loadLog();
  log.push({ action, pair, amount, price, totalCost, commission, timestamp: Math.floor(Date.now() / 1000) });
  _saveLog();
}

function onMMOrderFilled(order, totalCost, sellerCommissionAmt) {
  if (order.playerId !== MM_PLAYER_ID) return;
  const revenue = totalCost - (sellerCommissionAmt || 0);
  const log = _loadLog();
  log.push({
    action: 'filled',
    pair: order.pair,
    amount: order.amount,
    price: order.pricePerUnit,
    totalCost,
    revenue: +revenue.toFixed(4),
    timestamp: Math.floor(Date.now() / 1000),
  });
  _saveLog();
  console.log(`[mm] FILLED #${order.id}: ${order.amount} ${order.pair} @ ${order.pricePerUnit} → revenue ${revenue.toFixed(4)} gold`);

  const meta = PAIR_META[order.pair];
  const unit = (order.pair === 'gold_ton' || order.pair === 'eggs_ton') ? 'GRAM' : 'gold';
  sendAlert(
    `💰 <b>Ордер исполнен!</b>\n\n` +
    `${meta?.name || order.pair}: ${order.amount.toLocaleString()} шт\n` +
    `Цена: ${order.pricePerUnit} ${unit}\n` +
    `Выручка: <b>${revenue.toFixed(2)} ${unit}</b>`
  );
}

function getMMStats() {
  const log = _loadLog();
  const stats = {
    totalBuys: 0, totalSells: 0, totalFilled: 0,
    totalSpent: 0, totalListedValue: 0, totalRevenue: 0, totalProfit: 0,
    byPair: {},
  };

  for (const pair of VALID_PAIRS) {
    stats.byPair[pair] = { buys: 0, sells: 0, filled: 0, spent: 0, listedValue: 0, revenue: 0 };
  }

  for (const e of log) {
    const ps = stats.byPair[e.pair];
    if (!ps) continue;
    if (e.action === 'buy') {
      stats.totalBuys++;
      stats.totalSpent += e.totalCost;
      ps.buys++;
      ps.spent += e.totalCost;
    } else if (e.action === 'sell') {
      stats.totalSells++;
      stats.totalListedValue += e.totalCost;
      ps.sells++;
      ps.listedValue += e.totalCost;
    } else if (e.action === 'filled') {
      stats.totalFilled++;
      stats.totalRevenue += (e.revenue || e.totalCost);
      ps.filled++;
      ps.revenue += (e.revenue || e.totalCost);
    }
  }

  stats.totalProfit = +(stats.totalRevenue - stats.totalSpent).toFixed(4);
  stats.totalSpent = +stats.totalSpent.toFixed(4);
  stats.totalListedValue = +stats.totalListedValue.toFixed(4);
  stats.totalRevenue = +stats.totalRevenue.toFixed(4);
  for (const pair of VALID_PAIRS) {
    const ps = stats.byPair[pair];
    ps.spent = +ps.spent.toFixed(4);
    ps.listedValue = +ps.listedValue.toFixed(4);
    ps.revenue = +ps.revenue.toFixed(4);
    ps.profit = +(ps.revenue - ps.spent).toFixed(4);
  }

  return { stats, recentLog: log.slice(-100).reverse() };
}

// ─── Auto-strategy ───

let _autoTimer = null;

function getAutoConfig() {
  return db.getSetting('mm_auto_config') || { enabled: false, pairs: ['food_gold', 'wood_gold', 'ore_gold', 'gold_ton'], markupPercent: 10, intervalSec: 60 };
}

function setAutoConfig(cfg) {
  const current = getAutoConfig();
  const merged = { ...current, ...cfg };
  if (merged.playerId) MM_PLAYER_ID = String(merged.playerId);
  db.setSetting('mm_auto_config', merged);
  refreshMMAccounts();
  if (merged.enabled) startAutoStrategy();
  else stopAutoStrategy();
  return merged;
}

function _getBalances() {
  const p = db.getOrCreatePlayer(MM_PLAYER_ID);
  const r = p.resources || {};
  return {
    tons: safeNum(p.tons),
    gold: safeNum(r.gold),
    food: safeNum(r.food),
    wood: safeNum(r.wood),
    ore: safeNum(r.ore),
    eggs: Math.floor(safeNum(Number(p.basiliskEggs))),
  };
}

function _getMMActiveOrders(pair) {
  return db.getPlayerOrders(MM_PLAYER_ID).filter(o => o.status === 'active' && o.pair === pair);
}

function _freeSlots(pair, needed) {
  const active = _getMMActiveOrders(pair);
  if (active.length + needed <= MAX_ORDERS_PER_PAIR) return;

  const toFree = active.length + needed - MAX_ORDERS_PER_PAIR;
  const byPriceDesc = active.sort((a, b) => b.pricePerUnit - a.pricePerUnit);
  const cancelled = byPriceDesc.slice(0, toFree);
  for (const o of cancelled) {
    try {
      mmCancelOrder(o.id);
      console.log(`[mm] Auto-cancel expensive #${o.id} (${o.pair} @ ${o.pricePerUnit}) to free slot`);
    } catch (e) { console.error(`[mm] cancel error #${o.id}:`, e.message); }
  }
}

function runAutoOnce() {
  const cfg = getAutoConfig();
  const markup = (cfg.markupPercent || 10) / 100;
  const results = [];
  let tonSpentThisCycle = 0;

  // Дирижёр: подтягиваем капитал текущего ММ-аккаунта из казны Дома перед торгами.
  topUpFromTreasury(cfg.pairs || []);

  for (const pair of (cfg.pairs || [])) {
    if (!VALID_PAIRS.includes(pair)) continue;
    // Olegka 2026-09-23 (text): «ММ отключи на продажу голды, ты чего?» — дирижёр
    // больше НЕ работает по gold_ton: его стратегия «выкупил дёшево → перевыставил
    // выше» это по сути ПРОДАЖА голда, а голд владелец продавать ММ запретил. Скипаем
    // пару целиком (ни выкупа, ни релиста голда), независимо от env-флагов. Реверс —
    // убрать этот continue. Курс gold_ton двигают только реальные сделки игроков.
    if (pair === 'gold_ton') continue;
    const meta = PAIR_META[pair];
    const isGoldTon = pair === 'gold_ton';
    const isEgg = isEggPair(pair);
    const quoteIsTon = meta.quote === 'ton'; // gold_ton + eggs_ton платят TON

    const bal = _getBalances();
    if (quoteIsTon) {
      if (bal.tons <= RESERVE.tons) {
        alertThrottled('low_ton', `⚠️ GRAM low: ${bal.tons.toFixed(2)} GRAM (reserve: ${RESERVE.tons})`);
        results.push({ action: 'skip', pair, reason: `GRAM below reserve (${bal.tons.toFixed(2)} ≤ ${RESERVE.tons})` });
        continue;
      }
      if (_getTonSpentToday() >= MAX_TON_PER_DAY) {
        results.push({ action: 'skip', pair, reason: `daily GRAM cap reached (${_getTonSpentToday().toFixed(2)}/${MAX_TON_PER_DAY})` });
        continue;
      }
    } else {
      if (bal.gold <= RESERVE.gold) {
        alertThrottled('low_gold', `⚠️ Gold low: ${Math.floor(bal.gold)} (reserve: ${RESERVE.gold})`);
        results.push({ action: 'skip', pair, reason: `gold below reserve (${Math.floor(bal.gold)} ≤ ${RESERVE.gold})` });
        continue;
      }
    }

    // Find our cheapest active order price for this pair
    const mmActive = _getMMActiveOrders(pair).sort((a, b) => a.pricePerUnit - b.pricePerUnit);
    const ourFloor = mmActive.length > 0 ? mmActive[0].pricePerUnit : Infinity;

    // All non-MM, non-system active orders cheaper than our cheapest
    const book = getOrderbook(pair);
    // Olegka 2026-08-23 (позже): «Откупай флор и переставляй, всё-таки лучше так
    // будем делать». Возврат к стратегии «выкуп флора»: MM откупает ЛЮБЫЕ лоты
    // (в т.ч. сторонних живых игроков) дешевле нашего дна и перевыставляет их с
    // маркапом. Отменяет ограничение «только с друзьями (mmk_*)» от 2026-08-23.
    // Защита прежняя: суточный лимит TON (MAX_TON_PER_DAY), резервы, лимиты цикла.
    // Olegka 2026-08-24: ресурсные ММ НЕ держат флор — выкупаем лоты только при
    // глубоком демпинге (цена ≤ 50% от центра коридора). Для gold_ton — прежнее
    // поведение «выкуп всего дешевле нашего дна и перевыставление».
    // Egg-пары: sim-коридор яиц оторван от реальности → используем EGG_FLOOR, не getSimBand.
    const resBand = (quoteIsTon || isEgg) ? null : getSimBand(pair);
    // Держим ФЛОР: выкупаем любой ресурс-лот по цене ≤ нижней границы коридора.
    const resBuyoutThreshold = resBand ? resBand.min : 0;
    // Секретный «коридор выкупа» gold_ton (Olegka 2026-09-02): откупаем у живых игроков
    // ТОЛЬКО глубоко-дешёвые лоты — ≤ 70% от центра живого коридора ММ. Порог server-side,
    // в клиент не отдаётся. Fallback на прежний потолок, если коридор недоступен.
    const gtBand = isGoldTon ? getSimBand('gold_ton') : null;
    const goldTonBuyoutCeil = (gtBand && gtBand.center > 0)
      ? gtBand.center * GOLD_TON_BUYOUT_CORRIDOR_FRAC
      : GOLD_TON_BUYOUT_MAX_PRICE;
    const eggThreshold = isEgg ? EGG_FLOOR[pair] * EGG_BUYOUT_MAX_MULT : 0;
    const cheaperThanUs = book.orders
      .filter(o => {
        if (o.isMM || o.isSystem) return false;
        // egg: рынок держит флор → sub-флора нет; абсорбируем НАВЕС у флора (≤ флор×1.02).
        if (isEgg) return o.pricePerUnit <= eggThreshold;
        // gold_ton: выкупаем только лоты ДЕШЕВЛЕ нашей цены перепродажи (пол
        // GOLD_TON_MIN_SELL_PRICE) — защита флора без сжигания TON. Раньше при
        // ourFloor=Infinity (нет своих лотов) ММ скупал ВЕСЬ стакан, включая дорогие
        // лоты (0.000004–0.00001), и релистил по полу 0.0000011 = убыток в TON.
        // Теперь потолок выкупа = min(наш дно, цена перепродажи) → гарантированный
        // неотрицательный спред (Olegka «пора делать экономику, а не печатный станок»).
        if (isGoldTon) return o.pricePerUnit < Math.min(ourFloor, goldTonBuyoutCeil);
        // ресурс: держим флор — выкупаем любой лот ≤ нижней границы коридора (band.min)
        return resBuyoutThreshold > 0 && o.pricePerUnit <= resBuyoutThreshold;
      })
      .sort((a, b) => a.pricePerUnit - b.pricePerUnit);

    // Флор пары для правила «ниже флора в 50% подбирай без страха» (Olegka 2026-08-31):
    // яйца → EGG_FLOOR, gold_ton → пол продажи, ресурсы → нижняя граница коридора.
    const pairFloorRef = isEgg ? EGG_FLOOR[pair]
      : isGoldTon ? GOLD_TON_MIN_SELL_PRICE
      : (resBand ? resBand.min : 0);

    if (!cheaperThanUs.length) continue;

    // Free slots if needed (cancel expensive MM orders)
    _freeSlots(pair, cheaperThanUs.length);

    const maxBuys = Math.min(cheaperThanUs.length, MAX_BUY_PER_CYCLE);
    let pairBought = 0, pairSpent = 0;

    for (let i = 0; i < maxBuys; i++) {
      const o = cheaperThanUs[i];
      const cost = +(o.amount * o.pricePerUnit).toFixed(4);

      // Анти-фарм (Olegka 2026-08-24): один реальный кит не должен выгребать весь
      // суточный TON/голд-бюджет MM. Если выкуп у ЭТОГО продавца превысит его
      // суточный лимит — пропускаем лот (continue), но продолжаем выкупать у
      // других. Сим-ММ (mmk_/npc_/SYSTEM) не капаются (см. market-guard.js).
      // Olegka 2026-08-31: «лоты ниже флора в 50% подбирай без страха» — глубокий
      // демпинг (цена ≤ 50% флора) выкупаем В ОБХОД анти-фарм лимита на продавца:
      // такие дампы сильнее всего роняют цену и дают самый жирный спред на релисте.
      // Совокупный отток по-прежнему ограничен суточным (MAX_TON_PER_DAY) и цикловым
      // (MAX_TON_PER_CYCLE) TON-капом ниже, так что «без страха» не значит «без границ».
      const deepDump = pairFloorRef > 0 && o.pricePerUnit <= DEEP_DUMP_FLOOR_FRAC * pairFloorRef;
      if (!deepDump && mmBuyExceedsSellerCap(o.playerId, pair, cost)) {
        results.push({ action: 'skip_seller_cap', pair, seller: o.playerId, cost });
        continue;
      }

      if (quoteIsTon) {
        if (tonSpentThisCycle + cost > MAX_TON_PER_CYCLE) break;
        if (_getTonSpentToday() + cost > MAX_TON_PER_DAY) break; // ОБЩИЙ суточный лимит TON (gold_ton+eggs_ton)
        const currentTon = _getBalances().tons;
        if (currentTon - cost < RESERVE.tons) break;
      } else {
        const currentGold = _getBalances().gold;
        if (currentGold - cost < RESERVE.gold) break;
      }

      // Check slot availability before relist
      const currentActive = _getMMActiveOrders(pair).length;
      if (currentActive >= MAX_ORDERS_PER_PAIR) {
        _freeSlots(pair, 1);
      }

      try {
        const buyResult = mmBuyOrder(o.id);
        recordMMBuy(o.playerId, pair, buyResult.totalCost); // анти-фарм: учёт по продавцу
        pairBought += buyResult.resourceReceived;
        pairSpent += buyResult.totalCost;
        if (quoteIsTon) {
          tonSpentThisCycle += buyResult.totalCost;
          _addTonSpentToday(buyResult.totalCost); // персистентный ОБЩИЙ суточный счётчик TON
        }

        // Relist price: buyPrice + markup, but ensure it's below cheapest remaining non-MM order
        const priceDecimals = (isGoldTon || pair === 'eggs_ton') ? 7 : 6;
        let relistPrice = +(o.pricePerUnit * (1 + markup)).toFixed(priceDecimals);
        if (isEgg) {
          // Яйца: перевыставляем на маркап над флором, но не ниже флора и не выше
          // флор×(1+маркап) — мягко «поднимаем» цену, не задирая. Реальные покупатели
          // яиц (зима/василиски) забирают лоты ММ выше флора → навес расчищается.
          const floor = EGG_FLOOR[pair];
          if (relistPrice < floor) relistPrice = +floor.toFixed(priceDecimals);
          const ceil = +(floor * (1 + markup)).toFixed(priceDecimals);
          if (relistPrice > ceil) relistPrice = ceil;
        } else if (isGoldTon) {
          // gold_ton: держим флор — андеркатим ближайший чужой лот
          const remainingNonMM = db.getActiveOrders(pair)
            .filter(ord => !isMMAccount(ord.playerId) && !isSystemPlayer(ord.playerId))
            .sort((a, b) => a.pricePerUnit - b.pricePerUnit);
          if (remainingNonMM.length > 0 && relistPrice >= remainingNonMM[0].pricePerUnit) {
            relistPrice = +(remainingNonMM[0].pricePerUnit * 0.99).toFixed(priceDecimals);
          }
          // Olegka 2026-08-22: по gold_ton держим цену продажи в коридоре выше 0.000001
          // (≈0.0000015–0.000002), даже если андеркат опустил её ниже — не сливаем золото дёшево.
          if (relistPrice < GOLD_TON_MIN_SELL_PRICE) relistPrice = GOLD_TON_MIN_SELL_PRICE;
        } else if (resBand) {
          // Olegka 2026-08-24: ресурсы — НЕ держим флор и НЕ андеркатим чужие дешёвые
          // лоты (пусть люди ставят любую цену). Скупленный демпинг перевыставляем не
          // ниже нижней границы коридора, чтобы не воссоздавать дешёвый флор и снять
          // спред. Верхняя граница — центр коридора (не задираем).
          if (relistPrice < resBand.min) relistPrice = +resBand.min.toFixed(priceDecimals);
          if (relistPrice > resBand.center) relistPrice = +resBand.center.toFixed(priceDecimals);
        }

        try {
          mmCreateSellOrder(pair, buyResult.resourceReceived, relistPrice);
          results.push({ action: 'buy_and_relist', pair, amount: buyResult.resourceReceived, buyPrice: o.pricePerUnit, relistPrice, cost: buyResult.totalCost });
        } catch (sellErr) {
          results.push({ action: 'buy_only', pair, amount: buyResult.resourceReceived, relistError: sellErr.message });
        }
      } catch (buyErr) {
        results.push({ action: 'buy_failed', pair, orderId: o.id, error: buyErr.message });
        break;
      }
    }

    if (pairBought > 0) {
      results.push({ action: 'summary', pair, totalBought: pairBought, totalSpent: +pairSpent.toFixed(2) });
    }
  }

  // Post-cycle balance check & alerts
  const afterBal = _getBalances();
  const alerts = [];
  if (afterBal.gold < RESERVE.gold) alerts.push(`Gold: ${Math.floor(afterBal.gold)}`);
  if (afterBal.food < RESERVE.food) alerts.push(`Food: ${Math.floor(afterBal.food)}`);
  if (afterBal.wood < RESERVE.wood) alerts.push(`Wood: ${Math.floor(afterBal.wood)}`);
  if (afterBal.ore < RESERVE.ore) alerts.push(`Ore: ${Math.floor(afterBal.ore)}`);
  if (afterBal.tons < RESERVE.tons) alerts.push(`GRAM: ${afterBal.tons.toFixed(2)}`);
  if (alerts.length) {
    alertThrottled('low_balance', `⚠️ Low balances:\n${alerts.join('\n')}\n\nReserve limits: gold=${RESERVE.gold}, resources=${RESERVE.food}, GRAM=${RESERVE.tons}`);
  }

  return results;
}

let _cycleCount = 0;
let _cycleBuys = 0;
let _cycleFills = 0;
let _digestTimer = null;

function _buildDigestText() {
  const bal = _getBalances();
  const { stats } = getMMStats();
  const cfg = getAutoConfig();
  const activeOrders = db.getPlayerOrders(MM_PLAYER_ID).filter(o => o.status === 'active');
  const ordersByPair = {};
  for (const o of activeOrders) {
    ordersByPair[o.pair] = (ordersByPair[o.pair] || 0) + 1;
  }

  const pairLines = VALID_PAIRS.map(pair => {
    const ps = stats.byPair[pair] || {};
    const cnt = ordersByPair[pair] || 0;
    const floor = getFloorPrice(pair);
    const meta = PAIR_META[pair];
    const unit = (pair === 'gold_ton' || pair === 'eggs_ton') ? 'GRAM' : 'gold';
    return `${meta?.name}: ${cnt} ордеров | floor ${floor || '—'} ${unit} | filled ${ps.filled || 0}`;
  }).join('\n');

  const lowFlags = [];
  if (bal.gold < RESERVE.gold) lowFlags.push('⚠️ Gold');
  if (bal.tons < RESERVE.tons) lowFlags.push('⚠️ GRAM');
  if (bal.food < RESERVE.food) lowFlags.push('⚠️ Food');
  if (bal.wood < RESERVE.wood) lowFlags.push('⚠️ Wood');
  if (bal.ore < RESERVE.ore) lowFlags.push('⚠️ Ore');

  return (
    `📊 <b>MM Дайджест</b>\n\n` +
    `<b>Балансы:</b>\n` +
    `Gold: ${Math.floor(bal.gold).toLocaleString()}${bal.gold < RESERVE.gold ? ' ⚠️' : ''}\n` +
    `GRAM: ${bal.tons.toFixed(2)}${bal.tons < RESERVE.tons ? ' ⚠️' : ''}\n` +
    `Food: ${Math.floor(bal.food).toLocaleString()} | Wood: ${Math.floor(bal.wood).toLocaleString()} | Ore: ${Math.floor(bal.ore).toLocaleString()}\n\n` +
    `<b>Ордера (${activeOrders.length}):</b>\n${pairLines}\n\n` +
    `<b>P&L:</b>\n` +
    `Потрачено: ${stats.totalSpent.toLocaleString()} gold + ${(stats.byPair.gold_ton?.spent || 0).toFixed(2)} GRAM\n` +
    `Выручка: ${stats.totalRevenue.toLocaleString()} gold\n` +
    `Исполнено: ${stats.totalFilled} ордеров\n` +
    `Выкуп сегодня: ${_getTonSpentToday().toFixed(2)}/${MAX_TON_PER_DAY} GRAM\n\n` +
    `Циклов: ${_cycleCount} | Покупок: ${_cycleBuys}` +
    (lowFlags.length ? `\n\n${lowFlags.join(' | ')}` : ` ✅`)
  );
}

function _startDigestTimer() {
  if (_digestTimer) clearInterval(_digestTimer);
  _digestTimer = setInterval(() => {
    sendAlert(_buildDigestText());
  }, DIGEST_INTERVAL_MS);
}

// Kill-switch «вольное плавание» (Olegka 2026-09-02): все ММ выключены, рынок
// отпущен в свободное плавание. Реверс — убрать env MM_FREE_FLOAT (docker-compose).
const MM_FREE_FLOAT = process.env.MM_FREE_FLOAT === 'true' || process.env.MM_FREE_FLOAT === '1';
// «Только сами с собой, ни у кого не выкупай» (Olegka 2026-09-02): авто-стратегия
// дирижёра — это чистый ВЫКУП чужих лотов (buy_and_relist), «сами с собой» тут нет.
// Поэтому при MM_NO_BUYOUT её не запускаем — ММ ничего у игроков не скупает.
const MM_NO_BUYOUT = process.env.MM_NO_BUYOUT === 'true' || process.env.MM_NO_BUYOUT === '1';

function startAutoStrategy() {
  stopAutoStrategy();
  if (MM_FREE_FLOAT) { console.log('[mm] ВОЛЬНОЕ ПЛАВАНИЕ: авто-стратегия ММ выключена (env MM_FREE_FLOAT)'); return; }
  if (MM_NO_BUYOUT) { console.log('[mm] БЕЗ ВЫКУПА: авто-стратегия дирижёра (buy_and_relist) выключена (env MM_NO_BUYOUT)'); return; }
  const cfg = getAutoConfig();
  if (!cfg.enabled) return;
  const interval = Math.max((cfg.intervalSec || 60), 10) * 1000;
  _cycleCount = 0;
  _cycleBuys = 0;
  _cycleFills = 0;
  _autoTimer = setInterval(() => {
    try {
      // Прогоняем цикл по КАЖДОМУ ММ-аккаунту Дома (Олег + Заря …). runAutoOnce
      // полностью синхронна (без await) — временный своп MM_PLAYER_ID между
      // аккаунтами гонок не создаёт. По окончании возвращаем primary для статуса.
      const accounts = refreshMMAccounts();
      const savedId = MM_PLAYER_ID;
      let results = [];
      for (const acc of accounts) {
        MM_PLAYER_ID = String(acc);
        try {
          const r = tt('mmRunAutoOnce', runAutoOnce);
          if (Array.isArray(r)) results = results.concat(r);
        } catch (e) { console.error('[mm] auto acc', acc, e.message); }
      }
      MM_PLAYER_ID = savedId;
      _cycleCount++;
      const buys = results.filter(r => r.action === 'buy_and_relist');
      const skips = results.filter(r => r.action === 'skip');
      if (buys.length) {
        _cycleBuys += buys.length;
        const pairSummary = [...new Set(buys.map(b => b.pair))].map(p => {
          const pBuys = buys.filter(b => b.pair === p);
          const meta = PAIR_META[p];
          const totalAmt = pBuys.reduce((s, b) => s + b.amount, 0);
          const totalCost = pBuys.reduce((s, b) => s + b.cost, 0);
          const isTon = p === 'gold_ton' || p === 'eggs_ton';
          return `${meta?.name}: ${pBuys.length} шт, ${totalAmt.toLocaleString()} ед → ${totalCost.toFixed(isTon ? 4 : 0)} ${isTon ? 'GRAM' : 'gold'}`;
        }).join('\n');
        console.log(`[mm] Auto: ${buys.length} buy+relist [${[...new Set(buys.map(b=>b.pair))].join(', ')}]`);
        sendAlert(`🔄 <b>Цикл #${_cycleCount}</b>\n\n${pairSummary}`);
      } else if (_cycleCount % 10 === 0) {
        const bal = _getBalances();
        const skipReasons = skips.map(s => `${s.pair}: ${s.reason}`).join(', ');
        console.log(`[mm] Heartbeat #${_cycleCount}: idle, gold=${Math.floor(bal.gold)} TON=${bal.tons.toFixed(2)}${skipReasons ? ' | ' + skipReasons : ''}`);
      }
    } catch (e) { console.error('[mm] auto-strategy error:', e.message); }
  }, interval);
  _startDigestTimer();
  console.log(`[mm] Auto-strategy ON (every ${interval/1000}s, markup ${cfg.markupPercent}%, pairs: ${cfg.pairs?.join(', ')})`);
  sendAlert(
    `✅ <b>MM запущен</b>\n\n` +
    `Интервал: ${interval/1000}s\nМаркап: ${cfg.markupPercent}%\n` +
    `Пары: ${cfg.pairs?.join(', ')}\n` +
    `Дайджест: каждые 30 мин`
  );
}

function stopAutoStrategy() {
  if (_autoTimer) {
    clearInterval(_autoTimer); _autoTimer = null;
  }
  if (_digestTimer) {
    clearInterval(_digestTimer); _digestTimer = null;
  }
  sendAlert('⛔ MM остановлен');
}

// ─── Sell-only ММ на аккаунте Олега (Olegka 2026-09-03) ───────────────────────
// Задача Олега (text): «Включи ММ у меня на аккаунте чтобы вписываться в количество
// ресурсов и они не съедались так, но торгуй без хард капов и флоров, как по цене
// как торгуют люди. Продавай им но не покупай.»
// Отдельный лёгкий sell-only маркет-мейкер, привязанный к аккаунту Олега
// (<ADMIN_TG_ID>). Работает НЕЗАВИСИМО от MM_FREE_FLOAT — это точечное включение ММ на
// его аккаунт по прямой просьбе владельца. Свойства:
//  • ТОЛЬКО продаёт излишки ресурсов (food/wood/ore → gold) и ТОЛЬКО отменяет свои
//    же (тегированные mmSelloff) ордера. Никогда не покупает, чужие/легаси-ордера
//    Олега (без тега) не трогает.
//  • Держит резерв каждого ресурса (cfg.reserve) — ресурсы «не съедаются» в ноль.
//  • Продаёт по ЖИВОЙ рыночной цене «как торгуют люди» (середина реального стакана
//    БЕЗ своих ордеров), БЕЗ коридорных флоров/капов ММ.
//  • Размер листинга ограничен наличием (излишек = баланс − резерв) и чанком, чтобы
//    «вписываться в количество ресурсов» и не ронять рынок разовым сбросом.
// Реверс/тюнинг без редеплоя — settings.mm_selloff_config (enabled/reserve/chunk/…).
const SELLOFF_PLAYER_ID = '<ADMIN_TG_ID>';
const SELLOFF_PAIRS = ['food_gold', 'wood_gold', 'ore_gold'];

function getSelloffConfig() {
  const d = {
    enabled: true,
    playerId: SELLOFF_PLAYER_ID,
    pairs: SELLOFF_PAIRS,
    reserve: { food: 1000000, wood: 1000000, ore: 1000000 },
    chunk: 250000,        // макс размер одного листинга (drip-feed)
    repriceDriftPct: 3,   // перевыставляем свой ордер, если рынок ушёл > 3%
    intervalSec: 60,
  };
  const saved = db.getSetting('mm_selloff_config') || {};
  return { ...d, ...saved, reserve: { ...d.reserve, ...(saved.reserve || {}) } };
}

// «Лучшая» цена с учётом глубины: пропускаем пылинки, чтобы одиночный микро-лот не
// задавал курс. orders должны быть уже отсортированы (asks ↑, bids ↓).
function _bestByDepthLocal(orders, minDepth) {
  if (!orders || !orders.length) return null;
  let cum = 0;
  for (const o of orders) {
    cum += safeNum(o.amount);
    if (cum >= minDepth) return o.pricePerUnit;
  }
  return orders[orders.length - 1].pricePerUnit;
}

// ЖИВАЯ цена «как торгуют люди» для ПРОДАВЦА: цена, по которой РЕАЛЬНО продают люди —
// лучший ask реального стакана БЕЗ наших ордеров и без системных (SYSTEM). Так мы
// встаём в очередь по рыночной цене (не ниже других продавцов → не роняем рынок и не
// «съедаем» ресурсы дёшево), но и без коридорных флоров/капов ММ. Если асков нет —
// равняемся на лучший bid (спрос). Fallback — sim-цена (нет живого стакана вообще),
// чтобы не хоардить и не отдавать даром.
function _humanMid(pair, excludeId) {
  const sim = getSimPrice(pair);
  try {
    const minDepth = 200;
    const keep = (o) => String(o.playerId) !== String(excludeId) && !isSystemPlayer(o.playerId);
    const asks = db.getActiveOrders(pair).filter(keep);       // ↑ по цене (лучший ask = минимум)
    const bids = db.getActiveBuyOrders(pair).filter(keep);    // ↓ по цене (лучший bid = максимум)
    const bestAsk = _bestByDepthLocal(asks, minDepth);
    const bestBid = _bestByDepthLocal(bids, minDepth);
    let ref = null;
    if (bestAsk > 0) ref = bestAsk;         // цена, по которой продают люди — равняемся на неё
    else if (bestBid > 0) ref = bestBid;    // асков нет — встаём по спросу
    if (ref > 0) return +ref.toFixed(6);
  } catch (_) { /* fail-soft → sim */ }
  return sim ? +sim.toFixed(6) : null;
}

function _selloffActive(pid, pair) {
  return db.getPlayerOrders(pid).filter(o =>
    o.status === 'active' && o.pair === pair && o.mmSelloff && o.side !== 'buy' && o.kind !== 'item');
}

function _selloffCreate(pid, pair, asset, amt, price) {
  const player = db.getOrCreatePlayer(pid);
  const have = safeNum(player.resources?.[asset]);
  if (have < amt) throw new Error(`Not enough ${asset}: have ${have}, need ${amt}`);
  const newRes = { ...player.resources };
  newRes[asset] = +(have - amt).toFixed(1);
  db.updatePlayer(pid, { resources: newRes });
  const order = db.createOrder(pid, pair, amt, +price.toFixed(6));
  db.updateOrder(order.id, { mmSelloff: true }); // тег: только СВОИ ордера трогаем
  console.log(`[mm-selloff] LIST #${order.id}: ${amt} ${pair} @ ${price} (${pid})`);
  return order;
}

function _selloffCancel(pid, order) {
  const player = db.getOrCreatePlayer(pid);
  const asset = PAIR_META[order.pair].sell;
  const res = { ...player.resources };
  res[asset] = +(safeNum(res[asset]) + order.amount).toFixed(1); // вернуть эскроу (остаток)
  db.updatePlayer(pid, { resources: res });
  db.updateOrder(order.id, { status: 'cancelled', cancelledAt: Math.floor(Date.now() / 1000) });
  console.log(`[mm-selloff] CANCEL #${order.id}: ${order.amount} ${order.pair} returned (${pid})`);
}

function runSelloffOnce() {
  const cfg = getSelloffConfig();
  if (!cfg.enabled) return [];
  const pid = String(cfg.playerId || SELLOFF_PLAYER_ID);
  const results = [];
  for (const pair of (cfg.pairs || [])) {
    const meta = PAIR_META[pair];
    if (!meta || meta.quote !== 'gold') continue; // только ресурс→голд
    const asset = meta.sell;
    const price = _humanMid(pair, pid);
    if (!price || price <= 0) { results.push({ pair, skip: 'no market price' }); continue; }

    // Перевыставляем свой ордер, если рынок «людей» ушёл дальше порога дрейфа.
    for (const o of _selloffActive(pid, pair)) {
      const drift = Math.abs(o.pricePerUnit - price) / price * 100;
      if (drift > (cfg.repriceDriftPct || 3)) {
        try { _selloffCancel(pid, o); results.push({ pair, action: 'reprice', id: o.id, old: o.pricePerUnit, mkt: price }); }
        catch (e) { results.push({ pair, cancelErr: e.message }); }
      }
    }
    // Пока висит наш активный ордер — новый не добавляем (drip-feed по мере продаж).
    if (_selloffActive(pid, pair).length) { results.push({ pair, hold: 'active order present' }); continue; }

    const p = db.getOrCreatePlayer(pid);
    const bal = Math.floor(safeNum(p.resources?.[asset]));
    const reserve = Math.floor(safeNum(cfg.reserve?.[asset]));
    const surplus = bal - reserve;
    if (surplus < 100) { results.push({ pair, skip: `no surplus (bal ${bal} ≤ reserve ${reserve})` }); continue; }
    const amt = Math.min(surplus, Math.floor(cfg.chunk || 250000));
    if (amt < 100) { results.push({ pair, skip: 'chunk<100' }); continue; }

    try {
      const order = _selloffCreate(pid, pair, asset, amt, price);
      results.push({ pair, action: 'list', id: order.id, amount: amt, price });
    } catch (e) { results.push({ pair, listErr: e.message }); }
  }
  return results;
}

let _selloffTimer = null;
function startSelloff() {
  if (_selloffTimer) clearInterval(_selloffTimer);
  const cfg = getSelloffConfig();
  if (!cfg.enabled) { console.log('[mm-selloff] disabled (settings.mm_selloff_config.enabled=false)'); return; }
  const interval = Math.max((cfg.intervalSec || 60), 20) * 1000;
  console.log(`[mm-selloff] START sell-only на ${cfg.playerId}: pairs=${(cfg.pairs || []).join(',')}, chunk=${cfg.chunk}, reserve=${JSON.stringify(cfg.reserve)}`);
  try { runSelloffOnce(); } catch (e) { console.error('[mm-selloff] first run:', e.message); }
  _selloffTimer = setInterval(() => {
    try { runSelloffOnce(); } catch (e) { console.error('[mm-selloff] tick:', e.message); }
  }, interval);
}
function stopSelloff() { if (_selloffTimer) { clearInterval(_selloffTimer); _selloffTimer = null; } }

// ─── Скупка ресурсов казной за голд (Olegka 2026-10-04) ───────────────────────
// Задача Олега (text): «Запусти ММ на скупку ресов из казны в голде, постепенно…
// наша задача до 31 октября выкупить у людей как можно больше ресов и распределить
// голду слоем: кто больше копил и фармил — тот больше получит преимущества на старте
// Crownville 2.0». Отдельный buy-only ММ (как sell-only выше — работает НЕЗАВИСИМО от
// MM_FREE_FLOAT/авто-стратегии):
//  • ТОЛЬКО покупает лоты ЖИВЫХ игроков по food/wood/ore→gold и НИЧЕГО не
//    перевыставляет — ресурс уходит с рынка на ММ-аккаунт Дома, голд берётся из
//    казны SYSTEM (перекладка внутри игры, TON не движется).
//  • Единая цена: берём лоты не дороже дна коридора (getSimBand.min × ceilMult) —
//    голд распределяется ПРОПОРЦИОНАЛЬНО сданным ресурсам («слоем»). Потолок ниже
//    любых ask-лотов ММ (mmk_ ≥ sim×1.002, релисты Дома ≥ band.min) с учётом комиссии
//    продавца ≥1% → купить у ММ и сдать обратно ММ в плюс нельзя.
//  • «Постепенно»: суточный бюджет голда капает равномерно в течение МСК-суток
//    (чтобы не выгребал тот, кто успел в полночь) + суточный лимит на продавца.
//    Очередь FIFO (старые лоты первыми). Казну не опускаем ниже SYSTEM_GOLD_FLOOR.
//  • Сам выключается после endTs (31.10.2026 24:00 МСК).
// Тюнинг/реверс без редеплоя — settings.mm_treasury_buyout_config (enabled:false).
const TBUY_PAIRS = ['food_gold', 'wood_gold', 'ore_gold'];
const TBUY_END_TS = Math.floor(Date.parse('2026-11-01T00:00:00+03:00') / 1000);
// Olegka 2026-10-05 (text): «Выкупай всё за золото: ресы, артефакты, яйца, всё что ставят
// люди, но по адекватным ценам». Скупка расширена на ВСЕ лоты игроков, номинированные в
// голде (TON-лоты не трогаем — это движение TON):
//  • яйца (eggs_gold) — не дороже флора EGG_FLOOR × eggCeilMult;
//  • артефакты за голд (ниже эпика) — не дороже доли artifactShopFrac от голд-цены
//    этой редкости в магазине (SHOP_PRICES) → купить в магазине и сдать казне в плюс нельзя.
// Общий суточный бюджет/лимит на продавца/FIFO — те же. Яйца и артефакты оседают на
// ММ-аккаунте и не перевыставляются.
const TBUY_EGG_PAIR = 'eggs_gold';
const TBUY_ITEM_COMMISSION = 0.10; // зеркалит routes/market-items.js COMMISSION

function _tbuyArtifactCeil(rarity, frac) {
  return Math.floor(safeNum(Number(SHOP_PRICES[rarity]?.resources?.gold)) * safeNum(Number(frac)));
}

// Покупка голд-лота артефакта ММ-аккаунтом (зеркалит gold-ветку POST /market-items/buy):
// продавцу 90%, 10% комиссии — в казну, артефакт — в инвентарь ММ.
function _tbuyBuyArtifact(orderId) {
  const order = db.getOrder(orderId);
  if (!order || order.kind !== 'item' || order.status !== 'active') throw new Error('Order not found or already filled');
  const totalCost = Math.round(order.pricePerUnit);
  const buyer = db.getOrCreatePlayer(MM_PLAYER_ID);
  const buyerGold = safeNum(Number(buyer.resources?.gold));
  if (buyerGold < totalCost) throw new Error(`Not enough gold. Need: ${totalCost}, have: ${Math.floor(buyerGold)}`);
  // Минимум 1 золота продавцу: при цене 1 голд floor(0.9)=0, продавец получал 0 (баг 13.12).
  const goldForSeller = Math.max(1, Math.floor(totalCost * (1 - TBUY_ITEM_COMMISSION)));
  const houseCut = totalCost - goldForSeller;
  const inst = { instanceId: order.instanceId, kind: order.meta?.kind, acquiredAt: Math.floor(Date.now() / 1000), source: 'market' };
  db.updatePlayer(MM_PLAYER_ID, {
    resources: { ...(buyer.resources || {}), gold: +(buyerGold - totalCost).toFixed(1) },
    artifactInventory: [...(buyer.artifactInventory || []), inst],
  });
  const seller = db.getOrCreatePlayer(order.playerId);
  const sellerRes = { ...(seller.resources || {}) };
  sellerRes.gold = +(safeNum(Number(sellerRes.gold)) + goldForSeller).toFixed(1);
  db.updatePlayer(order.playerId, { resources: sellerRes });
  notifyPlayerMarketSale(order.playerId, `💰 Твой артефакт на рынке продан: <b>${order.meta?.name || 'артефакт'}</b>.\nЗачислено <b>${goldForSeller} 🪙 золота</b> на баланс.`);
  if (houseCut > 0) creditSystem({ gold: houseCut, source: `item_market_fill_gold #${orderId}` });
  db.updateOrder(orderId, { status: 'filled', amount: 0, filledAt: Math.floor(Date.now() / 1000), filledBy: MM_PLAYER_ID });
  console.log(`[mm-tbuy] артефакт #${orderId} ${order.meta?.kind} (${order.meta?.rarity}) за ${totalCost} голд`);
  return { orderId, amount: 1, price: order.pricePerUnit, totalCost };
}

function getTreasuryBuyoutConfig() {
  const d = {
    enabled: false,               // Olegka 2026-10-15 (text): «Выключи механизм скупки»
    playerId: '<ADMIN_TG_ID>',        // ММ-аккаунт Дома (Заря), на него ложится скупленное
    pairs: [...TBUY_PAIRS, TBUY_EGG_PAIR],
    eggCeilMult: 2.1,             // потолок цены яйца = EGG_FLOOR.eggs_gold × eggCeilMult (Olegka 2026-10-05 «потолок цены выкупа подними х2»: 1.05→2.1)
    artifacts: true,              // скупать голд-лоты артефактов (рынок предметов)
    artifactShopFrac: 1.0,        // потолок = доля голд-цены редкости в магазине (х2: 0.5→1.0; продавцу 90% → магазин→казна всё ещё в минус)
    dailyGoldBudget: 80_000_000,  // голд/сутки на всех продавцов (Olegka 2026-10-05 «выкупай всё»: 40М→80М, т.к. в бюджет добавлены яйца и артефакты)
    perSellerGoldPerDay: 5_000_000,
    ceilMult: 2.01,               // потолок цены выкупа = band.min × ceilMult (х2: 1.005→2.01; ММ ресы не перепродаёт → арбитража об ММ нет)
    resCeilPrice: 1,              // Olegka 2026-10-05 «Ресы выкупай 1:1 к голд»: фикс-потолок food/wood/ore = 1 голд за 1 ед. (0 → вернуть band.min × ceilMult)
    resUnlimited: true,           // Olegka 2026-10-05 «ресы выкупаются 1:1 в любом объёме»: food/wood/ore вне суточного бюджета и лимита на продавца (держит только пол казны 1 млрд)
    eggCeilPrice: 760,            // Olegka 2026-10-06 «Скупай яйца по цене 750-760 не больше»: фикс-потолок цены яйца в голде (0 → вернуть EGG_FLOOR × eggCeilMult); весь коридор флор..потолок — без лимита (eggUnlimited)
    eggUnlimited: true,           // Olegka 2026-10-06 «Скупай все яйца за голд по флору»: лоты eggs_gold по флору (≤ EGG_FLOOR) — вне суточного бюджета и лимита на продавца; дороже флора (до eggCeilMult) — в бюджете, как раньше
    maxBuysPerCycle: 60,
    intervalSec: 60,
    endTs: TBUY_END_TS,
    noResell: true,               // Olegka 2026-10-04 «выкупает, но не перепродаёт»: снимать свои ask-лоты ресурсов
  };
  return { ...d, ...(db.getSetting('mm_treasury_buyout_config') || {}) };
}

// Публичная сводка для баннера «Казна Короны» на титульной (Olegka 2026-10-13):
// сколько голда осталось у казны на откуп (сверх неприкосновенного пола).
function getTreasuryBuyoutPublic() {
  const cfg = getTreasuryBuyoutConfig();
  const nowSec = Math.floor(Date.now() / 1000);
  const sysGold = safeNum(Number(db.getPlayer(SYSTEM_PLAYER_ID)?.resources?.gold));
  const day = db.getSetting('mm_treasury_buyout_day') || {};
  return {
    active: !!cfg.enabled && nowSec < safeNum(Number(cfg.endTs)),
    gold: Math.max(0, Math.floor(sysGold - SYSTEM_GOLD_FLOOR)),
    spentToday: Math.floor(safeNum(day.spent) + safeNum(day.resSpent) + safeNum(day.eggSpent)),
    ts: Date.now(),
  };
}

function _tbuyDay() {
  const today = getMskDate();
  const rec = db.getSetting('mm_treasury_buyout_day');
  if (rec && rec.date === today) return rec;
  return { date: today, startMs: Date.now(), spent: 0, sellers: {} };
}

function runTreasuryBuyoutOnce() {
  const cfg = getTreasuryBuyoutConfig();
  const nowSec = Math.floor(Date.now() / 1000);
  if (!cfg.enabled || nowSec >= safeNum(Number(cfg.endTs))) return [];
  const buyerId = String(cfg.playerId);
  const day = _tbuyDay();
  // Сколько бюджета «накапало» к этому моменту: равномерно от начала МСК-суток
  // (или от старта скупки в первый день) до полуночи.
  const mskDayStartMs = Date.parse(`${day.date}T00:00:00+03:00`);
  const fromMs = Math.max(mskDayStartMs, safeNum(Number(day.startMs)));
  const allowance = safeNum(Number(cfg.dailyGoldBudget)) * clamp01((Date.now() - fromMs) / 86400000 + 1 / 1440);
  const results = [];
  let buys = 0;
  const savedId = MM_PLAYER_ID;
  MM_PLAYER_ID = buyerId; // синхронный своп, как в авто-стратегии (без await → гонок нет)
  try {
    // «ММ пусть выкупает ресы у игроков, но не перепродаёт» (Olegka 2026-10-04): снимаем
    // с рынка ВСЕ ask-лоты ММ-аккаунта по ресурс-парам (старые релисты Дома) — ресурс
    // возвращается на баланс ММ и лежит там. Идемпотентно; реверс — noResell:false.
    if (cfg.noResell !== false) {
      let cancelled = 0;
      for (const pair of TBUY_PAIRS) {
        for (const o of db.getActiveOrders(pair)) {
          if (!o || o.side === 'buy' || String(o.playerId) !== buyerId) continue;
          try { mmCancelOrder(o.id); cancelled++; } catch (e) { console.error('[mm-tbuy] cancel own ask', o.id, e.message); }
        }
      }
      if (cancelled) console.log(`[mm-tbuy] без перепродажи: снято ${cancelled} ask-лотов ММ по ресурсам`);
    }
    // Кандидаты по всем парам, FIFO: кто раньше выставил — того раньше выкупаем.
    const cands = [];
    for (const pair of (cfg.pairs || [])) {
      let ceil;
      if (pair === TBUY_EGG_PAIR) {
        // sim-коридор яиц оторван от реальности → потолок от авторитетного флора.
        const fixedEggCeil = safeNum(Number(cfg.eggCeilPrice));
        ceil = fixedEggCeil > 0 ? fixedEggCeil : EGG_FLOOR[pair] * safeNum(Number(cfg.eggCeilMult) || 1);
      } else {
        if (!TBUY_PAIRS.includes(pair)) continue; // только →голд, TON-пары никогда
        const fixedCeil = safeNum(Number(cfg.resCeilPrice));
        if (fixedCeil > 0) {
          ceil = fixedCeil; // 1:1 к голду — не зависит от коридора
        } else {
          const band = getSimBand(pair);
          if (!band || !(band.min > 0)) continue;
          ceil = band.min * safeNum(Number(cfg.ceilMult) || 1);
        }
      }
      for (const o of db.getActiveOrders(pair)) {
        if (o.side === 'buy') continue;
        const sid = String(o.playerId);
        if (isSystemPlayer(o.playerId) || isMMAccount(o.playerId) || sid === buyerId) continue;
        if (sid.startsWith('mmk_') || sid.startsWith('npc_')) continue;
        if (!(o.pricePerUnit > 0) || o.pricePerUnit > ceil) continue;
        cands.push(o);
      }
    }
    if (cfg.artifacts !== false) {
      for (const o of db.getActiveItemOrders('artifact')) {
        if (o.currency !== 'gold') continue; // TON-лоты (эпик+) не трогаем
        const sid = String(o.playerId);
        if (isSystemPlayer(o.playerId) || isMMAccount(o.playerId) || sid === buyerId) continue;
        if (sid.startsWith('mmk_') || sid.startsWith('npc_')) continue;
        const ceil = _tbuyArtifactCeil(o.meta?.rarity, cfg.artifactShopFrac);
        if (!(o.pricePerUnit > 0) || !(ceil > 0) || o.pricePerUnit > ceil) continue;
        cands.push(o);
      }
    }
    cands.sort((a, b) => a.createdAt - b.createdAt);

    for (const o of cands) {
      if (buys >= (cfg.maxBuysPerCycle || 20)) break;
      // Ресурсы «в любом объёме»: мимо суточного бюджета/лимита продавца, в day.resSpent.
      const eggAtFloor = cfg.eggUnlimited !== false && o.kind !== 'item' && o.pair === TBUY_EGG_PAIR && o.pricePerUnit <= Math.max(EGG_FLOOR[TBUY_EGG_PAIR], safeNum(Number(cfg.eggCeilPrice)));
      const unlimited = eggAtFloor || (cfg.resUnlimited !== false && o.kind !== 'item' && TBUY_PAIRS.includes(o.pair));
      const sid = String(o.playerId);
      const cost = +(o.amount * o.pricePerUnit).toFixed(4);
      if (!(cost > 0)) continue;
      if (!unlimited) {
        if (day.spent >= allowance) continue; // бюджет ещё не накапал — ждём следующий цикл
        if (safeNum(day.sellers[sid]) >= safeNum(Number(cfg.perSellerGoldPerDay))) continue;
        if (cost > safeNum(Number(cfg.dailyGoldBudget))) continue;
      }
      const sysGold = safeNum(Number(db.getPlayer(SYSTEM_PLAYER_ID)?.resources?.gold));
      if (sysGold - cost < SYSTEM_GOLD_FLOOR) { results.push({ skip: 'treasury gold floor' }); break; }

      // Голд на этот лот — из казны на ММ-аккаунт; при сбое покупки возвращаем.
      const pull = Math.ceil(cost);
      debitSystem({ gold: pull, source: 'mm_treasury_buyout' });
      const b = db.getOrCreatePlayer(buyerId);
      // _noLootSkim: иначе 1% перекладки уходит в «склад грабежа» ММ-аккаунта → на покупку
      // не хватает голда (mmBuyOrder «Not enough gold»), а при возврате 1% остаётся в складе
      // (эмиссия). Дрон 2026-10-05 «Почему казна не выкупает ресурсы 1к1?».
      db.updatePlayer(buyerId, { resources: { ...(b.resources || {}), gold: +(safeNum(b.resources?.gold) + pull).toFixed(1) }, _noLootSkim: true });
      try {
        const r = o.kind === 'item' ? _tbuyBuyArtifact(o.id) : mmBuyOrder(o.id);
        if (eggAtFloor) {
          day.eggSpent = +(safeNum(day.eggSpent) + r.totalCost).toFixed(1);
        } else if (unlimited) {
          day.resSpent = +(safeNum(day.resSpent) + r.totalCost).toFixed(1);
        } else {
          day.spent = +(day.spent + r.totalCost).toFixed(1);
          day.sellers[sid] = +(safeNum(day.sellers[sid]) + r.totalCost).toFixed(1);
        }
        buys++;
        results.push({ action: 'treasury_buy', pair: o.pair || 'artifact', seller: sid, amount: r.amount, price: r.price, cost: r.totalCost });
      } catch (e) {
        const b2 = db.getOrCreatePlayer(buyerId);
        db.updatePlayer(buyerId, { resources: { ...(b2.resources || {}), gold: +Math.max(0, safeNum(b2.resources?.gold) - pull).toFixed(1) } });
        creditSystem({ gold: pull, source: 'mm_treasury_buyout_refund' });
        results.push({ action: 'treasury_buy_failed', orderId: o.id, error: e.message });
      }
    }
  } finally {
    MM_PLAYER_ID = savedId;
  }
  if (buys) {
    db.setSetting('mm_treasury_buyout_day', day);
    console.log(`[mm-tbuy] куплено ${buys} лотов; за сутки ${Math.floor(day.spent)}/${cfg.dailyGoldBudget} голд + ресы без лимита ${Math.floor(safeNum(day.resSpent))} + яйца по флору без лимита ${Math.floor(safeNum(day.eggSpent))}, продавцов ${Object.keys(day.sellers).length}`);
  } else if (!db.getSetting('mm_treasury_buyout_day') || db.getSetting('mm_treasury_buyout_day').date !== day.date) {
    db.setSetting('mm_treasury_buyout_day', day); // зафиксировать старт суток (точка отсчёта капели)
  }
  return results;
}
function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }

let _tbuyTimer = null;
function startTreasuryBuyout() {
  if (_tbuyTimer) clearInterval(_tbuyTimer);
  const cfg = getTreasuryBuyoutConfig();
  if (!cfg.enabled) { console.log('[mm-tbuy] disabled (settings.mm_treasury_buyout_config.enabled=false)'); return; }
  // Разовая чистка (Дрон 2026-10-05): с 13:43 UTC 05.10 каждая неудачная попытка выкупа
  // оставляла 1% суммы лота в lootVault.gold ММ-аккаунта (см. _noLootSkim выше) — ~410М
  // голда из воздуха. Возвращаем склад к честному значению: 664 836.5 (бэкап 05.10 12:00)
  // + 4 359 851.6 (собственный буфер голда Зари, реально ушедший в склад скимом).
  if (!db.getSetting('tbuyVaultMintFix20261005')) {
    const z = db.getPlayer(String(cfg.playerId));
    const legit = 5_024_688.1;
    const cur = safeNum(Number(z?.lootVault?.gold));
    if (z && cur > legit) {
      db.updatePlayer(String(cfg.playerId), { lootVault: { ...(z.lootVault || {}), gold: legit } });
      console.log(`[mm-tbuy] чистка склада грабежа ММ: lootVault.gold ${cur} → ${legit} (сожжено ${Math.floor(cur - legit)} ошибочно начисленного голда)`);
    }
    db.setSetting('tbuyVaultMintFix20261005', { at: Date.now(), before: cur });
  }
  const interval = Math.max((cfg.intervalSec || 60), 20) * 1000;
  console.log(`[mm-tbuy] START скупка ресурсов казной: pairs=${(cfg.pairs || []).join(',')}, ${cfg.dailyGoldBudget} голд/сутки, ${cfg.perSellerGoldPerDay}/продавца, до ${new Date(cfg.endTs * 1000).toISOString()}`);
  _tbuyTimer = setInterval(() => {
    try { tt('mmTreasuryBuyout', runTreasuryBuyoutOnce); } catch (e) { console.error('[mm-tbuy] tick:', e.message); }
  }, interval);
}
function stopTreasuryBuyout() { if (_tbuyTimer) { clearInterval(_tbuyTimer); _tbuyTimer = null; } }

function initMM() {
  // Olegka 2026-08-24 (voice): «запусти ММ Заря тоже» + дирижёр торгует всеми
  // активами Дома. Одноразовая нормализация конфига: мульти-аккаунт (Олег <ADMIN_TG_ID>
  // + Заря <ADMIN_TG_ID>) и все пары. Применяется в самом процессе сервера, поэтому
  // авто-таймер сразу подхватывает новый список аккаунтов/пар.
  if (!db.getSetting('mmMultiAccountZarya20260824')) {
    const cur = getAutoConfig();
    const merged = {
      ...cur,
      playerId: String(cur.playerId || '<ADMIN_TG_ID>'),
      accounts: ['<ADMIN_TG_ID>', '<ADMIN_TG_ID>'],
      pairs: ['food_gold', 'wood_gold', 'ore_gold', 'gold_ton'],
      enabled: true,
      markupPercent: cur.markupPercent || 15,
      intervalSec: cur.intervalSec || 60,
    };
    db.setSetting('mm_auto_config', merged);
    db.setSetting('mmMultiAccountZarya20260824', true);
    console.log('[mm] config migrated → multi-account (Oleg+Zarya), all pairs, treasury-backed');
  }
  // Olegka 2026-08-27: «используй АММ и все ликвидные пары». Добавляем egg-пары
  // (AMM: eggs_ton/eggs_gold) в активный список торговли дирижёра, если их там ещё нет.
  if (!db.getSetting('mmEggPairs20260827')) {
    const cur = getAutoConfig();
    const pairs = Array.isArray(cur.pairs) ? cur.pairs.slice() : [];
    for (const ep of ['eggs_ton', 'eggs_gold']) if (!pairs.includes(ep)) pairs.push(ep);
    db.setSetting('mm_auto_config', { ...cur, pairs });
    db.setSetting('mmEggPairs20260827', true);
    console.log('[mm] config migrated → +egg pairs (eggs_ton, eggs_gold) from AMM');
  }
  const cfg = getAutoConfig();
  if (cfg.playerId) MM_PLAYER_ID = String(cfg.playerId);
  refreshMMAccounts();
  const bal = _getBalances();
  console.log(`[mm] Init: enabled=${cfg.enabled}, pairs=${cfg.pairs?.join(',')}, markup=${cfg.markupPercent}%`);
  console.log(`[mm] Balances: gold=${Math.floor(bal.gold)} food=${Math.floor(bal.food)} wood=${Math.floor(bal.wood)} ore=${Math.floor(bal.ore)} TON=${bal.tons.toFixed(2)}`);
  if (cfg.enabled) {
    startAutoStrategy();
  } else {
    console.log('[mm] Auto-strategy disabled');
    sendAlert('ℹ️ MM загружен, но авто-стратегия выключена');
  }
  // Sell-only ММ на аккаунте Олега — точечное включение по прямой просьбе владельца,
  // работает независимо от MM_FREE_FLOAT/авто-стратегии (см. блок выше).
  startSelloff();
  // Buy-only скупка ресурсов казной за голд (Olegka 2026-10-04) — тоже независима
  // от MM_FREE_FLOAT; сама выключается после 31.10.2026.
  startTreasuryBuyout();
}

export {
  MM_PLAYER_ID,
  VALID_PAIRS,
  PAIR_META,
  getMMStatus,
  getOrderbook,
  getFloorPrice,
  mmBuyOrder,
  mmCreateSellOrder,
  mmCancelOrder,
  calcPriceImpact,
  getMMStats,
  getAutoConfig,
  setAutoConfig,
  runAutoOnce,
  onMMOrderFilled,
  initMM,
  runSelloffOnce,
  startSelloff,
  stopSelloff,
  getSelloffConfig,
  runTreasuryBuyoutOnce,
  startTreasuryBuyout,
  stopTreasuryBuyout,
  getTreasuryBuyoutConfig,
  getTreasuryBuyoutPublic,
};
