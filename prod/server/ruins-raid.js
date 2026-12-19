// ── Ивент «Полная Анигиляция» (бывш. «Руины после зимы», Олег 2026-08-24/25) ──
// После конца зимы часть королевств опустела (resolveWinterAbandonedEmpty →
// winterAbandoned): без жителей, без жизни, но постройки (ратуша) остались на
// высоком грейде. Олег 2026-08-25: «Ивент для новичков превращается в Ивент для
// ВСЕХ» — новички не справлялись с огромным числом брошенных крепостей, поэтому
// доступ к этим несметным богатствам открыт ВСЕМ лигам (с армией ≥100). У
// вымерших замков нет куполов — минигейм руин их и не проверял: круши любого.
// Каждый такой город СО 2-ГО удара (Олег 2026-08-27) теряет 1 грейд — и не только
// ратуши, а ВСЕХ своих зданий сразу; 100% ресурсов, вложенных в этот грейд у ВСЕХ
// зданий, забирает тот, кто попал на удар, обрушивший грейд (гонка — счётчик города
// общий). Замки, докрушенные до 1-го грейда, навсегда «забываются» — снимается
// winterAbandoned, и они больше нигде не всплывают как руина (Олег 2026-08-27).
// Награбленные ресурсы игроки несут в Стену (оброк) — «теперь ресурсы на стену
// появятся» (Олег 2026-08-25).
//
// Экономика: чистая раздача ресурсов из «руин» (эмиссия), TON не задействован.
// Города-донатеры, не жёгшие огонь, — НЕ опустошены (winterAbandoned не стоит),
// значит в список руин не попадают (см. resolveWinterAbandonedEmpty, п.6 Олега).
import db from './db.js';
import { getUpgradeCost, getPlayerLeagueIndex, BUILDING_CONFIG } from './game.js';
import { getTotalTroopsFor, isWinter } from './winter.js';

export const RUINS_MIN_TROOPS = 100;         // порог армии для участия
export const RUINS_LEAGUE_MAX_IDX = 999;     // Олег 2026-08-25 «Полная Анигиляция»: ВСЕ лиги (было 0..2)
const RUINS_DROP_MIN = 2;                    // Олег 2026-08-27: грейд уничтожается СО 2-ГО удара
const RUINS_DROP_MAX = 2;
const RUINS_LOOT_SHARE = 1.0;                // 100% вложенных в грейд ресурсов (Олег 2026-08-24)
const RUINS_RAID_COOLDOWN_SEC = 15;          // анти-спам на одного атакующего
const RUINS_LIST_CAP = 30;                   // сколько руин отдаём в список

const _lastRaidAt = new Map();               // attackerId -> sec (анти-спам)

// MSK-дата (en-CA → YYYY-MM-DD) для суточных счётчиков ивента.
function getMskDate() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' });
}

// Персистентно отмечаем на атакующем факт участия в «Руинах» за текущий MSK-день,
// чтобы владелец мог посчитать «сколько новичков за сегодня разбили пустых замков».
// Счётчики сбрасываются при смене календарной даты (MSK).
function recordRaiderActivity(meId, gradeDropped) {
  const me = db.getPlayer(meId);
  if (!me) return;
  const day = getMskDate();
  const sameDay = me.ruinRaidDay === day;
  db.updatePlayer(meId, {
    ruinRaidDay: day,
    ruinRaidsOnDay: (sameDay ? Math.floor(Number(me.ruinRaidsOnDay) || 0) : 0) + 1,
    ruinGradeDropsOnDay: (sameDay ? Math.floor(Number(me.ruinGradeDropsOnDay) || 0) : 0) + (gradeDropped ? 1 : 0),
    ruinRaidsTotal: Math.floor(Number(me.ruinRaidsTotal) || 0) + 1,
    ruinLastRaidAt: Math.floor(Date.now() / 1000),
  });
}

// Ивент активен только ВНЕ зимы и после конца текущей зимы (весна+).
export function isRuinsSeason(now = Date.now()) {
  return !isWinter(now);
}

function isSystemId(tid) {
  return !tid || tid === 'SYSTEM' || tid.startsWith('bot_') || tid.startsWith('npc_');
}

function townhallOf(buildings) {
  return (buildings || []).find((b) => b.type === 'townhall') || null;
}

