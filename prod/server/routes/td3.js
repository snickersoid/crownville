// «Битва за долину» — ПРОД (15.12.2026, Олег: «оставляем на прод, по месту будем дорабатывать»).
// Штурм и оборона на поле долины; укрепления, Крепость 1–5 и «Улучшения» берутся из игры.
// Бой БЕЗ потерь армии, без добычи и без рейтинга: итог только пишется в лог.
// Скин поля, замка и армии защиты — скин ЗАЩИТНИКА (Олег 15.12): берётся из витрины королевств (kingdom_views.skin).
// ATKSKIN-2012 (Олег 20.12: «нападаю — хочу видеть своих воинов, со своего скина»): армия нападающего — скин НАПАДАЮЩЕГО (atkStyle).
// Выключатель без пересборки: настройка valley_off = 1 → кнопки отвечают «режим закрыт».
import { Router } from 'express';
import db from '../db.js';
import { completeTraining, getArmyPower } from '../troops.js';
import { getResearchBonuses } from '../research.js';
import { getPlayerHeroBonuses } from '../heroes.js';
import { getClanBonuses } from '../clan-research.js';
import { getFortressData } from '../game.js';
import { ownedCitySkins } from './city-skins.js';
import { alertFor, joinAsDefender, stateFor, command, liveOff } from '../live-battle.js';

const router = Router();
const tidOf = (req) => String(req.telegramId || '');
function off() { try { const v = db.getSetting('valley_off'); return v === 1 || v === true || v === '1'; } catch { return false; } }
router.use((req, res, next) => {
  if (off()) return res.status(403).json({ error: 'td_disabled' });
  next();
});

const TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
const TRAINING = { infantry: 3000, archers: 1200, cavalry: 900, catapults: 400 };

function fortLevelOf(b) { return Math.max(0, Math.min(5, (b || []).find((x) => x.type === 'fortress')?.level || 0)); }

// Скин защитника: то, что он показывает в витрине королевств, если скин у него есть; иначе классика.
const _skin = new Map();
async function skinOf(id) {
  const c = _skin.get(id);
  if (c && Date.now() - c.at < 5 * 60 * 1000) return c.skin;
  let skin = 'classic';
  try {
    const r = await db.pool.query('SELECT skin FROM kingdom_views WHERE tid = $1', [String(id)]);
    const want = String(r.rows[0]?.skin || 'classic');
    if (want !== 'classic' && /^[a-z0-9_]{2,20}$/.test(want) && (await ownedCitySkins(id)).includes(want)) skin = want;
  } catch { /* таблицы может не быть — классика */ }
  if (_skin.size > 5000) _skin.clear();
  _skin.set(id, { skin, at: Date.now() });
  return skin;
}

function powerOf(p, id) {
  try { return Math.round(getArmyPower(p.troops || {}, getResearchBonuses(p.research), getPlayerHeroBonuses(p), getClanBonuses(id))); } catch { return 0; }
}
function sideOf(id) {
  const p = db.getOrCreatePlayer(id);
  completeTraining(p);
  const b = db.getPlayerBuildings(id) || [];
  const th = b.find((x) => x.type === 'townhall')?.level || 1;
  const fortLevel = fortLevelOf(b);
  const troops = {}; for (const t of TYPES) troops[t] = Math.max(0, Math.floor(Number(p.troops?.[t]) || 0));
  const r = p.resources || {};
  return {
    id, name: p.displayName || p.username || 'Player', troops,
    power: powerOf(p, id),
    fort: getFortressData(b) || {}, castleLevel: Math.min(10, th + fortLevel),
    store: { food: Math.floor(Number(r.food) || 0), wood: Math.floor(Number(r.wood) || 0), ore: Math.floor(Number(r.ore) || 0) },
    research: getResearchBonuses(p.research) || {},
  };
}
const hasTroops = (t) => TYPES.some((k) => Number(t[k]) > 0);
function cfgOf(mode, atk, def, enemyName, training, skin, atkSkin) {
  return {
    ok: true, test: true, training, mode, enemyName,
    atkTroops: atk.troops, defTroops: def.troops, atkPow: atk.power, defPow: def.power,
    fort: def.fort, castleLevel: def.castleLevel, style: skin, atkStyle: atkSkin || skin, store: def.store,
    atkRes: atk.research || {}, defRes: def.research || {},
  };
}

// Пул соперников: игроки с построенной Крепостью, с силой армии. Пересчёт раз в 10 минут.
let _pool = { at: 0, list: [] };
function pool() {
  if (Date.now() - _pool.at < 10 * 60 * 1000 && _pool.list.length) return _pool.list;
  let all = []; try { all = db.getAllPlayers() || []; } catch { /* */ }
  const list = [];
  for (const p of all) {
    if (!p || p.isBot || p.banned) continue;
    const id = String(p.telegramId);
    let b; try { b = db.getPlayerBuildings(id) || []; } catch { continue; }
    if (!b.some((x) => x.type === 'fortress')) continue;
    list.push({ id, power: powerOf(p, id) });
  }
  _pool = { at: Date.now(), list };
  return list;
}
const _next = new Map(); // tid -> последний выданный соперник

// Своя оборона: на мою крепость идёт учебный штурм равной силы.
router.get('/view', async (req, res) => {
  const me = tidOf(req); if (!me) return res.status(400).json({ error: 'telegram_id required' });
  const def = sideOf(me);
  const atk = { troops: { ...TRAINING }, power: Math.max(def.power, 200000) };
  if (!hasTroops(def.troops)) def.power = atk.power; // пустой гарнизон: остаются только укрепления
  res.json(cfgOf('defense', atk, def, 'Учебный штурм', true, await skinOf(me)));
});

