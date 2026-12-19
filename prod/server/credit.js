// ─────────────────────────────────────────────────────────────────────────
// Кредиты банка Crownville (СТЕЙДЖ, задача Олега 2026-08-21).
// Банк даёт ссуду ГОЛДОМ под залог вещей NFTrelikt / HydraNFT.
//   • Ставка банка: 0.5% в день (Olegka 2026-08-30). Максимум 5 предметов в залог, минимум 1.
//   • Банк назначает свою оценку каждого залога (NFTrelikt меч = 200 000 000 голд).
//   • После подтверждения голд летит игроку, а залог уходит в казну банка и СРАЗУ
//     выставляется в аренду от имени банка по цене НИЖЕ рыночного минимума
//     (игроки не могут дешевле 1 TON/сут — банк может 0.99/сут).
//   • Пока NFT в залоге — её функции у владельца недоступны.
//   • После погашения кредита банк обязуется вернуть залог в течение 25 часов
//     (залог может быть в чьей-то аренде — вернётся после её окончания).
//
// Частный кредит: игроки-кредиторы публикуют оферты «дам голд под залог NFT под
// свой % (не меньше 1% в день)», заёмщик выбирает и берёт.
//   • Заёмщик может гасить частный кредит частями и включить авто-погашение
//     (проценты + доля тела раз в сутки) — так же, как у банка (задача Олега).
//   • Не погасил в срок (dueAt) — залог АВТОМАТИЧЕСКИ переходит во владение того,
//     кто дал кредит: банка (кредит банка) либо кредитора-частника.
//   • Банк берёт 0.1% с процентной прибыли частного кредитора (в казну SYSTEM).
//
// ВАЖНО: все суммы — ИГРОВОЙ голд и внутриигровой TON-баланс. Никакого движения
// реального TON тут нет. Везде висит оферта, что это игра.
// ─────────────────────────────────────────────────────────────────────────
import db from './db.js';
import { getNftReliktUrl, isReliktLocked, isReliktRentedIn, getReliktRentalGrant, refreshReliktRentalOverlay, reliktRestoreHeroId } from './nft-relikt.js';
import { creditSystem } from './system-treasury.js';
import { getGoldPerTon } from './gold-pricing.js';
import { ARTIFACT_CONFIG, isProtectedPrizeArtifact } from './artifacts.js';

// Olegka 2026-08-30: РАЗВОРОТ ставок — голд стал дефицитен, а не избыточен. Роняем
// ставку кредита банка 2%→0.5%/сут, чтобы спред депозит(0.4%)↔кредит сжался до ~0.1%
// и заработал carry (взял дёшево → в АММ). Частный минимум тоже вниз 1%→0.5%, иначе
// частный кредит станет дороже банковского и рынок оферт умрёт. Активных кредитов нет,
// миграция тел не нужна (новые ставки применяются к новым кредитам).
export const BANK_RATE_PER_DAY = 0.005;     // 0.5% в день — ставка банка
export const PRIVATE_MIN_RATE = 0.005;      // 0.5% в день — минимум для частников
export const PRIVATE_MIN_AMOUNT = 100_000_000; // Olegka: давать в кредит можно от 100 млн голды, не меньше
export const MAX_COLLATERAL_SLOTS = 5;      // до 5 предметов в залог (всего у игрока)
export const RETURN_WINDOW_SEC = 25 * 3600; // банк вернёт залог в течение 25 часов
export const BANK_RENT_TON_PER_DAY = 0.99;  // банк сдаёт залог дешевле рыночного минимума
export const BANK_CREDIT_TERM_DAYS = 30;    // срок кредита банка по умолчанию (макс): не погасил в срок → залог остаётся во владении банка
// Olegka 21.08: заёмщик выбирает срок кредита (до 1 месяца): 1 день / 1 неделя / 2 недели / 1 месяц
export const BANK_CREDIT_TERM_OPTIONS = [
  { days: 1, label: '1 день' },
  { days: 7, label: '1 неделя' },
  { days: 14, label: '2 недели' },
  { days: 30, label: '1 месяц' },
];
export const PRIVATE_INTEREST_BANK_FEE = 0.001; // банк берёт 0.1% с процентной прибыли кредитора-частника
export const AFERTA = 'Это игровые средства. Всё, что здесь происходит — часть игры Crownville, а не финансовая услуга.';

// Olegka (СТЕЙДЖ 2026-08-21): вход в кредитный отдел стоит 0.1 TON (внутриигровой
// баланс player.tons → казна SYSTEM, эмиссия не растёт). Первый слот залога бесплатный,
// остальные открываются за TON (одноразово, навсегда). Всего максимум 5 слотов.
export const CREDIT_ENTRY_TON = 0.1;
export const SLOT_UNLOCK_TON = { 2: 0.2, 3: 0.3, 4: 0.4, 5: 0.5 }; // цена открытия слота №N

const BANK_OWNER_ID = 'BANK';
const BANK_OWNER_NAME = '🏦 Банк Crownville';

// Olegka 2026-08-21: «делай мне уведомление сюда, если подаются кредиты».
// Шлём владельцу (<ADMIN_TG_ID>) сообщение при каждом кредитном событии:
// подана оферта на выдачу кредита, взят банковский или частный кредит.
const OWNER_ID = '<ADMIN_TG_ID>';
function notifyOwner(text) {
  const token = process.env.BOT_TOKEN || '';
  if (!token) return;
  try {
    void fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: Number(OWNER_ID), text, parse_mode: 'HTML' }),
    }).catch(() => {});
  } catch (_) { /* сеть/бот — игнор */ }
}
function fmtGold(n) { return Math.floor(Number(n) || 0).toLocaleString('ru-RU'); }
const RENTAL_KEY = 'artifactRentals';
const CREDITS_KEY = 'bankCredits';
const PRIVATE_KEY = '<REDACTED>';

// Банковская оценка залога (сколько голда банк даёт под предмет).
// legendary — Легендарный артефакт из склада героев (Olegka 2026-08-22): банк даёт 70000 голд.
export const COLLATERAL_VALUE = { relikt: 200_000_000, hydra: 100_000_000, legendary: 70_000 };
// ⚠️ ЭКСПЛОЙТ-ФИКС (Дрон/владелец 2026-09-02): раньше COLLATERAL_VALUE был ФИКС-суммой
// голда, выставленной при базовом курсе 10M голд/TON (Hydra 100M = 10 TON, Relikt 200M
// = 20 TON). Голд подорожал до ~1.11M голд/TON (в 9 раз), а фикс за курсом не пошёл —
// поэтому под Hydra выдавали 100M голд = ~90 TON, хотя NFT стоит ~10 TON: закладываешь,
// берёшь голд, кидаешь залог = 9x профит. Фикс: оценка залога = задуманная TON-стоимость
// × ТЕКУЩИЙ курс голда (как уже пегуются цены прокачек, gold-pricing.js), + LTV-дисконт,
// чтобы кинуть залог было невыгодно.
const COLLATERAL_TON = { relikt: 20, hydra: 10, legendary: 0.007 }; // задуманная стоимость NFT в TON (из базы 10M: 200M/10M, 100M/10M, 70k/10M)
const LOAN_LTV = (() => { const r = Number(process.env.CREDIT_LTV); return (Number.isFinite(r) && r > 0 && r <= 1) ? r : 0.7; })(); // даём в долг только LTV от оценки
// Текущая честная оценка залога в голде = TON-стоимость × актуальный курс голда.
function collateralValueGold(type) { return Math.max(0, Math.round((COLLATERAL_TON[type] || 0) * getGoldPerTon())); }
function collateralValuesSnapshot() { return { relikt: collateralValueGold('relikt'), hydra: collateralValueGold('hydra'), legendary: collateralValueGold('legendary'), ltv: LOAN_LTV }; }

