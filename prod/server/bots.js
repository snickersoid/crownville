import db from './db.js';
import { ITEM_CONFIG } from './items.js';
import { TROOP_CONFIG, getArmyPower, getTroopStats } from './troops.js';
import { getBuildingIcon, getLeagueIndexMap, canAttackByLeague } from './game.js';
import { getClanForPlayer } from './clan.js';
import { isReliktKindActive } from './nft-relikt.js';

const BOT_PREFIX = 'bot_';
// 2026-05-19: universal anti-farming dome rule.
// Every dome activation — whether manual (from inventory) or automatic
// (after a hard PvP loss) — protects the player for EXACTLY DOME_DURATION,
// then locks them out of putting up a new dome for DOME_COOLDOWN. During
// the cooldown window the player can be attacked normally; the only thing
// that re-activates a shield mid-cooldown is taking *significant* damage
// in PvP (see server/routes/battle.js → significantDamage check), which
// fires activateAutoDome() to bypass the cooldown gate.
//
// Both values are intentionally hard-coded (no env override) — the whole
// point of the redesign is that players can't sit under a permanent
// shield by stacking long-duration domes anymore. If we ever need to
// tune these, change the constants explicitly and write a migration.
// 2026-05-28 (Oleg): post-PvP-loss shield shortened 12h → 6h. Cooldown
// stays 12h so players can't chain permanent domes.
export const DOME_DURATION = 6 * 3600;
export const DOME_COOLDOWN = 12 * 3600;
// Owner 2026-08-06: post-PvP-loss auto-shield now draws from the player's dome
// TIME POOL — up to 10h consumed. If the pool is empty (player has no domes and
// isn't buying), grant a free 3h system shield so a defenceless player still
// gets a breather.
const AUTO_DOME_POOL_SEC = 10 * 3600;
const AUTO_DOME_FREE_SEC = 3 * 3600;

const BOT_PROFILES = [
  { name: 'Alfred',            thLevel: 1, stage: 'early' },
  { name: 'Emil',              thLevel: 1, stage: 'early' },
  { name: 'Tokito',            thLevel: 1, stage: 'early' },
  { name: 'Barnaby',           thLevel: 1, stage: 'early' },
  { name: 'Cedric',            thLevel: 1, stage: 'early' },
  { name: 'Dorian',            thLevel: 1, stage: 'early' },
  { name: 'Elwood',            thLevel: 1, stage: 'early' },
  { name: 'Habib B.',          thLevel: 2, stage: 'early-mid' },
  { name: 'Mourad M.',         thLevel: 2, stage: 'early-mid' },
  { name: 'Ozan',              thLevel: 2, stage: 'early-mid' },
  { name: 'Rashid K.',         thLevel: 2, stage: 'early-mid' },
  { name: 'Baran T.',          thLevel: 2, stage: 'early-mid' },
  { name: 'Kadir S.',          thLevel: 2, stage: 'early-mid' },
  { name: 'Navid R.',          thLevel: 2, stage: 'early-mid' },
  { name: 'Frew Ermias',       thLevel: 3, stage: 'mid' },
  { name: 'Mahamed Cali',      thLevel: 3, stage: 'mid' },
  { name: 'Süleyman Y.',       thLevel: 3, stage: 'mid' },
  { name: 'Kenzo Watanabe',    thLevel: 3, stage: 'mid' },
  { name: 'Takeshi Ono',       thLevel: 3, stage: 'mid' },
  { name: 'Idris Nkomo',       thLevel: 3, stage: 'mid' },
  { name: 'Dakarai Osei',      thLevel: 3, stage: 'mid' },
  { name: 'Amari Diallo',      thLevel: 3, stage: 'mid' },
  { name: 'Kofi Mensah',       thLevel: 3, stage: 'mid' },
  { name: 'Jabari Achebe',     thLevel: 3, stage: 'mid' },
  { name: 'Zyanya Suárez',     thLevel: 4, stage: 'late' },
  { name: 'Luis Alberto Q.',   thLevel: 4, stage: 'late' },
  { name: 'Rolas García',      thLevel: 4, stage: 'late' },
  { name: 'Mateo Herrera',     thLevel: 4, stage: 'late' },
  { name: 'Carlos Vega',       thLevel: 4, stage: 'late' },
  { name: 'Diego Moreno',      thLevel: 4, stage: 'late' },
  { name: 'Santiago Ruiz',     thLevel: 4, stage: 'late' },
  { name: 'Andres Silva',      thLevel: 4, stage: 'late' },
  { name: 'Ramon Torres',      thLevel: 4, stage: 'late' },
  { name: 'Pablo Ortiz',       thLevel: 4, stage: 'late' },
  { name: 'Fritz',             thLevel: 5, stage: 'endgame' },
  { name: 'Yameen Q.',         thLevel: 5, stage: 'endgame' },
  { name: 'Kerem Sezer',       thLevel: 5, stage: 'endgame' },
  { name: 'Viktor Strand',     thLevel: 5, stage: 'endgame' },
  { name: 'Bjorn Eriksen',     thLevel: 5, stage: 'endgame' },
  { name: 'Hans Mueller',      thLevel: 5, stage: 'endgame' },
  { name: 'Sven Larsson',      thLevel: 5, stage: 'endgame' },
  { name: 'Otto Richter',      thLevel: 5, stage: 'endgame' },
  { name: 'Klaus Bauer',       thLevel: 5, stage: 'endgame' },
  { name: 'Werner Koch',       thLevel: 5, stage: 'endgame' },
];

const STAGE_BUILDINGS = {
  early: [
    { type: 'townhall', level: 1 },
    { type: 'hut', level: 1 },
  ],
  'early-mid': [
    { type: 'townhall', level: 2 },
    { type: 'hut', level: 2 },
    { type: 'market', level: 1 },
    { type: 'mill', level: 1 },
    { type: 'sawmill', level: 1 },
    { type: 'infantry', level: 1 },
  ],
  mid: [
    { type: 'townhall', level: 3 },
    { type: 'hut', level: 3 },
    { type: 'market', level: 2 },
    { type: 'mill', level: 2 },
    { type: 'sawmill', level: 2 },
    { type: 'mine', level: 1 },
    { type: 'warehouse', level: 1 },
    { type: 'infantry', level: 2 },
    { type: 'archers', level: 1 },
    { type: 'forge', level: 1 },
  ],
  late: [
    { type: 'townhall', level: 4 },
    { type: 'hut', level: 4 },
    { type: 'market', level: 3 },
    { type: 'mill', level: 3 },
    { type: 'sawmill', level: 3 },
    { type: 'mine', level: 2 },
    { type: 'warehouse', level: 2 },
    { type: 'infantry', level: 2 },
    { type: 'archers', level: 2 },
    { type: 'cavalry', level: 1 },
    { type: 'forge', level: 2 },
    { type: 'laboratory', level: 1 },
  ],
  endgame: [
    { type: 'townhall', level: 5 },
    { type: 'hut', level: 5 },
    { type: 'market', level: 3 },
    { type: 'mill', level: 3 },
    { type: 'sawmill', level: 3 },
    { type: 'mine', level: 3 },
    { type: 'warehouse', level: 3 },
    { type: 'infantry', level: 3 },
    { type: 'archers', level: 2 },
    { type: 'cavalry', level: 2 },
    { type: 'catapults', level: 1 },
    { type: 'forge', level: 3 },
    { type: 'laboratory', level: 2 },
    { type: 'herohouse', level: 1 },
  ],
};

