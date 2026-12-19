// «Витрина королевств» (Олег 09.12 и 13.12.2026): из рейтинга — просмотр чужого главного экрана.
//
// ТОЛЬКО КРАСОТА: скин, здания, замок, сад, дорожки, декор. Никаких ресурсов, армии, уровней стен,
// кошелька — это не разведка для PvP. Имя замаскировано так же, как в рейтинге (Оле**г).
//
// Раскладка предметов живёт на устройстве игрока (localStorage, hooks/useFloatDrag.js), поэтому клиент
// присылает сюда её снимок (POST /layout). Пока снимка нет — витрина отдаёт стандартную раскладку (saved:false).
// Снимку не верим: типы, номера и размеры проверяются, картинки подставляются здесь по каталогам.
//
// Координаты — в единицах портретного фона 1080×2340 (тот же cover/center-top, что у .app), чтобы
// предметы стояли на своих местах картинки на любом экране.
//
// 🎁 Подарок — GRAM с внутреннего баланса игры (player.tons) другому игроку, 0,1…2 GRAM, без комиссии (Олег 13.12.2026).
// Кошелёк и сеть не участвуют. Дарить можно только «живую» часть баланса: бонусные GRAM (lockedTons) и выигрыш у игры,
// не покрытый пополнениями, не переводятся — те же правила, что у вывода и перевода в Basilisk (routes/wallet.js).
// У получателя сумма идёт в clanTonIn («деньги других игроков»): автовывод GRAM учитывает её как раньше клановые выплаты.
import { Router } from 'express';

const FESTIVE_ID = /^[A-Za-z]{2,12}$/;
const MAX = { buildings: 3, garden: 132, castles: 1, festive: 20, paths: 60, points: 3000 };

// Как maskLeaderboardName в game.js (там функция не экспортируется).
export function maskName(p) {
  const chars = [...String((p && (p.displayName || p.username)) || 'Traveler')];
  if (chars.length <= 3) return chars[0] + '**';
  return chars.slice(0, 3).join('') + '**' + chars.slice(-1).join('');
}

const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.round(Math.min(hi, Math.max(lo, n)) * 10) / 10 : null; };

// Чистый снимок или null. knownBuilding/knownGarden — проверка по каталогам.
export function cleanLayout(raw, { knownBuilding, knownGarden }) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) return null;
  const left = { b: MAX.buildings, g: MAX.garden, c: MAX.castles, x: MAX.festive };
  const items = []; const seen = new Set();
  for (const it of raw.items.slice(0, 400)) {
    if (!it || typeof it !== 'object' || !(left[it.t] > 0)) continue;
    let id = String(it.id ?? '');
    if (it.t === 'b' && (!knownBuilding(id) || seen.has('b' + id))) continue;
    if (it.t === 'g' && !knownGarden(id)) continue;
    if (it.t === 'c') { const n = Math.floor(Number(id)); if (!(n >= 1 && n <= 10)) continue; id = String(n); }
    if (it.t === 'x' && (!FESTIVE_ID.test(id) || seen.has('x' + id))) continue;
    const o = { t: it.t, id };
    if (it.t === 'x' && it.h0) o.h0 = 1;              // убранный праздничный предмет
    else {
      o.x = num(it.x, -700, 1780); o.y = num(it.y, -500, 3400); o.w = num(it.w, 10, 3600);
      if (o.x === null || o.y === null || o.w === null) continue;
      const h = num(it.h, 10, 4800); if (h !== null) o.h = h;
      const r = num(((Number(it.r) || 0) % 360), -360, 360); if (r) o.r = r;
      if (it.m) o.m = 1;
    }
    seen.add(it.t + id); left[it.t] -= 1; items.push(o);
  }
  const out = { items };
  const oy = num(raw.oy, -700, 1500); if (oy !== null && raw.oy != null) out.oy = oy; // сдвиг фона у хозяина в момент снимка
  const vw = num(raw.vw, 200, 4000); const vh = num(raw.vh, 200, 6000); if (vw && vh) { out.vw = vw; out.vh = vh; } // размер экрана хозяина
  const s = raw.scene;
  const sy = num(s && s.y, -500, 3400); const sh = num(s && s.h, 50, 6000);
  if (Array.isArray(raw.paths) && sy !== null && sh !== null) {
    let pts = MAX.points; const paths = [];
    for (const p of raw.paths.slice(0, MAX.paths)) {
      if (!p || !Array.isArray(p.p)) continue;
      const line = [];
      for (const q of p.p) {
        if (pts <= 0) break;
        const x = Array.isArray(q) ? num(q[0], -700, 1780) : null; const y = Array.isArray(q) ? num(q[1], -500, 6000) : null;
        if (x !== null && y !== null) { line.push([x, y]); pts -= 1; }
      }
      if (line.length >= 2) paths.push(line);
    }
    if (paths.length) { out.paths = paths; out.scene = { y: sy, h: sh, w: num(s.w, 5, 200) || 33 }; }
  }
  return out;
}