// Случайная «цель» для следующего обрушения грейда (в среднем 10 ударов).
function rollDropTarget() {
  return RUINS_DROP_MIN + Math.floor(Math.random() * (RUINS_DROP_MAX - RUINS_DROP_MIN + 1));
}

// 100% ресурсов, вложенных в ТЕКУЩИЙ грейд ВСЕХ зданий замка (Олег 2026-08-27:
// «снижай грейд не только Ратуши, а всех зданий; ресы со всех зданий — тому, кто
// разбил»). Здания на 1-м грейде ронять нечего — их вклад = 0.
function allBuildingsLootFor(buildings) {
  const loot = { gold: 0, food: 0, wood: 0, ore: 0 };
  for (const b of buildings || []) {
    const lvl = Number(b.level) || 1;
    if (lvl < 2) continue;
    const cost = getUpgradeCost(b.type, lvl);
    const r = (cost && cost.resources) || {};
    for (const res of ['gold', 'food', 'wood', 'ore']) {
      loot[res] += Math.floor((r[res] || 0) * RUINS_LOOT_SHARE);
    }
  }
  loot._total = loot.gold + loot.food + loot.wood + loot.ore;
  return loot;
}

// Игрок имеет право участвовать в ивенте?
export function ruinsEligibility(playerId) {
  const player = db.getPlayer(playerId);
  if (!player) return { eligible: false, reason: 'no_player' };
  if (!isRuinsSeason()) return { eligible: false, reason: 'not_season' };
  const leagueIdx = getPlayerLeagueIndex(String(playerId));
  const troops = getTotalTroopsFor(player);
  const eligible = leagueIdx >= 0 && leagueIdx <= RUINS_LEAGUE_MAX_IDX && troops >= RUINS_MIN_TROOPS;
  return {
    eligible,
    leagueIdx,
    troops,
    minTroops: RUINS_MIN_TROOPS,
    maxLeagueIdx: RUINS_LEAGUE_MAX_IDX,
    reason: eligible ? null : (leagueIdx > RUINS_LEAGUE_MAX_IDX ? 'league_too_high' : (troops < RUINS_MIN_TROOPS ? 'not_enough_troops' : 'ineligible')),
  };
}

// Список доступных руин (брошенных зимой городов с ратушей ≥2 грейда).
export function listRuins(playerId) {
  const elig = ruinsEligibility(playerId);
  if (!elig.eligible) return { ...elig, ruins: [] };

  const players = db.getAllPlayers ? db.getAllPlayers() : [];
  const bldByOwner = new Map();
  if (db.getAllBuildings) {
    for (const b of db.getAllBuildings()) {
      let arr = bldByOwner.get(b.playerId);
      if (!arr) { arr = []; bldByOwner.set(b.playerId, arr); }
      arr.push(b);
    }
  }
  const meId = String(playerId);
  const out = [];
  for (const p of players) {
    const tid = String(p.id || p.telegramId || '');
    if (!tid || tid === meId) continue;
    if (p.isBot || isSystemId(tid)) continue;
    if (!p.winterAbandoned) continue;                 // только реально опустошённые зимой
    const th = townhallOf(bldByOwner.get(tid));
    const level = th ? (Number(th.level) || 1) : 1;
    if (level < 2) {
      // Олег 2026-08-27: замок на 1-м грейде — «забываем» навсегда (снимаем
      // winterAbandoned), чтобы он больше нигде не всплывал как руина.
      if (!p.ruinForgotten) db.updatePlayer(tid, { ruinForgotten: Math.floor(Date.now() / 1000), winterAbandoned: null });
      continue;
    }
    const nextLoot = allBuildingsLootFor(bldByOwner.get(tid) || []);
    out.push({
      targetId: tid,
      username: p.username || 'Королевство',
      thLevel: level,
      hits: Math.floor(Number(p.ruinHitCount) || 0),
      nextGradeLoot: { gold: nextLoot.gold, food: nextLoot.food, wood: nextLoot.wood, ore: nextLoot.ore, total: nextLoot._total },
    });
  }
  // Показываем города покрепче (выше грейд) первыми, режем список.
  out.sort((a, b) => b.thLevel - a.thLevel || b.hits - a.hits);
  return { ...elig, ruins: out.slice(0, RUINS_LIST_CAP) };
}

