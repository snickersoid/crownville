// NFT Relikt — the 12 tournament prize winners who own a personal LightSword NFT.
// Single source of truth for: (1) the warehouse "NFT Relikt" top slot image,
// (2) the sword shown on their scout card when other players scout them,
// (3) the golden knight-armor avatar frame ("elite frame") they wear.
//
// Keyed by immutable Telegram id. Ids resolved via player.basiliskLinkUsername
// (the @handle each winner set to receive NFT prizes), cross-checked against
// fairHistory prize records, plus 3 ids supplied directly by Oleg 2026-08-08.
// Owner task (Oleg, 2026-08-08): показать меч в разведке + золотая рамка-доспехи.
export const NFT_RELIKT_GIFT = {
  '790260939':  'lightsword-71410',   // @Zonex21           🥇
  '7440774580': 'lightsword-114430',  // @Vitalik19874      🥈
  '652614590':  'lightsword-111319',  // @jeybo1            4)
  '5351850379': 'lightsword-111814',  // @licmen78          5)
  '6420904362': 'lightsword-114549',  // @Deonisimys031287  6)
  '571554981':  'lightsword-106493',  // @lev1one           7)
  '1317239556': 'lightsword-37964',   // @Pavdarn           8)
  '2025344251': 'lightsword-70520',   // @vitaliy_kozl      9)
  '973357497':  'lightsword-8235',    // @Lokijup           12)
  '446223925':  'lightsword-20573',   // @Kylagin           🥉
  '482678268':  'lightsword-112410',  // @daletov           10) ← обмен с @qwerty1100000000 2026-08-15
  '1657473399': 'lightsword-74963',   // @MuLangB           11)
  // Owner task (Oleg, 2026-08-30, ПОПРАВКА): 8182178775 → MoodPack-1302 — это ЩИТ, а не меч.
  //   Перенесён из мечей в NFT_RELIKT_SLOT_IMAGE + NFT_RELIKT_SHIELD_IDS ниже.
  // Owner task (Oleg, 2026-08-28, ПОПРАВКА): «13-й Меч Сталкера» у 799433685 — это НЕ реликт.
  //   Реликт = ТГ-подарок со ссылкой (Fragment); у «Меча Сталкера» ссылки нет — это просто
  //   картинка → это СКИН. Возвращён в Скинбокс (server/skinbox.js OWNER_SKIN_GRANTS),
  //   виден в PvP-разведке как косметический бейдж, без боевого смысла.
};

