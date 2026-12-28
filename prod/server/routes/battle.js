import { faucetClosed, faucetOpen } from '../faucets.js'; // РАЗДАЧИ-1212
import { liveTryStart } from '../live-battle.js'; // живая оборона 17.12
import { liveSideCfg } from './td3.js';
import { Router } from 'express';
import db from '../db.js';
import { tt } from '../_ticktimer.js';
import { getTroopStats, getArmyPower, completeTraining, TROOP_CONFIG } from '../troops.js';
import { getResearchBonuses } from '../research.js';
import { getHeroBonuses, getPlayerHeroBonuses } from '../heroes.js';
import { simulateBattle, calculateRewards, calculatePvPRewards, calculateLosses, counterPowerAdvantage, armyCounterScore, COUNTER_MATRIX, BATTLE_CONFIG, spreadLossesByCounter } from '../battle.js';
import { waveTryOpen, waveDeploy, waveFinish } from '../wave-battle.js'; // бой пачками 17.12 (Дрон)
// PROD (2026-09-11, Олег/Дрон): формула боя v2.0 (документ Дрона, обкатана на стейдже). Гейт env
// BATTLE_FORMULA_V2 — только PvP: победитель через R=effPower(A→B)/effPower(B→A)
// с серой зоной 0.95..1.05 (отдаётся симуляции) вместо авто-побед 1.5×/1.2×.
import { resolveBattle as resolveBattleV2, armyShares as v2ArmyShares, counterVsComposition as v2CounterVsComposition } from '../crownville-battle-v2.js';
const BATTLE_FORMULA_V2 = process.env.BATTLE_FORMULA_V2 === '1' || process.env.BATTLE_FORMULA_V2 === 'true';
// v2.1 (Дрон, 2026-09-11 «не учитываем некоторые прокачки»): прокачка обеих сторон
// передаётся в формулу. Слои прода (герой+клан+артефакты/NFT — аддитивно между собой,
// боевые исследования — отдельный множитель, владелец 2026-09-03) сворачиваем в
// perType по каждому типу войск, чтобы unitPowerBuffed() v2.1 давал ровно те же
// atk/def/hp, что getTroopStats(). donate — «сила от TON» как % к силе армии
// (прод прибавляет её абсолютом: (army+donor)/army). fort — % крепости защитника
// (крепость в v2.1); global — тот же % крепости у атакующего (паритет Олега 2026-08-12).
function v2BonusesFor(researchBonuses, heroBonuses, clanBonuses, extra = {}) {
  const rb = researchBonuses || {};
  const pool = [heroBonuses || {}, clanBonuses || {}];
  const sumPool = (k) => pool.reduce((s, src) => s + (Number(src[k]) || 0), 0);
  const rget = (k) => Number(rb[k]) || 0;
  const perType = {};
  for (const t of ['infantry', 'archers', 'cavalry', 'catapults']) {
    const layer = (stat) => ((1 + (sumPool(`all_troops_${stat}_pct`) + sumPool(`${t}_${stat}_pct`)) / 100)
      * (1 + (rget(`all_troops_${stat}_pct`) + rget(`${t}_${stat}_pct`)) / 100) - 1) * 100;
    perType[t] = { atk: layer('atk'), def: layer('def'), hp: layer('hp') };
  }
  return { perType, donate: Number(extra.donate) || 0, global: Number(extra.global) || 0, fort: Number(extra.fort) || 0 };
}
import { BUILDING_CONFIG, getBuildingIcon, getTownhallBonus, calcCityStats, getWarehouseCapacity, getDamagePenalty, calcRepairCost, getFortressData, estimateFortressDefenseBonus, playerDonorPower, getLeagueIndexMap, canAttackByLeague, isHighLeagueIndex, getLeagueMeta } from '../game.js';
import {
  findOpponent, activateDome, activateAutoDome, removeDome, getDomeStatus,
  isPvPCooldown, markPvPAttacked, getPvPPairCooldownRemaining, recordPvPPairAttack,
  reserveScoutTarget, isScoutReservedByOther, releaseScoutReservationsBy, releaseScoutTarget,
  DOME_DURATION, MIN_ATTACKABLE_TROOPS, MIN_RAID_LOOT, lootScoreOf,
} from '../bots.js';
import { applyDrop, RARITY_COLORS, RARITY_NAMES } from '../loot.js';
import { ARTIFACT_CONFIG, newArtifactInstance, pickRandomArtifactKind } from '../artifacts.js';
import { addToClanTreasury, getClanForPlayer } from '../clan.js';
import { getClanBonuses } from '../clan-research.js';
import { getVipBattleLootBonus } from '../vip.js';
import { removeItems } from '../items.js';
import { getKingForBattle, canAttackKing, recordKingAttack, getKingTreasuryBalance, crownNewKing, setKingBattleLock, clearKingBattleLock, storeKingBattleReplay, getKingBattleReplay, KING_STATS, KING_TROOPS_DEFAULT, KING_TREASURY_REWARD_PCT, getReigningKing, getKingBaseTroops, setGlobalKingCooldown, grantDefenseShield } from '../king.js';
import { broadcastNewKing, broadcastSiegeStart, broadcastSiegeFailed } from '../notifications.js';
import { getKingReinforcementPool, getReinforcementsByPlayer, contributeReinforcements, withdrawReinforcements, distributeDefenseLosses, returnAllReinforcements } from '../king-reinforcements.js';
import { onKingBattleResolved } from '../clan-war.js';
import { UNIT_WEIGHTS } from '../army-cap.js';
import { getNftReliktThumb, getNftReliktShieldThumb, getNftReliktUrl, hasNftRelikt, hasNftReliktSword, hasNftReliktShield, reliktEquippedOnHero, isReliktKindActive, activeReliktKindOf, NFT_SHIELD_ENDURANCE, NFT_SHIELD_BREAK_EVERY, NFT_SHIELD_HIDE_SEC, NFT_SHIELD_SWORD_HIDE_SEC } from '../nft-relikt.js';
import { getSkinboxThumb } from '../skinbox.js';
import { getClanSiegePool, contributeToPool, withdrawFromPool, canInitiateSiege, distributeLosses, applySiegeLosses, returnAllTroopsForClan, calculateROI, registerSiegeQueue, removeSiegeQueue, isSiegeQueueTop, getSiegeQueue } from '../siege-pool.js';
import { isDemo, assertNotDemo } from '../demo.js';
import { creditSystem } from '../system-treasury.js';
import { captchaEnabled, hasValidPass, consumePass, newChallenge, solveChallenge, getCaptchaBanRemaining } from '../captcha.js';
import { isVasiliskGuarded, isWalkerFrozen } from '../walkers.js';
import { isWinter, isWarm, isTroopMutiny, getTroopRationDailyEggCost, getTotalTroopsFor } from '../winter.js';
import { listRuins, raidRuin } from '../ruins-raid.js';

const router = Router();

// Sum of general defense/hp % bonuses from a bonus bag (heroes / research /
// clan). These actually apply to every defender troop via getTroopStats() —
// so showing them in scout card makes the "+X%" number match reality.
// Counter-info for the battle RESULT screen (2026-09-02, Dron/owner: «20M
// проигрывает 15.5M — чудеса»). Same shape as the scout card's counterInfo so
// the client can reuse <CounterWarning>. Explains a loss to a counter WHERE the
// player sees it (not only in the expandable report). adv<1 = my composition is
// hard-countered -> I bleed far more than raw power suggests (e.g. катапульты
// против конницы: кав->кат x3.0, кат->кав x0.15).
function buildCounterInfo(myTroops, defTroops) {
  const TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
  const LBL = { infantry: 'пехота', archers: 'лучники', cavalry: 'конница', catapults: 'катапульты' };
  const defTotal = TYPES.reduce((n, t) => n + (Number(defTroops && defTroops[t]) || 0), 0);
  const myTotal = TYPES.reduce((n, t) => n + (Number(myTroops && myTroops[t]) || 0), 0);
  if (defTotal <= 0 || myTotal <= 0) return null;
  let defMainType = 'infantry', defMainCnt = -1;
  for (const t of TYPES) { const c = Number(defTroops[t]) || 0; if (c > defMainCnt) { defMainCnt = c; defMainType = t; } }
  let recType = defMainType, recMult = 0;
  for (const t of TYPES) { const m = COUNTER_MATRIX[t] && COUNTER_MATRIX[t][defMainType] != null ? COUNTER_MATRIX[t][defMainType] : 1; if (m > recMult) { recMult = m; recType = t; } }
  let myMainType = 'infantry', myMainCnt = -1;
  for (const t of TYPES) { const c = Number(myTroops[t]) || 0; if (c > myMainCnt) { myMainCnt = c; myMainType = t; } }
  const adv = counterPowerAdvantage(myTroops, defTroops);
  let worst = null, worstMult = 1.35;
  for (const t of TYPES) { const m = COUNTER_MATRIX[t] && COUNTER_MATRIX[t][myMainType] != null ? COUNTER_MATRIX[t][myMainType] : 1; if (m > worstMult && (Number(defTroops[t]) || 0) > 0) { worstMult = m; worst = t; } }
  return {
    adv: Math.round(adv * 100) / 100,
    disadvantaged: adv < 0.85,
    advantaged: adv > 1.18,
    defMainType, defMainLabel: LBL[defMainType],
    defMainPct: Math.round((defMainCnt / defTotal) * 100),
    recType, recLabel: LBL[recType],
    myMainType, myMainLabel: LBL[myMainType],
    myMainCounteredBy: worst ? LBL[worst] : null,
  };
}

function calcDefenseBonusPct(bag) {
  if (!bag || typeof bag !== 'object') return 0;
  const sum = (bag.all_troops_def_pct || 0) + (bag.all_troops_hp_pct || 0);
  return Math.round(sum * 10) / 10;
}

const _playerLocks = new Set();
function acquirePlayerLock(tid) {
  if (_playerLocks.has(tid)) return false;
  _playerLocks.add(tid);
  return true;
}
function releasePlayerLock(tid) { _playerLocks.delete(tid); }

function getAuthTelegramId(req) {
  return req.telegramId || null;
}

const TROOP_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
const lastBattleTime = {};
const pendingBattles = new Map();

// ── Суточный счётчик побед для «билетов» на рынок (Дрон 20.12.2026) ──────────
// Лоты на продажу открываются за победы ЗА СУТКИ (календарные, МСК), а не за всё
// время. battlesWonToday хранит победы текущих суток, battlesWonDayKey — ключ дня
// (YYYY-MM-DD по МСК). market.js getDailyWins читает эти же поля; при смене суток
// старый счётчик обнуляется сверкой ключа.
function mskDayKey(tsSec) {
  return new Date((tsSec + 3 * 3600) * 1000).toISOString().slice(0, 10); // МСК = UTC+3, без перехода
}
function dailyWinFields(player, tsSec) {
  const key = mskDayKey(tsSec);
  const same = !!(player && player.battlesWonDayKey === key);
  return { battlesWonToday: (same ? (player.battlesWonToday || 0) : 0) + 1, battlesWonDayKey: key };
}

// ── «Список обидчиков» / revenge ─────────────────────────────────────────────
// Обидчик = тот, кто НАПАЛ на тебя и пробил твою оборону (только защита!).
// Свой проигранный поход обидчиком НЕ делает — иначе месть (обходит суточный
// лимит и пар-кулдаун) позволяла бесконечно долбить одну цель (Дрон/Олег
// 2026-08-27). Храним максимум 10 последних на player.offenders (по одному на
// id, самый свежий — в конце). За фикс. цену — разовая «схватка отмщения»:
// обычные суточные лимиты/пар-кулдаун не мешают, но цель после удара уходит из
// списка и при проигрыше реванша НЕ возвращается.
const OFFENDERS_MAX = 10;
const REVENGE_GOLD_PRICE = 10000;
const REVENGE_TON_PRICE = 0.01; // внутриигровой TON-баланс (player.tons), сток — не вывод

// Доля «склада грабежа» (lootVault), которую победитель забирает за ОДИН проигрыш
// защиты (Olegka 2026-08-15). Раньше выгребался ВЕСЬ склад целиком (100%) — из-за
// разового посева 5% балансов при миграции 14.08 у ветеранов за один бой уходило
// разом ~85k+ ресурсов («я столько не терял за 5 месяцев»). Берём только часть,
// чтобы одна проигранная оборона не обнуляла весь накопленный склад.
const PVP_LOOT_VAULT_GRAB_PCT = 0.25;

// Olegka 2026-08-23: TON из «склада грабежа» тоже грабится при пробитии обороны.
// TON, которые капают защитнику за оборону (rollDefenseTonDrop → lootVault.tons),
// могут быть вынесены нападающим (эмиссия/сток внутри-игрового TON-баланса
// player.tons, НЕ вывод/не кошелёк — в рамках игровой экономики).
// Olegka 2026-08-28: доля выноса поднята 5%→15% (жалоба «повысили TON в PvP, а даёт
// ноль»), и держателю НАДЕТОГО меча-реликта грабёж TON тоже ×2 (как обещано в
// анонсе «двойная добыча из вражеского Склада Грабежа»).
const PVP_LOOT_VAULT_TON_GRAB_PCT = 0.15;
const PVP_LOOT_VAULT_TON_SWORD_MULT = 2;

// Купол новичка (Olegka 2026-08-15): новый аккаунт НЕ грабится вообще — но не
// дольше месяца. Olegka 2026-08-24: купол ДЕРЖИТСЯ весь месяц, даже если новичок
// сам вышел в PvP и грабит других — выход в PvP больше НЕ снимает купол (раньше
// снимал по p.pvpEntered). Новички до месяца грабят без пробития собственного купола.
const NEWBIE_SHIELD_SEC = 30 * 24 * 3600;
// Дрон 2026-09-29: лиговый гейт разведки/атаки выключен — всех без купола видят все.
const SCOUT_LEAGUE_GATE = false;
const NEW_ACCT_CUTOFF_SEC = Math.floor(new Date('2026-08-01T00:00:00Z').getTime() / 1000);
function newbieShielded(p, now) {
  if (!p || p.isBot || !p.createdAt) return false;
  if ((now - p.createdAt) >= NEWBIE_SHIELD_SEC) return false; // старше месяца — щита нет
  return true; // купол новичка держится весь месяц, PvP-выход его не снимает
}

// Защита новичка от «китов» (Дрон/Олег 2026-08-24): даже ПОСЛЕ выхода в PvP
// реальный аккаунт младше месяца НЕЛЬЗЯ атаковать тому, чья боевая сила кратно
// (× NEWBIE_DEF_MAX_ATK_POWER_MULT) превосходит силу новичка. Жалоба: «зашёл,
// ограбил нищего по совету Олега — а меня тут же срезал топ (8.9k против 4.8M)».
// Ровня (в пределах множителя) по-прежнему дерётся с новичком; СВОЯ атака новичка
// ничем не ограничена — он грабит нищих как и раньше, но киты его не выносят.
const NEWBIE_DEF_MAX_ATK_POWER_MULT = 8;
const NEWBIE_DEF_MIN_POWER_FLOOR = 5000; // пол силы новичка, чтоб 0-армия не крылась ото ВСЕХ
function newbieOutmatched(target, attackerPower, now) {
  if (!target || target.isBot || !target.createdAt) return false;
  if ((now - target.createdAt) >= NEWBIE_SHIELD_SEC) return false; // старше месяца — не новичок
  if (!(attackerPower > 0)) return false;
  const tPow = Math.max(getArmyPower(target.troops || {}, {}, {}), NEWBIE_DEF_MIN_POWER_FLOOR);
  return attackerPower > tPow * NEWBIE_DEF_MAX_ATK_POWER_MULT;
}

// ── «Белый флаг»: заброшенные королевства (Олег 2026-08-17) ─────────────────
// Демо-аккаунты (не оплатившие стартер) с ратушей ур.1 старше 60 дней — их ~5060.
// Раньше они были невидимы в PvP: их прятал И демо-гейт, И фильтр «мёртвых TH1».
// Олег: такие ДОЛЖНЫ попадаться в разведке и, если в башнях остался гарнизон,
// он выходит навстречу нападающим (гарнизон и так спавнится в обороне боя, как
// только базу можно атаковать). Над замком поднят белый флаг — маркер заброшки.
// Olegka 2026-08-28: «белые флаги в PvP больше не нужны — убери их из PvP».
// Механику «белого флага» над заброшенными демо-королевствами отключаем: функция
// всегда возвращает false, поэтому демо-TH1-заброшки снова НЕ попадаются в разведке
// (их прячут демо-гейт и фильтр «мёртвых TH1»), а бейдж 🏳️ на карточке не появляется.
// Сами never-donate-заброшки «забываются» boot-миграцией (см. db.js). Оставляю функцию
// на месте (все её вызовы дают whiteFlag=false), чтобы не трогать логику разведки/боя.
const ABANDONED_KINGDOM_AGE_SEC = 60 * 24 * 3600;
function isAbandonedKingdom(_p, _thLevel, _now) {
  return false;
}

// ── Реликт «в слоте» под аватаркой героя: меч/щит считается в PvP ТОЛЬКО когда
// надет на героя (Олег 2026-08-18). Не надет — боевого эффекта нет. Аренда
// переносит владение (оверлей nft-relikt), а надетость проверяется у текущего
// держателя (владельца или арендатора) по его собственному игроку.
const swordEquipped  = (p) => isReliktKindActive(p, 'sword', p ? [p.username, p.basiliskLinkUsername] : []);
// Активный реликт игрока для ОТОБРАЖЕНИЯ (разведка/рамки): 'sword' | 'shield' | null.
const reliktKindOf = (p) => (p ? activeReliktKindOf(p, [p.username, p.basiliskLinkUsername]) : null);
const shieldEquipped = (p) => isReliktKindActive(p, 'shield', p ? [p.username, p.basiliskLinkUsername] : []);

// ── Меч NFT Relikt против щитов (Олег, 2026-08-16) ──────────────────────────
// Меч пробивает щиты (см. nft-relikt.js «цифры превосходства»). Возвращает
// решение для попытки атаки владельца меча по цели-человеку. НИЧЕГО не мутирует
// (счётчики пишутся в /start при коммите/блоке). day — ключ суток MSK.
//   { kind: 'none' }               — щита нет / не владелец меча → обычная логика
//   { kind: 'held', hits, of, attackers } — NFT-щит выдержал удар РАЗНОГО мечника
//   { kind: 'held', dup: true }    — тот же мечник уже бил сегодня — не засчитан
//   { kind: 'nft_break', attackers }— 3-й РАЗНЫЙ мечник: NFT-щит рушится, грабёж 1/сутки
//   { kind: 'nft_robbed' }         — NFT-щит уже пробит сегодня (1/сутки) → блок
//   { kind: 'pierce_normal' }      — обычный щит пробивается мечом (bypass dome)
//   { kind: 'pierce_used' }        — обычный щит этой цели уже пробит сегодня → блок
function resolveSwordAttack(attacker, target, now, day) {
  // Меч считается только НАДЕТЫМ в слот нападающего (Олег 2026-08-18).
  if (!swordEquipped(attacker) || !target || target.isBot) return { kind: 'none' };

  // Цель носит НАДЕТЫЙ ЩИТ NFT Relikt — рушится на 3-м РАЗНОМ мечнике за сутки (Олег 2026-08-18).
  // Считаем РАЗНЫХ нападающих, а не число нажатий: один мечник = один удар.
  if (shieldEquipped(target)) {
    const sameDay = target.swordShieldDay === day;
    const attackers = sameDay && Array.isArray(target.swordShieldAttackers) ? target.swordShieldAttackers : [];
    const robbed = sameDay ? !!target.swordShieldRobbed : false;
    if (robbed) return { kind: 'nft_robbed' };
    const aid = String(attacker.telegramId);
    // Тот же мечник уже бил щит сегодня — удар отражён, но НЕ засчитан (нужны РАЗНЫЕ).
    if (attackers.includes(aid)) return { kind: 'held', hits: attackers.length, of: NFT_SHIELD_ENDURANCE, dup: true };
    const next = [...attackers, aid];
    if (next.length < NFT_SHIELD_ENDURANCE) return { kind: 'held', hits: next.length, of: NFT_SHIELD_ENDURANCE, attackers: next };
    return { kind: 'nft_break', attackers: next };
  }

  // Обычный щит (купол / новичок) — меч пробивает, но 1 раз в сутки на цель.
  // Лимит «1/сутки на цель» проверяется в /start по логу на стороне атакующего.
  const hasNormalShield = (!!target.domeExpiresAt && target.domeExpiresAt > now) || newbieShielded(target, now);
  if (!hasNormalShield) return { kind: 'none' };
  return { kind: 'pierce_normal' };
}

// Пробивал ли владелец меча этот обычный щит уже сегодня (лог на стороне атакующего).
function swordAlreadyPiercedToday(attacker, targetId, day) {
  if (!attacker || attacker.swordPierceDay !== day) return false;
  return Array.isArray(attacker.swordPierceTargets) && attacker.swordPierceTargets.includes(String(targetId));
}

// Возвращает новый массив offenders: убирает прежнюю запись про этого же id и
// дописывает свежую в конец, обрезая до OFFENDERS_MAX.
function pushOffender(existing, offender) {
  const list = Array.isArray(existing) ? existing.slice() : [];
  const filtered = list.filter(o => o && String(o.id) !== String(offender.id));
  filtered.push(offender);
  while (filtered.length > OFFENDERS_MAX) filtered.shift();
  return filtered;
}

// Artifact drops from battles. Balanced to be rare but exciting — epic only from PvP
// wins, legendary never drops (only forged/admin/NFT).
// 2026-07-01: rare/epic drops cut ~3× (Oleg/owner feedback) — epics feed the
// forge chain to legendaries; too many legendaries flooded the market. Common /
// uncommon left as-is (early-game "wow" moments). Legendary never drops.
const ARTIFACT_DROP_TABLE = {
  battleWin_pve: { common: 0.05,  uncommon: 0.015, rare: 0.001,  epic: 0,       legendary: 0 },
  battleWin_pvp: { common: 0.07,  uncommon: 0.025, rare: 0.0025, epic: 0.0005,  legendary: 0 },
};
function rollArtifactDrop(mode) {
  // Olegka 2026-08-18: артефакты снова выпадают из боёв «как раньше» (после
  // глобального отключения 2026-08-16). Возвращён исходный дроп по таблице.
  const table = ARTIFACT_DROP_TABLE[mode];
  if (!table) return null;
  if (!table) return null;
  const rarities = Object.entries(table).filter(([, p]) => p > 0);
  for (const [rarity, prob] of rarities) {
    if (Math.random() < prob) {
      const candidates = Object.values(ARTIFACT_CONFIG).filter((a) => a.rarity === rarity);
      if (!candidates.length) return null;
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      return newArtifactInstance(pick.kind, 'battle');
    }
  }
  return null;
}

// Olegka 2026-08-19: выпадение артефактов за УЧАСТИЕ в PvP (любой бой — победа или
// поражение). Всем участникам PvP капает обычный (common) артефакт с шансом ниже;
// новичкам (аккаунт младше 30 дней) вдобавок капает НЕОБЫЧНЫЙ (uncommon) артефакт —
// ~10 штук на 100 боёв (10% за бой).
const PVP_PARTICIPATION_COMMON_CHANCE = 0.15; // обычный артефакт за участие в PvP
const NEWBIE_PVP_UNCOMMON_CHANCE = 0.10;      // новичкам: 10 необычных на 100 боёв

// Новичок для целей дропа — реальный аккаунт младше 30 дней (тот же порог, что и
// у купола новичка NEWBIE_SHIELD_SEC).
function isNewbiePlayer(p, now) {
  if (!p || p.isBot || !p.createdAt) return false;
  return (now - p.createdAt) < NEWBIE_SHIELD_SEC;
}

// Выдать игроку один случайный артефакт заданной редкости; мутирует
// player.artifactInventory и возвращает дескриптор для показа на экране боя
// (та же форма, что и common-дроп в loot.js) или null.
function grantArtifactDrop(player, rarity, source) {
  const kind = pickRandomArtifactKind(rarity);
  if (!kind) return null;
  const inst = newArtifactInstance(kind, source);
  if (!inst) return null;
  if (!Array.isArray(player.artifactInventory)) player.artifactInventory = [];
  player.artifactInventory.push(inst);
  const cfg = ARTIFACT_CONFIG[kind] || {};
  return {
    isArtifact: true, kind, instanceId: inst.instanceId, rarity,
    type: 'artifact', name: cfg.name || kind, icon: cfg.icon || '🗡️',
    color: RARITY_COLORS[rarity] || '#b0b0b0', rarityName: RARITY_NAMES[rarity] || 'Common',
  };
}

// TON падает ТОЛЬКО в двух последних (высших) лигах — платиновой (idx 4) и
// высшей (idx 5) — и только за ПОБЕДУ (Olegka 2026-08-20). Это делает TON
// призом за настоящую конкуренцию наверху, а не «размазанным» по всем боям.
const PVP_BONUS_MIN_DEF_RATIO = 0.10; // ZEROBONUS-2112: бонус за бой только против соперника ≥10% силы
// WEAKBONUS-2712 (Олег 27.12): за победу над слабым/пустым аккаунтом — малый бонус:
// ресы ×0.25, яйца/ускорение/купол урезаны, TON нет; не больше 10 таких бонусов в сутки (МСК).
const PVP_WEAK_BONUS_PER_DAY = 100; // WEAK100-2812 (Олег 28.12): 10→100, голду есть куда тратить
const PVP_WEAK_BONUS_RES_MULT = 0.25;
const TON_DROP_MIN_LEAGUE_IDX = 4; // 6 лиг: [нищая0,бронза1,серебро2,золото3,платина4,высшая5]

// Olegka 2026-08-20: пересмотр PvP-дропа под «доходы дома». Казна (SYSTEM)
// зарабатывает ~100–250 TON/день и ~25M золота/день, поэтому мягкие плюшки
// (яйца/ускорители/купол) отдаём щедро всем участникам PvP и масштабируем по
// лиге (сильные лиги — больше плюшек), а реальный TON держим редким и ТОЛЬКО в
// двух высших лигах за победу. Небольшой баннер о выпавшем бонусе показывает клиент.
//
// leagueIdx — индекс лиги атакующего (0 нищая … 5 высшая), -1 если нет лиги/бот.
function rollPvpBonusDrops({ win = false, sword = false, leagueIdx = -1 } = {}) {
  const b = { tons: 0, eggs: 0, speedupSec: 0, domeSec: 0, res: null };

  // Лиговый масштаб плюшек: нищая ×1.0 … высшая ×1.75 (по +15% за лигу).
  // Боты/без лиги считаем как базовую (нищую).
  const tier = leagueIdx < 0 ? 0 : leagueIdx;
  const scale = 1 + tier * 0.15;

  // Ресурсы (Olegka 2026-08-20): ресы падают рандомно ЗА PvP-БОИ (перенесено с
  // «дропа за переход в лигу» — теперь переход даёт Сундук, а ресы капают тут).
  // Победа щедрее участия; масштаб по лиге. Суммы небольшие — на тысячах боёв
  // не должны разгонять инфляцию. Падает случайный набор из 1–4 ресурсов.
  if (Math.random() < (win ? 0.6 : 0.35)) {
    const winMult = win ? 1 : 0.4;
    const res = {};
    for (const r of ['gold', 'food', 'wood', 'ore']) {
      if (Math.random() < 0.5) {
        const baseAmt = r === 'gold'
          ? (200 + Math.floor(Math.random() * 1300))   // золото 200..1500
          : (150 + Math.floor(Math.random() * 900));   // прочее 150..1050
        const amt = Math.floor(baseAmt * scale * winMult);
        if (amt > 0) res[r] = amt;
      }
    }
    if (Object.keys(res).length > 0) b.res = res;
  }

  // Яйца Василиска: 50% × 1..3 (× лиговый масштаб). ~1 яйцо/бой в базе.
  if (Math.random() < 0.5) b.eggs = Math.round((1 + Math.floor(Math.random() * 3)) * scale);
  // Ускорители в пул (speedupTimeSec): 60% × 1..5 мин (× масштаб).
  if (Math.random() < 0.6) b.speedupSec = Math.round((1 + Math.floor(Math.random() * 5)) * scale) * 60;
  // Купол в пул (domeTimeSec): 60% × 1..5 мин (× масштаб).
  if (Math.random() < 0.6) b.domeSec = Math.round((1 + Math.floor(Math.random() * 5)) * scale) * 60;

  // TON: только за ПОБЕДУ и только в двух высших лигах (платина/высшая).
  // Высшая лига (5) чуть щедрее платины (4). Держателям НАДЕТОГО меча реликта — ×3 шанс.
  // Olegka 2026-08-22: не более PVP_TON_DROPS_PER_DAY (=5) выпадений TON в сутки,
  // равномерно размазанных по дню (см. pvpTonDropBudgetAllowsNow).
  // Olegka 2026-11-08: плюс общий бюджет TON_DROP_TOTAL_PER_DAY (1 TON/сутки на всех).
  if (win && leagueIdx >= TON_DROP_MIN_LEAGUE_IDX && pvpTonDropBudgetAllowsNow()) {
    const base = leagueIdx >= 5 ? 0.09 : 0.04; // Olegka 2026-08-30: ×1.5 ТОЛЬКО в двух высших лигах (Высшая idx5 / Орден Феникса idx6): 6%→9%; платина (idx4) без изменений 4%
    const tonChance = sword ? base * 3 : base;
    const remaining = tonDropRemainingNow();
    if (remaining > 0.0005 && Math.random() < tonChance) {
      let amt = Math.round((0.10 + Math.random() * 0.20) * 1000) / 1000; // 0.10..0.30 (Olegka 2026-08-27: сумма TON ×2)
      if (amt > remaining) amt = Math.floor(remaining * 1000) / 1000;
      if (amt > 0) b.tons = amt;
    }
  }
  return b;
}