function nowSec() { return Math.floor(Date.now() / 1000); }

function loadCredits() {
  let c = db.getSetting(CREDITS_KEY);
  if (!c || typeof c !== 'object' || !Array.isArray(c.loans)) c = { loans: [], seq: 0 };
  if (typeof c.seq !== 'number') c.seq = 0;
  return c;
}
function saveCredits(c) { db.setSetting(CREDITS_KEY, c); }

function loadPrivate() {
  let p = db.getSetting(PRIVATE_KEY);
  if (!p || typeof p !== 'object' || !Array.isArray(p.offers)) p = { offers: [], seq: 0 };
  if (typeof p.seq !== 'number') p.seq = 0;
  return p;
}
function savePrivate(p) { db.setSetting(PRIVATE_KEY, p); }

function loadRentals() {
  let r = db.getSetting(RENTAL_KEY);
  if (!r || typeof r !== 'object' || !Array.isArray(r.listings)) r = { listings: [], seq: 0 };
  if (typeof r.seq !== 'number') r.seq = 0;
  return r;
}
function saveRentals(r) {
  db.setSetting(RENTAL_KEY, r);
  // Держим оверлей аренды реликтов в синхроне: банк сдаёт заложенный реликт как
  // identity-NFT (reliktSlug/reliktKind) — арендатор получает реальные функции меча/щита.
  try { refreshReliktRentalOverlay(r.listings); } catch (_) { /* некритично */ }
}

function displayName(player, tid) {
  return (player && (player.username || player.name)) || `#${String(tid).slice(-4)}`;
}

function getGold(player) { return Math.floor(Number(player?.resources?.gold) || 0); }

function getTons(player) { return +(Number(player?.tons) || 0); }

// Сколько слотов залога открыто у игрока (1 бесплатный + купленные за TON), кламп 1..5.
function unlockedSlots(player) {
  const n = Math.floor(Number(player?.creditSlotsUnlocked) || 1);
  return Math.max(1, Math.min(MAX_COLLATERAL_SLOTS, n));
}

// ── Доступ в кредитный отдел (вход за TON) и покупка слотов залога ────────────

// Состояние доступа: оплачен ли вход, сколько слотов открыто, цены следующих слотов,
// сколько предметов уже в залоге (заняли слоты).
export function creditAccessState(player, tid) {
  const unlocked = unlockedSlots(player);
  return {
    entryTon: CREDIT_ENTRY_TON,
    entryPaid: !!player.creditEntryPaid,
    unlockedSlots: unlocked,
    maxSlots: MAX_COLLATERAL_SLOTS,
    slotPrices: SLOT_UNLOCK_TON,
    nextSlot: unlocked < MAX_COLLATERAL_SLOTS ? unlocked + 1 : null,
    nextSlotTon: unlocked < MAX_COLLATERAL_SLOTS ? SLOT_UNLOCK_TON[unlocked + 1] : null,
    pledgedCount: pledgedKeys(tid).size,
    tons: +getTons(player).toFixed(4),
  };
}

// Оплатить вход в кредитный отдел (0.1 TON, одноразово). Идемпотентно.
export function payCreditEntry(player, tid) {
  if (player.creditEntryPaid) return { ok: true, alreadyPaid: true, tons: +getTons(player).toFixed(4) };
  const tons = getTons(player);
  // Olegka 2026-09-20: компенсационным TON (lockedTons) вход в кредит не оплатить — только реальным.
  const _spendE = Math.max(0, +(((tons) - Math.max(0, Number(player?.lockedTons) || 0))).toFixed(4));
  if (_spendE < CREDIT_ENTRY_TON) return { error: `Не хватает GRAM: нужно ${CREDIT_ENTRY_TON} GRAM для входа в кредитный отдел (компенсационным нельзя)`, code: 'COMP_TON_NOT_ALLOWED', need: CREDIT_ENTRY_TON, have: +_spendE.toFixed(4) };
  const next = +(tons - CREDIT_ENTRY_TON).toFixed(4);
  db.updatePlayer(tid, { tons: next, creditEntryPaid: true });
  player.tons = next; player.creditEntryPaid = true;
  try { creditSystem({ tons: CREDIT_ENTRY_TON, source: 'credit_entry' }); } catch (_) { /* некритично */ }
  return { ok: true, tons: next };
}

// Открыть следующий слот залога за TON (0.2/0.3/0.4/0.5 за слоты 2..5). Навсегда.
export function unlockCreditSlot(player, tid) {
  const unlocked = unlockedSlots(player);
  if (unlocked >= MAX_COLLATERAL_SLOTS) return { error: 'Все 5 слотов залога уже открыты' };
  const slot = unlocked + 1;
  const price = SLOT_UNLOCK_TON[slot];
  if (!(price > 0)) return { error: 'Нет цены для этого слота' };
  const tons = getTons(player);
  // Olegka 2026-09-20: компенсационным TON (lockedTons) слот залога не открыть — только реальным.
  const _spendS = Math.max(0, +(((tons) - Math.max(0, Number(player?.lockedTons) || 0))).toFixed(4));
  if (_spendS < price) return { error: `Не хватает GRAM: нужно ${price} GRAM, чтобы открыть слот №${slot} (компенсационным нельзя)`, code: 'COMP_TON_NOT_ALLOWED', need: price, have: +_spendS.toFixed(4) };
  const next = +(tons - price).toFixed(4);
  db.updatePlayer(tid, { tons: next, creditSlotsUnlocked: slot });
  player.tons = next; player.creditSlotsUnlocked = slot;
  try { creditSystem({ tons: price, source: 'credit_slot_unlock' }); } catch (_) { /* некритично */ }
  return { ok: true, unlockedSlots: slot, tons: next };
}

// Общая проверка перед выдачей кредита: оплачен вход + хватает открытых слотов.
// Повторно: если уже занято 5 слотов залога — больше кредита взять нельзя.
function checkCreditCapacity(player, tid, wantItems) {
  if (!player.creditEntryPaid) return { error: `Сначала оплати вход в кредитный отдел (${CREDIT_ENTRY_TON} GRAM)` };
  const used = pledgedKeys(tid).size;
  if (used >= MAX_COLLATERAL_SLOTS) return { error: 'Выставлено 5 слотов залога — больше кредита взять нельзя, сначала погаси текущий' };
  const unlocked = unlockedSlots(player);
  if (used + wantItems > unlocked) {
    return { error: `Открыто слотов залога: ${unlocked}, занято: ${used}. Открой ещё слоты за GRAM или заложи меньше предметов.` };
  }
  return null;
}