// Personal warehouse-slot NFT images set by the owner for specific players.
// These ONLY fill the "NFT Relikt" top slot in the Warehouse — they do NOT
// grant the elite golden frame or the scout-card sword (those stay gated on the
// tournament-winner map above). Keyed by Telegram id → Fragment gift slug.
// Owner task (Oleg, 2026-08-13): 1458939797 → t.me/nft/MoodPack-131593.
// Owner task (Oleg, 2026-08-15): 5637579704 → t.me/nft/MoodPack-15434 (shield).
// Owner task (Oleg, 2026-08-15): 1025676300 → t.me/nft/MoodPack-135070 (shield, @Autorebus_RRR).
// Owner task (Oleg, 2026-08-15): обмен @daletov ↔ @qwerty1100000000 — щит и меч поменялись местами.
//   @daletov (482678268) отдал щит MoodPack-61167 и получил меч lightsword-112410 (см. NFT_RELIKT_GIFT).
//   @qwerty1100000000 (8296945472) отдал меч и получил щит MoodPack-61167 (slot-only, без рамки/меча).
// Owner task (Oleg, 2026-08-16): выдать по одному щиту:
//   @Rozhdeniy_v_USSR (5490758098) → MoodPack-20421 (shield, slot-only).
//   @Grafak477 (5943995738) → MoodPack-4046 (shield, slot-only) — id получен от Олега 2026-08-16.
// Owner task (Oleg, 2026-08-16): @AutorebusRRR → MoodPack-142642 (shield, slot-only).
//   У «Autorebus» два аккаунта с одинаковым ником/балансом (1025676300 и 6740860635) — тот же игрок;
//   оба выставлены на новый щит 142642 (заменяет прежний 135070), чтобы щит был виден на любом из них.
// Owner task (Oleg, 2026-08-16): @Natali03127 (2050345884) → MoodPack-100267 (shield, slot-only).
// Owner task (Oleg, 2026-08-16): @eduard_ixaru (5198089167) → MoodPack-101617 (shield, slot-only).
// Owner task (Oleg, 2026-08-16): @back_end_dvlpr (463661865) → MoodPack-74835 (shield, slot-only).
// Owner task (Oleg, 2026-08-23): сам Олег (<ADMIN_TG_ID>) → MoodPack-45728 (shield, slot-only).
// Owner task (Oleg, 2026-08-24): @expservice (410917964, in-game «Александрин») → MoodPack-101081 (shield); надет на героя.
// Owner task (Oleg, 2026-08-25): @craftfloo (7366519128) → MoodPack-37005 (shield, slot-only).
// Owner task (Oleg, 2026-08-26): @Urban_Knight6 (752121697) → MoodPack-126398 (shield, slot-only).
// Owner task (Oleg, 2026-08-26): @lastthird (5110843603) → MoodPack-46023 (shield + привилегии щита).
// Owner task (Oleg, 2026-08-26): @asv777777 (1682455714) → MoodPack-22376 (shield + привилегии щита).
// Owner task (Oleg, 2026-08-27): @Polina_Kylagina (8931445512) → MoodPack-82249 (shield + привилегии щита).
// Owner task (Oleg, 2026-08-27): 6816816392 → MoodPack-35626 (shield + все регалии/привилегии щита).
// Owner task (Oleg, 2026-08-27): 5637579704 → MoodPack-144241 (shield + все реликтовые заслуги/привилегии); заменяет прежний MoodPack-15434.
// Owner task (Oleg, 2026-08-28): 7048693518 (@Michail_Svol) → MoodPack-73457 (shield + все регалии/привилегии щитоносца); id стал известен — перенесён из *_BY_USERNAME.
// Owner task (Oleg, 2026-08-28): 8779876615 (@banano_vob) → MoodPack-138933 (shield + все регалии/привилегии щита);
//   ПЕРЕНЕСЁН из Скинбокса в слот NFT Relikt (реликт, а не косметика).
// Owner task (Oleg, 2026-08-28): 6869677611 → MoodPack-144372 (shield + все регалии/привилегии щита); «больше NFT Relikt не будет».
// Owner task (Oleg, 2026-08-30, ПОПРАВКА): 8182178775 → MoodPack-1302 — это ЩИТ, а не меч (перенесён из NFT_RELIKT_GIFT).
export const NFT_RELIKT_SLOT_IMAGE = {
  '8182178775': 'moodpack-1302',
  '6869677611': 'moodpack-144372',
  '8779876615': 'moodpack-138933',
  '7048693518': 'moodpack-73457',
  '6816816392': 'moodpack-35626',
  '8931445512': 'moodpack-82249',
  '1682455714': 'moodpack-22376',
  '5110843603': 'moodpack-46023',
  '410917964': 'moodpack-101081',
  '<ADMIN_TG_ID>': 'moodpack-45728',
  '1458939797': 'moodpack-131593',
  '5637579704': 'moodpack-144241',
  '1025676300': 'moodpack-135070',   // 11.09.2026 (владелец через Дрона): у @Autorebus_RRR СВОЙ щит 135070 в профиле;
                                     //   142642 он не продавал — продал 6740860635 (@AutorebusRRR) Дрону, поэтому общий слаг оставил обоих без щита
  '6740860635': 'moodpack-142642',   // продан Дрону 446223925 (req_1788244834_29) — у продавца щита больше нет, это верно
  '8296945472': 'moodpack-61167',
  '5490758098': 'moodpack-20421',
  '5943995738': 'moodpack-4046',
  '2050345884': 'moodpack-100267',
  '5198089167': 'moodpack-101617',
  '463661865': 'moodpack-74835',
  '7366519128': 'moodpack-37005',
  '752121697': 'moodpack-126398',
  '944660664': 'moodpack-86120',
};

// Fallback slot images keyed by Telegram @handle (lowercase, без ведущего "@").
// Для игроков, чей Telegram id ещё неизвестен (не заходили/не привязали @).
// Проверяется по player.username и player.basiliskLinkUsername. Как только id
// становится известен — стоит перенести запись в NFT_RELIKT_SLOT_IMAGE по id.
// Owner task (Oleg, 2026-08-28): @Michail_Svol → MoodPack-73457 — id стал известен (7048693518),
//   запись перенесена в NFT_RELIKT_SLOT_IMAGE / NFT_RELIKT_SHIELD_IDS выше.
export const NFT_RELIKT_SLOT_IMAGE_BY_USERNAME = {
  'grafak477': 'moodpack-4046',
};

// ── Аренда NFT Relikt (Олег 2026-08-17) ─────────────────────────────────────
// Реликт — identity-NFT, привязан к telegram id. При аренде на сутки он
// «естественным образом» переходит к арендатору: у владельца пропадает (слот,
// меч в разведке, золотая рамка, боевые функции), у арендатора появляется — на
// срок аренды. Оверлей ниже — единственный источник правды для этого перехода;
// он перестраивается из настройки artifactRentals (см. routes/hero.js
// refreshReliktRentalOverlay). Ключи — строковые telegram id.
//   RELIKT_RENT_IN:  renterId → { slug, kind:'sword'|'shield', ownerId, until }
//   RELIKT_RENT_OUT: ownerId  → until (реликт временно сдан, у владельца пропал)
const RELIKT_RENT_IN = new Map();
const RELIKT_RENT_OUT = new Map();
// По-предметный учёт (владелец 15.09: «щиты тоже должны сдаваться в аренду»): игрок может владеть
// несколькими реликтами (меч + несколько щитов) и сдавать их по одному. slug → { ownerId, kind, until|null }
// (until null = лот выставлен и ждёт арендатора; реликт в escrow и владельцу недоступен).
const RELIKT_OUT = new Map();
function slugOut(slug, ownerId) {
  const e = RELIKT_OUT.get(String(slug));
  if (!e || e.ownerId !== String(ownerId)) return false;
  if (e.until && e.until <= nowSec()) { RELIKT_OUT.delete(String(slug)); return false; }
  return true;
}