// Постоянный счётчик TON, выпавшего игрокам в PvP (Olegka 2026-08-19). Живёт в
// settings.pvpTonDrops, не теряется при рестарте контейнера. Копим总 итог, число
// выпадений и дневную разбивку (byDay: 'YYYY-MM-DD' → { ton, count }), чтобы легко
// смотреть «за последние N дней». Видно только нам в админке /stats.
const PVP_TON_DROPS_KEY = 'pvpTonDrops';
function bumpPvpTonDrops({ ton = 0, sword = false } = {}) {
  if (!(ton > 0)) return;
  const cur = db.getSetting(PVP_TON_DROPS_KEY) || {
    totalTon: 0, dropCount: 0, swordTon: 0, swordCount: 0, byDay: {}, updatedAt: 0,
  };
  cur.totalTon = +(((Number(cur.totalTon) || 0) + ton).toFixed(6));
  cur.dropCount = (Number(cur.dropCount) || 0) + 1;
  if (sword) {
    cur.swordTon = +(((Number(cur.swordTon) || 0) + ton).toFixed(6));
    cur.swordCount = (Number(cur.swordCount) || 0) + 1;
  }
  const day = new Date().toISOString().slice(0, 10); // YYYY-MM-DD (UTC)
  if (!cur.byDay || typeof cur.byDay !== 'object') cur.byDay = {};
  const d = cur.byDay[day] || { ton: 0, count: 0 };
  d.ton = +(((Number(d.ton) || 0) + ton).toFixed(6));
  d.count = (Number(d.count) || 0) + 1;
  cur.byDay[day] = d;
  cur.updatedAt = Date.now();
  db.setSetting(PVP_TON_DROPS_KEY, cur);
}

// Дневной лимит выпадений TON в PvP и «размазка» их по всему дню (Olegka 2026-08-22).
// Не более PVP_TON_DROPS_PER_DAY штук за календарные сутки (UTC — тот же ключ, что и
// byDay в bumpPvpTonDrops). Чтобы весь дневной бюджет не выпал в первый же час, к
// моменту t разрешаем не больше доли бюджета, пропорциональной прошедшей части суток:
// budgetByNow = ceil(5 × доля_суток) → примерно 1 выпадение каждые ~4.8 часа.
const PVP_TON_DROPS_PER_DAY = 20; // Olegka 2026-08-28: 5→20 (глобальный кап был бутылочным горлышком — топ-игроки почти не видели TON)
function pvpTonDropBudgetAllowsNow() {
  const stats = db.getSetting(PVP_TON_DROPS_KEY);
  const day = new Date().toISOString().slice(0, 10); // YYYY-MM-DD (UTC), как в byDay
  const count = (stats && stats.byDay && stats.byDay[day] && Number(stats.byDay[day].count)) || 0;
  if (count >= PVP_TON_DROPS_PER_DAY) return false;
  const now = new Date();
  const msIntoDay = now.getUTCHours() * 3600000 + now.getUTCMinutes() * 60000
    + now.getUTCSeconds() * 1000 + now.getUTCMilliseconds();
  const frac = msIntoDay / 86400000; // прошедшая доля суток (0..1)
  const budgetByNow = Math.ceil(PVP_TON_DROPS_PER_DAY * frac);
  return count < budgetByNow;
}

// ── TON за победу в ОБОРОНЕ (Olegka 2026-08-23) ──────────────────────────────
// За успешную защиту в двух высших лигах (платина idx4 / высшая idx5) теперь тоже
// капает TON — но НЕ на баланс, а в «склад грабежа» защитника (player.lootVault.tons),
// откуда раз в неделю переливается на основной баланс (см. loot-vault.js). Суммарный
// бюджет — примерно DEFENSE_TON_PER_DAY (2 TON) в сутки на ОБЕ высшие лиги вместе.
// Бюджет размазан по дню (как pvpTonDropBudgetAllowsNow), чтобы не выпал за час.
const DEFENSE_TON_PER_DAY = 4;          // TON/сутки суммарно на обе высшие лиги (Olegka 2026-08-27: ×2, было 2)
const DEFENSE_TON_KEY = 'defenseTonDrops';
function defenseTonDroppedToday() {
  const stats = db.getSetting(DEFENSE_TON_KEY);
  const day = new Date().toISOString().slice(0, 10); // YYYY-MM-DD (UTC), как в byDay
  return (stats && stats.byDay && stats.byDay[day] && Number(stats.byDay[day].ton)) || 0;
}
function defenseTonBudgetByNow() {
  const now = new Date();
  const msIntoDay = now.getUTCHours() * 3600000 + now.getUTCMinutes() * 60000
    + now.getUTCSeconds() * 1000 + now.getUTCMilliseconds();
  return DEFENSE_TON_PER_DAY * (msIntoDay / 86400000); // сколько TON «разрешено» к этому моменту
}
// Сколько TON капнуть за победу в обороне (0 — не капает). Учитывает лигу, шанс,
// дневной бюджет и его размазку по времени суток.
function rollDefenseTonDrop(leagueIdx) {
  if (!(leagueIdx >= TON_DROP_MIN_LEAGUE_IDX)) return 0;
  const already = defenseTonDroppedToday();
  const remaining = Math.min(DEFENSE_TON_PER_DAY - already, defenseTonBudgetByNow() - already, tonDropRemainingNow());
  if (remaining <= 0.0005) return 0;
  const chance = leagueIdx >= 5 ? 0.45 : 0.20; // Olegka 2026-08-30: ×1.5 ТОЛЬКО в двух высших лигах (Высшая idx5 / Орден Феникса idx6): 30%→45%; платина (idx4) без изменений 20%
  if (Math.random() >= chance) return 0;
  let amt = Math.round((0.06 + Math.random() * 0.18) * 1000) / 1000; // 0.06..0.24 (Olegka 2026-08-27: сумма TON ×2)
  if (amt > remaining) amt = Math.floor(remaining * 1000) / 1000;
  return amt > 0 ? amt : 0;
}

// Olegka 2026-11-08: «выпадение TON 1 TON на всех в сутки». Общий дневной бюджет
// на ВСЕ PvP-выпадения TON (атака + оборона вместе), UTC-сутки как в byDay.
// Размазан по дню: новое выпадение разрешено, пока выпавшее за сегодня меньше
// доли бюджета по прошедшей части суток; сумма режется до остатка дневного бюджета.
const TON_DROP_TOTAL_PER_DAY = 1;
function tonDropRemainingNow() {
  const day = new Date().toISOString().slice(0, 10);
  const pvp = db.getSetting(PVP_TON_DROPS_KEY);
  const already = ((pvp && pvp.byDay && pvp.byDay[day] && Number(pvp.byDay[day].ton)) || 0)
    + defenseTonDroppedToday();
  const now = new Date();
  const msIntoDay = now.getUTCHours() * 3600000 + now.getUTCMinutes() * 60000
    + now.getUTCSeconds() * 1000 + now.getUTCMilliseconds();
  if (already >= TON_DROP_TOTAL_PER_DAY * (msIntoDay / 86400000)) return 0;
  return Math.max(0, TON_DROP_TOTAL_PER_DAY - already);
}
function bumpDefenseTonDrops(ton) {
  if (!(ton > 0)) return;
  const cur = db.getSetting(DEFENSE_TON_KEY) || { totalTon: 0, dropCount: 0, byDay: {}, updatedAt: 0 };
  cur.totalTon = +(((Number(cur.totalTon) || 0) + ton).toFixed(6));
  cur.dropCount = (Number(cur.dropCount) || 0) + 1;
  const day = new Date().toISOString().slice(0, 10);
  if (!cur.byDay || typeof cur.byDay !== 'object') cur.byDay = {};
  const d = cur.byDay[day] || { ton: 0, count: 0 };
  d.ton = +(((Number(d.ton) || 0) + ton).toFixed(6));
  d.count = (Number(d.count) || 0) + 1;
  cur.byDay[day] = d;
  cur.updatedAt = Date.now();
  db.setSetting(DEFENSE_TON_KEY, cur);
}

// ── pendingBattles persistence ───────────────────────────────────────────────
// pendingBattles holds state between /battle/start and /battle/finalize. Loss
// of this map on a server restart means players who finished their animation
// after the restart can't finalize — rewards are lost and the battle isn't
// recorded in battleHistory. Persist the map to the `settings` table.
const PENDING_BATTLES_SETTING_KEY = 'pendingBattles';
let _persistingScheduled = false;
function flushPendingBattles() {
  try {
    const arr = [];
    for (const [id, b] of pendingBattles) arr.push([id, b]);
    db.setSetting(PENDING_BATTLES_SETTING_KEY, arr);
  } catch (e) {
    console.error('[battle] flushPendingBattles error:', e.message);
  }
}
function persistPendingBattles() {
  if (_persistingScheduled) return;
  _persistingScheduled = true;
  // Debounce so rapid set/delete bursts don't hammer the DB.
  setTimeout(() => {
    _persistingScheduled = false;
    flushPendingBattles();
  }, 250);
}
export { flushPendingBattles };
function pendingBattlesSet(id, battle) {
  pendingBattles.set(id, battle);
  // Durability (Dron/Olegka 2026-09-02: «последний бой ... вообще не
  // отображается»). Причина: войска списываются на /start, но бой попадает в
  // battleHistory только при finalize (/complete или сталый добор через 120с).
  // Если pending-бой не успел сохраниться в БД (debounce 250мс) и сервер
  // перезапустился до finalize — бой теряется навсегда: армия потрачена, а
  // записи нет. Для СОЗДАНИЯ боя пишем сразу (без debounce), чтобы окно потери
  // закрыть; delete остаётся debounced (там гонка не критична).
  flushPendingBattles();
}
function pendingBattlesDelete(id) {
  const ok = pendingBattles.delete(id);
  if (ok) persistPendingBattles();
  return ok;
}
// Restore on module load (server start).
(function restorePendingBattles() {
  try {
    const arr = db.getSetting(PENDING_BATTLES_SETTING_KEY);
    if (Array.isArray(arr) && arr.length > 0) {
      for (const [id, b] of arr) pendingBattles.set(id, b);
      console.log(`[battle] Restored ${arr.length} pending battle(s) from DB`);
    }
  } catch (e) {
    console.error('[battle] restorePendingBattles error:', e.message);
  }
})();

const EGG_HORSE_TARGET = '5198089167';

// Owner 2026-08-05 (Oleg spec): HARD cap of 300 attacks/day (was "unlimited").
// Hardcoded (ignore env) so redeploys can't drift it back — a recurring problem.
// Owner 2026-09-18 (Oleg): «разведка боем» Ходоков ослабила армии — вдвое режем
// суточный лимит PvP-нападений: 300 → 150 (и без клана, и в клане).
// Owner 2026-10-05 (Дрон): вернуть обратно 300 боёв в сутки (150 → 300).
export const DAILY_ATTACK_UNLIMITED = false;

const DAILY_ATTACK_BASE = 300;
const DAILY_ATTACK_CLAN = 300;

// --- Promo window: удвоенные лимиты на ограниченный срок ---
// Управляется через ENV:
//   DAILY_ATTACK_PROMO_UNTIL_TS  — unix seconds, до которых акция активна
//   DAILY_ATTACK_PROMO_BASE      — лимит без клана (по умолчанию 2×BASE)
//   DAILY_ATTACK_PROMO_CLAN      — лимит в клане    (по умолчанию 2×CLAN)
//   DAILY_ATTACK_PROMO_NAME      — метка акции для клиента (опц.)
const DAILY_ATTACK_PROMO_UNTIL_TS = Number(process.env.DAILY_ATTACK_PROMO_UNTIL_TS) || 0;
const DAILY_ATTACK_PROMO_BASE = Number(process.env.DAILY_ATTACK_PROMO_BASE) || DAILY_ATTACK_BASE * 2;
const DAILY_ATTACK_PROMO_CLAN = Number(process.env.DAILY_ATTACK_PROMO_CLAN) || DAILY_ATTACK_CLAN * 2;
const DAILY_ATTACK_PROMO_NAME = process.env.DAILY_ATTACK_PROMO_NAME || '';

function getActivePromo() {
  if (!DAILY_ATTACK_PROMO_UNTIL_TS) return null;
  const now = Math.floor(Date.now() / 1000);
  if (now >= DAILY_ATTACK_PROMO_UNTIL_TS) return null;
  return {
    base: DAILY_ATTACK_PROMO_BASE,
    clan: DAILY_ATTACK_PROMO_CLAN,
    until: DAILY_ATTACK_PROMO_UNTIL_TS,
    name: DAILY_ATTACK_PROMO_NAME,
  };
}

function getMskDate() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' });
}

// 14.05.2026: progressive gold prices for buying extra attacks once the
// daily limit is hit. Designed so the first 1-2 are profitable from PvP
// loot (5-30K), the 3rd is roughly break-even, and the 4-5th are
// punitive whale/finisher slots. Cap at 5 purchases per MSK day to
// prevent infinite-grind exploits. Configurable via env
// BUY_EXTRA_ATTACK_PRICES_CSV="5000,10000,20000,40000,80000".
const BUY_EXTRA_ATTACK_PRICES = (() => {
  const raw = String(process.env.BUY_EXTRA_ATTACK_PRICES_CSV || '').trim();
  if (raw) {
    const parsed = raw.split(',').map((s) => Math.floor(Number(s.trim())))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (parsed.length > 0) return parsed;
  }
  return [5000, 10000, 20000, 40000, 80000];
})();
const BUY_EXTRA_ATTACK_MAX_PER_DAY = BUY_EXTRA_ATTACK_PRICES.length;

function getNextExtraAttackPrice(boughtToday) {
  if (boughtToday >= BUY_EXTRA_ATTACK_MAX_PER_DAY) return null;
  return BUY_EXTRA_ATTACK_PRICES[boughtToday];
}

function getDailyAttackInfo(player, telegramId) {
  const today = getMskDate();
  // 2026-08-17 (Oleg): «Билеты с правом на бой» (attack_ticket) СНОВА дают доп.
  // PvP-атаку сверх суточного лимита. Владелец попросил вернуть: у кого есть
  // билет на складе — тот может продолжать ходить в PvP, когда дневной лимит
  // исчерпан. Механика потребления билета (removeItems на коммите боя) ниже уже
  // цела — достаточно снова отдавать реальное кол-во билетов из инвентаря.
  const tickets = player.inventory?.attack_ticket || 0;
  if (DAILY_ATTACK_UNLIMITED) {
    return {
      used: 0,
      limit: null,
      unlimited: true,
      tickets,
      today,
      extraBought: 0,
      extraMax: 0,
      extraNextPrice: null,
      extraPrices: [],
    };
  }
  const clan = getClanForPlayer(telegramId);
  const promo = getActivePromo();
  const baseLimit = clan ? DAILY_ATTACK_CLAN : DAILY_ATTACK_BASE;
  const limit = promo ? (clan ? promo.clan : promo.base) : baseLimit;
  const used = player.dailyAttackDate === today ? (player.dailyAttacks || 0) : 0;
  // Extra attacks bought today via gold purchase (14.05.2026 feature).
  // Each one increases `dailyAttacks` by 1 directly; we just track how
  // many were bought separately so we can charge the right progressive
  // price and cap purchases at BUY_EXTRA_ATTACK_MAX_PER_DAY.
  const extraBought = player.dailyAttackDate === today ? (player.extraAttacksBought || 0) : 0;
  const nextPrice = getNextExtraAttackPrice(extraBought);
  const info = {
    used, limit, tickets, today,
    extraBought,
    extraMax: BUY_EXTRA_ATTACK_MAX_PER_DAY,
    extraNextPrice: nextPrice,
    extraPrices: BUY_EXTRA_ATTACK_PRICES,
  };
  if (promo) {
    info.promo = {
      active: true,
      until: promo.until,
      name: promo.name || undefined,
      baseLimit,
    };
  }
  return info;
}

const SCOUT_BASE_MAX = 300; // owner 2026-08-05 (Oleg spec): 300 scouts/day, hardcoded

// 2026-05-21 King Battle Warm-Up event: temporarily bump the daily scout
// cap for everyone so they can run intensive PvP practice before the
// upcoming king fight. Env:
//   SCOUT_PROMO_MAX            — temporary base max (default = SCOUT_BASE_MAX)
//   SCOUT_PROMO_UNTIL_TS       — unix seconds when the promo expires
//   SCOUT_PROMO_NAME           — display label for the client (optional)
// Logic mirrors DAILY_ATTACK_PROMO_* above: if `until_ts` is set AND in the
// future, getScoutMax() returns the promo number; otherwise it falls back
// to SCOUT_BASE_MAX + research bonus.
const SCOUT_PROMO_MAX       = Number(process.env.SCOUT_PROMO_MAX) || 0;
const SCOUT_PROMO_UNTIL_TS  = Number(process.env.SCOUT_PROMO_UNTIL_TS) || 0;

function isScoutPromoActive() {
  if (!SCOUT_PROMO_UNTIL_TS || !SCOUT_PROMO_MAX) return false;
  return Math.floor(Date.now() / 1000) < SCOUT_PROMO_UNTIL_TS;
}

const scoutState = {};

function getScoutMax(player) {
  const bonuses = getResearchBonuses(player.research);
  const scoutBonus = bonuses.scouting_level || 0;
  // Never below the 300/day base, even during an old promo (promo can only raise it).
  const base = Math.max(SCOUT_BASE_MAX, isScoutPromoActive() ? SCOUT_PROMO_MAX : 0);
  return base + scoutBonus;
}

function getScoutRegenMs(max) {
  // Owner 2026-08-09 (Oleg: "убери вообще этот КД, между разведками секунда и
  // погнали дальше"): 1 scout per 1 second (was 10s, orig 30s). Reserve still
  // capped by `max` (300/day base) but with a ~1s regen the reserve refills
  // effectively instantly — no more waiting between scouts.
  return 1 * 1000;
}

function getScoutTickets(player) {
  const max = getScoutMax(player);
  const regenMs = getScoutRegenMs(max);
  let tickets = player.scoutTickets;
  let lastRegen = player.scoutLastRegen;

  if (tickets == null || lastRegen == null) {
    tickets = max;
    lastRegen = Date.now();
    return { tickets, max, regenMs, lastRegen, nextTicketAt: 0, changed: true, promoBoostApplied: isScoutPromoActive() ? SCOUT_PROMO_UNTIL_TS : null };
  }

  // Owner/Oleg 2026-08-10 («посмотри КД в разведке, если ещё есть убери — долго
  // ищет соперников»): убираем КД разведки полностью. Разведка бесплатна и не
  // влияет на экономику, поэтому нет смысла держать её за регенерирующим резервом.
  // Пул всегда полный → нет ожидания между разведками, счётчик не опустошается,
  // на клиенте не показывается таймер «следующая разведка через…».
  tickets = max;
  lastRegen = Date.now();

  // 2026-05-21 King Battle Warm-Up: one-time instant top-up when the
  // scout promo first activates. Without this, players see "max 127"
  // but their current ticket count (e.g. 28) only refills via slow
  // ~11 min/ticket regen — Φίλιππος et al complained "лимит вырос,
  // а билетов не дали". We grant the full delta ONCE per promo window,
  // marking `scoutPromoBoostedFor = SCOUT_PROMO_UNTIL_TS` on the player
  // so the next request in the same window is a no-op. When the promo
  // ends and a new one starts with a different UNTIL_TS, the marker
  // mismatches and the boost fires again — fresh promo = fresh top-up.
  let promoBoostApplied = null;
  if (isScoutPromoActive() && player.scoutPromoBoostedFor !== SCOUT_PROMO_UNTIL_TS) {
    if (tickets < max) {
      tickets = max;
      lastRegen = Date.now();
    }
    promoBoostApplied = SCOUT_PROMO_UNTIL_TS;
  }

  const nextTicketAt = tickets < max ? lastRegen + regenMs : 0;
  return { tickets, max, regenMs, lastRegen, nextTicketAt, changed: true, promoBoostApplied };
}

function persistScoutTickets(tid, info) {
  const updates = { scoutTickets: info.tickets, scoutLastRegen: info.lastRegen };
  // Stamp the promo-boost marker so subsequent calls within the same
  // promo window don't re-top-up. See getScoutTickets() for the read
  // side. We only set it when the boost was actually applied this call,
  // never clear it — leaving stale markers from past promos is fine
  // because next promo has a different UNTIL_TS.
  if (info.promoBoostApplied != null) {
    updates.scoutPromoBoostedFor = info.promoBoostApplied;
  }
  db.updatePlayer(tid, updates);
}

// Дрон 2026-08-07: don't re-serve the same scouted target for 30 min ("постоянно
// зацикливается"). `seen` is a Map(telegramId → seenAtSec); a target is hidden
// only while its entry is younger than this TTL, then becomes eligible again — so
// the pool never permanently exhausts (which was forcing the ignore-seen repeats).
const SCOUT_SEEN_TTL_SEC = 30 * 60;

function getScoutState(tid) {
  if (!scoutState[tid]) {
    scoutState[tid] = { seen: new Map(), current: null };
  }
  return scoutState[tid];
}

const _completedBattleCache = new Map();

// Дмитрий @licmen78 (2026-08-25): «победил, украл ресов кучу, а они не
// добавились и лога нет — войска то убились». Причина: войска списываются на
// /start, а НАГРАДА+лог применяются только в finalizeBattle на /complete. Если
// клиент не дослал /complete (закрыл приложение, обрыв сети, тихий catch на
// клиенте) — армия уже потрачена, но добыча и запись боя так и не начисляются
// до этого «сталого» прохода. Раньше окно было 600с + опрос раз в 60с → игрок
// до 11 минут видел «войска убились, ничего не начислено». Сократили до 120с
// + опрос раз в 20с, чтобы брошенный/сорванный бой сам до-финалился быстро
// (награда и лог появляются), не дожидаясь клиента. Двойного начисления нет:
// после finalize бой удаляется из pendingBattles, поздний /complete попадёт в
// _completedBattleCache и вернёт только отображение (autoCompleted), без повтора.
const STALE_BATTLE_FINALIZE_SEC = 120;
setInterval(() => tt('battleStaleFinalize', () => {
  const now = Math.floor(Date.now() / 1000);
  for (const [id, battle] of pendingBattles) {
    if (now - battle.createdAt > STALE_BATTLE_FINALIZE_SEC) {
      console.log(`[BATTLE-STALE] Auto-finalizing stale battle ${id} for ${battle.telegram_id} (age ${now - battle.createdAt}s)`);
      const result = finalizeBattle(battle, 1.0, false);
      _completedBattleCache.set(id, {
        telegram_id: battle.telegram_id,
        winner: battle.winner,
        rewards: battle.rewards,
        losses: battle.losses,
        isDefeat: result.isDefeat,
        ts: now,
      });
      pendingBattlesDelete(id);
    }
  }
  for (const [id, cached] of _completedBattleCache) {
    if (now - cached.ts > 300) _completedBattleCache.delete(id);
  }
}), 20000);

// 2026-05-20: snapshot of defender's fortifications for inclusion in
// battleHistory entries. Lets the client render a "why did I lose" or
// "why did I win" explainer without having to hit the buildings table
// again — we capture the state AT THE TIME OF BATTLE so the explainer
// stays correct even after the player upgrades/destroys later.
//
// IMPORTANT: moat/spikes/towers/catapult_towers/logs are NOT separate
// building rows — they're sub-fields inside `fortress.fortressData`.
// Use the existing getFortressData() helper, never `buildings.find(b => b.type === 'moat')`
// (that's what the 2026-05-20 initial version of this helper did wrong;
// it always returned all zeros, leading to a "no defenses" insight even
// when the player had everything maxed out — see Рожден ticket).
//
// Returned shape (all numbers, 0 = absent):
//   { moat, spikes, towers, catapult_towers, logs, garrisonedArchers, garrisonedCatapults }
//
// Always returns an object (never null) so the client can do a simple
// "if (defenderFortifications.towers === 0) { warn 'no towers' }".
function summarizeFortifications(buildings) {
  const out = {
    moat: 0,
    spikes: 0,
    towers: 0,
    catapult_towers: 0,
    logs: 0,
    garrisonedArchers: 0,
    garrisonedCatapults: 0,
  };
  const fd = getFortressData(buildings);
  if (!fd) return out;
  out.moat            = fd.moat?.level || 0;
  out.spikes          = fd.spikes?.level || 0;
  out.towers          = fd.towers?.level || 0;
  out.catapult_towers = fd.catapult_towers?.level || 0;
  out.logs            = fd.logs?.level || 0;
  out.garrisonedArchers   = Number(fd.garrisonedArchers || 0);
  out.garrisonedCatapults = Number(fd.garrisonedCatapults || 0);
  return out;
}

function applyBuildingDamage(buildings, pct, researchBonuses = {}, heroBonuses = {}, clanBonuses = {}) {
  let buildingDamage = 0;
  const bonus = getTownhallBonus(buildings);
  const hpMult = 1 + ((researchBonuses.building_hp_pct || 0) + (heroBonuses.building_hp_pct || 0) + (clanBonuses.building_hp_pct || 0)) / 100;
  for (const b of buildings) {
    const cfg = BUILDING_CONFIG[b.type];
    if (!cfg || !cfg.baseHP) continue;
    const level = b.level || 1;
    const bm = b.type === 'townhall' ? 1 : (1 + bonus / 100);
    const maxHp = Math.round(cfg.baseHP * level * bm * hpMult);
    const cur = b.currentHp ?? maxHp;
    const deal = Math.max(0, Math.round(Math.max(1, Math.floor(maxHp * 0.10)) * pct));
    if (deal > 0) {
      const newHp = Math.max(1, cur - deal);
      buildingDamage += (cur - newHp);
      b.currentHp = newHp;
      db.updateBuilding(b.id, { currentHp: newHp });
    }
  }
  return buildingDamage;
}

