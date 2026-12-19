// Разовая срезка «Быстрого отдыха» (12.12.2026, утверждено владельцем): всем с lvl_regen > 0 уровень -> 0, потраченные очки возвращаются.
// Возврат идёт ТОЛЬКО в points (баланс): week_pts (гонка кланов), streak_pts, ref_pending/ref_earned (доля пригласившего), taps не трогаются.
// Запуск (в контейнере тапалки, рядом с кодом):  node tools/regen-nerf-refund.mjs dry | apply | rollback
//   dry      - ничего не пишет, печатает план;
//   apply    - в одной транзакции: бэкап строк в tapper_players_bak_regen_20261212, сброс уровня, возврат очков, запись в журнал tapper_regen_refund
//              (повторный запуск ничего не делает: игроки из журнала пропускаются);
//   rollback - вернуть уровень и снять очки по журналу (только тем, у кого lvl_regen сейчас 0 и запись не откатывалась).
import pg from 'pg';

const mode = process.argv[2] || 'dry';
if (!['dry', 'apply', 'rollback'].includes(mode)) { console.error('режим: dry | apply | rollback'); process.exit(2); }
const cost = (l) => Math.round(2000 * Math.pow(2.6, l));   // как upgCost('regen', l) в routes/tapper.js: base 2000, mult 2.6
const EXPECT = [2000, 5200, 13520, 35152, 91395];
for (let i = 0; i < 5; i++) if (cost(i) !== EXPECT[i]) { console.error('upgCost разошёлся с утверждённой таблицей', i, cost(i)); process.exit(3); }
const refundFor = (lvl) => { let s = 0; for (let i = 0; i < lvl; i++) s += cost(i); return s; };

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const c = await pool.connect();
try {
  await c.query('BEGIN');
  await c.query(`CREATE TABLE IF NOT EXISTS tapper_regen_refund (
    tid TEXT PRIMARY KEY, old_lvl INT NOT NULL, refund BIGINT NOT NULL, points_before BIGINT NOT NULL,
    at TIMESTAMPTZ NOT NULL DEFAULT now(), seen BOOLEAN NOT NULL DEFAULT false, rolled_back BOOLEAN NOT NULL DEFAULT false)`);
  let total = 0, n = 0;
  if (mode === 'rollback') {
    const rows = (await c.query(`SELECT r.tid, r.old_lvl, r.refund FROM tapper_regen_refund r JOIN tapper_players p ON p.tid = r.tid
      WHERE NOT r.rolled_back AND p.lvl_regen = 0 FOR UPDATE OF p, r`)).rows;
    for (const r of rows) {
      await c.query('UPDATE tapper_players SET lvl_regen=$2, points=GREATEST(0, points-$3) WHERE tid=$1', [r.tid, r.old_lvl, r.refund]);
      await c.query('UPDATE tapper_regen_refund SET rolled_back=true WHERE tid=$1', [r.tid]);
      n++; total += Number(r.refund);
    }
    console.log(`ОТКАТ: игроков ${n}, снято очков ${total}`);
  } else {
    const rows = (await c.query(`SELECT tid, lvl_regen, points FROM tapper_players
      WHERE lvl_regen > 0 AND tid NOT IN (SELECT tid FROM tapper_regen_refund) ORDER BY tid FOR UPDATE`)).rows;
    const byLvl = {};
    if (mode === 'apply' && rows.length) {
      await c.query('CREATE TABLE IF NOT EXISTS tapper_players_bak_regen_20261212 AS SELECT * FROM tapper_players WHERE false');
      await c.query('INSERT INTO tapper_players_bak_regen_20261212 SELECT * FROM tapper_players WHERE tid = ANY($1)', [rows.map((r) => r.tid)]);
    }
    for (const r of rows) {
      const refund = refundFor(r.lvl_regen);
      byLvl[r.lvl_regen] = byLvl[r.lvl_regen] || { n: 0, pts: 0 }; byLvl[r.lvl_regen].n++; byLvl[r.lvl_regen].pts += refund;
      total += refund; n++;
      if (mode === 'apply') {
        const u = await c.query('UPDATE tapper_players SET points = points + $2, lvl_regen = 0 WHERE tid = $1 AND lvl_regen = $3', [r.tid, refund, r.lvl_regen]);
        if (u.rowCount !== 1) throw new Error('строка изменилась: ' + r.tid);
        await c.query('INSERT INTO tapper_regen_refund (tid, old_lvl, refund, points_before) VALUES ($1,$2,$3,$4)', [r.tid, r.lvl_regen, refund, r.points]);
      }
    }
    console.log(`${mode === 'apply' ? 'ПРИМЕНЕНО' : 'ПЛАН (dry)'}: игроков ${n}, вернуть очков всего ${total}`);
    console.log('по уровням:', JSON.stringify(byLvl));
  }
  if (mode === 'dry') { await c.query('ROLLBACK'); console.log('dry: ничего не записано'); } else { await c.query('COMMIT'); }
} catch (e) {
  try { await c.query('ROLLBACK'); } catch { /* */ }
  console.error('ОШИБКА, ничего не записано:', e.message); process.exitCode = 1;
} finally { c.release(); await pool.end(); }