function nowSec() { return Math.floor(Date.now() / 1000); }

// Полностью перестроить оверлей из активных лотов аренды реликтов.
export function refreshReliktRentalOverlay(listings, now = nowSec()) {
  RELIKT_RENT_IN.clear();
  RELIKT_RENT_OUT.clear();
  RELIKT_OUT.clear();
  for (const l of (listings || [])) {
    if (l && l.artType === 'relikt' && l.reliktSlug && (!l.rentedBy || l.rentedUntil > now)) {
      RELIKT_OUT.set(String(l.reliktSlug), { ownerId: String(l.ownerId), kind: l.reliktKind === 'shield' ? 'shield' : 'sword', until: l.rentedBy ? l.rentedUntil : null });
    }
    if (l && l.artType === 'relikt' && l.rentedBy && l.rentedUntil > now && l.reliktSlug) {
      const kind = l.reliktKind === 'shield' ? 'shield' : 'sword';
      RELIKT_RENT_IN.set(String(l.rentedBy), { slug: l.reliktSlug, kind, ownerId: String(l.ownerId), until: l.rentedUntil });
      RELIKT_RENT_OUT.set(String(l.ownerId), { until: l.rentedUntil, kind });
    }
  }
}

// Активная аренда, полученная игроком (арендатором). Ленивая чистка по сроку.
function rentedIn(telegramId) {
  const e = RELIKT_RENT_IN.get(String(telegramId));
  if (!e) return null;
  if (e.until && e.until <= nowSec()) {
    RELIKT_RENT_IN.delete(String(telegramId));
    RELIKT_RENT_OUT.delete(e.ownerId);
    return null;
  }
  return e;
}

// True — реликт у игрока сейчас ВЗЯТ В АРЕНДУ (чужой, временный). Такой реликт
// нельзя закладывать в кредит: он не принадлежит арендатору (Олег 2026-08-21).
export function isReliktRentedIn(telegramId) {
  return !!rentedIn(telegramId);
}

// True — реликт игрока сейчас сдан в аренду (у владельца временно отсутствует).
function rentedOut(telegramId) {
  const e = RELIKT_RENT_OUT.get(String(telegramId));
  if (!e) return false;
  const until = (typeof e === 'object' && e) ? e.until : e;
  if (until <= nowSec()) { RELIKT_RENT_OUT.delete(String(telegramId)); return false; }
  return true;
}
// Какой тип реликта сдан в аренду ('sword'|'shield'|null). Аренда тип-специфична:
// сдал МЕЧ — щит продолжает работать, и наоборот (владелец/Дрон 2026-09-03).
function rentedOutKind(telegramId) {
  const e = RELIKT_RENT_OUT.get(String(telegramId));
  if (!e) return null;
  const until = (typeof e === 'object' && e) ? e.until : e;
  if (until <= nowSec()) { RELIKT_RENT_OUT.delete(String(telegramId)); return null; }
  return (typeof e === 'object' && e && e.kind) ? e.kind : 'sword';
}

// ── Продажа NFT Relikt (Олег 2026-08-19) ────────────────────────────────────
// Реликт — identity-NFT. Продажа переносит владение НАВСЕГДА: меч/щит и все его
// функции (слот, разведка, рамка, боевые бонусы) переходят продавец→покупатель.
// Сделка проходит только после ручного подтверждения владельцем в админке.
// Оверлей ниже — источник правды для перехода владения; перестраивается из
// одобренных заявок настройки reliktSales (см. routes/hero.js). Ключи —
// строковые telegram id и slug реликта (нативный меч/слот-щит).
//   RELIKT_SOLD_HOLDER: slug → id текущего владельца (после последней продажи)
//   RELIKT_SOLD_KIND:   slug → 'sword' | 'shield'
const RELIKT_SOLD_HOLDER = new Map();
const RELIKT_SOLD_KIND = new Map();

// Реликт, ВЫСТАВЛЕННЫЙ на продажу (активный лот), временно «не работает» в игре у
// продавца (Олег/Дрон 2026-08-23): пока лот висит на витрине, реликт не даёт боевых
// бонусов, не надевается на героя, не сдаётся в аренду и не закладывается в кредит —
// как заложенный/сданный. Снятие лота (cancel) или одобрение продажи (лот исчезает)
// сразу разблокирует/переносит реликт. Ключи — строковые telegram id продавцов.
const RELIKT_FOR_SALE = new Set();

