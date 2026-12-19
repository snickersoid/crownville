// Skinbox — чисто КОСМЕТИЧЕСКИЕ скины (Olegka 2026-08-27).
//
// «Скинбокс» — второй слот рядом с NFT Relikt в складе. В него можно поставить
// СКИН, который показывается на карточке разведки в PvP так же, как меч/щит
// реликта, НО не несёт никакого игрового смысла — только прикол/статус.
// Никаких боевых бонусов, рамок, пробоя щитов и т.п. — исключительно картинка.
//
// Скины живут ЛОКАЛЬНО (свои картинки в /assets/skins/<slug>.jpg), не Fragment.
// Хранение владения — на игроке: player.skinsOwned (массив slug), player.skinEquipped
// (надетый slug или null). Покупка/продажа — за ГОЛД (экономика, без TON).

// Базовый путь к картинкам скинов (статик клиента).
const SKIN_ASSET_BASE = '/assets/skins';
function skinImg(slug) { return `${SKIN_ASSET_BASE}/${slug}.jpg`; }
// Каталожная запись может задать СВОЙ путь к картинке (напр. анимированный .gif),
// иначе используется дефолт <slug>.jpg. Клиент рисует через <img src>, gif анимируется сам.
function catImg(s) { return s && s.img ? s.img : skinImg(s.slug); }

// ── Каталог покупаемых скинов (магазин «Скины») ─────────────────────────────
// priceGold — цена покупки в голде; при продаже назад возвращается SELL_FRACTION.
// priceTon (опц.) — альтернативная цена в TON: скин можно купить ЛИБО за голд,
// ЛИБО за TON (внутриигровой баланс). Продажа назад — всегда в голде.
export const SKIN_CATALOG = [
  { slug: 'gen-golden-crown', name: 'Золотая Корона',   priceGold: 500000 },
  { slug: 'gen-cyber-dragon', name: 'Кибер-Дракон',     priceGold: 750000 },
  { slug: 'gen-frost-axe',    name: 'Морозный Топор',   priceGold: 600000 },
  { slug: 'cozy-cat',         name: 'Уютный Кот',        priceGold: 500000, priceTon: 0.05 },
  // Прикол Олега (2026-08-28): анимированный GIF «Сосиска — это ты» в магазине скинов.
  { slug: 'sausage-you',      name: 'Сосиска «Это ты» 🌭', priceGold: 500000, img: '/assets/skins/sausage-you.gif' },
];

// Доля голда, возвращаемая при продаже скина обратно.
export const SKIN_SELL_FRACTION = 0.5;

// ── Персональные выданные владельцем скины (grant) ──────────────────────────
// Такой скин всегда «в наличии» у игрока и по умолчанию надет, даже если его нет
// в каталоге магазина и он ничего не покупал. Ключ — строковый telegram id.
// Задача Олега (2026-08-28): все персональные РЕЛИКТЫ должны жить в слоте NFT Relikt,
// а не в Скинбоксе. Перенесены в server/nft-relikt.js:
//   799433685  → «13-й Меч Сталкера» (меч, NFT_RELIKT_GIFT, slug local:/assets/skins/stalker-sword-13.jpg)
//   8779876615 → MoodPack-138933 (щит, NFT_RELIKT_SLOT_IMAGE + NFT_RELIKT_SHIELD_IDS)
// Персональных grant-скинов в Скинбоксе больше нет — только покупаемый каталог.
// Поправка Олега (2026-08-28): «13-й Меч Сталкера» у 799433685 — это СКИН, а не реликт
// (реликт = ТГ-подарок со ссылкой на Fragment; у Меча Сталкера ссылки нет — просто картинка).
// Возвращён из NFT Relikt в Скинбокс. Виден в PvP-разведке как косметический бейдж, без боевого смысла.
export const OWNER_SKIN_GRANTS = {
  '799433685': 'stalker-sword-13',
};

// Витринные названия для НЕ-каталожных (grant) скинов — чтобы красиво подписать.
const SPECIAL_SKIN_NAMES = {
  'stalker-sword-13': '13-й Меч Сталкера',
};

