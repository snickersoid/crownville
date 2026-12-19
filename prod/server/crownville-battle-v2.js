/**
 *  CROWNVILLE BATTLE FORMULA v2.1 — PROD (документ Дрона deepseek_js_20260911_640429.js,
 *  адаптация 2026-09-11): ESM-экспорты, имена типов во множественном числе
 *  (archers/catapults) как в движке. Гейт: process.env.BATTLE_FORMULA_V2, только PvP.
 *  Прокачка передаётся через opts.attackerBonuses/defenderBonuses (см. v2BonusesFor в
 *  routes/battle.js): pool/research/hero/clan/perType в %, donate/global — % к стороне,
 *  fort — % защитника (крепость). Логика формулы не менялась.
 */
'use strict';

// ============================================================
// 1. КОНСТАНТЫ
// ============================================================

export const ALL_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];

export const TROOP_TYPES = {
  infantry: { atk: 8,  def: 6, hp: 40 },
  archers:   { atk: 18, def: 6, hp: 44 },
  cavalry:  { atk: 15, def: 9, hp: 50 },
  catapults: { atk: 35, def: 5, hp: 47 },
};

export const ARMY_CAPS = {
  infantry: 13900,
  archers:   11100,
  cavalry:  10200,
  catapults:  8600,
};

export const TYPE_RU = {
  infantry: 'Пехота',
  archers:   'Лучники',
  cavalry:  'Всадники',
  catapults: 'Катапульты',
};

// ============================================================
// 2. БАЗОВАЯ МОЩЬ
// ============================================================

export function unitPower(type) {
  const u = TROOP_TYPES[type];
  if (!u) throw new Error(`Unknown troop type: ${type}`);
  return u.atk + u.def + u.hp;
}

export const CAP_POWER = {};
for (const t of ALL_TYPES) CAP_POWER[t] = ARMY_CAPS[t] * unitPower(t);

// ============================================================
// 3. КОНТРА
// ============================================================

// 3.1. Сырая контра из ТЗ (для UI-подсказок)
export const RAW_COUNTER = {
  infantry: { infantry: 1.0, archers: 1.0, cavalry: 2.2, catapults: 1.0 },
  archers:   { infantry: 1.9, archers: 1.0, cavalry: 1.0, catapults: 2.3 },
  cavalry:  { infantry: 1.0, archers: 3.0, cavalry: 1.0, catapults: 3.0 },
  catapults: { infantry: 1.4, archers: 1.0, cavalry: 1.0, catapults: 1.0 },
};

// 3.2. Финальная контра, откалиброванная под запас ≤5%
export const TARGET_R = 1.05;

export const COUNTER_PAIRS = [
  ['infantry', 'cavalry'],
  ['archers',   'infantry'],
  ['archers',   'catapults'],
  ['cavalry',  'archers'],
  ['cavalry',  'catapults'],
  ['catapults', 'infantry'],
];

export const COUNTER_FINAL = {};
for (const t of ALL_TYPES) {
  COUNTER_FINAL[t] = {};
  for (const s of ALL_TYPES) COUNTER_FINAL[t][s] = 1.0;
}
for (const [att, def] of COUNTER_PAIRS) {
  COUNTER_FINAL[att][def] = TARGET_R * (CAP_POWER[def] / CAP_POWER[att]);
}

export function getCounterMult(att, def) {
  return COUNTER_FINAL[att]?.[def] ?? 1.0;
}

export function getDisplayBonus(att, def) {
  const raw = RAW_COUNTER[att]?.[def] ?? 1.0;
  return Math.round((raw - 1) * 100);
}

// ============================================================
// 4. УТИЛИТЫ ДЛЯ АРМИЙ
// ============================================================

export function emptyArmy() {
  return { infantry: 0, archers: 0, cavalry: 0, catapults: 0 };
}

export function capArmy(type) {
  const a = emptyArmy();
  a[type] = ARMY_CAPS[type];
  return a;
}

export function normalizeArmy(army) {
  const out = emptyArmy();
  for (const t of ALL_TYPES) {
    const n = Number(army?.[t] || 0);
    out[t] = Math.max(0, Math.min(n, ARMY_CAPS[t]));
  }
  return out;
}

export function armyTotalCount(army) {
  let c = 0;
  for (const t of ALL_TYPES) c += (army[t] || 0);
  return c;
}

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

// ============================================================
// 5. ПРОКАЧКА
// ============================================================

export const EMPTY_BONUSES = {
  pool:     { atk: 0, def: 0, hp: 0 },
  research: { atk: 0, def: 0, hp: 0 },
  hero:     { atk: 0, def: 0, hp: 0 },
  clan:     { atk: 0, def: 0, hp: 0 },
  perType:  {},
  donate:   0,
  global:   0,
  fort:     0,
};