// Перестроить оверлей «выставлено на продажу» из активных лотов продажи.
export function refreshReliktForSaleOverlay(listings) {
  RELIKT_FOR_SALE.clear();
  for (const l of (listings || [])) {
    if (l && l.sellerId) RELIKT_FOR_SALE.add(String(l.sellerId));
  }
}

// True — реликт игрока сейчас выставлен на продажу (активный лот на витрине).
export function isReliktListedForSale(telegramId) {
  return RELIKT_FOR_SALE.has(String(telegramId));
}

// Перестроить оверлей владения из одобренных заявок на продажу (в хронологическом
// порядке — последняя запись по slug = финальный владелец, поддерживает цепочки
// перепродаж A→B→C).
export function refreshReliktOwnershipOverlay(requests) {
  RELIKT_SOLD_HOLDER.clear();
  RELIKT_SOLD_KIND.clear();
  for (const s of (requests || [])) {
    if (!s || s.status !== 'approved' || !s.slug || !s.buyerId) continue;
    RELIKT_SOLD_HOLDER.set(String(s.slug), String(s.buyerId));
    RELIKT_SOLD_KIND.set(String(s.slug), s.kind === 'shield' ? 'shield' : 'sword');
  }
}

// slug, который игрок купил (стал финальным владельцем через продажу), заданного типа.
function gainedSlug(id, kind) {
  id = String(id);
  for (const [slug, holder] of RELIKT_SOLD_HOLDER) {
    if (holder === id && RELIKT_SOLD_KIND.get(slug) === kind && !slugOut(slug, id)) return slug;
  }
  return null;
}
// ВСЕ реликты типа kind, которыми игрок владеет и которые сейчас у него (не сданы/не выставлены в аренду).
function ownedSlugs(telegramId, kind, usernames = []) {
  const id = String(telegramId); const out = []; const seen = new Set();
  const add = (slug) => { if (slug && !seen.has(slug) && !slugOut(slug, id)) { seen.add(slug); out.push(slug); } };
  for (const [slug, holder] of RELIKT_SOLD_HOLDER) if (holder === id && RELIKT_SOLD_KIND.get(slug) === kind) add(slug);
  const native = kind === 'sword' ? NFT_RELIKT_GIFT[id] : reliktShieldSlug(id, usernames);
  if (native) { const h = RELIKT_SOLD_HOLDER.get(native); if (!h || h === id) add(native); }
  return out;
}
// Список реликтов, которые игрок может сдать в аренду/продать: [{ slug, kind }], меч первым.
export function getReliktRentalGrants(telegramId, usernames = []) {
  return [...ownedSlugs(telegramId, 'sword', usernames).map((slug) => ({ slug, kind: 'sword' })),
          ...ownedSlugs(telegramId, 'shield', usernames).map((slug) => ({ slug, kind: 'shield' }))];
}

// Эффективно принадлежащий игроку МЕЧ (slug) с учётом продаж: купленный меч,
// либо родной меч если он не продан другому. Иначе null.
function ownedSword(telegramId) {
  const id = String(telegramId);
  const bought = gainedSlug(id, 'sword');
  if (bought) return bought;
  const native = NFT_RELIKT_GIFT[id];
  if (native && !slugOut(native, id)) {
    const holder = RELIKT_SOLD_HOLDER.get(native);
    if (!holder || holder === id) return native;
  }
  return null;
}

// Эффективно принадлежащий игроку ЩИТ (slug) с учётом продаж.
function ownedShield(telegramId, usernames = []) {
  const id = String(telegramId);
  const bought = gainedSlug(id, 'shield');
  if (bought) return bought;
  const native = reliktShieldSlug(id, usernames);
  if (native && !slugOut(native, id)) {
    const holder = RELIKT_SOLD_HOLDER.get(native);
    if (!holder || holder === id) return native;
  }
  return null;
}

// True — slug-картинка была продана этим игроком другому (уже не его).
function slotImageSoldAway(slug, telegramId) {
  const holder = RELIKT_SOLD_HOLDER.get(String(slug));
  return !!holder && holder !== String(telegramId);
}

// Slug реликта, который игрок может СДАТЬ в аренду / ПРОДАТЬ, + его тип (меч/щит).
// Учитывает продажи: проданный реликт больше не сдаётся/не продаётся продавцом,
// а купленный — доступен новому владельцу. Возвращает null, если реликта нет.
export function getReliktRentalGrant(telegramId, usernames = []) {
  const swordSlug = ownedSword(telegramId);
  if (swordSlug) return { slug: swordSlug, kind: 'sword' };
  const shieldSlug = ownedShield(telegramId, usernames);
  if (shieldSlug) return { slug: shieldSlug, kind: 'shield' };
  return null;
}

