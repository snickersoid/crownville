// «Рубеж» (rubezh): отдельный квест-режим Кроунвиля 1.0. Экономику решает только сервер.
// Подключение: app.use('/api/rubezh', telegramAuth, apiLimiter, rubezhRoutes)  (server/index.js, рядом с td3).
//
// Деньги и яйца игрока лежат в памяти процесса (db.updatePlayer), прогресс режима - в таблицах rubezh_*.
// Чтобы они не разошлись: 1) все запросы игрока идут по одному (withLock); 2) каждое списание/начисление кладёт
// в ТОМ ЖЕ updatePlayer свою метку в player.rubezhOps, поэтому после сбоя видно, прошло оно или нет (settle);
// 3) между повторным чтением игрока и updatePlayer нет ни одного await.
//
// Режим ЗАКРЫТ, пока его явно не открыли в server/data/rubezh.json: rubezh_allow_ids=[...] - открыт перечисленным, rubezh_open=1 - всем,
// rubezh_off=1 - закрыт всем (главнее остальных). Нет файла - только тестерам из settings; файл испорчен - закрыт всем.
// rubezh_test_free=1 - ТОЛЬКО там, где нет faucets.js (стейдж): тестерам из rubezh_allow_ids всё бесплатно, открыты все вечера, попытки не кончаются.
//   Баланс игрока при этом не меняется: показывается полный кошелёк, списания нет, возвращать нечего.
// rubezh_relics=1 - Реликты работают в бою (нет ключа - выключены для всех, кроме тестеров стейджа).
// rubezh_stage_open=1 - открыть золото там, где НЕТ faucets.js (стейдж). На проде золото - ключ rubezh в faucets.json.
import { createHash, randomInt } from 'node:crypto';
import fs from 'node:fs';
import * as C from '../rubezh-core.js';

// Настройки: сначала server/data/rubezh.json (перечитывается раз в 5 с, как faucets.json), потом settings из памяти игры.
// Правка таблицы settings напрямую в базе до перезапуска не видна, поэтому выключать режим - через файл.
const CONF = new URL('../data/rubezh.json', import.meta.url);
// rubezh_open берётся ТОЛЬКО из файла: пропал файл - режим снова закрыт для всех, кроме тестеров.
export function confReader(file, now = Date.now) {
  let conf = {}; let at = -Infinity; let state = '';             // state: ok | none | bad
  const read = () => {
    let next = 'ok'; let why = '';
    try {
      const c = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Error('нужен объект {...}');
      conf = c;
    } catch (e) { conf = {}; next = e.code === 'ENOENT' ? 'none' : 'bad'; why = e.message; }
    if (next === 'bad' && state !== 'bad') console.error('[rubezh] rubezh.json не читается, режим закрыт всем:', why);
    state = next;
  };
  return (db, key) => {
    if (now() - at > 5000) { at = now(); read(); }
    if (state === 'bad') return key === 'rubezh_off' ? 1 : null;
    if (Object.hasOwn(conf, key)) return conf[key];
    return key === 'rubezh_open' ? null : db.getSetting(key);
  };
}
const settingOf = confReader(CONF);
// Для featureFlags в routes/game.js: показывать ли игроку кнопку.
export const rubezhAllowed = (db, tid) => C.allowedBy((k) => settingOf(db, k), tid);

export const SQL = {
  create: `
CREATE TABLE IF NOT EXISTS rubezh_players (tid text PRIMARY KEY, data jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS rubezh_runs (
  id text PRIMARY KEY, tid text NOT NULL, status text NOT NULL, setup jsonb NOT NULL, cost jsonb NOT NULL, sim text,
  result jsonb, reward jsonb, started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz);
CREATE INDEX IF NOT EXISTS rubezh_runs_open ON rubezh_runs (tid) WHERE status IN ('new','active','paying','refund');
CREATE INDEX IF NOT EXISTS rubezh_players_score ON rubezh_players (((data->>'score')::bigint) DESC);
CREATE TABLE IF NOT EXISTS rubezh_days (day text PRIMARY KEY, gold bigint NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS rubezh_relic_day (day text NOT NULL, slug text NOT NULL, tid text NOT NULL, PRIMARY KEY (day, slug));`,
  getPlayer: 'SELECT data FROM rubezh_players WHERE tid = $1',
  savePlayer: 'INSERT INTO rubezh_players (tid, data) VALUES ($1, $2) ON CONFLICT (tid) DO UPDATE SET data = EXCLUDED.data',
  getRun: 'SELECT * FROM rubezh_runs WHERE id = $1',
  openRuns: "SELECT * FROM rubezh_runs WHERE tid = $1 AND status IN ('new','active','paying','refund')",
  addRun: 'INSERT INTO rubezh_runs (id, tid, status, setup, cost, sim, started_at) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO NOTHING RETURNING id',
  setStatus: 'UPDATE rubezh_runs SET status = $3 WHERE id = $1 AND status = $2 RETURNING id',
  refundAt: "UPDATE rubezh_runs SET finished_at = $2 WHERE id = $1 AND status = 'refund' AND finished_at IS NULL RETURNING id",   // возврат начат: попытка вернулась
  refundAgain: "UPDATE rubezh_runs SET finished_at = $2 WHERE id = $1 AND status = 'refund'",
  finishRun: "UPDATE rubezh_runs SET status = $2, result = $3, reward = $4, finished_at = $5 WHERE id = $1 AND status = 'active' RETURNING id",
  noteErr: "UPDATE rubezh_runs SET result = $2 WHERE id = $1 AND status = 'active'",   // бой не пересчитался по вине сервера
  addDay: 'INSERT INTO rubezh_days (day, gold) VALUES ($1, 0) ON CONFLICT (day) DO NOTHING',
  // выдать не больше остатка суточного потолка; вернуть, сколько досталось
  takeDay: `WITH o AS (SELECT day, gold FROM rubezh_days WHERE day = $1 FOR UPDATE)
    UPDATE rubezh_days d SET gold = o.gold + GREATEST(0, LEAST($2::bigint, $3::bigint - o.gold)) FROM o WHERE d.day = o.day RETURNING (d.gold - o.gold)::int AS got`,
  // один Реликт (slug) помогает за сутки МСК одному игроку: кто первым занял строку, тот и владеет
  takeRelic: 'INSERT INTO rubezh_relic_day (day, slug, tid) VALUES ($1, $2, $3) ON CONFLICT (day, slug) DO NOTHING',
  relicDay: 'SELECT slug, tid FROM rubezh_relic_day WHERE day = $1 AND slug = ANY($2::text[])',
  top: "SELECT tid, (data->>'score')::bigint AS score, data->'marks' AS marks FROM rubezh_players WHERE (data->>'score')::bigint > 0 ORDER BY (data->>'score')::bigint DESC, tid LIMIT 60", // с запасом: часть строк скроется
  rank: "SELECT count(*)::int AS n FROM rubezh_players WHERE (data->>'score')::bigint > $1",
};