const SQL = `
CREATE TABLE IF NOT EXISTS kingdom_views (
  tid TEXT PRIMARY KEY,
  skin TEXT NOT NULL DEFAULT 'classic',
  layout JSONB,
  hidden BOOLEAN NOT NULL DEFAULT false,
  synced BOOLEAN NOT NULL DEFAULT false,
  raw JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE kingdom_views ADD COLUMN IF NOT EXISTS raw JSONB;
CREATE TABLE IF NOT EXISTS kingdom_likes (
  from_tid TEXT NOT NULL, to_tid TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (from_tid, to_tid), CHECK (from_tid <> to_tid)
);
CREATE INDEX IF NOT EXISTS kingdom_likes_to ON kingdom_likes (to_tid, created_at);
CREATE TABLE IF NOT EXISTS kingdom_like_notices (
  from_tid TEXT NOT NULL, to_tid TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), sent_at TIMESTAMPTZ,
  PRIMARY KEY (from_tid, to_tid)
);
CREATE INDEX IF NOT EXISTS kingdom_like_notices_open ON kingdom_like_notices (to_tid) WHERE sent_at IS NULL;
CREATE TABLE IF NOT EXISTS kingdom_gram_gifts (
  id TEXT PRIMARY KEY, from_tid TEXT NOT NULL, to_tid TEXT NOT NULL, gram NUMERIC NOT NULL CHECK (gram > 0),
  status TEXT NOT NULL DEFAULT 'pending', created_at TIMESTAMPTZ NOT NULL DEFAULT now(), CHECK (from_tid <> to_tid)
);
CREATE INDEX IF NOT EXISTS kingdom_gram_gifts_from ON kingdom_gram_gifts (from_tid, created_at);
`;

