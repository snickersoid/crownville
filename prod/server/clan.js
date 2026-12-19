import crypto from 'crypto';
import db from './db.js';

export const CLAN_CREATE_COST = 10;
export const CLAN_RENAME_COST = 1;
export const CLAN_AVATAR_COST = 1;

export const CLAN_TREASURY_PCT = {
  battle: 0.05,
  collect: 0.03,
  king: 0.10,
  king_battle: 0.10,
  king_siege: 0.10,
};

export const EMPTY_TREASURY = { gold: 0, food: 0, wood: 0, ore: 0, tons: 0 };

export const CLAN_LEVELS = {
  1: { maxMembers: 20, upgradeCost: 0 },
  2: { maxMembers: 25, upgradeCost: 5 },
  3: { maxMembers: 30, upgradeCost: 10 },
  4: { maxMembers: 40, upgradeCost: 15 },
  5: { maxMembers: 50, upgradeCost: 25 },
};

export const CLAN_ROLES = {
  leader: { label: 'Leader', priority: 0 },
  r1: { label: 'R1 — Right Hand', priority: 1 },
  r2: { label: 'R2 — Officer', priority: 2 },
  // 18.12.2026 (Олег): казначей — выдаёт ресурсы из казны только в долг, долг
  // гасится автоматически процентом с добычи получателя (repayClanLoan).
  treasurer: { label: 'Treasurer', priority: 2.5 },
  r3: { label: 'R3 — Sergeant', priority: 3 },
  member: { label: 'Member', priority: 4 },
};

export function generateClanId() {
  return crypto.randomBytes(6).toString('hex');
}

export function generateInviteCode() {
  return crypto.randomBytes(4).toString('hex');
}

export function getClanMaxMembers(level) {
  return CLAN_LEVELS[level]?.maxMembers || 20;
}

export function getClanUpgradeCost(targetLevel) {
  return CLAN_LEVELS[targetLevel]?.upgradeCost ?? null;
}

export function getPlayerTownhallLevel(telegramId) {
  const buildings = db.getPlayerBuildings(telegramId);
  const th = buildings.find(b => b.type === 'townhall');
  return th ? (th.level || 1) : 0;
}

export function getPlayerTotalTroops(telegramId) {
  const player = db.getPlayer(telegramId);
  if (!player?.troops) return 0;
  return Object.values(player.troops).reduce((s, v) => s + v, 0);
}

export function getPlayerTotalResources(telegramId) {
  const player = db.getPlayer(telegramId);
  if (!player?.resources) return 0;
  return Object.values(player.resources).reduce((s, v) => s + v, 0);
}

export function checkJoinRequirements(clan, telegramId, playerPower) {
  const reqs = clan.requirements || {};
  const errors = [];

  if (reqs.minPower && playerPower < reqs.minPower) {
    errors.push(`Min power: ${reqs.minPower} (yours: ${playerPower})`);
  }
  if (reqs.minTownhall) {
    const thLvl = getPlayerTownhallLevel(telegramId);
    if (thLvl < reqs.minTownhall) {
      errors.push(`Min Town Hall level: ${reqs.minTownhall} (yours: ${thLvl})`);
    }
  }
  if (reqs.minTroops) {
    const troops = getPlayerTotalTroops(telegramId);
    if (troops < reqs.minTroops) {
      errors.push(`Min troops: ${reqs.minTroops} (yours: ${troops})`);
    }
  }
  if (reqs.minResources) {
    const res = getPlayerTotalResources(telegramId);
    if (res < reqs.minResources) {
      errors.push(`Min resources: ${reqs.minResources} (yours: ${res})`);
    }
  }

  return errors;
}

export function createClan(leaderId, name) {
  const id = generateClanId();
  const inviteCode = generateInviteCode();

  const clan = {
    id,
    name: name.trim().slice(0, 30),
    avatarUrl: null,
    level: 1,
    leaderId,
    inviteCode,
    members: [{ id: leaderId, role: 'leader', joinedAt: Math.floor(Date.now() / 1000) }],
    requirements: {},
    treasury: { ...EMPTY_TREASURY },
    treasuryLog: [],
    createdAt: Math.floor(Date.now() / 1000),
  };

  db.saveClan(clan);

  const player = db.getPlayer(leaderId);
  if (player) {
    db.updatePlayer(leaderId, { clanId: id });
  }

  return clan;
}