// Штурм: соперник по силе рядом с моей (ближайшие 20, по кругу), его настоящая оборона, моя армия.
router.post('/start', async (req, res) => {
  const me = tidOf(req); if (!me) return res.status(400).json({ error: 'telegram_id required' });
  let targetId = String(req.body?.targetId || '');
  if (!targetId) {
    const myPow = powerOf(db.getOrCreatePlayer(me), me);
    const near = pool().filter((x) => x.id !== me)
      .sort((a, b) => Math.abs(a.power - myPow) - Math.abs(b.power - myPow)).slice(0, 20)
      .map((x) => x.id).sort();
    if (!near.length) return res.status(404).json({ error: 'no_targets' });
    targetId = near[(near.indexOf(_next.get(me)) + 1) % near.length];
    if (_next.size > 20000) _next.clear();
    _next.set(me, targetId);
  }
  if (targetId === me) return res.status(400).json({ error: 'bad_target' });
  const tp = db.getPlayer(targetId);
  if (!tp || tp.banned) return res.status(404).json({ error: 'target_not_found' });
  const atk = sideOf(me), def = sideOf(targetId);
  // Без потерь: слабая или пустая армия — «учебная армия» равной силы, чтобы было во что играть.
  let training = false;
  if (!hasTroops(atk.troops) || atk.power < Math.max(20000, def.power * 0.5)) { training = true; atk.troops = { ...TRAINING }; atk.power = Math.max(def.power, 200000); }
  res.json({ ...cfgOf('attack', atk, def, def.name, training, await skinOf(targetId), await skinOf(me)), targetId });
});

// Настоящий PvP в долине (Олег 15.12: «итог считает старый бой»): бой уже начат /api/battle/start,
// здесь только оформление поля — Крепость, ров, башни, «Улучшения» и скин защитника. Ничего не меняет.
router.post('/fight', async (req, res) => {
  const me = tidOf(req); if (!me) return res.status(400).json({ error: 'telegram_id required' });
  const targetId = String(req.body?.targetId || '');
  const atk = sideOf(me);
  const tp = targetId && targetId !== me ? db.getPlayer(targetId) : null;
  const def = tp && !tp.isBot ? sideOf(targetId) : null;
  const skin = def ? await skinOf(targetId) : 'classic';
  const atkSkin = await skinOf(me);
  res.json({
    ok: true, fort: def?.fort || {}, castleLevel: def?.castleLevel || 1, style: skin, atkStyle: atkSkin,
    store: def?.store || {}, atkRes: atk.research || {}, defRes: def?.research || {},
  });
});

// ── Живая оборона (17.12): тревога защитнику, вход в бой, состояние, ходы. Сам бой — server/live-battle.js ──
// Оформление поля для живого боя (синхронно — зовётся из /api/battle/start). Скин — из кэша, без ожидания базы.
export function liveSideCfg(atkId, defId, sendTroops, defTroops) {
  const atk = sideOf(atkId), def = sideOf(defId);
  const c = _skin.get(String(defId));
  const skin = c ? c.skin : 'classic';
  skinOf(String(defId)).catch(() => {});
  const ca = _skin.get(String(atkId));
  const atkSkin = ca ? ca.skin : 'classic';
  skinOf(String(atkId)).catch(() => {});
  let atkPow = 1;
  try { const p = db.getPlayer(atkId); atkPow = Math.round(getArmyPower(sendTroops || {}, getResearchBonuses(p.research), getPlayerHeroBonuses(p), getClanBonuses(atkId))); } catch { /* */ }
  let defPow = def.power;
  try { const p = db.getPlayer(defId); defPow = Math.round(getArmyPower(defTroops || p.troops || {}, getResearchBonuses(p.research), getPlayerHeroBonuses(p), getClanBonuses(defId))); } catch { /* */ }
  return {
    ok: true, real: true, fort: def.fort, castleLevel: def.castleLevel, style: skin, atkStyle: atkSkin, store: def.store,
    atkRes: atk.research || {}, defRes: def.research || {}, atkPow: Math.max(1, atkPow), defPow: Math.max(1, defPow),
  };
}
// Живые запросы — отдельный роутер /api/td3live со своим лимитом (опрос ~3 раза в секунду не должен съедать общий лимит игры).
export const liveRouter = Router();
liveRouter.get('/alert', (req, res) => {
  const me = tidOf(req); if (!me) return res.status(400).json({ error: 'telegram_id required' });
  res.json({ live: liveOff() ? null : alertFor(me) });
});
liveRouter.post('/join', (req, res) => {
  const cfg = joinAsDefender(tidOf(req), req.body?.id);
  if (!cfg) return res.status(404).json({ error: 'live_gone' });
  res.json(cfg);
});
liveRouter.get('/state', (req, res) => { res.json(stateFor(tidOf(req), req.query?.id)); });
liveRouter.post('/cmd', (req, res) => { res.json(command(tidOf(req), req.body?.id, req.body || {})); });

// Итог боя — только в лог (ничего не начисляется и не списывается).
router.post('/finish', (req, res) => {
  const b = req.body || {};
  console.log(`[td3-valley] ${tidOf(req)} mode=${String(b.mode).slice(0, 10)} win=${!!b.win} t=${Number(b.time) || 0}s gate=${Number(b.gate) || 0} forts=${Number(b.forts) || 0}`);
  res.json({ ok: true, test: true });
});

export default router;