// ── Резолвер картинки реликта по slug ───────────────────────────────────────
// Обычный slug (напр. lightsword-71410 / moodpack-1302) → картинка с Fragment.
// slug с префиксом `local:` → кастомная (не-Fragment) картинка из локального
// /assets (напр. «13-й Меч Сталкера»); размер игнорируется (одна картинка).
export function reliktMediumUrl(slug) {
  const s = String(slug || '');
  if (!s) return null;
  if (s.startsWith('local:')) return s.slice('local:'.length);
  return `https://nft.fragment.com/gift/${s}.medium.jpg`;
}
export function reliktSmallUrl(slug) {
  const s = String(slug || '');
  if (!s) return null;
  if (s.startsWith('local:')) return s.slice('local:'.length);
  return `https://nft.fragment.com/gift/${s}.small.jpg`;
}

// Full NFT image (used for the warehouse top slot).
// usernames — необязательный список @handle игрока (username / basiliskLinkUsername)
// для резолва слот-щитов у игроков без известного id (NFT_RELIKT_SLOT_IMAGE_BY_USERNAME).
export function getNftReliktUrl(telegramId, usernames = []) {
  const rent = rentedIn(telegramId);
  if (rent) return reliktMediumUrl(rent.slug);
  // Тип-специфичная аренда (2026-09-03): сдал МЕЧ — показываем ЩИТ (и наоборот),
  // а не пустой слот. Пропускаем только тот тип, что реально сдан.
  const boughtShield = ownedShield(telegramId, usernames);   // уже без сданных в аренду (по slug)
  if (boughtShield) return reliktMediumUrl(boughtShield);
  const boughtSword = ownedSword(telegramId);
  if (boughtSword) return reliktMediumUrl(boughtSword);
  // Слот-картинка без боевого щита/меча (напр. MoodPack-131593) — только отображение.
  const custom = NFT_RELIKT_SLOT_IMAGE[String(telegramId)];
  if (custom && !slotImageSoldAway(custom, telegramId)) return reliktMediumUrl(custom);
  for (const u of (Array.isArray(usernames) ? usernames : [usernames])) {
    const handle = String(u || '').toLowerCase().replace(/^@/, '');
    if (handle && NFT_RELIKT_SLOT_IMAGE_BY_USERNAME[handle]) {
      const s = NFT_RELIKT_SLOT_IMAGE_BY_USERNAME[handle];
      if (!slotImageSoldAway(s, telegramId)) return reliktMediumUrl(s);
    }
  }
  return null;
}

// ── Склад NFT Relikt: НЕСКОЛЬКО слотов хранения (Олег 2026-09-14) ────────────
// Раньше склад показывал ОДИН слот (getNftReliktUrl → первая картинка), поэтому
// владелец И меча, И щита видел только один реликт. Теперь склад отдаёт ВСЕ
// реликты, которыми игрок владеет/держит — каждый в своём слоте (только хранение).
// Надеть на героя по-прежнему можно лишь ОДИН меч ЛИБО щит (equip-логика не тронута,
// см. reliktEquippedHero / isReliktKindActive). Возвращает [{ slug, kind, url }].
// Видимость совпадает с getNftReliktUrl (сдача в аренду/продажа тип-aware), но
// собирает все реликты, а не первый. Дедуп по slug (одна картинка = один слот).
export function getNftReliktSlots(telegramId, usernames = []) {
  const id = String(telegramId);
  const out = [];
  const seen = new Set();
  const add = (slug, kind) => {
    if (!slug || seen.has(slug)) return;
    seen.add(slug);
    out.push({ slug, kind, url: reliktMediumUrl(slug) });
  };
  // Входящая аренда — арендатор держит ТОЛЬКО арендованный реликт.
  const rent = rentedIn(telegramId);
  if (rent) { add(rent.slug, rent.kind); return out; }
  // ВСЕ купленные реликты этого игрока (в т.ч. несколько щитов через перепродажи),
  // по-предметно: сданный/выставленный в аренду slug не показываем, остальные — да.
  for (const [slug, holder] of RELIKT_SOLD_HOLDER) {
    if (holder !== id) continue;
    if (slugOut(slug, id)) continue;
    add(slug, RELIKT_SOLD_KIND.get(slug) === 'shield' ? 'shield' : 'sword');
  }
  // Родной меч, если не продан другому и не сдан.
  const nativeSword = NFT_RELIKT_GIFT[id];
  if (nativeSword && !slugOut(nativeSword, id)) {
    const h = RELIKT_SOLD_HOLDER.get(nativeSword);
    if (!h || h === id) add(nativeSword, 'sword');
  }
  // Родной щит (slot-щит), если не продан другому и не сдан.
  const nativeShield = reliktShieldSlug(id, usernames);
  if (nativeShield && !slugOut(nativeShield, id)) {
    const h = RELIKT_SOLD_HOLDER.get(nativeShield);
    if (!h || h === id) add(nativeShield, 'shield');
  }
  // Слот-картинка без боевого щита/меча (напр. MoodPack-131593) — только показ.
  const custom = NFT_RELIKT_SLOT_IMAGE[id];
  if (custom && !slotImageSoldAway(custom, id) && !slugOut(custom, id)) {
    add(custom, NFT_RELIKT_SHIELD_IDS.has(id) ? 'shield' : 'display');
  }
  for (const u of (Array.isArray(usernames) ? usernames : [usernames])) {
    const handle = String(u || '').toLowerCase().replace(/^@/, '');
    if (handle && NFT_RELIKT_SLOT_IMAGE_BY_USERNAME[handle]) {
      const s = NFT_RELIKT_SLOT_IMAGE_BY_USERNAME[handle];
      if (!slotImageSoldAway(s, id)) {
        add(s, NFT_RELIKT_SHIELD_BY_USERNAME.has(handle) ? 'shield' : 'display');
      }
    }
  }
  return out;
}

