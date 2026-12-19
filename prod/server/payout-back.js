// Олег 12.12: паёк новичка отменён — списать то, что он успел накапать после «Нового мира».
// Списывается только паёк (ставка × время до последнего сбора); покупки, переводы, награды и флэт героев не трогаются.
// Один раз при старте сервера (settings.payoutBack1212). Было/стало — в /app/data/payout-back-1212.json.
import { getResearchBonuses } from './research.js';
import { getPlayerHeroBonuses } from './heroes.js';
import { getClanBonuses } from './clan-research.js';

const RES = ['gold', 'food', 'wood', 'ore'];
const BASE = { gold: 5, food: 20, wood: 10, ore: 10 };

export function payoutRate(player, clanBonuses) {
  const research = getResearchBonuses(player.research || {});
  const merged = { ...research };
  for (const src of [getPlayerHeroBonuses(player, research), clanBonuses]) {
    for (const [k, v] of Object.entries(src || {})) merged[k] = (merged[k] || 0) + v;
  }
  const out = {};
  for (const r of RES) {
    let mult = 1 + (merged.all_production_pct || 0) / 100;
    for (const k of [`${r}_production_pct`, `${r}_per_worker_pct`, `${r}_speed_pct`]) mult += (merged[k] || 0) / 100;
    out[r] = BASE[r] * mult;
  }
  return { rate: out, flatPerHour: Object.fromEntries(RES.map((r) => [r, (merged[`${r}_production_flat`] || 0) + (merged.all_production_flat || 0)])) };
}

// Что списать с игрока: минуты от обнуления (или регистрации после него) до последнего сбора.
export function payoutDebt(id, player, clanBonuses, now) {
  if (player.isBot === true || player.systemAccount || /^(bot|npc)_/.test(String(id))) return null;
  const wiped = Number(player.newWorldAt) || 0;
  const created = Number(player.createdAt) || 0;
  const start = Math.max(wiped, created);
  if (!wiped && created < 1797077520) return null; // не обнулялся и зарегистрирован до релиза
  const minutes = Math.max(0, (Math.min(Number(player.lastCollectedAt) || 0, now) - start) / 60);
  if (!minutes) return null;
  const { rate } = payoutRate(player, clanBonuses);
  const take = {};
  for (const r of RES) take[r] = Math.min(Math.max(0, Number(player.resources?.[r]) || 0), +(rate[r] * minutes).toFixed(1));
  return { minutes: +minutes.toFixed(1), rate, take };
}

export function payoutBack1212(db, { apply = true } = {}) {
  if (apply && db.getSetting('payoutBack1212')) return null;
  const now = Math.floor(Date.now() / 1000);
  const log = {}; const total = { gold: 0, food: 0, wood: 0, ore: 0 }; let errors = 0;
  for (const [id, p] of Object.entries(db.data.players)) {
    try {
      const d = payoutDebt(id, p, getClanBonuses(id), now);
      if (!d) continue;
      const before = { ...p.resources }; const after = { ...p.resources };
      for (const r of RES) { after[r] = +((Number(after[r]) || 0) - d.take[r]).toFixed(1); total[r] += d.take[r]; }
      log[id] = { ...d, before, after };
      if (apply) db.updatePlayer(id, { resources: after });
    } catch (e) { errors++; if (errors < 4) console.error('[payout-back]', id, e.message); }
  }
  if (apply) db.setSetting('payoutBack1212', now);
  return { players: Object.keys(log).length, total: Object.fromEntries(RES.map((r) => [r, Math.round(total[r])])), errors, log };
}