function finalizeBattle(battle, baseDamagePct, forfeited) {
  const { telegram_id, winner, rewards, pvpLoot, isPvP: battleIsPvP, defenderId } = battle;
  const player = db.getOrCreatePlayer(telegram_id);
  const buildings = db.getPlayerBuildings(telegram_id);

  let isPvP = !!battleIsPvP;
  if (isPvP && defenderId) {
    const attackerClan = getClanForPlayer(telegram_id);
    const defender = db.getPlayer(defenderId);
    if (attackerClan && defender?.clanId && defender.clanId === attackerClan.id) {
      console.warn(`[BATTLE] Clanmate PvP blocked at finalize ${telegram_id} → ${defenderId}`);
      isPvP = false;
    }
  }

  const isDefeat = forfeited || winner !== 'player';
  const pct = Math.min(1, Math.max(0, baseDamagePct));
  let resourceLoss = { gold: 0, food: 0, wood: 0, ore: 0 };
  let buildingDamage = 0;
  let defenderLosses = null;
  let lootedTons = 0; // Olegka 2026-08-23: TON, вынесенные из склада грабежа защитника
  let lootFromVault = null; // РАЗДАЧИ-1212: что реально снято со склада защитника

  const playerRes = { ...(player.resources || { gold: 0, food: 0, wood: 0, ore: 0 }) };

  if (!isDefeat) {
    const now2 = Math.floor(Date.now() / 1000);

    if (isPvP && defenderId) {
      const defender = db.getOrCreatePlayer(defenderId);
      const defRes = { ...(defender.resources || { gold: 0, food: 0, wood: 0, ore: 0 }) };
      const defTroops = { ...(defender.troops || { infantry: 0, archers: 0, cavalry: 0, catapults: 0 }) };
      const defBuildings = db.getPlayerBuildings(defenderId);

      // Olegka 2026-08-14: разграбление берётся из «склада грабежа» защитника,
      // а НЕ из основного баланса (defRes остаётся нетронутым).
      const defVault = { gold: 0, food: 0, wood: 0, ore: 0, ...(defender.lootVault || {}) };
      const actualLoot = { gold: 0, food: 0, wood: 0, ore: 0 };
      if (pvpLoot) {
        for (const r of ['gold', 'food', 'wood', 'ore']) {
          const loot = Math.min(pvpLoot[r] || 0, defVault[r] || 0);
          if (loot > 0) {
            defVault[r] = Math.max(0, +(defVault[r] - loot).toFixed(1));
            actualLoot[r] = loot;
          }
        }
        // Olegka 2026-08-23: TON тоже выносятся из склада грабежа (5% за пробой).
        const lootT = Math.min(Number(pvpLoot.tons) || 0, Number(defVault.tons) || 0);
        if (lootT > 0) {
          defVault.tons = Math.max(0, +(((Number(defVault.tons) || 0) - lootT)).toFixed(6));
          lootedTons = lootT;
        }
      }

      lootFromVault = actualLoot;
      const defResearchBonuses = getResearchBonuses(defender.research);
      const defHeroBonuses = getPlayerHeroBonuses(defender);
      const defClanBonuses = getClanBonuses(defenderId);
      const defDamage = applyBuildingDamage(defBuildings, pct * 0.6, defResearchBonuses, defHeroBonuses, defClanBonuses);

      const defPowerRatio = (battle.enemyPower > 0 ? battle.playerPower / battle.enemyPower : 1) * (battle.counterAdv || 1);
      const attackerSent = Object.values(battle.sendTroops || {}).reduce((s, v) => s + v, 0);
      const defLosses = spreadLossesByCounter(calculateLosses(battle.defenderTroops || {}, 'enemy', defPowerRatio, { maxTotalLoss: Math.ceil(attackerSent * 0.7), enemyTroopTotal: attackerSent, fortressBonus: battle.attackerFortBonus || 0 }), battle.defenderTroops || {}, battle.sendTroops || {});
      defenderLosses = defLosses;
      for (const type of TROOP_TYPES) {
        const loss = Math.min(defLosses[type] || 0, battle.defenderTroops?.[type] || 0);
        defTroops[type] = Math.max(0, (defTroops[type] || 0) - loss);
      }

      const defFortSnapshot = summarizeFortifications(defBuildings);
      const defHistory = [...(defender.battleHistory || [])];
      defHistory.push({
        timestamp: battle.createdAt,
        opponent: player.username,
        winner: 'enemy',
        rewards: {},
        losses: defLosses,
        enemyLosses: battle.losses || {},
        resourceLost: actualLoot,
        buildingDamage: defDamage,
        isPvP: true,
        role: 'defender',
        playerTroops: battle.defenderTroops || {},
        opponentTroops: { ...battle.sendTroops },
        playerPower: battle.enemyPower || 0,
        enemyPower: battle.playerPower || 0,
        defenderFortifications: defFortSnapshot,
        eggHorse: String(defenderId) === EGG_HORSE_TARGET,
      });
      if (defHistory.length > 50) defHistory.splice(0, defHistory.length - 50);

      const defDropBonus = (defClanBonuses.drop_chance_bonus || 0);
      const defBattleDrops = applyDrop(defender, 'battleLoss', defDropBonus);
      if (defBattleDrops.length > 0) {
        console.log(`[DROP] Defender ${defenderId} (loss) got ${defBattleDrops.length} item(s): ${defBattleDrops.map(d => d.itemId).join(', ')}`);
      }

      // 2026-05-19 dome rework / 2026-05-21 LOOSEN: defender's auto-shield
      // fires when they lose a PvP fight with ANY meaningful damage.
      // Previous threshold was lossPct > 5% OR loot > 0. Дрон reported
      // being farmed back-to-back without ever getting auto-dome (7+ PvP
      // losses in a day, no shield). Two reasons:
      //   1) cooldown was blocking activateAutoDome silently — fixed in
      //      bots.js (auto-dome bypasses cooldown).
      //   2) the >5% loss floor was too strict for huge armies — losing
      //      300 of 6000 (5%) didn't trigger. Now any PvP loss = shield.
      // The dome itself still has its own 12h+12h rhythm so this doesn't
      // mean infinite protection; it just means after a loss you ALWAYS
      // get the 12h breather.
      const significantDamage = true; // any PvP loss qualifies now

      const defUpdates = {
        resources: defRes,          // основной баланс НЕ трогаем при грабеже
        lootVault: defVault,        // Olegka 2026-08-14: списываем награбленное со «склада грабежа»
        _noLootSkim: true,          // это не поступление — не начислять 20% обратно
        troops: defTroops,
        battleHistory: defHistory,
        battlesTotal: (defender.battlesTotal || 0) + 1,
        // Защитник проиграл оборону → атакующий становится его обидчиком.
        offenders: pushOffender(defender.offenders, {
          id: telegram_id,
          isBot: false,
          name: player.displayName || player.username || 'Player',
          troops: { ...(battle.sendTroops || {}) },
          power: battle.playerPower || 0,
          thLevel: battle.attackerThLevel || 1,
          thIcon: battle.attackerThIcon || '🏛️',
          timestamp: battle.createdAt,
          kind: 'defense',
        }),
      };
      if (defBattleDrops.length > 0) {
        defUpdates.inventory = defender.inventory;
        defUpdates.artifactInventory = defender.artifactInventory;
      }
      // Олег 2026-08-17: владельца NFT-щита «все пробивают» — после ПОРАЖЕНИЯ
      // обороны прячем его из поиска/разведки на 3 часа (никому, в т.ч. мечникам).
      if (shieldEquipped(defender)) {
        defUpdates.scoutHiddenUntil = now2 + NFT_SHIELD_HIDE_SEC;
      }
      db.updatePlayer(defenderId, defUpdates);

      if (significantDamage) {
        activateAutoDome(defenderId, 'pvp_loss');
      } else {
        console.log(`[DOME] Skipped auto-dome for ${defender.username || defenderId} after PvP loss — damage below threshold (lossPct=${defLossPct.toFixed(3)}, loot=${lootTotal})`);
      }
    }

    const battleBonusOpen = faucetOpen('battle_reward'); // РАЗДАЧИ-1212
    const clanBonus = getClanBonuses(telegram_id);
    const lootMult = 1 + (clanBonus.battle_loot_pct || 0) / 100;
    for (const r of ['gold', 'food', 'wood', 'ore']) {
      rewards[r] = battleBonusOpen
        ? Math.round((rewards[r] || 0) * lootMult)
        : Math.floor(lootFromVault?.[r] || 0);
      playerRes[r] = +(playerRes[r] + rewards[r]).toFixed(1);
    }

    if (battleBonusOpen) addToClanTreasury(telegram_id, rewards, 'battle');
  } else {
    for (const r of ['gold', 'food', 'wood', 'ore']) {
      const lost = Math.floor((battle.maxResourceLoss[r] || 0) * pct);
      if (lost > 0) {
        resourceLoss[r] = lost;
        playerRes[r] = Math.max(0, +(playerRes[r] - lost).toFixed(1));
      }
    }
    const atkResearchBonuses = getResearchBonuses(player.research);
    const atkHeroBonuses = getPlayerHeroBonuses(player);
    const atkClanBonuses = getClanBonuses(telegram_id);
    buildingDamage = applyBuildingDamage(buildings, pct, atkResearchBonuses, atkHeroBonuses, atkClanBonuses);

    if (isPvP && defenderId) {
      const defender = db.getOrCreatePlayer(defenderId);
      const defTroops = { ...(defender.troops || { infantry: 0, archers: 0, cavalry: 0, catapults: 0 }) };

      const defPowerRatio = (battle.enemyPower > 0 ? battle.playerPower / battle.enemyPower : 1) * (battle.counterAdv || 1);
      const attackerSent = Object.values(battle.sendTroops || {}).reduce((s, v) => s + v, 0);
      const defLosses = spreadLossesByCounter(calculateLosses(battle.defenderTroops || {}, 'player', defPowerRatio, { maxTotalLoss: Math.ceil(attackerSent * 0.5), enemyTroopTotal: attackerSent, fortressBonus: battle.attackerFortBonus || 0 }), battle.defenderTroops || {}, battle.sendTroops || {});
      defenderLosses = defLosses;
      for (const type of TROOP_TYPES) {
        const loss = Math.min(defLosses[type] || 0, battle.defenderTroops?.[type] || 0);
        defTroops[type] = Math.max(0, (defTroops[type] || 0) - loss);
      }

      const defFortSnapshotWin = summarizeFortifications(db.getPlayerBuildings(defenderId));
      const defHistory = [...(defender.battleHistory || [])];
      defHistory.push({
        timestamp: battle.createdAt,
        opponent: player.username,
        winner: 'player',
        rewards: {},
        resourceGained: { ...resourceLoss }, // Olegka 2026-08-14: защитник забрал ресурсы у проигравшего нападающего
        losses: defLosses,
        enemyLosses: battle.losses || {},
        isPvP: true,
        role: 'defender',
        defended: true,
        playerTroops: battle.defenderTroops || {},
        opponentTroops: { ...battle.sendTroops },
        playerPower: battle.enemyPower || 0,
        enemyPower: battle.playerPower || 0,
        defenderFortifications: defFortSnapshotWin,
        eggHorse: String(telegram_id) === EGG_HORSE_TARGET,
      });
      if (defHistory.length > 50) defHistory.splice(0, defHistory.length - 50);

      const defClanBonuses2 = getClanBonuses(defenderId);
      const defDropBonus2 = (defClanBonuses2.drop_chance_bonus || 0);
      const defWinDrops = applyDrop(defender, 'battleWin', defDropBonus2);
      if (defWinDrops.length > 0) {
        console.log(`[DROP] Defender ${defenderId} (win) got ${defWinDrops.length} item(s): ${defWinDrops.map(d => d.itemId).join(', ')}`);
      }

      // 2026-05-21: NO auto-dome on successful defense, regardless of
      // damage taken. Players reported this as a UX bug — they won the
      // fight, kept the loot, and STILL got slapped with a 12h shield
      // they didn't want (licmen78 "нафига мне щит то повесился?",
      // Kylagin same complaint). Winning a defense already means you're
      // strong enough; the shield is now strictly a consolation prize
      // for *losing*. The dome remains buyable from shop / usable from
      // inventory and still auto-fires on PvP loss (see other branch).
      // Olegka 2026-08-14: защитник победил оборону → ЗАБИРАЕТ ресурсы, которые
      // потерял проигравший нападающий (resourceLoss посчитан выше по battle).
      // «Чтобы думали, прежде чем нападать». Это законный доход защитника — 20%
      // штатно уйдёт в его же «склад грабежа» через updatePlayer.
      const defWinRes = { ...(defender.resources || { gold: 0, food: 0, wood: 0, ore: 0 }) };
      let defWinGained = false;
      for (const r of ['gold', 'food', 'wood', 'ore']) {
        const gain = resourceLoss[r] || 0;
        if (gain > 0) { defWinRes[r] = +((defWinRes[r] || 0) + gain).toFixed(1); defWinGained = true; }
      }

      const defWinUpdates = {
        troops: defTroops,
        battleHistory: defHistory,
        battlesWon: (defender.battlesWon || 0) + 1,
        battlesTotal: (defender.battlesTotal || 0) + 1,
        ...dailyWinFields(defender, battle.createdAt),
      };
      if (defWinGained) defWinUpdates.resources = defWinRes;
      if (defWinDrops.length > 0) {
        defWinUpdates.inventory = defender.inventory;
        defWinUpdates.artifactInventory = defender.artifactInventory;
      }
      // TON за победу в обороне (Olegka 2026-08-23): в двух высших лигах капает TON
      // в «склад грабежа» защитника (не на баланс), ~2 TON/сутки на обе лиги вместе.
      // Раз в неделю склад переливается на основной баланс (см. loot-vault.js).
      const _defLgMap = getLeagueIndexMap();
      const _defLeagueIdx = _defLgMap.has(defenderId) ? _defLgMap.get(defenderId) : -1;
      const defTon = rollDefenseTonDrop(_defLeagueIdx);
      if (defTon > 0) {
        const dv = { gold: 0, food: 0, wood: 0, ore: 0, tons: 0, ...(defender.lootVault || {}) };
        dv.tons = +(((Number(dv.tons) || 0) + defTon)).toFixed(6);
        // Не ставим _noLootSkim: обычный ским ресурсной добычи защиты должен
        // отработать как раньше, а базой для склада возьмётся этот dv (tons сохранится).
        defWinUpdates.lootVault = dv;
        bumpDefenseTonDrops(defTon);
        console.log(`[DEF-TON] ${defenderId} +${defTon}TON→lootVault (league ${_defLeagueIdx})`);
      }
      db.updatePlayer(defenderId, defWinUpdates);
    }
  }

  // Bot / non-PvP targets don't persist troops, so the branches above skip
  // defenderLosses entirely — but the attacker's report must still SHOW the
  // enemy losing troops. Серёга 2026-08-06: won vs a bot, saw "У противника
  // потерь нет". Compute a DISPLAY-ONLY figure from the same formula (nothing
  // is saved — bots have no record). Mirrors the two PvP branches: attacker
  // won → defender is loser ('enemy'); attacker lost → defender won ('player').
  if (!defenderLosses && !forfeited && battle.defenderTroops) {
    const enemyTotal = TROOP_TYPES.reduce((s, t) => s + (battle.defenderTroops[t] || 0), 0);
    if (enemyTotal > 0) {
      const defPowerRatio = (battle.enemyPower > 0 ? battle.playerPower / battle.enemyPower : 1) * (battle.counterAdv || 1);
      const attackerSent = Object.values(battle.sendTroops || {}).reduce((s, v) => s + v, 0);
      defenderLosses = spreadLossesByCounter(calculateLosses(
        battle.defenderTroops,
        isDefeat ? 'player' : 'enemy',
        defPowerRatio,
        { maxTotalLoss: Math.ceil(attackerSent * (isDefeat ? 0.5 : 0.7)), enemyTroopTotal: attackerSent, fortressBonus: battle.attackerFortBonus || 0 }
      ), battle.defenderTroops, battle.sendTroops || {});
    }
  }

  const playerHistory = [...(player.battleHistory || [])];
  const attackerWinForEgg = forfeited ? 'enemy' : winner;
  const attackerEggHorse =
    (String(telegram_id) === EGG_HORSE_TARGET && attackerWinForEgg !== 'player') ||
    (isPvP && String(defenderId) === EGG_HORSE_TARGET && attackerWinForEgg === 'player');
  const attackerDefenderFort = (isPvP && defenderId)
    ? summarizeFortifications(db.getPlayerBuildings(defenderId))
    : null;
  playerHistory.push({
    timestamp: battle.createdAt,
    opponent: battle.opponentName,
    winner: attackerWinForEgg,
    rewards: isDefeat ? {} : rewards,
    losses: battle.losses,
    defenderLosses: defenderLosses || null,
    resourceLoss: isDefeat ? resourceLoss : {},
    playerTroops: { ...battle.sendTroops },
    opponentTroops: battle.defenderTroops || null,
    opponentGarrison: battle.defenderGarrison || null,
    isPvP: isPvP || false,
    role: 'attacker',
    playerPower: battle.playerPower || 0,
    enemyPower: battle.enemyPower || 0,
    defenderFortifications: attackerDefenderFort,
    eggHorse: attackerEggHorse,
  });
  if (playerHistory.length > 50) playerHistory.splice(0, playerHistory.length - 50);

  // Item drops from battle
  const clanBonuses = getClanBonuses(telegram_id);
  const battleDropBonus = (clanBonuses.drop_chance_bonus || 0);
  const battleDrops = applyDrop(player, isDefeat ? 'battleLoss' : 'battleWin', battleDropBonus);
  if (battleDrops.length > 0) {
    console.log(`[DROP] Attacker ${telegram_id} got ${battleDrops.length} item(s): ${battleDrops.map(d => d.itemId).join(', ')}`);
  }

  let artifactDrop = null;
  if (!isDefeat) {
    const mode = isPvP ? 'battleWin_pvp' : 'battleWin_pve';
    artifactDrop = rollArtifactDrop(mode);
    if (artifactDrop) {
      if (!Array.isArray(player.artifactInventory)) player.artifactInventory = [];
      player.artifactInventory.push(artifactDrop);
      console.log(`[ARTIFACT-DROP] ${telegram_id} got ${artifactDrop.kind} (${ARTIFACT_CONFIG[artifactDrop.kind]?.rarity}) from ${mode}`);
    }
  }

  // Olegka 2026-08-19: артефакты за УЧАСТИЕ в PvP (победа ИЛИ поражение).
  //  — всем участникам: обычный артефакт (шанс PVP_PARTICIPATION_COMMON_CHANCE);
  //  — новичкам (< 30 дней): необычный артефакт ~10 шт на 100 боёв (10% за бой).
  // Дескрипторы падают в общий список battleDrops → показываются на экране боя.
  if (isPvP) {
    const nowSec = Math.floor(Date.now() / 1000);
    if (Math.random() < PVP_PARTICIPATION_COMMON_CHANCE) {
      const a = grantArtifactDrop(player, 'common', 'pvp_participation');
      if (a) { battleDrops.push(a); console.log(`[PVP-ART] ${telegram_id} common ${a.kind} (participation)`); }
    }
    if (isNewbiePlayer(player, nowSec) && Math.random() < NEWBIE_PVP_UNCOMMON_CHANCE) {
      const a = grantArtifactDrop(player, 'uncommon', 'pvp_newbie');
      if (a) { battleDrops.push(a); console.log(`[PVP-ART] ${telegram_id} uncommon ${a.kind} (newbie)`); }
    }
  }

  // Olegka 2026-08-18/19: рандомные PvP-бонусы тем, кто рубится в PvP. Яйца/ускорители/
  // купол — за любой PvP-бой. TON — ТОЛЬКО за победу в атаке, и держателям надетого
  // меча реликта его падает больше. Размазаны по ~1000 — см. rollPvpBonusDrops.
  let pvpBonus = null;
  let pvpBonusNote = null; // EMPTYWIN-2812: почему бонуса нет (для пояснения на экране победы)
  // ZEROBONUS-2112 (Олег 21.12): пустой аккаунт (сила ~0, войск нет) — не соперник.
  // Без этого фармили бонус-дроп по 300 атак/сутки, ничего не теряя. Бонус даём,
  // только если сила защитника ≥ 10% силы атакующего.
  const _defPow = Number(battle.enemyPower) || 0;
  const _atkPow = Number(battle.playerPower) || 0;
  const _realOpponent = _defPow > 0 && _defPow >= _atkPow * PVP_BONUS_MIN_DEF_RATIO;
  // WEAKBONUS-2712: слабая цель — малый бонус только за победу, с суточным лимитом.
  let _weakBonusFields = null;
  if (isPvP && !_realOpponent) {
    const _wKey = mskDayKey(Math.floor(Date.now() / 1000));
    const _wUsed = player.weakBonusDayKey === _wKey ? (Number(player.weakBonusToday) || 0) : 0;
    if (!isDefeat && _wUsed < PVP_WEAK_BONUS_PER_DAY) {
      const b = rollPvpBonusDrops({ win: true, sword: false, leagueIdx: -1 });
      b.tons = 0;
      if (b.res) {
        for (const r of Object.keys(b.res)) {
          b.res[r] = Math.floor(b.res[r] * PVP_WEAK_BONUS_RES_MULT);
          if (!(b.res[r] > 0)) delete b.res[r];
        }
        if (!Object.keys(b.res).length) b.res = null;
      }
      b.eggs = b.eggs ? 1 : 0;
      b.speedupSec = Math.floor(b.speedupSec / 2);
      b.domeSec = Math.floor(b.domeSec / 2);
      _weakBonusFields = { weakBonusToday: _wUsed + 1, weakBonusDayKey: _wKey };
      if (b.eggs || b.speedupSec || b.domeSec || b.res) pvpBonus = b;
      if (b.res) {
        for (const r of ['gold', 'food', 'wood', 'ore']) {
          const add = Math.max(0, Math.floor(b.res[r] || 0));
          if (add > 0) playerRes[r] = +((Number(playerRes[r]) || 0) + add).toFixed(1);
        }
      }
      console.log(`[PVP-BONUS] ${telegram_id} weak target ePow=${Math.round(_defPow)} pPow=${Math.round(_atkPow)} small bonus ${_wUsed + 1}/${PVP_WEAK_BONUS_PER_DAY}`);
    } else {
      if (!isDefeat) pvpBonusNote = { reason: 'weak_limit', limit: PVP_WEAK_BONUS_PER_DAY };
      console.log(`[PVP-BONUS] ${telegram_id} skip: weak target ePow=${Math.round(_defPow)} pPow=${Math.round(_atkPow)} used=${_wUsed}`);
    }
  }
  if (isPvP && _realOpponent) {
    // Лига атакующего по тому же кэшу power-рейтинга, что и вкладка «Лиги».
    // TON капает только в двух высших лигах (idx 4/5) — см. rollPvpBonusDrops.
    const _lgMap = getLeagueIndexMap();
    const _atkLeagueIdx = _lgMap.has(telegram_id) ? _lgMap.get(telegram_id) : -1;
    const b = rollPvpBonusDrops({ win: !isDefeat, sword: swordEquipped(player), leagueIdx: _atkLeagueIdx });
    if (b.tons || b.eggs || b.speedupSec || b.domeSec || (b.res && Object.keys(b.res).length)) pvpBonus = b;
    // Ресы-дроп кладём прямо в баланс атакующего (эмиссия — игровая экономика).
    if (b.res) {
      for (const r of ['gold', 'food', 'wood', 'ore']) {
        const add = Math.max(0, Math.floor(b.res[r] || 0));
        if (add > 0) playerRes[r] = +((Number(playerRes[r]) || 0) + add).toFixed(1);
      }
    }
  }

  const attackerUpdate = {
    resources: playerRes,
    battleHistory: playerHistory,
    battlesWon: (player.battlesWon || 0) + (isDefeat ? 0 : 1),
    battlesTotal: (player.battlesTotal || 0) + 1,
    inventory: player.inventory,
    artifactInventory: player.artifactInventory,
    ...(isDefeat ? {} : dailyWinFields(player, battle.createdAt)),
    ...(_weakBonusFields || {}),
  };
  if (pvpBonus) {
    if (pvpBonus.tons) attackerUpdate.tons = +(((Number(player.tons) || 0) + pvpBonus.tons).toFixed(6));
    if (pvpBonus.eggs) attackerUpdate.basiliskEggs = Math.floor((player.basiliskEggs || 0) + pvpBonus.eggs);
    if (pvpBonus.speedupSec) attackerUpdate.speedupTimeSec = Math.floor((player.speedupTimeSec || 0) + pvpBonus.speedupSec);
    if (pvpBonus.domeSec) attackerUpdate.domeTimeSec = Math.floor((player.domeTimeSec || 0) + pvpBonus.domeSec);
    if (pvpBonus.tons) bumpPvpTonDrops({ ton: pvpBonus.tons, sword: swordEquipped(player) });
    console.log(`[PVP-BONUS] ${telegram_id} +${pvpBonus.tons}TON +${pvpBonus.eggs}egg +${pvpBonus.speedupSec}s spd +${pvpBonus.domeSec}s dome${pvpBonus.res ? ` +res${JSON.stringify(pvpBonus.res)}` : ''}`);
  }
  // Olegka 2026-08-23: TON, вынесенные из склада грабежа защитника (5% за пробой),
  // зачисляем на TON-баланс нападающего. Складываем поверх возможного pvpBonus.tons.
  if (lootedTons > 0) {
    attackerUpdate.tons = +(((Number(attackerUpdate.tons ?? player.tons) || 0) + lootedTons).toFixed(6));
    console.log(`[LOOT-TON] ${telegram_id} +${lootedTons}TON из склада грабежа ${defenderId}`);
  }
  // Обидчик — ТОЛЬКО тот, кто напал на ТЕБЯ и пробил оборону (см. defense-ветку
  // pushOffender выше). Свой ПРОИГРАННЫЙ поход обидчиком НЕ делает (Дрон/Олег
  // 2026-08-27): раньше «напал и проиграл → цель падала в „Отомстить“», а месть
  // обходит суточный лимит и пар-кулдаун → одну цель можно было долбить без конца,
  // пока не выбьешь или не потеряешь всю армию. Теперь месть — разовый платный
  // удар: цель убрана из списка на коммите /start и при проигрыше реванша НЕ
  // возвращается. Поэтому здесь — только СНЯТИЕ обидчика при победе.
  if (!isDefeat && battle.defenderId) {
    // Обидчик наказан: победил его в бою → убираем из списка обидчиков.
    // Работает для любой атаки (не только платной мести), для игроков и ботов.
    const before = player.offenders || [];
    const filtered = before.filter(o => o && String(o.id) !== String(battle.defenderId));
    if (filtered.length !== before.length) {
      attackerUpdate.offenders = filtered;
    }
  }
  db.updatePlayer(telegram_id, attackerUpdate);

  return { resourceLoss, buildingDamage, isDefeat, defenderLosses, battleDrops, artifactDrop, pvpBonus, pvpBonusNote, lootedTons };
}

router.get('/dome', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const dome = getDomeStatus(telegram_id);
  const player = db.getPlayer(telegram_id);
  const history = player?.battleHistory || [];
  const lastDefense = [...history].reverse().find(h => h.role === 'defender' && h.isPvP);
  if (dome && lastDefense) {
    dome.lastAttacker = lastDefense.opponent || null;
  }
  res.json({ dome });
});

router.post('/dome/remove', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const dome = getDomeStatus(telegram_id);
  if (!dome?.active) return res.json({ ok: true, message: 'Dome not active' });
  removeDome(telegram_id);
  res.json({ ok: true, message: 'Dome removed' });
});