// Small thumbnail (used for the sword badge on the scout card).
export function getNftReliktThumb(telegramId) {
  const rent = rentedIn(telegramId);
  if (rent && rent.kind === 'sword') return reliktSmallUrl(rent.slug);
  const slug = ownedSword(telegramId);   // сданный меч уже исключён по slug
  return slug ? reliktSmallUrl(slug) : null;
}

// Resolve the SHIELD (MoodPack) slug for a player, by id then by @handle.
function reliktShieldSlug(telegramId, usernames = []) {
  const id = String(telegramId);
  if (NFT_RELIKT_SHIELD_IDS.has(id)) return NFT_RELIKT_SLOT_IMAGE[id] || null;
  for (const u of (Array.isArray(usernames) ? usernames : [usernames])) {
    const handle = String(u || '').toLowerCase().replace(/^@/, '');
    if (handle && NFT_RELIKT_SHIELD_BY_USERNAME.has(handle)) {
      return NFT_RELIKT_SLOT_IMAGE_BY_USERNAME[handle] || null;
    }
  }
  return null;
}

// Small thumbnail of the shield (used for the shield badge on the scout card).
export function getNftReliktShieldThumb(telegramId, usernames = []) {
  const rent = rentedIn(telegramId);
  if (rent && rent.kind === 'shield') return reliktSmallUrl(rent.slug);
  const slug = ownedShield(telegramId, usernames);   // сданный щит уже исключён по slug
  return slug ? reliktSmallUrl(slug) : null;
}

// True when the player owns a LightSword NFT — wears the golden armor frame.
export function hasNftRelikt(telegramId) {
  const rent = rentedIn(telegramId);
  if (rent && rent.kind === 'sword') return true; // арендатор меча носит рамку/меч (свой щит при этом не теряет)
  return !!ownedSword(telegramId);                // сданные в аренду мечи исключены по slug               // с учётом продаж (проданный меч уже не его)
}

// ── Мечи и Щиты NFT Relikt: превосходство в цифрах (Олег, 2026-08-16) ────────
// Меч NFT Relikt — сильнейшее НАСТУПАТЕЛЬНОЕ оружие: пробивает ЛЮБОЙ обычный
// щит (купол/новичок) обычного игрока, но не чаще 1 раза в сутки на одного
// игрока. Щит NFT Relikt — сильнейшая ОБОРОНА: держит удары меча.
//
// ЦИФРЫ ПРЕВОСХОДСТВА:
//   • Обычный щит рушится с ПЕРВОГО удара меча  (выдерживает 0 ударов/сутки).
//   • NFT-щит выдерживает 3 удара меча за сутки, рушится на 4-м — владелец
//     грабится ОДИН раз в сутки, затем щит «восстанавливается» до завтра.
//   • Итог: NFT-щит в ×4 прочнее обычного против меча (пробой на 4-м ударе
//     против 1-го), и в обоих случаях мечом можно ограбить игрока не более
//     1 раза в сутки. Каждый удар меча = 1 «пробой» щита.
export const NFT_SWORD_PIERCE_POWER = 1;   // пробивная сила меча = 1 удар
export const NORMAL_SHIELD_ENDURANCE = 0;  // обычный щит держит 0 ударов (ломается на 1-м)
// NFT-щит против МЕЧА: рушится на 3-м РАЗНОМ мечнике за сутки (Олег 2026-08-18).
// Не «нажми атаку 3 раза» — считаем РАЗНЫХ нападающих: 1-й и 2-й мечники удар
// отражают, 3-й РАЗНЫЙ мечник щит пробивает → грабёж 1/сутки. Список мечников за
// сутки — target.swordShieldAttackers (сбрасывается сменой суток / пробоем).
export const NFT_SHIELD_ENDURANCE = 3;     // 3-й РАЗНЫЙ мечник пробивает NFT-щит
// Игрок БЕЗ меча тоже может напасть на NFT-щит (Олег 2026-08-17): щит отражает
// удары РАЗНЫХ нападающих и рушится на 30-м РАЗНОМ нападающем (Олег 2026-08-18) —
// 29 разных бьют впустую, 30-й РАЗНЫЙ пробивает → грабёж пула (lootVault). Один
// нападающий, сколько бы раз ни жал «атаку», считается ОДИН раз. Список — на цели
// target.nftShieldAttackers, обнуляется после пробоя.
export const NFT_SHIELD_BREAK_EVERY = 30;
// После пробоя NFT-щита БЕЗ меча (30-й нападающий) / проигрыша обороны владелец не
// виден в поиске/разведке НИКОМУ 3 часа — «передышка» (Олег 2026-08-17/18).
export const NFT_SHIELD_HIDE_SEC = 3 * 3600;
// После пробоя NFT-щита МЕЧОМ (3-й мечник) владелец сутки не виден МЕЧНИКАМ —
// восстанавливается 24ч, всё это время его не могут разведать владельцы меча
// (Олег 2026-08-18). Обычные игроки без меча видят его через штатную передышку.
export const NFT_SHIELD_SWORD_HIDE_SEC = 24 * 3600;
// Во сколько раз NFT-щит прочнее обычного против меча: (3)/(0+1) = ×3.
export const NFT_SHIELD_SUPERIORITY = NFT_SHIELD_ENDURANCE / (NORMAL_SHIELD_ENDURANCE + 1);