export function mergeBonuses(b) {
  const out = JSON.parse(JSON.stringify(EMPTY_BONUSES));
  if (!b) return out;
  for (const key of ['pool', 'research', 'hero', 'clan']) {
    if (b[key]) {
      out[key].atk = Number(b[key].atk || 0);
      out[key].def = Number(b[key].def || 0);
      out[key].hp  = Number(b[key].hp  || 0);
    }
  }
  if (b.perType) {
    for (const t of ALL_TYPES) {
      if (b.perType[t]) {
        out.perType[t] = {
          atk: Number(b.perType[t].atk || 0),
          def: Number(b.perType[t].def || 0),
          hp:  Number(b.perType[t].hp  || 0),
        };
      }
    }
  }
  out.donate = Number(b.donate || 0);
  out.global = Number(b.global || 0);
  out.fort   = Number(b.fort   || 0);
  return out;
}

export function statMult(type, stat, bonuses) {
  const b = bonuses;
  const base =
    (1 + (b.pool?.[stat]     || 0) / 100) *
    (1 + (b.research?.[stat] || 0) / 100) *
    (1 + (b.hero?.[stat]     || 0) / 100) *
    (1 + (b.clan?.[stat]     || 0) / 100);
  const pt = b.perType?.[type]?.[stat] || 0;
  return base * (1 + pt / 100);
}

export function unitPowerBuffed(type, bonuses) {
  const u = TROOP_TYPES[type];
  const atk = u.atk * statMult(type, 'atk', bonuses);
  const def = u.def * statMult(type, 'def', bonuses);
  const hp  = u.hp  * statMult(type, 'hp',  bonuses);
  return atk + def + hp;
}

export function sideMult(bonuses) {
  return (1 + (bonuses.donate || 0) / 100) *
         (1 + (bonuses.global || 0) / 100);
}

// ============================================================
// 6. ЭФФЕКТИВНАЯ МОЩЬ С ПРОКАЧКОЙ
// ============================================================

export function armyShares(army, bonuses) {
  const b = bonuses || EMPTY_BONUSES;
  let total = 0;
  for (const t of ALL_TYPES) {
    total += (army[t] || 0) * unitPowerBuffed(t, b);
  }
  const shares = emptyArmy();
  if (total <= 0) return shares;
  for (const t of ALL_TYPES) {
    shares[t] = ((army[t] || 0) * unitPowerBuffed(t, b)) / total;
  }
  return shares;
}

export function counterVsComposition(t, enemyArmy, enemyBonuses) {
  const shares = armyShares(enemyArmy, enemyBonuses);
  let m = 0;
  for (const s of ALL_TYPES) m += shares[s] * getCounterMult(t, s);
  return m;
}

export function effPower(A, B, aBonuses, bBonuses) {
  const a = normalizeArmy(A);
  const ba = mergeBonuses(aBonuses);
  const bb = mergeBonuses(bBonuses);

  let p = 0;
  for (const t of ALL_TYPES) {
    const count = a[t];
    if (count === 0) continue;
    p += count
       * unitPowerBuffed(t, ba)
       * counterVsComposition(t, B, bb);
  }
  return p * sideMult(ba);
}

// ============================================================
// 7. ОПРЕДЕЛЕНИЕ ПОБЕДИТЕЛЯ
// ============================================================

export const WIN_THRESHOLD  = 1.05;
export const LOSE_THRESHOLD = 0.95;

export function resolveBattle(attacker, defender, opts = {}) {
  const A = normalizeArmy(attacker);
  const D = normalizeArmy(defender);

  const ab = opts.attackerBonuses || {};
  const db = opts.defenderBonuses || {};

  const fortBonus = Number(db.fort || 0) / 100;

  const effA = effPower(A, D, ab, db);
  const effD = effPower(D, A, db, ab) * (1 + fortBonus);

  if (effA === 0 && effD === 0) {
    return { winner: 'draw', ratio: 1, effAttacker: 0, effDefender: 0 };
  }
  if (effD === 0) {
    return { winner: 'attacker', ratio: Infinity, effAttacker: effA, effDefender: 0 };
  }
  if (effA === 0) {
    return { winner: 'defender', ratio: 0, effAttacker: 0, effDefender: effD };
  }

  const R = effA / effD;
  let winner;
  if (R > WIN_THRESHOLD) winner = 'attacker';
  else if (R < LOSE_THRESHOLD) winner = 'defender';
  else winner = 'simulate';

  return { winner, ratio: R, effAttacker: effA, effDefender: effD };
}

// ============================================================
// 8. ПОТЕРИ
// ============================================================

export const BATTLE_CONFIG = {
  lossPct: { winner: 0.06, loser: 0.15 },
  lossDivisorPvP: 3,
  pvpMinLossPct: 0.01,
  winnerFloorRatio: 1.5,
  winnerFloorPct: 0.03,
  closeFactorRange: 0.15,
  closeFactorTarget: { winner: 0.03, loser: 0.09 },
  fortLossBonusMax: 0.20,
  armyScaleFloor: 0.5,
};