// Порог «есть что забрать» для подбора не-мечнику: очки lootScoreOf (≈ золото за бой), Олег/Иван 18.12.
const SCOUT_LOOT_MIN = 100;
router.post('/scout', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });

  const player = db.getOrCreatePlayer(telegram_id);
  completeTraining(player);

  const state = getScoutState(telegram_id);
  const ticketInfo = getScoutTickets(player);
  const inventoryTickets = player.inventory?.scout_ticket || 0;
  if (ticketInfo.tickets <= 0) {
    if (inventoryTickets > 0) {
      const inv = removeItems(player.inventory || {}, 'scout_ticket', 1);
      if (inv) {
        player.inventory = inv;
        db.updatePlayer(telegram_id, { inventory: inv });
      }
    } else {
      persistScoutTickets(telegram_id, ticketInfo);
      return res.status(429).json({ error: 'scout_limit', scoutInfo: { tickets: 0, max: ticketInfo.max, regenMs: ticketInfo.regenMs, nextTicketAt: ticketInfo.nextTicketAt } });
    }
  }

  const researchBonuses = getResearchBonuses(player.research);
  const heroBonuses = getPlayerHeroBonuses(player);
  const clanBonuses = getClanBonuses(telegram_id);
  const playerPower = getArmyPower(player.troops, researchBonuses, heroBonuses, clanBonuses);
  // Oleg 2026-08-12: в карточке разведки показываем не только силу цели, но и СВОЮ
  // силу — чтобы игрок сразу видел, имеет ли смысл нападать или противник слишком
  // сильный. Своя боевая сила = полевая армия + «сила от TON».
  const buildings = db.getPlayerBuildings(telegram_id);
  // Дрон 2026-08-12: визуальный баг — в разведке своя сила была 4.1, а в отчёте боя
  // 5.9. РАЗНИЦА = бонус крепости атакующего: с 2026-08-12 (паритет) отчёт боя
  // умножает силу атакующего на (1 + бонус форта) — см. строку ~1570 в /start, — а
  // карточка разведки показывала «голую» армию+TON без форта. Добавляем тот же
  // множитель, чтобы цифра в разведке совпадала с боевым отчётом.
  const myFortData = getFortressData(buildings);
  const myFortBonusPct = myFortData ? estimateFortressDefenseBonus(myFortData, researchBonuses) : 0;
  const myPower = Math.round((playerPower + playerDonorPower(player)) * (1 + myFortBonusPct / 100));
  const townhall = buildings.find(b => b.type === 'townhall');
  const thLevel = townhall?.level || 1;
  const now = Math.floor(Date.now() / 1000);
  // 2026-06-08: scout MUST mirror findOpponent's newbie filter. Previously
  // 3-day-protected newcomers were only blocked at attack time (409), so they
  // kept showing up in scout cards — and because the empty-pool fallback loop
  // below ignores `state.seen`, the same untouchable newbie was served over
  // and over (reported by Павел: "разведка всегда выдаёт одного под щитом 3 дня").
  // Newbie protection: см. модульный newbieShielded() — купол до месяца, но у
  // новых аккаунтов (с 01.08.2026) спадает, как только они сами вышли в PvP
  // (Olegka 2026-08-15). MIRRORED in bots.js findOpponent + the attack check below.
  // Owner/Oleg 2026-08-10: старые (>2 мес) заброшенные базы с ратушей 1 ур. не участвуют
  // в PvP-разведке (мёртвый груз, все с 0 войска). Зеркалируется в bots.js collectPvP().
  const DEAD_TH1_AGE_SEC = 60 * 24 * 3600;

  const playerClan = getClanForPlayer(telegram_id);
  const playerClanId = playerClan?.id || null;

  const noBots = process.env.NO_BOTS === 'true' || process.env.NO_BOTS === '1';
  const attackerIsDemo = isDemo(player);
  // Меч NFT Relikt (Олег 2026-08-16): владельцу меча в разведке показываем ВСЕХ —
  // и тех кто под щитом (купол/новичок), и тех кто нет (щит он пробивает мечом).
  const scouterHasSword = swordEquipped(player);
  // Ключ суток MSK — тот же, что в проверке «пробивал мечом 1/сутки» на атаке.
  const _swordDayScout = getMskDate();
  // PERF (2026-08-15): scout iterated all players and called db.getPlayerBuildings()
  // per candidate; that helper does Object.values(db.data.buildings).filter() — a full
  // scan of ALL ~41k buildings EACH call. With up to 5 widening tiers × hundreds of
  // candidates per /scout request, this pegged the main JS thread at ~100% CPU (profiled:
  // getPlayerBuildings 38% + collectScout/buildCandidate 42%) and made the whole game lag.
  // Fix: index buildings by player ONCE per request (single O(41k) pass) and look up per
  // candidate. Pure read-side; no persistent state, so external building deletes can't
  // desync it. The pick's authoritative buildings are still read via db.getPlayerBuildings.
  const _scoutBuildingsByPlayer = new Map();
  for (const _b of Object.values(db.data.buildings)) {
    let arr = _scoutBuildingsByPlayer.get(_b.playerId);
    if (!arr) { arr = []; _scoutBuildingsByPlayer.set(_b.playerId, arr); }
    arr.push(_b);
  }
  // PvP-лиги (Olegka 2026-08-19): вниз бить можно максимум на 2 лиги, вверх — без
  // ограничений. Карта строится 1 раз/запрос из того же power-рейтинга, что и лиги.
  const _leagueIdxMap = getLeagueIndexMap();
  const _atkLeagueIdx = _leagueIdxMap.has(telegram_id) ? _leagueIdxMap.get(telegram_id) : -1;
  const _atkHighLeague = isHighLeagueIndex(_atkLeagueIdx);
  const buildCandidate = (p, pBuildings, pTh, pThLevel, whiteFlag = false) => {
    const pThIcon = pTh ? getBuildingIcon(pTh) : '🏛️';
    const defResearch = getResearchBonuses(p.research || {});
    const defHeroes = getPlayerHeroBonuses(p);
    const defClan = getClanBonuses(p.telegramId);
    const armyPower = getArmyPower(p.troops, defResearch, defHeroes, defClan);
    const pFortData = getFortressData(pBuildings);
    // Oleg 2026-08-11: «нулевой человек, но стоит замок с катапультами/лучниками — сила
    // большая, а в разведке её не видно; люди идут маленьким объёмом и убиваются об замок».
    // ROOT CAUSE: garrisoned archers/catapults spawn as REAL stationary units in the battle
    // sim (server/battle.js), but scout power only counted FIELD troops (getArmyPower(troops)),
    // so a 0-troop base with a stacked castle showed ⚡0. Fold the garrison's real combat power
    // into the scouted power — capped by tower capacity exactly like the sim does, so we never
    // over-report units that wouldn't actually fight.
    const towerCap = ((pFortData?.towers?.towerCount || 0) * (pFortData?.towers?.capacityPerTower || 0));
    const catTowerCap = ((pFortData?.catapult_towers?.towerCount || 0) * (pFortData?.catapult_towers?.capacityPerTower || 0));
    const effGarrArchers = Math.min(pFortData?.garrisonedArchers || 0, towerCap);
    const effGarrCatapults = Math.min(pFortData?.garrisonedCatapults || 0, catTowerCap);
    const garrisonPower = getArmyPower({ archers: effGarrArchers, catapults: effGarrCatapults }, defResearch, defHeroes, defClan);
    // Oleg 2026-08-11: сила в разведке = ровно боевая сила из отчёта боя, т.е.
    // (полевая армия + гарнизон + сила от TON) × (1 + бонус крепости). Раньше
    // «сила от TON» (playerDonorPower) в карточку разведки не попадала, поэтому
    // цифра расходилась с отчётом боя и с рейтингом. Добавляем её.
    const donorPower = playerDonorPower(p);
    const defPower = armyPower + garrisonPower + donorPower;
    const fortBonus = estimateFortressDefenseBonus(pFortData, defResearch);
    const heroDefBonus = calcDefenseBonusPct(defHeroes);
    const researchDefBonus = calcDefenseBonusPct(defResearch);
    const clanDefBonus = calcDefenseBonusPct(defClan);
    const effectivePower = Math.round(defPower * (1 + fortBonus / 100));
    const levelDiff = Math.abs(pThLevel - thLevel);
    const powerDiff = Math.abs(effectivePower - playerPower);
    const score = levelDiff * 10000 + powerDiff;
    return { player: p, thLevel: pThLevel, thIcon: pThIcon, power: defPower, effectivePower, fortressLevel: pFortData?.level || 0, fortressBonus: fortBonus, heroDefBonus, researchDefBonus, clanDefBonus, garrisonedArchers: effGarrArchers, garrisonedCatapults: effGarrCatapults, score, isBot: !!p.isBot, whiteFlag: !!whiteFlag };
  };

  // Множество целей, по которым прямо сейчас идёт чужой незавершённый PvP-бой.
  // Разведка подбирала такие цели, а кнопка «В бой» тут же отбивалась target_busy
  // («Эту цель недавно атаковали») — зеркало проверки на атаке (Дрон 19.12).
  const _scoutBusySet = new Set();
  for (const _b of pendingBattles.values()) {
    if (_b.isPvP && _b.defenderId != null && String(_b.telegram_id) !== String(telegram_id)
        && now - _b.createdAt <= STALE_BATTLE_FINALIZE_SEC) {
      _scoutBusySet.add(String(_b.defenderId));
    }
  }

  // 2026-06-09: progressive matchmaking so scouting never dead-ends with
  // "no targets" after a long army-building session (reported by Олег: "28
  // разведок, нет доступных целей"). Mirrors findOpponent: widen the TH window,
  // then relax the already-seen filter, and finally drop the TH window entirely
  // (which still includes PvE bots) so there is always something to fight.
  // All the *protection* filters (dome, PvP cooldown, pair cooldown, newbie
  // shield, clanmates, min-troops) are ALWAYS enforced.
  const collectScout = ({ thWindow = null, ignoreSeen = false, humansOnly = false, includeDeadTh1 = false, ignoreNewbieShield = false, ignoreLeague = false, fullScan = false, allowShields = false, lootOnly = false } = {}) => {
    const out = [];
    let humanCount = 0;
    // Дрон 2026-08-07: scan from a RANDOM offset (circular) so each spin samples a
    // DIFFERENT slice of the whole map. Before, the fixed iteration order + early
    // cap always collected the same first ~60 players, so scouting looped on the
    // same handful and the thousands of other (incl. 0-troop) bases never showed.
    const all = Object.values(db.data.players);
    const startIdx = all.length > 0 ? Math.floor(Math.random() * all.length) : 0;
    for (let k = 0; k < all.length; k++) {
      const p = all[(startIdx + k) % all.length];
      if (p.telegramId === telegram_id || p.banned) continue;
      // Дрон 2026-08-07 fix: human tiers skip bots CHEAPLY here, so a random start
      // landing in a bot cluster can't fill the 500-cap with bots and starve real
      // targets → was returning "нет доступных целей". (Demo pool still gets bots.)
      if (humansOnly && p.isBot) continue;
      if (noBots && p.isBot) continue;
      // Служебные аккаунты рынка (mmk_ и пр., без флага isBot: пустые, без армии и добычи)
      // попадались в PvP как «боты» (Олег/Иван 18.12).
      if (!p.isBot && (p.systemAccount || /^(npc_|bot_|mmk_)/.test(String(p.telegramId)) || p.telegramId === 'SYSTEM')) continue;
      if (lootOnly && lootScoreOf(p.telegramId) < SCOUT_LOOT_MIN) continue;
      // Ратуша/строения цели — берём заранее (дешёвый O(1) lookup по заранее
      // построенной карте), т.к. они нужны и для «белого флага», и для карточки.
      const pBuildings = _scoutBuildingsByPlayer.get(p.telegramId) || [];
      const pTh = pBuildings.find(b => b.type === 'townhall');
      const pThLevel = pTh?.level || 1;
      // Олег 2026-08-17: заброшенные демо-королевства (TH1 старше 60 дней, ~5060 шт.)
      // ДОЛЖНЫ попадаться в разведке — обходят и демо-гейт, и фильтр «мёртвых TH1».
      // Над замком белый флаг; гарнизон выйдет в обороне, если он остался.
      const whiteFlag = isAbandonedKingdom(p, pThLevel, now);
      if (!p.isBot && p.demo && !whiteFlag) continue;
      if (attackerIsDemo && !p.isBot) continue;
      if (!p.isBot && p.excludeFromPvP) continue;
      const tot = p.troops ? Object.values(p.troops).reduce((s, v) => s + v, 0) : 0;
      // 2026-07-11 (owner: "грабить можно всех даже с нулевым войском"): a base with 0 troops
      // stays raidable. 2026-08-08 (owner/Oleg: "тысячи аккаунтов с нулевыми армиями не
      // попадаются в разведке — если аккаунту больше месяца, пусть попадаются"): dropped the
      // MIN_RAID_LOOT gate for HUMANS entirely, so old 0-troop / 0-loot bases show too. Age is
      // the ONLY visibility rule for humans now — the 30-day newbie shield below already hides
      // every account younger than a month, so any human reaching that check is ≥1 month old and
      // MUST be scoutable. Bots still need troops to be shown.
      if (tot === 0 && p.isBot) continue;
      if (!p.isBot && tot < MIN_ATTACKABLE_TROOPS) continue;
      // Спец-купол (Олег 2026-08-22): непробиваем никем — скрыт ВСЕМ, включая мечников.
      if (!p.isBot && p.domeUnbreakableUntil && p.domeUnbreakableUntil > now) continue;
      if (!p.isBot && p.domeExpiresAt && p.domeExpiresAt > now && !scouterHasSword) continue; // меч пробивает купол — показываем цель
      // NFT-щит виден ВСЕМ (Олег 2026-08-17): обычный игрок без меча теперь видит
      // щитоносцев и может нападать — щит отражает удары РАЗНЫХ нападающих, рушится 30-м.
      // НО после поражения владельца NFT-щита он прячется из поиска НИКОМУ (в т.ч.
      // мечникам) на 3 часа — передышка (Олег 2026-08-17). scoutHiddenUntil ставится
      // в finalizeBattle при проигрыше обороны / пробое щита.
      if (!p.isBot && p.scoutHiddenUntil && p.scoutHiddenUntil > now
          && shieldEquipped(p)) continue;
      // Пробит МЕЧОМ — сутки не виден МЕЧНИКАМ (Олег 2026-08-18). Обычные игроки без
      // меча его видят (штатная 3ч-передышка выше уже отработала).
      if (!p.isBot && scouterHasSword && p.swordHiddenUntil && p.swordHiddenUntil > now
          && shieldEquipped(p)) continue;
      // Уже пробивал МЕЧОМ обычный щит этой цели сегодня — повторно бить нельзя (1/сутки
      // на игрока), поэтому и в разведке её больше не показываем (Олег 2026-08-21:
      // «чтоб после пробития их не было — к вечеру их много становится»).
      if (!p.isBot && scouterHasSword && swordAlreadyPiercedToday(player, p.telegramId, _swordDayScout)) continue;
      // PvP-лиги (Olegka 2026-08-19): нельзя нападать вниз глубже чем на 2 лиги. Вверх
      // (на более сильных, в любой лиге) — можно всегда. Мечник (Olegka 2026-08-31) —
      // ИСКЛЮЧЕНИЕ: владелец надетого меча видит ВСЕ лиги, включая Нищую.
      const _defLeagueIdx = (!p.isBot && _leagueIdxMap.has(p.telegramId)) ? _leagueIdxMap.get(p.telegramId) : -1;
      // Дрон 2026-09-29: «в разведке все должны видеть тех, кто без купола» — лиговый гейт
      // в разведке СНЯТ (SCOUT_LEAGUE_GATE=false). Скрывают только купол/спец-купол/купол
      // новичка и служебные защиты (кулдауны, бронь, клан, demo).
      if (SCOUT_LEAGUE_GATE && !p.isBot && !ignoreLeague && !canAttackByLeague(_atkLeagueIdx, _defLeagueIdx, scouterHasSword)) continue;
      // Внутри высоких лиг (gold+) 1ч-передышку защитника в разведке снимаем: пул целей
      // крошечный и иначе все всегда на кулдауне → высшая лига видела 0–3 человек
      // (Олег 2026-08-20). Парный 3ч-кулдаун ниже фарм одного и того же не даёт.
      const _highVsHigh = _atkHighLeague && isHighLeagueIndex(_defLeagueIdx);
      if (!p.isBot && !_highVsHigh && isPvPCooldown(p.telegramId, { attackerHasSword: scouterHasSword })) continue;
      // Бронь разведки (Иван/Олег 2026-08-22): цель, которую уже разведал и держит
      // другой игрок, не показываем — «попался в разведке = он твой, пока не отменишь».
      if (!p.isBot && isScoutReservedByOther(p.telegramId, telegram_id)) continue;
      if (!p.isBot && getPvPPairCooldownRemaining(telegram_id, p.telegramId) > 0) continue;
      // Не подбираем цель, по которой прямо сейчас идёт чужой незавершённый бой —
      // иначе «В бой» сразу даст target_busy «недавно атаковали» (Дрон 19.12).
      if (!p.isBot && _scoutBusySet.has(String(p.telegramId))) continue;
      if (newbieShielded(p, now) && !scouterHasSword && !ignoreNewbieShield) continue; // Olegka 2026-08-24: новичок под куполом весь месяц, даже после выхода в PvP; меч NFT видит и пробивает (Олег 2026-08-16). ignoreNewbieShield — только в самом последнем fallback-тире (см. ниже), whale-защита newbieOutmatched при этом ОСТАЁТСЯ.
      // Кит не видит выбитого из купола новичка (Дрон/Олег 2026-08-24): даже после
      // выхода в PvP новичок скрыт от тех, кто кратно его сильнее — щита у него больше нет.
      if (!p.isBot && newbieOutmatched(p, myPower, now)) continue;
      if (!ignoreSeen && state.seen.has(p.telegramId) && (now - state.seen.get(p.telegramId)) < SCOUT_SEEN_TTL_SEC) continue;
      if (!p.isBot && playerClanId && p.clanId === playerClanId) continue;
      if (!p.isBot && pThLevel <= 1 && p.createdAt && (now - Math.max(p.createdAt, Number(p.newWorldAt) || 0)) > DEAD_TH1_AGE_SEC && !whiteFlag && !includeDeadTh1) continue; // мёртвые старые TH1 базы вне разведки — но «белый флаг» видно (Олег 2026-08-17); includeDeadTh1 снимает фильтр в последнем fallback-тире (Олег 2026-09-05: «без меча вообще нет целей — хотя бы нулевые армии должны попадаться»)
      if (thWindow != null && Math.abs(pThLevel - thLevel) > thWindow) continue;
      // NFT-щит без меча (Олег/Иван 18.12: «на щиты без меча не хочу, попадаются 50 из 300»):
      // не-мечнику щитоносцев не подбираем, кроме крайнего случая, когда иначе целей нет.
      if (!p.isBot && !scouterHasSword && !allowShields && shieldEquipped(p)) continue;
      out.push({ __SCOUT_LIGHT: true, player: p, pBuildings, pTh, pThLevel, whiteFlag, isBot: !!p.isBot }); // lightweight ref; heavy buildCandidate deferred to the single pick
      if (!p.isBot) humanCount++;
      // Perf (owner 2026-08-06): stop early once we have enough HUMAN candidates
      // (bots are only a fallback, so they must NOT fill the cap — that starved
      // real targets and made scouting return "no_targets"). Hard total cap 500
      // bounds the worst case without a full 7900-player scan.
      if (!fullScan && (humanCount >= 60 || out.length >= 500)) break;
    }
    return out;
  };

  // 2026-06-25: players & partner reported "PvP всегда выдаёт ботов, нет
  // реальных людей". Root cause: scout pooled bots + humans together and
  // ranked them by TH/power closeness, so the curated TH-matched PvE bots
  // consistently filled the top-5 and crowded out real opponents — even when
  // attackable humans existed. Fix: prefer humans. Walk the widening TH
  // windows looking for HUMAN candidates first; only fall back to PvE bots
  // when there is genuinely no attackable human anywhere. This mirrors
  // findOpponent()'s PvP-first philosophy. All protection filters (dome,
  // PvP cooldown, pair cooldown, 3-day newbie shield, clanmates, min-troops)
  // stay enforced inside collectScout().
  const scoutTiers = [
    { thWindow: 2, humansOnly: true },
    { thWindow: 3, humansOnly: true },
    { thWindow: 5, humansOnly: true },
    { thWindow: 5, ignoreSeen: true, humansOnly: true },
    // Final tier: ANY human, any TH, ignore recently-seen — with ~7k players this
    // ALWAYS returns targets (owner 2026-08-07: "показывай любые цели").
    { thWindow: null, ignoreSeen: true, humansOnly: true },
    // Last-resort tier (Олег 2026-09-05, forward от Lidiya): «без меча сегодня вообще
    // НЕТ доступных целей — вчера хотя бы нулевые армии попадались». Для не-мечника
    // активный человеческий пул схлопывается до 1–2 целей (лиги/купол/кулдауны), а
    // ~100 старых заброшенных TH1 с нулевой армией скрывал фильтр deadTH1 → разведка
    // упиралась в no_targets. Включаем эти «нулёвки» ТОЛЬКО когда всё выше пусто —
    // приоритет живых активных целей сохранён, но разведка больше не даёт «нет целей».
    { thWindow: null, ignoreSeen: true, humansOnly: true, includeDeadTh1: true },
    // Абсолютный last-resort (Olegka 2026-09-23, photo от Anastasiya: «разведка очень
    // редко срабатывает и даёт 1-2 цели, чаще целыми днями вообще нет результата»).
    // Диагностика: у неё (683161213, Серебро) и др. слабых игроков ВСЕ тиры выше
    // возвращали 0 — молодой playerbase, поэтому почти все цели в её лигах либо под
    // куполом новичка (<30д, newbieShielded), либо она не может бить вверх (лиговый
    // гейт atkIdx>=defIdx). Когда ВСЁ выше пусто — снимаем купол новичка и лиговый
    // гейт, чтобы разведка НИКОГДА не давала «нет целей» (владелец многократно:
    // «показывай любые цели»). Защиты, которые ОСТАЮТСЯ даже тут: настоящий купол/
    // спец-купол, whale-защита новичка (newbieOutmatched — кит всё равно не бьёт
    // слабого новичка ×8), клан, demo, excludeFromPvP, парный кулдаун/бронь.
    { thWindow: null, ignoreSeen: true, humansOnly: true, includeDeadTh1: true, ignoreNewbieShield: true, ignoreLeague: true },
    // Щитоносцы — только если без них целей нет совсем (18.12).
    { thWindow: null, ignoreSeen: true, humansOnly: true, includeDeadTh1: true, ignoreNewbieShield: true, ignoreLeague: true, allowShields: true },
  ];
  // Не-мечнику (Олег/Иван 18.12): сначала по всей карте ищем тех, у кого в складе грабежа
  // есть что забрать (≥ SCOUT_LOOT_MIN в пересчёте на золото, ратуша ±3); пусто — обычные тиры.
  if (!scouterHasSword) scoutTiers.unshift({ thWindow: 3, humansOnly: true, fullScan: true, lootOnly: true });
  // Мечник (Дрон 2026-12-10): сначала вся карта без окна ратуши (ещё не виденные за
  // 30 мин), из неё ниже берём самого богатого по рейтингу грабежа (lootScoreOf).
  if (scouterHasSword) scoutTiers.unshift({ thWindow: null, humansOnly: true, fullScan: true });
  let candidates = [];
  const _tierDbg = [];
  for (const opts of scoutTiers) {
    const humans = collectScout(opts).filter(c => !c.isBot);
    _tierDbg.push(humans.length);
    if (humans.length) { candidates = humans; break; }
  }
  // 2026-07-11 (owner: "ботов из игры удаляй для атак, пусть сами играют"): real players never
  // get bots as attack targets — the whole real map is raidable now, so a human is always found.
  // The ONLY exception is demo/free-entry attackers, who are barred from raiding real bases
  // (filtered above), so they still get the bot pool as their sandbox.
  if (candidates.length === 0 && attackerIsDemo) {
    candidates = collectScout({ thWindow: null, ignoreSeen: true });
  }
  if (candidates.length === 0) {
    console.log(`[SCOUT-DBG] no_targets tid=${telegram_id} th=${thLevel} demo=${attackerIsDemo} clan=${playerClanId || 0} players=${Object.keys(db.data.players || {}).length} tiers=[${_tierDbg.join(',')}] seen=${state.seen.size}`);
    return res.status(404).json({ error: 'no_targets', message: 'No available targets' });
  }
  if (process.env.SCOUT_DEBUG) console.log(`[SCOUT-DBG] ok tid=${telegram_id} th=${thLevel} tiers=[${_tierDbg.join(',')}] cand=${candidates.length}`);

  // Дрон 2026-08-07: pick a RANDOM fresh candidate from the whole pool — NOT one
  // of the 5 closest-by-power. The top-5 restriction was the core reason scouting
  // cycled the same 3-5 bases and never surfaced the thousands of other targets.
  // Мечнику — цель с максимумом ресурсов для грабежа (Дрон 2026-12-10).
  // Не-мечнику — случайная цель, но сначала из тех, у кого есть что забрать (Олег/Иван 18.12:
  // «провоевал и ничего не получил»); пустые склады — только если других нет.
  const _withLoot = scouterHasSword ? candidates : candidates.filter(c => lootScoreOf(c.player.telegramId) >= SCOUT_LOOT_MIN);
  const _pool = _withLoot.length ? _withLoot : candidates;
  const _pickRef = scouterHasSword
    ? candidates.reduce((best, c) => (lootScoreOf(c.player.telegramId) > lootScoreOf(best.player.telegramId) ? c : best))
    : _pool[Math.floor(Math.random() * _pool.length)];
  // Build the full (heavy) candidate for the chosen target only — collectScout
  // pushes lightweight refs (perf), so power/effectivePower/thLevel/fortress are
  // computed here for the single pick. Без этого «Сила противника» = 0/NaN.
  const pick = _pickRef && _pickRef.__SCOUT_LIGHT
    ? buildCandidate(_pickRef.player, _pickRef.pBuildings, _pickRef.pTh, _pickRef.pThLevel, _pickRef.whiteFlag)
    : _pickRef;

  ticketInfo.tickets--;
  ticketInfo.nextTicketAt = ticketInfo.tickets < ticketInfo.max ? ticketInfo.lastRegen + ticketInfo.regenMs : 0;
  persistScoutTickets(telegram_id, ticketInfo);
  state.seen.set(pick.player.telegramId, now);
  // Бронь (Иван/Олег 2026-08-22): освобождаем прошлую цель этого разведчика и
  // бронируем новую за ним на SCOUT_RESERVE_TTL — пока не нападёт/отменит/сменит.
  releaseScoutReservationsBy(telegram_id);
  if (!pick.isBot) reserveScoutTarget(pick.player.telegramId, telegram_id);

  const defBuildings = db.getPlayerBuildings(pick.player.telegramId);
  const defClanBonus = getClanBonuses(pick.player.telegramId);
  const defWCap = getWarehouseCapacity(defBuildings, defClanBonus.warehouse_capacity_pct || 0);
  const lootPreview = {};
  const approxRes = {};
  const roundApprox = (n) => {
    n = Math.max(0, Math.floor(Number(n) || 0));
    if (n < 100) return n;
    const mag = Math.pow(10, Math.floor(Math.log10(n)) - 1);
    return Math.round(n / mag) * mag;
  };
  if (!pick.isBot) {
    for (const r of ['gold', 'food', 'wood', 'ore']) {
      const total = pick.player.resources?.[r] || 0;
      // Olegka 2026-08-15: превью грабежа = доля «склада грабежа», которую реально
      // можно забрать за один бой (PVP_LOOT_VAULT_GRAB_PCT), а не весь склад.
      // Olegka 2026-08-19: держателю надетого меча превью грабежа ×2 (как и сам грабёж).
      lootPreview[r] = Math.floor((pick.player.lootVault?.[r] || 0) * PVP_LOOT_VAULT_GRAB_PCT * (scouterHasSword ? 2 : 1));
      approxRes[r] = roundApprox(total);
    }
    // Olegka 2026-08-28: превью TON-грабежа из склада (15% за пробой, ×2 с надетым мечом).
    lootPreview.tons = +(((Number(pick.player.lootVault?.tons) || 0) * PVP_LOOT_VAULT_TON_GRAB_PCT * (scouterHasSword ? PVP_LOOT_VAULT_TON_SWORD_MULT : 1)).toFixed(6));
  }

  const troops = pick.player.troops || {};
  const totalTroops = Object.values(troops).reduce((s, v) => s + (Number(v) || 0), 0);

  // 2026-05-20: composition mix (percent share per troop type). With the
  // new counter-matrix the *shape* of the enemy army matters as much as
  // its raw power — but we don't want to leak exact unit counts (that
  // would trivialize scouting in PvP). Percent shares let the attacker
  // pick the right counter ("65% infantry → bring archers") without
  // knowing the exact head count. Rounded to whole percents so the four
  // values always sum to 100.
  const TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
  const troopMix = { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };
  if (totalTroops > 0) {
    let assigned = 0;
    for (let i = 0; i < TYPES.length; i++) {
      const tType = TYPES[i];
      if (i === TYPES.length - 1) {
        troopMix[tType] = Math.max(0, 100 - assigned); // last gets the rest, no rounding drift
      } else {
        const pct = Math.round(((Number(troops[tType]) || 0) / totalTroops) * 100);
        troopMix[tType] = pct;
        assigned += pct;
      }
    }
  }

  // Olegka 2026-08-17: «в разведке люди должны видеть КОНТРУ на их состав армии —
  // почему они могут проиграть, нападая на с виду не сильного игрока». Считаем
  // ту же контру, что боёвка применяет к потерям (armyCounterScore/counterPowerAdvantage
  // между МОИМ живым составом и составом цели). adv<1 = мой состав контрят →
  // потери будут выше, чем предполагает голая «сила». Плюс подсказываем, какой тип
  // юнитов эффективен против доминирующего типа обороны цели.
  const TROOP_LABELS = { infantry: 'пехота', archers: 'лучники', cavalry: 'конница', catapults: 'катапульты' };
  let counterInfo = null;
  if (!pick.isBot && totalTroops > 0) {
    const myTotal = Object.values(player.troops || {}).reduce((s, v) => s + (Number(v) || 0), 0);
    // Доминирующий тип обороны цели (по составу, не по силе — так игрок читает мигом).
    let defMainType = 'infantry', defMainCnt = -1;
    for (const t of TYPES) {
      const c = Number(troops[t]) || 0;
      if (c > defMainCnt) { defMainCnt = c; defMainType = t; }
    }
    // Лучший контр-юнит против доминирующего типа обороны.
    let recType = defMainType, recMult = 0;
    for (const t of TYPES) {
      const m = COUNTER_MATRIX[t]?.[defMainType] ?? 1;
      if (m > recMult) { recMult = m; recType = t; }
    }
    // Мой доминирующий тип (что я поведу по умолчанию).
    let myMainType = null, myMainCnt = -1;
    for (const t of TYPES) {
      const c = Number(player.troops?.[t]) || 0;
      if (c > myMainCnt) { myMainCnt = c; myMainType = t; }
    }
    // Дрон 12.12: плашка писала «+200%» по старой матрице (×3), а бой решает формула v2,
    // где контра между полными армиями ≈ ±5%. При v2 считаем adv той же контрой, что и R.
    let adv = myTotal > 0 ? counterPowerAdvantage(player.troops, troops) : 1;
    if (BATTLE_FORMULA_V2 && myTotal > 0) {
      try {
        const sA = v2ArmyShares(player.troops || {}), sD = v2ArmyShares(troops || {});
        let mine = 0, theirs = 0;
        for (const t of TYPES) {
          if (sA[t]) mine += sA[t] * v2CounterVsComposition(t, troops || {});
          if (sD[t]) theirs += sD[t] * v2CounterVsComposition(t, player.troops || {});
        }
        if (mine > 0 && theirs > 0) adv = mine / theirs;
      } catch (e) { console.warn('[scout] v2 counter', e.message); }
    }
    counterInfo = {
      v2: !!BATTLE_FORMULA_V2,
      adv: Math.round(adv * 100) / 100,          // >1 = я контрю их, <1 = меня контрят
      disadvantaged: adv < 0.85,                 // мой состав в контр-невыгоде
      advantaged: adv > 1.18,                    // мой состав хорошо контрит цель
      defMainType,
      defMainLabel: TROOP_LABELS[defMainType],
      defMainPct: troopMix[defMainType] || 0,
      recType,
      recLabel: TROOP_LABELS[recType],
      myMainType,
      myMainLabel: myMainType ? TROOP_LABELS[myMainType] : null,
      myMainCounteredBy: (() => {
        // какой тип обороны сильнее всего бьёт мой доминирующий состав
        if (!myMainType) return null;
        let worst = null, worstMult = 1.35; // порог: только явная контра
        for (const t of TYPES) {
          const m = COUNTER_MATRIX[t]?.[myMainType] ?? 1;
          if (m > worstMult && (Number(troops[t]) || 0) > 0) { worstMult = m; worst = t; }
        }
        return worst ? TROOP_LABELS[worst] : null;
      })(),
    };
  }

  // 2026-05-23: expose the target's clan info to the scout card so the
  // attacker can see "[CLAN] Username" and start tracking clan-vs-clan
  // damage manually for tournaments / king runs. PvE bots don't get a
  // clan tag (they're stateless). Empty string if the player is unclanned.
  const targetClan = pick.isBot ? null : getClanForPlayer(pick.player.telegramId);

  // Лига цели (Olegka 2026-08-20): показываем в разведке название и цвет лиги
  // (радуга красный→синий). Индекс из того же power-кэша, что и вкладка «Лиги».
  const _tgtLeagueIdx = (!pick.isBot && _leagueIdxMap.has(pick.player.telegramId))
    ? _leagueIdxMap.get(pick.player.telegramId) : -1;
  const _tgtLeagueMeta = _tgtLeagueIdx >= 0 ? getLeagueMeta(_tgtLeagueIdx) : null;

  // v2.1-прогноз (Дрон 11.09 «проверь калькулятор разведки»): тот же решатель, что решает исход боя —
  // ВСЯ моя армия vs армия+гарнизон цели, прокачка обеих сторон, сила от TON, крепость (защитник fort,
  // атакующий — паритет через global). Клиент масштабирует R по доле отправляемых войск.
  let v2Forecast = null;
  if (BATTLE_FORMULA_V2) {
    try {
      const tp = pick.player || {};
      const defArmy = { ...(tp.troops || {}) };
      defArmy.archers = (defArmy.archers || 0) + (pick.garrisonedArchers || 0);
      defArmy.catapults = (defArmy.catapults || 0) + (pick.garrisonedCatapults || 0);
      const dR = pick.isBot ? {} : getResearchBonuses(tp.research), dH = pick.isBot ? {} : getPlayerHeroBonuses(tp), dC = pick.isBot ? {} : getClanBonuses(tp.telegramId);
      const atkRaw = getArmyPower(player.troops, researchBonuses, heroBonuses, clanBonuses);
      const defRaw = getArmyPower(defArmy, dR, dH, dC);
      const v2 = resolveBattleV2(player.troops || {}, defArmy, {
        attackerBonuses: v2BonusesFor(researchBonuses, heroBonuses, clanBonuses, { donate: atkRaw > 0 ? (playerDonorPower(player) / atkRaw) * 100 : 0, global: myFortBonusPct }),
        defenderBonuses: v2BonusesFor(dR, dH, dC, { donate: (!pick.isBot && defRaw > 0) ? (playerDonorPower(tp) / defRaw) * 100 : 0, fort: pick.fortressBonus || 0 }),
      });
      v2Forecast = { ratio: Number.isFinite(v2.ratio) ? +v2.ratio.toFixed(3) : (v2.ratio === Infinity ? 999 : 0), winner: v2.winner, effA: Math.round(v2.effAttacker || 0), effD: Math.round(v2.effDefender || 0), win: 1.05, lose: 0.95 };
    } catch (e) { console.warn('[scout] v2 forecast', e.message); }
  }

  const target = {
    id: pick.player.telegramId,
    v2Forecast,
    username: pick.player.displayName || pick.player.username || 'Player',
    clanName: targetClan?.name || '',
    clanTag:  targetClan?.tag  || '',
    clanId:   targetClan?.id   || null,
    power: pick.power,
    effectivePower: pick.effectivePower,
    myPower,
    fortressLevel: pick.fortressLevel,
    fortressBonus: pick.fortressBonus,
    heroDefBonus: pick.heroDefBonus || 0,
    researchDefBonus: pick.researchDefBonus || 0,
    clanDefBonus: pick.clanDefBonus || 0,
    garrisonedArchers: pick.garrisonedArchers || 0,
    garrisonedCatapults: pick.garrisonedCatapults || 0,
    thLevel: pick.thLevel,
    thIcon: pick.thIcon,
    totalTroops,
    troopMix,
    counterInfo,
    isBot: pick.isBot,
    // Лига цели (Olegka 2026-08-20): индекс + название/иконка/цвет по радуге.
    leagueIdx: _tgtLeagueIdx,
    leagueName: _tgtLeagueMeta?.name || null,
    leagueIcon: _tgtLeagueMeta?.icon || null,
    leagueColor: _tgtLeagueMeta?.color || null,
    // Олег 2026-08-17: «белый флаг» — заброшенное демо-королевство (TH1 >60д).
    // Открыто для грабежа, гарнизон (если остался) выйдет в обороне.
    whiteFlag: !!pick.whiteFlag,
    lootPreview: pick.isBot ? null : lootPreview,
    approxRes: pick.isBot ? null : approxRes,
    hasDome: !pick.isBot && !!pick.player.domeExpiresAt && pick.player.domeExpiresAt > now,
    // Меч NFT Relikt (Олег 2026-08-17): владельцу меча в разведке показываем,
    // кто под куполом/защитой новичка (меч это пробивает), а кто открыт.
    underShield: !pick.isBot && (((!!pick.player.domeExpiresAt && pick.player.domeExpiresAt > now)) || newbieShielded(pick.player, now)),
    scouterHasSword,
    // NFT LightSword winners (the 12): show their sword + avatar with the
    // golden knight-armor frame when scouted. Owner task Oleg 2026-08-08.
    avatarUrl: pick.isBot ? null : (pick.player.avatarUrl || null),
    // Показываем только АКТИВНЫЙ реликт (2026-09-03): у владельца меча И щита в бою
    // работает лишь один, поэтому в разведке он и виден именно тем, что активно.
    nftSwordUrl: (!pick.isBot && reliktKindOf(pick.player) === 'sword') ? getNftReliktThumb(pick.player.telegramId) : null,
    nftSwordFullUrl: (!pick.isBot && reliktKindOf(pick.player) === 'sword') ? getNftReliktUrl(pick.player.telegramId) : null,
    eliteFrame: !pick.isBot && reliktKindOf(pick.player) === 'sword',
    // NFT Shield owners: silver frame + shield badge shown when scouted (Oleg 2026-08-16).
    nftShieldUrl: (!pick.isBot && reliktKindOf(pick.player) === 'shield') ? getNftReliktShieldThumb(pick.player.telegramId, [pick.player.username, pick.player.basiliskLinkUsername]) : null,
    shieldFrame: !pick.isBot && reliktKindOf(pick.player) === 'shield',
    // Скинбокс (Olegka 2026-08-27): косметический скин — показываем в разведке как
    // бейдж, но он НИЧЕГО не значит в бою (чистый прикол/статус).
    skinUrl: pick.isBot ? null : getSkinboxThumb(pick.player, pick.player.telegramId),
  };

  state.current = target;

  // Olegka 2026-08-17: «атаковал тот же состав, что в разведке — а сила в отчёте
  // другая, и так каждый раз». ROOT: scout и /start считают силу врага одной и той
  // же детерминированной формулой (армия+гарнизон+TON)×(1+форт), но /start читает
  // ЖИВЫЕ войска защитника — если тот за 3-5 сек что-то дообучил, атака идёт по
  // НОВОЙ армии, и цифры расходятся. Морозим точный состав из разведки: немедленная
  // атака той же цели бьёт и показывает ровно то, что было в карточке (см. /start).
  if (!pick.isBot) {
    state.enemySnapshot = {
      id: pick.player.telegramId,
      troops: { ...(pick.player.troops || {}) },
      power: pick.effectivePower,
      at: now,
    };
  } else {
    state.enemySnapshot = null;
  }

  res.json({
    target,
    scoutInfo: { tickets: ticketInfo.tickets, max: ticketInfo.max, regenMs: ticketInfo.regenMs, nextTicketAt: ticketInfo.nextTicketAt },
  });
});