// Изменить голд игрока (по telegram id) на delta, вернуть новое значение.
function addGold(tid, delta) {
  const p = db.getPlayer(tid);
  if (!p) return null;
  const pr = { ...(p.resources || {}) };
  pr.gold = Math.max(0, +(((pr.gold || 0) + delta)).toFixed(1));
  db.updatePlayer(tid, { resources: pr });
  return pr.gold;
}

// Выплатить кредитору-частнику проценты + (опционально) возвращённое тело.
// Банк удерживает 0.1% с ПРОЦЕНТНОЙ прибыли (тело не облагается) — уходит в казну SYSTEM.
// Возвращает удержанную комиссию (голд).
function payLenderInterest(lenderId, interest, principalReturn = 0) {
  const fee = Math.max(0, Math.round((interest || 0) * PRIVATE_INTEREST_BANK_FEE));
  const net = Math.max(0, (interest || 0) - fee) + Math.max(0, principalReturn || 0);
  if (net > 0) addGold(lenderId, net);
  if (fee > 0) { try { creditSystem({ gold: fee, source: 'credit_lender_fee' }); } catch (_) { /* некритично */ } }
  return fee;
}

// ── Залог: что игрок может заложить ────────────────────────────────────────

// Экземпляры HydraNFT в складе игрока (реальные инстансы), не сданные в аренду.
function hydraInstances(player) {
  return (player.artifactInventory || []).filter((a) => a && a.hydraNft && !a.rentedFrom && !a.pledged);
}

// Легендарные артефакты в складе игрока (реальные инстансы), не сданные в аренду и не
// заложенные. HydraNFT сюда НЕ попадает (обрабатывается отдельным типом). Призовые/
// нетрейдовые (Chill Flame и т.п.) закладывать нельзя.
function legendaryInstances(player) {
  return (player.artifactInventory || []).filter((a) => {
    if (!a || a.rentedFrom || a.pledged || a.hydraNft) return false;
    const art = ARTIFACT_CONFIG[a.kind];
    if (!art || art.rarity !== 'legendary') return false;
    if (isProtectedPrizeArtifact(a.kind)) return false;
    return true;
  });
}

// Владеет ли игрок NFTrelikt (identity-NFT по telegram id). Арендованный (взятый
// в аренду) реликт НЕ считается своим — заложить его нельзя (Олег 2026-08-21).
function ownsRelikt(tid) { return !!getNftReliktUrl(tid) && !isReliktRentedIn(tid); }

// Собрать множество уже заложенных предметов игрока (по всем активным кредитам).
// Активный = ещё не погашен ИЛИ погашен, но залог ещё не возвращён (returnDueAt в будущем).
function pledgedKeys(tid, excludeId = null) {
  const keys = new Set();
  const now = nowSec();
  const push = (loan) => {
    for (const it of (loan.collateral || [])) keys.add(`${it.artType}:${it.instanceId}`);
  };
  for (const l of loadCredits().loans) {
    if (String(l.borrowerId) !== String(tid)) continue;
    if (!l.returned && l.id !== excludeId) push(l);
  }
  for (const o of loadPrivate().offers) {
    if (!o.takenBy || String(o.takenBy) !== String(tid)) continue;
    if (!o.returned && o.id !== excludeId) push(o);
  }
  return keys;
}

// Список залоговых предметов, доступных игроку прямо сейчас.
export function availableCollateral(player, tid) {
  const pledged = pledgedKeys(tid);
  const out = [];
  if (ownsRelikt(tid) && !pledged.has('relikt:relikt') && !isReliktLocked(player)) {
    out.push({ artType: 'relikt', instanceId: 'relikt', name: 'NFT Relikt (меч)', img: getNftReliktUrl(tid), value: collateralValueGold('relikt') });
  }
  for (const h of hydraInstances(player)) {
    if (pledged.has(`hydra:${h.instanceId}`)) continue;
    out.push({ artType: 'hydra', instanceId: h.instanceId, name: 'HydraNFT' + (h.gradation ? ` · ${h.gradation}` : ''), img: '/assets/hydranft.jpg', value: collateralValueGold('hydra') });
  }
  for (const a of legendaryInstances(player)) {
    if (pledged.has(`legendary:${a.instanceId}`)) continue;
    const art = ARTIFACT_CONFIG[a.kind];
    out.push({ artType: 'legendary', instanceId: a.instanceId, name: (art?.name || 'Легендарный артефакт'), img: art?.icon || `/uploads/artifact_${a.kind}.png`, value: collateralValueGold('legendary') });
  }
  return out;
}

// Забрать залог из склада игрока в escrow (мутирует игрока через db).
// relikt синтетический — только помечаем флагом. hydra — реально вынимаем инстанс.
function seizeCollateral(player, tid, item) {
  if (item.artType === 'relikt') {
    // Запоминаем slug/тип реликта владельца — их получит арендатор банка (реальные
    // функции меча/щита через оверлей аренды, а не фейковая HydraNFT).
    const grant = getReliktRentalGrant(tid, [player.username, player.basiliskLinkUsername]);
    // Реликт «надет»? снимаем с героя и блокируем функции залоговым флагом.
    // Запоминаем слот, чтобы вернуть реликт на того же героя при выкупе залога
    // (иначе меч «сам выпадает» — жалоба @MuLangB 2026-08-22).
    if (player.reliktEquippedHero) player.reliktEquippedHeroPrev = player.reliktEquippedHero;
    if (player.reliktEquippedHero) player.reliktEquippedHero = null;
    player.reliktPledged = true;
    db.updatePlayer(tid, { reliktPledged: true, reliktEquippedHeroPrev: player.reliktEquippedHeroPrev || null, reliktEquippedHero: null });
    return { artType: 'relikt', instanceId: 'relikt', name: item.name, img: item.img, value: item.value, synthetic: true, instance: null, reliktSlug: grant?.slug || null, reliktKind: grant?.kind || null };
  }
  // hydra / legendary — вынуть реальный инстанс из инвентаря (и с героя)
  const inst = (player.artifactInventory || []).find((a) => String(a.instanceId) === String(item.instanceId));
  if (!inst) return null;
  // снять с любого героя
  for (const [hid, hero] of Object.entries(player.heroes || {})) {
    for (const [slot, art] of Object.entries(hero.artifacts || {})) {
      if (art && String(art.instanceId) === String(item.instanceId)) delete player.heroes[hid].artifacts[slot];
    }
  }
  player.artifactInventory = player.artifactInventory.filter((a) => String(a.instanceId) !== String(item.instanceId));
  db.updatePlayer(tid, { artifactInventory: player.artifactInventory, heroes: player.heroes });
  return { artType: item.artType, instanceId: String(item.instanceId), name: item.name, img: item.img, value: item.value, synthetic: false, instance: { ...inst } };
}