// Один налёт на руину. Возвращает { ok, gradeDropped, thLevel, razed, loot, hitsToNext } либо { error }.
export function raidRuin(playerId, targetId) {
  const meId = String(playerId);
  const elig = ruinsEligibility(playerId);
  if (!elig.eligible) return { error: elig.reason || 'ineligible', ...elig };

  const nowSec = Math.floor(Date.now() / 1000);
  const last = Number(_lastRaidAt.get(meId) || 0);
  const cdLeft = RUINS_RAID_COOLDOWN_SEC - (nowSec - last);
  if (cdLeft > 0) return { error: 'cooldown', cooldownLeft: cdLeft };

  const tid = String(targetId || '');
  if (!tid || tid === meId) return { error: 'bad_target' };
  const target = db.getPlayer(tid);
  if (!target || target.isBot || isSystemId(tid)) return { error: 'bad_target' };
  if (!target.winterAbandoned) return { error: 'not_a_ruin' };

  const buildings = db.getPlayerBuildings(tid) || [];
  const th = townhallOf(buildings);
  const level = th ? (Number(th.level) || 1) : 1;
  if (!th || level < 2) return { error: 'already_razed' };

  _lastRaidAt.set(meId, nowSec);

  // Счётчик ударов у города общий на всех атакующих + рандомная цель обрушения.
  let hitCount = Math.floor(Number(target.ruinHitCount) || 0) + 1;
  let dropTarget = Math.floor(Number(target.ruinDropTarget) || 0);
  // Клампим и старые (рандом 8..12), и пустые цели к новому правилу «со 2-го удара».
  if (dropTarget < RUINS_DROP_MIN || dropTarget > RUINS_DROP_MAX) dropTarget = rollDropTarget();

  if (hitCount < dropTarget) {
    // Город «крушится в щепки», но грейд ещё держится.
    db.updatePlayer(tid, { ruinHitCount: hitCount, ruinDropTarget: dropTarget });
    recordRaiderActivity(meId, false);
    return { ok: true, gradeDropped: false, thLevel: level, hits: hitCount, hitsToNext: dropTarget - hitCount };
  }

  // Обрушение грейда: ВСЕ здания замка −1, 100% вложенных в их грейд ресурсов — атакующему.
  const loot = allBuildingsLootFor(buildings);

  const me = db.getPlayer(meId);
  const resources = { ...(me.resources || {}) };
  for (const res of ['gold', 'food', 'wood', 'ore']) {
    resources[res] = Math.max(0, Math.floor(Number(resources[res]) || 0) + (loot[res] || 0));
  }
  db.updatePlayer(meId, { resources });

  // Каждое здание (не только ратуша) теряет грейд; HP пересчитываем под новый уровень.
  let newThLevel = level;
  for (const b of buildings) {
    const lvl = Number(b.level) || 1;
    if (lvl < 2) continue;
    const nl = lvl - 1;
    const conf = BUILDING_CONFIG[b.type] || {};
    const baseHp = conf.baseHP || 100;
    db.updateBuilding(b.id, { level: nl, currentHp: Math.max(1, baseHp * nl) });
    if (b.type === 'townhall') newThLevel = nl;
  }

  // Сброс счётчика города + новая цель для следующего грейда. Докрушен до 1-го грейда
  // → «забываем» навсегда: game-over + снимаем winterAbandoned (больше не руина).
  const razed = newThLevel <= 1;
  db.updatePlayer(tid, {
    ruinHitCount: 0,
    ruinDropTarget: rollDropTarget(),
    ruinLastGradeDropAt: nowSec,
    ...(razed ? { ruinRazed: nowSec, ruinForgotten: nowSec, winterAbandoned: null } : {}),
  });

  recordRaiderActivity(meId, true);

  console.log(`[ruins] ${meId} обрушил грейд ВСЕХ зданий ${tid}: ратуша ${level}→${newThLevel}${razed ? ' (ЗАБЫТ)' : ''}, добыча g${loot.gold}/f${loot.food}/w${loot.wood}/o${loot.ore}`);

  return {
    ok: true,
    gradeDropped: true,
    thLevel: newThLevel,
    razed,
    loot: { gold: loot.gold, food: loot.food, wood: loot.wood, ore: loot.ore, total: loot._total },
  };
}