router.get('/scout/status', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const state = getScoutState(telegram_id);
  const player = db.getOrCreatePlayer(telegram_id);
  const ticketInfo = getScoutTickets(player);
  persistScoutTickets(telegram_id, ticketInfo);
  const atkInfo = getDailyAttackInfo(player, telegram_id);
  res.json({
    current: state.current || null,
    scoutInfo: { tickets: ticketInfo.tickets, max: ticketInfo.max, regenMs: ticketInfo.regenMs, nextTicketAt: ticketInfo.nextTicketAt },
    attackInfo: {
      used: atkInfo.used,
      limit: atkInfo.limit,
      tickets: atkInfo.tickets,
      extraBought: atkInfo.extraBought,
      extraMax: atkInfo.extraMax,
      extraNextPrice: atkInfo.extraNextPrice,
      extraPrices: atkInfo.extraPrices,
    },
  });
});

router.post('/scout/clear', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const state = getScoutState(telegram_id);
  state.current = null;
  releaseScoutReservationsBy(telegram_id); // отмена — освобождаем разведанную цель
  res.json({ ok: true });
});

// Клиентский «маячок» ошибки рендера (Olegka 2026-08-27, чёрный экран после
// разведки). Мини-апп в Telegram не даёт увидеть консоль на телефоне, поэтому
// когда экран боя ловит исключение рендера, шлём его сюда — только в лог сервера,
// чтобы точно поймать проблемное поле разведки. Никаких данных игрока не меняем.
router.post('/client-error', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  try {
    const b = req.body || {};
    const ctx = String(b.context || 'unknown').slice(0, 40);
    const msg = String(b.message || '').slice(0, 300);
    const target = b.targetId != null ? String(b.targetId).slice(0, 40) : '';
    const stack = String(b.stack || b.componentStack || '').slice(0, 800).replace(/\s+/g, ' ');
    console.error(`[CLIENT-ERR] ctx=${ctx} by=${telegram_id || '?'} target=${target} msg="${msg}" stack="${stack}"`);
  } catch (_) { /* лог не должен ронять запрос */ }
  res.json({ ok: true });
});

// --- Anti-autoclicker captcha ---
router.post('/captcha/new', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  res.json({ captcha: newChallenge() });
});

router.post('/captcha/solve', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const { token, answer } = req.body || {};
  const result = solveChallenge(telegram_id, token, answer);
  if (result.ok) return res.json({ ok: true });
  const banRem = getCaptchaBanRemaining(telegram_id);
  res.status(400).json({
    error: 'captcha_wrong',
    reason: result.reason,
    captcha: newChallenge(),
    banRemainingSec: banRem,
  });
});