// Вернуть залог владельцу (после окончания срока возврата).
function restoreCollateral(loan) {
  const owner = db.getPlayer(loan.borrowerId);
  if (!owner) return;
  const updates = {};
  let stillReliktElsewhere = false;
  // если у игрока есть ДРУГОЙ активный реликт-залог — флаг не снимаем
  // 08.10.2026: сам возвращаемый кредит исключаем — он ещё в списке (returned=false), из-за чего
  // флаг reliktPledged не снимался НИКОГДА и меч/щит оставался заблокирован после погашения (@vitaliy_kozl).
  const pledgedNow = pledgedKeys(loan.borrowerId, loan.id);
  for (const it of (loan.collateral || [])) {
    if (it.artType === 'relikt') {
      // снимем флаг, если это последний реликт-залог
      if (!pledgedNow.has('relikt:relikt')) { updates.reliktPledged = false; }
      else stillReliktElsewhere = true;
    } else if (it.instance) {
      if (!Array.isArray(owner.artifactInventory)) owner.artifactInventory = [];
      const clean = { ...it.instance };
      delete clean.pledged; delete clean.rentedFrom; delete clean.rentedUntil; delete clean.rentalListingId;
      owner.artifactInventory.push(clean);
      updates.artifactInventory = owner.artifactInventory;
    }
  }
  if (!stillReliktElsewhere && updates.reliktPledged === undefined && (loan.collateral || []).some(i => i.artType === 'relikt')) {
    updates.reliktPledged = false;
  }
  // Реликт разблокирован (залог выкуплен) — возвращаем его на того же героя,
  // где он был надет до залога (иначе меч «сам выпадает» из слота).
  if (updates.reliktPledged === false) {
    updates.reliktEquippedHero = reliktRestoreHeroId(owner);
    updates.reliktEquippedHeroPrev = null;
  }
  if (Object.keys(updates).length) db.updatePlayer(loan.borrowerId, updates);
}

// Убрать все банковские арендные лоты, привязанные к кредиту (свободные — сразу,
// арендованные истекут сами).
function dropBankRentalListings(loanId) {
  const r = loadRentals();
  const before = r.listings.length;
  r.listings = r.listings.filter((l) => !(l.creditLoanId === loanId && !l.rentedBy));
  if (r.listings.length !== before) saveRentals(r);
}

// Выставить залог в аренду от имени банка по 0.99 TON/сут (ниже рыночного минимума).
function listCollateralForBankRent(loan) {
  const r = loadRentals();
  for (const it of (loan.collateral || [])) {
    r.seq += 1;
    if (it.artType === 'relikt') {
      // Реликт — identity-NFT: физического инстанса нет. Несём реальные reliktSlug/
      // reliktKind, чтобы оверлей аренды выдал арендатору настоящие функции меча/щита
      // (см. refreshReliktRentalOverlay). Владелец-заёмщик заблокирован (reliktPledged).
      r.listings.push({
        id: `rent_bank_${loan.id}_${r.seq}`,
        ownerId: BANK_OWNER_ID, ownerName: BANK_OWNER_NAME,
        artType: 'relikt', instanceId: 'relikt', name: it.name, img: it.img || null,
        priceTon: BANK_RENT_TON_PER_DAY, days: 1,
        createdAt: nowSec(), rentedBy: null, rentedByName: null, rentedUntil: null,
        instance: null, synthetic: true, reliktSlug: it.reliktSlug || null, reliktKind: it.reliktKind || null,
        creditLoanId: loan.id, bankListing: true,
      });
    } else {
      // hydra — сдаём display-копию инстанса (реальный залог держит кредит в escrow).
      r.listings.push({
        id: `rent_bank_${loan.id}_${r.seq}`,
        ownerId: BANK_OWNER_ID, ownerName: BANK_OWNER_NAME,
        artType: it.artType, instanceId: String(it.instanceId), name: it.name, img: it.img || null,
        priceTon: BANK_RENT_TON_PER_DAY, days: 1,
        createdAt: nowSec(), rentedBy: null, rentedByName: null, rentedUntil: null,
        instance: it.instance ? { ...it.instance } : null, synthetic: true,
        creditLoanId: loan.id, bankListing: true,
      });
    }
  }
  saveRentals(r);
}

// Просрочка кредита банка: залог остаётся во владении банка навсегда.
// hydra-инстанс уже в escrow и сдан в аренду от имени банка — оставляем лоты как есть
// (банк владеет и продолжает сдавать). relikt (identity) остаётся заблокированным у
// заёмщика (reliktPledged=true) — фактически принадлежит банку. Кредит просто закрываем.
function forfeitBankCollateral(loan) {
  loan.forfeited = true;
  // Ничего не возвращаем и НЕ снимаем банковские арендные лоты — залог теперь банка.
}

// Просрочка частного кредита: залог переходит во владение кредитора.
// Реальные hydra-инстансы кладём в инвентарь кредитора; relikt (identity) нельзя
// передать — освобождаем флаг у заёмщика (реликт остаётся у владельца).
function forfeitPrivateCollateral(offer) {
  const lender = db.getPlayer(offer.lenderId);
  if (lender) {
    const updates = {};
    for (const it of (offer.collateral || [])) {
      if (it.artType !== 'relikt' && it.instance) {
        if (!Array.isArray(lender.artifactInventory)) lender.artifactInventory = [];
        const clean = { ...it.instance };
        delete clean.pledged; delete clean.rentedFrom; delete clean.rentedUntil; delete clean.rentalListingId;
        lender.artifactInventory.push(clean);
        updates.artifactInventory = lender.artifactInventory;
      }
    }
    if (Object.keys(updates).length) db.updatePlayer(offer.lenderId, updates);
  }
  if ((offer.collateral || []).some((i) => i.artType === 'relikt')) {
    const borrower = db.getPlayer(offer.takenBy);
    if (borrower) db.updatePlayer(offer.takenBy, { reliktPledged: false });
  }
  offer.returned = true;
}

// Ленивая обработка: вернуть погашенные залоги (истёк 25ч возврата) и изъять
// просроченные (не погашены в срок → переходят во владение банка/кредитора).
function processReturns(now) {
  const c = loadCredits();
  let changed = false;
  const remain = [];
  for (const l of c.loans) {
    if (l.repaidAt && l.returnDueAt && l.returnDueAt <= now && !l.returned) {
      restoreCollateral(l);
      dropBankRentalListings(l.id);
      changed = true;
      continue; // кредит закрыт полностью
    }
    if (!l.repaidAt && l.dueAt && now > l.dueAt) {
      forfeitBankCollateral(l); // просрочка → залог остаётся банку, кредит закрываем
      changed = true;
      continue;
    }
    remain.push(l);
  }
  if (changed) { c.loans = remain; saveCredits(c); }

  const p = loadPrivate();
  let pchanged = false;
  const premain = [];
  for (const o of p.offers) {
    if (o.repaidAt && o.returnDueAt && o.returnDueAt <= now && !o.returned) {
      restoreCollateral(o);
      pchanged = true;
      continue;
    }
    if (o.takenBy && !o.repaidAt && o.dueAt && now > o.dueAt) {
      forfeitPrivateCollateral(o); // просрочка → залог переходит кредитору
      pchanged = true;
      continue;
    }
    premain.push(o);
  }
  if (pchanged) { p.offers = premain; savePrivate(p); }
}

