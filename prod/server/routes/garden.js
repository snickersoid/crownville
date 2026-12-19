// Садоводство — магазин косметических декораций титульной страницы
// (задача Олега 2026-08-29, STAGE). Покупка кустиков/деревьев за голд (100000)
// или за in-game TON (0.01) на выбор игрока. Владение — на игроке
// (player.gardenOwned). Расстановка на титульной — локально у клиента.
import { Router } from 'express';
import db from '../db.js';
import { creditSystem } from '../system-treasury.js';
import { assertNotDemo } from '../demo.js';
import { addSpendEntry } from '../wallet-history.js';
import {
  getGardenCatalog, ownedGardenIds, ownedGardenCounts, isKnownGardenItem, getGardenItemPrice,
  getGardenMaxPer, GARDEN_PRICE_GOLD, GARDEN_PRICE_TON, GARDEN_MAX_PER_ITEM,
  gardenPathPrice, GARDEN_PATH_PRICE_GOLD_PER_CM, GARDEN_PATH_PRICE_TON_PER_CM,
} from '../garden.js';

const router = Router();

function getTid(req) { return req.telegramId || null; }

// Состояние для клиента: каталог, что во владении, балансы.
function gardenState(player) {
  return {
    catalog: getGardenCatalog(),
    owned: ownedGardenIds(player),        // уникальные id (совместимость)
    ownedCounts: ownedGardenCounts(player), // { id: count } — до 10 копий
    maxPer: GARDEN_MAX_PER_ITEM,
    gold: Math.floor(player?.resources?.gold || 0),
    tons: +(player?.tons || 0).toFixed(4),
    priceGold: GARDEN_PRICE_GOLD,
    priceTon: GARDEN_PRICE_TON,
    // Цена дорожки за 1 см (задача Олега 2026-09-01, портировано со STAGE).
    pathPriceGoldPerCm: GARDEN_PATH_PRICE_GOLD_PER_CM,
    pathPriceTonPerCm: GARDEN_PATH_PRICE_TON_PER_CM,
  };
}

router.get('/state', (req, res) => {
  const tid = getTid(req);
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'no_player' });
  res.json(gardenState(player));
});

// Купить декорацию. body: { id, currency: 'gold' | 'ton' }.
router.post('/buy', (req, res) => {
  const tid = getTid(req);
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'no_player' });

  const id = String(req.body?.id || '');
  if (!isKnownGardenItem(id)) return res.status(400).json({ error: 'unknown_item' });

  // Можно купить до maxPer копий элемента (декор — 10, фундамент — 6; задачи
  // Олега 2026-08-30 / 2026-08-31).
  const counts = ownedGardenCounts(player);
  const maxPer = getGardenMaxPer(id);
  if ((counts[id] || 0) >= maxPer) {
    return res.status(400).json({ error: 'max_owned', max: maxPer });
  }

  const price = getGardenItemPrice(id); // { gold, ton } — декорации дороже растений
  // Хижина (gold=null) продаётся только за TON.
  let currency = req.body?.currency === 'ton' ? 'ton' : 'gold';
  if (price.gold == null) currency = 'ton';
  const gardenOwned = [...(Array.isArray(player.gardenOwned) ? player.gardenOwned : []), id];

  if (currency === 'ton') {
    // Списание in-game TON-баланса (как магазин паков) — это НЕ вывод/движение
    // на кошельке, а трата внутриигрового кредита. Демо-игроков не пускаем.
    if (assertNotDemo(player, res)) return;
    const have = player.tons || 0;
    if (have < price.ton) {
      return res.status(400).json({ error: 'not_enough_ton', need: price.ton, have: +have.toFixed(4) });
    }
    const newTons = Math.max(0, +((have - price.ton).toFixed(4)));
    const walletHistory = addSpendEntry(player, { type: 'garden_buy', amount: price.ton, note: id });
    db.updatePlayer(tid, { tons: newTons, gardenOwned, walletHistory });
    creditSystem({ tons: price.ton, source: `garden_buy ${id}` });
  } else {
    const have = player.resources?.gold || 0;
    if (have < price.gold) {
      return res.status(400).json({ error: 'not_enough_gold', need: price.gold, have: Math.floor(have) });
    }
    const newGold = Math.max(0, +((have - price.gold).toFixed(1)));
    const newRes = { ...(player.resources || {}), gold: newGold };
    db.updatePlayer(tid, { resources: newRes, gardenOwned });
    creditSystem({ gold: price.gold, source: `garden_buy ${id}` });
  }

  res.json(gardenState(db.getPlayer(tid)));
});

// Купить нарисованную дорожку. body: { lengthCm, currency: 'gold' | 'ton' }.
// Цена = длина (см) × 10000 голд ИЛИ × 0.01 TON. Геометрию дорожки клиент хранит
// у себя (localStorage) — сервер только списывает средства по длине.
router.post('/buy-path', (req, res) => {
  const tid = getTid(req);
  const player = db.getPlayer(tid);
  if (!player) return res.status(404).json({ error: 'no_player' });

  const price = gardenPathPrice(req.body?.lengthCm);
  const currency = req.body?.currency === 'ton' ? 'ton' : 'gold';

  if (currency === 'ton') {
    if (assertNotDemo(player, res)) return;
    const have = player.tons || 0;
    if (have < price.ton) {
      return res.status(400).json({ error: 'not_enough_ton', need: price.ton, have: +have.toFixed(4) });
    }
    const newTons = Math.max(0, +((have - price.ton).toFixed(4)));
    const walletHistory = addSpendEntry(player, { type: 'garden_path', amount: price.ton, note: `${price.cm}cm` });
    db.updatePlayer(tid, { tons: newTons, walletHistory });
    creditSystem({ tons: price.ton, source: `garden_path ${price.cm}cm` });
  } else {
    const have = player.resources?.gold || 0;
    if (have < price.gold) {
      return res.status(400).json({ error: 'not_enough_gold', need: price.gold, have: Math.floor(have) });
    }
    const newGold = Math.max(0, +((have - price.gold).toFixed(1)));
    const newRes = { ...(player.resources || {}), gold: newGold };
    db.updatePlayer(tid, { resources: newRes });
    creditSystem({ gold: price.gold, source: `garden_path ${price.cm}cm` });
  }

  res.json({ ...gardenState(db.getPlayer(tid)), boughtCm: price.cm });
});

export default router;