// Владелец меча NFT Relikt (те же 12, что носят золотую рамку и меч в разведке).
export const hasNftReliktSword = hasNftRelikt;

// Владельцы ЩИТА NFT Relikt (slot-щиты MoodPack, помеченные владельцем как «щит»).
// Ключ — Telegram id. MoodPack-131593 (1458939797) НЕ щит — не входит.
const NFT_RELIKT_SHIELD_IDS = new Set([
  '410917964',  // @expservice (Александрин) MoodPack-101081
  '<ADMIN_TG_ID>',  // Олег (владелец) MoodPack-45728
  '5637579704', // MoodPack-144241 (все реликтовые заслуги/привилегии щита)
  '1025676300', // @Autorebus_RRR MoodPack-142642 (два акка — один игрок; продажа Дрону 446223925
  '6740860635', //   req_1788244834_29 status=approved 2026-09-10 (Oleg «с айди 6740860635 передай щит Дрону») → оверлей отдаёт moodpack-142642 Дрону 446223925)
  '8296945472', // @qwerty1100000000 MoodPack-61167
  '5490758098', // @Rozhdeniy_v_USSR MoodPack-20421
  '5943995738', // @Grafak477 MoodPack-4046
  '2050345884', // @Natali03127 MoodPack-100267
  '5198089167', // @eduard_ixaru MoodPack-101617
  '463661865',  // @back_end_dvlpr MoodPack-74835
  '7366519128', // @craftfloo MoodPack-37005
  '752121697',  // @Urban_Knight6 MoodPack-126398
  '5110843603', // @lastthird MoodPack-46023
  '1682455714', // @asv777777 MoodPack-22376
  '944660664',  // @Den30m6 MoodPack-86120
  '8931445512', // @Polina_Kylagina MoodPack-82249
  '6816816392', // MoodPack-35626 (все регалии)
  '7048693518', // @Michail_Svol MoodPack-73457 (все регалии/привилегии щитоносца)
  '8779876615', // @banano_vob MoodPack-138933 (все регалии/привилегии щита; перенесён из Скинбокса)
  '6869677611', // MoodPack-144372 (все регалии/привилегии щитоносца)
  '8182178775', // MoodPack-1302 (щит + все регалии/привилегии щита; перенесён из мечей 2026-08-30)
]);
// Владельцы щита по @handle (для игроков без известного id).
const NFT_RELIKT_SHIELD_BY_USERNAME = new Set(['grafak477']);

// ── Реликт «надет» в слот под аватаркой героя (Олег 2026-08-18) ─────────────
// Меч/щит считается в PvP (а меч — и против Василиска) ТОЛЬКО когда игрок надел
// реликт в слот под аватаркой героя: player.reliktEquippedHero указывает на
// рекрутированного героя (lvl≥1). Не надет — бонусы владения не учитываются.
// Аренда переносит ВЛАДЕНИЕ (оверлей выше), а надетость проверяется у текущего
// держателя реликта (владельца или арендатора) по его собственному игроку.
export function reliktEquippedOnHero(player) {
  if (!player) return false;
  if (isReliktLocked(player)) return false; // заложен в кредит / сдан в аренду → перки владельцу недоступны
  const hid = player.reliktEquippedHero;
  if (!hid) return false;
  const h = player.heroes && player.heroes[hid];
  return !!(h && (h.level || 0) >= 1);
}

// Реликт (identity-NFT) заблокирован у ВЛАДЕЛЬЦА, если он заложил его в кредит
// (reliktPledged), отдал в аренду (reliktRentedOut) ИЛИ выставил на продажу
// (активный лот). В этом состоянии реликт не даёт боевых бонусов владельцу, не
// надевается на героя и не сдаётся/не закладывается повторно. Держатель
// (арендатор) получает перки через свой собственный player.
export function isReliktLocked(player) {
  if (!player) return false;
  const pid = player.telegramId || player.id;
  return !!(
    player.reliktPledged ||
    player.reliktRentedOut ||
    (pid && isReliktListedForSale(pid))
  );
}

