// Садоводство (Gardening) — чисто КОСМЕТИЧЕСКИЕ декорации титульной страницы
// (задача Олега 2026-08-29, STAGE). Кустики и деревья, которые игрок покупает и
// расставляет на титульной странице (тащит, зеркалит, вращает, масштабирует
// жестами). Игрового смысла нет — только украшение/статус.
//
// Картинки живут локально в /assets/garden/<id>.png (прозрачные PNG).
// Владение хранится на игроке: player.gardenOwned (массив id).
// Покупка — за ГОЛД (100000) ИЛИ за in-game TON (0.01) на выбор игрока.
// РАССТАНОВКА на титульной (позиция/масштаб/зеркало/поворот) — локально на
// устройстве (localStorage), сервер её не хранит: это визуальная настройка,
// экономику не трогает.

const GARDEN_ASSET_BASE = '/assets/garden';
function gImg(id) { return `${GARDEN_ASSET_BASE}/${id}.png`; }

// Задача Олега 2026-08-30 (STAGE, photo): «все лоты по 200к голд или 0.2 TON,
// только Хижина 0.5 TON либо 500к голд». Единая цена для всех лотов кроме хижины.
export const GARDEN_PRICE_GOLD = 200000;
export const GARDEN_PRICE_TON = 0.2;
export const GARDEN_DECOR_PRICE_GOLD = 200000;
export const GARDEN_DECOR_PRICE_TON = 0.2;
export const GARDEN_PREMIUM_PRICE_GOLD = 200000;
export const GARDEN_PREMIUM_PRICE_TON = 0.2;
export const GARDEN_PREMIUM_SMALL_PRICE_GOLD = 200000;
export const GARDEN_PREMIUM_SMALL_PRICE_TON = 0.2;
// Хижина (доп.) — единственный дорогой лот: 500000 голд ИЛИ 0.5 TON.
export const GARDEN_HUT_PRICE_GOLD = 500000;
export const GARDEN_HUT_PRICE_TON = 0.5;
// Домик (доп. домик другого типа, как на стейдже, photo Олега 2026-08-31) —
// 500000 голд ИЛИ 0.5 TON.
export const GARDEN_COTTAGE_PRICE_GOLD = 500000;
export const GARDEN_COTTAGE_PRICE_TON = 0.5;
// Сколько копий одного элемента можно купить (задача Олега 2026-08-30, STAGE
// «в магазине сделай возможность покупать до 10 объектов каждого элемента»).
export const GARDEN_MAX_PER_ITEM = 10;

// ── Дорожки сада (задача Олега 2026-09-01, портировано со STAGE) ──────────────
// Игрок в режиме сада «рисует» дорожку пальцем по газону, идёт сантиметромер, и
// покупает получившуюся длину: 10000 голд ИЛИ 0.01 TON за 1 см. Геометрия
// дорожки (как и расстановка декораций) живёт локально на устройстве — сервер
// только считает цену по длине и списывает средства.
export const GARDEN_PATH_PRICE_GOLD_PER_CM = 10000;
export const GARDEN_PATH_PRICE_TON_PER_CM = 0.01;
// Защитный кап длины одной покупки (см), чтобы кривой клиент не списал абсурд.
export const GARDEN_PATH_MAX_CM = 1000;

// Нормализуем длину дорожки в целые сантиметры [1..cap] и считаем цену.
export function gardenPathPrice(lengthCm) {
  const cm = Math.max(1, Math.min(GARDEN_PATH_MAX_CM, Math.round(Number(lengthCm) || 0)));
  return {
    cm,
    gold: cm * GARDEN_PATH_PRICE_GOLD_PER_CM,
    ton: +(cm * GARDEN_PATH_PRICE_TON_PER_CM).toFixed(4),
  };
}