router.post('/start', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  let { troops, forceDomeRemove, targetId, useExtraAttack, revenge, revengePay } = req.body;
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  // Живая оборона (17.12): цель в игре → бой вживую в долине, итог потом сюда же (_liveResume/_liveWinner).
  if (liveTryStart(req, res, router, liveSideCfg)) return;
  // Бой пачками (Дрон 17.12): войска не выбираются до боя — вся армия в «картах», отряды выпускаются по ходу боя.
  if (waveTryOpen(req, res, router, waveSideInfo)) return;
  const isRevenge = !!revenge && !!targetId;
  let vasiliskGuard = false; // пробный прогон по замку с Василиском: не жжём, только помечаем (Дрон 17.12)

  const captchaBanRem = getCaptchaBanRemaining(telegram_id);
  if (captchaBanRem > 0) {
    return res.status(429).json({ error: 'pvp_captcha_ban', remainingSec: captchaBanRem });
  }

  // Anti-autoclicker gate: require a recently-solved captcha before any battle
  // side effects (dome removal, ticket spend, …). A valid pass covers a batch
  // of attacks so legit players are barely interrupted; autoclickers tapping a
  // fixed coordinate can't solve the randomized challenge.
  if (!req._liveResume && captchaEnabled() && !hasValidPass(telegram_id)) { // капча проверена до живого боя
    return res.status(428).json({ error: 'captcha_required', captcha: newChallenge() });
  }

  const dome = getDomeStatus(telegram_id);
  if (dome?.active && !forceDomeRemove) {
    const hours = Math.floor(dome.remainingSec / 3600);
    const mins = Math.floor((dome.remainingSec % 3600) / 60);
    return res.status(409).json({
      error: 'dome_active',
      message: `You have an active Shield Dome (${hours}h ${mins}m remaining). If you attack, the dome will be removed!`,
      dome,
    });
  }
  if (dome?.active && forceDomeRemove) {
    removeDome(telegram_id);
  }

  const player = db.getOrCreatePlayer(telegram_id);
  completeTraining(player);

  // ❄️ Зима: «холодные» королевства (очаг не оплачен яйцами) воевать не могут.
  if (isWinter() && !isWarm(player, db.getPlayerBuildings(telegram_id))) {
    return res.status(403).json({
      error: 'winter_frozen',
      message: 'Зима: подкиньте яйца Василиска в очаг, чтобы согреть королевство — тогда снова можно воевать.',
    });
  }

  // 🍗 Бунт войск (Олег 2026-08-22): солдаты требуют паёк — 1/10 яйца Василиска
  // на бойца в сутки — иначе в бой не идут. Пока паёк не оплачен — атака заблокирована.
  if (isTroopMutiny(player)) {
    return res.status(403).json({
      error: 'troop_mutiny',
      message: 'Бунт войск! Солдаты требуют паёк — 1/10 яйца Василиска на бойца в сутки. Выдайте паёк, чтобы они снова пошли в бой.',
      troopDailyEggCost: getTroopRationDailyEggCost(player),
      troopCount: getTotalTroopsFor(player),
    });
  }

  for (const [id, b] of pendingBattles) {
    if (b.telegram_id === telegram_id) {
      finalizeBattle(b, 1.0, false);
      pendingBattlesDelete(id);
    }
  }

  const attackInfo = getDailyAttackInfo(player, telegram_id);
  let usedTicket = false;
  let usedExtraAttackPrice = 0;

  // ── Схватка отмщения ───────────────────────────────────────────────────────
  // Обидчик должен быть в списке; плата 10000 голд ИЛИ 0.01 TON (внутриигровой
  // баланс — сток). Списываем на коммите (внизу), как extra-attack. Месть НЕ
  // упирается в суточный лимит и пар-кулдаун.
  let usedRevenge = false;
  let revengeGoldCharge = 0;
  let revengeTonCharge = 0;
  if (isRevenge) {
    const inList = (player.offenders || []).some(o => o && String(o.id) === String(targetId));
    if (!inList) {
      return res.status(409).json({ error: 'not_an_offender', message: 'Этого игрока нет в списке обидчиков' });
    }
    usedRevenge = true;
    if (revengePay === 'ton') {
      if ((Number(player.tons) || 0) < REVENGE_TON_PRICE) {
        return res.status(400).json({ error: 'not_enough_ton', message: `Недостаточно GRAM (нужно ${REVENGE_TON_PRICE})` });
      }
      revengeTonCharge = REVENGE_TON_PRICE;
    } else {
      if ((Number(player.resources?.gold) || 0) < REVENGE_GOLD_PRICE) {
        return res.status(400).json({ error: 'not_enough_gold', message: `Недостаточно золота (нужно ${REVENGE_GOLD_PRICE})` });
      }
      revengeGoldCharge = REVENGE_GOLD_PRICE;
    }
  }

  if (!isRevenge && !DAILY_ATTACK_UNLIMITED && attackInfo.used >= attackInfo.limit) {
    // Path priority when the cap is hit:
    //   1) Player explicitly opted into the gold-pay path (useExtraAttack).
    //   2) Otherwise, fall back to attack_ticket from inventory if any.
    //   3) Otherwise reject with full purchase metadata so the client
    //      can offer the gold modal.
    const buildLimitPayload = () => ({
      used: attackInfo.used,
      limit: attackInfo.limit,
      tickets: attackInfo.tickets,
      extraBought: attackInfo.extraBought,
      extraMax: attackInfo.extraMax,
      extraNextPrice: attackInfo.extraNextPrice,
    });
    if (useExtraAttack) {
      if (attackInfo.extraNextPrice == null) {
        return res.status(429).json({
          error: 'extra_attack_limit',
          message: `You've already bought ${BUY_EXTRA_ATTACK_MAX_PER_DAY} extra battles today. Limit resets at midnight MSK.`,
          attackInfo: buildLimitPayload(),
        });
      }
      const price = attackInfo.extraNextPrice;
      const goldNow = Number(player.resources?.gold || 0);
      if (goldNow < price) {
        return res.status(400).json({
          error: 'not_enough_gold',
          message: `Not enough gold (need ${price}, have ${Math.floor(goldNow)})`,
          attackInfo: buildLimitPayload(),
        });
      }
      // 2026-05-17: DO NOT mutate `player.resources` here. We apply the
      // gold debit at the bottom of the handler, after all downstream
      // validations (30s cooldown, target dome/PvP-cooldown/clanmate/TH,
      // troops, deploy cap, etc.) have passed. Previously the deduction
      // happened in-place and any early `return res.status(...)` left
      // the in-memory player with reduced gold; eventually some other
      // updatePlayer call would persist it, so users saw their gold
      // disappear without an actual battle being recorded. See bug
      // report from 7789801686 (Иван) on 2026-05-17.
      usedExtraAttackPrice = price;
    } else if (attackInfo.tickets > 0) {
      // 2026-05-17: same pattern as above — defer ticket consumption
      // until the battle is actually committed. Mutating
      // `player.inventory` before downstream validation could leave the
      // user with a missing ticket and no battle. We just record the
      // intent here; the actual `removeItems` happens at the bottom.
      if ((player.inventory?.attack_ticket || 0) > 0) {
        usedTicket = true;
      } else {
        return res.status(429).json({
          error: 'attack_limit',
          attackInfo: buildLimitPayload(),
        });
      }
    } else {
      return res.status(429).json({
        error: 'attack_limit',
        attackInfo: buildLimitPayload(),
      });
    }
  }

  const sendTroops = {};
  let totalSend = 0;
  for (const type of TROOP_TYPES) {
    const count = Math.max(0, Math.floor(Number(troops?.[type]) || 0));
    if (count > (player.troops?.[type] || 0)) {
      return res.status(400).json({ error: `Not enough ${TROOP_CONFIG[type].namePlural}` });
    }
    sendTroops[type] = count;
    totalSend += count;
  }
  if (totalSend === 0) return res.status(400).json({ error: 'Select at least 1 unit' });

  // Battle deploy cap — limits the army that can be deployed in a single
  // PvP/bot attack. Locks the current PvP balance during the rebalance
  // transition: even players with huge stockpiled armies can only field a
  // max of BATTLE_DEPLOY_CAP units per battle, so losses (winner ~10%,
  // loser ~25% of deployed) stay bounded vs. the looted resources.
  // BATTLE_DEPLOY_CAP=0 (default) → no cap. Set a positive number to restore
  // the old 10k attack deploy limit (defender still fields full garrison).
  const battleDeployCap = (() => {
    const raw = Number(process.env.BATTLE_DEPLOY_CAP);
    if (raw === 0) return 0;
    if (Number.isFinite(raw) && raw > 0) return Math.floor(raw);
    return 0;
  })();
  if (battleDeployCap > 0 && totalSend > battleDeployCap) {
    return res.status(400).json({
      error: 'battle_deploy_cap',
      message: `Can deploy at most ${battleDeployCap} units in one battle`,
      cap: battleDeployCap,
      requested: totalSend,
    });
  }

  const now = Math.floor(Date.now() / 1000);

  // Olegka 2026-09-06 («люди жалуются на КД между атаками — убери КД»): снят
  // глобальный 30-секундный перезаряд между PvP-атаками. Атаковать можно подряд,
  // ограничение остаётся только суточным лимитом атак/билетами. lastBattleTime
  // по-прежнему обновляется ниже, но больше не блокирует следующую атаку.
  const PVP_BETWEEN_ATTACKS_CD = Number(process.env.PVP_BETWEEN_ATTACKS_CD_SEC) || 0;
  if (PVP_BETWEEN_ATTACKS_CD > 0 && lastBattleTime[telegram_id] && now - lastBattleTime[telegram_id] < PVP_BETWEEN_ATTACKS_CD) {
    const wait = PVP_BETWEEN_ATTACKS_CD - (now - lastBattleTime[telegram_id]);
    return res.status(429).json({ error: `Wait ${wait}s before the next battle` });
  }

  const researchBonuses = getResearchBonuses(player.research);
  const heroBonuses = getPlayerHeroBonuses(player);
  const clanBonuses = getClanBonuses(telegram_id);
  const playerStats = {};
  for (const type of TROOP_TYPES) playerStats[type] = getTroopStats(type, researchBonuses, heroBonuses, clanBonuses);
  // «Сила от TON» (владелец, по фото): к силе армии в отчёте/бою прибавляем очки
  // за TON, потраченный игроком на скилы внутри игры (playerDonorPower). Не за
  // задепанный/лежащий TON — только за реально вложенный в развитие.
  //
  // 2026-08-11 (Oleg): «выступаешь даже одним пехотинцем — а считается вся твоя
  // сила, это неправильно; сила должна зависеть от того, сколько юнитов идёт в
  // бой». Армейская часть уже считается по sendTroops (ушёл 1 юнит → крошечная
  // armyPower). Но раньше внеармейная «сила от TON» прибавлялась ПОЛНОСТЬЮ — и
  // кит, выведя 1 юнита из тысячной армии, авто-выносил защитника через
  // safeguard/powerRatio. Теперь эту TON-силу масштабируем долей армии, реально
  // ушедшей в поход: вышел 1 из 1000 → получаешь ~0.1% TON-силы.
  const totalArmyOwned = TROOP_TYPES.reduce((s, t) => s + (player.troops?.[t] || 0), 0);
  const deployFraction = totalArmyOwned > 0 ? Math.min(1, totalSend / totalArmyOwned) : 1;
  let playerPower = getArmyPower(sendTroops, researchBonuses, heroBonuses, clanBonuses) + playerDonorPower(player) * deployFraction;

  const buildings = db.getPlayerBuildings(telegram_id);
  const townhall = buildings.find(b => b.type === 'townhall');
  const thLevel = townhall?.level || 1;
  let playerThIcon = townhall ? getBuildingIcon(townhall) : '🏛️';
  let playerThLevel = thLevel;
  const playerCity = calcCityStats(buildings, researchBonuses, clanBonuses, heroBonuses);

  let attackerFortData = getFortressData(buildings);
  if (attackerFortData) {
    const fortress = buildings.find(b => b.type === 'fortress');
    if (fortress) {
      playerThIcon = getBuildingIcon(fortress);
      playerThLevel = fortress.level || 1;
    }
  }

  let opponent;
  // Меч NFT Relikt против щитов (Олег 2026-08-16) — флаги коммитятся ниже.
  const swordDay = attackInfo.today;         // ключ суток MSK
  let swordPiercesNormal = false;            // меч пробил обычный щит цели (лог 1/сутки на цель)
  let swordBreaksNftShield = false;          // 3-й РАЗНЫЙ мечник за сутки — рушим NFT-щит, грабёж 1/сутки
  let swordBreakAttackers = null;            // список мечников на момент пробоя (пишем на коммите)
  let nftShieldBreak = false;                // 30-й РАЗНЫЙ нападающий без меча — рушим NFT-щит
  // ── «В бой без разведки» (targetId=null) прогоняем через ту же целевую ветку ──
  // Олег 2026-09-06: «щитоносцев должно находить и не в разведке, но щиты должны работать
  // так же как когда их находят с разведкой». Раньше авто-путь звал findOpponent и шёл
  // прямо в simulateBattle мимо всей щит-логики (отражение/пробой/меч/передышка живут
  // ТОЛЬКО в ветке if (targetId)). Теперь: выбираем цель заранее, и если это ЧЕЛОВЕК —
  // усыновляем его как targetId и падаем в ту же ветку → щит отрабатывает идентично.
  // findOpponent зовём с skipMark: пару/кулдаун отметит целевая ветка на коммите (иначе
  // её же проверка pvp_pair_cooldown ложно отклонит бой). Боты идут прежним путём (else).
  let autoBotOpponent = null;   // бот, выбранный авто-подбором (или null) — для ветки else
  let autoRoutedTarget = false; // targetId выставлен авто-подбором, а не игроком
  if (!targetId) {
    const _autoPick = findOpponent(playerPower, thLevel, telegram_id, swordEquipped(player), { skipMark: true });
    if (_autoPick && _autoPick.isPvP && _autoPick.defenderId) {
      targetId = String(_autoPick.defenderId);
      autoRoutedTarget = true;
    } else {
      autoBotOpponent = _autoPick; // бот или null
    }
  }
  if (targetId) {
    const target = db.getPlayer(targetId);
    if (!target) return res.status(400).json({ error: 'Target not found' });
    if (target.telegramId === telegram_id) return res.status(400).json({ error: 'Cannot attack yourself' });
    const clearScoutOnReject = () => {
      const sc = getScoutState(telegram_id);
      if (sc.current && sc.current.id === targetId) sc.current = null;
      // Атаковать эту цель не вышло — снимаем свою бронь, пусть достаётся другим.
      releaseScoutReservationsBy(telegram_id);
    };
    // «Белый флаг» цели (Олег 2026-08-17): заброшенное демо-королевство TH1 >60д
    // раздобываемо, несмотря на демо-песочницу — гарнизон выйдет в обороне.
    const _tgtTh = db.getPlayerBuildings(targetId).find(b => b.type === 'townhall');
    const targetWhiteFlag = isAbandonedKingdom(target, _tgtTh?.level || 1, now);
    // PvP demo isolation:
    //  • demo attacker → only bots are reachable (real players are off-limits)
    //  • real attacker → demo defenders are off-limits (they live in a sandbox)
    //  • НО заброшенные королевства под белым флагом атаковать МОЖНО.
    if (!target.isBot && (isDemo(player) || (isDemo(target) && !targetWhiteFlag))) {
      clearScoutOnReject();
      return res.status(409).json({ error: 'Target is unavailable in demo mode' });
    }
    if (!target.isBot && target.excludeFromPvP) {
      clearScoutOnReject();
      return res.status(409).json({ error: 'This target is unavailable for PvP', code: 'target_excluded' });
    }
    if (!target.isBot) {
      const attackerClan = getClanForPlayer(telegram_id);
      if (attackerClan && target.clanId === attackerClan.id) {
        clearScoutOnReject();
        return res.status(409).json({ error: 'Cannot attack clanmates' });
      }
    }
    // ❄️ Заморозка Посохом Предводителя (оброк, 2026-08-25): замороженный замок
    // не может ходить в атаку, пока действует лёд.
    if (isWalkerFrozen(player, now)) {
      clearScoutOnReject();
      return res.status(409).json({ error: '❄️ Твой замок заморожен Посохом Предводителя Ходоков — атаковать нельзя.', code: 'walker_frozen' });
    }
    // ── Спец-купол (Олег 2026-08-22): непробиваем НИКЕМ, даже реликтовым мечом ──
    // Проверяем ДО логики меча/NFT-щита: пока он активен, цель ударить нельзя.
    if (!target.isBot && target.domeUnbreakableUntil && target.domeUnbreakableUntil > now) {
      clearScoutOnReject();
      return res.status(409).json({ error: 'Target is under an unbreakable shield', code: 'unbreakable_dome' });
    }
    // 🐉 Сюрприз Василиска Дракариса (ЗАДАЧА ОЛЕГА 2026-08-23): замок под охраной
    // Василиска НЕ виден в разведке как защищённый — атакующий думает, что цель
    // слаба, но при ударе появляется Василиск и сжигает его развёрнутое войско дотла.
    // Держатель Василиска = топ-вкладчик Амулета / тот, кому его передали/сдали.
    // Василиск — «сюрприз» разведанной атаки. Olegka 2026-09-24: держатель Амулета
    // (Александрин с Василиском) должен ПОПАДАТЬСЯ и в авто-подборе «В бой без
    // разведки» тоже — как щитоносцы (2026-09-06). Убрали гейт !autoRoutedTarget:
    // авто-путь усыновляет охраняемую цель как targetId и падает в ту же ветку →
    // Василиск честно поджигает войско и на авто-атаке (bots.js больше не скрывает).
    // Дрон 17.12: попасть на замок (открыть поле боя) — ещё не атака. Пробные прогоны
    // (_liveProbe — открытие поля, _waveFate — расчёт исхода) войска не жгут; жжёт настоящий
    // коммит и только выпущенные отряды (бой пачками сам зовёт коммит на первом отряде).
    if (!target.isBot && isVasiliskGuarded(targetId) && (req._liveProbe || req._waveFate)) {
      vasiliskGuard = true;
    } else if (!target.isBot && isVasiliskGuarded(targetId)) {
      clearScoutOnReject();
      // 🐉 Василиск НЕ сжигает войско дотла (Olegka 2026-09-18): реликт-щит спасает
      // половину армии (гибнет 50%), без реликтового щита гибнет 80% развёрнутого
      // войска. Так столкновение с Василиском в PvP «кусается», но не обнуляет армию.
      const hasRelictShield = shieldEquipped(player);
      const burnFrac = hasRelictShield ? 0.5 : 0.8;
      const deployed = (troops && typeof troops === 'object') ? troops : {};
      const burned = {};
      player.troops = player.troops || {};
      let burnedTotal = 0;
      for (const [t, n] of Object.entries(deployed)) {
        const have = Math.floor(player.troops[t] || 0);
        const deployedN = Math.min(have, Math.max(0, Math.floor(Number(n) || 0)));
        const take = Math.min(have, Math.round(deployedN * burnFrac));
        if (take > 0) { player.troops[t] = have - take; burned[t] = take; burnedTotal += take; }
      }
      if (burnedTotal > 0) db.updatePlayer(telegram_id, { troops: player.troops });
      console.log(`[walkers] 🐉 Vasilisk burned ${telegram_id}'s army (${burnedTotal}, ${Math.round(burnFrac*100)}%, shield=${hasRelictShield}) attacking guarded ${targetId}`);
      const pct = Math.round(burnFrac * 100);
      return res.status(409).json({
        error: hasRelictShield
          ? `🐉 Замок охранял Василиск Дракариса! Реликтовый щит спас часть войск — сгорело ${pct}% развёрнутой армии.`
          : `🐉 Замок охранял Василиск Дракариса! Пламя сожгло ${pct}% твоего развёрнутого войска.`,
        code: 'vasilisk_guard',
        burned,
        burnedTotal,
        burnFrac,
        hasRelictShield,
      });
    }
    // ── Передышка NFT-щита: после поражения не видно НИКОМУ 3 часа (Олег 2026-08-17) ──
    // Дублируем скаут-фильтр на коммите атаки: даже со старой карточкой разведки
    // нельзя бить щитоносца, который прячется после проигрыша обороны/пробоя щита.
    if (!target.isBot && target.scoutHiddenUntil && target.scoutHiddenUntil > now
        && shieldEquipped(target)) {
      clearScoutOnReject();
      const mins = Math.max(1, Math.ceil((target.scoutHiddenUntil - now) / 60));
      return res.status(409).json({
        error: `Владелец NFT-щита прячется после поражения — недоступен ещё ~${mins} мин.`,
        code: 'nft_shield_hidden', hiddenUntil: target.scoutHiddenUntil,
      });
    }
    // ── Передышка от МЕЧА: после пробоя мечом сутки не видно мечникам (Олег 2026-08-18) ──
    // Дублируем скаут-фильтр на коммите: владелец меча не может добить щитоносца,
    // которого уже пробил мечом кто-то — тот 24ч «в тени» от всех мечников.
    if (!target.isBot && swordEquipped(player)
        && target.swordHiddenUntil && target.swordHiddenUntil > now
        && shieldEquipped(target)) {
      clearScoutOnReject();
      const mins = Math.max(1, Math.ceil((target.swordHiddenUntil - now) / 60));
      return res.status(409).json({
        error: `Щит уже пробит мечом — владелец сутки скрыт от мечников (ещё ~${mins} мин.).`,
        code: 'nft_shield_sword_hidden', hiddenUntil: target.swordHiddenUntil,
      });
    }
    // ── Щит NFT Relikt: 29 отражённых атак = 29 ПРОИГРЫШЕЙ нападающих (Олег 2026-08-18) ──
    // Игрок без меча («не меченосец») может бить по NFT-щиту, но пробить его НЕ может —
    // первые 29 РАЗНЫХ нападающих щит ОТРАЖАЕТ, и каждое такое нападение засчитывается
    // как ПОРАЖЕНИЕ нападающего: он теряет ресурсы (5% незащищённого склада — как при
    // проигрыше обороны), а владелец щита ЗАБИРАЕТ их себе (защита-победа, 20% штатно
    // уходит в его же lootVault). Щит рушит лишь 30-й РАЗНЫЙ нападающий → проходит бой
    // и грабит lootVault. Нападающий НЕ видит, сколько раз до него били этот щит
    // (счётчик не отдаём ни в разведке, ни в ответе). Список обнуляется после пробоя.
    if (!target.isBot
        && shieldEquipped(target)
        && !swordEquipped(player)) {
      const prev = Array.isArray(target.nftShieldAttackers) ? target.nftShieldAttackers : [];
      const aid = String(telegram_id);
      const isNewAttacker = !prev.includes(aid);
      const next = isNewAttacker ? [...prev, aid] : prev;
      // Пробой РАНДОМНЫЙ (Олег 2026-08-19): у каждого НОВОГО нападающего шанс 1/30
      // пробить щит. В среднем это по-прежнему ~30-й нападающий, но пробить может
      // ЛЮБОЙ удар — хоть 3-й, хоть 50-й; после него ещё десятки бьют впустую.
      // Раньше пробой был жёстко привязан к 30-му по счётчику РАЗНЫХ нападающих.
      // Пробой уже выпал на пробном прогоне (живой бой / бой пачками) — не перебрасываем кубик на итоге.
      const nftShieldPierces = req._nftPierce === true || (isNewAttacker && Math.random() < (1 / NFT_SHIELD_BREAK_EVERY));
      if (!nftShieldPierces) {
        // Повторную атаку той же цели рейт-лимитим как обычный PvP (нельзя спамить
        // поражениями). У НОВОГО нападающего кулдауна нет — проверка касается лишь
        // повторных, что и нужно (для пробоя нужны РАЗНЫЕ игроки).
        if (!isRevenge) {
          const pairRem = getPvPPairCooldownRemaining(telegram_id, targetId);
          if (pairRem > 0) {
            clearScoutOnReject();
            return res.status(409).json({
              error: 'Ты недавно уже нападал на этого игрока. Попробуй позже.',
              code: 'pvp_pair_cooldown', retrySec: pairRem,
            });
          }
        }
        // Нападающий проигрывает: теряет 5% незащищённого склада — как при проигрыше
        // обороны. Ресурсы забирает владелец щита (защита-победа).
        const atkClanBonusS = getClanBonuses(telegram_id);
        const wCapS = getWarehouseCapacity(buildings, atkClanBonusS.warehouse_capacity_pct || 0);
        const atkRes = { ...(player.resources || { gold: 0, food: 0, wood: 0, ore: 0 }) };
        const shieldLoss = { gold: 0, food: 0, wood: 0, ore: 0 };
        let lostAny = false;
        for (const r of ['gold', 'food', 'wood', 'ore']) {
          const total = atkRes[r] || 0;
          const prot = Math.min(total, wCapS[r] || 0);
          const lost = Math.floor(Math.max(0, total - prot) * 0.05);
          if (lost > 0) { shieldLoss[r] = lost; atkRes[r] = Math.max(0, +(total - lost).toFixed(1)); lostAny = true; }
        }
        // История боя для обоих: нападающему — поражение, владельцу щита — победа обороны.
        const atkHistory = [...(player.battleHistory || [])];
        atkHistory.push({
          timestamp: now,
          opponent: target.displayName || target.username || 'Player',
          winner: 'enemy', rewards: {}, losses: {}, defenderLosses: null,
          resourceLoss: shieldLoss,
          playerTroops: { ...sendTroops }, opponentTroops: { ...(target.troops || {}) },
          isPvP: true, role: 'attacker',
          playerPower: playerPower, enemyPower: 0,
          nftShieldReflected: true,
        });
        if (atkHistory.length > 50) atkHistory.splice(0, atkHistory.length - 50);
        db.updatePlayer(telegram_id, {
          resources: atkRes,
          battleHistory: atkHistory,
          battlesTotal: (player.battlesTotal || 0) + 1,
        });

        const defWinRes = { ...(target.resources || { gold: 0, food: 0, wood: 0, ore: 0 }) };
        for (const r of ['gold', 'food', 'wood', 'ore']) {
          if (shieldLoss[r] > 0) defWinRes[r] = +((defWinRes[r] || 0) + shieldLoss[r]).toFixed(1);
        }
        const defHist = [...(target.battleHistory || [])];
        defHist.push({
          timestamp: now,
          opponent: player.username,
          winner: 'player', rewards: {}, resourceGained: { ...shieldLoss },
          losses: {}, enemyLosses: {},
          isPvP: true, role: 'defender', defended: true,
          playerTroops: { ...(target.troops || {}) }, opponentTroops: { ...sendTroops },
          playerPower: 0, enemyPower: playerPower,
          nftShieldReflected: true,
        });
        if (defHist.length > 50) defHist.splice(0, defHist.length - 50);
        const defUpd = {
          nftShieldAttackers: next,   // копим РАЗНЫХ нападающих (счётчик скрыт от игроков)
          battleHistory: defHist,
          battlesWon: (target.battlesWon || 0) + 1,
          battlesTotal: (target.battlesTotal || 0) + 1,
          ...dailyWinFields(target, now),
        };
        if (lostAny) {
          defUpd.resources = defWinRes;
          // Olegka 2026-08-19: 80% дохода щитоносца от ПОБЕДЫ в обороне PvP уходит
          // в его склад грабежа (а не 1% штатных) — плата за неуязвимость под щитом:
          // добыча лежит «на витрине» и будет разграблена, когда щит наконец пробьют.
          defUpd._lootSkimRate = 0.80;
        }
        db.updatePlayer(targetId, defUpd);

        if (!isRevenge) { markPvPAttacked(targetId); recordPvPPairAttack(telegram_id, targetId); }
        clearScoutOnReject();
        return res.status(409).json({
          error: 'Щит NFT Relikt отразил твою атаку — поход разбит, ресурсы достались владельцу щита.',
          code: 'nft_shield_reflected', resourceLoss: shieldLoss,
        });
      }
      // Рандомный пробой сработал (1/30) — щит рушится: обходим купол/новичок ниже, грабим lootVault.
      nftShieldBreak = true;
    }
    // ── Меч NFT Relikt против щитов (Олег 2026-08-16) ─────────────────────
    // Владелец меча пробивает обычный щит (купол/новичок) 1 раз в сутки на цель;
    // NFT-щит держит 3 удара за сутки, на 4-м рушится → грабёж 1/сутки. Решаем
    // ДО обычных проверок купола/новичка, чтобы меч мог их обойти.
    const sword = resolveSwordAttack(player, target, now, swordDay);
    if (sword.kind === 'held') {
      // NFT-щит выдержал удар РАЗНОГО мечника — боя нет. Дубль-мечника не засчитываем.
      if (!sword.dup) {
        db.updatePlayer(targetId, { swordShieldDay: swordDay, swordShieldAttackers: sword.attackers, swordShieldRobbed: false });
      }
      clearScoutOnReject();
      return res.status(409).json({
        error: sword.dup
          ? `Ты уже бил этот щит мечом сегодня. Щит рушится только от РАЗНЫХ мечников (${sword.hits}/${sword.of}). Нужны другие нападающие.`
          : `NFT-щит выдержал удар меча (${sword.hits}/${sword.of} разных мечников). На ${sword.of}-м РАЗНОМ мечнике за сутки щит рухнет.`,
        code: 'nft_shield_held', shieldHits: sword.hits, shieldEndurance: sword.of,
      });
    }
    if (sword.kind === 'nft_robbed') {
      clearScoutOnReject();
      return res.status(409).json({
        error: 'NFT-щит этого игрока уже пробит сегодня — ограбить можно 1 раз в сутки. Щит восстановлен до завтра.',
        code: 'nft_shield_restored',
      });
    }
    if (sword.kind === 'pierce_normal') {
      if (swordAlreadyPiercedToday(player, targetId, swordDay)) {
        clearScoutOnReject();
        return res.status(409).json({
          error: 'Ты уже пробивал щит этого игрока сегодня мечом — можно 1 раз в сутки на игрока.',
          code: 'sword_pierce_used',
        });
      }
      swordPiercesNormal = true;   // обойдём проверки купола/новичка ниже
    }
    if (sword.kind === 'nft_break') { swordBreaksNftShield = true; swordBreakAttackers = sword.attackers; }

    const _leagueIdxMap0 = getLeagueIndexMap();

    // Olegka 2026-10-06: купол после поражения ставится только на ФИНАЛЕ боя, а не на
    // старте. В высоких лигах 1ч-передышка защитника снята (_highVsHighAtk), поэтому
    // второй атакующий, стартовавший за секунды до конца чужого боя, проходил мимо
    // купола — два грабежа подряд (1657473399: 5 сек между атаками). Пока по цели
    // идёт чужой незавершённый бой — она занята.
    if (!target.isBot) {
      for (const b of pendingBattles.values()) {
        if (b.isPvP && String(b.defenderId) === String(targetId) && b.telegram_id !== telegram_id
            && now - b.createdAt <= STALE_BATTLE_FINALIZE_SEC) {
          console.log(`[DOME] Blocked attack ${telegram_id} → ${targetId} (battle by ${b.telegram_id} in progress)`);
          clearScoutOnReject();
          return res.status(409).json({
            error: 'This target was attacked recently. Find another one or wait.',
            code: 'target_busy',
          });
        }
      }
    }

    if (!target.isBot && target.domeExpiresAt && target.domeExpiresAt > now && !swordPiercesNormal && !swordBreaksNftShield && !nftShieldBreak) {
      console.log(`[DOME] Blocked attack ${telegram_id} → ${targetId} (dome ${target.domeExpiresAt - now}s left)`);
      clearScoutOnReject();
      return res.status(409).json({ error: 'Target has an active shield' });
    }
    if (!target.isBot && !isRevenge) {
      const pairRem = getPvPPairCooldownRemaining(telegram_id, targetId);
      if (pairRem > 0) {
        clearScoutOnReject();
        return res.status(409).json({
          error: 'You already attacked this player recently. Try again later.',
          code: 'pvp_pair_cooldown',
          retrySec: pairRem,
        });
      }
    }
    // Внутри высоких лиг (gold+) снимаем 1ч-передышку защитника и на атаке — иначе
    // цель, показанную в разведке, нельзя было бы ударить (Олег 2026-08-20). Парный
    // 3ч-кулдаун (проверен выше) фарм одной цели по-прежнему не даёт.
    const _atkHighLeagueAtk = isHighLeagueIndex(_leagueIdxMap0.has(telegram_id) ? _leagueIdxMap0.get(telegram_id) : -1);
    const _defHighLeagueAtk = isHighLeagueIndex(_leagueIdxMap0.has(targetId) ? _leagueIdxMap0.get(targetId) : -1);
    const _highVsHighAtk = _atkHighLeagueAtk && _defHighLeagueAtk;
    // Бронь разведки (Иван/Олег 2026-08-22): цель, которую разведал и держит ДРУГОЙ
    // игрок, атаковать нельзя — она «его», пока он не отменит/не сменит/не ударит.
    // Реванш не ограничиваем: право ответить обидчику остаётся всегда.
    if (!target.isBot && !isRevenge && isScoutReservedByOther(targetId, telegram_id)) {
      clearScoutOnReject();
      return res.status(409).json({
        error: 'Эту цель прямо сейчас разведывает другой игрок. Найди другую.',
        code: 'target_reserved',
      });
    }
    if (!target.isBot && !_highVsHighAtk && isPvPCooldown(targetId, { attackerHasSword: swordEquipped(player) })) {
      clearScoutOnReject();
      // 2026-05-24: more descriptive — players were confused thinking *they*
      // had attacked this target. In reality somebody else hit them while
      // the player was reading the scout card. The `code` lets the client
      // auto-refresh scout instead of leaving the dead button.
      return res.status(409).json({
        error: 'This target was attacked recently. Find another one or wait.',
        code: 'target_busy',
      });
    }
    if (newbieShielded(target, now) && !swordPiercesNormal && !swordBreaksNftShield && !nftShieldBreak) { // купол новичка (Olegka 2026-08-24): весь месяц, даже после выхода в PvP — keep in sync with newbieShielded() + bots.js; меч NFT пробивает (Олег 2026-08-16)
      clearScoutOnReject();
      return res.status(409).json({ error: 'Target is a new player under protection' });
    }
    // Кит не бьёт новичка, вышедшего в PvP (Дрон/Олег 2026-08-24): реальный аккаунт
    // младше месяца защищён от тех, чья сила армии кратно превосходит его (× MULT) —
    // «зашёл, ограбил нищего по совету — а его тут же срезал топ». Считаем ПОЛНУЮ силу
    // армии атакующего (+ TON-силу), чтобы кит не обходил бронь выводом пары юнитов.
    if (!target.isBot) {
      const atkFullPower = getArmyPower(player.troops || {}, researchBonuses, heroBonuses, clanBonuses) + playerDonorPower(player);
      if (newbieOutmatched(target, atkFullPower, now)) {
        clearScoutOnReject();
        return res.status(409).json({ error: 'Target is a new player under protection', code: 'newbie_outmatched' });
      }
    }
    if (!target.isBot) {
      const targetTroopsTotal = target.troops ? Object.values(target.troops).reduce((s, v) => s + v, 0) : 0;
      if (targetTroopsTotal < MIN_ATTACKABLE_TROOPS) {
        clearScoutOnReject();
        return res.status(409).json({ error: `Target has too few troops (< ${MIN_ATTACKABLE_TROOPS}) and is under protection` });
      }
    }
    // PvP-лиги (Olegka 2026-08-21): бить можно свою лигу и любые НИЖЕ, вверх — нельзя.
    // Реванш (isRevenge) не ограничиваем: право ответить обидчику остаётся всегда.
    // Лиговый гейт при АТАКЕ (Olegka 2026-09-24, фикс бага): блокируем ТОЛЬКО удар ВВЕРХ
    // (по более сильной лиге). Удар в свою лигу и ВНИЗ — включая Нищую (idx 0) — разрешён.
    // Раньше действовало правило «Нищую бьёт только Нищая»: если разведка (последний тир
    // ignoreLeague, когда других целей нет) показывала более сильному игроку цель из Нищей
    // лиги, атака отбивалась бессмысленной ошибкой «цель в лиге ВЫШЕ вашей» — а Нищая и есть
    // САМАЯ НИЗКАЯ лига, ниже неё лиг нет. Если разведка цель показала — по ней можно бить.
    // Дрон 2026-09-29: лиговый гейт в разведке снят → и при атаке не блокируем удар вверх,
    // иначе разведка покажет цель, а атака отобьётся «лига выше».
    if (SCOUT_LEAGUE_GATE && !target.isBot && !isRevenge) {
      const _lgMap = _leagueIdxMap0;
      const _atkIdx = _lgMap.has(telegram_id) ? _lgMap.get(telegram_id) : -1;
      const _defIdx = _lgMap.has(targetId) ? _lgMap.get(targetId) : -1;
      // Мечник (Olegka 2026-08-31): владелец надетого меча бьёт любую лигу без ограничений.
      const _sword = swordEquipped(player);
      const _attackingUp = !_sword && _atkIdx >= 0 && _defIdx >= 0 && _atkIdx < _defIdx;
      if (_attackingUp) {
        clearScoutOnReject();
        return res.status(409).json({
          error: 'Эта цель в лиге выше вашей — напасть на неё нельзя. Бить можно только свою лигу и лиги ниже.',
          code: 'league_too_low',
        });
      }
    }
    const tBuildings = db.getPlayerBuildings(targetId);
    const tTh = tBuildings.find(b => b.type === 'townhall');
    const tThLevel = tTh?.level || 1;
    // Owner 2026-08-05: removed the "can't attack players 2+ TH levels below you"
    // restriction — attacking lower-TH players is now allowed.
    const tThIcon = tTh ? getBuildingIcon(tTh) : '🏛️';
    const tPower = getArmyPower(target.troops || {}, {}, {});

    // Атакуем ровно тот состав, что был в разведке (Olegka 2026-08-17). Если ту же
    // цель только что разведали (≤10 мин), берём замороженный снимок войск — бой и
    // цифра силы врага в отчёте совпадут с карточкой разведки. Дообучение защитника
    // в зазоре 3-5 сек больше молча не меняет бой. Боты статичны → снимок не нужен.
    const _scSnap = getScoutState(telegram_id).enemySnapshot;
    const _useSnap = !target.isBot && _scSnap && _scSnap.id === targetId
      && _scSnap.troops && (now - (_scSnap.at || 0)) <= 600;
    const _enemyTroops = _useSnap ? { ..._scSnap.troops } : { ...target.troops };
    if (_useSnap) {
      const _liveTot = Object.values(target.troops || {}).reduce((s, v) => s + (v || 0), 0);
      const _snapTot = Object.values(_scSnap.troops).reduce((s, v) => s + (v || 0), 0);
      if (_liveTot !== _snapTot) console.log(`[SCOUT-SNAP] ${telegram_id}→${targetId} attack uses scouted army snap=${_snapTot} live=${_liveTot} (Δ${_liveTot - _snapTot})`);
    }

    if (target.isBot) {
      opponent = { username: target.displayName || target.username, troops: { ..._enemyTroops }, thLevel: tThLevel, thIcon: tThIcon, isBot: true, botId: targetId };
    } else {
      opponent = { username: target.displayName || target.username || 'Player', troops: { ..._enemyTroops }, thLevel: tThLevel, thIcon: tThIcon, isPvP: true, defenderId: targetId };
    }

    // Пробные прогоны (живой бой / бой пачками) только проверяют: отметки «атакован»,
    // пар-кулдаун и снятие брони — на настоящем коммите. Иначе итог боя ловил свой же 409.
    if (!req._liveProbe && !req._waveFate) {
    if (!target.isBot) {
      markPvPAttacked(targetId);
      recordPvPPairAttack(telegram_id, targetId);
    }
    // Бой начался — снимаем бронь разведчика (цель ушла на PvP-кулдаун).
    releaseScoutReservationsBy(telegram_id);
    releaseScoutTarget(targetId);
    const scState = getScoutState(telegram_id);
    if (scState.current && scState.current.id === targetId) scState.current = null;
    scState.enemySnapshot = null;
    }
  } else {
    // Человека авто-подбор усыновляет как targetId выше (ветка if) — сюда попадаем
    // только с ботом (или null), выбранным заранее с skipMark.
    opponent = autoBotOpponent;
    releaseScoutReservationsBy(telegram_id);
    const scState = getScoutState(telegram_id);
    if (scState.current) scState.current = null;
    scState.enemySnapshot = null;
  }
  if (!opponent) return res.status(500).json({ error: 'No available opponents' });

  const isPvP = !!opponent.isPvP;
  const opponentPlayerId = isPvP ? opponent.defenderId : opponent.botId;
  if (req._liveProbe) { // живая оборона: все проверки пройдены — расчёт боя не делаем
    return res.json({ liveProbe: true, isPvP, defenderId: opponentPlayerId, sendTroops, opponentTroops: opponent.troops || {}, opponentName: opponent.username, playerName: player.displayName || player.username, nftPierce: nftShieldBreak, vasilisk: vasiliskGuard });
  }

  const enemyBuildings = db.getPlayerBuildings(opponentPlayerId);
  const enemyStats = {};
  let defResearchBonuses = {};
  let defHeroBonuses = {};
  let defClanBonuses = {};

  if (isPvP) {
    const defender = db.getOrCreatePlayer(opponentPlayerId);
    completeTraining(defender);
    defResearchBonuses = getResearchBonuses(defender.research);
    defHeroBonuses = getPlayerHeroBonuses(defender);
    defClanBonuses = getClanBonuses(opponentPlayerId);
    for (const type of TROOP_TYPES) enemyStats[type] = getTroopStats(type, defResearchBonuses, defHeroBonuses, defClanBonuses);
  } else {
    for (const type of TROOP_TYPES) {
      enemyStats[type] = { atk: TROOP_CONFIG[type].baseATK, hp: TROOP_CONFIG[type].baseHP, def: TROOP_CONFIG[type].baseDEF };
    }
  }

  const enemyCity = calcCityStats(enemyBuildings, defResearchBonuses, defClanBonuses, defHeroBonuses);

  const baseStatsObj = {
    player: { hp: playerCity.cityMaxHp, def: playerCity.cityDefense },
    enemy: { hp: enemyCity.cityMaxHp, def: enemyCity.cityDefense },
  };

  let fortData = null;
  let result;
  let resimV2 = null;   // 16.09: повторный прогон симуляции с масштабом статов (для согласования анимации с вердиктом v2)

  if (isPvP) {
    // PvP: swap sides so DEFENDER is "player" in simulation (fortress protects their base)
    const defFort = getFortressData(enemyBuildings);
    if (defFort) {
      defFort.researchBonuses = {
        towerDmgPct: defResearchBonuses.fortress_tower_dmg_pct || 0,
        moatSlowPct: defResearchBonuses.fortress_moat_slow_pct || 0,
        spikeDpsPct: defResearchBonuses.fortress_spike_dps_pct || 0,
        logDmgPct: defResearchBonuses.fortress_log_dmg_pct || 0,
        armorPct: defResearchBonuses.fortress_armor_pct || 0,
      };
    }
    const swappedBase = {
      player: { hp: enemyCity.cityMaxHp, def: enemyCity.cityDefense },
      enemy: { hp: playerCity.cityMaxHp, def: playerCity.cityDefense },
    };
    // 2026-08-12 (Oleg): «сравняй силу Замка в атаке с силой замка в защите, паритет».
    // Крепость в PvP-АТАКЕ теперь работает на 100% — так же, как в защите (было 0.3).
    let atkFortInPvP = null;
    if (attackerFortData) {
      atkFortInPvP = JSON.parse(JSON.stringify(attackerFortData));
      atkFortInPvP.dmgScale = 1.0;
      atkFortInPvP.researchBonuses = {
        towerDmgPct: researchBonuses.fortress_tower_dmg_pct || 0,
        moatSlowPct: researchBonuses.fortress_moat_slow_pct || 0,
        spikeDpsPct: researchBonuses.fortress_spike_dps_pct || 0,
        logDmgPct: researchBonuses.fortress_log_dmg_pct || 0,
        armorPct: researchBonuses.fortress_armor_pct || 0,
      };
    }
    result = simulateBattle(opponent.troops, enemyStats, sendTroops, playerStats, swappedBase, defFort, atkFortInPvP);
    result.winner = result.winner === 'player' ? 'enemy' : 'player';

    const mirrorTicks = (res) => {
      // Mirror tick data so attacker sees their troops on LEFT (blue) and defender on RIGHT (red)
    const fw = BATTLE_CONFIG.fieldWidth;
    for (const tick of res.ticks) {
      for (const u of tick.units) {
        u.side = u.side === 'player' ? 'enemy' : 'player';
        u.x = fw - u.x;
      }
      for (const p of (tick.projectiles || [])) {
        p.side = p.side === 'player' ? 'enemy' : 'player';
        p.x = fw - p.x;
      }
      if (tick.bases) {
        const tmp = tick.bases.player;
        tick.bases.player = tick.bases.enemy;
        tick.bases.enemy = tmp;
      }
      if (tick.effects) {
        for (const e of tick.effects) {
          e.x = fw - e.x;
        }
      }
    }
    if (res.zones) {
      for (const key of Object.keys(res.zones)) {
        const z = res.zones[key];
        const nx1 = fw - z.x2;
        const nx2 = fw - z.x1;
        z.x1 = nx1;
        z.x2 = nx2;
      }
    }
    };
    mirrorTicks(result);
    resimV2 = (pS, eS) => { const rs = simulateBattle(opponent.troops, eS, sendTroops, pS, swappedBase, defFort, atkFortInPvP); rs.winner = rs.winner === 'player' ? 'enemy' : 'player'; mirrorTicks(rs); return rs; };
  } else {
    // 2026-08-10 (Oleg, повторно): крепость снова помогает и в PvE-рейде, но лишь
    // на 30% (игрок в атаке оставляет её дома).
    fortData = attackerFortData;
    if (fortData) {
      fortData.dmgScale = 0.3;
      fortData.researchBonuses = {
        towerDmgPct: researchBonuses.fortress_tower_dmg_pct || 0,
        moatSlowPct: researchBonuses.fortress_moat_slow_pct || 0,
        spikeDpsPct: researchBonuses.fortress_spike_dps_pct || 0,
        logDmgPct: researchBonuses.fortress_log_dmg_pct || 0,
        armorPct: researchBonuses.fortress_armor_pct || 0,
      };
    }
    result = simulateBattle(sendTroops, playerStats, opponent.troops, enemyStats, baseStatsObj, fortData);
    resimV2 = (pS, eS) => simulateBattle(sendTroops, pS, opponent.troops, eS, baseStatsObj, fortData);
  }
  const simWinnerV1 = result.winner;   // исход старой симуляции — по нему построены кадры
  // «Сила от TON» для защитника: реальному игроку прибавляем очки за TON,
  // потраченный им на скилы в игре (боты/NPC записей трат не имеют → 0).
  const defenderDonorPower = (isPvP && opponentPlayerId)
    ? playerDonorPower(db.getOrCreatePlayer(opponentPlayerId))
    : 0;
  let enemyPower = getArmyPower(opponent.troops, defResearchBonuses, defHeroBonuses, defClanBonuses) + defenderDonorPower;
  // 2026-08-11 (Oleg: «а почему в дефе не играла роль крепость?»). ROOT CAUSE:
  // enemyPower (сила защитника) считалась только по полевой армии + донат, поэтому
  // крепость не влияла НИ на защитный сейфгард (авто-победа защитника ≥1.2×), НИ на
  // powerRatio (потери атакующего), НИ на цифру «сила защитника» в отчёте — хотя
  // карточка разведки уже показывает силу С учётом замка (гарнизон + бонус форта).
  // Считаем силу защитника так же, как collectScout: добавляем боевую мощь
  // гарнизона (лучники/катапульты в башнях, с учётом ёмкости — как в симуляции) и
  // умножаем на defensive-бонус крепости. Только PvP: у реального защитника замок
  // должен работать в дефе; PvE-балансу это не меняем.
  // Olegka 2026-08-28 («тут нет войск в замке, но противник победил в защите —
  // пустой замок сам одолел?»): гарнизон (лучники/катапульты в башнях) РЕАЛЬНО
  // воюет в обороне, но в отчёте боя «Войска противника» показывалась только
  // полевая армия (= 0), поэтому замок выглядел пустым. Запоминаем состав
  // гарнизона, чтобы отдать его в отчёт/лог и объяснить, кто держал оборону.
  let defenderGarrison = null;
  if (isPvP && opponentPlayerId) {
    const defFortForPower = getFortressData(enemyBuildings);
    if (defFortForPower) {
      const towerCap = ((defFortForPower.towers?.towerCount || 0) * (defFortForPower.towers?.capacityPerTower || 0));
      const catTowerCap = ((defFortForPower.catapult_towers?.towerCount || 0) * (defFortForPower.catapult_towers?.capacityPerTower || 0));
      const effGarrArchers = Math.min(defFortForPower.garrisonedArchers || 0, towerCap);
      const effGarrCatapults = Math.min(defFortForPower.garrisonedCatapults || 0, catTowerCap);
      if (effGarrArchers > 0 || effGarrCatapults > 0) defenderGarrison = { archers: effGarrArchers, catapults: effGarrCatapults };
      const garrisonPower = getArmyPower({ archers: effGarrArchers, catapults: effGarrCatapults }, defResearchBonuses, defHeroBonuses, defClanBonuses);
      const fortBonusPct = estimateFortressDefenseBonus(defFortForPower, defResearchBonuses);
      enemyPower = Math.round((enemyPower + garrisonPower) * (1 + fortBonusPct / 100));
    }
    // 2026-08-12 (Oleg): паритет — сила замка атакующего теперь считается так же,
    // как у защитника. Раньше крепость атакующего в сравнении сил не участвовала
    // (0%), а у защитника работала на 100%. Даём атакующему тот же бонус форта
    // (без гарнизона — гарнизон в поход не идёт).
    const atkFortForPower = getFortressData(buildings);
    if (atkFortForPower) {
      const atkFortBonusPct = estimateFortressDefenseBonus(atkFortForPower, researchBonuses);
      playerPower = Math.round(playerPower * (1 + atkFortBonusPct / 100));
    }
  }

  // 2026-05-14: asymmetric safeguard. Audit of 7 days of PvP defender
  // losses (server/scripts/audit-defender-losses-2026-05-14.json) found
  // 213 battles where the defender held ≥1.2× the attacker's power and
  // still lost to simulation variance. Examples like Pavel Tower→Alex
  // (defender 1.16M vs attacker 423.6k = 2.74×) reached us at 14:50 MSK.
  //
  // Symmetric 1.5× was too lenient on the defender side: any defender in
  // the 1.0×-1.5× band rolled the dice every time, and the paired-scaling
  // (each side capped at 100 visual units) gave the side with more
  // bodies-on-field an unfair edge regardless of per-unit quality.
  //
  // New thresholds (PvP):
  //   • Attacker auto-wins at ≥1.25× advantage — strong attackers reliably
  //     override RNG. Dron/Olegka 2026-09-02: «с 20млн 3 раза подряд проиграл»
  //     (эфф. 20.0M vs 15.5M = 1.29×, 21.6M vs 16.0M = 1.35× — оба проигрыша).
  //     На 1.5× эти бои попадали в зону симуляции/контр и стабильно
  //     проигрывались, хотя атакующий явно сильнее. Опустили порог 1.5→1.25:
  //     ≥+25% эффективной силы (уже с учётом контры и крепости защитника) =
  //     гарантированная победа атакующего. Контры/крепость ещё решают в
  //     диапазоне 1.0–1.25×, но грубый перевес больше не «сливается».
  //   • Defender auto-wins at ≥1.2× advantage — protects defenders
  //     from "I had double power and lost" variance complaints. Home-
  //     field advantage is a sensible game-design trade-off (порог защитника
  //     ниже порога атакующего — оборона выгоднее).
  // PvE keeps 1.5× both ways (no defender complaints there).
  // Override via env BATTLE_SAFEGUARD_RATIO_{PVP,PVE}{_DEFENDER,}=...
  const safeguardAttacker = (() => {
    const envKey = isPvP ? 'BATTLE_SAFEGUARD_RATIO_PVP' : 'BATTLE_SAFEGUARD_RATIO_PVE';
    const raw = Number(process.env[envKey]);
    if (Number.isFinite(raw) && raw >= 1) return raw;
    return 1.5; // 2026-09-02: откат автопилотного 1.25 обратно на 1.5 (владелец) — грубый перевес по сырой силе снова НЕ гарантирует победу против контры; исход держит контра/симуляция в диапазоне 1.0-1.5x
  })();
  const safeguardDefender = (() => {
    const envKey = isPvP ? 'BATTLE_SAFEGUARD_RATIO_PVP_DEFENDER' : 'BATTLE_SAFEGUARD_RATIO_PVE_DEFENDER';
    const raw = Number(process.env[envKey]);
    if (Number.isFinite(raw) && raw >= 1) return raw;
    return isPvP ? 1.2 : 1.5;
  })();
  // Composition-counter advantage (Oleg/@Grafak477 2026-08-16, уточнение Olegka
  // 2026-08-17: «контры до сих пор влияют только на потери, а РЕЗУЛЬТАТ считается
  // без учёта контр»). Считаем ДО сейфгарда и складываем в эффективную силу, по
  // которой решается авто-победа/авто-поражение — чтобы правильная контра (adv до
  // CAP=3) реально решала ИСХОД боя, а не только резала потери. Так контра держит
  // результат симуляции против грубого перевеса по «сырой» силе и наоборот.
  const counterAdv = counterPowerAdvantage(sendTroops, opponent.troops);
  const effAtkPower = playerPower * counterAdv;   // сила атакующего с учётом контры
  const effDefPower = enemyPower;
  // v2.0 (документ Дрона): в PvP победитель решается по формуле v2 —
  // R = effPower(атакующий→защитник) / effPower(защитник→атакующий) на ПОЛЕВЫХ
  // армиях с композиционной контрой и капами по типам. R>1.05 → авто-победа
  // атакующего, R<0.95 → авто-победа защитника, серая зона 0.95..1.05 отдаётся
  // тик-симуляции (её result.winner остаётся). Крепость авто-победу НЕ даёт.
  // Старый сейфгард 1.5×/1.2× для PvP при этом отключён. PvE не трогаем.
  if (BATTLE_FORMULA_V2 && isPvP) {
    // v2.1: прокачка обеих сторон, гарнизон башен защитника в его армии, сила от TON
    // как %, крепость (защитник — fort, атакующий — паритет через global).
    const atkArmyRaw = getArmyPower(sendTroops, researchBonuses, heroBonuses, clanBonuses);
    const defArmyForV2 = { ...opponent.troops };
    if (defenderGarrison) {
      defArmyForV2.archers = (defArmyForV2.archers || 0) + defenderGarrison.archers;
      defArmyForV2.catapults = (defArmyForV2.catapults || 0) + defenderGarrison.catapults;
    }
    const defArmyRaw = getArmyPower(defArmyForV2, defResearchBonuses, defHeroBonuses, defClanBonuses);
    const atkFortV2 = attackerFortData ? estimateFortressDefenseBonus(attackerFortData, researchBonuses) : 0;
    const defFortDataV2 = opponentPlayerId ? getFortressData(enemyBuildings) : null;
    const defFortV2 = defFortDataV2 ? estimateFortressDefenseBonus(defFortDataV2, defResearchBonuses) : 0;
    const atkBonusesV2 = v2BonusesFor(researchBonuses, heroBonuses, clanBonuses, { donate: atkArmyRaw > 0 ? (playerDonorPower(player) * deployFraction / atkArmyRaw) * 100 : 0, global: atkFortV2 });
    const defBonusesV2 = v2BonusesFor(defResearchBonuses, defHeroBonuses, defClanBonuses, { donate: defArmyRaw > 0 ? (defenderDonorPower / defArmyRaw) * 100 : 0, fort: defFortV2 });
    const v2 = resolveBattleV2(sendTroops, defArmyForV2, { attackerBonuses: atkBonusesV2, defenderBonuses: defBonusesV2 });
    console.log(`[BATTLE-V2] ${telegram_id} bonuses atk{donate ${atkBonusesV2.donate.toFixed(1)}% fort ${atkFortV2}% cav.atk ${atkBonusesV2.perType.cavalry.atk.toFixed(0)}%} def{donate ${defBonusesV2.donate.toFixed(1)}% fort ${defFortV2}% cav.atk ${defBonusesV2.perType.cavalry.atk.toFixed(0)}% garrison ${defenderGarrison ? (defenderGarrison.archers + '🏹+' + defenderGarrison.catapults + '🎯') : '-'}}`);
    if (v2.winner === 'attacker' && result.winner !== 'player') {
      console.log(`[BATTLE-V2] ${telegram_id} attacker win (R=${Number.isFinite(v2.ratio) ? v2.ratio.toFixed(3) : '∞'}, effA ${Math.round(v2.effAttacker)} vs effD ${Math.round(v2.effDefender)})`);
      result.winner = 'player';
    } else if (v2.winner === 'defender' && result.winner !== 'enemy') {
      console.log(`[BATTLE-V2] ${telegram_id} defender win (R=${v2.ratio.toFixed(3)}, effA ${Math.round(v2.effAttacker)} vs effD ${Math.round(v2.effDefender)})`);
      result.winner = 'enemy';
    } else if (v2.winner === 'simulate' || v2.winner === 'draw') {
      console.log(`[BATTLE-V2] ${telegram_id} grey-zone R=${v2.ratio.toFixed(3)} → симуляция решает (winner=${result.winner})`);
    }
  } else if (effAtkPower > effDefPower * safeguardAttacker && result.winner !== 'player') {
    console.log(`[BATTLE-SAFEGUARD] ${telegram_id} attacker override (eff ${Math.round(effAtkPower)} vs ${enemyPower}, raw ${playerPower}, counterAdv ${counterAdv.toFixed(2)}, threshold ${safeguardAttacker}x, isPvP:${isPvP})`);
    result.winner = 'player';
  } else if (effDefPower > effAtkPower * safeguardDefender && result.winner !== 'enemy') {
    console.log(`[BATTLE-SAFEGUARD] ${telegram_id} defender override (eff ${Math.round(effAtkPower)} vs ${enemyPower}, raw ${playerPower}, counterAdv ${counterAdv.toFixed(2)}, threshold ${safeguardDefender}x, isPvP:${isPvP})`);
    result.winner = 'enemy';
  }

  // 16.09 (Дрон): кадры анимации — из старой симуляции, победитель — формула v2. Если формула переопределила исход,
  // прогоняем симуляцию заново с перевесом победителя (статы ×k, k растёт, пока кадры не совпадут с вердиктом). Потери не меняются.
  if (resimV2 && result.ticks && simWinnerV1 !== result.winner && (result.winner === 'player' || result.winner === 'enemy')) {
    const scaleStats = (st, k) => { const o = {}; for (const [tp, v] of Object.entries(st || {})) o[tp] = v ? { ...v, atk: (v.atk || 0) * k, hp: (v.hp || 0) * k, def: (v.def || 0) * k } : v; return o; };
    const wantPlayer = result.winner === 'player';
    for (let k = 1.5; k <= 24; k *= 2) {
      try {
        const rs = resimV2(wantPlayer ? scaleStats(playerStats, k) : playerStats, wantPlayer ? enemyStats : scaleStats(enemyStats, k));
        if (rs && rs.winner === result.winner && rs.ticks && rs.ticks.length) { result.ticks = rs.ticks; if (rs.zones) result.zones = rs.zones; console.log(`[BATTLE-V2] ${telegram_id} анимация пересчитана под вердикт ${result.winner} (k=${k}, ticks ${rs.ticks.length})`); break; }
      } catch (e) { console.warn('[BATTLE-V2] resim', e.message); break; }
    }
  }
  // ── Белый флаг гарнизона (Olegka 2026-08-19) ──────────────────────────────
  // Если у защитника ПУСТОЕ ПОЛЕ (0 полевой армии), но в башнях крепости сидит
  // гарнизон, а нападающий пришёл СИЛЬНЕЕ (его эффективная сила выше эфф. силы
  // защитника, уже учитывающей замок+гарнизон) — гарнизон поднимает белый флаг
  // и переходит на сторону нападающего: лучники/катапульты из башен достаются
  // победителю, а башни у защитника пустеют. Боя нет — чистая капитуляция.
  //
  // Уточнение Olegka 2026-08-19: капитулируют ТОЛЬКО брошенные замки — «с 0 в поле
  // И без признаков очага», т.е. зимой в них НЕ жгли яйца Василиска (владелец не
  // топил очаг → замок пустеет). Если хозяин грел очаг (winterEggsBurned>0 или
  // оплаченное тепло winterWarmUntil) — это живой замок: гарнизон НЕ дезертирует,
  // а обороняется как обычно, даже при 0 полевой армии.
  const hasHearthSigns = (p) =>
    (Math.floor(Number(p?.winterEggsBurned) || 0) > 0) ||
    (Math.floor(Number(p?.winterWarmUntil) || 0) > 0);
  let garrisonSurrender = null;
  if (isPvP && opponentPlayerId) {
    const fieldTotal = TROOP_TYPES.reduce((s, t) => s + (opponent.troops[t] || 0), 0);
    const surFort = getFortressData(enemyBuildings);
    const surDefender = db.getPlayer(opponentPlayerId);
    const surAbandoned = !hasHearthSigns(surDefender); // очаг не топили → замок брошен
    if (fieldTotal === 0 && surFort && surAbandoned) {
      const surTowerCap = ((surFort.towers?.towerCount || 0) * (surFort.towers?.capacityPerTower || 0));
      const surCatCap = ((surFort.catapult_towers?.towerCount || 0) * (surFort.catapult_towers?.capacityPerTower || 0));
      const surArchers = Math.min(surFort.garrisonedArchers || 0, surTowerCap);
      const surCats = Math.min(surFort.garrisonedCatapults || 0, surCatCap);
      if ((surArchers + surCats) > 0 && effAtkPower > effDefPower) {
        result.winner = 'player';
        garrisonSurrender = { archers: surArchers, catapults: surCats };
        console.log(`[GARRISON-SURRENDER] ${telegram_id} vs ${opponentPlayerId}: field=0, no-hearth, garrison ${surArchers}🏹+${surCats}🎯 defects (effAtk ${Math.round(effAtkPower)} > effDef ${Math.round(effDefPower)})`);
      }
    }
  }
  // Живая оборона: победителя решил живой бой в долине. Бой пачками: исход, показанный в бою.
  if (req._liveWinner && (isPvP || req._waveSession)) { result.winner = req._liveWinner; garrisonSurrender = null; }
  if (req._waveFate) { // бой пачками: пробный расчёт исхода для выпущенных отрядов, без записи
    return res.json({ waveFate: true, winner: result.winner, playerPower: Math.round(playerPower), enemyPower: Math.round(enemyPower) });
  }

  const powerRatio = playerPower > 0 ? enemyPower / playerPower : 1;
  // Та же контра режет потери атакующего (÷adv) и поднимает потери защитника
  // (×adv на finalize через battle.counterAdv) — как и раньше.
  const lossPowerRatio = powerRatio / counterAdv;
  let fortressBonus = 0;
  let attackerFortBonus = 0;
  if (isPvP && opponentPlayerId) {
    const defFort = getFortressData(enemyBuildings);
    if (defFort) {
      const spkLvl = defFort.spikes?.level || 0;
      const moatLvl = defFort.moat?.level || 0;
      const towLvl = defFort.towers?.level || 0;
      const logLvl = defFort.logs?.level || 0;
      const catTowLvl = defFort.catapult_towers?.level || 0;
      const spikeResearchBonus = 1 + (defResearchBonuses.fortress_spike_dps_pct || 0) / 100;
      fortressBonus =
        (spkLvl * 0.02 * spikeResearchBonus) +
        (moatLvl * 0.015) +
        (towLvl * 0.02) +
        (logLvl * 0.015) +
        (catTowLvl * 0.02);
    }
    // 2026-08-12 (Oleg): паритет крепости в атаке и защите — крепость атакующего
    // добавляет к потерям защитника на 100% (было 0.3), как и оборонная крепость.
    if (attackerFortData) {
      const aSpk = attackerFortData.spikes?.level || 0;
      const aMoat = attackerFortData.moat?.level || 0;
      const aTow = attackerFortData.towers?.level || 0;
      const aLog = attackerFortData.logs?.level || 0;
      const aCat = attackerFortData.catapult_towers?.level || 0;
      const aSpikeRB = 1 + (researchBonuses.fortress_spike_dps_pct || 0) / 100;
      attackerFortBonus = ((aSpk * 0.02 * aSpikeRB) + (aMoat * 0.015) + (aTow * 0.02) + (aLog * 0.015) + (aCat * 0.02));
    }
  }
  console.log(`[BATTLE-START] ${telegram_id} vs ${opponent.username} | isPvP:${isPvP} | pPow:${playerPower} ePow:${enemyPower} | simWinner:${result.winner} | ticks:${result.ticks?.length} | defFortBonus:${fortressBonus.toFixed(3)} atkFortBonus:${attackerFortBonus.toFixed(3)}`);

  const enemyTroopTotal = TROOP_TYPES.reduce((s, t) => s + (opponent.troops[t] || 0), 0);
  const losses = spreadLossesByCounter(calculateLosses(sendTroops, result.winner, lossPowerRatio, { lossReductionPct: clanBonuses.loss_reduction_pct || 0, fortressBonus, enemyTroopTotal }), sendTroops, defenderGarrison ? { ...opponent.troops, archers: (opponent.troops.archers || 0) + defenderGarrison.archers, catapults: (opponent.troops.catapults || 0) + defenderGarrison.catapults } : opponent.troops);
  // Капитуляция гарнизона: боя не было → нападающий не теряет войск, а дезертиры
  // из башен (лучники/катапульты) вливаются в его армию.
  if (garrisonSurrender) {
    for (const type of TROOP_TYPES) losses[type] = 0;
  }
  const newTroops = { ...player.troops };
  for (const type of TROOP_TYPES) newTroops[type] = Math.max(0, (newTroops[type] || 0) - losses[type]);
  if (garrisonSurrender) {
    newTroops.archers = (newTroops.archers || 0) + garrisonSurrender.archers;
    newTroops.catapults = (newTroops.catapults || 0) + garrisonSurrender.catapults;
  }

  let rewards;
  let pvpLoot = null;
  if (isPvP) {
    rewards = calculateRewards(result.winner, playerPower);
    const defender = db.getOrCreatePlayer(opponentPlayerId);
    // Olegka 2026-08-15: грабёж берётся ИЗ «склада грабежа» (lootVault), а не из
    // основного (защищённого складом) баланса. Победитель забирает весь склад
    // грабежа защитника — раньше pvpLoot считался с defender.resources за вычетом
    // ёмкости склада, поэтому у аккуратных игроков был ≈0 и грабёж не работал.
    const dv = defender.lootVault || {};
    // Olegka 2026-08-19: держателям НАДЕТОГО меча реликта — ×2 грабёж при победе в атаке.
    const swordLootMult = (result.winner === 'player' && swordEquipped(player)) ? 2 : 1;
    const g = PVP_LOOT_VAULT_GRAB_PCT * swordLootMult; // Olegka 2026-08-15: часть склада, не весь
    // Olegka 2026-08-28: TON из склада — 15% за пробой, ×2 держателю надетого меча.
    const tonGrab = PVP_LOOT_VAULT_TON_GRAB_PCT * (swordLootMult > 1 ? PVP_LOOT_VAULT_TON_SWORD_MULT : 1);
    const tonLoot = result.winner === 'player' ? +(((Number(dv.tons) || 0) * tonGrab).toFixed(6)) : 0;
    pvpLoot = result.winner === 'player'
      ? { gold: Math.floor((dv.gold || 0) * g), food: Math.floor((dv.food || 0) * g), wood: Math.floor((dv.wood || 0) * g), ore: Math.floor((dv.ore || 0) * g), tons: tonLoot }
      : { gold: 0, food: 0, wood: 0, ore: 0, tons: 0 };
    for (const r of ['gold', 'food', 'wood', 'ore']) {
      rewards[r] = (rewards[r] || 0) + (pvpLoot[r] || 0);
    }
  } else {
    rewards = calculateRewards(result.winner, playerPower);
  }

  // РАЗДАЧИ-1212: награда «из воздуха» закрыта — остаётся только то, что снимается со склада защитника.
  const battleBonusOpen = faucetOpen('battle_reward');
  if (!battleBonusOpen) {
    for (const r of ['gold', 'food', 'wood', 'ore']) rewards[r] = pvpLoot?.[r] || 0;
  }

  const vipLootBonus = getVipBattleLootBonus(player);
  if (battleBonusOpen && vipLootBonus > 0) {
    const mult = 1 + vipLootBonus / 100;
    for (const r of ['gold', 'food', 'wood', 'ore']) {
      rewards[r] = Math.round((rewards[r] || 0) * mult);
    }
  }

  const atkClanBonus = getClanBonuses(telegram_id);
  const wCap = getWarehouseCapacity(buildings, atkClanBonus.warehouse_capacity_pct || 0);
  const maxResourceLoss = {};
  for (const r of ['gold', 'food', 'wood', 'ore']) {
    const total = player.resources[r] || 0;
    const prot = Math.min(total, wCap[r] || 0);
    maxResourceLoss[r] = Math.floor(Math.max(0, total - prot) * 0.05);
  }

  const expectedDuration = Math.max(10, (result.ticks?.length || 60));
  const battleId = `${telegram_id}_${Date.now()}`;
  pendingBattlesSet(battleId, {
    telegram_id, createdAt: now, winner: result.winner,
    rewards, pvpLoot, losses, maxResourceLoss, sendTroops,
    opponentName: opponent.username, playerPower, enemyPower, powerRatio, counterAdv, expectedDuration,
    isPvP, defenderId: opponentPlayerId,
    defenderTroops: isPvP ? { ...opponent.troops } : null,
    defenderGarrison,
    attackerFortBonus,
    // Снапшоты для «Списка обидчиков» (карточка параметров армии обидчика).
    opponentTroopsSnapshot: { ...opponent.troops },
    opponentThLevel: opponent.thLevel || 1,
    opponentThIcon: opponent.thIcon || '🏛️',
    attackerThLevel: playerThLevel,
    attackerThIcon: playerThIcon,
  });

  lastBattleTime[telegram_id] = now;
  consumePass(telegram_id); // spend one attack from the captcha pass on commit
  const newDailyAttacks = (player.dailyAttackDate === attackInfo.today ? (player.dailyAttacks || 0) : 0) + 1;
  const battleUpdates = { troops: newTroops, dailyAttacks: newDailyAttacks, dailyAttackDate: attackInfo.today };
  // Olegka 2026-08-15: атакующий «вышел в PvP» (напал на живого игрока) → новый
  // аккаунт после этого теряет купол новичка и может быть ограблен.
  if (isPvP && !player.pvpEntered) battleUpdates.pvpEntered = true;
  if (usedTicket) {
    // 2026-05-17: actually remove the ticket here, atomically with the
    // battleUpdates write. See comment in the limit branch above.
    const inv = removeItems(player.inventory || {}, 'attack_ticket', 1);
    if (!inv) {
      return res.status(429).json({
        error: 'attack_limit_ticket_gone',
        message: 'Attack ticket disappeared between selection and commit',
      });
    }
    battleUpdates.inventory = inv;
  }
  if (usedExtraAttackPrice > 0) {
    // 2026-05-17: apply the actual gold debit here, atomically with the
    // battle commit. Re-check balance defensively in case other handlers
    // (reinvest, market, training) drained the wallet during the battle
    // simulation above. Fee goes to system treasury, no king commission
    // (sink is gold-denominated, king economy is TON).
    const curGold = Number(player.resources?.gold || 0);
    if (curGold < usedExtraAttackPrice) {
      return res.status(400).json({
        error: 'not_enough_gold',
        message: `Gold dropped below price during battle setup (need ${usedExtraAttackPrice}, have ${Math.floor(curGold)})`,
      });
    }
    const newRes = { ...(player.resources || {}) };
    newRes.gold = +(curGold - usedExtraAttackPrice).toFixed(1);
    battleUpdates.resources = newRes;
    battleUpdates.extraAttacksBought = (attackInfo.extraBought || 0) + 1;
    creditSystem({ gold: usedExtraAttackPrice, source: 'buy_extra_attack' });
  }
  if (usedRevenge) {
    // Плата за месть на коммите (defensive re-check). Затем убираем обидчика из
    // списка — счёты сведены. Месть разовая: при проигрыше реванша цель НЕ
    // возвращается в список (finalizeBattle больше не дописывает свой проигрыш).
    if (revengeTonCharge > 0) {
      const curTon = Number(player.tons) || 0;
      // Olegka 2026-09-20: компенсационным TON (lockedTons) месть не оплатить — только реальным.
      const _locked = Math.max(0, Number(player.lockedTons) || 0);
      const _spend = Math.max(0, +((curTon - _locked)).toFixed(6));
      if (_spend < revengeTonCharge) {
        return res.status(400).json({ error: 'not_enough_ton', code: 'COMP_TON_NOT_ALLOWED', message: `Недостаточно GRAM (нужно ${revengeTonCharge}, компенсационным нельзя)` });
      }
      player.tons = +(curTon - revengeTonCharge).toFixed(6);
      battleUpdates.tons = player.tons;
    } else if (revengeGoldCharge > 0) {
      const curGold = Number(player.resources?.gold || 0);
      if (curGold < revengeGoldCharge) {
        return res.status(400).json({ error: 'not_enough_gold', message: `Недостаточно золота (нужно ${revengeGoldCharge})` });
      }
      const newRes = { ...(battleUpdates.resources || player.resources || {}) };
      newRes.gold = +(curGold - revengeGoldCharge).toFixed(1);
      battleUpdates.resources = newRes;
      creditSystem({ gold: revengeGoldCharge, source: 'revenge_attack' });
    }
    battleUpdates.offenders = (player.offenders || []).filter(o => o && String(o.id) !== String(targetId));
  }
  // ── Меч NFT Relikt против щитов — фиксируем на коммите боя (Олег 2026-08-16) ──
  if (swordBreaksNftShield && targetId) {
    // 3-й РАЗНЫЙ мечник за сутки: NFT-щит рухнул, грабёж засчитан (1/сутки). Владелец
    // сутки скрыт от МЕЧНИКОВ — восстанавливается 24ч (Олег 2026-08-18).
    db.updatePlayer(targetId, {
      swordShieldDay: swordDay,
      swordShieldAttackers: swordBreakAttackers || [],
      swordShieldRobbed: true,
      swordHiddenUntil: now + NFT_SHIELD_SWORD_HIDE_SEC,
    });
  }
  if (nftShieldBreak && targetId) {
    // 30-й РАЗНЫЙ нападающий без меча: NFT-щит пробит, список нападавших обнуляем —
    // цикл заново; владелец 3 часа не виден НИКОМУ (Олег 2026-08-18).
    db.updatePlayer(targetId, { nftShieldAttackers: [], scoutHiddenUntil: now + NFT_SHIELD_HIDE_SEC });
  }
  if (swordPiercesNormal && targetId) {
    // Меч пробил обычный щит этой цели — лог 1/сутки на цель (на стороне атакующего).
    const prevTargets = player.swordPierceDay === swordDay && Array.isArray(player.swordPierceTargets) ? player.swordPierceTargets : [];
    battleUpdates.swordPierceDay = swordDay;
    battleUpdates.swordPierceTargets = [...prevTargets, String(targetId)];
  }
  db.updatePlayer(telegram_id, battleUpdates);

  // Капитуляция гарнизона: у защитника пустеют башни (юниты ушли к победителю).
  if (garrisonSurrender) {
    const defFortBld = enemyBuildings.find(b => b.type === 'fortress');
    if (defFortBld && defFortBld.fortressData) {
      defFortBld.fortressData.garrisonedArchers = Math.max(0, (defFortBld.fortressData.garrisonedArchers || 0) - garrisonSurrender.archers);
      defFortBld.fortressData.garrisonedCatapults = Math.max(0, (defFortBld.fortressData.garrisonedCatapults || 0) - garrisonSurrender.catapults);
      db.updateBuilding(defFortBld.id, { fortressData: defFortBld.fortressData });
    }
  }

  // Контра для экрана результата (переиспользует <CounterWarning> на клиенте).
  const counterInfo = (isPvP && opponentPlayerId) ? buildCounterInfo(sendTroops, opponent.troops) : null;
  res.json({
    battleId,
    ticks: result.ticks,
    winner: result.winner,
    fieldWidth: result.fieldWidth,
    garrisonSurrender,
    isPvP,
    player: {
      username: player.displayName || player.username,
      troops: sendTroops,
      totalTroops: totalSend,
      power: playerPower,
      cityHp: playerCity.cityMaxHp,
      cityDef: playerCity.cityDefense,
      townhall: { level: playerThLevel, icon: playerThIcon },
      stats: playerStats,
    },
    opponent: {
      username: opponent.username,
      troops: opponent.troops,
      garrison: defenderGarrison,
      totalTroops: Object.values(opponent.troops).reduce((s, v) => s + v, 0),
      power: enemyPower,
      cityHp: enemyCity.cityMaxHp,
      cityDef: enemyCity.cityDefense,
      townhall: { level: opponent.thLevel, icon: opponent.thIcon },
      stats: enemyStats,
    },
    maxResourceLoss,
    rewards,
    losses,
    counterInfo,
    troopConfig: TROOP_CONFIG,
    zones: result.zones || null,
    attackInfo: {
      used: newDailyAttacks,
      limit: attackInfo.limit,
      tickets: (player.inventory?.attack_ticket || 0),
      extraBought: (battleUpdates.extraAttacksBought ?? attackInfo.extraBought),
      extraMax: attackInfo.extraMax,
      extraNextPrice: getNextExtraAttackPrice(battleUpdates.extraAttacksBought ?? attackInfo.extraBought),
      extraPrices: BUY_EXTRA_ATTACK_PRICES,
    },
  });
});