// Долг по кредиту на текущий момент = тело + проценты за прошедшее время.
function debtNow(loan, now) {
  const days = Math.max(0, (now - loan.openedAt) / 86400);
  const interest = Math.round(loan.principal * loan.ratePerDay * days);
  return { principal: loan.principal, interest, total: loan.principal + interest, days };
}

// ── БАНКОВСКИЙ КРЕДИТ ───────────────────────────────────────────────────────

export function bankCreditState(player, tid) {
  const now = nowSec();
  processReturns(now);
  const c = loadCredits();
  const mine = c.loans
    .filter((l) => String(l.borrowerId) === String(tid))
    .map((l) => {
      const d = debtNow(l, now);
      return {
        id: l.id, collateral: l.collateral.map((i) => ({ artType: i.artType, name: i.name, img: i.img, value: i.value })),
        principal: l.principal, ratePerDay: l.ratePerDay, openedAt: l.openedAt, termDays: l.termDays || BANK_CREDIT_TERM_DAYS,
        debtTotal: d.total, debtInterest: d.interest,
        autoRepay: !!l.autoRepay, autoRepayPct: PARTIAL_REPAY_PCTS.includes(l.autoRepayPct) ? l.autoRepayPct : 0.01,
        dueAt: l.dueAt || null, overdue: !l.repaidAt && !!l.dueAt && now > l.dueAt,
        repaidAt: l.repaidAt || null, returnDueAt: l.returnDueAt || null,
      };
    });
  const access = creditAccessState(player, tid);
  return {
    rate: BANK_RATE_PER_DAY,
    termDays: BANK_CREDIT_TERM_DAYS,
    termOptions: BANK_CREDIT_TERM_OPTIONS,
    maxSlots: MAX_COLLATERAL_SLOTS,
    returnWindowHours: Math.round(RETURN_WINDOW_SEC / 3600),
    values: collateralValuesSnapshot(),
    available: availableCollateral(player, tid),
    loans: mine,
    access,
    // Сколько предметов игрок может заложить прямо сейчас (открытые минус занятые слоты).
    takeCapacity: Math.max(0, access.unlockedSlots - access.pledgedCount),
    aferta: AFERTA,
  };
}

export function takeBankCredit(player, tid, items, termDays) {
  if (!Array.isArray(items) || items.length < 1) return { error: 'Заложи минимум 1 предмет' };
  // Срок кредита выбирает заёмщик: только из разрешённого списка, по умолчанию 1 месяц
  const allowedTerms = BANK_CREDIT_TERM_OPTIONS.map((o) => o.days);
  const term = allowedTerms.includes(Number(termDays)) ? Number(termDays) : BANK_CREDIT_TERM_DAYS;
  if (items.length > MAX_COLLATERAL_SLOTS) return { error: `Максимум ${MAX_COLLATERAL_SLOTS} предметов в залог` };
  const cap = checkCreditCapacity(player, tid, items.length);
  if (cap) return cap;
  const avail = availableCollateral(player, tid);
  const chosen = [];
  const seen = new Set();
  for (const it of items) {
    const key = `${it.artType}:${it.instanceId}`;
    if (seen.has(key)) return { error: 'Один предмет нельзя заложить дважды' };
    seen.add(key);
    const match = avail.find((a) => a.artType === it.artType && String(a.instanceId) === String(it.instanceId));
    if (!match) return { error: 'Предмет недоступен для залога' };
    chosen.push(match);
  }
  const collateralWorth = chosen.reduce((s, i) => s + (i.value || 0), 0);
  const principal = Math.floor(collateralWorth * LOAN_LTV); // LTV-дисконт: даём меньше оценки, чтобы кинуть залог было невыгодно
  if (principal <= 0) return { error: 'Нулевая оценка залога' };

  // Забираем залоги в escrow
  const collateral = [];
  for (const it of chosen) {
    const seized = seizeCollateral(player, tid, it);
    if (!seized) return { error: 'Не удалось изъять залог' };
    collateral.push(seized);
  }

  const now = nowSec();
  const c = loadCredits();
  c.seq += 1;
  const loan = {
    id: `credit_${now}_${c.seq}`,
    borrowerId: String(tid), borrowerName: displayName(player, tid),
    collateral, principal, ratePerDay: BANK_RATE_PER_DAY, termDays: term,
    openedAt: now, dueAt: now + term * 86400,
    repaidAt: null, returnDueAt: null, returned: false,
    autoRepay: false, autoRepayPct: 0.01,
  };
  c.loans.push(loan);
  saveCredits(c);

  // Выдаём голд заёмщику
  addGold(tid, principal);
  // Банк сразу выставляет залог в аренду по 0.99/сут
  listCollateralForBankRent(loan);

  const collNames = collateral.map((i) => i.name).join(', ');
  notifyOwner(`🏦 <b>Взят кредит банка</b>\n\n👤 ${loan.borrowerName} (<code>${tid}</code>)\n💰 Сумма: ${fmtGold(principal)} голд\n📈 Ставка: ${(BANK_RATE_PER_DAY * 100).toFixed(1)}%/день\n🗓 Срок: ${term} дн.\n🔒 Залог: ${collNames}`);
  return { ok: true, loanId: loan.id, principal, termDays: term };
}

export function repayBankCredit(player, tid, loanId) {
  const now = nowSec();
  const c = loadCredits();
  const loan = c.loans.find((l) => l.id === loanId && String(l.borrowerId) === String(tid));
  if (!loan) return { error: 'Кредит не найден' };
  if (loan.repaidAt) return { error: 'Кредит уже погашен, идёт возврат залога' };
  if (loan.dueAt && now > loan.dueAt) { processReturns(now); return { error: 'Кредит просрочен — залог перешёл во владение банка' }; }
  const d = debtNow(loan, now);
  const gold = getGold(player);
  if (gold < d.total) return { error: `Не хватает голда: нужно ${d.total.toLocaleString('ru-RU')}, у тебя ${gold.toLocaleString('ru-RU')}` };

  addGold(tid, -d.total);
  loan.repaidAt = now;
  loan.returnDueAt = now + RETURN_WINDOW_SEC; // банк вернёт залог в течение 25 часов
  saveCredits(c);
  // Свободные банковские лоты снимаем сразу; арендованные истекут и вернутся к сроку.
  dropBankRentalListings(loan.id);
  return { ok: true, paid: d.total, returnDueAt: loan.returnDueAt };
}