export function getClanForPlayer(telegramId) {
  const player = db.getPlayer(telegramId);
  if (!player?.clanId) return null;
  return db.getClan(player.clanId);
}

export function getClanPublicInfo(clan) {
  if (!clan) return null;
  return {
    id: clan.id,
    name: clan.name,
    description: clan.description || '',
    avatarUrl: clan.avatarUrl,
    level: clan.level,
    memberCount: clan.members.length,
    maxMembers: getClanMaxMembers(clan.level),
    leaderId: clan.leaderId,
    inviteCode: clan.inviteCode,
    requirements: clan.requirements || {},
    treasury: clan.treasury || { ...EMPTY_TREASURY },
    createdAt: clan.createdAt,
  };
}

export function getClanMemberInfo(clan) {
  if (!clan) return [];
  return clan.members.map(m => {
    const p = db.getPlayer(m.id);
    const troops = p?.troops || {};
    const totalTroops = Object.values(troops).reduce((s, v) => s + v, 0);
    return {
      id: m.id,
      username: p?.username || '',
      displayName: p?.displayName || '',
      role: m.role,
      joinedAt: m.joinedAt,
      avatarUrl: p?.avatarUrl || null,
      lastActiveAt: p?.lastActiveAt || 0,
      totalTroops,
      battlesTotal: p?.battlesTotal || 0,
      battlesWon: p?.battlesWon || 0,
      loanDebt: getClanLoan(clan, m.id),
    };
  });
}

export function getMemberRole(clan, telegramId) {
  const m = clan.members.find(x => x.id === telegramId);
  return m?.role || null;
}

export function canManageMembers(role) {
  return role === 'leader' || role === 'r1' || role === 'r2';
}

export function canChangeSettings(role) {
  return role === 'leader' || role === 'r1';
}

export function canDistributeTreasury(role) {
  return role === 'leader' || role === 'r1' || role === 'treasurer';
}

// --- Займы из казны (казначей, 18.12.2026) ---
// clan.loans[memberId] = { gold, food, wood, ore } — сколько ещё должен вернуть.
// Возврат: при каждом сборе добычи с каждого ресурса берётся pct% (настройка
// clan_loan_repay_pct, по умолчанию 10), но не больше долга, и кладётся в казну.
export const LOAN_RESOURCES = ['gold', 'food', 'wood', 'ore'];

export function getLoanRepayPct() {
  try {
    const v = Number(db.getSetting('clan_loan_repay_pct'));
    if (Number.isFinite(v) && v > 0 && v <= 100) return v;
  } catch { /* default */ }
  return 10;
}

export function addClanLoan(clan, memberId, amounts) {
  const loans = clan.loans || {};
  const d = loans[memberId] || {};
  for (const r of LOAN_RESOURCES) {
    const v = Number(amounts?.[r]) || 0;
    if (v > 0) d[r] = +((d[r] || 0) + v).toFixed(1);
  }
  loans[memberId] = d;
  clan.loans = loans;
}

export function getClanLoan(clan, memberId) {
  const d = clan?.loans?.[memberId];
  if (!d) return null;
  const out = {};
  for (const r of LOAN_RESOURCES) if ((d[r] || 0) >= 0.1) out[r] = d[r];
  return Object.keys(out).length ? out : null;
}

