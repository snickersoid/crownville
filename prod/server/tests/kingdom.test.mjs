// Проверка витрины королевств на настоящем PostgreSQL .
// Запуск: DATABASE_URL=postgres://… node tests/kingdom.test.mjs   (только ПУСТАЯ тестовая база!)
import pg from 'pg';
import express from 'express';
import assert from 'node:assert/strict';
import { createKingdom, cleanLayout, maskName, likesTop } from '../kingdom.js';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 20 });
assert.equal((await pool.query(`SELECT to_regclass('players') AS t`)).rows[0].t, null, 'это не пустая тестовая база');
await pool.query('DROP TABLE IF EXISTS kingdom_like_notices, kingdom_views, kingdom_likes, kingdom_gram_gifts');
const W = 'EQrecipient';
const players = {
  100: { id: '100', displayName: 'Alexander', resources: { gold: 5 }, walletAddress: 'EQgiver', tons: 7, troops: { infantry: 9 } },
  200: { id: '200', displayName: 'Дрон', walletAddress: W, avatarUrl: '/a.png', tons: 9, troops: { infantry: 5 }, resources: { gold: 1 } },
  300: { id: '300', username: 'nowallet' }, 400: { id: '400', banned: true }, bot_1: { id: 'bot_1' },
};
const blds = { 200: [{ type: 'townhall', level: 4 }, { type: 'mill', level: 2 }, { type: 'fortress', level: 3 }], 100: [{ type: 'mill', level: 1 }] };
const owned = { 200: ['ice', 'goth'], 100: ['ice'] };
const told = []; const liked = [];
const K = createKingdom({
  db: { pool, getPlayer: (id) => players[id], getPlayerBuildings: (id) => blds[id] || [], updatePlayer: (id, u) => Object.assign(players[id], u) },
  ownedSkins: async (t) => owned[t] || [], buildingIcon: (b, { frozen }) => `/uploads/${b.type}_${b.level}${frozen ? '_f' : ''}.png`,
  goldFrozen: () => false, knownBuilding: (t) => ['townhall', 'mill', 'fortress', 'mine'].includes(t), gardenImg: (g) => (g === 'garden-x' ? '/assets/garden/garden-x.png' : null),
  gifts: { on: true }, netDeposited: (t) => players[t].dep || 0, notify: (...a) => told.push(a), notifyLikes: (...a) => liked.push(a), likeDelaySec: 0,
});
const app = express(); app.use(express.json());
app.use('/k', (req, _r, n) => { req.telegramId = req.headers.me; n(); }, K.router);
const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}/k`;
const call = async (me, path, body, h = {}) => { const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(me ? { me } : {}), ...h }, body: body && JSON.stringify(body) }); return { s: r.status, ...(await r.json()) }; };
let n = 0; const ok = async (name, fn) => { await fn(); n += 1; console.log('ok', name); };

await ok('без входа — 401', async () => assert.equal((await call('', '/200')).s, 401));
await ok('нет снимка — стандартная раскладка', async () => { const v = await call('100', '/200'); assert.equal(v.saved, false); assert.equal(v.skin, 'classic'); assert.equal(v.std.castle, 7);   // Ратуша 4 + Крепость 3, как в игре
  assert.equal(v.std.buildings.length, 3); });
await ok('наружу только внешний вид', async () => {
  const v = await call('100', '/200'); const s = JSON.stringify(v);
  for (const bad of ['EQrecipient', 'resources', 'troops', 'tons', 'wallet', 'level', 'Дрон"']) assert.ok(!s.includes(bad), bad);
  assert.equal(v.name, maskName(players[200]));
});
await ok('бот, бан, нет игрока, мусор — 404', async () => { for (const id of ['bot_1', '400', '999', 'SYSTEM', "a'b"]) assert.equal((await call('100', '/' + encodeURIComponent(id))).s, 404); });
const L = (x) => ({ oy: 240, vw: 390, vh: 844, items: [{ t: 'b', id: 'mill', x, y: 900, w: 300, h: 300, m: 1 }, { t: 'b', id: 'mine', x: 1, y: 1, w: 50 }, { t: 'b', id: 'mill', x: 2, y: 2, w: 50 }, { t: 'g', id: 'garden-x', x: 5, y: 5, w: 100, r: 725, img: 'http://evil' }, { t: 'g', id: 'zzz', x: 5, y: 5, w: 100 }, { t: 'c', id: '9', x: 1, y: 1, w: 100 }, { t: 'c', id: '5', x: 1, y: 1, w: 100 }, { t: 'x', id: 'tree', h0: 1 }], paths: [{ p: [[1, 2], [3, 4], ['a', 1]] }, { p: [[1, 1]] }], scene: { y: 100, h: 900, w: 33 } });
await ok('снимок чистится', async () => {
  assert.equal((await call('200', '/layout', { skin: 'goth', first: true, layout: L(400) })).s, 200);
  const v = await call('100', '/200'); assert.equal(v.saved, true); assert.equal(v.skin, 'goth'); assert.equal(v.std, null);
  assert.deepEqual(v.layout.items.map((i) => i.t + i.id), ['bmill', 'ggarden-x', 'xtree']);   // чужого рудника и замка выше уровня нет
  assert.equal(v.layout.items[1].img, '/assets/garden/garden-x.png'); assert.equal(v.layout.items[1].r, 5); assert.equal(v.layout.paths.length, 1); assert.equal(v.layout.oy, 240); assert.equal(v.layout.vh, 844);
});
await ok('сырая раскладка: только хозяину, чужие ключи отброшены', async () => {
  const raw = { w: 390, h: 844, keys: { 'floatpos:castle-k1': '{"dx":1,"dy":2}', cv_lang: 'ru', cv_city_skin: 'ice', 'floatpos:shop': '1' } };
  await call('200', '/layout', { skin: 'goth', layout: L(400), raw });
  const me = await call('200', '/me'); assert.deepEqual(me.raw, { w: 390, h: 844, keys: { 'floatpos:castle-k1': '{"dx":1,"dy":2}' } });
  assert.equal((await call('100', '/200')).raw, undefined);
  await call('200', '/layout', { skin: 'goth', first: true, layout: L(1), raw: { ...raw, w: 500 } }); assert.equal((await call('200', '/me')).raw.w, 390);
});
await ok('чужой скин не принимается', async () => assert.equal((await call('100', '/layout', { skin: 'goth' })).s, 400));
await ok('битый снимок — 400', async () => { assert.equal((await call('200', '/layout', { skin: 'ice', layout: { items: 5 } })).s, 400); assert.equal(cleanLayout(null, {}), null); });
await ok('другое устройство (first) не затирает раскладку, скин меняет', async () => { await call('200', '/layout', { skin: 'ice', first: true, layout: { items: [] } }); const v = await call('100', '/200'); assert.equal(v.skin, 'ice'); assert.equal(v.layout.items.length, 3); });
await ok('перестановка обновляет', async () => { await call('200', '/layout', { skin: 'ice', first: false, layout: L(500) }); assert.equal((await call('100', '/200')).layout.items[0].x, 500); });
await ok('продал скин — классика', async () => { owned[200] = []; await call('200', '/layout', { skin: 'classic' }); owned[200] = ['goth']; await call('200', '/layout', { skin: 'goth' }); owned[200] = []; assert.equal((await call('100', '/200')).skin, 'classic'); owned[200] = ['goth', 'ice']; });
await ok('лайк: один, повтор, 20 сразу, снять нельзя', async () => {
  assert.equal((await call('100', '/200/like', { on: true })).likes, 1);
  await Promise.all(Array.from({ length: 20 }, () => call('100', '/200/like', { on: true })));
  const v = await call('100', '/200'); assert.equal(v.likes, 1); assert.equal(v.liked, true);
  assert.equal((await call('300', '/200/like', { on: true })).likes, 2);
  const off = await call('100', '/200/like', { on: false }); assert.equal(off.likes, 2); assert.equal(off.liked, true); assert.equal((await call('100', '/200')).liked, true);
});
await ok('уведомление о лайках: раз в час, без повторов и снятых', async () => {
  await pool.query('TRUNCATE kingdom_likes, kingdom_like_notices');
  await call('100', '/200/like', { on: true }); await Promise.all([K.likesTick(), K.likesTick()]); await K.likesTick();
  assert.deepEqual(liked, [['200', [maskName(players[100])], 1, 1]]);
  await call('100', '/200/like', { on: false }); await call('100', '/200/like', { on: true }); await K.likesTick(); assert.equal(liked.length, 1);   // «снял» (не снимается) и поставил
  await call('300', '/200/like', { on: true }); await K.likesTick(); assert.equal(liked.length, 1);                                                    // час не прошёл
  await pool.query("UPDATE kingdom_like_notices SET sent_at = now() - interval '2 hours' WHERE sent_at IS NOT NULL"); await K.likesTick();
  assert.deepEqual(liked[1], ['200', [maskName(players[300])], 1, 2]);
  await pool.query("UPDATE kingdom_like_notices SET sent_at = now() - interval '2 hours'"); await pool.query("DELETE FROM kingdom_like_notices WHERE from_tid = '300'");
  await pool.query("DELETE FROM kingdom_likes WHERE from_tid = '300'"); await call('300', '/200/like', { on: true }); await pool.query("DELETE FROM kingdom_likes WHERE from_tid = '300'"); await K.likesTick(); assert.equal(liked.length, 2);   // лайк пропал до отправки (удалён в базе)
});
await ok('себе нельзя', async () => { assert.equal((await call('200', '/200/like', { on: true })).error, 'self'); assert.equal((await call('200', '/200/gift', { gram: 1, key: 'self-key-1' })).error, 'self'); });
await ok('скрытие', async () => {
  await call('200', '/hidden', { hidden: true }); const v = await call('100', '/200');
  assert.equal(v.hidden, true); assert.equal(v.layout, undefined); assert.equal(v.likes, undefined);
  assert.equal((await call('100', '/200/like', { on: true })).s, 404); assert.equal((await call('200', '/me')).layout.items.length, 3);
  await call('200', '/hidden', { hidden: false });
});
await ok('скрыл и показал без снимка — стандартная, а не пустая', async () => { await call('300', '/hidden', { hidden: true }); await call('300', '/hidden', { hidden: false }); assert.equal((await call('100', '/300')).saved, false); });
let kn = 0; const gift = (g, { me = '100', to = '200', key } = {}) => call(me, `/${to}/gift`, { gram: g, key: key || `test-key-${kn += 1}` });
const sum = () => Math.round((players[100].tons + players[200].tons) * 1e6) / 1e6;
await ok('подарок: вне 0,1…2, мусор и без номера — отказ', async () => { for (const g of [0, 0.05, 2.1, -1, 'x', null, 1e9]) assert.equal((await gift(g)).error, 'bad_amount'); assert.equal((await call('100', '/200/gift', { gram: 1 })).error, 'bad_key'); });
await ok('подарок: ровно списано и зачислено, история, уведомление', async () => {
  const before = sum(); const r = await gift(0.5); assert.equal(r.ok, true); assert.equal(players[100].tons, 6.5); assert.equal(players[200].tons, 9.5); assert.equal(sum(), before);
  assert.equal(r.balance, 6.5); assert.equal(players[200].clanTonIn, 0.5); assert.deepEqual(told, [['200', 0.5, maskName(players[100])]]);
  assert.equal(players[100].walletHistory.at(-1).type, 'gift_out'); assert.equal(players[200].walletHistory.at(-1).type, 'gift_in');
});
await ok('повтор того же нажатия — один подарок', async () => { const t = players[100].tons; const rs = await Promise.all(Array.from({ length: 10 }, () => gift(0.1, { key: 'same-key-777' }))); assert.equal(Math.round((t - players[100].tons) * 10), 1); assert.ok(rs.every((r) => r.ok)); });
await ok('бонусные GRAM не дарятся', async () => { players[100].lockedTons = players[100].tons - 0.3; assert.equal((await gift(0.5)).error, 'low_balance'); assert.equal((await call('100', '/200')).gift.balance, 0.3); delete players[100].lockedTons; });
await ok('выигрыш у игры без пополнений не дарится', async () => { players[100].gameTonWon = 3; assert.equal((await gift(0.5)).error, 'house_money'); players[100].dep = 5; assert.equal((await gift(0.1)).ok, true); delete players[100].gameTonWon; delete players[100].dep; });
await ok('заблокированный вывод, демо, бот, нет игрока — отказ', async () => { players[100].withdrawBlocked = true; assert.equal((await gift(0.1)).error, 'blocked'); delete players[100].withdrawBlocked; players[300].isDemo = true; assert.equal((await gift(0.1, { to: '300' })).error, 'not_found'); delete players[300].isDemo; assert.equal((await gift(0.1, { to: 'bot_1' })).s, 404); });
await ok('20 подарков сразу: не больше баланса и дневного предела', async () => {
  players[100].tons = 3; players[200].tons = 0; const rs = await Promise.all(Array.from({ length: 20 }, () => gift(1))); assert.equal(rs.filter((r) => r.ok).length, 3); assert.equal(players[100].tons, 0); assert.equal(players[200].tons, 3);
  players[100].tons = 50; players[200].tons = 0; const r2 = await Promise.all(Array.from({ length: 20 }, () => gift(2))); const day = (await pool.query("SELECT sum(gram)::float s FROM kingdom_gram_gifts WHERE status='done'")).rows[0].s;
  assert.ok(day <= 10); assert.ok(r2.some((r) => r.error === 'day_limit')); assert.equal(sum(), 50);
});
await ok('баланс виден только самому дарителю', async () => { const v = await call('300', '/100'); assert.ok(!JSON.stringify(v).includes('50')); assert.equal(v.gift.balance, 0); });
await ok('выключено — кнопки и счёта нет', async () => {
  const off = createKingdom({ db: { pool, getPlayer: (id) => players[id], getPlayerBuildings: () => [] }, ownedSkins: async () => [], buildingIcon: () => '', goldFrozen: () => false, knownBuilding: () => false, gardenImg: () => null, gifts: { on: false } });
  const a = express(); a.use(express.json()); a.use((r, _s, nx) => { r.telegramId = '100'; nx(); }, off.router); const s2 = a.listen(0); const u = `http://127.0.0.1:${s2.address().port}`;
  assert.equal((await (await fetch(u + '/200')).json()).gift, null);
  assert.equal((await (await fetch(u + '/200/gift', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"gram":1,"key":"abcdefgh"}' })).json()).error, 'gifts_off'); s2.close();
});
await ok('рейтинг лайков: порядок, равенство, скрытые', async () => {
  await pool.query('TRUNCATE kingdom_likes, kingdom_views');
  await pool.query("INSERT INTO kingdom_likes (from_tid, to_tid, created_at) VALUES ('1','A',now()),('2','A',now()),('1','B',now()-interval '1 hour'),('2','B',now()-interval '1 hour'),('1','C',now()),('1','H',now()),('2','H',now()),('3','H',now())");
  await pool.query("INSERT INTO kingdom_views (tid, hidden) VALUES ('H', true), ('C', false)");
  assert.deepEqual((await likesTop(pool)).map((r) => r.id + r.n), ['B2', 'A2', 'C1']);
  await pool.query("UPDATE kingdom_views SET hidden = false WHERE tid = 'H'"); assert.equal((await likesTop(pool))[0].id, 'H');
});
console.log(`ИТОГО ${n} из ${n}`); srv.close(); await pool.end();