// Частичное/авто-погашение: списать все накопленные проценты + выбранную долю
// тела кредита (1% / 5% / 10%). Проценты гасятся полностью, тело уменьшается на
// pct, а начисление стартует заново от остатка тела. Если тело закрыто целиком —
// кредит закрывается и запускается возврат залога (как при полном погашении).
export const PARTIAL_REPAY_PCTS = [0.01, 0.05, 0.10];

export function partialRepayBankCredit(player, tid, loanId, pct) {
  const p = +Number(pct).toFixed(4);
  if (!PARTIAL_REPAY_PCTS.includes(p)) return { error: 'Выбери 1%, 5% или 10% тела кредита' };
  const now = nowSec();
  const c = loadCredits();
  const loan = c.loans.find((l) => l.id === loanId && String(l.borrowerId) === String(tid));
  if (!loan) return { error: 'Кредит не найден' };
  if (loan.repaidAt) return { error: 'Кредит уже погашен, идёт возврат залога' };
  if (loan.dueAt && now > loan.dueAt) { processReturns(now); return { error: 'Кредит просрочен — залог перешёл во владение банка' }; }

  const d = debtNow(loan, now);
  const principalCut = Math.min(loan.principal, Math.round(loan.principal * p));
  const total = d.interest + principalCut;
  if (total <= 0) return { error: 'Пока нечего гасить' };
  const gold = getGold(player);
  if (gold < total) return { error: `Не хватает голда: нужно ${total.toLocaleString('ru-RU')}, у тебя ${gold.toLocaleString('ru-RU')}` };

  addGold(tid, -total);
  loan.principal = Math.max(0, loan.principal - principalCut);
  loan.openedAt = now; // проценты списаны — начисление стартует заново от остатка тела
  const closed = loan.principal <= 0;
  if (closed) {
    loan.repaidAt = now;
    loan.returnDueAt = now + RETURN_WINDOW_SEC; // банк вернёт залог в течение 25 часов
    dropBankRentalListings(loan.id);
  }
  saveCredits(c);
  return { ok: true, paid: total, interestPaid: d.interest, principalPaid: principalCut, principalLeft: loan.principal, closed };
}

// Включить/выключить авто-погашение по кредиту и выбрать долю тела (1/5/10%).
// При включённом авто раз в сутки списываются все проценты + выбранная доля тела,
// пока у заёмщика хватает голда (см. tickCreditAutoRepay).
export function setBankCreditAutoRepay(player, tid, loanId, enabled, pct) {
  const c = loadCredits();
  const loan = c.loans.find((l) => l.id === loanId && String(l.borrowerId) === String(tid));
  if (!loan) return { error: 'Кредит не найден' };
  if (loan.repaidAt) return { error: 'Кредит уже погашен, идёт возврат залога' };
  if (pct != null) {
    const p = +Number(pct).toFixed(4);
    if (!PARTIAL_REPAY_PCTS.includes(p)) return { error: 'Выбери 1%, 5% или 10% тела кредита' };
    loan.autoRepayPct = p;
  }
  if (!PARTIAL_REPAY_PCTS.includes(loan.autoRepayPct)) loan.autoRepayPct = 0.01;
  loan.autoRepay = !!enabled;
  saveCredits(c);
  return { ok: true, autoRepay: loan.autoRepay, autoRepayPct: loan.autoRepayPct };
}

// Раз в сутки списывать проценты + выбранную долю тела у кредитов с авто-погашением.
// Триггер по openedAt (тот же якорь начисления, который сбрасывается при каждом
// частичном погашении). Не хватает голда — просто ждём следующего тика.
export function tickCreditAutoRepay() {
  const now = nowSec();
  processReturns(now); // сначала вернуть погашенные и изъять просроченные залоги
  const c = loadCredits();
  let changed = false;
  for (const loan of c.loans) {
    if (!loan.autoRepay || loan.repaidAt) continue;
    if (loan.dueAt && now > loan.dueAt) continue; // просрочен — обработает processReturns
    if (now - loan.openedAt < 86400) continue; // раз в сутки
    const pct = PARTIAL_REPAY_PCTS.includes(loan.autoRepayPct) ? loan.autoRepayPct : 0.01;
    const d = debtNow(loan, now);
    const principalCut = Math.min(loan.principal, Math.round(loan.principal * pct));
    const total = d.interest + principalCut;
    if (total <= 0) continue;
    const borrower = db.getPlayer(loan.borrowerId);
    if (!borrower) continue;
    if (getGold(borrower) < total) continue; // не хватает голда — попробуем в следующий тик
    addGold(loan.borrowerId, -total);
    loan.principal = Math.max(0, loan.principal - principalCut);
    loan.openedAt = now; // проценты списаны — начисление стартует заново от остатка тела
    if (loan.principal <= 0) {
      loan.repaidAt = now;
      loan.returnDueAt = now + RETURN_WINDOW_SEC;
      dropBankRentalListings(loan.id);
      loan.autoRepay = false;
    }
    changed = true;
    console.log(`[credit] авто-погашение ${loan.borrowerId}: проценты ${d.interest} + тело ${principalCut} (остаток ${loan.principal})`);
  }
  if (changed) saveCredits(c);

  // Частные кредиты с включённым авто-погашением — та же логика (проценты + доля тела
  // раз в сутки), кредитор получает нетто за вычетом 0.1% банка с процентов.
  const p = loadPrivate();
  let pchanged = false;
  for (const offer of p.offers) {
    if (!offer.takenBy || !offer.autoRepay || offer.repaidAt) continue;
    if (offer.dueAt && now > offer.dueAt) continue; // просрочен — обработает processReturns
    if (now - offer.takenAt < 86400) continue; // раз в сутки
    const pct = PARTIAL_REPAY_PCTS.includes(offer.autoRepayPct) ? offer.autoRepayPct : 0.01;
    const d = debtNow({ principal: offer.amount, ratePerDay: offer.ratePerDay, openedAt: offer.takenAt }, now);
    const principalCut = Math.min(offer.amount, Math.round(offer.amount * pct));
    const total = d.interest + principalCut;
    if (total <= 0) continue;
    const borrower = db.getPlayer(offer.takenBy);
    if (!borrower) continue;
    if (getGold(borrower) < total) continue; // не хватает голда — попробуем в следующий тик
    addGold(offer.takenBy, -total);
    payLenderInterest(offer.lenderId, d.interest, principalCut);
    offer.amount = Math.max(0, offer.amount - principalCut);
    offer.takenAt = now; // проценты списаны — начисление стартует заново от остатка тела
    if (offer.amount <= 0) {
      offer.repaidAt = now;
      offer.returnDueAt = now;
      restoreCollateral({ borrowerId: offer.takenBy, collateral: offer.collateral });
      offer.returned = true;
      offer.autoRepay = false;
      p.offers = p.offers.filter((o) => o.id !== offer.id);
    }
    pchanged = true;
    console.log(`[credit] авто-погашение частного ${offer.takenBy}: проценты ${d.interest} + тело ${principalCut} (остаток ${offer.amount})`);
  }
  if (pchanged) savePrivate(p);
}

