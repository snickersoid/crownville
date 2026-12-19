// Исправление двойного списания 12.12: payout-back (12:39, −100% накопленного) + cut10-back (12:44, −90% ещё раз).
// Должно остаться 10% накопленного → вернуть: всё снятое вторым разом + 10% снятого первым. --apply при остановленной игре.
import pg from 'pg'; import fs from 'fs';
await import('/app/server/fair.js'); const { getHeroBonuses, HERO_PROD_KEY, HERO_PRODUCTION_CUT } = await import('/app/server/heroes.js');
const APPLY = process.argv.includes('--apply'); const END = Date.parse('2026-12-12T12:39:09Z') / 1000; const num = (v) => Number(v) || 0;
const BASE = { gold: 5, food: 20, wood: 10, ore: 10 }, RES = Object.keys(BASE);
const first = JSON.parse(fs.readFileSync('/app/server/data/payout-back-1212.json', 'utf8'));
const pre = fs.readFileSync('/tmp/pre2.jsonl', 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); // игроки перед вторым списанием
const back = {}; const sum = () => ({ gold: 0, food: 0, wood: 0, ore: 0 }); const A = sum(), B = sum();
for (const [id, x] of Object.entries(first)) { back[id] = back[id] || sum(); for (const k of RES) { const v = num(x.take?.[k]) * 0.1; back[id][k] += v; A[k] += v; } }
let second = 0;
for (const { id, data: d } of pre) {
  if (!d.newWorldAt || !(num(d.lastCollectedAt) > num(d.newWorldAt))) continue;
  const min = Math.max(0, Math.min(num(d.lastCollectedAt), END) - num(d.newWorldAt)) / 60; if (min <= 0) continue; second++;
  const h = getHeroBonuses(d.heroes || {}, { artifactInventory: d.artifactInventory || [], researchBonuses: null });
  for (const k of Object.keys(h)) if (HERO_PROD_KEY.test(k)) h[k] /= HERO_PRODUCTION_CUT;
  back[id] = back[id] || sum();
  for (const k of RES) {
    const pct = num(h.all_production_pct) + num(h[k + '_production_pct']) + num(h[k + '_per_worker_pct']) + num(h[k + '_speed_pct']);
    const made = (BASE[k] * (1 + pct / 100) + (num(h[k + '_production_flat']) + num(h.all_production_flat)) / 60) * min;
    const t = Math.min(Math.max(0, num(d.resources?.[k])), made * 0.9); back[id][k] += t; B[k] += t;
  }
}
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); await c.query('BEGIN'); let n = 0;
for (const [id, b] of Object.entries(back)) {
  const r = (await c.query('SELECT data FROM players WHERE id=$1' + (APPLY ? ' FOR UPDATE' : ''), [id])).rows[0]; if (!r || r.data.cut10Fixed) continue;
  const res = { ...r.data.resources }; for (const k of RES) res[k] = +(num(res[k]) + b[k]).toFixed(1); n++;
  if (id === '<ADMIN_TG_ID>') console.log('Олег: сейчас', JSON.stringify(r.data.resources), '→', JSON.stringify(res));
  if (APPLY) await c.query('UPDATE players SET data=$2 WHERE id=$1', [id, { ...r.data, resources: res, cut10Fixed: true }]);
}
await c.query(APPLY ? 'COMMIT' : 'ROLLBACK'); await c.end(); const f = (o) => RES.map((k) => k + ' ' + Math.round(o[k])).join(', ');
console.log(APPLY ? 'ПРИМЕНЕНО' : 'вхолостую', '| игроков', n, '(первое списание', Object.keys(first).length + ', второе', second + ') | вернуть второе:', f(B), '| 10% первого:', f(A)); process.exit(0);