// «Сырая» раскладка устройства — отдаём только самому игроку (GET /me), чтобы новый телефон не начинал с нуля.
const RAW_KEY = /^(?:float(?:pos|scale|mirror|rotate|hidden|z):(?:title-building-|garden-|castle-|xmas-)[A-Za-z0-9_#-]{1,60}|floatz:#|cv_title_buildings|cv_garden_placed|cv_castles_placed|cv_garden_paths_v2|cv_castle_auto)$/;
export function cleanRaw(raw) {
  const w = Math.round(Number(raw && raw.w)); const h = Math.round(Number(raw && raw.h));
  if (!(w >= 200 && w <= 4000 && h >= 200 && h <= 6000) || !raw.keys || typeof raw.keys !== 'object') return null;
  const keys = {}; let size = 0; let n = 0;
  for (const [k, v] of Object.entries(raw.keys)) {
    if (typeof v !== 'string' || !RAW_KEY.test(k)) continue;
    size += k.length + v.length; n += 1;
    if (size > 120000 || n > 900) return null;
    keys[k] = v;
  }
  return { w, h, keys };
}

export const isBotId = (id) => /^(npc_|bot_|mmk_)/.test(id) || id === 'SYSTEM';

/**
 * deps: db, ownedSkins(tid), buildingIcon(building, {frozen}), goldFrozen(player, buildings), knownBuilding(type),
 *       gardenImg(id)|null, gifts: { on, ids, min, max, dayMax, presets }, netDeposited(tid), onBalance(tid), notify(tid, gram, from)
 */
// Рейтинг «Лайки» (13.12.2026): сколько отметок «Нравится» у королевства. Скрытые королевства не попадают.
// При равенстве выше тот, кто набрал раньше. Кто бот, забанен или удалён — отсеивает game.js.
export async function likesTop(pool) {
  return (await pool.query(`SELECT l.to_tid AS id, count(*)::int AS n FROM kingdom_likes l LEFT JOIN kingdom_views v ON v.tid = l.to_tid
    WHERE NOT coalesce(v.hidden, false) GROUP BY l.to_tid ORDER BY n DESC, max(l.created_at), l.to_tid`)).rows;
}

export function createKingdom(deps) {
  const { db, ownedSkins, buildingIcon, goldFrozen, knownBuilding, gardenImg, gifts, notify = () => {}, notifyLikes = () => {}, likeDelaySec = 60, likeEverySec = 3600, netDeposited = () => 0, onBalance = () => {}, excludeIds = [] } = deps;
  const excluded = new Set(excludeIds.filter(Boolean).map(String));
  let ready = null;
  const ensure = () => {
    if (!db.pool) return Promise.reject(new Error('db_not_ready'));
    if (!ready) ready = db.pool.query(SQL).catch((e) => { ready = null; throw e; });
    return ready;
  };
  const q = async (sql, args) => { await ensure(); return db.pool.query(sql, args); };

  function target(id) {
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || isBotId(id) || excluded.has(id)) return null;
    const p = db.getPlayer(id);
    return !p || p.banned || p.isBot || p.systemAccount ? null : p;
  }

  // Владение скином: на показ берём только то, чем игрок владеет сейчас (NFT мог уйти). Кэш минута.
  const skinCache = new Map();
  async function shownSkin(tid, want) {
    if (!want || want === 'classic') return 'classic';
    const c = skinCache.get(tid);
    if (c && c.want === want && Date.now() - c.at < 60000) return c.skin;
    let skin = want;                                   // проверен при сохранении; сбой проверки витрину не портит
    try { skin = (await ownedSkins(tid)).includes(want) ? want : 'classic'; } catch { return want; }
    if (skinCache.size > 3000) skinCache.clear();
    skinCache.set(tid, { want, skin, at: Date.now() });
    return skin;
  }

  // Картинки зданий — с сервера (уровень растёт, снимок не устаревает). Уровни числом наружу не отдаём.
  function buildingLook(tid, p) {
    const list = db.getPlayerBuildings(tid) || [];
    let frozen = false; try { frozen = !!goldFrozen(p, list); } catch { /* обычная картинка */ }
    const best = {};
    for (const b of list) if (b && b.type && !best[b.type]) best[b.type] = b;  // как клиент: первое здание типа
    const icons = {};
    for (const [type, b] of Object.entries(best)) icons[type] = buildingIcon(b, { frozen: frozen && (type === 'market' || type === 'townhall') });
    const isImg = (s) => typeof s === 'string' && /^(\/uploads\/|\/assets\/|https?:)/.test(s);
    const std = Object.values(best).filter((b) => isImg(icons[b.type])).sort((a, b) => (b.level || 1) - (a.level || 1)).slice(0, 3).map((b) => b.type);
    const th = Math.min(10, Math.max(1, (best.townhall && best.townhall.level) || 1));
    const castleMax = Math.min(10, th + ((best.fortress && best.fortress.level) || 0)); // как castleLevelFrom на клиенте
    return { icons, std, castleMax };
  }

  async function view(id, me) {
    const p = target(id);
    if (!p) return { status: 404, body: { ok: false, error: 'not_found' } };
    const self = id === me;
    const row = (await q('SELECT skin, layout, hidden, synced, raw FROM kingdom_views WHERE tid = $1', [id])).rows[0] || null;
    const base = { ok: true, id, me: self, name: self ? (p.displayName || p.username || 'Traveler') : maskName(p), avatarUrl: p.avatarUrl || null, hidden: !!(row && row.hidden) };
    if (base.hidden && !self) return { status: 200, body: base };
    const look = buildingLook(id, p);
    const lk = (await q('SELECT count(*)::int AS n, coalesce(bool_or(from_tid = $2), false) AS mine FROM kingdom_likes WHERE to_tid = $1', [id, me])).rows[0];
    const saved = !!(row && row.synced);
    const src = (row && row.layout) || { items: [] };
    const items = [];
    for (const it of src.items || []) {
      if (it.t === 'b') { if (look.icons[it.id]) items.push({ ...it, img: look.icons[it.id] }); }
      else if (it.t === 'g') { const img = gardenImg(it.id); if (img) items.push({ ...it, img }); }
      else if (it.t === 'c') { if (Number(it.id) <= look.castleMax) items.push(it); }
      else items.push(it);
    }
    return { status: 200, body: {
      ...base, saved, skin: await shownSkin(id, row && row.skin),
      layout: { items, paths: src.paths || [], scene: src.scene || null, ...(src.oy != null ? { oy: src.oy } : null), ...(src.vw ? { vw: src.vw, vh: src.vh } : null) },
      std: saved ? null : { castle: look.castleMax, buildings: look.std.map((type) => ({ type, img: look.icons[type] })) },
      likes: lk.n, liked: lk.mine,
      ...(self && row && row.raw ? { raw: row.raw } : null),
      gift: await giftInfo(me, self, p),
    } };
  }

  // ── 🎁 подарки ──
  const G = { min: 0.1, max: 2, dayMax: 10, presets: [0.1, 0.25, 0.5, 1, 2], ids: [], ...(gifts || {}) };
  const giftsOn = (tid) => !!G.on || G.ids.map(String).includes(String(tid));
  const r4 = (v) => Math.round(v * 1e4) / 1e4;
  // Сколько игрок может подарить: баланс минус бонусная часть.
  const spendable = (p) => Math.max(0, Math.floor(((Number(p && p.tons) || 0) - Math.max(0, Number(p && p.lockedTons) || 0)) * 1e4 + 1e-6) / 1e4);
  const canReceive = (p) => !p.forgotten && !p.isDemo && p.createdAt !== 0;
  async function giftedToday(tid) {
    return (await q(`SELECT coalesce(sum(gram), 0)::float AS s FROM kingdom_gram_gifts WHERE from_tid = $1 AND status <> 'rejected'
      AND (created_at AT TIME ZONE 'Europe/Moscow')::date = (now() AT TIME ZONE 'Europe/Moscow')::date`, [tid])).rows[0].s;
  }
  async function giftInfo(me, self, p) {
    if (self || !giftsOn(me)) return null;             // выключено — кнопки нет
    const left = Math.max(0, r4(G.dayMax - await giftedToday(me)));
    return { can: canReceive(p), presets: G.presets, min: G.min, max: G.max, dayMax: G.dayMax, left, balance: spendable(db.getPlayer(me)) };
  }
  const locks = new Map();
  async function giftSend(me, id, b) {
    while (locks.has(me)) await locks.get(me);
    let unlock; locks.set(me, new Promise((r) => { unlock = r; }));
    try {
      const fail = (status, error, extra) => ({ status, body: { ok: false, error, ...extra } });
      if (!giftsOn(me)) return fail(503, 'gifts_off');
      if (me === id) return fail(400, 'self');
      const key = String((b && b.key) || '');            // номер нажатия: повтор запроса не дарит второй раз
      if (!/^[A-Za-z0-9-]{8,60}$/.test(key)) return fail(400, 'bad_key');
      const gid = `${me}:${key}`;
      const prev = (await q('SELECT to_tid, gram::float AS gram, status FROM kingdom_gram_gifts WHERE id = $1', [gid])).rows[0];
      if (prev) return prev.status === 'done' && prev.to_tid === id ? { status: 200, body: { ok: true, dup: true, gram: prev.gram, balance: spendable(db.getPlayer(me)) } } : fail(409, 'dup_key');
      const gram = r4(Number(b && b.gram));
      if (!(gram >= G.min && gram <= G.max)) return fail(400, 'bad_amount', { min: G.min, max: G.max });
      const from0 = target(me); const to0 = target(id);
      if (!from0 || from0.isDemo) return fail(403, 'no_player');
      if (!to0 || !canReceive(to0)) return fail(404, 'not_found');
      if (from0.withdrawBlocked) return fail(403, 'blocked');
      const row = (await q('SELECT hidden FROM kingdom_views WHERE tid = $1', [id])).rows[0];
      if (row && row.hidden) return fail(404, 'not_found');
      const today = await giftedToday(me);
      if (r4(today + gram) > G.dayMax) return fail(409, 'day_limit', { left: Math.max(0, r4(G.dayMax - today)) });
      if (spendable(from0) < gram) return fail(409, 'low_balance', { balance: spendable(from0) });
      const house = (Number(from0.freeSpinTonWon) || 0) + (Number(from0.gameTonWon) || 0) + (Number(from0.clanTonIn) || 0);
      if (house > 0 && !from0.autoWithdrawTrusted && netDeposited(me) < house) return fail(403, 'house_money');
      const ins = await q('INSERT INTO kingdom_gram_gifts (id, from_tid, to_tid, gram) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING RETURNING id', [gid, me, id, gram]);
      if (!ins.rowCount) return fail(409, 'dup_key');
      // ── дальше до конца перевода нет ни одного await: баланс не может измениться между проверкой и списанием ──
      const from = db.getPlayer(me); const to = db.getPlayer(id);
      if (!from || !to || spendable(from) < gram) { await q("UPDATE kingdom_gram_gifts SET status = 'rejected' WHERE id = $1", [gid]); return fail(409, 'low_balance', { balance: spendable(from) }); }
      const ts = Math.floor(Date.now() / 1000);
      const hist = (p, type, who) => [...(p.walletHistory || []), { type, amount: gram, currency: 'tons', note: who, giftId: gid, timestamp: ts, status: 'completed' }];
      const fromHist = hist(from, 'gift_out', maskName(to)); const toHist = hist(to, 'gift_in', maskName(from));
      db.updatePlayer(me, { tons: +((Number(from.tons) || 0) - gram).toFixed(6), walletHistory: fromHist });
      db.updatePlayer(id, { tons: +((Number(to.tons) || 0) + gram).toFixed(6), clanTonIn: +((Number(to.clanTonIn) || 0) + gram).toFixed(4), walletHistory: toHist });
      // ── перевод выполнен ──
      console.log(`[kingdom] 🎁 ${me} → ${id}: ${gram} GRAM (${gid})`);
      try { onBalance(id); onBalance(me); } catch { /* ignore */ }
      try { await q("UPDATE kingdom_gram_gifts SET status = 'done' WHERE id = $1", [gid]); } catch (e) { console.error('[kingdom] 🎁 отметка', gid, e.message); }
      try { notify(id, gram, maskName(from)); } catch { /* ignore */ }
      return { status: 200, body: { ok: true, gram, balance: spendable(db.getPlayer(me)), left: Math.max(0, r4(G.dayMax - today - gram)) } };
    } finally { locks.delete(me); unlock(); }
  }

  // ❤️ Уведомления о лайках: первое — через минуту (вдруг лайк сняли), дальше не чаще раза в час, накопленное одним сообщением.
  let likesBusy = false;
  async function likesTick() {
    if (likesBusy || !db.pool) return; likesBusy = true;
    try {
      const due = (await q(`SELECT n.to_tid FROM kingdom_like_notices n WHERE n.sent_at IS NULL GROUP BY n.to_tid
        HAVING min(n.created_at) <= now() - ($1 || ' seconds')::interval
          AND NOT EXISTS (SELECT 1 FROM kingdom_like_notices s WHERE s.to_tid = n.to_tid AND s.sent_at > now() - ($2 || ' seconds')::interval)
        LIMIT 20`, [String(likeDelaySec), String(likeEverySec)])).rows;
      for (const { to_tid: to } of due) {
        // сначала помечаем, потом шлём: при сбое лучше пропустить сообщение, чем прислать дважды
        const rows = (await q('UPDATE kingdom_like_notices SET sent_at = now() WHERE to_tid = $1 AND sent_at IS NULL RETURNING from_tid', [to])).rows;
        const live = (await q('SELECT from_tid FROM kingdom_likes WHERE to_tid = $1 AND from_tid = ANY($2)', [to, rows.map((r) => r.from_tid)])).rows;
        if (!live.length || !target(to)) continue;       // все лайки уже сняты
        const total = (await q('SELECT count(*)::int AS n FROM kingdom_likes WHERE to_tid = $1', [to])).rows[0].n;
        try { notifyLikes(to, live.slice(0, 3).map((r) => maskName(db.getPlayer(r.from_tid))), live.length, total); } catch { /* ignore */ }
      }
    } catch (e) { console.error('[kingdom] уведомления', e.message); }
    finally { likesBusy = false; }
  }

  // ── роуты ──
  const wrap = (fn) => async (req, res) => {
    const me = String(req.telegramId || '');
    if (!me) return res.status(401).json({ ok: false, error: 'no_auth' });
    try { const r = await fn(req, me); res.status(r.status || 200).json(r.body); }
    catch (e) { console.error('[kingdom]', req.path, e.message); res.status(500).json({ ok: false, error: 'db' }); }
  };
  const router = Router();

  // Снимок своей титульной. first — на этом устройстве ещё ничего не отправляли: чужой (с другого
  // устройства) непустой снимок тогда не затираем. layout нет — меняется только скин.
  router.post('/layout', wrap(async (req, me) => {
    if (!target(me)) return { status: 403, body: { ok: false, error: 'no_player' } };
    const b = req.body || {};
    const skin = String(b.skin || 'classic');
    const okSkin = skin === 'classic' || (/^[a-z0-9_]{2,20}$/.test(skin) && (await ownedSkins(me)).includes(skin));
    if (!okSkin) return { status: 400, body: { ok: false, error: 'bad_skin' } };
    const owned = new Set((db.getPlayerBuildings(me) || []).map((x) => x && x.type));
    const layout = b.layout === undefined ? null : cleanLayout(b.layout, { knownBuilding: (t) => knownBuilding(t) && owned.has(t), knownGarden: (g) => !!gardenImg(g) });
    if (b.layout !== undefined && !layout) return { status: 400, body: { ok: false, error: 'bad_layout' } };
    const raw = layout ? cleanRaw(b.raw) : null;
    await q(`INSERT INTO kingdom_views AS v (tid, skin, layout, synced, raw) VALUES ($1, $2, $3, true, $5)
      ON CONFLICT (tid) DO UPDATE SET skin = EXCLUDED.skin, synced = true, updated_at = now(),
        layout = CASE WHEN EXCLUDED.layout IS NULL THEN v.layout
                      WHEN $4::boolean AND jsonb_array_length(coalesce(v.layout->'items', '[]'::jsonb)) > 0 THEN v.layout
                      ELSE EXCLUDED.layout END,
        raw = CASE WHEN EXCLUDED.layout IS NULL OR ($4::boolean AND jsonb_array_length(coalesce(v.layout->'items', '[]'::jsonb)) > 0) THEN v.raw ELSE EXCLUDED.raw END`,
    [me, skin, layout ? JSON.stringify(layout) : null, !!b.first, raw ? JSON.stringify(raw) : null]);
    skinCache.delete(me);
    return { body: { ok: true } };
  }));

  router.post('/hidden', wrap(async (req, me) => {
    if (!target(me)) return { status: 403, body: { ok: false, error: 'no_player' } };
    const hidden = !!(req.body && req.body.hidden);
    await q('INSERT INTO kingdom_views (tid, hidden) VALUES ($1, $2) ON CONFLICT (tid) DO UPDATE SET hidden = EXCLUDED.hidden', [me, hidden]);
    return { body: { ok: true, hidden } };
  }));

  router.get('/:id', wrap((req, me) => view(req.params.id === 'me' ? me : String(req.params.id), me)));

  // on: true — поставить лайк (повтор безопасен). Снять лайк нельзя (Дрон 15.12): on=false
  // ничего не удаляет, просто возвращает текущее состояние — старый клиент откатит сердечко.
  router.post('/:id/like', wrap(async (req, me) => {
    const id = String(req.params.id);
    if (id === me) return { status: 400, body: { ok: false, error: 'self' } };
    if (!target(me)) return { status: 403, body: { ok: false, error: 'no_player' } };
    if (!target(id)) return { status: 404, body: { ok: false, error: 'not_found' } };
    const on = !!(req.body && req.body.on);
    if (on) {
      const row = (await q('SELECT hidden FROM kingdom_views WHERE tid = $1', [id])).rows[0];
      if (row && row.hidden) return { status: 404, body: { ok: false, error: 'not_found' } };
      await q('INSERT INTO kingdom_likes (from_tid, to_tid) VALUES ($1, $2) ON CONFLICT DO NOTHING', [me, id]);
      // уведомление — один раз на пару игроков: снял и поставил снова — второго не будет
      await q('INSERT INTO kingdom_like_notices (from_tid, to_tid) VALUES ($1, $2) ON CONFLICT DO NOTHING', [me, id]);
    }
    const lk = (await q('SELECT count(*)::int AS n, coalesce(bool_or(from_tid = $2), false) AS mine FROM kingdom_likes WHERE to_tid = $1', [id, me])).rows[0];
    return { body: { ok: true, liked: lk.mine, likes: lk.n } };
  }));
  router.post('/:id/gift', wrap((req, me) => giftSend(me, String(req.params.id), req.body)));

  return { router, likesTick, ensure };
}