// ── ЧАСТНЫЙ КРЕДИТ (оферты кредиторов) ──────────────────────────────────────

export function privateCreditState(player, tid) {
  const now = nowSec();
  processReturns(now);
  const p = loadPrivate();
  const publicOffer = (o) => {
    const base = {
      id: o.id, lenderName: o.lenderName, collType: o.collType,
      amount: o.amount, ratePerDay: o.ratePerDay, termDays: o.termDays,
      takenBy: o.takenBy || null, takenByName: o.takenByName || null,
    };
    if (o.takenBy) {
      const d = debtNow({ principal: o.amount, ratePerDay: o.ratePerDay, openedAt: o.takenAt }, now);
      base.debtTotal = d.total; base.debtInterest = d.interest;
      base.dueAt = o.dueAt; base.repaidAt = o.repaidAt || null; base.returnDueAt = o.returnDueAt || null;
      base.collateral = (o.collateral || []).map((i) => ({ artType: i.artType, name: i.name, img: i.img }));
      base.overdue = !o.repaidAt && o.dueAt && now > o.dueAt;
      base.autoRepay = !!o.autoRepay;
      base.autoRepayPct = PARTIAL_REPAY_PCTS.includes(o.autoRepayPct) ? o.autoRepayPct : 0.01;
    }
    return base;
  };
  const access = creditAccessState(player, tid);
  return {
    minRate: PRIVATE_MIN_RATE,
    minAmount: PRIVATE_MIN_AMOUNT,
    access,
    takeCapacity: Math.max(0, access.unlockedSlots - access.pledgedCount),
    available: availableCollateral(player, tid),
    // Свободные оферты других кредиторов (можно взять)
    market: p.offers.filter((o) => !o.takenBy && String(o.lenderId) !== String(tid)).map(publicOffer),
    // Мои оферты как кредитора
    myOffers: p.offers.filter((o) => String(o.lenderId) === String(tid)).map(publicOffer),
    // Кредиты, которые я взял (как заёмщик)
    myLoans: p.offers.filter((o) => String(o.takenBy) === String(tid)).map(publicOffer),
    aferta: AFERTA,
  };
}

export function postPrivateOffer(player, tid, { collType, amount, ratePerDay, termDays }) {
  const amt = Math.floor(Number(amount));
  const rate = Number(ratePerDay);
  const days = Math.floor(Number(termDays));
  if (!['relikt', 'hydra', 'legendary', 'any'].includes(collType)) return { error: 'Выбери тип залога' };
  if (!(amt > 0)) return { error: 'Укажи сумму голда' };
  if (!(amt >= PRIVATE_MIN_AMOUNT)) return { error: `Минимум для кредита — ${PRIVATE_MIN_AMOUNT.toLocaleString('ru-RU')} голды` };
  if (!(rate >= PRIVATE_MIN_RATE)) return { error: `Ставка не меньше ${(PRIVATE_MIN_RATE * 100).toFixed(1)}% в день` };
  if (!(days >= 1)) return { error: 'Укажи срок в днях' };
  if (getGold(player) < amt) return { error: 'Не хватает голда, чтобы выдать кредит' };

  // Замораживаем голд кредитора
  addGold(tid, -amt);
  const now = nowSec();
  const p = loadPrivate();
  p.seq += 1;
  const offer = {
    id: `priv_${now}_${p.seq}`,
    lenderId: String(tid), lenderName: displayName(player, tid),
    collType, amount: amt, ratePerDay: +rate.toFixed(4), termDays: days,
    createdAt: now, takenBy: null, takenByName: null, takenAt: null,
    collateral: null, dueAt: null, repaidAt: null, returnDueAt: null, returned: false,
    autoRepay: false, autoRepayPct: 0.01,
  };
  p.offers.push(offer);
  savePrivate(p);
  // ПРОД: тест-боты кредитов отключены (задача Олега 2026-08-21). Оферта висит, пока
  // её не возьмёт реальный игрок-заёмщик.
  const collLabel = collType === 'relikt' ? 'NFT Relikt' : collType === 'hydra' ? 'HydraNFT' : collType === 'legendary' ? 'Легендарный артефакт' : 'любой NFT';
  notifyOwner(`📢 <b>Новая оферта на кредит</b>\n\n👤 ${offer.lenderName} (<code>${tid}</code>)\n💰 Сумма: ${fmtGold(amt)} голд\n📈 Ставка: ${(offer.ratePerDay * 100).toFixed(1)}%/день\n🗓 Срок: ${days} дн.\n🔒 Залог: ${collLabel}`);
  return { ok: true, offerId: offer.id };
}

export function cancelPrivateOffer(player, tid, offerId) {
  const p = loadPrivate();
  const offer = p.offers.find((o) => o.id === offerId);
  if (!offer) return { error: 'Оферта не найдена' };
  if (String(offer.lenderId) !== String(tid)) return { error: 'Это не твоя оферта' };
  if (offer.takenBy) return { error: 'Кредит уже выдан, снять нельзя' };
  addGold(tid, offer.amount); // разморозить голд
  p.offers = p.offers.filter((o) => o.id !== offerId);
  savePrivate(p);
  return { ok: true };
}

export function takePrivateCredit(player, tid, offerId, items) {
  const p = loadPrivate();
  const offer = p.offers.find((o) => o.id === offerId);
  if (!offer) return { error: 'Оферта не найдена' };
  if (offer.takenBy) return { error: 'Кредит уже кто-то взял' };
  if (String(offer.lenderId) === String(tid)) return { error: 'Нельзя брать кредит у самого себя' };
  if (!Array.isArray(items) || items.length < 1) return { error: 'Заложи минимум 1 предмет' };
  if (items.length > MAX_COLLATERAL_SLOTS) return { error: `Максимум ${MAX_COLLATERAL_SLOTS} предметов` };
  const cap = checkCreditCapacity(player, tid, items.length);
  if (cap) return cap;

  const avail = availableCollateral(player, tid);
  const chosen = [];
  const seen = new Set();
  for (const it of items) {
    const key = `${it.artType}:${it.instanceId}`;
    if (seen.has(key)) return { error: 'Один предмет нельзя заложить дважды' };
    seen.add(key);
    if (offer.collType !== 'any' && it.artType !== offer.collType) {
      const need = offer.collType === 'relikt' ? 'NFT Relikt' : offer.collType === 'hydra' ? 'HydraNFT' : 'Легендарный артефакт';
      return { error: `Этот кредитор берёт в залог только ${need}` };
    }
    const match = avail.find((a) => a.artType === it.artType && String(a.instanceId) === String(it.instanceId));
    if (!match) return { error: 'Предмет недоступен для залога' };
    chosen.push(match);
  }

  // Изымаем залог у заёмщика (уходит к кредитору в escrow)
  const collateral = [];
  for (const it of chosen) {
    const seized = seizeCollateral(player, tid, it);
    if (!seized) return { error: 'Не удалось изъять залог' };
    collateral.push(seized);
  }

  const now = nowSec();
  offer.takenBy = String(tid);
  offer.takenByName = displayName(player, tid);
  offer.takenAt = now;
  offer.collateral = collateral;
  offer.dueAt = now + offer.termDays * 86400;
  savePrivate(p);

  // Голд кредитора (замороженный при оферте) выдаём заёмщику
  addGold(tid, offer.amount);
  const collNames2 = collateral.map((i) => i.name).join(', ');
  notifyOwner(`🤝 <b>Взят частный кредит</b>\n\n👤 Заёмщик: ${offer.takenByName} (<code>${tid}</code>)\n🏦 Кредитор: ${offer.lenderName} (<code>${offer.lenderId}</code>)\n💰 Сумма: ${fmtGold(offer.amount)} голд\n📈 Ставка: ${(offer.ratePerDay * 100).toFixed(1)}%/день\n🗓 Срок: ${offer.termDays} дн.\n🔒 Залог: ${collNames2}`);
  return { ok: true, amount: offer.amount };
}

