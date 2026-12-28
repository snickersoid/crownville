// Головоломки перед минтом NFT-скинов Royal Tap (слово Олега 14.12.2026): пока не решена, игра не выдаёт подписанный
// запрос на минт (routes/nft-mint.js), а без него сервис минта NFT не выпускает. Прямая ссылка замок не обходит.
// Ответ у каждого игрока свой, хранится и проверяется только здесь. Черновик всех семи: tapper/nft-golovolomki.md (ноутбук Олега).
// READY - скины, для которых головоломка уже есть в игре. Остальные закрыты: откроются, когда их добавят.
// Выключить замок совсем (минт как был до 14.12): NFT_PUZZLES=off в docker-compose.yml.
import crypto from 'node:crypto';

// Новый скин сначала включают переменной NFT_PUZZLES_EXTRA=goth (стейдж), на проде - в день выхода его ролика.
export const READY = new Set(['ice', ...(process.env.NFT_PUZZLES_EXTRA || '').split(',').map((x) => x.trim()).filter((x) => x === 'goth' || x === 'cyber' || x === 'zone')]); // CYBERPUZ-2012: + cyber; ZONEPUZ-2612: + zone
// Олег 18.12.2026: минт начиная с Киберпанка - без головоломок (лёд и готика по-прежнему с замком).
export const NO_PUZZLE = new Set(['atlantis', 'coast', 'istanbul']); // 27.12 (Олег 26.12): зона — с головоломкой «Слушай треск»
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

// Готика: глаза моргают тремя сериями, на НАРУЖНОМ стекле двери остаётся ряд точек. Хозяин глаз сидит за стеклом и видит ряд
// с другой стороны, поэтому верный стук - серии в обратном порядке. Первая и последняя разные, иначе подошёл бы и ряд «как есть».
export function makeGoth(rnd = crypto.randomInt) {
  // 15.12 (Олег): ряды из роликов «Это не я» / «Свечи под водой» (ответы 2-1-3 и 3-1-2) никому не выдаём - видео учит принципу, а не коду.
  const SHOWN = new Set(['2,1,3', '3,1,2']);
  for (;;) { const s = [1 + rnd(4), 1 + rnd(4), 1 + rnd(4)]; if (s[0] !== s[2] && !SHOWN.has(s.join(','))) return s; }
}

// Кибер «Взлом ядра» (Олег 20.12, CYBERPUZ-2012). Три замка подряд:
// 1) не трогать ядро 10 с — в помехах мелькают 4 бирюзовых знака из 8 и 3 малиновых ложных; порядок задаёт ЯРКОСТЬ, а не время показа;
// 2) свести кольцо: закрепить 4 знака под «оком» в этом порядке — сервер проверяет и только тогда отдаёт ритм;
// 3) простучать ритм «ока» (5 вспышек, коротко=0 / долго=1). Ошибка на любом шаге — ядро перезагружается с новым секретом;
// 3 ошибки — ядро закрыто на сутки. Разгадку в посты и граф не писать.
export function makeCyber(rnd = crypto.randomInt) {
  const a = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 7; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  for (;;) {
    const r = Array.from({ length: 5 }, () => rnd(2));
    const ones = r.reduce((x, y) => x + y, 0);
    if (ones >= 2 && ones <= 3) return { g: a.slice(0, 4), d: a.slice(4, 7), r, st: 1 };
  }
}
function cyberFlashes(sec, rnd = crypto.randomInt) {
  const L = [100, 80, 62, 46];                       // яркость, % — первый знак самый яркий
  const it = [...sec.g.map((g, i) => ({ g, c: 1, l: L[i] })), ...sec.d.map((g) => ({ g, c: 0, l: 55 + rnd(45) }))];
  for (let i = it.length - 1; i > 0; i--) { const j = rnd(i + 1); [it[i], it[j]] = [it[j], it[i]]; }
  return it.map((x) => ({ ...x, x: 22 + rnd(57), y: 24 + rnd(53) })); // место в % от ядра
}
const CYBER_FAILS = 3, CYBER_LOCK_S = 24 * 3600;