export function repayClanLoan(telegramId, produced) {
  try {
    const player = db.getPlayer(telegramId);
    if (!player?.clanId) return null;
    const clan = db.getClan(player.clanId);
    const debt = clan?.loans?.[telegramId];
    if (!debt) return null;
    const pct = getLoanRepayPct() / 100;
    const res = { ...(player.resources || {}) };
    const paid = {};
    for (const r of LOAN_RESOURCES) {
      const owe = Number(debt[r]) || 0;
      const got = Number(produced?.[r]) || 0;
      if (owe <= 0 || got <= 0) continue;
      const take = +Math.min(got * pct, owe, Math.max(0, Number(res[r]) || 0)).toFixed(1);
      if (take < 0.1) continue;
      res[r] = +((res[r] || 0) - take).toFixed(1);
      debt[r] = +(owe - take).toFixed(1);
      if (debt[r] < 0.1) delete debt[r];
      paid[r] = take;
    }
    if (!Object.keys(paid).length) return null;
    db.updatePlayer(telegramId, { resources: res });
    const treasury = clan.treasury || { ...EMPTY_TREASURY };
    for (const [r, v] of Object.entries(paid)) treasury[r] = +((treasury[r] || 0) + v).toFixed(1);
    if (!Object.keys(debt).length) delete clan.loans[telegramId];
    const now = Math.floor(Date.now() / 1000);
    const log = clan.treasuryLog || [];
    const idx = log.findLastIndex(e => e.type === 'loan_repay' && e.from === telegramId && (now - e.ts) < 3600);
    if (idx !== -1) {
      const e = log[idx];
      for (const [r, v] of Object.entries(paid)) e.amounts[r] = +((e.amounts[r] || 0) + v).toFixed(1);
      e.ts = now;
      log.splice(idx, 1);
      log.push(e);
    } else {
      log.push({ type: 'loan_repay', from: telegramId, amounts: { ...paid }, ts: now });
    }
    if (log.length > 2000) log.splice(0, log.length - 2000);
    clan.treasury = treasury;
    clan.treasuryLog = log;
    db.saveClan(clan);
    return paid;
  } catch (e) {
    console.error('[clan-loan] repay failed', telegramId, e?.message);
    return null;
  }
}

export function getClanTreasury(clan) {
  return clan.treasury || { ...EMPTY_TREASURY };
}

export function addToClanTreasury(telegramId, resources, source) {
  const player = db.getPlayer(telegramId);
  if (!player?.clanId) return null;
  const clan = db.getClan(player.clanId);
  if (!clan) return null;

  const pct = CLAN_TREASURY_PCT[source] || 0;
  if (pct <= 0) return null;

  const treasuryBonusPct = (clan.research?.clan_treasury_growth || 0);
  let bonusMult = 1;
  if (treasuryBonusPct > 0) {
    const bonusValues = [10, 20, 35, 50, 75];
    bonusMult = 1 + (bonusValues[treasuryBonusPct - 1] || 0) / 100;
  }

  const treasury = clan.treasury || { ...EMPTY_TREASURY };
  let added = false;
  const contribution = {};
  for (const [r, v] of Object.entries(resources)) {
    if (v > 0 && (r in treasury)) {
      const amount = +(v * pct * bonusMult).toFixed(1);
      if (amount >= 0.1) {
        treasury[r] = +((treasury[r] || 0) + amount).toFixed(1);
        contribution[r] = amount;
        added = true;
      }
    }
  }

  if (!added) return null;

  const now = Math.floor(Date.now() / 1000);
  const log = clan.treasuryLog || [];

  if (source === 'collect') {
    const hourWindow = 3600;
    const existIdx = log.findLastIndex(e =>
      e.type === 'income' && e.source === 'collect' && e.from === telegramId && (now - e.ts) < hourWindow
    );
    if (existIdx !== -1) {
      const existing = log[existIdx];
      for (const [r, v] of Object.entries(contribution)) {
        existing.amounts[r] = +((existing.amounts[r] || 0) + v).toFixed(1);
      }
      existing.ts = now;
      log.splice(existIdx, 1);
      log.push(existing);
    } else {
      log.push({ type: 'income', source, from: telegramId, amounts: { ...contribution }, ts: now });
    }
    } else {
      log.push({ type: 'income', source, from: telegramId, amounts: { ...contribution }, ts: now });
    }

  if (log.length > 2000) log.splice(0, log.length - 2000);

  const mc = clan.memberContributions || {};
  if (!mc[telegramId]) mc[telegramId] = {};
  for (const [r, v] of Object.entries(contribution)) {
    mc[telegramId][r] = +((mc[telegramId][r] || 0) + v).toFixed(1);
  }
  clan.memberContributions = mc;

  const today = new Date().toISOString().slice(0, 10);
  const dc = clan.dailyContributions || {};
  if (!dc[telegramId]) dc[telegramId] = {};
  if (!dc[telegramId][today]) dc[telegramId][today] = {};
  for (const [r, v] of Object.entries(contribution)) {
    dc[telegramId][today][r] = +((dc[telegramId][today][r] || 0) + v).toFixed(1);
  }
  clan.dailyContributions = dc;

  clan.treasury = treasury;
  clan.treasuryLog = log;
  db.saveClan(clan);

  return contribution;
}

