// Головоломки перед минтом NFT-скинов Royal Tap (слово Олега 14.12.2026): пока не решена, игра не выдаёт подписанный
// запрос на минт (routes/nft-mint.js), а без него сервис минта NFT не выпускает. Прямая ссылка замок не обходит.
// Ответ у каждого игрока свой, хранится и проверяется только здесь. Черновик всех семи: tapper/nft-golovolomki.md (ноутбук Олега).
// READY - скины, для которых головоломка уже есть в игре. Остальные закрыты: откроются, когда их добавят.
// Выключить замок совсем (минт как был до 14.12): NFT_PUZZLES=off в docker-compose.yml.
import crypto from 'node:crypto';

export const READY = new Set(['ice']);
// Олег 18.12.2026: минт начиная с Киберпанка - без головоломок (лёд и готика по-прежнему с замком).
export const NO_PUZZLE = new Set(['cyber', 'zone', 'atlantis', 'coast', 'istanbul']);
export const puzzlesOn = () => process.env.NFT_PUZZLES !== 'off';
const WARM_MS = 4500;                     // шар греют 5 с, запас на сеть
const FREE_FAILS = 2, PAUSE_S = 30, HARD_FAILS = 5, HARD_S = 3600;

// Лёд: 4 разных луча снежинки из 6 (0 - верхний, дальше по часовой). Подряд по кругу не даём - это угадывают.
export function makeIce(rnd = crypto.randomInt) {
  for (;;) {
    const a = [0, 1, 2, 3, 4, 5];
    for (let i = 5; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
    const s = a.slice(0, 4);
    const d = (s[1] - s[0] + 6) % 6;
    if ((d === 1 || d === 5) && (s[2] - s[1] + 6) % 6 === d && (s[3] - s[2] + 6) % 6 === d) continue;
    return s;
  }
}

let ready = null;
function ensure(pool) {
  if (!ready) ready = pool.query(`
    CREATE TABLE IF NOT EXISTS tapper_puzzles (
      tid TEXT NOT NULL, skin TEXT NOT NULL, secret JSONB NOT NULL,
      warm_at TIMESTAMPTZ, shown BOOLEAN NOT NULL DEFAULT false,
      fails INT NOT NULL DEFAULT 0, fails_total INT NOT NULL DEFAULT 0, locked_until TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), solved_at TIMESTAMPTZ,
      PRIMARY KEY (tid, skin)
    )`).catch((e) => { ready = null; throw e; });
  return ready;
}

export async function isSolved(pool, tid, skin) {
  await ensure(pool);
  return !!(await pool.query('SELECT 1 FROM tapper_puzzles WHERE tid=$1 AND skin=$2 AND solved_at IS NOT NULL', [tid, skin])).rowCount;
}

const wait = (r) => (r && r.locked_until ? Math.max(0, Math.ceil((new Date(r.locked_until).getTime() - Date.now()) / 1000)) : 0);

/** op: state | warm | reveal | answer. Одна транзакция, строка игрока заперта: параллельные ответы не обходят паузу. */
export async function puzzle(pool, tid, skin, op, answer) {
  if (!puzzlesOn() || NO_PUZZLE.has(skin)) return { ok: true, ready: true, solved: true };
  if (!READY.has(skin)) return { ok: op === 'state', ready: false, solved: false, error: op === 'state' ? undefined : 'not_ready' };
  await ensure(pool);
  if (op === 'state') {
    const r = (await pool.query('SELECT solved_at, locked_until FROM tapper_puzzles WHERE tid=$1 AND skin=$2', [tid, skin])).rows[0];
    return { ok: true, ready: true, solved: !!(r && r.solved_at), wait: wait(r) };
  }
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('INSERT INTO tapper_puzzles (tid, skin, secret) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [tid, skin, JSON.stringify(makeIce())]);
    const r = (await c.query('SELECT * FROM tapper_puzzles WHERE tid=$1 AND skin=$2 FOR UPDATE', [tid, skin])).rows[0];
    const upd = (set, args = []) => c.query(`UPDATE tapper_puzzles SET ${set} WHERE tid=$1 AND skin=$2`, [tid, skin, ...args]);
    let out;
    if (r.solved_at) out = { ok: true, solved: true };
    else if (wait(r)) out = { ok: false, error: 'locked', wait: wait(r) };
    else if (op === 'warm') { await upd('warm_at=now()'); out = { ok: true }; }
    else if (op === 'reveal') {
      if (!r.warm_at || Date.now() - new Date(r.warm_at).getTime() < WARM_MS) out = { ok: false, error: 'cold' };
      else { await upd('shown=true'); out = { ok: true, rays: r.secret }; }
    } else if (op === 'answer') {
      const a = Array.isArray(answer) ? answer : [];
      if (!r.shown) out = { ok: false, error: 'cold' };
      else if (a.length !== r.secret.length || !a.every((x) => Number.isInteger(x) && x >= 0 && x < 6)) out = { ok: false, error: 'bad_answer' };
      else if (a.every((x, i) => x === r.secret[i])) { await upd('solved_at=now(), fails=0'); out = { ok: true, solved: true }; console.log('[nft-puzzle] решил', tid, skin, 'ошибок', r.fails_total); }
      else {
        const f = r.fails + 1;
        const s = f >= HARD_FAILS ? HARD_S : f > FREE_FAILS ? PAUSE_S : 0;
        await upd('fails=$3, fails_total=fails_total+1, locked_until=CASE WHEN $4::int>0 THEN now()+make_interval(secs=>$4::int) ELSE NULL END', [f >= HARD_FAILS ? 0 : f, s]);
        out = { ok: false, error: 'wrong', wait: s };
      }
    } else out = { ok: false, error: 'bad_op' };
    await c.query('COMMIT');
    return out;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