// Когда реликт блокируется (аренда/залог), его снимают со слота героя, а id этого
// героя сохраняют в player.reliktEquippedHeroPrev. При возврате реликта владельцу
// меч/щит нужно ВЕРНУТЬ в тот же слот автоматически, иначе игрок видит, что реликт
// «сам выпал» (жалоба @MuLangB, 2026-08-22). Возвращаем id для восстановления,
// только если герой всё ещё существует и рекрутирован (level>=1); иначе null.
export function reliktRestoreHeroId(player) {
  const hid = player && player.reliktEquippedHeroPrev;
  if (!hid) return null;
  const h = player.heroes && player.heroes[hid];
  return (h && (h.level || 0) >= 1) ? hid : null;
}

// True — игрок носит ЩИТ NFT Relikt (сильнейшая оборона против меча).
export function hasNftReliktShield(telegramId, usernames = []) {
  const rent = rentedIn(telegramId);
  if (rent && rent.kind === 'shield') return true; // арендатор щита получает оборону щита (свой меч не теряет)
  return !!ownedShield(telegramId, usernames);    // сданные в аренду щиты исключены по slug   // с учётом продаж (проданный щит уже не его)
}

// ── Активный реликт в бою (владелец 2026-09-03) ──────────────────────────────
// Игрок может владеть И мечом, И щитом одновременно, но в бою активен ТОЛЬКО ОДИН.
// Какой — выбирает сам (player.reliktActiveKind). Аренда/залог/продажа тип-специфичны
// на уровне владения (hasNftReliktSword/Shield уже это учитывают для аренды): сдал меч —
// щит остаётся боевым автоматически. Реликт должен быть надет на рекрутированного героя
// (слот reliktEquippedHero; при аренде другого типа слот мог быть очищен — тогда берём
// reliktEquippedHeroPrev, чтобы оставшийся тип продолжал работать).
export function isReliktKindActive(player, kind, usernames = []) {
  if (!player) return false;
  const tid = String(player.telegramId || player.id || '');
  if (!tid) return false;
  // Залог в кредит / выставлен на продажу — реликт целиком не работает.
  if (player.reliktPledged || isReliktListedForSale(tid)) return false;
  const swordAvail = hasNftReliktSword(tid);                 // тип-aware по аренде/продаже
  const shieldAvail = hasNftReliktShield(tid, usernames);
  const haveThis = (kind === 'shield') ? shieldAvail : swordAvail;
  if (!haveThis) return false;
  // Надет на рекрутированного героя (или был надет до аренды другого типа).
  const hid = player.reliktEquippedHero || player.reliktEquippedHeroPrev;
  const h = hid && player.heroes && player.heroes[hid];
  if (!(h && (h.level || 0) >= 1)) return false;
  // Владеет ОБОИМИ доступными — активен только выбранный (по умолчанию меч).
  if (swordAvail && shieldAvail) {
    const pref = (player.reliktActiveKind === 'shield' || player.reliktActiveKind === 'sword') ? player.reliktActiveKind : 'sword';
    return kind === pref;
  }
  return true; // доступен лишь один тип — он и активен
}

// Какой реликт СЕЙЧАС активен у игрока ('sword' | 'shield' | null). Для отображения:
// рамка/иконка в разведке, профиле и рейтингах должны показывать именно АКТИВНЫЙ тип,
// иначе владелец обоих виден как мечник, хотя в бою у него щит (жалоба Дрона 2026-09-03:
// «показывает меч, пишет щит»).
export function activeReliktKindOf(player, usernames = []) {
  if (!player) return null;
  if (isReliktKindActive(player, 'sword', usernames)) return 'sword';
  if (isReliktKindActive(player, 'shield', usernames)) return 'shield';
  return null;
}

// Сводка по реликту для клиента: чем владеет и что сейчас активно.
export function reliktKindsFor(player, usernames = []) {
  if (!player) return { ownsSword: false, ownsShield: false, both: false, active: null, swordUrl: null, shieldUrl: null };
  const tid = String(player.telegramId || player.id || '');
  const ownsSword = tid ? hasNftReliktSword(tid) : false;
  const ownsShield = tid ? hasNftReliktShield(tid, usernames) : false;
  const active = isReliktKindActive(player, 'shield', usernames) ? 'shield'
               : isReliktKindActive(player, 'sword', usernames) ? 'sword' : null;
  // Тип-специфичные картинки для окна выбора (Дрон 2026-09-22): под вкладкой «Меч»
  // показываем меч, под «Щит» — щит, а не один общий арт для обоих типов.
  const swordSlug = tid ? ownedSword(tid) : null;
  const shieldSlug = tid ? ownedShield(tid, usernames) : null;
  return {
    ownsSword, ownsShield, both: ownsSword && ownsShield, active,
    swordUrl: swordSlug ? reliktMediumUrl(swordSlug) : null,
    shieldUrl: shieldSlug ? reliktMediumUrl(shieldSlug) : null,
  };
}