const bad = (status, error, extra) => ({ status, body: { ok: false, error, ...extra } });
const good = (body) => ({ status: 200, body: { ok: true, ...body } });
const RES = ['gold', 'food', 'wood', 'ore'];

export function createRubezh(d) {
  // d: { db, sim, now(), seed(), credit(o), debit(o), minted(gold), faucetOpen(), goldPerDay(tid, player), skins(tid), isDemo(player),
  //      relic(tid, player) -> null | {owns, kind, slugs, url}, winterNeed(tid, player) -> яйца, testFree(tid) }  (последние три необязательны)
  const { db } = d;
  let ready = null;
  const ensure = () => (ready ||= db.pool.query(SQL.create).catch((e) => { ready = null; throw e; }));
  const q = (sql, args) => db.pool.query(sql, args);
  async function tx(fn) {
    const c = await db.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await fn((sql, args) => c.query(sql, args));
      await c.query('COMMIT');
      return r;
    } catch (e) { try { await c.query('ROLLBACK'); } catch { /* соединение уже мертво */ } throw e; } finally { c.release(); }
  }

  // Запросы одного игрока - строго по очереди.
  const chain = new Map();
  function withLock(tid, fn) {
    const p = (chain.get(tid) || Promise.resolve()).catch(() => {}).then(fn);
    chain.set(tid, p);
    const drop = () => { if (chain.get(tid) === p) chain.delete(tid); };
    p.then(drop, drop);
    return p;
  }

  const TEST_N = 999999;
  const testing = (tid) => !!(d.testFree && d.testFree(tid));
  const allowed = (tid) => C.allowedBy((k) => settingOf(db, k), tid);

  // ── баланс игрока: всё синхронно, с меткой ──
  const opId = (...a) => createHash('sha1').update(a.join('|')).digest('hex').slice(0, 14);
  const opDone = (tid, op) => (db.getPlayer(tid)?.rubezhOps || []).includes(op);
  // sign -1 списать (вернёт код ошибки, если не хватает), +1 начислить. extra - что ещё записать тем же обновлением.
  // op = null: метку несёт сам extra (прокачка: rubezhUp, обед: rubezhFed, у обоих ключ нажатия в rubezhKeys). В rubezhOps лежат только метки боёв, их вытеснить нечем:
  // между двумя settle их прибавляется не больше одной-двух.
  function move(tid, op, sign, sum, source, extra) {
    const p = db.getPlayer(tid);
    if (!p) return 'no_player';
    const ops = p.rubezhOps || [];
    if (op && ops.includes(op)) return null;                     // уже проведено
    const res = { ...(p.resources || {}) }; const eggs = Math.floor(Number(p.basiliskEggs) || 0); let touched = false;
    for (const k of RES) {
      const n = Number(sum[k]) || 0; if (!(n > 0)) continue;
      const have = Number(res[k]) || 0;
      if (sign < 0 && have < n) return 'not_enough_' + k;
      res[k] = +(have + sign * n).toFixed(1); touched = true;
    }
    const e = Math.floor(Number(sum.eggs) || 0);
    if (sign < 0 && e > eggs) return 'not_enough_eggs';
    db.updatePlayer(tid, { ...(op ? { rubezhOps: [...ops, op].slice(-40) } : null), ...extra, ...(touched ? { resources: res, _noLootSkim: true } : null), ...(e > 0 ? { basiliskEggs: eggs + sign * e } : null) });
    if (sign < 0 && [...RES, 'eggs'].some((k) => sum[k] > 0)) d.credit({ ...sum, source });                  // траты уходят в казну, как все траты игры (яйца тоже)
    return null;
  }

  // Игра пишет игрока в базу в фоне. Прежде чем закрепить у себя купленное, ждём, что списание с меткой уже лежит в базе: упадёт процесс - не останется ни товара без оплаты, ни оплаты без товара.
  const sure = (tid) => (d.flushed ? d.flushed(tid) : null);

  // ── прогресс ──
  async function loadBack(tid, query = q) {
    const row = (await query(SQL.getPlayer, [tid])).rows[0];
    const data = C.rollDay(C.normData(row && row.data), C.mskDay(d.now()));
    const back = C.restorePaid(data, db.getPlayer(tid)); if (back.length) await sure(tid);
    return { data, back };   // back - оплаченное, но не записанное: уровни и обеды ('fed')
  }
  const load = async (tid, query) => (await loadBack(tid, query)).data;
  const save = (query, tid, data) => query(SQL.savePlayer, [tid, JSON.stringify({ ...data, score: C.totalScore(data) })]);

  // Нажатие уже оплачено: ключ записан в прогрессе или вместе с деньгами (база могла упасть сразу после оплаты).
  const keyDone = (tid, data, key) => data.keys.includes(key) || C.paidKeys(db.getPlayer(tid)).includes(key);
  const keysWith = (tid, key) => [...C.paidKeys(db.getPlayer(tid)).filter((k) => k !== key), key].slice(-10);
  const addKey = (data, key) => { if (!data.keys.includes(key)) data.keys = [...data.keys, key].slice(-40); };

  // Довести до конца то, что оборвал сбой или перезапуск. Зовётся под замком игрока.
  // -> {active: идущий бой, который ещё можно доиграть, refunded: 'update' | 'error' | null}
  async function settle(tid) {
    const out = { active: null, refunded: null }; const cur = d.sim.version();
    const rows = (await q(SQL.openRuns, [tid])).rows;
    for (const r of rows) {
      if (r.status === 'new') {
        if (opDone(tid, opId('s', r.id))) { await sure(tid); await q(SQL.setStatus, [r.id, 'new', 'active']); r.status = 'active'; }
        else await voidRun(tid, r, 'new');                       // деньги не списаны: боя нет, попытку вернуть
      } else if (r.status === 'refund') await payBack(tid, r);
      else if (r.status === 'paying') {
        const op = opId('f', r.id);
        if (!opDone(tid, op)) { if (!credit(tid, r.id, r.reward)) continue; }
        // «выдано» ставим через минуту: к этому времени баланс с меткой точно записан в базу
        else if (d.now() - new Date(r.finished_at).getTime() > 60000) { await sure(tid); await q(SQL.setStatus, [r.id, 'paying', 'done']); }
      }
      if (r.status !== 'active') continue;
      if (cur && r.sim !== cur.hash) {                           // правила боя сменились: доиграть нельзя, вернуть всё, даже если срок уже вышел
        await q(SQL.setStatus, [r.id, 'active', 'refund']); await payBack(tid, r); out.refunded = 'update';
      } else if (d.now() - new Date(r.started_at).getTime() > C.RUN_TTL_MS) {
        if (await failRefund(tid, r)) out.refunded = 'error'; else await expire(tid, r);
      } else out.active = r;
    }
    return out;
  }
  // Срок вышел: боя больше нет, но плата за него уже вложена (вызов растит Василиска, платная попытка идёт в окупаемость).
  const expire = (tid, r) => tx(async (tq) => {
    if (!(await tq(SQL.setStatus, [r.id, 'active', 'expired'])).rows.length) return;
    const data = await load(tid, tq); C.closeRun(data, r.cost); await save(tq, tid, data);
  });
  // Бой не засчитан из-за ошибки сервера (sim, timeout, no_sim): вернуть плату и попытку, но не чаще раза в сутки.
  async function failRefund(tid, r) {
    if (!(r.result && r.result.err)) return false;
    const ok = await tx(async (tq) => {
      const data = await load(tid, tq);
      if (data.day.refund || !(await tq(SQL.setStatus, [r.id, 'active', 'refund'])).rows.length) return false;
      data.day.refund = 1; await save(tq, tid, data);
      return true;
    });
    if (ok) await payBack(tid, r);
    return ok;
  }
  function credit(tid, id, reward) {
    const gold = Math.floor(Number(reward && reward.gold) || 0);
    if (!(gold > 0)) return true;
    const err = move(tid, opId('f', id), 1, { gold });
    if (err) { console.error('[rubezh] начисление', id, err); return false; }
    d.minted(gold);
    return true;
  }
  // Вернуть попытку и бесплатный вызов недели, если запрос sql действительно сменил состояние боя.
  const tryBack = (tid, r, sql, args) => tx(async (tq) => {
    if (!(await tq(sql, args)).rows.length) return;
    const data = await load(tid, tq);
    if (r.cost.freeCall && data.bas.free === r.cost.week) data.bas.free = '';
    await save(tq, tid, C.giveAttemptBack(data, r.cost.kind, r.cost.day));
  });
  const voidRun = (tid, r, from) => tryBack(tid, r, SQL.setStatus, [r.id, from, 'void']);
  // Списана ли плата за бой на самом деле: метка 's' лежит в том же обновлении игрока, что и списание. Нет её - процесс упал раньше, чем баланс попал в базу,
  // возвращать нечего. Полный список (40 меток) мог её вытеснить: тогда верим записи боя.
  const wasPaid = (tid, r) => (r.cost.gold > 0 || r.cost.eggs > 0) && (opDone(tid, opId('s', r.id)) || (db.getPlayer(tid)?.rubezhOps || []).length >= 40);
  // Бой нельзя пересчитать не по вине игрока (игру обновили, сервер ошибся): вернуть золото, яйца и попытку.
  // Попытка возвращается сразу. Деньги - с меткой 'r', а бой остаётся в 'refund' ещё минуту, как 'paying': если процесс упадёт до записи баланса, возврат повторится.
  async function payBack(tid, r) {
    const now = d.now(); let at = r.finished_at ? new Date(r.finished_at).getTime() : 0;
    if (!at) { await tryBack(tid, r, SQL.refundAt, [r.id, new Date(now)]); at = now; }
    const op = opId('r', r.id); const back = { gold: r.cost.gold || 0, eggs: r.cost.eggs || 0 };
    if (opDone(tid, op)) { if (now - at <= 60000) return; await sure(tid); }
    else if (wasPaid(tid, r)) {
      if (at < now) await q(SQL.refundAgain, [r.id, new Date(now)]);
      if (!opDone(tid, op) && !move(tid, op, 1, back)) d.debit && d.debit({ ...back, source: 'rubezh_refund' });
      return;
    }
    await q(SQL.setStatus, [r.id, 'refund', 'void']);
  }

  // ── таблица лидеров, кэш полминуты ──
  // Заблокированные, служебные и удалённые игроки не видны, как в kingdom.js.
  const visible = (p) => !!p && !p.banned && !p.isBot && !p.systemAccount && !d.isDemo(p);
  let topCache = { at: 0, list: [], hidden: [] };
  async function top() {
    if (d.now() - topCache.at > 30000) {
      const list = []; const hidden = [];
      for (const r of (await q(SQL.top)).rows) { const p = db.getPlayer(r.tid); if (visible(p)) list.push({ name: C.maskName(p), score: Number(r.score), relic: C.lastMark(r.marks) }); else hidden.push(Number(r.score)); }
      topCache = { at: d.now(), list: list.slice(0, 20), hidden };
    }
    return topCache;
  }
  async function rankOf(score, hidden) {                         // скрытые среди первых 60 места не занимают
    if (!(score > 0)) return null;
    return Math.max(0, (await q(SQL.rank, [score])).rows[0].n - hidden.filter((s) => s > score).length) + 1;
  }

  // Скины: надетый и подтверждённые NFT. Сервис не ответил - последний достоверный ответ, ничего не отнимаем и не даём.
  async function skinsOf(tid, data) {
    const s = await Promise.resolve(d.skins(tid)).catch(() => null) || {};
    if (Array.isArray(s.held)) data.nft = s.held.filter((x) => C.NFT_BONUS[x]);
    return { skin: C.SKINS.includes(s.worn) ? s.worn : 'classic', held: data.nft };
  }
  const resOf = (tid, p) => { const o = {}; for (const k of RES) o[k] = testing(tid) ? TEST_N : Math.floor(Number(p.resources?.[k]) || 0); return o; };
  const eggsOf = (tid, p) => (testing(tid) ? TEST_N : Math.floor(Number(p.basiliskEggs) || 0));
  const sparksOf = (tid, data) => (testing(tid) ? TEST_N : data.sparks);
  const nightMax = (tid, data) => (testing(tid) ? C.NIGHTS : C.nightOpen(data));
  const cosm = (tid, data) => { const l = C.lookOf(data, testing(tid)); return { owned: l.owned, worn: l.worn, prices: C.COSMETICS }; };
  const cityFor = (tid, p) => C.cityOf(db.getPlayerBuildings(tid), p.heroes);

  // ── гнездо и памятная вещь ──
  const nestOf = async (tid, data) => {
    const need = d.winterNeed ? Math.max(0, Math.floor(Number(await Promise.resolve().then(() => d.winterNeed(tid, db.getPlayer(tid))).catch(() => 0)) || 0)) : 0;
    const basilisk = C.basiliskView(data, { test: testing(tid), week: C.weekId(d.now()), need });
    return { basilisk, basiliskCost: basilisk.cost };
  };
  const relicsOn = () => C.isOn(settingOf(db, 'rubezh_relics'));
  // Реликт игрока: on - сработает, busy - сегодня уже помог другому, off - есть, но не надет, в залоге или на продаже, none - нет.
  // slugs - какие можно занять на сегодня, свой уже занятый первым.
  async function relicOf(tid, p, data) {
    if (testing(tid)) return { state: data.test.relic ? 'on' : 'none', kind: data.test.relic, url: null, slugs: [] };
    const none = { state: 'none', kind: '', url: null, slugs: [] };
    const r = relicsOn() && d.relic ? await Promise.resolve().then(() => d.relic(tid, p)).catch(() => null) : null;
    if (!r || !r.owns) return none;
    const url = typeof r.url === 'string' ? r.url : null; const all = (Array.isArray(r.slugs) ? r.slugs : []).filter((x) => typeof x === 'string' && x);
    if (!C.RELICS.includes(r.kind) || !all.length) return { ...none, state: 'off', url };
    const taken = new Map((await q(SQL.relicDay, [data.day.d, all])).rows.map((x) => [x.slug, x.tid]));
    const slugs = [...all.filter((x) => taken.get(x) === tid), ...all.filter((x) => !taken.has(x))];
    return { state: slugs.length ? 'on' : 'busy', kind: r.kind, url, slugs };
  }
  // Одна вещь в бою: Реликт или скин. busy - Реликт только что занял другой игрок (узнали уже в транзакции).
  async function keepOf(tid, p, data, sk, busy) {
    const r = await relicOf(tid, p, data); if (busy) { r.state = 'busy'; r.slugs = []; }
    const keepsake = C.keepsakeOf({ relic: r.state === 'on' ? r.kind : '', skin: sk.skin, held: sk.held });
    return { slugs: r.slugs, out: { keepsake, relic: { state: r.state, kind: r.kind, url: r.url }, bonus: keepsake.bonus } };
  }
  const testInfo = (tid) => (testing(tid) ? { test: { ages: C.BAS_AGES.map((_, i) => i + 1), relics: ['', ...C.RELICS] } } : null);
  const thOf = (tid, p) => cityFor(tid, p).townhall;
  const upOf = (tid, data) => C.upOf(data, testing(tid));
  const planOf = (tid, p, data) => C.planView(data, cityFor(tid, p), upOf(tid, data));   // прокачка игрока и трудность вечеров
  const pricesOf = (tid, p, data) => C.upgradePrices(upOf(tid, data), thOf(tid, p));

  async function view(tid, p) {
    const st = await settle(tid);
    const { data, back } = await loadBack(tid);
    if (back.length) await save(q, tid, data);
    const D = d.goldPerDay(tid, p);
    const sk = await skinsOf(tid, data);
    const nest = await nestOf(tid, data); const keep = await keepOf(tid, p, data, sk);
    const score = C.totalScore(data); const best = await top();
    const fresh = db.getPlayer(tid) || p; const a = st.active;
    return good({
      // оплаченный бой, который ещё можно доиграть (тот же setup с начала) в ближайшие leftMs
      active: a ? { runId: a.id, setup: a.setup, startedAt: new Date(a.started_at).getTime(), leftMs: C.RUN_TTL_MS - (d.now() - new Date(a.started_at).getTime()) } : null,
      ...(st.refunded ? { refunded: st.refunded } : null),
      enabled: true, v: d.sim.version()?.v ?? null, sim: d.sim.version()?.hash ?? null,
      season: { on: C.seasonOn(d.now()), ...C.SEASON }, loc: C.LOC,
      night: { max: nightMax(tid, data), best: data.best }, keeper: C.isKeeper(data),
      attempts: C.attemptsView(data, D), city: cityFor(tid, p), plan: planOf(tid, p, data), rules: C.rulesView(D),
      eggs: eggsOf(tid, fresh), ...nest, ...keep.out, grit: data.grit, gold: C.goldView(data), ...testInfo(tid),
      upgrades: upOf(tid, data), prices: pricesOf(tid, p, data), resources: resOf(tid, fresh),
      sparks: sparksOf(tid, data), cosmetics: cosm(tid, data), skin: sk.skin,
      today: { gold: data.day.gold, goldCap: C.dayCap(D) }, faucet: d.faucetOpen(),
      top: best.list, me: { rank: await rankOf(score, best.hidden), score },
    });
  }

  async function start(tid, p, b) {
    if (!C.okKey(b.key)) return bad(400, 'bad_key');
    const sim = d.sim.version();
    if (!sim) return bad(503, 'no_sim');
    if (b.v !== sim.v || b.sim !== sim.hash) return bad(409, 'old_client');   // отпечаток правил обязателен
    const { night } = b;
    if (!Number.isInteger(night) || night < 1 || night > C.NIGHTS) return bad(400, 'bad_night');
    const basilisk = b.basilisk === true;
    const id = `${tid}:${b.key}`;
    const st = await settle(tid);
    const prev = (await q(SQL.getRun, [id])).rows[0];
    if (prev) return prev.status === 'active' ? good({ runId: id, setup: prev.setup, leftMs: C.RUN_TTL_MS - (d.now() - new Date(prev.started_at).getTime()), dup: true }) : bad(409, 'dup_key');
    if (st.active) await failRefund(tid, st.active);              // прежний бой сервер не смог засчитать: сначала вернуть плату
    const data = await load(tid);
    if (night > nightMax(tid, data)) return bad(409, 'night_locked');
    // Возраст, цену и вещь решает только сервер. Клиент присылает то, что показал игроку: не совпало - ничего не списано, игрок смотрит и жмёт снова.
    const test = testing(tid); const nest = await nestOf(tid, data); const bas = nest.basilisk;
    if (basilisk && !bas.hatched) return bad(409, 'not_hatched', { basilisk: bas });
    if (basilisk && b.basPrice !== bas.cost) return bad(409, 'price_changed', { need: bas.cost, ...nest });
    const sk = await skinsOf(tid, data); const keep = await keepOf(tid, p, data, sk);
    if (b.keepsake !== keep.out.keepsake.tag) return bad(409, keep.out.relic.state === 'busy' && String(b.keepsake).startsWith('relic:') ? 'relic_busy' : 'keepsake_changed', keep.out);
    // Цена попытки: 0 - была бесплатной. Попытки кончились, добыча выросла, полночь прошла - игрок сначала видит новую цену.
    const D = d.goldPerDay(tid, p); const attempts = C.attemptsView(data, D);
    if (!test && attempts.nextPrice !== null && b.attPrice !== attempts.nextPrice) return bad(409, 'price_changed', { need: attempts.nextPrice, attempts, ...nest });
    const a = test ? { kind: 'test', gold: 0 } : C.takeAttempt(data, D);
    if (a.error) return bad(409, a.error);
    const cost = { kind: a.kind, gold: a.gold, eggs: basilisk && !test ? bas.cost : 0, day: data.day.d,
      age: basilisk ? bas.age : 0, grow: !basilisk ? 0 : test ? bas.call : bas.cost, freeCall: basilisk && bas.free, week: C.weekId(d.now()) };
    const have = db.getPlayer(tid);
    if ((Number(have?.resources?.gold) || 0) < cost.gold) return bad(409, 'not_enough_gold', { need: cost.gold });
    if (Math.floor(Number(have?.basiliskEggs) || 0) < cost.eggs) return bad(409, 'not_enough_eggs', { need: cost.eggs });
    const setup = C.makeSetup({ v: sim.v, seed: d.seed(), night, data, up: upOf(tid, data), city: cityFor(tid, p), age: cost.age, keep: keep.out.keepsake, season: C.seasonOn(d.now()) });
    const run = { id, cost };
    // строка боя, занятая попытка и Реликт дня - одной транзакцией; прежний незаконченный бой закрывается
    const BUSY = {};
    try {
      await tx(async (tq) => {
        for (const r of (await tq(SQL.openRuns, [tid])).rows) if (r.status === 'active' && (await tq(SQL.setStatus, [r.id, 'active', 'dropped'])).rows.length) C.closeRun(data, r.cost);
        if (setup.loadout.relic && !test) {
          let mine = false;
          for (const slug of keep.slugs) {
            await tq(SQL.takeRelic, [data.day.d, slug, tid]);
            if ((await tq(SQL.relicDay, [data.day.d, [slug]])).rows[0]?.tid === tid) { mine = true; break; }
          }
          if (!mine) throw BUSY;
        }
        if (cost.freeCall) data.bas.free = cost.week;
        await tq(SQL.addRun, [id, tid, 'new', JSON.stringify(setup), JSON.stringify(cost), sim.hash, new Date(d.now())]);
        await save(tq, tid, data);
      });
    } catch (e) { if (e !== BUSY) throw e; return bad(409, 'relic_busy', (await keepOf(tid, p, data, sk, true)).out); }
    const err = move(tid, opId('s', id), -1, { gold: cost.gold, eggs: cost.eggs }, 'rubezh_start'); // тут баланс перечитан заново
    if (err) { await voidRun(tid, run, 'new'); return bad(409, err, { need: err === 'not_enough_eggs' ? cost.eggs : cost.gold }); }
    try { await sure(tid); await q(SQL.setStatus, [id, 'new', 'active']); } catch (e) { console.error('[rubezh] старт', id, e.message); throw e; } // повтор с тем же ключом доведёт до конца
    const now = db.getPlayer(tid);
    return good({ runId: id, setup, attempts: C.attemptsView(data, d.goldPerDay(tid, now)), resources: resOf(tid, now), eggs: eggsOf(tid, now), ...await nestOf(tid, data), keepsake: keep.out.keepsake, relic: keep.out.relic });
  }

  async function finish(tid, p, b) {
    const id = typeof b.runId === 'string' ? b.runId : ''; const log = b.log;
    if (typeof log !== 'string' || !log || log.length > 100000) return bad(400, 'bad_log');
    const run = (await q(SQL.getRun, [id])).rows[0];
    if (!run || run.tid !== tid) return bad(404, 'run_not_found');
    if (run.status === 'done' || run.status === 'paying') { await settle(tid); return good({ result: run.result, reward: run.reward, dup: true }); }
    if (run.status === 'new') { await settle(tid); return bad(409, 'try_again'); }
    if (run.status !== 'active') return bad(410, run.status === 'expired' ? 'run_expired' : 'run_closed');
    const elapsed = d.now() - new Date(run.started_at).getTime(); const cur = d.sim.version();
    if (cur && run.sim !== cur.hash) { await settle(tid); return bad(409, 'old_client', { refunded: true }); }   // раньше проверки срока: доиграть не дал сервер
    if (elapsed > C.RUN_TTL_MS) { const s = await settle(tid); return bad(410, 'run_expired', s.refunded ? { refunded: true } : null); }
    const note = (err) => q(SQL.noteErr, [id, JSON.stringify({ err })]).catch(() => {});  // по этой пометке плата вернётся, если бой так и не засчитают
    if (!cur) { await note('no_sim'); return bad(503, 'no_sim'); }
    const maxTicks = Math.floor(Math.max(0, elapsed) / 1000 / C.CLOCK_SHARE * C.TICKS_PER_SEC);
    const r = await d.sim.run({ setup: run.setup, log, maxTicks });
    // бой остаётся активным: клиент может прислать лог ещё раз до истечения срока
    if (['sim', 'timeout', 'no_sim'].includes(r.error)) { console.error('[rubezh] пересчёт', id, r.error, r.message || ''); await note(r.error); }
    if (r.error) return bad(r.error === 'busy' || r.error === 'timeout' ? 503 : r.error === 'sim' || r.error === 'no_sim' ? 500 : 400, r.error);
    const result = r.result; const night = run.setup.night;
    const data = await load(tid);
    const D = d.goldPerDay(tid, p);
    const open = run.cost.kind !== 'test' && d.faucetOpen(); const day = data.day.d;   // бесплатный бой тестера золота не приносит
    const paid = C.applyResult(data, { result, night, D, faucet: open, relic: run.setup.loadout?.relic, cost: run.cost });
    const reward = { gold: 0, sparks: paid.sparks, firstClear: paid.firstClear, faucet: open, growth: paid.growth,
      ...(paid.hatched ? { hatched: true } : null), ...(paid.age ? { age: paid.age } : null), ...(paid.grit !== null ? { grit: paid.grit } : null), ...(paid.payback ? { limited: 'payback' } : null) };
    const done = await tx(async (tq) => {
      if (paid.goldWant > 0) {
        const take = async (key, want, cap) => { await tq(SQL.addDay, [key]); return Number((await tq(SQL.takeDay, [key, want, cap])).rows[0]?.got) || 0; };
        let g = paid.goldWant;
        if (cityFor(tid, p).townhall <= C.LOW_TH) g = await take(day + ':low', g, C.LOW_GOLD_DAY);
        if (g > 0) g = await take(day, g, C.GLOBAL_GOLD_DAY);
        reward.gold = g; data.day.gold += g; data.goldOut += g;
        if (g < paid.goldWant) reward.limited = true;            // общий запас дня кончился
      }
      const st = reward.gold > 0 ? 'paying' : 'done';
      if (!(await tq(SQL.finishRun, [id, st, JSON.stringify(result), JSON.stringify(reward), new Date(d.now())])).rows.length) throw new Error('run_race');
      await save(tq, tid, data);
      return true;
    });
    if (done) credit(tid, id, reward);
    topCache.at = 0;
    return good({ result, reward, ...await nestOf(tid, data), grit: data.grit, gold: C.goldView(data), plan: planOf(tid, p, data), sparks: sparksOf(tid, data), night: { max: nightMax(tid, data), best: data.best }, keeper: C.isKeeper(data), today: { gold: data.day.gold, goldCap: C.dayCap(D) } });
  }

  async function upgrade(tid, p, b) {
    if (!C.okKey(b.key)) return bad(400, 'bad_key');
    if (!C.TRACKS.includes(b.track)) return bad(400, 'bad_track');
    await settle(tid);
    const { data, back } = await loadBack(tid); const key = 'u' + b.key; const test = testing(tid);
    const out = (extra) => good({ level: upOf(tid, data)[b.track], upgrades: upOf(tid, data), prices: pricesOf(tid, p, data), resources: resOf(tid, db.getPlayer(tid) || p), gold: C.goldView(data), plan: planOf(tid, p, data), ...extra });
    const keep = async () => { await sure(tid); addKey(data, key); return save(q, tid, data); };
    // нажатие уже оплачено, или прошлая покупка этой ветки оплачена, но не записалась: отдать этот уровень, а не брать деньги за следующий
    if (keyDone(tid, data, key) || back.includes(b.track)) { if (back.length || !data.keys.includes(key)) await keep(); return out({ dup: true }); }
    const level = upOf(tid, data)[b.track] + 1; const price = C.upgradePrice(b.track, level, thOf(tid, p));
    if (!price) return bad(409, 'max_level');
    if (b.price == null) return bad(409, 'old_client');           // страница старой версии показывала другую цену
    if (b.price !== price.gold) return bad(409, 'price_changed', { prices: pricesOf(tid, p, data) });
    if (test) { data.test.upgrades = { ...upOf(tid, data), [b.track]: level }; await keep(); return out(); }   // у тестера своя прокачка, настоящая и предел окупаемости не тронуты
    // оплаченный уровень и ключ пишутся игроку тем же обновлением, что и списание: сбой базы дальше уже ничего не теряет
    const err = move(tid, null, -1, price, 'rubezh_upgrade', { rubezhUp: { ...(db.getPlayer(tid) || p).rubezhUp, [b.track]: level }, rubezhKeys: keysWith(tid, key) });
    if (err) return bad(409, err, { price });
    data.upgrades[b.track] = level;
    await keep();
    return out();
  }

  // Обед Василиска: яйца, счёт обедов и ключ нажатия ложатся в одно обновление игрока.
  async function feed(tid, p, b) {
    if (!C.okKey(b.key)) return bad(400, 'bad_key');
    await settle(tid);
    const { data, back } = await loadBack(tid); const key = 'f' + b.key; const test = testing(tid);
    const out = async (extra) => good({ ...await nestOf(tid, data), eggs: eggsOf(tid, db.getPlayer(tid) || p), ...extra });
    const keep = async () => { await sure(tid); addKey(data, key); return save(q, tid, data); };
    if (keyDone(tid, data, key) || back.includes('fed')) { if (back.length || !data.keys.includes(key)) await keep(); return out({ dup: true }); }
    if (b.price == null) return bad(409, 'old_client');
    const nest = await nestOf(tid, data); const { basilisk: bas } = nest;
    if (!bas.hatched) return bad(409, 'not_hatched', { basilisk: bas });
    if (bas.next === null) return bad(409, 'full', { basilisk: bas });
    if (bas.mealsLeft <= 0) return bad(409, 'no_meals', { basilisk: bas });
    if (b.price !== bas.meal) return bad(409, 'price_changed', { need: bas.meal, ...nest });
    if (test) data.test.eaten += C.BAS_MEAL;
    else {
      const fed = data.bas.fed + C.BAS_MEAL; const n = data.bas.meals.n + 1;
      const err = move(tid, null, -1, { eggs: C.BAS_MEAL }, 'rubezh_feed', { rubezhFed: { fed, d: data.day.d, n }, rubezhKeys: keysWith(tid, key) });
      if (err) return bad(409, err, { need: C.BAS_MEAL });
      data.bas.fed = fed; data.bas.meals = { d: data.day.d, n };
    }
    await keep();
    return out();
  }

  // Только тестеры стейджа: выбрать возраст Василиска и Реликт. Пишется отдельно от настоящего роста.
  async function setTest(tid, p, b) {
    if (!testing(tid)) return bad(403, 'not_test');
    if (b.age !== undefined && !(Number.isInteger(b.age) && b.age >= 1 && b.age <= C.BAS_AGES.length)) return bad(400, 'bad_age');
    if (b.relic !== undefined && b.relic !== '' && !C.RELICS.includes(b.relic)) return bad(400, 'bad_relic');
    const data = await load(tid);
    if (b.age !== undefined) data.test.eaten = C.BAS_AGES[b.age - 1].from;
    if (b.relic !== undefined) data.test.relic = b.relic;
    const sk = await skinsOf(tid, data);
    await save(q, tid, data);
    return good({ ...await nestOf(tid, data), ...(await keepOf(tid, p, data, sk)).out, ...testInfo(tid) });
  }

  async function buy(tid, p, b) {
    if (!C.okKey(b.key)) return bad(400, 'bad_key');
    if (typeof b.item !== 'string' || !Object.hasOwn(C.COSMETICS, b.item)) return bad(400, 'bad_item');
    const data = await load(tid); const out = (extra) => good({ sparks: sparksOf(tid, data), cosmetics: cosm(tid, data), ...extra });
    const test = testing(tid); const look = C.lookOf(data, test);
    if (look.owned.includes(b.item)) return data.keys.includes('b' + b.key) ? out({ dup: true }) : bad(409, 'already_owned');
    if (b.price == null) return bad(409, 'old_client');
    if (b.price !== C.COSMETICS[b.item]) return bad(409, 'price_changed', { need: C.COSMETICS[b.item], cosmetics: cosm(tid, data) });
    if (!test && data.sparks < C.COSMETICS[b.item]) return bad(409, 'not_enough_sparks', { need: C.COSMETICS[b.item] });
    if (!test) data.sparks -= C.COSMETICS[b.item];
    C.setLook(data, test, { owned: [...look.owned, b.item], worn: [...look.worn, b.item] }); data.keys = [...data.keys, 'b' + b.key].slice(-40);
    await save(q, tid, data);
    return out();
  }
  // Надеть или снять (предметы не мешают друг другу). on необязателен: без него - переключить.
  async function wear(tid, p, b) {
    if (typeof b.item !== 'string') return bad(400, 'bad_item');
    const data = await load(tid); const test = testing(tid); const look = C.lookOf(data, test);
    if (!look.owned.includes(b.item)) return bad(409, 'not_owned');
    const want = typeof b.on === 'boolean' ? b.on : !look.worn.includes(b.item);
    const worn = look.worn.filter((x) => x !== b.item); if (want) worn.push(b.item); C.setLook(data, test, { owned: look.owned, worn });
    await save(q, tid, data);
    return good({ cosmetics: cosm(tid, data) });
  }

  const ROUTES = { 'GET /view': view, 'POST /start': start, 'POST /finish': finish, 'POST /upgrade': upgrade, 'POST /feed': feed, 'POST /test': setTest, 'POST /buy': buy, 'POST /wear': wear };
  async function call(method, path, tid, body) {
    const name = `${method} ${path}`;
    const fn = Object.hasOwn(ROUTES, name) ? ROUTES[name] : null;
    if (!fn) return bad(404, 'not_found');
    tid = String(tid || '');
    if (!/^\d{1,20}$/.test(tid)) return bad(401, 'no_auth');
    // Режим закрыли посреди боя: уже оплаченный бой можно сдать (finish примет только свой активный), всё остальное закрыто.
    const open = allowed(tid);
    if (!open && fn !== finish) return fn === view ? good({ enabled: false }) : bad(403, 'rubezh_off');
    const p = db.getPlayer(tid);
    if (!p || p.banned || p.isBot || d.isDemo(p)) return bad(403, 'no_player');
    const b = body && typeof body === 'object' ? body : {};
    try {
      await ensure();
      const r = await withLock(tid, () => fn(tid, db.getPlayer(tid) || p, b));
      return !open && r.status === 404 ? bad(403, 'rubezh_off') : r;
    }
    catch (e) { console.error('[rubezh]', name, tid, e && e.message); return bad(500, 'db'); }
  }
  return { call, allowed };
}