// ── Бой пачками (Дрон 17.12): отряд выпущен → пересчёт исхода; конец боя → настоящий итог ──
function waveSideInfo(atkId, defId, atkTroops, defTroops) {
  const pw = (id, tr) => {
    try { const p = db.getPlayer(id); return Math.round(getArmyPower(tr || {}, getResearchBonuses(p?.research), getPlayerHeroBonuses(p), getClanBonuses(id))); } catch { return 0; }
  };
  return { atkPow: Math.max(1, pw(atkId, atkTroops)), defPow: Math.max(1, pw(defId, defTroops)) };
}
router.post('/wave/deploy', (req, res) => waveDeploy(req, res, router));
router.post('/wave/finish', (req, res) => waveFinish(req, res, router));

router.post('/complete', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { battle_id, forfeited } = req.body;
  if (!telegram_id || !battle_id) return res.status(400).json({ error: 'telegram_id, battle_id required' });

  const battle = pendingBattles.get(battle_id);
  if (!battle) {
    const cached = _completedBattleCache.get(battle_id);
    if (cached && cached.telegram_id === telegram_id) {
      _completedBattleCache.delete(battle_id);
      return res.json({
        winner: cached.winner,
        rewards: cached.isDefeat ? { gold: 0, food: 0, wood: 0, ore: 0 } : cached.rewards,
        losses: cached.losses,
        defenderLosses: null,
        resourceLoss: { gold: 0, food: 0, wood: 0, ore: 0 },
        buildingDamage: 0,
        damageSummary: null,
        lootDrops: [],
        autoCompleted: true,
      });
    }
    return res.status(400).json({ error: 'Battle already completed' });
  }
  if (battle.telegram_id !== telegram_id) return res.status(403).json({ error: 'Not your battle' });

  pendingBattlesDelete(battle_id);
  console.log(`[BATTLE-COMPLETE] ${telegram_id} battleId:${battle_id} | storedWinner:${battle.winner} | forfeited:${forfeited} | !!forfeited:${!!forfeited}`);
  // Server-side damage calculation based on battle duration
  const now = Math.floor(Date.now() / 1000);
  const elapsed = now - battle.createdAt;
  const expectedDuration = battle.expectedDuration || 60;
  const pct = Math.min(1, Math.max(0.1, elapsed / expectedDuration));
  const { resourceLoss, buildingDamage, isDefeat, defenderLosses, battleDrops, artifactDrop, pvpBonus, pvpBonusNote, lootedTons } = finalizeBattle(battle, pct, !!forfeited);

  let damageSummary = null;
  if (isDefeat && buildingDamage > 0) {
    const buildings = db.getPlayerBuildings(telegram_id);
    const thBonus = getTownhallBonus(buildings);
    let cityMaxHpNow = 0, cityCurrentHpNow = 0;
    const damagedBuildings = [];
    for (const b of buildings) {
      const cfg = BUILDING_CONFIG[b.type];
      if (!cfg || !cfg.baseHP) continue;
      const level = b.level || 1;
      const bm = b.type === 'townhall' ? 1 : (1 + thBonus / 100);
      const maxHp = Math.round(cfg.baseHP * level * bm);
      const curHp = b.currentHp ?? maxHp;
      cityMaxHpNow += maxHp;
      cityCurrentHpNow += curHp;
      if (curHp < maxHp) damagedBuildings.push({ type: b.type, name: cfg.name, level, icon: getBuildingIcon(b), currentHp: curHp, maxHp });
    }
    const player = db.getOrCreatePlayer(telegram_id);
    const rBonuses = getResearchBonuses(player.research);
    const hBonuses = getPlayerHeroBonuses(player);
    const cBonusesBattle = getClanBonuses(telegram_id);
    const penalty = getDamagePenalty(buildings, rBonuses, hBonuses, cBonusesBattle);
    damageSummary = {
      buildingDamage, cityCurrentHp: cityCurrentHpNow, cityMaxHp: cityMaxHpNow,
      damagePenalty: penalty, regenPerHour: Math.round(cityMaxHpNow * 0.01),
      repairCost: calcRepairCost(buildings, rBonuses, hBonuses, cBonusesBattle), repairTimeSec: Math.max(60, Math.round(penalty * 30)),
      damagedBuildings,
    };
  }

  res.json({
    winner: forfeited ? 'enemy' : battle.winner,
    rewards: isDefeat ? { gold: 0, food: 0, wood: 0, ore: 0 } : battle.rewards,
    losses: battle.losses,
    defenderLosses: defenderLosses || null,
    resourceLoss, buildingDamage, damageSummary,
    // All drops (common artifacts + domes/tickets + higher-rarity artifact) in one list
    // so the post-battle result screen shows everything.
    lootDrops: [
      ...(battleDrops || []),
      ...(artifactDrop ? [(() => {
        const d = ARTIFACT_CONFIG[artifactDrop.kind] || {};
        const rarity = d.rarity || 'common';
        return {
          isArtifact: true, kind: artifactDrop.kind, instanceId: artifactDrop.instanceId,
          rarity, type: 'artifact', name: d.name || artifactDrop.kind, icon: d.icon || '🗡️',
          color: RARITY_COLORS[rarity] || '#b0b0b0', rarityName: RARITY_NAMES[rarity] || 'Common',
        };
      })()] : []),
    ],
    artifactDrop: artifactDrop ? { ...artifactDrop, def: ARTIFACT_CONFIG[artifactDrop.kind] || null } : null,
    pvpBonus: pvpBonus || null,
    pvpBonusNote: pvpBonusNote || null,
    // Olegka 2026-08-23: TON, вынесенные из склада грабежа защитника (5% за пробой).
    lootedTons: lootedTons || 0,
    // Owner easter-egg for Дрон (446223925): a photo + praise at the end of every battle.
    ...(String(telegram_id) === '446223925' ? { specialEnding: { image: '/uploads/dron_win.jpg', message: 'Ты молодец!' } } : {}),
  });
});

