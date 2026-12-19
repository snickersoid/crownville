// Архив старых записей историй игрока (2026-12-04, задача «раздутые JSON игроков»).
//
// Что делает: старые записи истории игрока переносит из players.data в таблицу
// player_history_archive (одна строка = одна порция записей одного игрока и одного
// вида истории), и ТОЛЬКО после успешного INSERT обрезает массив у игрока через
// обычный db.updatePlayer. Ошибка INSERT → у игрока ничего не трогаем.
//
// Какие истории архивируются (аудит 04.12):
//   • fairHistory — да. Клиент видит последние 50 записей текущего сезона ярмарки,
//     статистика getFairStats считает только записи с ts >= FAIR_REOPENS_AT; денежная
//     логика fairHistory не читает. Архивируем записи до начала сезона и всё сверх 100.
//   • walletHistory — НЕТ: по ПОЛНОЙ истории считаются чистый депозит (гейт автовыплаты
//     auto-payout.js → db.getPlayerNetDeposited), requireMinDeposit вывода, остаток
//     реферального вывода (routes/wallet.js getPlayerReferralWithdrawable), «сила от TON»
//     (game.js playerInGameTonSpent), freeMult эмиссии и др. Нужны отдельные поля-итоги.
//   • battleHistory / tournamentHistory — уже обрезаются кодом до 50 записей; вес в
//     содержимом записей, а не в их числе. Архив по количеству ничего не даст.
//
// Остановить: env HISTORY_ARCHIVE_DISABLED=1 + перезапуск контейнера. Настройка
// settings.historyArchiveEnabled=false действует, только если её поменять В ПРОЦЕССЕ
// (db.setSetting из кода) — правка строки в PG извне работающий процесс не увидит.
// Откат: строки в player_history_archive содержат записи как были (items jsonb, порядок
// сохранён) — их можно вернуть в начало массива игрока. ВНИМАНИЕ: после падения между
// INSERT и сохранением игрока в архиве возможны дубли — при возврате дедуплицировать
// по ts + содержимому.
import db from './db.js';
import { tt } from './_ticktimer.js';
import { FAIR_REOPENS_AT } from './fair.js';

const INTERVAL_MIN = Math.max(1, Number(process.env.HISTORY_ARCHIVE_INTERVAL_MIN) || 10);
const PLAYERS_PER_TICK = Math.max(1, Number(process.env.HISTORY_ARCHIVE_BATCH) || 20);
const FIRST_DELAY_MS = 5 * 60 * 1000; // не грузить базу в первые минуты после рестарта

// keep — сколько последних записей оставлять всегда;
// cutoffSec() — записи с ts строго меньше этого времени уходят в архив (даже если их < keep).
export const HISTORY_ARCHIVE_KINDS = {
  fairHistory: {
    keep: 100,
    tsField: 'ts',
    cutoffSec: () => Math.floor(FAIR_REOPENS_AT / 1000),
  },
};

const CREATE_SQL = `
CREATE TABLE IF NOT EXISTS player_history_archive (
  id BIGSERIAL PRIMARY KEY,
  player_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  items JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_player_history_archive_pk ON player_history_archive(player_id, kind);
`;

// Какие записи массива уходят в архив (порядок исходный, старые → новые).
// Массивы историй пополняются push'ем, поэтому «старые» = начало массива.
export function selectArchivable(arr, cfg) {
  if (!Array.isArray(arr) || arr.length === 0) return [];
  const keep = Math.max(0, cfg.keep | 0);
  const overflow = Math.max(0, arr.length - keep);
  const cutoff = typeof cfg.cutoffSec === 'function' ? Number(cfg.cutoffSec()) || 0 : 0;
  const tsField = cfg.tsField || 'ts';
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    const it = arr[i];
    if (i < overflow) { out.push(it); continue; }
    const ts = it && typeof it === 'object' ? Number(it[tsField]) : NaN;
    if (cutoff > 0 && Number.isFinite(ts) && ts > 0 && ts < cutoff) out.push(it);
  }
  return out;
}

// Убрать из ТЕКУЩЕГО массива ровно те записи, что ушли в архив. Сначала по ссылке
// (обычный случай: addToHistory пушит в тот же массив), остаток — по JSON-подписи.
// Записи, которых уже нет (их срезал штатный кап), просто пропускаются.
export function removeArchived(current, archived) {
  if (!Array.isArray(current)) return { kept: current, removed: 0 };
  const refs = new Set(archived);
  let kept = current.filter((x) => !refs.has(x));
  let removed = current.length - kept.length;
  if (removed < archived.length) {
    const presentRefs = new Set(current);
    const sigs = new Map();
    for (const a of archived) {
      if (presentRefs.has(a)) continue; // уже снят по ссылке
      const s = JSON.stringify(a);
      sigs.set(s, (sigs.get(s) || 0) + 1);
    }
    if (sigs.size) {
      kept = kept.filter((x) => {
        const s = JSON.stringify(x);
        const n = sigs.get(s) || 0;
        if (n > 0) { sigs.set(s, n - 1); removed++; return false; }
        return true;
      });
    }
  }
  return { kept, removed };
}