// ── чтение модулей игры (вынесено, чтобы проверять отдельно) ──
// N - nft-relikt.js. Какой Реликт работает в бою у игрока и какие его экземпляры (slug) за этим стоят.
export const relicReader = (N) => (tid, p) => {
  if (!N || !p) return null;
  const u = [p.username, p.basiliskLinkUsername]; const kind = N.activeReliktKindOf(p, u) || ''; const k = N.reliktKindsFor(p, u);
  if (!k.ownsSword && !k.ownsShield) return { owns: false, kind: '', slugs: [], url: null };
  const rent = N.isReliktRentedIn(tid) ? N.getNftReliktSlots(tid, u)[0] : null;        // арендатор держит чужой Реликт; второй вид может быть своим
  const mine = rent && rent.kind === kind;
  const slugs = !kind ? [] : mine ? [rent.slug] : N.getReliktRentalGrants(tid, u).filter((g) => g.kind === kind).map((g) => g.slug);
  return { owns: true, kind, slugs, url: (mine ? rent.url : kind === 'shield' ? k.shieldUrl : kind === 'sword' ? k.swordUrl : k.swordUrl || k.shieldUrl) || null };
};
// W - winter.js, K - walkers.js. Сколько яиц нужно на главный очаг до конца ближайшей зимы (за 14 дней до неё и всю зиму), иначе 0.
export const winterReader = (W, K, buildingsOf, now = Date.now) => (tid, p) => {
  if (!W || !K || !p || !W.WINTER_ENABLED) return 0;
  const t = now(); const S = K.getSeasonAt(t); const len = S.endsAt - S.startsAt; const buildings = buildingsOf(tid) || [];
  const start = S.season === 'winter' ? S.startsAt : S.startsAt + (3 - S.index) * len; const end = start + len; const from = Math.max(t, start) + 1000;
  if (start - t > 14 * 864e5 || W.isWarm({ ...p, winterWarmUntil: 0 }, buildings, from)) return 0;   // новичок, некого греть
  return Math.ceil(Math.max(0, end - Math.max(t, start, (Number(p.winterWarmUntil) || 0) * 1000)) / 864e5 * W.getDailyEggCost(buildings, p));
};