// Аномальная зона «Слушай треск» (Олег 23.12/26.12, ZONEPUZ-2612). Три невидимые аномалии на поле, у каждого игрока свои.
// Места уходят на телефон (как лучи льда): издалека гиря клонится к ближней, вблизи трещит, на треске надо замереть.
// Ответ — точки, где игрок выстоял; сервер сверяет с секретом. Срыв с удержания — op 'fail', обычные паузы.
// Разгадку в посты и граф не писать.
export function makeZone(rnd = crypto.randomInt) {
  for (;;) {
    const p = Array.from({ length: 3 }, () => [12 + rnd(77), 14 + rnd(60)]);  // %, низ поля (старт гири) свободен
    const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) >= 25;
    if (far(p[0], p[1]) && far(p[1], p[2]) && far(p[0], p[2]) && p.every((q) => Math.hypot(q[0] - 50, q[1] - 84) >= 22)) return p;
  }
}
const ZONE_R = 11;   // % — насколько точка игрока может отстоять от аномалии

// secret = верный ответ; show - что получает телефон; okNum - допустимые числа в ответе; warm - нужен ли прогрев шара.
const KIND = {
  ice: { make: makeIce, warm: true, show: (s) => ({ rays: s }), okNum: (x) => x >= 0 && x < 6 },
  goth: { make: makeGoth, warm: false, show: (s) => ({ row: [...s].reverse() }), okNum: (x) => x >= 1 && x <= 4, hint: true },
  cyber: { make: makeCyber, warm: true, warmMs: 9500, show: (s) => (s.st === 2 ? { stage: 2, rhythm: s.r } : { stage: 1, flashes: cyberFlashes(s) }), multi: true },
  zone: { make: makeZone, warm: false, show: (s) => ({ pts: s }), zone: true }, // ZONEPUZ-2612
};
const HINT_FAILS = 5, HINT_MS = 24 * 3600 * 1000;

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
  const K = KIND[skin];
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('INSERT INTO tapper_puzzles (tid, skin, secret) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [tid, skin, JSON.stringify(K.make())]);
    const r = (await c.query('SELECT * FROM tapper_puzzles WHERE tid=$1 AND skin=$2 FOR UPDATE', [tid, skin])).rows[0];
    const upd = (set, args = []) => c.query(`UPDATE tapper_puzzles SET ${set} WHERE tid=$1 AND skin=$2`, [tid, skin, ...args]);
    // вторая подсказка: после пяти ошибок или через сутки
    const hint = (fails) => (K.hint && (fails >= HINT_FAILS || Date.now() - new Date(r.created_at).getTime() > HINT_MS) ? { hint: true } : {});
    let out;
    if (r.solved_at) out = { ok: true, solved: true };
    else if (wait(r)) out = { ok: false, error: 'locked', wait: wait(r), ...hint(r.fails_total) };
    else if (op === 'warm') { await upd('warm_at=now()'); out = { ok: true }; }
    else if (op === 'reveal') {
      if (K.warm && !(K.multi && r.secret.st === 2) && (!r.warm_at || Date.now() - new Date(r.warm_at).getTime() < (K.warmMs || WARM_MS))) out = { ok: false, error: 'cold' };
      else { await upd('shown=true'); out = { ok: true, ...K.show(r.secret), ...hint(r.fails_total) }; }
    } else if (K.zone && (op === 'answer' || op === 'fail')) { // ZONEPUZ-2612
      const bump = async () => {
        const f = r.fails + 1;
        const s = f >= HARD_FAILS ? HARD_S : f > FREE_FAILS ? PAUSE_S : 0;
        await upd('fails=$3, fails_total=fails_total+1, locked_until=CASE WHEN $4::int>0 THEN now()+make_interval(secs=>$4::int) ELSE NULL END', [f >= HARD_FAILS ? 0 : f, s]);
        return s;
      };
      const a = Array.isArray(answer) ? answer : [];
      if (!r.shown) out = { ok: false, error: 'cold' };
      else if (op === 'fail') out = { ok: false, error: 'wrong', wait: await bump() };
      else if (a.length !== 3 || !a.every((q) => Array.isArray(q) && q.length === 2 && q.every((v) => Number.isFinite(v) && v >= 0 && v <= 100))) out = { ok: false, error: 'bad_answer' };
      else {
        const used = new Set();
        const hit = a.every((q) => { const i = r.secret.findIndex((s, k) => !used.has(k) && Math.hypot(s[0] - q[0], s[1] - q[1]) <= ZONE_R); if (i < 0) return false; used.add(i); return true; });
        if (hit) { await upd('solved_at=now(), fails=0'); out = { ok: true, solved: true }; console.log('[nft-puzzle] решил', tid, skin, 'ошибок', r.fails_total); }
        else out = { ok: false, error: 'wrong', wait: await bump() };
      }
    } else if (op === 'answer' && K.multi) { // CYBERPUZ-2012
      const a = Array.isArray(answer) ? answer : [];
      const sec = r.secret;
      const st2 = sec.st === 2;
      const want = st2 ? sec.r : sec.g;
      const okNum = st2 ? (x) => x === 0 || x === 1 : (x) => x >= 0 && x < 8;
      if (!r.shown) out = { ok: false, error: 'cold' };
      else if (a.length !== want.length || !a.every((x) => Number.isInteger(x) && okNum(x))) out = { ok: false, error: 'bad_answer' };
      else if (a.every((x, i) => x === want[i])) {
        if (st2) { await upd('solved_at=now(), fails=0'); out = { ok: true, solved: true }; console.log('[nft-puzzle] решил', tid, skin, 'ошибок', r.fails_total); }
        else { await upd('secret=$3', [JSON.stringify({ ...sec, st: 2 })]); out = { ok: true, stage: 2, rhythm: sec.r }; }
      } else {
        const f = r.fails + 1;
        const lockS = f >= CYBER_FAILS ? CYBER_LOCK_S : 0;
        await upd('secret=$3, shown=false, warm_at=NULL, fails=$4, fails_total=fails_total+1, locked_until=CASE WHEN $5::int>0 THEN now()+make_interval(secs=>$5::int) ELSE NULL END',
          [JSON.stringify(K.make()), f >= CYBER_FAILS ? 0 : f, lockS]);
        out = { ok: false, error: 'wrong', reboot: true, wait: lockS, left: f >= CYBER_FAILS ? 0 : CYBER_FAILS - f };
      }
    } else if (op === 'answer') {
      const a = Array.isArray(answer) ? answer : [];
      if (!r.shown) out = { ok: false, error: 'cold' };
      else if (a.length !== r.secret.length || !a.every((x) => Number.isInteger(x) && K.okNum(x))) out = { ok: false, error: 'bad_answer' };
      else if (a.every((x, i) => x === r.secret[i])) { await upd('solved_at=now(), fails=0'); out = { ok: true, solved: true }; console.log('[nft-puzzle] решил', tid, skin, 'ошибок', r.fails_total); }
      else {
        const f = r.fails + 1;
        const s = f >= HARD_FAILS ? HARD_S : f > FREE_FAILS ? PAUSE_S : 0;
        await upd('fails=$3, fails_total=fails_total+1, locked_until=CASE WHEN $4::int>0 THEN now()+make_interval(secs=>$4::int) ELSE NULL END', [f >= HARD_FAILS ? 0 : f, s]);
        out = { ok: false, error: 'wrong', wait: s, ...hint(r.fails_total + 1) };
      }
    } else out = { ok: false, error: 'bad_op' };
    await c.query('COMMIT');
    return out;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
