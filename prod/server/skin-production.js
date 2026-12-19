// Бонус скинов города к добыче (Олег 13.12.2026): готика/киберпанк/зона +5%, атлантида +10%, берег +12%, стамбул +15%
// ко всей добыче (золото, еда, дерево, руда). Считаются ТОЛЬКО скины с заминченной NFT на кошельке игрока; проценты СКЛАДЫВАЮТСЯ
// (надевать не нужно); все шесть = +52%. Ледяное царство и классика бонуса не дают.
//
// Считается отдельным множителем, а НЕ внутри all_production_pct: процент остаётся честным
// при любых правках множителей героев/исследований.
//
// Владение - та же проверка, что у витрины скинов (учитывает NFT: продал или выставил на продажу - бонус пропал).
// Защита от «одолжил NFT перед сбором»: за окно добычи берётся меньший процент из «был при прошлом сборе» и «есть сейчас».
// Выключить: env SKIN_PRODUCTION=0.
export const SKIN_PROD_PCT = { goth: 5, cyber: 5, zone: 5, atlantis: 10, coast: 12, istanbul: 15 };
const enabled = () => process.env.SKIN_PRODUCTION !== '0';

export function skinPctOf(owned) {
  return [...new Set(owned || [])].reduce((s, id) => s + (Object.hasOwn(SKIN_PROD_PCT, id) ? SKIN_PROD_PCT[id] : 0), 0);
}

const TTL_MS = 60000;
const cache = new Map(); // tid -> { at, pct (последний удачный ответ), inflight }

async function loadOwned(tid) {
  const r = await (await import('./skin-earned.js')).earnedSkinState(tid); // тестовым аккаунтам - только полученные
  // сервис NFT не ответил: владение неизвестно, остаёмся на прежнем проценте
  if (r && r.unknown) throw new Error('nft_follow_unknown');
  // Олег 13.12: бонус только за скины с NFT - скин есть у игрока И его NFT лежит на привязанном кошельке (не выставлена на продажу)
  const holds = new Set((r && r.holds) || []);
  return ((r && r.owned) || []).filter((id) => holds.has(id));
}

// Обновить владение перед расчётом (зовётся из middleware). Ошибка не роняет запрос.
export async function refreshSkinProduction(tid, load = loadOwned) {
  tid = String(tid || '');
  if (!enabled() || !/^\d{1,20}$/.test(tid)) return;
  const c = cache.get(tid) || { at: 0, pct: null, inflight: null };
  cache.set(tid, c);
  if (Date.now() - c.at < TTL_MS) return;
  if (!c.inflight) {
    c.inflight = (async () => {
      try { c.pct = skinPctOf(await load(tid)); c.at = Date.now(); }
      catch (e) { c.at = Date.now() - TTL_MS + 10000; console.warn('[skin-production]', tid, e && e.message); }
      finally { c.inflight = null; }
    })();
  }
  await c.inflight;
}

// Процент для текущего окна добычи. player.skinProd = { pct: процент при прошлом расчёте, win: lastCollectedAt окна, winPct }.
export function skinProductionPct(player, save) {
  if (!enabled() || !player) return 0;
  const s = player.skinProd || { pct: 0, win: null, winPct: 0 };
  const known = cache.get(String(player.telegramId || player.id || ''))?.pct;
  const cur = known ?? s.pct;
  const win = Number(player.lastCollectedAt) || 0;
  const winPct = s.win === win ? s.winPct : s.pct;
  const next = { pct: cur, win, winPct };
  const changed = s.pct !== cur;
  if (changed || s.win !== win) player.skinProd = next;
  if (changed && save) save(next);
  return Math.min(winPct, cur);
}