async function pgInsert(playerId, kind, items) {
  const r = await db.pool.query(
    'INSERT INTO player_history_archive(player_id, kind, items) VALUES($1, $2, $3::jsonb) RETURNING id, jsonb_array_length(items) AS n',
    [String(playerId), kind, JSON.stringify(items)],
  );
  return { id: r.rows[0]?.id, n: Number(r.rows[0]?.n) };
}

// Архивировать одну историю одного игрока. insert — внедряемый (для теста).
export async function archivePlayerHistory(playerId, kind, cfg, { insert = pgInsert, getPlayer = (id) => db.getPlayer(id), update = (id, u) => db.updatePlayer(id, u) } = {}) {
  const p = getPlayer(playerId);
  if (!p || !Array.isArray(p[kind])) return { archived: 0 };
  const toArc = tt(`historyArchive:select:${kind}`, () => selectArchivable(p[kind], cfg));
  if (!toArc.length) return { archived: 0 };
  let res;
  try {
    res = await insert(playerId, kind, toArc);
  } catch (e) {
    console.error(`[history-archive] insert failed ${playerId}/${kind}: ${e.message} — игрок не тронут`);
    return { archived: 0, error: e.message };
  }
  if (!res || res.n !== toArc.length) {
    // Сверка не сошлась — не обрезаем (лучше дубль в архиве, чем потеря).
    console.error(`[history-archive] verify mismatch ${playerId}/${kind}: sent ${toArc.length}, stored ${res && res.n} — игрок не тронут`);
    return { archived: 0, error: 'verify_mismatch' };
  }
  // После await игрок мог измениться — работаем с актуальным массивом.
  const p2 = getPlayer(playerId);
  if (!p2 || !Array.isArray(p2[kind])) return { archived: 0, rowId: res.id };
  const { kept, removed } = tt(`historyArchive:trim:${kind}`, () => removeArchived(p2[kind], toArc));
  if (removed > 0) update(playerId, { [kind]: kept });
  return { archived: toArc.length, removed, rowId: res.id };
}

let _ready = false;
let _running = false;

export function historyArchiveEnabled() {
  if (process.env.HISTORY_ARCHIVE_DISABLED === '1') return false;
  return db.getSetting('historyArchiveEnabled') !== false; // null (не задано) = включено
}

// Кандидаты: игроки, у которых есть что архивировать; крупные — первыми.
// Вес оцениваем дёшево (без JSON.stringify): число записей + число призов в них.
function pickCandidates(limit) {
  const list = [];
  const players = db.data && db.data.players ? db.data.players : {};
  for (const [id, p] of Object.entries(players)) {
    if (!p) continue;
    for (const [kind, cfg] of Object.entries(HISTORY_ARCHIVE_KINDS)) {
      const arr = p[kind];
      if (!Array.isArray(arr) || !arr.length) continue;
      const first = arr[0];
      const cutoff = cfg.cutoffSec ? cfg.cutoffSec() : 0;
      const firstTs = first && typeof first === 'object' ? Number(first[cfg.tsField || 'ts']) : NaN;
      const hasOld = cutoff > 0 && Number.isFinite(firstTs) && firstTs > 0 && firstTs < cutoff;
      if (arr.length <= cfg.keep && !hasOld) continue;
      let w = 0;
      for (const it of arr) w += 1 + (it && Array.isArray(it.prizes) ? it.prizes.length : 0);
      list.push({ id, kind, w });
    }
  }
  list.sort((a, b) => b.w - a.w);
  return list.slice(0, limit);
}

export async function historyArchiveTick() {
  if (!_ready || _running || !historyArchiveEnabled()) return;
  _running = true;
  let players = 0, items = 0, errors = 0;
  try {
    const cands = tt('historyArchive:scan', () => pickCandidates(PLAYERS_PER_TICK));
    for (const c of cands) {
      if (!historyArchiveEnabled()) break; // выключили посреди тика
      const r = await archivePlayerHistory(c.id, c.kind, HISTORY_ARCHIVE_KINDS[c.kind]);
      if (r.error) errors++;
      else if (r.archived) { players++; items += r.archived; }
      await new Promise((res) => setImmediate(res)); // отдать цикл событий между игроками
    }
    if (players || errors) console.log(`[history-archive] tick: игроков ${players}, записей в архив ${items}, ошибок ${errors}`);
  } catch (e) {
    console.error('[history-archive] tick error:', e.message);
  } finally {
    _running = false;
  }
}

export async function startHistoryArchiver() {
  if (!db.pool) { console.log('[history-archive] нет pool — архив выключен'); return; }
  try {
    await db.pool.query(CREATE_SQL);
    _ready = true;
  } catch (e) {
    console.error('[history-archive] create table failed, архив выключен:', e.message);
    return;
  }
  console.log(`[history-archive] готов: каждые ${INTERVAL_MIN} мин по ${PLAYERS_PER_TICK} игроков, ${historyArchiveEnabled() ? 'включён' : 'ВЫКЛЮЧЕН'}`);
  setTimeout(() => { historyArchiveTick().catch(() => {}); }, FIRST_DELAY_MS).unref?.();
  setInterval(() => { historyArchiveTick().catch(() => {}); }, INTERVAL_MIN * 60 * 1000).unref?.();
}