// ── Каталог декораций сада (каждый — отдельный лот) ──────────────────────────
// Картинки вырезаны из присланных Олегом листов декораций.
// kind: 'bush' | 'tree' — растения (НЕ вращаются); 'decor' — крупные декорации
// (вращаются жестом двух пальцев). Растения дешевле, декорации дороже.
export const GARDEN_CATALOG = [
  // 5 крупных декораций-участков, вырезаны из листа Олега (garden-lot-*.png).
  // Все — обычная декорация (200000 голд / 0.2 TON), вращаются.
  { id: 'garden-lot-sheepfold',    name: 'Овчарня',          kind: 'decor', rotatable: true },
  { id: 'garden-lot-vegbeds',      name: 'Огород (грядки)',  kind: 'decor', rotatable: true },
  { id: 'garden-lot-wellshed',     name: 'Колодец и сарай',  kind: 'decor', rotatable: true },
  { id: 'garden-lot-vegcart',      name: 'Грядка с тележкой',kind: 'decor', rotatable: true },
  { id: 'garden-lot-flowerpath',   name: 'Клумба с тропинкой',kind: 'decor', rotatable: true },
  // Табличка «Crownville» (задача Олега 2026-08-31, photo): резная деревянная
  // вывеска на каменных столбах. Обычная декорация — 200000 голд / 0.2 TON.
  { id: 'garden-decor-crownville-sign', name: 'Табличка Crownville', kind: 'decor', rotatable: true },
  // Беседка / Мостик / Фонтан (задача Олега 2026-08-31 «добавь как на стейдже
  // беседку, мостик и фонтан»): премиум-декорации — 200000 голд / 0.2 TON.
  { id: 'garden-premium-arbor',    name: 'Беседка',          kind: 'decor', tier: 'premium', rotatable: true },
  { id: 'garden-premium-bridge',   name: 'Мостик',           kind: 'decor', tier: 'premium', rotatable: true },
  { id: 'garden-premium-fountain', name: 'Фонтан',           kind: 'decor', tier: 'premium', rotatable: true },
  // Доп. домик-хижина (задача Олега 2026-08-31 «покупка выставления ещё домиков-
  // хижин за 0.5 TON либо 500к голд»). Отдельный дорогой лот: kind/tier 'hut' →
  // цена 500000 голд ИЛИ 0.5 TON (getGardenItemPrice). Картинка garden-decor-hut.png.
  { id: 'garden-decor-hut',        name: 'Домик-хижина',      kind: 'hut', tier: 'hut', rotatable: true },
  // Домик другого типа (задача Олега 2026-08-31 «домик другого типа, как на
  // стейдже»): фахверковый домик — 500000 голд / 0.5 TON. garden-decor-cottage.png.
  { id: 'garden-decor-cottage',    name: 'Домик',             kind: 'hut', tier: 'cottage', rotatable: true },
  // Деревня 6-го уровня (задача Олега 2026-08-31 «верни те картинки что были на
  // объектах 6го уровня и сделай чтоб их можно было ставить на титульную»): та
  // самая картинка-остров с замком, которая раньше показывалась на титульной на
  // 6-м уровне (village-6.png, потом убрана вместе с замками). Теперь — обычная
  // декорация сада: покупаешь/ставишь и таскаешь по титульной. 200000 голд / 0.2 TON.
  { id: 'garden-village-l6',       name: 'Деревня (ур. 6)',   kind: 'decor', rotatable: true },
  // Каменная башня (задача Олега 2026-09-04, document: рендер сторожевой башни).
  // Обычная декорация сада — 200000 голд / 0.2 TON, вращается. garden-decor-tower.png.
  { id: 'garden-decor-tower',      name: 'Каменная башня',    kind: 'decor', rotatable: true },
];

const GARDEN_IDS = new Set(GARDEN_CATALOG.map((g) => g.id));
const GARDEN_BY_ID = new Map(GARDEN_CATALOG.map((g) => [g.id, g]));

export function isKnownGardenItem(id) { return GARDEN_IDS.has(String(id || '')); }

// Цена конкретного лота: премиум > обычные декорации > растения.
export function getGardenItemPrice(id) {
  const g = GARDEN_BY_ID.get(String(id || ''));
  if (g && g.tier === 'premium') {
    return { gold: GARDEN_PREMIUM_PRICE_GOLD, ton: GARDEN_PREMIUM_PRICE_TON };
  }
  if (g && g.tier === 'premiumSmall') {
    return { gold: GARDEN_PREMIUM_SMALL_PRICE_GOLD, ton: GARDEN_PREMIUM_SMALL_PRICE_TON };
  }
  if (g && g.tier === 'hut') {
    // Хижина (доп.) — 500000 голд ИЛИ 0.5 TON (задача Олега 2026-08-30).
    return { gold: GARDEN_HUT_PRICE_GOLD, ton: GARDEN_HUT_PRICE_TON };
  }
  if (g && g.tier === 'cottage') {
    // Домик (доп. другого типа) — 500000 голд ИЛИ 0.5 TON (задача Олега 2026-08-31).
    return { gold: GARDEN_COTTAGE_PRICE_GOLD, ton: GARDEN_COTTAGE_PRICE_TON };
  }
  if (g && (g.kind === 'decor' || g.kind === 'hut')) {
    return { gold: GARDEN_DECOR_PRICE_GOLD, ton: GARDEN_DECOR_PRICE_TON };
  }
  return { gold: GARDEN_PRICE_GOLD, ton: GARDEN_PRICE_TON };
}

// Максимум копий конкретного лота — GARDEN_MAX_PER_ITEM (10) для всех.
export function getGardenMaxPer(id) {
  return GARDEN_MAX_PER_ITEM;
}

// Каталог для клиента (магазин): id, name, kind, img, цены, вращаемость.
export function getGardenCatalog() {
  return GARDEN_CATALOG.map((g) => {
    const price = getGardenItemPrice(g.id);
    return {
      id: g.id,
      name: g.name,
      kind: g.kind,
      img: gImg(g.id),
      rotatable: !!g.rotatable,
      priceGold: price.gold, // null = только за TON (хижина)
      priceTon: price.ton,
      maxPer: getGardenMaxPer(g.id),
    };
  });
}

// Что игрок уже купил — УНИКАЛЬНЫЕ id (обратная совместимость).
export function ownedGardenIds(player) {
  const arr = Array.isArray(player?.gardenOwned) ? player.gardenOwned : [];
  return [...new Set(arr)].filter((id) => GARDEN_IDS.has(id));
}

// Сколько копий каждого элемента куплено: { id: count } (задача Олега
// 2026-08-30 — до 10 копий одного элемента). gardenOwned теперь может содержать
// повторы id (по одной записи на копию); старые записи-уникаты = count 1.
export function ownedGardenCounts(player) {
  const arr = Array.isArray(player?.gardenOwned) ? player.gardenOwned : [];
  const out = {};
  for (const id of arr) {
    if (!GARDEN_IDS.has(id)) continue;
    out[id] = Math.min(getGardenMaxPer(id), (out[id] || 0) + 1);
  }
  return out;
}