router.get('/history', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(telegram_id);
  const allHistory = (player.battleHistory || []).slice().reverse();
  const history = allHistory.slice(0, 30);

  const totals = {
    wins: 0, losses: 0,
    pvpWins: 0, pvpLosses: 0, botWins: 0, botLosses: 0,
    attackWins: 0, attackLosses: 0, defenseWins: 0, defenseLosses: 0,
  };
  const totalRewards = { gold: 0, food: 0, wood: 0, ore: 0 };
  const totalLosses = { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };
  const totalResourceLost = { gold: 0, food: 0, wood: 0, ore: 0 };

  for (const b of allHistory) {
    const won = b.winner === 'player';
    const isDefender = b.role === 'defender' || b.wasDefender;
    if (won) {
      totals.wins++;
      if (b.isPvP) totals.pvpWins++; else totals.botWins++;
      if (isDefender) totals.defenseWins++; else totals.attackWins++;
      for (const r of ['gold', 'food', 'wood', 'ore']) totalRewards[r] += (b.rewards?.[r] || 0);
    } else {
      totals.losses++;
      if (b.isPvP) totals.pvpLosses++; else totals.botLosses++;
      if (isDefender) totals.defenseLosses++; else totals.attackLosses++;
      for (const r of ['gold', 'food', 'wood', 'ore']) totalResourceLost[r] += (b.resourceLoss?.[r] || b.resourceLost?.[r] || 0);
    }
    for (const t of ['infantry', 'archers', 'cavalry', 'catapults']) totalLosses[t] += (b.losses?.[t] || 0);
  }

  const winRate = allHistory.length > 0 ? Math.round(totals.wins / allHistory.length * 100) : 0;
  const streak = (() => {
    let cur = 0, max = 0, type = 'none';
    for (const b of allHistory) {
      if (b.winner === 'player') { cur++; if (cur > max) { max = cur; type = 'win'; } }
      else { cur = 0; }
    }
    let curStreak = 0, curType = 'none';
    for (const b of allHistory) {
      if (b.winner === 'player') {
        if (curType === 'win') curStreak++; else { curType = 'win'; curStreak = 1; }
      } else {
        if (curType === 'loss') curStreak++; else { curType = 'loss'; curStreak = 1; }
      }
    }
    return { current: curStreak, currentType: curType, bestWinStreak: max };
  })();

  res.json({
    history,
    battlesWon: player.battlesWon || 0,
    battlesTotal: player.battlesTotal || 0,
    totals,
    totalRewards,
    totalLosses,
    totalResourceLost,
    winRate,
    streak,
  });
});

// ─── «Список обидчиков» ───
// Возвращает до 10 обидчиков (тех, от кого игрок потерпел поражение в атаке или
// защите), самый свежий — первым, + цены за схватку отмщения.
router.get('/offenders', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  const player = db.getOrCreatePlayer(telegram_id);
  // Своя текущая боевая сила (полевая армия + «сила от TON») — чтобы игрок сразу
  // видел, слабее обидчик или нет, и стоит ли идти в отмщение.
  const myPower = getArmyPower(
    player.troops,
    getResearchBonuses(player.research),
    getPlayerHeroBonuses(player),
    getClanBonuses(telegram_id),
  ) + playerDonorPower(player);
  const raw = Array.isArray(player.offenders) ? player.offenders.slice().reverse() : [];
  const offenders = raw.map(o => {
    // Oleg 2026-08-12: показываем АКТУАЛЬНУЮ силу армии обидчика на момент просмотра
    // (а не замороженную на миг поражения) + его аватарку — чтобы сравнить со своей.
    let power = o.power || 0;
    let name = o.name || 'Enemy';
    let avatarUrl = o.avatarUrl || null;
    let troops = o.troops || {};
    let thLevel = o.thLevel || 1;
    let thIcon = o.thIcon || '🏛️';
    if (!o.isBot) {
      const live = db.getPlayer(o.id);
      if (live) {
        troops = live.troops || {};
        power = getArmyPower(
          troops,
          getResearchBonuses(live.research || {}),
          getPlayerHeroBonuses(live),
          getClanBonuses(live.telegramId),
        ) + playerDonorPower(live);
        name = live.displayName || live.username || name;
        if (live.avatarUrl) avatarUrl = live.avatarUrl;
      }
    }
    return {
      id: o.id,
      name,
      isBot: !!o.isBot,
      avatarUrl,
      power,
      troops,
      totalTroops: TROOP_TYPES.reduce((s, t) => s + (Number(troops[t]) || 0), 0),
      thLevel,
      thIcon,
      kind: o.kind || 'attack',
      timestamp: o.timestamp || 0,
    };
  });
  res.json({
    offenders,
    myPower,
    revengeGoldPrice: REVENGE_GOLD_PRICE,
    revengeTonPrice: REVENGE_TON_PRICE,
  });
});

// ─── Clan Siege Pool ───

router.get('/king/siege-pool', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const clan = getClanForPlayer(telegram_id);
  if (!clan) return res.status(400).json({ error: 'no_clan' });
  const pool = getClanSiegePool(clan.id);
  const lastSiegeResult = db.getSetting(`siegeResult_${clan.id}`) || null;

  let poolPower = 0;
  for (const contrib of pool.contributors) {
    const cp = db.getPlayer(contrib.telegramId);
    if (!cp) continue;
    const cr = getResearchBonuses(cp.research);
    const ch = getPlayerHeroBonuses(cp);
    const cb = getClanBonuses(contrib.telegramId);
    poolPower += getArmyPower(contrib.troops, cr, ch, cb);
  }

  const kingForBattle = getKingForBattle();
  const kingPower = getArmyPower(kingForBattle.troops, kingForBattle.bonuses?.research || {}, kingForBattle.bonuses?.hero || {}, kingForBattle.bonuses?.clan || {});

  const siegeQueue = getSiegeQueue();
  res.json({ ...pool, lastSiegeResult, poolPower, kingPower, siegeQueue });
});

router.post('/king/siege-pool/contribute', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { troops } = req.body;
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  if (assertNotDemo(db.getPlayer(telegram_id), res)) return;
  if (!acquirePlayerLock(telegram_id)) return res.status(429).json({ error: 'action_in_progress' });
  try {
    const result = contributeToPool(telegram_id, troops || {});
    if (result.error) return res.status(400).json(result);
    res.json(result);
  } finally { releasePlayerLock(telegram_id); }
});

router.post('/king/siege-pool/withdraw', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  if (assertNotDemo(db.getPlayer(telegram_id), res)) return;
  if (!acquirePlayerLock(telegram_id)) return res.status(429).json({ error: 'action_in_progress' });
  try {
    const result = withdrawFromPool(telegram_id);
    if (result.error) return res.status(400).json(result);
    res.json(result);
  } finally { releasePlayerLock(telegram_id); }
});

router.post('/king/siege-pool/roi', async (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { troops } = req.body;
  if (!troops) return res.status(400).json({ error: 'troops required' });

  const clan = getClanForPlayer(telegram_id);
  if (!clan) return res.status(400).json({ error: 'no_clan' });

  try {
    const treasuryBalance = await getKingTreasuryBalance();
    const roi = calculateROI(troops, treasuryBalance, clan.id);
    res.json(roi);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ─── King Reinforcements (defense pool) ───

router.get('/king/reinforcements', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const pool = getKingReinforcementPool();
  const king = getReigningKing();
  const clan = getClanForPlayer(telegram_id);
  const isKingClan = king && clan && clan.id === king.clanId;
  const myContribution = pool.contributors.find(c => c.telegramId === String(telegram_id));
  res.json({ ...pool, isKingClan: !!isKingClan, myContribution: myContribution || null });
});

router.post('/king/reinforcements/contribute', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  const { troops } = req.body;
  if (!troops) return res.status(400).json({ error: 'troops required' });
  if (assertNotDemo(db.getPlayer(telegram_id), res)) return;
  if (!acquirePlayerLock(telegram_id)) return res.status(429).json({ error: 'action_in_progress' });
  try {
    const result = contributeReinforcements(telegram_id, troops);
    if (result.error) return res.status(400).json(result);
    res.json(result);
  } finally { releasePlayerLock(telegram_id); }
});

router.post('/king/reinforcements/withdraw', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (assertNotDemo(db.getPlayer(telegram_id), res)) return;
  if (!acquirePlayerLock(telegram_id)) return res.status(429).json({ error: 'action_in_progress' });
  try {
    const result = withdrawReinforcements(telegram_id);
    if (result.error) return res.status(400).json(result);
    res.json(result);
  } finally { releasePlayerLock(telegram_id); }
});

// ─── King Siege Attack ───

router.post('/king/siege-attack', async (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(400).json({ error: 'telegram_id required' });
  if (assertNotDemo(db.getPlayer(telegram_id), res)) return;

  const siegeCheck = canInitiateSiege(telegram_id);
  if (!siegeCheck.ok) return res.status(403).json({ error: siegeCheck.reason });

  const { clan, player } = siegeCheck;
  const clanSiegeId = `clan_${clan.id}`;
  const check = canAttackKing(clanSiegeId);
  if (!check.ok) return res.status(409).json({ error: check.reason, ...check });
  const pool = getClanSiegePool(clan.id);

  if (pool.totalCount < 1000) {
    return res.status(400).json({ error: 'pool_too_small', message: 'Need at least 1,000 troops in the siege pool', current: pool.totalCount });
  }

  registerSiegeQueue(clan.id, clan.name);
  if (!isSiegeQueueTop(clan.id)) {
    const queue = getSiegeQueue();
    return res.status(409).json({
      error: 'queue_not_first',
      message: 'A stronger clan has priority in the siege queue',
      queue: queue.map(e => ({ clanName: e.clanName, power: e.power })),
      yourPosition: queue.findIndex(e => e.clanId === clan.id) + 1,
    });
  }

  const poolRaw = db.getSetting(`siegePool_${clan.id}`);
  const sendTroops = { ...pool.totalTroops };
  const totalSend = pool.totalCount;

  const avgResearch = {};
  const avgHero = {};
  let totalWeight = 0;
  for (const contrib of pool.contributors) {
    const cp = db.getPlayer(contrib.telegramId);
    if (!cp) continue;
    const w = contrib.totalTroops || 1;
    totalWeight += w;
    const cr = getResearchBonuses(cp.research);
    const ch = getPlayerHeroBonuses(cp);
    for (const [k, v] of Object.entries(cr)) avgResearch[k] = (avgResearch[k] || 0) + v * w;
    for (const [k, v] of Object.entries(ch)) avgHero[k] = (avgHero[k] || 0) + v * w;
  }
  if (totalWeight > 0) {
    for (const k of Object.keys(avgResearch)) avgResearch[k] = Math.round(avgResearch[k] / totalWeight);
    for (const k of Object.keys(avgHero)) avgHero[k] = Math.round(avgHero[k] / totalWeight);
  }
  const clanBonuses = getClanBonuses(telegram_id);
  const playerStats = {};
  for (const type of TROOP_TYPES) playerStats[type] = getTroopStats(type, avgResearch, avgHero, clanBonuses);
  const playerPower = getArmyPower(sendTroops, avgResearch, avgHero, clanBonuses);
  const kingBattle = getKingForBattle();
  const enemyPower = getArmyPower(kingBattle.troops, kingBattle.bonuses?.research || {}, kingBattle.bonuses?.hero || {}, kingBattle.bonuses?.clan || {});

  setKingBattleLock(clan.id, clan.name);
  broadcastSiegeStart(clan.name, pool.totalCount).catch(e => console.error('[king] siege-start broadcast error:', e.message));

  try {
    const buildings = db.getPlayerBuildings(telegram_id);
    const townhall = buildings.find(b => b.type === 'townhall');
    let playerThIcon = townhall ? getBuildingIcon(townhall) : '🏛️';
    let playerThLevel = townhall?.level || 1;
    const playerCity = calcCityStats(buildings, avgResearch, clanBonuses, avgHero);

    const fortData = getFortressData(buildings);
    if (fortData) {
      const fortress = buildings.find(b => b.type === 'fortress');
      if (fortress) {
        playerThIcon = getBuildingIcon(fortress);
        playerThLevel = fortress.level || 1;
      }
      fortData.dmgScale = 0.3;
      fortData.researchBonuses = {
        towerDmgPct: avgResearch.fortress_tower_dmg_pct || 0,
        moatSlowPct: avgResearch.fortress_moat_slow_pct || 0,
        spikeDpsPct: avgResearch.fortress_spike_dps_pct || 0,
        logDmgPct: avgResearch.fortress_log_dmg_pct || 0,
        armorPct: avgResearch.fortress_armor_pct || 0,
      };
    }

    const king = getKingForBattle();
    const enemyStats = king.stats;

    const baseStatsObj = {
      player: { hp: playerCity.cityMaxHp, def: playerCity.cityDefense },
      enemy: { hp: king.city.cityMaxHp, def: king.city.cityDefense },
    };

    // 2026-08-10 (Oleg, повторно): штурм Короля — тоже атака, крепость снова
    // помогает, но лишь на 30% (dmgScale выставлен выше).
    const result = simulateBattle(sendTroops, playerStats, king.troops, enemyStats, baseStatsObj, fortData);

    const powerRatio = playerPower > 0 ? enemyPower / playerPower : 1;
    const kingTroopTotal = TROOP_TYPES.reduce((s, t) => s + (king.troops[t] || 0), 0);
    const playerTroopTotal = TROOP_TYPES.reduce((s, t) => s + (sendTroops[t] || 0), 0);
    const losses = calculateLosses(sendTroops, result.winner, powerRatio, { lossReductionPct: clanBonuses.loss_reduction_pct || 0, isKingBattle: true, enemyTroopTotal: kingTroopTotal });

    const rewards = calculateRewards(result.winner, playerPower);

    const pLost = Object.values(losses).reduce((s, v) => s + v, 0);
    const isVictory = result.winner === 'player';

    recordKingAttack(clanSiegeId);
    setGlobalKingCooldown();
    removeSiegeQueue(clan.id);

    const lossDistribution = distributeLosses(losses, poolRaw);
    applySiegeLosses(lossDistribution, clan.id, { save: !isVictory });

    const kingLossWinner = isVictory ? 'enemy' : 'player';
    const kingPowerRatio = enemyPower > 0 ? playerPower / enemyPower : 1;
    const kingLosses = calculateLosses(king.troops, kingLossWinner, kingPowerRatio, { isKingBattle: true, enemyTroopTotal: playerTroopTotal });

    const reinforcementPool = getKingReinforcementPool();
    if (reinforcementPool.totalCount > 0) {
      const reinforcementLosses = {};
      const baseTroops = king.baseTroops || getKingBaseTroops();
      const totalKingTroops = {};
      for (const type of TROOP_TYPES) totalKingTroops[type] = (baseTroops[type] || 0) + (reinforcementPool.totalTroops[type] || 0);
      for (const type of TROOP_TYPES) {
        const total = totalKingTroops[type] || 1;
        const reinfShare = (reinforcementPool.totalTroops[type] || 0) / total;
        reinforcementLosses[type] = Math.round((kingLosses[type] || 0) * reinfShare);
      }
      distributeDefenseLosses(reinforcementLosses);
    }

    let crowned = false;
    let treasuryReward = 0;

    if (isVictory) {
      try {
        const treasuryBalance = await getKingTreasuryBalance();
        treasuryReward = +(treasuryBalance * KING_TREASURY_REWARD_PCT).toFixed(4);

        const clanTreasury = clan.treasury || { gold: 0, food: 0, wood: 0, ore: 0, tons: 0 };
        clanTreasury.tons = +((clanTreasury.tons || 0) + treasuryReward).toFixed(4);
        clan.treasury = clanTreasury;

        const log = clan.treasuryLog || [];
        log.push({
          type: 'income',
          source: 'king_defeat',
          amounts: { tons: treasuryReward },
          by: telegram_id,
          byName: player.displayName || player.username,
          at: Math.floor(Date.now() / 1000),
        });
        if (log.length > 500) log.splice(0, log.length - 500);
        clan.treasuryLog = log;

        // Snapshot contributor weights BEFORE the pool gets cleared by
        // crownNewKing → returnAllReinforcements. Used by clan-war to
        // credit each attacker's clan with points proportional to the
        // army they committed and to pool 10% of the TON prize for the
        // top clans at season end.
        let __clanWarContrib = {};
        try {
          const pool = getReinforcementsByPlayer();
          for (const [pid, units] of Object.entries(pool || {})) {
            const pts =
              (units.infantry  || 0) * UNIT_WEIGHTS.infantry +
              (units.archers   || 0) * UNIT_WEIGHTS.archers +
              (units.cavalry   || 0) * UNIT_WEIGHTS.cavalry +
              (units.catapults || 0) * UNIT_WEIGHTS.catapults;
            if (pts > 0) __clanWarContrib[pid] = pts;
          }
          // The attacker himself commits his main army too — count the
          // troops actually sent at his clan (best-effort, small bonus).
          const attackerPts =
            (sendTroops?.infantry  || 0) * UNIT_WEIGHTS.infantry +
            (sendTroops?.archers   || 0) * UNIT_WEIGHTS.archers +
            (sendTroops?.cavalry   || 0) * UNIT_WEIGHTS.cavalry +
            (sendTroops?.catapults || 0) * UNIT_WEIGHTS.catapults;
          if (attackerPts > 0) {
            __clanWarContrib[telegram_id] = (__clanWarContrib[telegram_id] || 0) + attackerPts;
          }
        } catch (e) {
          console.warn('[clan-war] snapshot failed:', e.message);
        }

        crownNewKing(telegram_id, player.displayName || player.username || 'Player', treasuryReward, clan.id);
        crowned = true;

        try {
          onKingBattleResolved({
            totalTonPrize: Number(treasuryReward || 0),
            contributorPoints: __clanWarContrib,
          });
        } catch (e) {
          console.warn('[clan-war] hook failed:', e.message);
        }
        broadcastNewKing(
          `${player.displayName || player.username} [${clan.name}]`,
          treasuryReward
        ).catch(e => console.error('[king] broadcast error:', e.message));

        returnAllTroopsForClan(clan.id);

        const clanBonusLoot = getClanBonuses(telegram_id);
        const lootMult = 1 + (clanBonusLoot.battle_loot_pct || 0) / 100;
        const playerRes = { ...(player.resources || { gold: 0, food: 0, wood: 0, ore: 0 }) };
        for (const r of ['gold', 'food', 'wood', 'ore']) {
          const boosted = faucetOpen('battle_reward') ? Math.round((rewards[r] || 0) * lootMult * 1.5) : 0; // РАЗДАЧИ-1212
          rewards[r] = boosted;
          playerRes[r] = +(playerRes[r] + boosted).toFixed(1);
        }
        db.updatePlayer(telegram_id, { resources: playerRes });
        addToClanTreasury(telegram_id, rewards, 'king_siege');
      } catch (e) {
        console.error('[king] Error crowning after siege:', e.message);
      }
    }

    if (!isVictory) {
      const kingLossTotal = TROOP_TYPES.reduce((s, t) => s + (kingLosses[t] || 0), 0);
      const kingDmgPct = kingTroopTotal > 0 ? kingLossTotal / kingTroopTotal : 0;
      if (kingDmgPct >= 0.10) {
        grantDefenseShield();
        console.log(`[king] Shield granted: ${(kingDmgPct * 100).toFixed(1)}% damage (${kingLossTotal}/${kingTroopTotal})`);
      } else {
        console.log(`[king] No shield: only ${(kingDmgPct * 100).toFixed(1)}% damage (${kingLossTotal}/${kingTroopTotal}), need 10%+`);
      }
      broadcastSiegeFailed(clan.name).catch(e => console.error('[king] siege-failed broadcast error:', e.message));
    }

    db.setSetting(`siegeResult_${clan.id}`, {
      at: Math.floor(Date.now() / 1000),
      winner: result.winner,
      initiator: player.displayName || player.username,
      troopsSent: totalSend,
      troopsLost: pLost,
      crowned,
      treasuryReward,
      contributorCount: pool.contributorCount,
    });

    const battleId = `siege_${clan.id}_${Date.now()}`;

    const responseData = {
      battleId,
      ticks: result.ticks,
      winner: result.winner,
      fieldWidth: result.fieldWidth,
      isKing: true,
      isSiege: true,
      clanName: clan.name,
      player: {
        username: player.displayName || player.username,
        troops: sendTroops,
        totalTroops: totalSend,
        power: playerPower,
        cityHp: playerCity.cityMaxHp,
        cityDef: playerCity.cityDefense,
        townhall: { level: playerThLevel, icon: playerThIcon },
        stats: playerStats,
      },
      opponent: {
        username: king.username,
        troops: king.troops,
        totalTroops: Object.values(king.troops).reduce((s, v) => s + v, 0),
        power: enemyPower,
        cityHp: king.city.cityMaxHp,
        cityDef: king.city.cityDefense,
        townhall: { level: 10, icon: '👑' },
        stats: enemyStats,
      },
      rewards,
      losses,
      lossDistribution,
      crowned,
      treasuryReward,
      poolContributors: pool.contributorCount,
      poolTotalTroops: totalSend,
      troopConfig: TROOP_CONFIG,
      zones: result.zones || null,
    };

    storeKingBattleReplay(responseData);

    res.json(responseData);
  } finally {
    clearKingBattleLock();
  }
});

router.get('/king/battle-replay', (req, res) => {
  const replay = getKingBattleReplay();
  if (!replay) return res.json({ replay: null });
  res.json({ replay });
});

// ── Весенний ивент «Руины после зимы» (Олег 2026-08-24) ──────────────────────
// Низкие лиги (Нищая/Бронза/Серебро) с армией ≥100 крушат брошенные зимой
// города; на ~10-й удар город теряет грейд ратуши, 50% вложенных в грейд
// ресурсов — тому, кто обрушил. Города-донатеры, не жёгшие огонь, в список не
// попадают (они не опустошены, winterAbandoned не стоит).
router.get('/ruins/list', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(401).json({ error: 'no_auth' });
  try {
    res.json(listRuins(telegram_id));
  } catch (e) {
    console.error('[ruins/list]', e);
    res.status(500).json({ error: 'server_error' });
  }
});

router.post('/ruins/raid', (req, res) => {
  const telegram_id = getAuthTelegramId(req);
  if (!telegram_id) return res.status(401).json({ error: 'no_auth' });
  if (isDemo(db.getPlayer(telegram_id))) return res.status(403).json({ error: 'demo' });
  const { targetId } = req.body || {};
  if (!acquirePlayerLock(telegram_id)) return res.status(429).json({ error: 'busy' });
  if (faucetClosed(res, 'ruins', db.getPlayer(telegram_id))) return;
  try {
    const result = raidRuin(telegram_id, targetId);
    if (result.error) return res.status(400).json(result);
    res.json(result);
  } catch (e) {
    console.error('[ruins/raid]', e);
    res.status(500).json({ error: 'server_error' });
  } finally {
    releasePlayerLock(telegram_id);
  }
});

export default router;