// Дождаться, что последние метки игрока (бой, покупка, обед) записаны в таблицу players. db - модуль игры: очередь записи _pgLocks, повтор _writePlayer.
export const playerFlusher = (db, { tries = 4, waitMs = 2000 } = {}) => async (tid) => {
  const p = db.getPlayer(tid); const op = (p?.rubezhOps || []).at(-1); const key = (p?.rubezhKeys || []).at(-1);
  for (let i = 0; i < tries; i++) {
    for (const end = Date.now() + waitMs; db._pgLocks?.has(`player:${tid}`) && Date.now() < end;) await new Promise((r) => setTimeout(r, 5));
    const r = (await db.pool.query("SELECT data->'rubezhOps' AS ops, data->'rubezhKeys' AS keys FROM players WHERE id = $1", [tid])).rows[0];
    if (r && (!op || (r.ops || []).includes(op)) && (!key || (r.keys || []).includes(key))) return;
    db._writePlayer(tid);
  }
  throw new Error('баланс игрока не записался в базу');
};

// ── настоящие зависимости: чего нет на стейдже, то подключается мягко ──
let real = null;
async function realDeps() {
  const opt = (f) => import(f).catch((e) => { if (e.code !== 'ERR_MODULE_NOT_FOUND') console.error('[rubezh]', f, e.message); return null; });
  const [dbm, pool, sys, cap, faucets, game, heroes, research, clan, city, earned, demo, relikt, winter, walkers] = await Promise.all([
    import('../db.js'), import('../rubezh-worker.js'), import('../system-treasury.js'), opt('../economy-cap.js'), opt('../faucets.js'), import('../game.js'),
    opt('../heroes.js'), opt('../research.js'), opt('../clan-research.js'), opt('./city-skins.js'), opt('../skin-earned.js'), opt('../demo.js'),
    opt('../nft-relikt.js'), opt('../winter.js'), opt('../walkers.js')]);
  const db = dbm.default;
  const CATCHUP_BY_TH = { 4: 2.0, 5: 1.6, 6: 1.3 }; const CATCHUP_DAYS = Number(process.env.CATCHUP_DAYS || 30); // как getCatchUpMult в routes/game.js
  let warned = false;

  // Суточная добыча золота зданиями по формулам игры: без скинов, временных бустов, урона, стройки и содержания армии.
  function goldPerDay(tid, p) {
    try {
      const list = (db.getPlayerBuildings(tid) || []).map((b) => ({ ...b, upgradingTo: null, upgradeFinishAt: null }));
      const nowSec = Math.floor(Date.now() / 1000);
      const rb = research?.getResearchBonuses(p.research) || {}; const hb = heroes?.getPlayerHeroBonuses(p) || {}; const cb = clan?.getClanBonuses(tid) || {};
      const th = list.find((b) => b.type === 'townhall')?.level || 1;
      const young = p.createdAt && (nowSec - Math.max(p.createdAt, Number(p.newWorldAt) || 0)) / 86400 < CATCHUP_DAYS;
      const boosts = { permanentProductionBoost: p.permanentProductionBoost || null, catchUpMult: young ? CATCHUP_BY_TH[th] || 1 : 1 };
      const ec = cap?.buildEconomyContext({ player: p, buildings: list, researchBonuses: rb, heroBonuses: hb, clanBonuses: cb, playerBoosts: boosts }) || null;
      const h = game.calculatePendingResources(list, nowSec - 3600, rb, hb, cb, boosts, null, null, null, ec, null);
      return Math.max(0, Number(h?.pending?.gold ?? h?.gold) || 0) * 24;
    } catch (e) { if (!warned) { warned = true; console.error('[rubezh] добыча', e.message); } return 0; }
  }
  // worn - витрина королевств (на стейдже таблицы нет - классика); held - NFT на кошельке (правило skin-production.js).
  async function skins(tid) {
    let worn = 'classic'; let held = null;
    try {
      const want = String((await db.pool.query('SELECT skin FROM kingdom_views WHERE tid = $1', [tid])).rows[0]?.skin || 'classic');
      if (want !== 'classic' && (await city.ownedCitySkins(tid)).includes(want)) worn = want;
    } catch { /* классика */ }
    try { const s = await earned.earnedSkinState(tid); if (s && !s.unknown) { const h = new Set(s.holds || []); held = (s.owned || []).filter((x) => h.has(x)); } } catch { /* неизвестно */ }
    return { worn, held };
  }
  let said = false; const soft = (fn, none) => (...a) => { try { return fn(...a); } catch (e) { if (!said) { said = true; console.error('[rubezh] реликт или зима', e.message); } return none; } };
  const flag = (k) => { const v = settingOf(db, k); return v === 1 || v === true || v === '1'; };
  return {
    db, sim: pool.createPool({ size: 4 }), flushed: playerFlusher(db), now: Date.now, seed: () => randomInt(0, 2 ** 32),
    credit: (o) => sys.creditSystem(o), debit: (o) => sys.debitSystem(o),
    minted: (n) => { try { cap?.recordEmission('gold', n, { source: 'rubezh' }); } catch (e) { console.error('[rubezh] эмиссия', e.message); } },
    faucetOpen: () => (faucets?.faucetOpen ? faucets.faucetOpen('rubezh') : flag('rubezh_stage_open')),
    testFree: (tid) => !faucets && flag('rubezh_test_free') && C.allowedBy((k) => (k === 'rubezh_open' ? 0 : settingOf(db, k)), tid),
    relic: soft(relicReader(relikt), null), winterNeed: soft(winterReader(winter, walkers, (tid) => db.getPlayerBuildings(tid)), 0),
    goldPerDay, skins, isDemo: (p) => !!demo?.isDemo?.(p),
  };
}
const get = () => (real ||= realDeps().then(createRubezh).catch((e) => { real = null; throw e; }));

// Обычный обработчик (req, res, next): express Router не нужен, app.use принимает функцию.
export default function rubezhRoutes(req, res) {
  get().then((r) => r.call(req.method, req.path.replace(/\/+$/, '') || '/', req.telegramId, req.body))
    .then((o) => res.status(o.status).json(o.body))
    .catch((e) => { console.error('[rubezh]', e && e.message); if (!res.headersSent) res.status(500).json({ ok: false, error: 'db' }); });
}