// Единый реестр slug → { name, img } (каталог + grant-скины).
const SKIN_REGISTRY = new Map();
for (const s of SKIN_CATALOG) SKIN_REGISTRY.set(s.slug, { name: s.name, img: catImg(s), priceGold: s.priceGold });
for (const [id, slug] of Object.entries(OWNER_SKIN_GRANTS)) {
  if (!SKIN_REGISTRY.has(slug)) SKIN_REGISTRY.set(slug, { name: SPECIAL_SKIN_NAMES[slug] || slug, img: skinImg(slug), priceGold: 0 });
}

// Существует ли такой скин в реестре.
export function isKnownSkin(slug) { return SKIN_REGISTRY.has(String(slug || '')); }

// Каталог для клиента (магазин): slug, name, img, priceGold, priceTon, sellGold.
export function getSkinCatalog() {
  return SKIN_CATALOG.map((s) => ({
    slug: s.slug,
    name: s.name,
    img: catImg(s),
    priceGold: s.priceGold,
    priceTon: s.priceTon || 0,
    sellGold: Math.floor(s.priceGold * SKIN_SELL_FRACTION),
  }));
}

// Каталожная запись (для покупки/продажи). Grant-скины в магазине не продаются.
export function getCatalogSkin(slug) {
  return SKIN_CATALOG.find((s) => s.slug === String(slug || '')) || null;
}

// Все slug, которыми игрок ВЛАДЕЕТ: купленные + персональный grant владельца.
export function ownedSkinSlugs(player, telegramId) {
  const id = String(telegramId || player?.telegramId || player?.id || '');
  const set = new Set(Array.isArray(player?.skinsOwned) ? player.skinsOwned : []);
  const grant = OWNER_SKIN_GRANTS[id];
  if (grant) set.add(grant);
  // отфильтруем неизвестные slug (на случай мусора в данных)
  return [...set].filter((slug) => SKIN_REGISTRY.has(slug));
}

// Надетый скин (slug) с учётом владения и grant. По умолчанию, если игрок ничего
// явно не надевал, но у него есть grant-скин — показываем grant.
export function equippedSkinSlug(player, telegramId) {
  const id = String(telegramId || player?.telegramId || player?.id || '');
  const owned = new Set(ownedSkinSlugs(player, id));
  const eq = player?.skinEquipped;
  if (eq && owned.has(eq)) return eq;
  // явного нет — если есть grant, показываем его по умолчанию
  const grant = OWNER_SKIN_GRANTS[id];
  if (grant && owned.has(grant)) return grant;
  return null;
}

// Инфо по всем скинам во владении игрока (для слотов раздела «Skin» на клиенте):
// slug, название, картинка, цена продажи, продаётся ли (grant-скины — нет).
export function ownedSkinInfos(player, telegramId) {
  return ownedSkinSlugs(player, telegramId).map((slug) => {
    const rec = SKIN_REGISTRY.get(slug) || {};
    const cat = getCatalogSkin(slug);
    return {
      slug,
      name: rec.name || slug,
      img: rec.img || skinImg(slug),
      // Обратный выкуп скинов отключён (Olegka 2026-08-28) — sell-only.
      sellGold: 0,
      sellable: false,
    };
  });
}

// URL картинки надетого скина (для слота склада и карточки разведки). null — пусто.
export function getSkinboxUrl(player, telegramId) {
  const slug = equippedSkinSlug(player, telegramId);
  if (!slug) return null;
  const rec = SKIN_REGISTRY.get(slug);
  return rec ? rec.img : null;
}

// То же, что getSkinboxUrl — скин чисто косметический, отдельного «thumb» нет.
export function getSkinboxThumb(player, telegramId) {
  return getSkinboxUrl(player, telegramId);
}

// Название надетого скина (для подписи), либо null.
export function equippedSkinName(player, telegramId) {
  const slug = equippedSkinSlug(player, telegramId);
  const rec = slug && SKIN_REGISTRY.get(slug);
  return rec ? rec.name : null;
}
