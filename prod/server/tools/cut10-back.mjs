// Олег 12.12: добытое после релиза (12:12 → 12:39 UTC, пока шёл полный паёк) урезать в 10 раз. Запуск при ОСТАНОВЛЕННОЙ игре: node cut10-back.mjs [--apply]
import pg from 'pg';
await import('../fair.js'); const { getHeroBonuses, HERO_PROD_KEY, HERO_PRODUCTION_CUT } = await import('../heroes.js');
const APPLY = process.argv.includes('--apply'); const END = Date.parse('2026-12-12T12:39:09Z') / 1000;
const BASE = { gold: 5, food: 20, wood: 10, ore: 10 }; const num = (v) => Number(v) || 0;
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); await c.query('BEGIN');
const { rows } = await c.query("SELECT id, data FROM players WHERE data ? 'newWorldAt' AND (data->>'lastCollectedAt')::numeric > (data->>'newWorldAt')::numeric AND NOT (data ? 'cut10At')" + (APPLY ? ' FOR UPDATE' : ''));
const T = { gold: 0, food: 0, wood: 0, ore: 0 }, B = { ...T }; let n = 0; const show = [];
for (const r of rows) {
  const d = r.data; const min = Math.max(0, Math.min(num(d.lastCollectedAt), END) - num(d.newWorldAt)) / 60; if (min <= 0) continue;
  const h = getHeroBonuses(d.heroes || {}, { artifactInventory: d.artifactInventory || [], researchBonuses: null });
  for (const k of Object.keys(h)) if (HERO_PROD_KEY.test(k)) h[k] /= HERO_PRODUCTION_CUT;   // прежние, неурезанные бонусы
  const res = { ...(d.resources || {}) }; const cut = {};
  for (const k of Object.keys(BASE)) {
    const pct = num(h.all_production_pct) + num(h[k + '_production_pct']) + num(h[k + '_per_worker_pct']) + num(h[k + '_speed_pct']);
    const made = (BASE[k] * (1 + pct / 100) + (num(h[k + '_production_flat']) + num(h.all_production_flat)) / 60) * min;
    B[k] += num(res[k]); cut[k] = Math.min(Math.max(0, num(res[k])), made * 0.9); res[k] = +(num(res[k]) - cut[k]).toFixed(1); T[k] += cut[k];
    cut[k] = Math.round(cut[k]);
  }
  n++; if (r.id === '<ADMIN_TG_ID>' || show.length < 4) show.push([r.id === '<ADMIN_TG_ID>' ? 'Олег' : 'игрок', +min.toFixed(1) + ' мин', 'было', d.resources, 'снято', cut]);
  if (APPLY) await c.query('UPDATE players SET data = $2 WHERE id = $1', [r.id, { ...d, resources: res, cut10At: Math.floor(Date.now() / 1000) }]);
}
await c.query(APPLY ? 'COMMIT' : 'ROLLBACK'); await c.end();
for (const s of show) console.log(JSON.stringify(s));
const f = (o) => Object.entries(o).map(([k, v]) => k + ' ' + Math.round(v)).join(', ');
console.log(APPLY ? 'ПРИМЕНЕНО' : 'вхолостую', '| игроков', n, '| было у них:', f(B), '| снято:', f(T)); process.exit(0);