export function migrateMemberContributions() {
  const clans = db.getAllClans();
  let migrated = 0;
  for (const clan of clans) {
    if (clan.memberContributions) continue;
    const log = clan.treasuryLog || [];
    const mc = {};
    for (const entry of log) {
      if (entry.type !== 'income' && entry.type !== 'donate') continue;
      const mid = entry.from;
      if (!mid) continue;
      if (!mc[mid]) mc[mid] = {};
      for (const [r, v] of Object.entries(entry.amounts || {})) {
        if (v > 0) mc[mid][r] = +((mc[mid][r] || 0) + v).toFixed(1);
      }
    }
    clan.memberContributions = mc;
    db.saveClan(clan);
    migrated++;
  }
  if (migrated > 0) console.log(`[clan] Seeded memberContributions for ${migrated} clans from existing logs`);
}

export function seedDailyContributions() {
  const clans = db.getAllClans();
  let seeded = 0;
  for (const clan of clans) {
    const log = clan.treasuryLog || [];
    if (!clan.dailyContributions) {
      const dc = {};
      for (const entry of log) {
        if (entry.type !== 'income' && entry.type !== 'donate') continue;
        const mid = entry.from;
        if (!mid) continue;
        const date = new Date(entry.ts * 1000).toISOString().slice(0, 10);
        if (!dc[mid]) dc[mid] = {};
        if (!dc[mid][date]) dc[mid][date] = {};
        for (const [r, v] of Object.entries(entry.amounts || {})) {
          if (v > 0) dc[mid][date][r] = +((dc[mid][date][r] || 0) + v).toFixed(1);
        }
      }
      clan.dailyContributions = dc;
      db.saveClan(clan);
      seeded++;
    }
  }
  if (seeded > 0) console.log(`[clan] Seeded dailyContributions for ${seeded} clans`);
}

export function repairDailyContributions() {
  const clans = db.getAllClans();
  let repaired = 0;
  const OLD_RECOVERY = '2026-03-01';

  for (const clan of clans) {
    const mc = clan.memberContributions || {};
    const dc = clan.dailyContributions || {};
    let changed = false;

    for (const mid of Object.keys(mc)) {
      const total = mc[mid];
      if (!total || Object.values(total).every(v => !v || v <= 0)) continue;

      const dailyTotal = {};
      for (const [date, amounts] of Object.entries(dc[mid] || {})) {
        if (date === OLD_RECOVERY) continue;
        for (const [r, v] of Object.entries(amounts)) {
          dailyTotal[r] = (dailyTotal[r] || 0) + v;
        }
      }

      const missing = {};
      for (const [r, v] of Object.entries(total)) {
        const diff = +(v - (dailyTotal[r] || 0)).toFixed(1);
        if (diff > 1) missing[r] = diff;
      }

      if (Object.keys(missing).length === 0) {
        if (dc[mid]?.[OLD_RECOVERY]) {
          delete dc[mid][OLD_RECOVERY];
          changed = true;
        }
        continue;
      }

      if (!dc[mid]) dc[mid] = {};
      if (dc[mid][OLD_RECOVERY]) delete dc[mid][OLD_RECOVERY];

      const now = Date.now();
      const SPREAD_DAYS = 20;
      for (let i = 0; i < SPREAD_DAYS; i++) {
        const date = new Date(now - i * 86400000).toISOString().slice(0, 10);
        if (!dc[mid][date]) dc[mid][date] = {};
        for (const [r, v] of Object.entries(missing)) {
          const share = +(v / SPREAD_DAYS).toFixed(1);
          if (share >= 0.1) dc[mid][date][r] = +((dc[mid][date][r] || 0) + share).toFixed(1);
        }
      }

      changed = true;
      repaired++;
    }

    if (changed) {
      clan.dailyContributions = dc;
      db.saveClan(clan);
    }
  }
  if (repaired > 0) console.log(`[clan] Repaired dailyContributions for ${repaired} members across all clans`);
}

export function cleanupOldDailyContributions() {
  const clans = db.getAllClans();
  const cutoff = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
  for (const clan of clans) {
    const dc = clan.dailyContributions;
    if (!dc) continue;
    let cleaned = false;
    for (const mid of Object.keys(dc)) {
      for (const date of Object.keys(dc[mid])) {
        if (date < cutoff) {
          delete dc[mid][date];
          cleaned = true;
        }
      }
    }
    if (cleaned) db.saveClan(clan);
  }
}