export function calculateLosses(attacker, defender, opts = {}) {
  const A = normalizeArmy(attacker);
  const D = normalizeArmy(defender);

  const isPvP = opts.isPvP !== false;
  const ab = opts.attackerBonuses || {};
  const db = opts.defenderBonuses || {};
  const fortBonusPct = Number(db.fort || opts.fortBonusPct || 0);

  const res = resolveBattle(A, D, { attackerBonuses: ab, defenderBonuses: db });
  const R = res.ratio;
  const winner = res.winner;

  if (winner === 'draw') {
    return { attackerLosses: emptyArmy(), defenderLosses: emptyArmy(), winner: 'draw', ratio: 1 };
  }
  if (R === Infinity) {
    return { attackerLosses: emptyArmy(), defenderLosses: emptyArmy(), winner: 'attacker', ratio: Infinity };
  }
  if (R === 0) {
    return { attackerLosses: emptyArmy(), defenderLosses: emptyArmy(), winner: 'defender', ratio: 0 };
  }

  let baseWinner = BATTLE_CONFIG.lossPct.winner;
  let baseLoser  = BATTLE_CONFIG.lossPct.loser;

  if (isPvP) {
    baseWinner /= BATTLE_CONFIG.lossDivisorPvP;
    baseLoser  /= BATTLE_CONFIG.lossDivisorPvP;
  }

  const powerRatio = clamp(R, 0.005, 1);

  const totalA = armyTotalCount(A);
  const totalD = armyTotalCount(D);
  const armyScale = clamp(
    Math.min(totalA, totalD) / Math.max(Math.max(totalA, totalD), 1) + 0.5,
    BATTLE_CONFIG.armyScaleFloor,
    1.0
  );

  const closeness = 1 - clamp(Math.abs(R - 1) / BATTLE_CONFIG.closeFactorRange, 0, 1);
  const targetW = BATTLE_CONFIG.closeFactorTarget.winner;
  const targetL = BATTLE_CONFIG.closeFactorTarget.loser;

  let winnerPct = baseWinner * powerRatio * armyScale;
  let loserPct  = baseLoser  * (1 / Math.max(powerRatio, 0.005)) * armyScale;

  winnerPct = winnerPct * (1 - closeness) + targetW * closeness;
  loserPct  = loserPct  * (1 - closeness) + targetL * closeness;

  const fortFactor = 1 + clamp(fortBonusPct / 100, 0, 1) * BATTLE_CONFIG.fortLossBonusMax;
  winnerPct *= fortFactor;

  winnerPct = Math.max(winnerPct, BATTLE_CONFIG.pvpMinLossPct);
  loserPct  = Math.max(loserPct,  BATTLE_CONFIG.pvpMinLossPct);

  if (R >= BATTLE_CONFIG.winnerFloorRatio || (1 / R) >= BATTLE_CONFIG.winnerFloorRatio) {
    winnerPct = Math.max(winnerPct, BATTLE_CONFIG.winnerFloorPct);
  }

  const attackerLosses = emptyArmy();
  const defenderLosses = emptyArmy();

  const attPct = winner === 'attacker' ? winnerPct : loserPct;
  const defPct = winner === 'defender' ? winnerPct : loserPct;

  for (const t of ALL_TYPES) {
    attackerLosses[t] = Math.floor(A[t] * attPct);
    defenderLosses[t] = Math.floor(D[t] * defPct);
  }

  return {
    attackerLosses,
    defenderLosses,
    winner,
    ratio: R,
    attackerLossPct: attPct,
    defenderLossPct: defPct,
  };
}

// ============================================================
// 9. КАЛЬКУЛЯТОР МИНИМАЛЬНОЙ АРМИИ
// ============================================================

export function minArmyToBeat(defender, attackerType, opts = {}) {
  const D = normalizeArmy(defender);
  const ab = opts.attackerBonuses || {};
  const db = opts.defenderBonuses || {};
  const fortBonus = Number(db.fort || 0) / 100;

  const oneUnit = { [attackerType]: 1 };

  const perUnit = effPower(oneUnit, D, ab, db);
  const effD    = effPower(D, oneUnit, db, ab) * (1 + fortBonus);

  if (perUnit <= 0) return { min: Infinity, ratio: 0, perUnit: 0, effDefender: effD };

  const min = Math.ceil((TARGET_R * effD) / perUnit);
  return {
    min,
    ratio: TARGET_R,
    perUnit,
    effDefender: effD,
    cap: ARMY_CAPS[attackerType],
    fitsInCap: min <= ARMY_CAPS[attackerType],
  };
}