export function repayPrivateCredit(player, tid, offerId) {
  const now = nowSec();
  const p = loadPrivate();
  const offer = p.offers.find((o) => o.id === offerId && String(o.takenBy) === String(tid));
  if (!offer) return { error: 'Кредит не найден' };
  if (offer.repaidAt) return { error: 'Кредит уже погашен' };
  if (offer.dueAt && now > offer.dueAt) { processReturns(now); return { error: 'Кредит просрочен — залог перешёл кредитору' }; }
  const d = debtNow({ principal: offer.amount, ratePerDay: offer.ratePerDay, openedAt: offer.takenAt }, now);
  const gold = getGold(player);
  if (gold < d.total) return { error: `Не хватает голда: нужно ${d.total.toLocaleString('ru-RU')}, у тебя ${gold.toLocaleString('ru-RU')}` };

  addGold(tid, -d.total);          // заёмщик платит тело + проценты
  // кредитор получает тело + проценты за вычетом 0.1% банка с процентов
  const fee = payLenderInterest(offer.lenderId, d.interest, offer.amount);
  offer.repaidAt = now;
  offer.returnDueAt = now; // частник возвращает залог сразу (нет 25-часовой аренды банка)
  savePrivate(p);
  // Вернуть залог заёмщику сразу
  restoreCollateral({ borrowerId: tid, collateral: offer.collateral });
  offer.returned = true;
  // удаляем закрытую оферту
  p.offers = p.offers.filter((o) => o.id !== offerId);
  savePrivate(p);
  return { ok: true, paid: d.total, bankFee: fee };
}

// Частичное погашение частного кредита: все проценты + выбранная доля тела (1/5/10%).
// Кредитор получает нетто (банк удерживает 0.1% с процентов), начисление стартует заново
// от остатка тела. Тело закрыто целиком → залог сразу возвращается заёмщику.
export function partialRepayPrivateCredit(player, tid, offerId, pct) {
  const p = +Number(pct).toFixed(4);
  if (!PARTIAL_REPAY_PCTS.includes(p)) return { error: 'Выбери 1%, 5% или 10% тела кредита' };
  const now = nowSec();
  const store = loadPrivate();
  const offer = store.offers.find((o) => o.id === offerId && String(o.takenBy) === String(tid));
  if (!offer) return { error: 'Кредит не найден' };
  if (offer.repaidAt) return { error: 'Кредит уже погашен' };
  if (offer.dueAt && now > offer.dueAt) { processReturns(now); return { error: 'Кредит просрочен — залог перешёл кредитору' }; }

  const d = debtNow({ principal: offer.amount, ratePerDay: offer.ratePerDay, openedAt: offer.takenAt }, now);
  const principalCut = Math.min(offer.amount, Math.round(offer.amount * p));
  const total = d.interest + principalCut;
  if (total <= 0) return { error: 'Пока нечего гасить' };
  const gold = getGold(player);
  if (gold < total) return { error: `Не хватает голда: нужно ${total.toLocaleString('ru-RU')}, у тебя ${gold.toLocaleString('ru-RU')}` };

  addGold(tid, -total);
  const fee = payLenderInterest(offer.lenderId, d.interest, principalCut);
  offer.amount = Math.max(0, offer.amount - principalCut);
  offer.takenAt = now; // проценты списаны — начисление стартует заново от остатка тела
  const closed = offer.amount <= 0;
  if (closed) {
    offer.repaidAt = now;
    offer.returnDueAt = now;
    restoreCollateral({ borrowerId: offer.takenBy, collateral: offer.collateral });
    offer.returned = true;
    store.offers = store.offers.filter((o) => o.id !== offer.id);
  }
  savePrivate(store);
  return { ok: true, paid: total, interestPaid: d.interest, principalPaid: principalCut, principalLeft: offer.amount, bankFee: fee, closed };
}

// Вкл/выкл авто-погашение частного кредита + выбор доли тела (1/5/10%). Раз в сутки
// tickCreditAutoRepay спишет проценты + долю тела, пока у заёмщика хватает голда.
export function setPrivateCreditAutoRepay(player, tid, offerId, enabled, pct) {
  const store = loadPrivate();
  const offer = store.offers.find((o) => o.id === offerId && String(o.takenBy) === String(tid));
  if (!offer) return { error: 'Кредит не найден' };
  if (offer.repaidAt) return { error: 'Кредит уже погашен' };
  if (pct != null) {
    const p = +Number(pct).toFixed(4);
    if (!PARTIAL_REPAY_PCTS.includes(p)) return { error: 'Выбери 1%, 5% или 10% тела кредита' };
    offer.autoRepayPct = p;
  }
  if (!PARTIAL_REPAY_PCTS.includes(offer.autoRepayPct)) offer.autoRepayPct = 0.01;
  offer.autoRepay = !!enabled;
  savePrivate(store);
  return { ok: true, autoRepay: offer.autoRepay, autoRepayPct: offer.autoRepayPct };
}

// Кредитор забирает просроченный залог себе (заёмщик не вернул в срок).
export function claimPrivateCollateral(player, tid, offerId) {
  const now = nowSec();
  const p = loadPrivate();
  const offer = p.offers.find((o) => o.id === offerId && String(o.lenderId) === String(tid));
  if (!offer) return { error: 'Оферта не найдена' };
  if (!offer.takenBy) return { error: 'Кредит ещё не выдан' };
  if (offer.repaidAt) return { error: 'Кредит погашен' };
  if (!offer.dueAt || now <= offer.dueAt) return { error: 'Срок ещё не вышел' };

  forfeitPrivateCollateral(offer); // hydra → кредитору, relikt освобождаем у заёмщика
  p.offers = p.offers.filter((o) => o.id !== offerId);
  savePrivate(p);
  return { ok: true };
}