const STAGE_TROOPS = {
  early:       { infantry: 8,  archers: 0,  cavalry: 0,  catapults: 0 },
  'early-mid': { infantry: 20, archers: 5,  cavalry: 0,  catapults: 0 },
  mid:         { infantry: 40, archers: 15, cavalry: 5,  catapults: 0 },
  late:        { infantry: 60, archers: 30, cavalry: 15, catapults: 3 },
  endgame:     { infantry: 100, archers: 50, cavalry: 25, catapults: 10 },
};

function rand(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function randomizeTroops(base) {
  const result = {};
  for (const [type, count] of Object.entries(base)) {
    result[type] = Math.max(0, count + rand(-Math.floor(count * 0.3), Math.floor(count * 0.3)));
  }
  return result;
}

const EXPECTED_BOT_IDS = new Set(BOT_PROFILES.map(p => BOT_PREFIX + p.name.replace(/\s+/g, '_').toLowerCase()));

export function generateBots() {
  const existingBots = Object.keys(db.data.players).filter(id => id.startsWith(BOT_PREFIX));
  const staleBots = existingBots.filter(id => !EXPECTED_BOT_IDS.has(id));
  if (staleBots.length > 0) {
    console.log(`[bots] Removing ${staleBots.length} stale bots: ${staleBots.join(', ')}`);
    for (const id of staleBots) {
      delete db.data.players[id];
      for (const [bId, b] of Object.entries(db.data.buildings)) {
        if (b.playerId === id) delete db.data.buildings[bId];
      }
      if (db.pool) {
        db.pool.query('DELETE FROM players WHERE id = $1', [id]).catch(() => {});
        db.pool.query('DELETE FROM buildings WHERE data->>\'playerId\' = $1', [id]).catch(() => {});
      }
    }
  }
  // 2026-06-09: this used to early-return whenever enough bot *player rows*
  // existed — but a migration restored the 44 bot accounts WITHOUT their
  // buildings, so generateBots() bailed and never backfilled them. Result:
  // every bot resolved to TH1 / ~0 power (getPlayerBuildings found no townhall),
  // and scouting showed "0 hp, 0 защита, первая ратуша" for all targets
  // (reported by Дрон 446223925). The loop below is now fully self-healing:
  // it (re)creates the player only if missing AND backfills buildings whenever
  // a bot has none, so a partial migration can never leave headless bots again.
  const now = Math.floor(Date.now() / 1000);
  let pos = 0;
  let createdPlayers = 0;
  let backfilledBuildings = 0;

  const botHasBuildings = (botId) => {
    for (const b of Object.values(db.data.buildings)) {
      if (b && b.playerId === botId) return true;
    }
    return false;
  };

  for (const profile of BOT_PROFILES) {
    const botId = BOT_PREFIX + profile.name.replace(/\s+/g, '_').toLowerCase();

    if (!db.data.players[botId]) {
      db.data.players[botId] = {
        id: botId,
        telegramId: botId,
        username: profile.name,
        displayName: profile.name,
        isBot: true,
        tons: 500,
        resources: { gold: 200, food: 200, ore: 200, wood: 200 },
        walletAddress: null,
        walletHistory: [],
        research: {},
        researchSlots: { laboratory: 1, forge: 1 },
        heroes: {},
        troops: randomizeTroops(STAGE_TROOPS[profile.stage]),
        training: {},
        referredBy: null,
        referralCount: 0,
        referralTonEarned: 0,
        referralResEarned: {},
        lastCollectedAt: now,
        createdAt: now - rand(86400, 604800),
        battleHistory: [],
        battlesWon: rand(0, 20),
        battlesTotal: rand(5, 40),
      };
      db._writePlayer(botId);
      createdPlayers++;
    }

    // Backfill buildings if this bot has none (fresh create OR migration gap).
    if (!botHasBuildings(botId)) {
      const buildings = STAGE_BUILDINGS[profile.stage] || [];
      for (const bld of buildings) {
        const id = db.data.nextBuildingId++;
        db.data.buildings[id] = {
          id,
          playerId: botId,
          type: bld.type,
          level: bld.level,
          position: pos++,
          createdAt: now - rand(3600, 86400),
          upgradingTo: null,
          upgradeStartedAt: null,
          upgradeFinishAt: null,
          ...(bld.type === 'hut' || bld.type === 'townhall' ? { population: rand(1, 5 * bld.level), lastPopulationUpdate: now } : {}),
          ...(bld.type === 'mill' || bld.type === 'sawmill' || bld.type === 'mine' ? { workers: rand(1, 3 * bld.level) } : {}),
        };
        db._writeBuilding(id);
      }
      if (buildings.length > 0) backfilledBuildings++;
    }
  }

  if (createdPlayers > 0 || backfilledBuildings > 0) {
    db._writeMeta('nextBuildingId', db.data.nextBuildingId);
    console.log(`[bots] Healed bots — created ${createdPlayers} players, backfilled buildings for ${backfilledBuildings}. Total profiles: ${BOT_PROFILES.length}`);
  }
}

// Short global window: after ANY PvP hit, the defender is hidden from auto-match
// / scout for everyone (anti-dogpile). In-memory — resets on container restart.
const PVP_COOLDOWN_SEC = Number(process.env.PVP_DEFENDER_COOLDOWN_SEC) || 3600;
// Щитовая передышка (Олег 2026-09-10 «правила были 3ч под щитом, 6ч если есть пул
// часов щита»): длительность анти-догпайла зависит от щита защитника —
//   • есть ПУЛ часов щита (domeTimeSec>0)      → 6ч
//   • системный NFT-щит, но пула нет           → 3ч
//   • щита нет вообще                          → базовый 1ч
// ИСКЛЮЧЕНИЕ: «человек с мечем» (attackerHasSword) щитовую передышку игнорирует —
// он может ударить владельца щита и внутри кулдауна.
const PVP_SHIELD_COOLDOWN_SEC = Number(process.env.PVP_SHIELD_DEFENDER_COOLDOWN_SEC) || 3 * 3600;
const PVP_SHIELD_POOL_COOLDOWN_SEC = Number(process.env.PVP_SHIELD_POOL_DEFENDER_COOLDOWN_SEC) || 6 * 3600;
const pvpLastAttacked = {};

// 2026-05-28: same attacker → same defender cannot re-attack for 3h (persisted
// on attacker in player.pvpAttackAt so restarts don't wipe protection).
export const PVP_PAIR_COOLDOWN_SEC = Number(process.env.PVP_PAIR_COOLDOWN_SEC) || 3 * 3600;

// 2026-07-10 (owner: "грабить можно всех, даже с нулевым войском"): the army floor is
// removed — any base is a valid raid target regardless of troop count. 92% of players had
// 0 troops and were invisible, leaving only ~13 attackable of 7000. New players (<3 days)
// and domed bases stay protected by their own filters below.
export const MIN_ATTACKABLE_TROOPS = 0;
// A base is worth scouting only if there is something to take: any army, or lootable
// resources at/above this floor (owner: "рейды должны быть только с добычей"). Empty and
// broke bases are hidden from scouting.
// 2026-07-11 (owner: "верни 6000 игроков в игру"): the 2000 floor sat right ABOVE where most
// bases idle (~6000 of 7100 real players hold 1000–2000 loot), so it hid nearly the whole map
// and players only ever saw bots. Lowered to 500 — raids still have loot, but the real map is
// visible again.
export const MIN_RAID_LOOT = Number(process.env.MIN_RAID_LOOT) || 500;
// Early-stage bots spawn with ~8–20 troops; scout already shows them at tot>0
// but auto-match excluded them at 50 (reported: "half the bots can't attack").
export const MIN_ATTACKABLE_BOT_TROOPS = 15;

export function isPvPCooldown(telegramId, opts = {}) {
  const now = Math.floor(Date.now() / 1000);
  // 2026-06-08: the defender anti-dogpile window used to live only in the
  // in-memory `pvpLastAttacked` map, so EVERY container restart/deploy wiped
  // it and re-exposed all defenders at once (reported as the "Неизвестный"
  // chain-attacks the moment a shield drops). We now also persist the last
  // hit timestamp on the defender (player.pvpAttackedAt) and honour whichever
  // is more recent, so protection survives restarts.
  const mem = pvpLastAttacked[telegramId] || 0;
  const player = db.getPlayer(telegramId);
  const persisted = Number(player?.pvpAttackedAt) || 0;
  const last = Math.max(mem, persisted);
  if (!(last > 0)) return false;
  // Длительность передышки зависит от щита защитника (Олег 2026-09-10):
  // пул часов щита → 6ч, системный NFT-щит без пула → 3ч, без щита → базовый 1ч.
  const hasPool = Number(player?.domeTimeSec) > 0;
  const hasSysShield = !!player && isReliktKindActive(player, 'shield', [player.username, player.basiliskLinkUsername]);
  // Мечник щитовую передышку игнорирует — может ударить владельца щита и в кулдаун.
  if ((hasPool || hasSysShield) && opts.attackerHasSword) return false;
  const dur = hasPool ? PVP_SHIELD_POOL_COOLDOWN_SEC
            : hasSysShield ? PVP_SHIELD_COOLDOWN_SEC
            : PVP_COOLDOWN_SEC;
  return now - last < dur;
}

export function markPvPAttacked(telegramId) {
  const now = Math.floor(Date.now() / 1000);
  pvpLastAttacked[telegramId] = now;
  db.updatePlayer(telegramId, { pvpAttackedAt: now });
}

function _prunePvPAttackMap(map, now) {
  const out = { ...map };
  for (const [id, ts] of Object.entries(out)) {
    if (!ts || now - Number(ts) >= PVP_PAIR_COOLDOWN_SEC) delete out[id];
  }
  return out;
}

/** Seconds until `attackerId` may attack `defenderId` again (0 = ok). */
export function getPvPPairCooldownRemaining(attackerId, defenderId) {
  const aid = String(attackerId || '');
  const did = String(defenderId || '');
  if (!aid || !did || aid === did) return 0;
  const attacker = db.getPlayer(aid);
  const map = attacker?.pvpAttackAt || {};
  const last = map[did] ?? map[defenderId];
  if (!last) return 0;
  const rem = Number(last) + PVP_PAIR_COOLDOWN_SEC - Math.floor(Date.now() / 1000);
  return rem > 0 ? rem : 0;
}

export function recordPvPPairAttack(attackerId, defenderId) {
  const aid = String(attackerId || '');
  const did = String(defenderId || '');
  if (!aid || !did || aid === did) return;
  const now = Math.floor(Date.now() / 1000);
  const attacker = db.getPlayer(aid);
  if (!attacker) return;
  const map = _prunePvPAttackMap(attacker.pvpAttackAt || {}, now);
  map[did] = now;
  db.updatePlayer(aid, { pvpAttackAt: map });
}

// --- Бронь разведанной цели (Иван/Олег 2026-08-22) ---
// «Если тебе кто-то попался в разведке, он должен быть твоим, пока ты не нажмёшь
// отмену / следующий / в бой». Раньше в зазор 5 сек (изучил цель, выбрал войско)
// её перехватывал другой атакующий → цель уходила на PvP-кулдаун → кнопка «В бой»
// умирала с "target_busy". Теперь разведанная цель бронируется за разведчиком:
// другим она не видна в разведке (collectScout/collectPvP) и её нельзя атаковать,
// пока жива бронь. Бронь снимается при атаке / отмене / смене цели, либо по TTL.
const SCOUT_RESERVE_TTL_SEC = 120;
const scoutReservations = new Map(); // defenderId(String) → { by: String(attackerId), until: sec }

export function reserveScoutTarget(defenderId, attackerId) {
  const did = String(defenderId || '');
  const aid = String(attackerId || '');
  if (!did || !aid) return;
  const now = Math.floor(Date.now() / 1000);
  scoutReservations.set(did, { by: aid, until: now + SCOUT_RESERVE_TTL_SEC });
}

// Кто держит живую бронь на цель (null, если брони нет или истекла).
export function getScoutReserver(defenderId) {
  const r = scoutReservations.get(String(defenderId || ''));
  if (!r) return null;
  const now = Math.floor(Date.now() / 1000);
  if (r.until <= now) { scoutReservations.delete(String(defenderId || '')); return null; }
  return r.by;
}

// true, если цель забронирована КЕМ-ТО ДРУГИМ (не самим attackerId).
export function isScoutReservedByOther(defenderId, attackerId) {
  const holder = getScoutReserver(defenderId);
  return holder != null && holder !== String(attackerId || '');
}

// Снять все брони данного разведчика (сменил цель / отменил / напал).
export function releaseScoutReservationsBy(attackerId) {
  const aid = String(attackerId || '');
  if (!aid) return;
  for (const [did, r] of scoutReservations) {
    if (r.by === aid) scoutReservations.delete(did);
  }
}

// Снять бронь на конкретную цель.
export function releaseScoutTarget(defenderId) {
  scoutReservations.delete(String(defenderId || ''));
}

// Рейтинг «самых жирных для грабежа» (Дрон 2026-12-10): внутренний, без UI.
// Очки = сколько золотом можно реально унести за бой со склада грабежа (lootVault):
// ресурсы × 25% (PVP_LOOT_VAULT_GRAB_PCT) по курсу к золоту + TON × 15% × 100.
// Держателю NFT-меча разведка и «В бой» выдают цели сверху этого рейтинга.
const LOOT_RATE = { gold: 1, food: 0.5, wood: 0.8, ore: 1.5 }; // как FALLBACK_RATES в fair.js
const LOOT_RANK_TTL_MS = 60_000;
let _lootRank = { at: 0, score: new Map(), list: [] };
export function lootScoreOfPlayer(p) {
  const v = p?.lootVault;
  if (!v) return 0;
  let s = 0;
  for (const r of ['gold', 'food', 'wood', 'ore']) s += (Number(v[r]) || 0) * LOOT_RATE[r] * 0.25;
  s += (Number(v.tons) || 0) * 0.15 * 100;
  return Math.floor(s);
}
export function getLootRanking() {
  const nowMs = Date.now();
  if (nowMs - _lootRank.at < LOOT_RANK_TTL_MS) return _lootRank;
  const list = [];
  for (const p of Object.values(db.data.players)) {
    if (p.isBot) continue;
    const s = lootScoreOfPlayer(p);
    if (s > 0) list.push({ id: p.telegramId, score: s });
  }
  list.sort((a, b) => b.score - a.score);
  _lootRank = { at: nowMs, score: new Map(list.map(e => [e.id, e.score])), list };
  return _lootRank;
}
export function lootScoreOf(telegramId) {
  return getLootRanking().score.get(telegramId) || 0;
}

export function findOpponent(playerPower, playerThLevel, attackerId, attackerHasSword = false, opts = {}) {
  const now = Math.floor(Date.now() / 1000);
  const attackerClan = getClanForPlayer(attackerId);
  const attackerClanId = attackerClan?.id || null;
  // Купол новичка ≤ месяца. Olegka 2026-08-24: купол держится весь месяц, даже
  // если новичок сам вышел в PvP (раньше спадал по p.pvpEntered). Новичок грабит,
  // но остаётся неуязвим до месяца. Mirrored in battle.js newbieShielded() — keep in sync.
  const NEWBIE_SHIELD_SEC = 30 * 24 * 3600;
  const isNewbieShielded = (p) => {
    if (!p.createdAt || (now - p.createdAt) >= NEWBIE_SHIELD_SEC) return false;
    return true;
  };
  // Owner/Oleg 2026-08-10: старые (>2 мес) заброшенные базы с ратушей 1 ур. — мёртвый
  // груз в разведке (по факту все с 0 войска). Убираем их из PvP-целей. Зеркалируется
  // в battle.js collectScout(). Молодые TH1 (<2 мес) остаются под 30-дн. щитом выше.
  const DEAD_TH1_AGE_SEC = 60 * 24 * 3600;

  // Townhall level per player, computed ONCE. getPlayerBuildings scans ALL buildings, so
  // now that the army floor is gone and the whole map is eligible, calling it per candidate
  // would be O(players × buildings). We index townhalls once and derive thIcon lazily for
  // just the single picked defender.
  const thByPlayer = {};
  for (const b of Object.values(db.data.buildings)) {
    if (b.type === 'townhall') thByPlayer[b.playerId] = b.level || 1;
  }

  // PvP-лиги (Ivan/Olegka 2026-08-24): АВТО-подбор «В бой без разведки» должен
  // подчиняться тем же лиговым правилам, что и разведка. Раньше findOpponent их
  // игнорировал, поэтому когда разведка возвращала «нет целей» (лиговый фильтр всё
  // отсёк), кнопка «В бой» через этот путь всё равно находила соперника из лиги,
  // которую бить нельзя — «жмёшь разведку, целей нет, идёшь в атаку, и они
  // появляются». Это НЕ меч, а именно расхождение фильтров. Зеркалируем гейт из
  // battle.js collectScout(): бить можно свою лигу и все ниже (кроме Нищей).
  const _leagueIdxMap = getLeagueIndexMap();
  const _atkLeagueIdx = _leagueIdxMap.has(attackerId) ? _leagueIdxMap.get(attackerId) : -1;

  // Olegka 2026-09-24 (реверс): держатель Амулета (Александрин с Василиском) должен
  // ПОПАДАТЬСЯ в авто-подборе «В бой без разведки» тоже. Раньше мы его тут скрывали,
  // но теперь авто-путь усыновляет цель и прогоняет через целевую ветку battle.js, где
  // Василиск честно поджигает войско (как щит у щитоносцев). Так что НЕ исключаем.

  // Layered TH window: ±2 → ±3 → ±5 → any-TH, then bots as the floor. A base with 0 troops
  // is now a valid raid target (owner decision); dome, the 3-day newbie shield, anti-dogpile
  // (1h) and same-clan still protect defenders.
  function collectPvP(thWindow) {
    const out = [];
    for (const p of Object.values(db.data.players)) {
      if (p.isBot || p.telegramId === attackerId) continue;
      if (p.banned) continue;
      if (p.excludeFromPvP) continue;
      // 2026-08-08 (owner/Oleg): purely age-based visibility for humans. Old (≥1 month)
      // 0-troop / 0-loot bases MUST be raidable — the NEWBIE_SHIELD_SEC check below already
      // hides everything younger than a month, so no extra loot gate here. Kept in sync with
      // battle.js collectScout(). (All humans reach here; this collector never scans bots.)
      if (p.domeExpiresAt && p.domeExpiresAt > now) continue;
      // Спец-купол (Олег 2026-08-22): непробиваем никем — скрыт всем (как в разведке).
      if (p.domeUnbreakableUntil && p.domeUnbreakableUntil > now) continue;
      // Держатель Амулета (Василиск) НЕ скрывается от авто-подбора (Olegka 2026-09-24):
      // попадается «В бой без разведки» тоже, Василиск отрабатывает в battle.js.
      // NFT-щит (Олег 2026-09-06 «щитоносцев должно находить и не в разведке, но щиты
      // должны работать так же как когда их находят с разведкой»): щитоносцы СНОВА
      // находятся авто-подбором «В бой без разведки». Раньше их тут скипали, т.к. вся
      // логика щита жила только в целевой ветке /start; теперь авто-путь при выборе
      // человека прогоняется через ТУ ЖЕ целевую ветку (battle.js), поэтому щит честно
      // отражает/держит и здесь. НО передышку соблюдаем как в разведке (collectScout):
      // владелец щита после поражения скрыт всем ~3ч, а от мечников после пробоя мечом —
      // сутки; иначе авто-подбор выдал бы «отдыхающего» и бой упал бы в 409. Keep in sync
      // с battle.js collectScout scoutHiddenUntil/swordHiddenUntil + shieldEquipped().
      if (isReliktKindActive(p, 'shield', [p.username, p.basiliskLinkUsername])) {
        if (p.scoutHiddenUntil && p.scoutHiddenUntil > now) continue;
        if (attackerHasSword && p.swordHiddenUntil && p.swordHiddenUntil > now) continue;
      }
      if (isPvPCooldown(p.telegramId, { attackerHasSword })) continue;
      if (isScoutReservedByOther(p.telegramId, attackerId)) continue; // цель кто-то разведал и держит бронь
      if (getPvPPairCooldownRemaining(attackerId, p.telegramId) > 0) continue;
      // Лиговый гейт — как в разведке (battle.js collectScout): вниз глубже лиги
      // нельзя, вверх нельзя; свою и ниже — можно. Держит авто-подбор в тех же
      // рамках, что и карточка разведки, чтобы «В бой» не выдавал скрытых целей.
      const _defLeagueIdx = _leagueIdxMap.has(p.telegramId) ? _leagueIdxMap.get(p.telegramId) : -1;
      // Мечник (Olegka 2026-08-31): владелец надетого меча видит/бьёт все лиги, включая Нищую.
      if (!canAttackByLeague(_atkLeagueIdx, _defLeagueIdx, attackerHasSword)) continue;
      if (attackerClanId && p.clanId === attackerClanId) continue;
      if (isNewbieShielded(p)) continue;
      // Кит не выносит новичка, вышедшего в PvP (Дрон/Олег 2026-08-24): реальный
      // аккаунт младше месяца скрыт от авто-подбора, если сила атакующего кратно (×8)
      // превосходит его. Ровня дерётся, своя атака новичка свободна. Keep in sync с
      // battle.js newbieOutmatched().
      if (p.createdAt && (now - p.createdAt) < NEWBIE_SHIELD_SEC && playerPower > 0
          && playerPower > Math.max(getArmyPower(p.troops || {}, {}, {}), 5000) * 8) continue;
      const thLevel = thByPlayer[p.telegramId] || 1;
      if (thLevel <= 1 && p.createdAt && (now - p.createdAt) > DEAD_TH1_AGE_SEC) continue; // мёртвые старые TH1 базы вне PvP
      if (Math.abs(thLevel - playerThLevel) > thWindow) continue;
      out.push({ player: p, thLevel });
    }
    return out;
  }

  // Мечник (Дрон 2026-12-10) ищет по всей карте — самые жирные цели при любой ратуше.
  let pvpCandidates = collectPvP(attackerHasSword ? 999 : 2);
  if (pvpCandidates.length === 0) pvpCandidates = collectPvP(3);
  if (pvpCandidates.length === 0) pvpCandidates = collectPvP(5);
  if (pvpCandidates.length === 0) pvpCandidates = collectPvP(999); // any TH — map is huge, always give a human target

  if (pvpCandidates.length > 0) {
    // Variety: pick RANDOMLY across the whole eligible window, not the 5 nearest by power.
    // Players kept seeing the same handful ("одни и те же, некоторые ни разу"); random over
    // the full pool surfaces the entire map so every scout shows different bases.
    // Мечник (Дрон 2026-12-10): берём самого богатого для грабежа из рейтинга.
    const pick = attackerHasSword
      ? pvpCandidates.reduce((best, c) => (lootScoreOf(c.player.telegramId) > lootScoreOf(best.player.telegramId) ? c : best))
      : pvpCandidates[Math.floor(Math.random() * pvpCandidates.length)];
    const pb = db.getPlayerBuildings(pick.player.telegramId);
    const pth = pb.find(b => b.type === 'townhall');
    // skipMark: авто-путь «В бой без разведки» отмечает пару/кулдаун сам на коммите
    // (battle.js прогоняет выбранного человека через целевую ветку). Отметив здесь, мы
    // бы ложно уронили бой в pvp_pair_cooldown. При обычном использовании отмечаем как раньше.
    if (!opts.skipMark) {
      markPvPAttacked(pick.player.telegramId);
      recordPvPPairAttack(attackerId, pick.player.telegramId);
    }
    return {
      username: pick.player.displayName || pick.player.username || 'Player',
      troops: { ...(pick.player.troops || {}) },
      thLevel: pick.thLevel,
      thIcon: pth ? getBuildingIcon(pth) : '🏛️',
      isPvP: true,
      defenderId: pick.player.telegramId,
    };
  }

  // PvE fallback: pick a TH-appropriate bot. Bot pool is small (~15)
  // and curated by spawnBots(), so they're always alive and never
  // under dome. We still try to match TH within ±2; if no bot fits,
  // any bot is better than a 500.
  const botPool = [];
  let botPoolAny = [];
  for (const p of Object.values(db.data.players)) {
    if (!p.isBot) continue;
    const botTot = Object.values(p.troops || {}).reduce((s, v) => s + v, 0);
    if (botTot < MIN_ATTACKABLE_BOT_TROOPS) continue;
    const buildings = db.getPlayerBuildings(p.telegramId);
    const townhall = buildings.find(b => b.type === 'townhall');
    const thLevel = townhall?.level || 1;
    const thIcon = townhall ? getBuildingIcon(townhall) : '🏛️';
    const entry = { player: p, thLevel, thIcon, troops: { ...p.troops } };
    botPoolAny.push(entry);
    if (Math.abs(thLevel - playerThLevel) <= 2) botPool.push(entry);
  }
  const finalBotPool = botPool.length > 0 ? botPool : botPoolAny;
  if (finalBotPool.length > 0) {
    const pick = finalBotPool[Math.floor(Math.random() * finalBotPool.length)];
    return {
      username: pick.player.displayName || pick.player.username || 'Bot',
      troops: pick.troops,
      thLevel: pick.thLevel,
      thIcon: pick.thIcon,
      isBot: true,
      botId: pick.player.telegramId,
    };
  }

  return null;
}

// Returns { ok: true } if the player can put up a new dome right now,
// or { ok: false, reason, ... } describing why not. Manual activations
// (inventory items, store buys) MUST check this; auto-activations from
// significant PvP damage intentionally bypass cooldown (see
// activateAutoDome below) — that's the whole point of the rule.
export function canActivateDome(telegramId) {
  const player = db.getPlayer(telegramId);
  if (!player) return { ok: false, reason: 'no_player' };
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = player.domeExpiresAt || 0;
  if (expiresAt > now) {
    return {
      ok: false,
      reason: 'already_active',
      remainingSec: expiresAt - now,
      expiresAt,
    };
  }
  const cooldownUntil = player.domeCooldownUntil || 0;
  if (cooldownUntil > now) {
    return {
      ok: false,
      reason: 'cooldown',
      cooldownRemainingSec: cooldownUntil - now,
      cooldownUntil,
    };
  }
  return { ok: true };
}

// Manual dome activation (inventory use / shop buy). Respects cooldown:
// returns the same shape as canActivateDome on failure. On success,
// stamps a fresh 12h dome and locks the cooldown anchor to dome_end + 12h.
// Caller is responsible for refunding the inventory item if this returns
// !ok.
export function activateDome(telegramId, source = 'manual', durationSec = DOME_DURATION) {
  const check = canActivateDome(telegramId);
  if (!check.ok) return check;
  const player = db.getPlayer(telegramId);
  const now = Math.floor(Date.now() / 1000);
  const dur = Math.max(60, Math.floor(durationSec || DOME_DURATION));
  const expiresAt = now + dur;
  const cooldownUntil = expiresAt + DOME_COOLDOWN;
  db.updatePlayer(telegramId, {
    domeExpiresAt: expiresAt,
    domeCooldownUntil: cooldownUntil,
    domeLastActivatedAt: now,
    domeLastActivationSource: source,
  });
  console.log(`[DOME] Activated for ${player?.username || telegramId} (${(dur / 3600).toFixed(1)}h, src=${source}) — cooldown until ${cooldownUntil}`);
  return { ok: true, expiresAt, cooldownUntil };
}

// Auto-dome triggered by PvP loss. Bypasses cooldown — losing players
// always get a fresh 12h breather, even if their previous shield ran
// out within the cooldown window. (2026-05-21: explicitly verified
// after Дрон's "проигрываю более суток и щит не выдаётся" complaint —
// the old significant-damage threshold was the actual blocker, not
// this function, but we keep the no-cooldown behaviour deliberate.)
// Source string is logged for debugging (e.g. 'pvp_loss').
export function activateAutoDome(telegramId, source = 'auto') {
  const player = db.getPlayer(telegramId);
  if (!player) return null;
  const now = Math.floor(Date.now() / 1000);
  // Draw up to 10h from the dome time pool; empty pool → free 3h system shield.
  // Owner/Olegka 2026-08-07: when the player has PAUSED the dome pool
  // (domePoolPaused), auto-shields must NOT drain their pooled 6h domes — they
  // fall back to the free 3h system dome, exactly as if the pool were empty.
  const pool = Math.floor(player.domeTimeSec || 0);
  const paused = !!player.domePoolPaused;
  const spend = (!paused && pool > 0) ? Math.min(pool, AUTO_DOME_POOL_SEC) : 0;
  // The auto-dome must NEVER be shorter than the free 3h minimum. Bug (2026-08-19,
  // @MuLangB «купол оделся на полчаса только»): a player with a tiny pool remainder
  // (e.g. 0.5h) spent the whole thing and got a 30-min shield — worse than the 3h
  // they'd get with an empty pool. Drain only `spend` from the pool, but guarantee
  // at least AUTO_DOME_FREE_SEC of actual protection.
  const dur = Math.max(spend, AUTO_DOME_FREE_SEC);
  const expiresAt = now + dur;
  // DOMEFIX-1212: авто-купол только ДОБАВЛЯЕТ защиту. Если уже стоит купол не короче
  // (его пробил реликтовый меч), не подменяем его коротким и не тратим пул. Раньше
  // 3-дневный купол запуска после пробития превращался в 3-10-часовой.
  const currentUntil = player.domeExpiresAt || 0;
  if (currentUntil >= expiresAt) {
    console.log(`[DOME] AUTO skipped for ${player.username || telegramId} (src=${source}) — current dome longer (${((currentUntil - now) / 3600).toFixed(1)}h left)`);
    return { expiresAt: currentUntil, cooldownUntil: player.domeCooldownUntil || 0, spentSec: 0, free: true, kept: true };
  }
  const cooldownUntil = expiresAt + DOME_COOLDOWN;
  db.updatePlayer(telegramId, {
    domeExpiresAt: expiresAt,
    domeCooldownUntil: cooldownUntil,
    domeLastActivatedAt: now,
    domeLastActivationSource: source,
    ...(spend > 0 ? { domeTimeSec: pool - spend } : {}),
  });
  console.log(`[DOME] AUTO for ${player.username || telegramId} (${(dur / 3600).toFixed(1)}h, src=${source}, pool ${pool}→${pool - spend}${spend === 0 ? ' FREE' : ''}) — cooldown until ${cooldownUntil}`);
  return { expiresAt, cooldownUntil, spentSec: spend, free: spend === 0 };
}

// Спец-купол (Олег 2026-08-22): «неубиваемый» купол на заявленные часы.
// В отличие от обычного пул-купола (activateDome — жёстко 6ч + 12ч кулдаун),
// этот купол держится ровно durationSec и НЕ накладывает пост-кулдаун. Ставит
// domeUnbreakableUntil — по нему battle.js запрещает пробой ЛЮБЫМ атакующим,
// включая владельца реликтового меча. Нельзя ставить поверх уже активного щита
// (обычного или спец) — чтобы предмет не сгорал впустую; кулдаун при этом
// игнорируется (премиум-купол). Caller обязан вернуть предмет при !ok.
export function activateUnbreakableDome(telegramId, durationSec, source = 'manual') {
  const player = db.getPlayer(telegramId);
  if (!player) return { ok: false, reason: 'no_player' };
  const now = Math.floor(Date.now() / 1000);
  const activeUntil = Math.max(player.domeExpiresAt || 0, player.domeUnbreakableUntil || 0);
  if (activeUntil > now) {
    return { ok: false, reason: 'already_active', remainingSec: activeUntil - now };
  }
  const dur = Math.max(60, Math.floor(durationSec || 0));
  const expiresAt = now + dur;
  db.updatePlayer(telegramId, {
    domeExpiresAt: expiresAt,
    domeUnbreakableUntil: expiresAt,
    domeCooldownUntil: 0, // премиум-купол не накладывает пост-кулдаун
    domeLastActivatedAt: now,
    domeLastActivationSource: source,
  });
  console.log(`[DOME] UNBREAKABLE for ${player.username || telegramId} (${(dur / 3600).toFixed(1)}h, src=${source}) — no cooldown`);
  return { ok: true, expiresAt };
}

export function removeDome(telegramId) {
  const player = db.getPlayer(telegramId);
  if (!player) return;
  db.updatePlayer(telegramId, { domeExpiresAt: 0 });
  console.log(`[DOME] Removed for ${telegramId}`);
}

export function getDomeStatus(telegramId) {
  const player = db.getPlayer(telegramId);
  if (!player) return null;
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = player.domeExpiresAt || 0;
  const cooldownUntil = player.domeCooldownUntil || 0;
  const active = expiresAt > now;
  const inCooldown = !active && cooldownUntil > now;
  if (!active && !inCooldown) return null;
  const unbreakable = active && (player.domeUnbreakableUntil || 0) > now;
  return {
    active,
    unbreakable,
    expiresAt: active ? expiresAt : 0,
    remainingSec: active ? expiresAt - now : 0,
    inCooldown,
    cooldownUntil: inCooldown ? cooldownUntil : 0,
    cooldownRemainingSec: inCooldown ? cooldownUntil - now : 0,
    durationSec: DOME_DURATION,
    cooldownSec: DOME_COOLDOWN,
  };
}

// ── One-time migration: long single-use domes → multiple dome_12h ───────
// Runs at server startup. Converts dome_24h → 2× dome_12h, dome_3d →
// 6× dome_12h, dome_7d → 14× dome_12h in every player inventory so the
// total protection time players paid for is preserved (just spread out
// across multiple 12h activations under the new cap+cooldown rule).
// Also stamps domeCooldownUntil on any currently-active dome so the new
// cooldown rule applies to existing protection too (12h enforced AFTER
// the current dome ends — we don't shorten current activations).
const DOME_MIGRATION_KEY = 'dome_migration_2026_05_19';
const DOME_PACK_MAP = { dome_24h: 2, dome_3d: 6, dome_7d: 14 };

export function runDomeMigrationIfNeeded() {
  const done = db.getSetting(DOME_MIGRATION_KEY);
  if (done) {
    console.log(`[DOME-MIGRATION] Skipped (already done at ${done})`);
    return { skipped: true };
  }
  const allPlayers = db.getAllPlayers ? db.getAllPlayers() : [];
  let convertedInv = 0;
  let stampedCooldown = 0;
  const now = Math.floor(Date.now() / 1000);
  for (const player of allPlayers) {
    if (!player || !player.telegramId) continue;
    const updates = {};

    const inv = { ...(player.inventory || {}) };
    let touched = false;
    for (const [legacyId, multiplier] of Object.entries(DOME_PACK_MAP)) {
      const count = inv[legacyId] || 0;
      if (count > 0) {
        inv.dome_12h = (inv.dome_12h || 0) + count * multiplier;
        delete inv[legacyId];
        touched = true;
      }
    }
    // Also strip any orphan reactive item from the earlier prototype.
    if (inv.dome_reactive_12h) {
      inv.dome_12h = (inv.dome_12h || 0) + inv.dome_reactive_12h;
      delete inv.dome_reactive_12h;
      touched = true;
    }
    if (touched) {
      updates.inventory = inv;
      convertedInv += 1;
    }

    const expiresAt = player.domeExpiresAt || 0;
    if (expiresAt > now) {
      const currentCooldown = player.domeCooldownUntil || 0;
      const targetCooldown = expiresAt + DOME_COOLDOWN;
      if (currentCooldown < targetCooldown) {
        updates.domeCooldownUntil = targetCooldown;
        stampedCooldown += 1;
      }
    }

    // Cleanup any leftover reactive-shield bookkeeping from the previous
    // prototype so player blobs stay tidy.
    if (player.reactiveDomeArmed || player.reactiveDomeCooldownUntil || player.reactiveDomeArmedAt || player.reactiveDomeLastTriggeredAt) {
      updates.reactiveDomeArmed = false;
      updates.reactiveDomeArmedAt = 0;
      updates.reactiveDomeCooldownUntil = 0;
      updates.reactiveDomeLastTriggeredAt = 0;
    }

    if (Object.keys(updates).length) {
      db.updatePlayer(player.telegramId, updates);
    }
  }
  db.setSetting(DOME_MIGRATION_KEY, new Date().toISOString());
  console.log(`[DOME-MIGRATION] Done: ${convertedInv} inventories converted, ${stampedCooldown} active-dome cooldowns stamped.`);
  return { convertedInv, stampedCooldown };
}

// Oleg/owner 2026-08-07: players' "Время ускорения / Время купола" pools showed
// "—" because leftover speed-up/dome SCROLLS never moved into the pools. One-time
// migration: fold every remaining timer speed-up scroll (construction/research/
// training/all) into speedupTimeSec and every dome scroll into domeTimeSec, then
// remove the items. Production ("Добыча", ×2 resources) is a DIFFERENT mechanic —
// left as items (still usable). Guarded by a setting so it runs once.
const SCROLL_POOL_MIGRATION_KEY = 'scroll_pool_migration_2026_08_07';
export function runScrollPoolMigrationIfNeeded() {
  const done = db.getSetting(SCROLL_POOL_MIGRATION_KEY);
  if (done) { console.log(`[SCROLL-POOL-MIGRATION] Skipped (done ${done})`); return { skipped: true }; }
  const allPlayers = db.getAllPlayers ? db.getAllPlayers() : [];
  let players = 0, speedSec = 0, domeSec = 0, itemsDeleted = 0;
  for (const p of allPlayers) {
    if (!p || !p.telegramId) continue;
    const inv = { ...(p.inventory || {}) };
    let addSpeed = 0, addDome = 0, changed = false;
    for (const [itemId, count] of Object.entries(inv)) {
      if (!(count > 0)) continue;
      const cfg = ITEM_CONFIG[itemId];
      if (!cfg || !(cfg.seconds > 0)) continue;
      if (cfg.type === 'boost' && cfg.subtype !== 'production') { addSpeed += cfg.seconds * count; delete inv[itemId]; itemsDeleted += count; changed = true; }
      else if (cfg.type === 'dome') { addDome += cfg.seconds * count; delete inv[itemId]; itemsDeleted += count; changed = true; }
    }
    if (changed) {
      const updates = { inventory: inv };
      if (addSpeed > 0) updates.speedupTimeSec = Math.floor((p.speedupTimeSec || 0) + addSpeed);
      if (addDome > 0) updates.domeTimeSec = Math.floor((p.domeTimeSec || 0) + addDome);
      db.updatePlayer(p.telegramId, updates);
      players++; speedSec += addSpeed; domeSec += addDome;
    }
  }
  db.setSetting(SCROLL_POOL_MIGRATION_KEY, new Date().toISOString());
  console.log(`[SCROLL-POOL-MIGRATION] Done: players=${players} +speedupSec=${speedSec} +domeSec=${domeSec} itemsDeleted=${itemsDeleted}`);
  return { players, speedSec, domeSec, itemsDeleted };
}

// Owner/Olegka 2026-08-07: fold the LAST remaining speed-up type — production
// ("Добыча", ×2 resources) boost items — into the SAME universal speed-up pool,
// so the Warehouse "Boosts" tab can show ONLY two clock pools (speed-up + dome).
// 1 item-second → 1 pool-second, identical to the scroll migration above. This
// is intentionally a SEPARATE, once-guarded key because the scroll migration
// (which skipped production) already ran. ECONOMY NOTE: pooled hours are
// exchangeable for gold (100/h), so this makes production boosts cash-outable —
// keep gated behind owner confirmation before deploy.
const PROD_BOOST_POOL_MIGRATION_KEY = 'prod_boost_pool_migration_2026_08_07';
export function runProdBoostPoolMigrationIfNeeded() {
  const done = db.getSetting(PROD_BOOST_POOL_MIGRATION_KEY);
  if (done) { console.log(`[PROD-BOOST-POOL-MIGRATION] Skipped (done ${done})`); return { skipped: true }; }
  const allPlayers = db.getAllPlayers ? db.getAllPlayers() : [];
  let players = 0, speedSec = 0, itemsDeleted = 0;
  for (const p of allPlayers) {
    if (!p || !p.telegramId) continue;
    const inv = { ...(p.inventory || {}) };
    let addSpeed = 0, changed = false;
    for (const [itemId, count] of Object.entries(inv)) {
      if (!(count > 0)) continue;
      const cfg = ITEM_CONFIG[itemId];
      if (!cfg || !(cfg.seconds > 0)) continue;
      if (cfg.type === 'boost' && cfg.subtype === 'production') { addSpeed += cfg.seconds * count; delete inv[itemId]; itemsDeleted += count; changed = true; }
    }
    if (changed) {
      db.updatePlayer(p.telegramId, { inventory: inv, speedupTimeSec: Math.floor((p.speedupTimeSec || 0) + addSpeed) });
      players++; speedSec += addSpeed;
    }
  }
  db.setSetting(PROD_BOOST_POOL_MIGRATION_KEY, new Date().toISOString());
  console.log(`[PROD-BOOST-POOL-MIGRATION] Done: players=${players} +speedupSec=${speedSec} itemsDeleted=${itemsDeleted}`);
  return { players, speedSec, itemsDeleted };
}

// Owner/Olegka 2026-08-07 (follow-up): after the pool migrations above ran, PACKS
// and subscription DAILY REWARDS kept granting dome/boost SCROLLS straight into
// inventory (packs.js used addItems), but the Warehouse "Boosts" tab now shows
// ONLY the two time pools — so those freshly-granted scrolls were invisible and
// unusable ("купола и ускорения не появились" after buying a pack). packs.js is
// now fixed to fold them into the pools going forward; this once-guarded sweep
// recovers the scrolls already sitting in inventories since the earlier
// migrations. 1 item-second → 1 pool-second, identical rule to the scroll sweep.
const POST_PACK_POOL_SWEEP_KEY = 'post_pack_pool_sweep_2026_08_07';
export function runPostPackPoolSweepIfNeeded() {
  const done = db.getSetting(POST_PACK_POOL_SWEEP_KEY);
  if (done) { console.log(`[POST-PACK-POOL-SWEEP] Skipped (done ${done})`); return { skipped: true }; }
  const allPlayers = db.getAllPlayers ? db.getAllPlayers() : [];
  let players = 0, speedSec = 0, domeSec = 0, itemsDeleted = 0;
  for (const p of allPlayers) {
    if (!p || !p.telegramId) continue;
    const inv = { ...(p.inventory || {}) };
    let addSpeed = 0, addDome = 0, changed = false;
    for (const [itemId, count] of Object.entries(inv)) {
      if (!(count > 0)) continue;
      const cfg = ITEM_CONFIG[itemId];
      if (!cfg || !(cfg.seconds > 0)) continue;
      if (cfg.type === 'boost') { addSpeed += cfg.seconds * count; delete inv[itemId]; itemsDeleted += count; changed = true; }
      else if (cfg.type === 'dome') { addDome += cfg.seconds * count; delete inv[itemId]; itemsDeleted += count; changed = true; }
    }
    if (changed) {
      const updates = { inventory: inv };
      if (addSpeed > 0) updates.speedupTimeSec = Math.floor((p.speedupTimeSec || 0) + addSpeed);
      if (addDome > 0) updates.domeTimeSec = Math.floor((p.domeTimeSec || 0) + addDome);
      db.updatePlayer(p.telegramId, updates);
      players++; speedSec += addSpeed; domeSec += addDome;
    }
  }
  db.setSetting(POST_PACK_POOL_SWEEP_KEY, new Date().toISOString());
  console.log(`[POST-PACK-POOL-SWEEP] Done: players=${players} +speedupSec=${speedSec} +domeSec=${domeSec} itemsDeleted=${itemsDeleted}`);
  return { players, speedSec, domeSec, itemsDeleted };
}

// Owner/Olegka 2026-08-07 (follow-up "часы ускорений исчезли — подними бекапы"):
// investigation of pre-migration backups (Aug5/Aug6) showed NO mass loss — dome &
// speed-up hours grew across the board and moved from inventory items into the two
// pools. BUT a few LEGACY speed-up item ids were never in ITEM_CONFIG, so all the
// earlier pool migrations SKIPPED them (getItemConfig → null) AND the Warehouse no
// longer renders an inventory grid — leaving them stranded/invisible/unusable.
// This once-guarded sweep folds those legacy ids into speedupTimeSec (1 sec → 1 sec)
// and removes them. Idempotent: players already cleaned are a no-op (no double credit).
const LEGACY_SPEEDUP_SECONDS = { speedup_5m: 300, speedup_30m: 1800, prod_boost_1h: 3600 };
const LEGACY_SPEEDUP_SWEEP_KEY = 'legacy_speedup_sweep_2026_08_07';
export function runLegacySpeedupSweepIfNeeded() {
  const done = db.getSetting(LEGACY_SPEEDUP_SWEEP_KEY);
  if (done) { console.log(`[LEGACY-SPEEDUP-SWEEP] Skipped (done ${done})`); return { skipped: true }; }
  const allPlayers = db.getAllPlayers ? db.getAllPlayers() : [];
  let players = 0, speedSec = 0, itemsDeleted = 0;
  for (const p of allPlayers) {
    if (!p || !p.telegramId) continue;
    const inv = { ...(p.inventory || {}) };
    let addSpeed = 0, changed = false;
    for (const [itemId, secs] of Object.entries(LEGACY_SPEEDUP_SECONDS)) {
      const count = inv[itemId];
      if (!(count > 0)) continue;
      addSpeed += secs * count; delete inv[itemId]; itemsDeleted += count; changed = true;
    }
    if (changed) {
      db.updatePlayer(p.telegramId, { inventory: inv, speedupTimeSec: Math.floor((p.speedupTimeSec || 0) + addSpeed) });
      players++; speedSec += addSpeed;
    }
  }
  db.setSetting(LEGACY_SPEEDUP_SWEEP_KEY, new Date().toISOString());
  console.log(`[LEGACY-SPEEDUP-SWEEP] Done: players=${players} +speedupSec=${speedSec} itemsDeleted=${itemsDeleted}`);
  return { players, speedSec, itemsDeleted };
}

// Owner/Olegka 2026-08-07 (task from Oleg <ADMIN_TG_ID>, photo: "они переехали в 2 пула,
// но пулы показывают нули — отобрази все часы всем, у кого их не видно"):
// A small set of players ended up with a pool reading 0 even though the LAST
// pre-migration backup (crv-players-20260806-090123.sql) proves they held dome/
// speed-up hours (as inventory scrolls + pool) right before the pool migrations.
// This once-guarded restore credits each such player's pool back UP TO that
// backup entitlement — but ONLY when the pool is CURRENTLY 0 (so we never overwrite
// hours they already have / already spent down to a positive value, and it's
// idempotent). Dome entries for players who had an ACTIVE shield at reconciliation
// time were EXCLUDED (their hours are visible as the live shield timer, not lost).
// Amounts are in seconds, sourced 1:1 from the Aug-6 backup. Economy change,
// owner-authorized. NOTE: never hot-patch via SQL — the live server keeps players
// in an in-memory map and overwrites PG on session save; this boot migration uses
// db.updatePlayer, the only safe path (lesson from the legacy-speedup sweep).
const POOL_ZERO_RESTORE = {"778979232":{"dm":21600},"894230201":{"dm":21600},"929566139":{"dm":64800},"949451211":{"dm":21600},"1048413256":{"dm":43200},"1062347927":{"dm":21600},"1175694336":{"dm":21600},"1219015053":{"sp":300},"1233808257":{"dm":21600},"1311301340":{"dm":14400},"1373346337":{"dm":64800},"1522903745":{"dm":64800},"1734639458":{"dm":64800},"2114689886":{"dm":21600},"2141348999":{"dm":201600},"5145904635":{"dm":108000},"5245962371":{"sp":107177},"8372336223":{"dm":64800},"6782924064":{"dm":64800},"5349790269":{"dm":64800},"7953230040":{"dm":64800},"5939574788":{"dm":64800},"7323200615":{"dm":64800},"8437048755":{"dm":64800},"6172271636":{"dm":28800},"6986220407":{"dm":21600},"5498273503":{"dm":21600},"6952895275":{"dm":21600},"5684265298":{"dm":21600},"7319914957":{"dm":21600},"8077840140":{"dm":21600},"5513847075":{"dm":21600},"6332518119":{"dm":21600},"8698737196":{"dm":21600},"6869677611":{"dm":21600},"8839697975":{"dm":21600},"8256393038":{"sp":11400},"5181008238":{"sp":900}};
const POOL_ZERO_RESTORE_KEY = 'pool_zero_restore_2026_08_07';
export function runPoolZeroRestoreIfNeeded() {
  const done = db.getSetting(POOL_ZERO_RESTORE_KEY);
  if (done) { console.log(`[POOL-ZERO-RESTORE] Skipped (done ${done})`); return { skipped: true }; }
  let players = 0, speedSec = 0, domeSec = 0;
  for (const [id, r] of Object.entries(POOL_ZERO_RESTORE)) {
    const p = db.getPlayer(id);
    if (!p) continue;
    const updates = {};
    // Only restore a pool that is CURRENTLY zero — never clobber existing hours.
    if (r.sp > 0 && !(p.speedupTimeSec > 0)) { updates.speedupTimeSec = Math.floor(r.sp); speedSec += r.sp; }
    if (r.dm > 0 && !(p.domeTimeSec > 0)) { updates.domeTimeSec = Math.floor(r.dm); domeSec += r.dm; }
    if (Object.keys(updates).length) { db.updatePlayer(id, updates); players++; }
  }
  db.setSetting(POOL_ZERO_RESTORE_KEY, new Date().toISOString());
  console.log(`[POOL-ZERO-RESTORE] Done: players=${players} +speedupSec=${speedSec} +domeSec=${domeSec}`);
  return { players, speedSec, domeSec };
}

// Owner/Olegka 2026-08-07 (task from Oleg <ADMIN_TG_ID>, photo re @progress777man /
// "Progress👑" 769793738: "было столько-то часов куполов и ускорений — куда пропали?
// верни всем, кто потерял"). ROOT CAUSE FOUND (previous sessions missed it): before
// the Aug-7 pool re-denomination the spendable hour pools lived in `player.domeHours`
// and `player.speedupHours` (HOURS). When the code switched the pools to
// `player.domeTimeSec` / `player.speedupTimeSec` (SECONDS), NO migration carried the
// old hour balances over — none of the earlier pool migrations (scroll/prodboost/
// legacy-speedup/pool-zero) ever touch *Hours, they only fold inventory ITEMS. So
// every player who had accumulated dome/speed-up hours in the old system saw them
// vanish (fields orphaned, unread by any current code — confirmed by grep). E.g.
// 769793738 still holds domeHours=19044, speedupHours=25090 — exactly the "19000+
// куполов / 25000+ ускорений" the player reported. 761 players hold orphaned domeHours,
// 747 hold speedupHours.
//
// This once-guarded migration credits each orphaned *Hours balance back into the live
// *TimeSec pool (×3600, ADDED on top of whatever new-system hours they have now — those
// are unrelated post-update activity), then ZEROES the source *Hours fields so it can
// never be applied twice (double safety beyond the once-guard). Economy change,
// owner-authorized (Oleg's task = owner's). No TON movement. Uses db.updatePlayer only.
const LEGACY_HOURS_TO_POOL_KEY = 'legacy_hours_to_pool_migration_2026_08_07';
export function runLegacyHoursToPoolIfNeeded() {
  const done = db.getSetting(LEGACY_HOURS_TO_POOL_KEY);
  if (done) { console.log(`[LEGACY-HOURS→POOL] Skipped (done ${done})`); return { skipped: true }; }
  let players = 0, speedSec = 0, domeSec = 0;
  for (const p of Object.values(db.data.players || {})) {
    const id = p.telegramId || p.id;
    const dh = Number(p.domeHours) || 0;
    const sh = Number(p.speedupHours) || 0;
    if (dh <= 0 && sh <= 0) continue;
    const updates = {};
    if (dh > 0) {
      const add = Math.round(dh * 3600);
      updates.domeTimeSec = Math.floor((p.domeTimeSec || 0) + add);
      updates.domeHours = 0;
      domeSec += add;
    }
    if (sh > 0) {
      const add = Math.round(sh * 3600);
      updates.speedupTimeSec = Math.floor((p.speedupTimeSec || 0) + add);
      updates.speedupHours = 0;
      speedSec += add;
    }
    db.updatePlayer(id, updates);
    players++;
  }
  db.setSetting(LEGACY_HOURS_TO_POOL_KEY, new Date().toISOString());
  console.log(`[LEGACY-HOURS→POOL] Done: players=${players} +domeSec=${domeSec} (${Math.round(domeSec/3600)}h) +speedupSec=${speedSec} (${Math.round(speedSec/3600)}h)`);
  return { players, speedSec, domeSec };
}

export { BOT_PREFIX };
