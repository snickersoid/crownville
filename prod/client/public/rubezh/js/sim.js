// «Рубеж»: deterministic battle. No DOM, clock, engine randomness or trigonometry: only + - * / sqrt floor min max abs imul.
// The same file runs in the browser, in the server worker and in the tools.
/**
 * sim = createSim(setup); sim.step(dir) 30 times per second; dir 0 = stand, 1..32 = DIRS (world space).
 *
 * sim.state (live objects, read only for others; typed arrays are indexed by slot, always check `on[i]`):
 *   tick, time (s), phase 'play'|'midnight'|'end', wave 0..5, clock (minutes, 1080..1440, see clockMinutes),
 *   night 1..7, kills, giants, purse (carried coins), coinsEarned, ring (radius of the midnight light, m)
 *   tree    {x,z,hp,max,lit,waveT (ticks to the next warm wave)}
 *   lord    {x,z,px,pz, fx,fz (unit facing), vx,vz (m/s), hp,max, stun (ticks left, >0 = on the ground),
 *            safe (ticks of invulnerability), hitT (tick of the last lance strike), hx,hz (direction of that strike)}
 *            px,pz = position on the previous tick, for interpolation (the same in enemies and allies)
 *   enemies {hi (iterate i<hi), alive, on, kind (0 grunt 1 runner 2 shield 3 necro 4 morak 5 king 6 surmag),
 *            x,z,px,pz, fx,fz (unit facing), hp,max, st (0 walk, 1 attack, 2 waits in the queue),
 *            hitT (tick when the last attack swing began; a big one lands SLAM_WIND ticks later),
 *            slow (ticks left: frozen tint), hurtT (tick of the last wound: show the HP bar for ~2 s), gen, route}
 *   allies  {hi, on, role (0 archer of the retinue, 1 archer in a tower, 2 knight), x,z,px,pz,fx,fz, hp,max,
 *            st (0 stand, 1 move, 2 attack), hitT (tick of the last shot or blow), born (tick of recruiting),
 *            tower (0..3), slot (retinue slot; in a tower the index of TOWER_SLOTS), lvl (barracks level at that moment)}
 *            an archer in a tower has the coordinates of its platform place; height = TOWER_H[towers[tower].level]
 *   coins   {hi, on, x,z (where it lies or flies), sx,sz (where it dropped from), v (value), born, fly (1 = magnet)}
 *   shots   {hi, on, kind (0 arrow, 1 tower arrow, 2 frost-fire, 3 necromancer bolt), sx,sy,sz (start), x,y,z (end), t0, len (ticks)}
 *   towers  [{id,x,z,level 0..3,men 0..4}]
 *   gates   [{id,x,z,axis,built,hp,max,broken,open (a friend stands near, swing the gate), hurtT}]
 *   treasury {x,z,built,amount,cap}   forge {built}   townhall {built}   barracks {level 1..3}   weapon 0..3
 *   plots   [{i,id,kind,icon,x,z,half, on (visible and usable), cost (0 = free pad), left (coins still to pay),
 *            fill (0..1), level, n (people in the next batch), full (nobody can be added), inside (lord stands on it)}]  order = PLOTS
 *   counts  counters for the quest chain; quest {i,id,plot,have,n,done} i = -1 when all is done;
 *   hint    {plot (id or null), kind 'quest'|'help'|'coins'|'treasury'|'gate', x,z}  where the green arrow points;
 *           from evening 2 on also 'hold' (stand behind the pressed gate), 'wolves' (meet them at the palisade), 'storm' (6 s after its horn: the weaker gate); 'ram' = the opening of the gate
 *   basilisk {on,x,z,fx,fz,t (tick of the flight),len,left (flights by plan)}
 *   retinue (archers around the lord), retinueMax, knights
 *   -- rules v2 --
 *   goal    {plot (id or null), kind, level, cost, left, n}  what to save for: the pad of the quest, after the chain the best late purchase
 *   hint    + need: coins still missing for the goal (0 = enough). New kinds: 'tree' (wolves or a crowd at the tree, x,z = the nearest one),
 *           'fight' (no coins anywhere: the nearest enemy), 'help' as before. A 'coins' target stands still until the heap is collected or 3 s pass
 *   plots   + stage (parts already paid), stages (1 for a usual pad), locked (bought here a moment ago: takes nothing until the lord leaves it),
 *           deny (true after 'deny' in this visit). cost, left and fill are those of the CURRENT part
 *   quest   + cost, left (coins of the current part), stage, stages
 *   enemies + sneak (1 = slips past the gates to the tree, does not fight people), hop (metres above the ground while it jumps over the palisade: add to y)
 *   sneaks (how many such wolves are alive), magnet (radius, m), bells {used, t (ticks of the push left)}
 *   coins.fly: 1 = to the lord, 2 = villagers roll it along the ground to the treasury (to its future place while it is not built)
 *
 * sim.events: array of the last step, cleared by the next one. e.t is the type:
 *   spawn   {i,kind,x,z}                       kill    {i,kind,x,z,fx,fz,big,shatter (midnight light)}
 *   shot    {i (index in shots),kind,x,z,tx,tz,len,lord (a javelin of the lord)}
 *   hit     {i,kind,x,z,dmg,big,src 'lance'|'arrow'|'tower'|'frost'|'knight'|'tree'|'basilisk'}  (basilisk/tree: one per victim every 6 ticks)
 *   lance   {x,z,tx,tz,n} (a javelin too)              slam    {i,kind,x,z,r}
 *   allyHit {i,x,z,dmg}  allyDown {i,role,x,z}  lordHit {dmg}
 *   lordDown {x,z,lost}  lordUp {}
 *   coin    {i,x,z,sx,sz,v}  (a coin jumps out of sx,sz and lands on x,z)      pick {i,v,x,z}
 *   pay     {plot,n,left,x,z}                  plot    {plot,on}  (a pad appeared or went away)
 *   build   {plot,kind,level,x,z}              recruit {plot,n,knights,ids}
 *   garrison {plot,tower,i,men}                collect {n,x,z}  (from the treasury)
 *   gate    {i,hp,dmg}  gateDown {i,x,z}  gateFixed {i,x,z}  repair {i,hp} (twice a second)
 *   treeHit {dmg,hp}  treewave {x,z,r}         wave    {i,hour}  giant {i,kind,x,z} (a Morak or a boss came)
 *   basilisk {phase 'start'|'end',route,x,z}   quest   {id,i,left}
 *   midnight {}                                end     {win,stars}
 *   -- rules v2 --
 *   deny    {plot, why 'men'|'coins'|'full', need, x, z}  once per visit: the pad cannot give anything now
 *   stage   {plot,kind,stage,stages,x,z}  a part of the town hall or of the tree is paid (the last part gives 'build')
 *   kill    also comes with shatter = true for a wolf that has bitten the tree BAL.sneakBites times and melts (no coins)
 *   sneak   {i,n,x,z}   n wolves are about to slip past the gates (about 6 s before the jump)     leap {i,x,z}  one of them jumps over the palisade
 *   bells   {x,z,r}     the tree fell below 50%: once a battle the bells slow the Horde and push it away from the tree
 *   sweep   {i,v,x,z}   a rolled coin came to the treasury
 *   repair  + calm (true = nobody near, fast repair)
 *   -- rules v3 --
 *   state.boss null | {i,kind,hp,max,near (within 20 m of the lord),hit (was ever wounded)}; hint.kind 'boss' (x,z = 5 m before him, tx,tz = the boss)
 *   bosskill {i,kind,x,z} after his 'kill'     bossfall {i,kind,x,z} he is alive at 00:00 and shatters, just before 'midnight'
 *   bag     {i,v,x,z}   from wave 5 on lying coins gather into bags: one coin with a larger v
 *   -- rules v5 --
 *   state.basilisk {age (0 = not called), next (s to the next planned flight, -1 = none), n (flights begun), hits (enemies hit in this flight),
 *                  rescue (true while the rescue of the Legend is unused), left, on, x, z, fx, fz, t, len}
 *   state.relic    {kind ''|'sword'|'shield', n (uses), left (s to ready, 0 = ready), cool (full recharge, s), strikes (close strikes since the last cut), every}
 *   -- amendment A: threats --
 *   enemies.role 0 usual, 1 man of a shield wall, 2 necromancer who raises the fallen, 3 ram bearer, 4 risen one, 5 man of a storm of both gates (R_* in config.js)
 *   state.raiser, state.ram   slot of the living one nearest to the tree, or -1       state.boss.phase 1 | 2
 *   hint.kind 'raiser' | 'ram' (x,z = he, plot null)
 *   threat  {id (of THREATS), i, n (how many came), x, z, first (true once a battle for every id)}
 *   block   {i,x,z}  an arrow broke on a shield wall        raise {i (necromancer), n, x, z, ids}  the fallen stood up
 *   stagger {i,x,z}  a close strike of the lord stopped the ram   phase {i,kind,phase:2,x,z,n}  Surmag: the second phase, n dead rose
 *   result().cause   '' (won or not finished) | 'sneak' | 'gate' | 'open' (no palisade) | 'wall' | 'raiser' | 'ram' | 'storm' | 'boss' | 'tree'
 *   relic    {kind,x,z,r,n (enemies hit),at 'lord'|'gate',i (gate or -1)}    hit.src 'relic'
 *            the shield: no lordDown / gateDown; lordHit or gate of that hit still comes (with the HP after the save), before 'relic'
 *   basilisk + n (number of the flight, from 1), rescue, hits (at 'end')
 *   after 'midnight' nothing is paid, built, recruited, garrisoned, collected or repaired; coins still fly to the lord ('pick') but do not count
 *   result() + relicUses, basilHits
 * sim.advice() -> {tip, n, track, secLeft}: what would have helped. The tip follows result().cause: sneak -> 'side' (n empty towers of the side paths) | 'wolves';
 * raiser, ram, wall, boss, storm -> the same word; gate, open -> 'walls' | 'repair' | 'gate'; tree -> 'spend' | 'garrison' | 'walls' | 'tree' | 'train'; 'spend' (n coins) above 200 coins whatever the cause.
 * track (the training that answers the cause) comes always.
 */
import * as C from './config.js';

export const TICK = C.TICK;
export const MAX_TICKS = C.MAX_TICKS;
export const SLAM_WIND = 18;

// 32 unit vectors, +x first, turning toward +z
const c0 = 1, c1 = 0.980785, c2 = 0.92388, c3 = 0.83147, c4 = 0.707107, c5 = 0.55557, c6 = 0.382683, c7 = 0.19509;
const Q = [[c0, 0], [c1, c7], [c2, c6], [c3, c5], [c4, c4], [c5, c3], [c6, c2], [c7, c1]];
/** DIRS[0] = [0,0]; DIRS[1..32] = unit vectors. */
export const DIRS = [[0, 0]];
for (let q = 0; q < 4; q++) for (let i = 0; i < 8; i++) {
  const a = Q[i][0], b = Q[i][1];
  DIRS.push(q === 0 ? [a, b] : q === 1 ? [0 - b, a] : q === 2 ? [0 - a, 0 - b] : [b, 0 - a]);
}
/** World vector -> 0..32 (0 for a very short one). */
export function dirOf(x, z) {
  if (x * x + z * z < 1e-6) return 0;
  let best = 0, bd = -1e9;
  for (let i = 1; i <= 32; i++) { const d = DIRS[i][0] * x + DIRS[i][1] * z; if (d > bd) { bd = d; best = i; } }
  return best;
}

// retinue: square block around the horse, neat like in a parade; nearest places first; the middle 4 x 4 m is free for the rider
const a1 = 0.72, a2 = 2.35, a3 = 3.55;
export const SLOTS = [
  [a1, a2], [-a2, -a1], [a2, -a1], [-a1, a2], [a1, -a2], [-a2, a1], [a2, a1], [-a1, -a2],
  [a2, a2], [-a2, -a2], [a2, -a2], [-a2, a2],
  [a1, a3], [-a3, -a1], [a3, -a1], [-a1, a3], [a1, -a3], [-a3, a1], [a3, a1], [-a1, -a3],
  [a2, a3], [-a2, a3], [a3, a2], [a3, -a2],
];
const b1 = 1.5, b2 = 4.8, b3 = 4.1;
export const KNIGHT_SLOTS = [
  [b2, b1], [b1, b2], [b2, -b1], [-b1, b2], [b3, b3], [-b2, -b1], [-b1, -b2], [-b2, b1], [b1, -b2], [b3, -b3], [-b3, b3], [-b3, -b3],
];

const CAUSES = ['tree', 'gate', 'open', 'sneak', 'wall', 'raiser', 'ram', 'storm', 'boss'], CS = {};
for (let i = 0; i < CAUSES.length; i++) CS[CAUSES[i]] = i;
// what to train against each reason, for the advice
const WANT = { sneak: 'towers', gate: 'walls', wall: 'lordDmg', raiser: 'archers', ram: 'walls', storm: 'walls', boss: 'lordDmg' };
const B = C.BAL, TH = C.THREAT, KINDS = C.ENEMIES, NE = C.MAX_ENEMIES, NA = C.MAX_ALLIES, NC = C.MAX_COINS, NS = C.MAX_SHOTS;
const LORD = NA;                                    // target code of the lord
const GX0 = -20, GCELL = 1.25, GN = 58;             // grid of enemies: 58 x 58 cells
const sec = (s) => Math.floor(s * C.TPS + 0.5);
const END_TICK = sec(C.BATTLE_END), LAST_TICK = END_TICK + sec(C.MIDNIGHT_LEN);
const NATURAL = C.PLOT_INDEX;

// routes with segment directions and lengths
const ROUTES = C.ROUTES.map((r) => {
  const p = r.pts, sx = [0], sz = [0], len = [0];
  for (let i = 1; i < p.length; i++) {
    const dx = p[i][0] - p[i - 1][0], dz = p[i][1] - p[i - 1][1], l = Math.sqrt(dx * dx + dz * dz);
    sx.push(dx / l); sz.push(dz / l); len.push(l);
  }
  return { p, sx, sz, len, gate: r.gate, last: p.length - 1 };
});

// all units of the battle in the order of appearance
function buildSpawns(night, rnd) {
  const N = C.NIGHTS[night - 1], out = [];
  let id = 0;
  const groups = (g, wi) => {
    const n = g.th ? Math.floor(g.n * (night === g.th ? 1 : g.sneak ? N.wolf * 0.4 : g.late) + 0.5) : g.fixed ? g.n : Math.floor(g.n * (g.horde ? N.hordeN : g.sneak ? N.wolf : N.n) + 0.5);
    const sq = Math.floor((n + g.s - 1) / g.s);
    for (let j = 0, left = n; j < sq; j++) {
      const m = Math.min(left, g.s); left -= m;
      const t = C.WAVE_START[wi] + g.t0 + (sq > 1 ? (g.t1 - g.t0) * j / (sq - 1) : 0);
      const row = g.row || (m > 6 ? 5 : m);
      for (let q = 0; q < (g.pair ? 2 : 1); q++) { const road = g.pair ? q : g.roads[j % g.roads.length]; for (let u = 0; u < m; u++) {
        const inRow = Math.min(row, m - Math.floor(u / row) * row), col = u % row;
        const off = inRow > 1 ? (col / (inRow - 1) * 2 - 1) * Math.min(1, inRow * 0.24) : 0;
        out.push({ at: sec(t), id: id++, kind: g.k, road, sneak: g.sneak ? 1 : 0, lead: g.sneak && u === 0 ? m : 0, role: g.role || 0, th: g.th && u === 0 && q === 0 ? g.th : 0, m: g.pair ? m * 2 : m, hp: (g.hp || 1) * (g.fixed ? 1 : 0.86 + rnd() * 0.28), off: off + (rnd() - 0.5) * 0.16, adv: (g.adv || 0) - Math.floor(u / row) * 0.95 - rnd() * 0.35 });
      } }
    }
  };
  C.WAVES.forEach((w, wi) => w.groups.forEach((g) => groups(g, wi)));
  for (const g of C.THREAT_GROUPS) if (night >= g.th) groups(g, g.w);
  if (N.boss >= 0) out.push({ at: sec(C.WAVE_START[5] + C.BOSS_AT), id: id++, kind: N.boss, sneak: 0, lead: 0, role: 0, th: N.boss === C.E_SURMAG ? 7 : 0, m: 1, road: (rnd() * 2) | 0, hp: N.bossK / N.hp, off: 0, adv: C.BOSS_ADV });
  out.sort((a, b) => a.at - b.at || a.id - b.id);   // total order: ids are unique
  return out;
}

export function createSim(rawSetup) {
  const setup = C.normalizeSetup(rawSetup), D = C.derive(setup), N = C.NIGHTS[setup.night - 1], BA = setup.loadout.basilisk ? C.BASIL[setup.loadout.basilisk.age] : null;
  let rs = (setup.seed ^ 0x5bd1e995) | 0;
  const rnd = () => {                               // mulberry32
    rs = (rs + 0x6d2b79f5) | 0;
    let t = Math.imul(rs ^ (rs >>> 15), 1 | rs);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const spawns = buildSpawns(setup.night, rnd);
  let sp = 0;

  const F = (n) => new Float32Array(n), I = (n) => new Int32Array(n), U = (n) => new Uint8Array(n);
  const E = { hi: 0, alive: 0, on: U(NE), kind: U(NE), x: F(NE), z: F(NE), px: F(NE), pz: F(NE), fx: F(NE), fz: F(NE), hp: F(NE), max: F(NE),
    st: U(NE), hitT: I(NE), slow: I(NE), hurtT: I(NE), gen: I(NE), route: U(NE), sneak: U(NE), hop: F(NE), role: U(NE) };
  const eWp = U(NE), eOff = F(NE), eCd = I(NE), eWind = I(NE), eTgt = I(NE), eInc = F(NE), eIn = U(NE), eRise = I(NE);
  const FN = 96, fX = F(FN), fZ = F(FN), fT = I(FN).fill(-9999), seenTh = U(8);     // places of the last fallen; threats already announced
  let fAt = 0, bossT0 = 0;
  // who is to blame: damage to the tree and to each gate by reason, see blame()
  const treeBy = CAUSES.map(() => 0), gateBy = [CAUSES.map(() => 0), CAUSES.map(() => 0)], fellBy = [0, 0];
  const A = { hi: 0, on: U(NA), role: U(NA), x: F(NA), z: F(NA), px: F(NA), pz: F(NA), fx: F(NA), fz: F(NA), hp: F(NA), max: F(NA),
    st: U(NA), hitT: I(NA), born: I(NA), tower: U(NA), slot: U(NA), lvl: U(NA) };
  const aCd = I(NA), aGen = I(NA);
  const K = { hi: 0, on: U(NC), x: F(NC), z: F(NC), sx: F(NC), sz: F(NC), v: I(NC), born: I(NC), fly: U(NC) };
  const S = { hi: 0, on: U(NS), kind: U(NS), sx: F(NS), sy: F(NS), sz: F(NS), x: F(NS), y: F(NS), z: F(NS), t0: I(NS), len: I(NS) };
  const sTgt = I(NS), sGen = I(NS), sDmg = F(NS), sBlk = U(NS);

  const gateMax = Math.floor(B.gateHp * D.wallK);
  const lord = { x: C.LORD_START.x, z: C.LORD_START.z, px: C.LORD_START.x, pz: C.LORD_START.z, fx: c4, fz: c4, vx: 0, vz: 0,
    hp: D.lordHp, max: D.lordHp, stun: 0, safe: 0, hitT: -99, hx: 1, hz: 0, moved: 0 };
  const st = {
    tick: 0, time: 0, phase: 'play', wave: 0, clock: 1080, night: setup.night, kills: 0, giants: 0, purse: D.startCoins, coinsEarned: 0, ring: 0,
    tree: { x: C.TREE.x, z: C.TREE.z, hp: D.treeHp, max: D.treeHp, lit: false, waveT: 0 },
    lord, enemies: E, allies: A, coins: K, shots: S,
    towers: C.TOWERS.map((t) => ({ id: t.id, x: t.x, z: t.z, level: 0, men: 0 })),
    gates: C.WALLS.map((w) => ({ id: w.id, x: w.gx, z: w.gz, axis: w.axis, built: false, hp: 0, max: gateMax, broken: false, open: false, hurtT: -999 })),
    treasury: { x: C.TREASURY.x, z: C.TREASURY.z, built: false, amount: 0, cap: B.treasuryCap },
    forge: { built: false }, townhall: { built: false }, barracks: { level: 1 }, weapon: 0,
    plots: C.PLOTS.map((p, i) => ({ i, id: p.id, kind: p.kind, icon: p.icon, x: p.x, z: p.z, half: p.half, on: false, cost: 0, left: 0, fill: 0, level: 0, n: 0, full: false, inside: false, stage: 0, stages: p.stages || 1, locked: false, deny: false })),
    counts: { recruits: 0, knights: 0, barracks: 1, t1: 0, t2: 0, t3: 0, t4: 0, g1: 0, g2: 0, g3: 0, g4: 0, wallE: 0, wallS: 0, treasury: 0, forge: 0, weapon: 0, townhall: 0, tree: 0 },
    quest: { i: 0, id: '', plot: '', have: 0, n: 1, done: 0, cost: 0, left: 0, stage: 0, stages: 1 },
    goal: { plot: 'recruit', kind: 'recruit', level: 0, cost: 0, left: 0, n: 0 }, sneaks: 0, magnet: D.magnet, bells: { used: false, t: 0 },
    hint: { plot: 'recruit', kind: 'quest', x: 0, z: 0, tx: 0, tz: 0, need: 0 },
    basilisk: { on: false, x: 0, z: 0, fx: 1, fz: 0, t: 0, len: sec(B.basiliskLen), left: BA ? BA.flights.length : 0, age: BA ? setup.loadout.basilisk.age : 0, next: -1, n: 0, hits: 0, rescue: !!BA && BA.rescue },
    relic: { kind: setup.loadout.relic, n: 0, left: 0, cool: setup.loadout.relic === 'shield' ? C.RELIC.shield.cool : 0, strikes: 0, every: setup.loadout.relic === 'sword' ? C.RELIC.sword.every : 0 },
    retinue: 0, retinueMax: B_RET(1), knights: 0, boss: null, raiser: -1, ram: -1,
  };
  function B_RET(l) { return C.RETINUE_MAX[l - 1]; }
  const plots = st.plots, towers = st.towers, gates = st.gates, tree = st.tree, bas = st.basilisk, rel = st.relic, cnt = st.counts;
  const paid = plots.map(() => 0);
  const questMask = C.QUEST_CHAIN.map(() => false);
  let hold = false, visit = -1, visitT = 0, bought = false, sweepT = 0, sweeping = 0, treeBudget = D.treeHp * B.treeCap, late = '', gateOn = 0, gateOff = 0, coinT = -999, coinX = 0, coinZ = 0;
  const openT = [0, 0];                               // ticks with a broken gate, for the advice
  let ev = [], dwell = 0, dwellPlot = -1, payAcc = 0, lastHurt = -999, built = 0, coinAcc = 0, treAcc = 0, garT = 0,
    win = false, done = false, basRoute = 0, basDist = 0, basStep = 0, basPanic = false, basFixed = -1, basHits = 0, relT = 0;
  const basPlan = BA ? BA.flights.map((f) => ({ at: sec(C.WAVE_START[f.w] + f.at), col: f.column || null })) : [], eBas = U(NE);     // eBas: number of the flight that has burnt him

  // ---------- grid ----------
  const gStart = new Int32Array(GN * GN + 1), gPos = new Int32Array(GN * GN + 1), gItem = new Int32Array(NE), gCell = new Int32Array(NE);
  const cellAt = (v) => { const c = Math.floor((v - GX0) / GCELL); return c < 0 ? 0 : c >= GN ? GN - 1 : c; };
  function buildGrid() {
    gStart.fill(0);
    for (let i = 0; i < E.hi; i++) if (E.on[i]) { const c = cellAt(E.z[i]) * GN + cellAt(E.x[i]); gCell[i] = c; gStart[c + 1]++; }
    for (let c = 0; c < GN * GN; c++) gStart[c + 1] += gStart[c];
    gPos.set(gStart);
    for (let i = 0; i < E.hi; i++) if (E.on[i]) gItem[gPos[gCell[i]]++] = i;
  }

  /** Nearest enemy within r that will not die from the shots already flying; -1 if none. */
  function nearest(x, z, r, fresh) {
    const xa = cellAt(x - r), xb = cellAt(x + r), za = cellAt(z - r), zb = cellAt(z + r);
    let best = -1, bd = r * r;
    for (let cz = za; cz <= zb; cz++) for (let k = gStart[cz * GN + xa], e = gStart[cz * GN + xb + 1]; k < e; k++) {
      const i = gItem[k];
      if (!E.on[i]) continue;
      const dx = E.x[i] - x, dz = E.z[i] - z, d = dx * dx + dz * dz;
      if (d < bd && (!fresh || E.hp[i] > eInc[i])) { bd = d; best = i; }
    }
    return best;
  }

  // ---------- walls ----------
  const inside = (x, z) => x < 13 && z < 13;
  /** 1 when a standing wall separates the points. */
  function walled(x, z, tx, tz) {
    if (gates[0].built && (x < 13) !== (tx < 13)) return true;
    return gates[1].built && (z < 13) !== (tz < 13);
  }
  // keeps a point on its side of the palisade; pass(gateIndex) tells whether the opening is free
  function wallClamp(o, i, ox, oz, r, passE, passS) {
    let x = o.x[i], z = o.z[i];
    if (gates[0].built && z < 13.3) {
      const free = passE && Math.abs(z + 3) < 2 - r * 0.6;
      if (!free) {
        if (ox >= 13) { if (x < 13 + r) x = 13 + r; } else if (x > 13 - r) x = 13 - r;
      }
    }
    if (gates[1].built && x < 13.3) {
      const free = passS && Math.abs(x + 3) < 2 - r * 0.6;
      if (!free) {
        if (oz >= 13) { if (z < 13 + r) z = 13 + r; } else if (z > 13 - r) z = 13 - r;
      }
    }
    o.x[i] = x; o.z[i] = z;
  }
  const P = { x: F(1), z: F(1) };                   // the lord uses the same helpers

  function pushBox(o, i, b, r) {
    const dx = o.x[i] - b.x, dz = o.z[i] - b.z, ax = b.hx + r - Math.abs(dx), az = b.hz + r - Math.abs(dz);
    if (ax <= 0 || az <= 0) return;
    if (ax < az) o.x[i] += dx < 0 ? -ax : ax; else o.z[i] += dz < 0 ? -az : az;
  }
  function pushCircle(o, i, x, z, r) {
    const dx = o.x[i] - x, dz = o.z[i] - z, d2 = dx * dx + dz * dz;
    if (d2 >= r * r) return;
    const d = Math.sqrt(d2) || 1;
    o.x[i] = x + (d2 > 0 ? dx / d : 1) * r; o.z[i] = z + dz / d * r;
  }
  function solids(o, i, r) {
    if (o.x[i] > 14.5 || o.z[i] > 14.5) return;
    const x0 = o.x[i], z0 = o.z[i];
    pushCircle(o, i, tree.x, tree.z, C.TREE.r + r);
    pushBox(o, i, C.BARRACKS, r);
    if (st.townhall.built) pushBox(o, i, C.TOWNHALL, r);
    if (st.forge.built) pushBox(o, i, C.FORGE, r);
    for (let k = 0; k < 4; k++) if (towers[k].level) pushCircle(o, i, towers[k].x, towers[k].z, C.TOWER_R + r);
    // a house that grew over somebody moves him out softly, without a jump
    const dx = o.x[i] - x0, dz = o.z[i] - z0, d2 = dx * dx + dz * dz;
    if (d2 > 0.09) { const k = 0.3 / Math.sqrt(d2); o.x[i] = x0 + dx * k; o.z[i] = z0 + dz * k; }
  }

  // ---------- coins ----------
  function dropCoins(x, z, v, spread, gift) {    // gift: the Basilisk brings the coins to the lord itself
    coinAcc += v * D.coinK;
    let left = Math.floor(coinAcc);
    coinAcc -= left;
    const each = v > 6 ? 2 : 1;
    while (left > 0) { const c = Math.min(each, left); left -= c; putCoin(x, z, c, spread, gift); }
  }
  function putCoin(sx, sz, v, spread, gift) {
    let x = sx + (rnd() - 0.5) * 2 * spread, z = sz + (rnd() - 0.5) * 2 * spread;
    x = Math.max(C.BOUNDS.x0, Math.min(C.BOUNDS.x1, x)); z = Math.max(C.BOUNDS.z0, Math.min(C.BOUNDS.z1, z));
    let i = 0;
    while (i < K.hi && K.on[i]) i++;
    if (i >= NC) {                                  // field is full: the value goes to a random coin
      i = Math.floor(rnd() * NC); K.v[i] += v;
      return;
    }
    if (i === K.hi) K.hi++;
    K.on[i] = 1; K.x[i] = x; K.z[i] = z; K.sx[i] = sx; K.sz[i] = sz; K.v[i] = v; K.born[i] = st.tick; K.fly[i] = gift ? 1 : 0;
    ev.push({ t: 'coin', i, x, z, sx, sz, v });
  }
  function stepCoins() {
    const m2 = D.magnet * D.magnet, tr = st.treasury;
    if (cnt.t2 && st.phase === 'play' && --sweepT <= 0) {      // the oldest forgotten coin rolls to the treasury (before it is built: to its place)
      sweepT = sec(B.sweepEvery);
      let b = -1, bt = st.tick - sec(B.sweepAge);
      if (!tr.built || tr.amount + sweeping < tr.cap) for (let i = 0; i < K.hi; i++) if (K.on[i] && !K.fly[i] && K.born[i] < bt) {
        const dx = lord.x - K.x[i], dz = lord.z - K.z[i];
        if (Math.abs(K.x[i] - tr.x) < 2.6 && Math.abs(K.z[i] - tr.z) < 2.6) continue;
        if (dx * dx + dz * dz > B.sweepFar * B.sweepFar) { b = i; bt = K.born[i]; }
      }
      if (b >= 0) K.fly[b] = 2;
    }
    if (st.wave >= B.bagWave && st.phase === 'play' && st.tick % 3 === 0) bags();
    sweeping = 0;
    for (let i = 0; i < K.hi; i++) {
      if (!K.on[i] || st.tick - K.born[i] < 12) continue;
      const dx = lord.x - K.x[i], dz = lord.z - K.z[i], d2 = dx * dx + dz * dz;
      if (K.fly[i] !== 1) {
        if (d2 <= m2 && lord.stun === 0) K.fly[i] = 1;
        else if (K.fly[i] === 2) { roll(i, tr); continue; } else continue;
      }
      const d = Math.sqrt(d2), v = 13 / C.TPS;
      if (d < 0.75) {
        K.on[i] = 0; if (st.phase === 'play') { st.purse += K.v[i]; st.coinsEarned += K.v[i]; }     // after 00:00 it is only a show
        ev.push({ t: 'pick', i, v: K.v[i], x: K.x[i], z: K.z[i] });
      } else { K.x[i] += dx / d * v; K.z[i] += dz / d * v; }
    }
    while (K.hi > 0 && !K.on[K.hi - 1]) K.hi--;
  }
  const bagN = I(NC);
  function bags() {                                 // each coin slides to the nearest bigger one; too many heaps: they reach farther
    const old = st.tick - sec(B.bagAge), step = B.bagSpeed * TICK * 3;
    let n = 0;
    for (let i = 0; i < K.hi; i++) if (K.on[i] && !K.fly[i] && K.born[i] <= old) bagN[n++] = i;
    const many = n > B.bags, r2 = many ? B.bagFar * B.bagFar : B.bagR * B.bagR;
    for (let a = 0; a < n; a++) {
      const i = bagN[a];
      let b = -1, bd = r2;
      for (let c = 0; c < n; c++) {
        const j = bagN[c];
        if (j === i || !K.on[j] || K.v[j] < K.v[i] || (K.v[j] === K.v[i] && j > i) || (!many && K.v[i] + K.v[j] > B.bagV)) continue;
        const dx = K.x[j] - K.x[i], dz = K.z[j] - K.z[i], d = dx * dx + dz * dz;
        if (d < bd && !walled(K.x[i], K.z[i], K.x[j], K.z[j])) { bd = d; b = j; }
      }
      if (b < 0) continue;
      const d = Math.sqrt(bd);
      if (d > step) { K.x[i] += (K.x[b] - K.x[i]) / d * step; K.z[i] += (K.z[b] - K.z[i]) / d * step; continue; }
      K.on[i] = 0; K.v[b] += K.v[i];
      ev.push({ t: 'bag', i: b, v: K.v[b], x: K.x[b], z: K.z[b] });
    }
  }
  function roll(i, tr) {                            // along the ground, through the gates
    const gx = tr.built ? tr.x : tr.x + (i % 5 - 2) * 0.55, gz = tr.built ? tr.z : tr.z + (i % 7 - 3) * 0.4;
    const p = navPoint(st, K.x[i], K.z[i], gx, gz), dx = p.x - K.x[i], dz = p.z - K.z[i], d = Math.sqrt(dx * dx + dz * dz) || 1, v = Math.min(d, B.sweepSpeed * TICK);
    K.x[i] += dx / d * v; K.z[i] += dz / d * v;
    const ex = gx - K.x[i], ez = gz - K.z[i];
    if (ex * ex + ez * ez > (tr.built ? 0.5 : 0.02)) { sweeping += K.v[i]; return; }
    if (!tr.built) { K.fly[i] = 0; return; }         // lies there and waits for the lord
    K.on[i] = 0; tr.amount += K.v[i];
    ev.push({ t: 'sweep', i, v: K.v[i], x: tr.x, z: tr.z });
  }

  // ---------- damage ----------
  function hurt(i, dmg, src, quiet) {
    if (!E.on[i]) return;
    E.hp[i] -= dmg; E.hurtT[i] = st.tick; if (st.boss && st.boss.i === i) st.boss.hit = true;
    const k = KINDS[E.kind[i]];
    if (!quiet) ev.push({ t: 'hit', i, kind: E.kind[i], x: E.x[i], z: E.z[i], dmg: Math.max(1, Math.floor(dmg + 0.5)), big: !!k.big, src });
    if (E.hp[i] <= 0) kill(i, false, src === 'basilisk');
  }
  function kill(i, shatter, gift) {
    const k = KINDS[E.kind[i]];
    E.on[i] = 0; E.gen[i]++; E.alive--; if (E.sneak[i]) st.sneaks--;
    st.kills++; if (k.big) st.giants++;
    if (!shatter && E.kind[i] <= C.E_SHIELD && E.role[i] !== C.R_RISEN) { fX[fAt] = E.x[i]; fZ[fAt] = E.z[i]; fT[fAt] = st.tick; fAt = (fAt + 1) % FN; }
    ev.push({ t: 'kill', i, kind: E.kind[i], x: E.x[i], z: E.z[i], fx: E.fx[i], fz: E.fz[i], big: !!k.big, shatter });
    if (E.role[i] !== C.R_RISEN && (!shatter || st.phase !== 'play')) dropCoins(E.x[i], E.z[i], k.coin * C.WAVE_COIN[st.wave] * N.coin * (E.role[i] === C.R_STORM ? TH.stormCoin : 1), k.coins ? 4.5 : k.big ? 2.2 : 0.7, gift);
    if (st.boss && st.boss.i === i) { st.boss = null; if (!shatter) ev.push({ t: 'bosskill', i, kind: E.kind[i], x: E.x[i], z: E.z[i] }); }
  }
  /** The boss when he stands within r of a point, or -1. Some of our people aim at him first. */
  function bossIn(x, z, r) {
    if (!st.boss) return -1;
    const i = st.boss.i, dx = E.x[i] - x, dz = E.z[i] - z;
    return dx * dx + dz * dz < r * r ? i : -1;
  }
  function stepBoss() {
    const b = st.boss;
    if (!b) return;
    const dx = E.x[b.i] - lord.x, dz = E.z[b.i] - lord.z, r = b.near ? 24 : 20;
    b.hp = Math.max(0, E.hp[b.i]); b.near = dx * dx + dz * dz < r * r;
  }
  function hurtAlly(i, dmg) {
    if (!A.on[i] || A.role[i] === 1) return;
    A.hp[i] -= dmg;
    ev.push({ t: 'allyHit', i, x: A.x[i], z: A.z[i], dmg: Math.floor(dmg + 0.5) });
    if (A.hp[i] > 0) return;
    A.on[i] = 0; aGen[i]++;
    ev.push({ t: 'allyDown', i, role: A.role[i], x: A.x[i], z: A.z[i] });
    freeSlot(A.role[i], A.slot[i]);
  }
  function hurtLord(dmg) {
    if (lord.stun > 0 || lord.safe > 0) return;
    lord.hp -= dmg; lastHurt = st.tick;
    ev.push({ t: 'lordHit', dmg: Math.floor(dmg + 0.5) });
    if (lord.hp > 0) return;
    if (rel.kind === 'shield' && relT === 0) { lord.hp = lord.max; lord.safe = sec(C.RELIC.shield.safe); dome(lord.x, lord.z, 'lord', -1); return; }
    const lost = Math.floor(st.purse * B.lordLoss);
    lord.hp = 0; lord.stun = sec(B.lordStun); st.purse -= lost;
    ev.push({ t: 'lordDown', x: lord.x, z: lord.z, lost });
    // thrown a couple of metres toward the tree
    const dx = tree.x - lord.x, dz = tree.z - lord.z, d = Math.sqrt(dx * dx + dz * dz) || 1;
    lord.vx = dx / d * 9; lord.vz = dz / d * 9;
    const parts = Math.min(10, lost);
    for (let p = 0, left = lost; p < parts; p++) { const v = Math.floor(left / (parts - p)); left -= v; st.coinsEarned -= v; putCoin(lord.x, lord.z, v, 2.6); }
  }
  /** Why this enemy could do harm: himself when he is a threat, else the way he came in. */
  function blame(i, g) {
    const r = E.role[i];
    if (E.sneak[i]) return CS.sneak;
    if (E.kind[i] >= C.E_KING) return CS.boss;
    if (r === C.R_RISEN || r === C.R_RAISER) return CS.raiser;
    if (r === C.R_RAM) return CS.ram;
    if (g < 0) { const w = ROUTES[E.route[i]].gate; return gates[w].built ? fellBy[w] || CS.gate : CS.open; }
    return r === C.R_WALL ? CS.wall : r === C.R_STORM ? CS.storm : CS.gate;
  }
  function hurtGate(g, dmg, i) {
    const G = gates[g];
    if (!G.built || G.broken) return;
    G.hp -= dmg; G.hurtT = st.tick; gateBy[g][blame(i, g)] += dmg;
    const save = G.hp <= 0 && rel.kind === 'shield' && relT === 0;
    if (save) G.hp = G.max * C.RELIC.shield.gate;
    ev.push({ t: 'gate', i: g, hp: G.hp, dmg: Math.floor(dmg + 0.5) });
    if (save) dome(G.x, G.z, 'gate', g);
    if (G.hp <= 0) { G.hp = 0; G.broken = true;
      const by = gateBy[g]; let all = 0, top = CS.gate;       // a threat is the reason when a quarter of the harm is his
      for (let q = 0; q < by.length; q++) all += by[q];
      for (let q = CS.wall; q < by.length; q++) if (by[q] > all * 0.25 && (top === CS.gate || by[q] > by[top])) top = q;
      fellBy[g] = top; by.fill(0);
      ev.push({ t: 'gateDown', i: g, x: G.x, z: G.z }); }
  }
  /** The Relic shield: everybody near is struck and slowed, then a long recharge. */
  function dome(x, z, at, g) {
    const R = C.RELIC.shield, sl = sec(R.slow), e = { t: 'relic', kind: 'shield', x, z, r: R.r, n: 0, at, i: g };
    rel.n++; relT = sec(R.cool); rel.left = R.cool; ev.push(e);
    for (let i = 0; i < E.hi; i++) if (E.on[i]) {
      const dx = E.x[i] - x, dz = E.z[i] - z, r = R.r + KINDS[E.kind[i]].r;
      if (dx * dx + dz * dz < r * r) { e.n++; if (E.slow[i] < sl) E.slow[i] = sl; hurt(i, R.dmg * N.hp, 'relic'); }
    }
  }
  /** The Relic sword: the third close strike cuts the crowd around, the boss among them. */
  function cut(dmg) {
    const R = C.RELIC.sword, x = lord.x, z = lord.z, r = R.r + 1.3, list = [], b = st.boss ? st.boss.i : -1;
    const xa = cellAt(x - r), xb = cellAt(x + r), za = cellAt(z - r), zb = cellAt(z + r);
    for (let cz = za; cz <= zb; cz++) for (let k = gStart[cz * GN + xa], e = gStart[cz * GN + xb + 1]; k < e; k++) {
      const i = gItem[k];
      if (!E.on[i]) continue;
      const dx = E.x[i] - x, dz = E.z[i] - z, d = i === b ? -9 : Math.sqrt(dx * dx + dz * dz) - KINDS[E.kind[i]].r;   // the boss is first in the list
      if (d > R.r || (i === b && Math.sqrt(dx * dx + dz * dz) - KINDS[E.kind[i]].r > R.r)) continue;
      let p = list.length;
      while (p > 0 && list[p - 1].d > d) p--;
      list.splice(p, 0, { d, i });
      if (list.length > R.max) list.pop();
    }
    rel.n++;
    ev.push({ t: 'relic', kind: 'sword', x, z, r: R.r, n: list.length, at: 'lord', i: -1 });
    for (const h of list) hurt(h.i, dmg * R.k, 'relic');
  }
  function hurtTree(dmg, i) {
    if (tree.hp <= 0) return;
    dmg = Math.min(dmg * B.treeArmor, treeBudget);    // no more than 6% of the tree a second: there is always time to come
    if (dmg < 0.01) return;
    treeBudget -= dmg; treeBy[blame(i, -1)] += dmg;
    tree.hp = Math.max(0, tree.hp - dmg);
    ev.push({ t: 'treeHit', dmg: Math.floor(dmg + 0.5), hp: tree.hp });
    if (!st.bells.used && tree.hp > 0 && tree.hp < tree.max * B.bellsAt) {
      st.bells.used = true; st.bells.t = B.bellsPush;
      ev.push({ t: 'bells', x: tree.x, z: tree.z, r: B.bellsR });
      const sl = sec(B.bellsSlow * D.frostK);
      for (let i = 0; i < E.hi; i++) if (E.on[i]) { const x = E.x[i] - tree.x, z = E.z[i] - tree.z; if (x * x + z * z < B.bellsR * B.bellsR) E.slow[i] = Math.max(E.slow[i], sl); }
    }
    if (bas.rescue && !bas.on && tree.hp < tree.max * B.basiliskTreeHp && tree.hp > 0) { bas.rescue = false; flight(true); }
  }

  // ---------- people ----------
  function freeSlot(role, slot) {                   // the farthest man takes the place, the block stays dense
    if (role === 1) return;
    let far = -1;
    for (let i = 0; i < A.hi; i++) if (A.on[i] && A.role[i] === role && A.slot[i] > slot && (far < 0 || A.slot[i] > A.slot[far])) far = i;
    if (far >= 0) A.slot[far] = slot;
  }
  function addAlly(role, x, z) {
    let i = 0;
    while (i < NA && A.on[i]) i++;
    if (i >= NA) return -1;
    if (i >= A.hi) A.hi = i + 1;
    let slot = 0;
    for (let k = 0; k < A.hi; k++) if (A.on[k] && A.role[k] === role && k !== i) slot++;
    A.on[i] = 1; A.role[i] = role; A.x[i] = A.px[i] = x; A.z[i] = A.pz[i] = z; A.fx[i] = c4; A.fz[i] = c4;
    A.max[i] = A.hp[i] = role === 2 ? B.knightHp * D.knightK : D.archerHp * (1 + 0.25 * (st.barracks.level - 1));
    A.st[i] = 0; A.hitT[i] = -99; A.born[i] = st.tick; A.tower[i] = 0; A.slot[i] = slot; A.lvl[i] = st.barracks.level; aCd[i] = 8 + (i * 5) % 17;
    return i;
  }
  function countPeople() {
    let r = 0, k = 0;
    for (let i = 0; i < A.hi; i++) if (A.on[i]) { if (A.role[i] === 0) r++; else if (A.role[i] === 2) k++; }
    st.retinue = r; st.knights = k; st.retinueMax = B_RET(st.barracks.level);
  }

  /** An arrow at a shield wall from the front breaks; from the side it hits as usual. */
  function blocked(kind, x, z, i, byLord) {
    if (kind > 2 || byLord || E.role[i] !== C.R_WALL) return false;
    const dx = x - E.x[i], dz = z - E.z[i];
    return dx * E.fx[i] + dz * E.fz[i] > TH.wallFront * Math.sqrt(dx * dx + dz * dz);
  }
  function shoot(kind, x, y, z, i, dmg, byLord) {
    const blk = blocked(kind, x, z, i, byLord); if (blk) dmg *= TH.wallArrow;
    let s = 0;
    while (s < NS && S.on[s]) s++;
    if (s >= NS) { if (kind < 3) hurt(i, dmg, 'arrow'); return; }
    if (s >= S.hi) S.hi = s + 1;
    const lordT = kind === 3 && i === LORD, tx = kind < 3 ? E.x[i] : lordT ? lord.x : A.x[i], tz = kind < 3 ? E.z[i] : lordT ? lord.z : A.z[i];
    const dx = tx - x, dz = tz - z, d = Math.sqrt(dx * dx + dz * dz), len = Math.max(4, Math.floor(d / (kind === 3 ? 11 : 24) * C.TPS));
    S.on[s] = 1; S.kind[s] = kind; S.sx[s] = x; S.sy[s] = y; S.sz[s] = z; S.x[s] = tx; S.z[s] = tz; S.t0[s] = st.tick; S.len[s] = len;
    S.y[s] = kind < 3 ? KINDS[E.kind[i]].h * 0.6 : 1.1;
    sTgt[s] = i; sDmg[s] = dmg; sBlk[s] = blk ? 1 : 0; sGen[s] = kind < 3 ? E.gen[i] : lordT ? 0 : aGen[i];
    if (kind < 3) eInc[i] += dmg;
    ev.push({ t: 'shot', i: s, kind, x, z, tx, tz, len, lord: !!byLord });
  }
  function stepShots() {
    for (let s = 0; s < S.hi; s++) {
      if (!S.on[s]) continue;
      const i = sTgt[s], k = S.kind[s];
      const alive = k < 3 ? E.on[i] && E.gen[i] === sGen[s] : i === LORD || (A.on[i] && aGen[i] === sGen[s]);
      if (alive) { if (k < 3) { S.x[s] = E.x[i]; S.z[s] = E.z[i]; } else if (i !== LORD) { S.x[s] = A.x[i]; S.z[s] = A.z[i]; } else { S.x[s] = lord.x; S.z[s] = lord.z; } }
      if (st.tick - S.t0[s] < S.len[s]) continue;
      S.on[s] = 0;
      if (k === 3) { if (alive) { if (i === LORD) hurtLord(sDmg[s]); else hurtAlly(i, sDmg[s]); } continue; }
      if (alive) { eInc[i] = Math.max(0, eInc[i] - sDmg[s]); if (sBlk[s]) ev.push({ t: 'block', i, x: E.x[i], z: E.z[i] }); hurt(i, sDmg[s], k === 0 ? 'arrow' : 'tower'); }
      if (k === 2) splash(S.x[s], S.z[s], B.towerSplash, sDmg[s] * B.towerSplashK * D.frostK, i, sec(B.towerSlow * D.frostK));
    }
    while (S.hi > 0 && !S.on[S.hi - 1]) S.hi--;
  }
  function splash(x, z, r, dmg, not, slow) {
    const xa = cellAt(x - r), xb = cellAt(x + r), za = cellAt(z - r), zb = cellAt(z + r);
    for (let cz = za; cz <= zb; cz++) for (let k = gStart[cz * GN + xa], e = gStart[cz * GN + xb + 1]; k < e; k++) {
      const i = gItem[k];
      if (!E.on[i]) continue;
      const dx = E.x[i] - x, dz = E.z[i] - z;
      if (dx * dx + dz * dz > r * r) continue;
      if (E.slow[i] < slow) E.slow[i] = slow;
      if (i !== not) hurt(i, dmg, 'frost');
    }
  }

  function stepLord(dir) {
    lord.px = lord.x; lord.pz = lord.z; if (dir > 0) lord.moved++;
    if (lord.safe > 0) lord.safe--;
    let wx = 0, wz = 0, mix = 0.24;
    if (lord.stun > 0) {
      lord.stun--; mix = 0.12;
      if (lord.stun === 0) { lord.hp = lord.max; lord.safe = 45; ev.push({ t: 'lordUp' }); }
    } else {
      const d = DIRS[dir]; wx = d[0] * B.lordSpeed; wz = d[1] * B.lordSpeed;
      if (dir > 0) {
        const fx = lord.fx + (d[0] - lord.fx) * 0.25 + 1e-4, fz = lord.fz + (d[1] - lord.fz) * 0.25, l = Math.sqrt(fx * fx + fz * fz) || 1;
        lord.fx = fx / l; lord.fz = fz / l;
      }
      if (st.tick - lastHurt > B.lordRegenDelay * C.TPS) lord.hp = Math.min(lord.max, lord.hp + B.lordRegen * TICK * (lord.max / B.lordHp));
    }
    lord.vx += (wx - lord.vx) * mix; lord.vz += (wz - lord.vz) * mix;
    P.x[0] = Math.max(C.BOUNDS.x0, Math.min(C.BOUNDS.x1, lord.x + lord.vx * TICK));
    P.z[0] = Math.max(C.BOUNDS.z0, Math.min(C.BOUNDS.z1, lord.z + lord.vz * TICK));
    solids(P, 0, 0.55);
    if (P.x[0] > 13 || P.z[0] > 13) for (const h of C.HEDGEHOGS) pushCircle(P, 0, h[0], h[1], 1.5);
    wallClamp(P, 0, lord.x, lord.z, 0.6, true, true);
    lord.x = P.x[0]; lord.z = P.z[0];

    // lance: strikes up to three nearest ones, a javelin flies at the far one
    if (lord.stun > 0 || st.phase !== 'play' || st.tick - lord.hitT < B.lanceCd * C.TPS) return;
    let n = 0, fx = 0, fz = 0;
    const x = lord.x, z = lord.z, r = B.javelinRange + 0.9, hitList = [];
    const xa = cellAt(x - r), xb = cellAt(x + r), za = cellAt(z - r), zb = cellAt(z + r);
    for (let cz = za; cz <= zb; cz++) for (let k = gStart[cz * GN + xa], e = gStart[cz * GN + xb + 1]; k < e; k++) {
      const i = gItem[k];
      if (!E.on[i]) continue;
      const dx = E.x[i] - x, dz = E.z[i] - z, d = Math.sqrt(dx * dx + dz * dz) - KINDS[E.kind[i]].r;
      if (d > (hitList.length && hitList[0].d <= B.lanceRange ? B.lanceRange : B.javelinRange) || E.hp[i] <= eInc[i]) continue;
      let p = hitList.length;
      while (p > 0 && hitList[p - 1].d > d) p--;
      hitList.splice(p, 0, { d, i });
      if (hitList.length > B.lanceHits) hitList.pop();
    }
    // the boss comes first, unless somebody small is at the horse and he is far; then the ram and the necromancer
    const mark = (i, r) => { if (i < 0 || !E.on[i]) return -1; const dx = E.x[i] - x, dz = E.z[i] - z; return dx * dx + dz * dz < r * r ? i : -1; };
    for (const bi of [mark(st.raiser, B.javelinRange), mark(st.ram, B.javelinRange), bossIn(x, z, B.javelinRange + 1.2)]) if (bi >= 0) {
      const dx = E.x[bi] - x, dz = E.z[bi] - z, d = Math.sqrt(dx * dx + dz * dz) - KINDS[E.kind[bi]].r;
      if (d <= B.lanceRange || (d <= B.javelinRange && !(hitList.length && hitList[0].d <= B.lanceRange))) {
        const p = hitList.findIndex((h) => h.i === bi);
        if (p >= 0) hitList.splice(p, 1); else if (hitList.length >= B.lanceHits) hitList.pop();
        hitList.unshift({ d, i: bi });
      }
    }
    n = hitList.length;
    if (!n) return;
    fx = E.x[hitList[0].i]; fz = E.z[hitList[0].i];
    const dx = fx - x, dz = fz - z, d = Math.sqrt(dx * dx + dz * dz) || 1;
    lord.hitT = st.tick; lord.hx = dx / d; lord.hz = dz / d;
    ev.push({ t: 'lance', x, z, tx: fx, tz: fz, n });
    const dmg = B.lanceDmg * D.lordK * weaponK();
    if (hitList[0].d > B.lanceRange) shoot(0, x, 1.9, z, hitList[0].i, dmg, true);
    else if (rel.kind === 'sword' && ++rel.strikes >= rel.every) { rel.strikes = 0; cut(dmg); }
    else for (const h of hitList) if (h.d <= B.lanceRange) hurt(h.i, dmg, 'lance');
    for (const h of hitList) if (h.d <= B.lanceRange && E.on[h.i] && E.role[h.i] === C.R_RAM) {      // his blow is knocked down
      if (eWind[h.i] > 0 || eCd[h.i] < sec(0.5)) ev.push({ t: 'stagger', i: h.i, x: E.x[h.i], z: E.z[h.i] });
      eWind[h.i] = 0; eCd[h.i] = Math.max(eCd[h.i], sec(TH.ramStop));
    }
  }
  const weaponK = () => 1 + (B.weaponDmg[st.weapon] - 1) * D.forgeK;

  function stepAllies() {
    const wk = weaponK(), aDmg = B.archerDmg * D.archerK * wk, bk = B.barracksDmg[st.barracks.level - 1];
    for (let i = 0; i < A.hi; i++) {
      if (!A.on[i]) continue;
      A.px[i] = A.x[i]; A.pz[i] = A.z[i];
      if (aCd[i] > 0) aCd[i]--;
      if (A.role[i] === 1) {
        const T = towers[A.tower[i]];
        A.st[i] = st.tick - A.hitT[i] < 12 ? 2 : 0;
        if (aCd[i] > 0 || st.phase !== 'play') continue;
        const bi = A.slot[i] === 0 ? bossIn(T.x, T.z, B.towerRange[T.level]) : -1, e = bi >= 0 ? bi : nearest(T.x, T.z, B.towerRange[T.level], true);
        if (e < 0) { aCd[i] = 4; continue; }
        face(A, i, E.x[e] - A.x[i], E.z[e] - A.z[i], 1);
        aCd[i] = sec(B.towerCd[T.level]); A.hitT[i] = st.tick;
        shoot(T.level === 3 ? 2 : 1, A.x[i], C.TOWER_H[T.level] + 1.2, A.z[i], e, aDmg * bk * D.towerK * B.towerDmg[T.level]);
        continue;
      }
      if (A.hp[i] < A.max[i] && (st.tick + i) % 30 === 0) A.hp[i] = Math.min(A.max[i], A.hp[i] + B.archerRegen);
      let tx, tz, sp = B.archerSpeed, foe = -1;
      if (A.role[i] === 2) {
        const s = KNIGHT_SLOTS[A.slot[i] % 12]; tx = lord.x + s[0]; tz = lord.z + s[1]; sp = B.knightSpeed;
        foe = st.phase === 'play' ? nearest(A.x[i], A.z[i], B.knightAggro, false) : -1;
        if (foe >= 0) {
          const dx = E.x[foe] - lord.x, dz = E.z[foe] - lord.z;
          if (dx * dx + dz * dz > 81 || walled(A.x[i], A.z[i], E.x[foe], E.z[foe])) foe = -1;
        }
        if (foe >= 0) {
          const dx = E.x[foe] - A.x[i], dz = E.z[foe] - A.z[i], d = Math.sqrt(dx * dx + dz * dz), reach = 0.95 + KINDS[E.kind[foe]].r;
          if (d <= reach) {
            face(A, i, dx, dz, 0.5); tx = A.x[i]; tz = A.z[i];
            if (aCd[i] === 0) { aCd[i] = sec(B.knightCd); A.hitT[i] = st.tick; hurt(foe, B.knightDmg * D.knightK * wk, 'knight'); }
          } else { tx = E.x[foe] - dx / d * (reach - 0.1); tz = E.z[foe] - dz / d * (reach - 0.1); }
        }
      } else {
        const s = SLOTS[A.slot[i] % 24]; tx = lord.x + s[0]; tz = lord.z + s[1];
        if (aCd[i] === 0 && st.phase === 'play') {
          const bi = A.slot[i] % 2 === 0 ? bossIn(A.x[i], A.z[i], B.archerRange + 1) : -1, e = bi >= 0 ? bi : nearest(A.x[i], A.z[i], B.archerRange, true);
          if (e >= 0) {
            face(A, i, E.x[e] - A.x[i], E.z[e] - A.z[i], 1);
            aCd[i] = sec(B.archerCd); A.hitT[i] = st.tick;
            shoot(0, A.x[i], 1.2, A.z[i], e, aDmg * bk);
          } else aCd[i] = 3;
        }
      }
      if (gates[0].built || gates[1].built) {       // formation next to a wall: stay on the lord's side
        if (!walled(A.x[i], A.z[i], lord.x, lord.z) && foe < 0) {
          if (gates[0].built) tx = lord.x < 13 ? Math.min(tx, 12.5) : Math.max(tx, 13.5);
          if (gates[1].built) tz = lord.z < 13 ? Math.min(tz, 12.5) : Math.max(tz, 13.5);
        } else if (walled(A.x[i], A.z[i], tx, tz)) { const p = navPoint(st, A.x[i], A.z[i], tx, tz); tx = p.x; tz = p.z; }
      }
      const dx = tx - A.x[i], dz = tz - A.z[i], d = Math.sqrt(dx * dx + dz * dz);
      if (d > 0.06) {
        const v = Math.min(sp * TICK * (d > 5 ? 1.35 : 1), d * 0.24 + 0.01, d);
        A.x[i] += dx / d * v; A.z[i] += dz / d * v;
        if (st.tick - A.hitT[i] > 10 && d > 0.25) face(A, i, dx, dz, 0.3);
      }
      { // the rider keeps free space around himself
        const ox = A.x[i] - lord.x, oz = A.z[i] - lord.z, o2 = ox * ox + oz * oz, free = 1.65;
        if (o2 < free * free) { const o = Math.sqrt(o2) || 1, m = Math.min(0.14, free - o); A.x[i] += (o2 > 0 ? ox / o : 1) * m; A.z[i] += oz / o * m; }
      }
      solids(A, i, 0.3);
      wallClamp(A, i, A.px[i], A.pz[i], 0.35, true, true);
      A.st[i] = st.tick - A.hitT[i] < 11 ? 2 : d > 0.3 ? 1 : 0;
    }
    while (A.hi > 0 && !A.on[A.hi - 1]) A.hi--;
  }
  function face(o, i, dx, dz, k) {
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d < 1e-4) return;
    const fx = o.fx[i] + (dx / d - o.fx[i]) * k + 1e-5, fz = o.fz[i] + (dz / d - o.fz[i]) * k, l = Math.sqrt(fx * fx + fz * fz) || 1;
    o.fx[i] = fx / l; o.fz[i] = fz / l;
  }

  // ---------- enemies ----------
  function spawnDue() {
    while (sp < spawns.length && spawns[sp].at <= st.tick && spawn(spawns[sp])) sp++;      // no free place: waits
  }
  function spawn(s) {
    let i = 0;
    while (i < NE && E.on[i]) i++;
    if (i >= NE) return false;
    if (i >= E.hi) E.hi = i + 1;
    const k = KINDS[s.kind], R = ROUTES[s.road];
    let wp = 1, a = s.adv;
    while (wp < R.last && a > R.len[wp]) { a -= R.len[wp]; wp++; }
    const w = R.p[wp - 1][2], sx = R.sx[wp], sz = R.sz[wp];
    E.on[i] = 1; E.kind[i] = s.kind; E.route[i] = s.road; eWp[i] = wp; eOff[i] = s.off; E.gen[i]++;
    E.x[i] = E.px[i] = R.p[wp - 1][0] + sx * a - sz * s.off * w; E.z[i] = E.pz[i] = R.p[wp - 1][1] + sz * a + sx * s.off * w;
    E.fx[i] = sx; E.fz[i] = sz; E.max[i] = E.hp[i] = k.hp * N.hp * s.hp; E.st[i] = 0; E.hitT[i] = -99; E.slow[i] = 0; E.hurtT[i] = -999;
    eCd[i] = 10; eWind[i] = 0; eTgt[i] = -1; eInc[i] = 0; eIn[i] = 0; eBas[i] = 0; E.alive++;
    E.role[i] = s.role || 0; eRise[i] = sec(TH.raiseEvery * 0.6);
    E.sneak[i] = s.sneak; E.hop[i] = 0; if (s.sneak) st.sneaks++;
    if (s.th) { ev.push({ t: 'threat', id: C.THREATS[s.th].id, i, n: s.m, x: E.x[i], z: E.z[i], first: !seenTh[s.th] }); seenTh[s.th] = 1; if (s.th === 6) stormT = st.tick; }
    if (s.lead) ev.push({ t: 'sneak', i, n: s.lead, x: E.x[i], z: E.z[i] });
    ev.push({ t: 'spawn', i, kind: s.kind, x: E.x[i], z: E.z[i] });
    if (s.kind >= C.E_KING) st.boss = { i, kind: s.kind, hp: E.hp[i], max: E.max[i], near: false, hit: false, phase: 1 }; if (s.kind >= C.E_KING) bossT0 = st.tick;
    if (k.big) ev.push({ t: 'giant', i, kind: s.kind, x: E.x[i], z: E.z[i] });
    return true;
  }
  /** A dead man stands up where he lies; no coins for him. */
  function rise(x, z, road) {
    if (!spawn({ kind: C.E_GRUNT, road, sneak: 0, lead: 0, role: C.R_RISEN, hp: TH.raiseHp, off: rnd() * 2 - 1, adv: 0 })) return -1;
    let i = 0; for (let q = ev.length - 1; q >= 0; q--) if (ev[q].t === 'spawn') { i = ev[q].i; ev[q].x = x; ev[q].z = z; break; }
    E.x[i] = E.px[i] = x; E.z[i] = E.pz[i] = z;
    return i;
  }
  function raise(i) {
    const x = E.x[i], z = E.z[i], ids = [];
    for (let q = 1; q <= FN && ids.length < TH.raiseMax; q++) {      // the last fallen first
      const f = (fAt - q + FN) % FN, dx = fX[f] - x, dz = fZ[f] - z;
      if (st.tick - fT[f] > sec(TH.raiseAge) || dx * dx + dz * dz > TH.raiseR * TH.raiseR) continue;
      fT[f] = -9999;
      const n = rise(fX[f], fZ[f], E.route[i]); if (n < 0) break; ids.push(n);
    }
    if (ids.length) { E.hitT[i] = st.tick; ev.push({ t: 'raise', i, n: ids.length, x, z, ids }); }
  }
  function phaseTwo() {
    const b = st.boss, i = b.i, x = E.x[i], z = E.z[i]; let n = 0;
    b.phase = 2;
    for (let q = 0; q < TH.phaseDead; q++) { const d = DIRS[1 + Math.floor(q * 32 / TH.phaseDead)]; if (rise(x + d[0] * 3, z + d[1] * 3, E.route[i]) >= 0) n++; }
    ev.push({ t: 'phase', i, kind: b.kind, phase: 2, x, z, n });
  }
  /** The living necromancer and the ram nearest to the tree. */
  function marks() {
    let a = -1, b = -1, ad = 1e9, bd = 1e9;
    for (let i = 0; i < E.hi; i++) if (E.on[i] && (E.role[i] === C.R_RAISER || E.role[i] === C.R_RAM)) {
      const x = E.x[i] - tree.x, z = E.z[i] - tree.z, d = x * x + z * z;
      if (E.role[i] === C.R_RAM) { if (d < bd) { bd = d; b = i; } } else if (d < ad) { ad = d; a = i; }
    }
    st.raiser = a; st.ram = b;
  }
  function aggro(i, k) {                            // nearest friend; -1 none
    const x = E.x[i], z = E.z[i], r = k.ranged ? k.reach : k.big ? 3.4 : 2.7;
    let best = -1, bd = r * r;
    if (lord.stun === 0 && lord.safe === 0) {
      const dx = lord.x - x, dz = lord.z - z, d = dx * dx + dz * dz;
      if (d < bd && (k.ranged || !walled(x, z, lord.x, lord.z))) { bd = d; best = LORD; }
    }
    for (let a = 0; a < A.hi; a++) {
      if (!A.on[a] || A.role[a] === 1) continue;
      const dx = A.x[a] - x, dz = A.z[a] - z, d = dx * dx + dz * dz;
      if (d < bd && (k.ranged || !walled(x, z, A.x[a], A.z[a]))) { bd = d; best = a; }
    }
    return best;
  }
  function land(i, k) {                             // the blow of a giant
    const two = st.boss && st.boss.i === i && st.boss.phase === 2, dmg = k.dmg * N.dmg * (two ? TH.phaseDmg : 1), r = k.slam * (two ? TH.phaseR : 1), x = E.x[i] + E.fx[i] * (k.r + 0.6), z = E.z[i] + E.fz[i] * (k.r + 0.6);
    ev.push({ t: 'slam', i, kind: E.kind[i], x, z, r });
    for (let g = 0; g < 2; g++) if (gates[g].built && !gates[g].broken) { const dx = gates[g].x - x, dz = gates[g].z - z; if (dx * dx + dz * dz < (r + 1.6) * (r + 1.6)) { hurtGate(g, dmg * (E.role[i] === C.R_RAM ? TH.ramGate : 1), i); break; } }
    const tx = tree.x - x, tz = tree.z - z, tr = r + C.TREE.r;
    if (tx * tx + tz * tz < tr * tr) hurtTree(dmg, i);
    const lx = lord.x - x, lz = lord.z - z;
    if (lx * lx + lz * lz < r * r && !walled(x, z, lord.x, lord.z)) hurtLord(dmg * 0.8);
    for (let a = 0; a < A.hi; a++) if (A.on[a] && A.role[a] !== 1) {
      const dx = A.x[a] - x, dz = A.z[a] - z;
      if (dx * dx + dz * dz < r * r && !walled(x, z, A.x[a], A.z[a])) hurtAlly(a, dmg * 0.55);
    }
  }
  function stepEnemies() {
    const T = st.tick;
    if (st.boss && st.boss.phase === 1 && st.boss.kind === C.E_SURMAG && (E.hp[st.boss.i] < E.max[st.boss.i] * TH.phaseHp || T - bossT0 > sec(TH.phaseAt))) phaseTwo();
    marks();
    for (let i = 0; i < E.hi; i++) {
      if (!E.on[i]) continue;
      const k = KINDS[E.kind[i]], ox = E.x[i], oz = E.z[i], R = ROUTES[E.route[i]], G = gates[R.gate];
      E.px[i] = ox; E.pz[i] = oz;
      const role = E.role[i], whole = G.built && !G.broken;
      let v = k.speed * TICK * (role === C.R_RAM ? TH.ramSpeed : st.boss && st.boss.i === i && st.boss.phase === 2 ? TH.phaseSpeed : 1);
      if (role === C.R_RAISER) {
        if (--eRise[i] <= 0) { eRise[i] = sec(TH.raiseEvery); raise(i); }
        if (whole && (R.gate === 0 ? ox : oz) < 13 + TH.raiseStop) v = 0;       // he stands behind the crowd while the gate holds
      }
      if (E.slow[i] > 0) { E.slow[i]--; v *= k.big ? 0.75 : B.slowK; }
      if (eCd[i] > 0) eCd[i]--;
      if (eWind[i] > 0) { if (--eWind[i] === 0) land(i, k); if (!E.on[i]) continue; E.st[i] = 1; continue; }
      const sn = E.sneak[i] === 1;
      if ((T + i) % 6 === 0) eTgt[i] = sn || (role === C.R_RAM && whole) ? -1 : aggro(i, k);
      let tg = eTgt[i], tx = 0, tz = 0, range = -1, d = 0, what = 0;   // what: 1 friend, 2 gate, 3 tree
      if (tg >= 0 && (tg === LORD ? lord.stun === 0 : A.on[tg] && A.role[tg] !== 1)) {
        tx = tg === LORD ? lord.x : A.x[tg]; tz = tg === LORD ? lord.z : A.z[tg];
        what = 1; range = k.reach + k.r + (tg === LORD ? 0.45 : 0.25);
      } else tg = -1;
      const outside = R.gate === 0 ? ox >= 13 : oz >= 13;
      if (what === 0 && outside && G.built && !G.broken && !sn) {
        const gap = R.gate === 0 ? ox - 13 : oz - 13, side = Math.abs((R.gate === 0 ? oz : ox) + 3);
        if (gap < k.r + (k.ranged ? 4 : k.reach + 0.75) && side < 2.7) { what = 2; tx = G.x; tz = G.z; range = 99; }
      }
      if (what === 0) {
        const dx = tree.x - ox, dz = tree.z - oz, reach = C.TREE.r + k.r + (k.ranged ? 4 : k.reach + 0.45);
        if (dx * dx + dz * dz < reach * reach) { what = 3; tx = tree.x; tz = tree.z; range = 99; }
      }
      if (what) {
        const dx = tx - ox, dz = tz - oz; d = Math.sqrt(dx * dx + dz * dz) || 1;
        if (d <= range) {
          face(E, i, dx, dz, 0.35); E.st[i] = 1;
          if (eCd[i] === 0) {
            eCd[i] = sec(k.cd); E.hitT[i] = T;
            if (k.big) eWind[i] = SLAM_WIND;
            else if (what === 1) {
              if (k.ranged) shoot(3, ox, 1.4, oz, tg, k.dmg * N.dmg);
              else if (tg === LORD) hurtLord(k.dmg * N.dmg); else hurtAlly(tg, k.dmg * N.dmg);
            } else if (what === 2) hurtGate(R.gate, k.dmg * N.dmg, i);
            else {
              hurtTree(k.dmg * N.dmg * (sn ? B.sneakDmg : 1), i);
              if (sn && ++eIn[i] >= B.sneakBites) { kill(i, true); continue; }   // the light of the tree melts the wolf
            }
          }
          v = 0;
        } else if (k.ranged) { eTgt[i] = -1; what = 0; }
      }
      if (v > 0) {
        let wp = eWp[i];
        if (what !== 1) {
          // next point of the route once this one is passed
          while (wp < R.last && (ox - R.p[wp][0]) * R.sx[wp] + (oz - R.p[wp][1]) * R.sz[wp] > -0.6) wp++;
          eWp[i] = wp;
          const p = R.p[wp], off = eOff[i] * p[2];
          tx = p[0] - R.sz[wp] * off; tz = p[1] + R.sx[wp] * off;
        }
        let dx = tx - ox, dz = tz - oz; d = Math.sqrt(dx * dx + dz * dz) || 1;
        dx /= d; dz /= d;
        face(E, i, dx, dz, 0.18);
        E.x[i] += dx * v; E.z[i] += dz * v; E.st[i] = 0;
      }
    }
    // separation, then walls
    for (let i = 0; i < E.hi; i++) {
      if (!E.on[i]) continue;
      const ki = KINDS[E.kind[i]], x = E.x[i], z = E.z[i];
      let mx = 0, mz = 0;
      const w = ki.big ? 1.4 : 0.95, xa = cellAt(x - w), xb = cellAt(x + w), za = cellAt(z - w), zb = cellAt(z + w);
      for (let cz = za; cz <= zb; cz++) for (let q = gStart[cz * GN + xa], e = gStart[cz * GN + xb + 1]; q < e; q++) {
        const j = gItem[q];
        if (j === i || !E.on[j]) continue;
        const kj = KINDS[E.kind[j]];
        if (ki.big && !kj.big) continue;            // a giant does not notice the small ones
        const dx = x - E.x[j], dz = z - E.z[j], r = ki.r + kj.r + 0.06, d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        if (d2 < 1e-6) { mx += (i < j ? 0.05 : -0.05); mz += (i < j ? 0.03 : -0.03); continue; }
        const d = Math.sqrt(d2), f = (r - d) / d * (kj.big ? 0.6 : 0.34);
        mx += dx * f; mz += dz * f;
      }
      const l = Math.sqrt(mx * mx + mz * mz);
      if (l > 0.12) { mx *= 0.12 / l; mz *= 0.12 / l; }
      if (st.bells.t > 0) {                         // the bells push everybody away from the tree
        const bx = x - tree.x, bz = z - tree.z, b2 = bx * bx + bz * bz;
        if (b2 < 81) { const b = Math.sqrt(b2) || 1, m = (ki.big ? 0.16 : 0.42) * (1 - b / 10); mx += bx / b * m; mz += bz / b * m; }
      }
      E.x[i] += mx; E.z[i] += mz;
      const g0 = gates[0], g1 = gates[1];
      if (E.x[i] < 15 && E.z[i] < 15) {
        if (!ki.big) solids(E, i, ki.r);
        if (E.sneak[i]) {
          const W = gates[ROUTES[E.route[i]].gate], gap = Math.abs((W.axis === 'x' ? E.x[i] : E.z[i]) - 13), was = E.hop[i];
          E.hop[i] = W.built && gap < 1.7 ? 2.5 * (1 - gap * gap / 2.89) : 0;
          if (was === 0 && E.hop[i] > 0) ev.push({ t: 'leap', i, x: E.x[i], z: E.z[i] });
        } else if (g0.built || g1.built) wallClamp(E, i, E.px[i], E.pz[i], ki.big ? 0.8 : ki.r, g0.broken, g1.broken);
      }
      const ax = E.x[i] - E.px[i], az = E.z[i] - E.pz[i];
      if (E.st[i] === 0 && ax * ax + az * az < 1.2e-4) E.st[i] = 2;
    }
    if (st.bells.t > 0) st.bells.t--;
    while (E.hi > 0 && !E.on[E.hi - 1]) E.hi--;
  }

  // ---------- buildings ----------
  function plotInfo(i) {                            // refreshes cost and availability of one pad
    const p = plots[i], c = C.PLOTS[i];
    let on = false, cost = 0;
    const r = cnt.recruits > 0;
    p.full = false;
    switch (p.kind) {
      case 'recruit': {
        const n = cnt.recruits;
        cost = C.RECRUIT_COST[Math.min(n, C.RECRUIT_COST.length - 1)];
        p.n = Math.min(C.RECRUIT_SIZE[Math.min(n, C.RECRUIT_SIZE.length - 1)], st.retinueMax - st.retinue);
        p.level = n; p.full = p.n <= 0; on = true; break;
      }
      case 'knights': {
        const n = cnt.knights;
        cost = C.KNIGHT_COST[Math.min(n, C.KNIGHT_COST.length - 1)];
        p.n = Math.min(C.KNIGHT_SIZE, C.KNIGHT_MAX - st.knights); p.level = n; p.full = p.n <= 0; on = st.townhall.built; break;
      }
      case 'barracks': p.level = st.barracks.level; on = cnt.t2 > 0 && p.level < 3; cost = c.cost[p.level - 1] || 0; break;
      case 'tower': p.level = towers[c.tower].level > 0 ? 1 : 0; cost = c.cost[0];
        on = p.level === 0 && (p.id === 't2' ? r : p.id === 't3' ? cnt.barracks > 1 : cnt.wallE + cnt.wallS > 0); break;
      case 'garrison': p.level = towers[c.tower].men; p.n = C.GARRISON_MAX - p.level; on = towers[c.tower].level > 0 && p.n > 0; break;
      case 'towerUp': p.level = towers[c.tower].level; cost = c.cost[p.level - 1] || 0; on = st.forge.built && p.level > 0 && p.level < 3; break;
      case 'wall': on = !gates[c.wall].built && (c.wall === 0 ? cnt.barracks > 1 : cnt.wallE > 0); p.level = gates[c.wall].built ? 1 : 0; cost = c.cost[0]; break;
      case 'treasury': on = !st.treasury.built && cnt.wallE > 0; cost = c.cost[0]; break;
      case 'forge': on = !st.forge.built && cnt.wallE > 0; cost = Math.ceil(c.cost[0] * D.forgeCost); break;
      case 'weapon': p.level = st.weapon; on = st.forge.built && st.weapon < 3; cost = Math.ceil((c.cost[st.weapon] || 0) * D.forgeCost); break;
      case 'townhall': on = !st.townhall.built && st.forge.built; cost = c.cost[0]; break;
      case 'tree': on = !tree.lit && st.townhall.built; cost = c.cost[0]; break;
    }
    if (on !== p.on) { p.on = on; ev.push({ t: 'plot', plot: p.id, on }); }
    p.cost = cost; p.left = Math.max(0, cost - paid[i]); p.fill = cost > 0 ? paid[i] / cost : 0;
  }
  function complete(i) {
    const p = plots[i], c = C.PLOTS[i];
    let level = 1;
    paid[i] = 0;
    if (p.stages > 1 && ++p.stage < p.stages) {     // a part is ready: it works at once, the next one starts after a short pause
      if (p.kind === 'townhall') st.treasury.cap = B.treasuryCap2;
      if (p.kind === 'tree') warmWave();
      dwell = B.payDelay - B.payPause; bought = true;
      ev.push({ t: 'stage', plot: p.id, kind: p.kind, stage: p.stage, stages: p.stages, x: p.x, z: p.z });
      return;
    }
    if (p.kind === 'recruit' || p.kind === 'knights') {
      const kn = p.kind === 'knights', n = p.n, ids = [];
      for (let a = 0; a < n; a++) {
        const id = addAlly(kn ? 2 : 0, p.x + (a % 2 ? 0.6 : -0.6), p.z + (a > 1 ? 0.6 : -0.6));
        if (id >= 0) ids.push(id);
      }
      if (kn) cnt.knights++; else cnt.recruits++;
      ev.push({ t: 'recruit', plot: p.id, n: ids.length, knights: kn, ids });
      dwell = B.payDelay - B.payPause; bought = true;
      return;
    }
    if (p.kind === 'barracks') { level = ++st.barracks.level; cnt.barracks = level; const k = 1.25; for (let a = 0; a < A.hi; a++) if (A.on[a] && A.role[a] === 0) { A.max[a] *= k; A.hp[a] = A.max[a]; A.lvl[a] = level; } }
    else if (p.kind === 'tower' || p.kind === 'towerUp') { level = ++towers[c.tower].level; cnt[towers[c.tower].id] = level; }
    else if (p.kind === 'wall') { const G = gates[c.wall]; G.built = true; G.hp = G.max; G.broken = false; cnt[p.id] = 1; }
    else if (p.kind === 'treasury') { st.treasury.built = true; cnt.treasury = 1; }
    else if (p.kind === 'forge') { st.forge.built = true; cnt.forge = 1; }
    else if (p.kind === 'weapon') { level = ++st.weapon; cnt.weapon = level; }
    else if (p.kind === 'townhall') { st.townhall.built = true; cnt.townhall = 1; st.treasury.cap = B.treasuryCap2; }
    else if (p.kind === 'tree') { tree.lit = true; tree.waveT = 20; cnt.tree = 1; }
    built++; hold = true; lord.moved = 0; bought = true;
    ev.push({ t: 'build', plot: p.id, kind: p.kind, level, x: p.x, z: p.z });
  }
  function stepPlots() {
    if (st.phase !== 'play') {                      // after 00:00 nobody pays, builds, collects or repairs
      for (const p of plots) p.inside = false;
      for (const G of gates) if (G.built) { const dx = lord.x - G.x, dz = lord.z - G.z; G.open = dx * dx + dz * dz < 9; }
      return;
    }
    let on = -1;
    const w6 = st.wave >= 4, ps = w6 ? B.paySpeed6 : B.paySpeed, reach = w6 ? B.payReach6 : B.payReach, delay = w6 ? B.payDelay6 : B.payDelay;
    const slow = lord.vx * lord.vx + lord.vz * lord.vz < ps * ps;
    if (hold && (!slow || lord.moved > 6)) hold = false;     // he rides on by his own will
    let at = -1;                                    // the pad under the lord, whether it can take anything or not
    for (let i = 0; i < plots.length; i++) {
      plotInfo(i);
      const p = plots[i], here = p.on && lord.stun === 0 && Math.abs(lord.x - p.x) < p.half + reach && Math.abs(lord.z - p.z) < p.half + reach;
      if (!here) { p.locked = false; p.deny = false; }
      // a purchase is finished: whatever is under the lord now was not chosen by him (the house may have pushed him there)
      else if (hold && p.kind !== 'garrison') p.locked = true;
      p.inside = here && !p.full;
      if (here && at < 0) at = i;
      if (p.inside && !p.locked && on < 0) on = i;
    }
    if (at !== visit) { visit = at; visitT = 0; bought = false; }
    if (at >= 0 && slow) {
      const p = plots[at];
      if (++visitT > 15 && !p.deny && !p.locked && !bought) {
        const why = p.full ? 'full' : p.kind === 'garrison' ? (st.retinue <= 2 ? 'men' : '') : st.purse === 0 && p.left > 0 ? 'coins' : '';
        if (why) { p.deny = true; ev.push({ t: 'deny', plot: p.id, why, need: why === 'coins' ? p.left : why === 'men' ? 1 : 0, x: p.x, z: p.z }); }
      }
    }
    if (on !== dwellPlot) { dwellPlot = on; dwell = 0; payAcc = 0; }
    if (on >= 0) {
      if (slow) dwell += TICK; else if (dwell > 0) { dwell = 0; payAcc = 0; }     // stop to pay; riding over takes nothing
      const p = plots[on];
      if (dwell >= delay) {
        if (p.kind === 'garrison') {
          garT--;
          if (garT <= 0 && st.retinue > 2) {
            // the nearest archer climbs up
            let b = -1, bd = 1e9;
            for (let a = 0; a < A.hi; a++) if (A.on[a] && A.role[a] === 0) { const dx = A.x[a] - p.x, dz = A.z[a] - p.z, d = dx * dx + dz * dz; if (d < bd) { bd = d; b = a; } }
            if (b >= 0) {
              const ti = C.PLOTS[on].tower, Tw = towers[ti], s = C.TOWER_SLOTS[Tw.men], old = A.slot[b];
              A.role[b] = 1; A.tower[b] = ti; A.slot[b] = Tw.men; A.x[b] = A.px[b] = Tw.x + s[0]; A.z[b] = A.pz[b] = Tw.z + s[1]; aGen[b]++;
              freeSlot(0, old);
              Tw.men++; cnt['g' + (ti + 1)] = Tw.men; garT = sec(B.garrisonEvery); st.retinue--;
              ev.push({ t: 'garrison', plot: p.id, tower: ti, i: b, men: Tw.men });
            }
          }
        } else if (p.left > 0 && st.purse > 0) {
          payAcc += Math.max(0.3, p.cost / ((w6 ? B.payTime6 : B.payTime) * C.TPS));
          const n = Math.min(Math.floor(payAcc), p.left, st.purse);
          if (n > 0) {
            payAcc -= Math.floor(payAcc); paid[on] += n; st.purse -= n; p.left -= n; p.fill = paid[on] / p.cost;
            ev.push({ t: 'pay', plot: p.id, n, left: p.left, x: p.x, z: p.z });
            if (p.left === 0) complete(on);
          }
        }
      }
    }
    // treasury
    const tr = st.treasury;
    if (tr.built) {
      if (tr.amount < tr.cap) { treAcc += B.treasuryRate * D.coinK * TICK; if (treAcc >= 1) { treAcc -= 1; tr.amount++; } }
      if (tr.amount > 0 && lord.stun === 0 && Math.abs(lord.x - tr.x) < 2 && Math.abs(lord.z - tr.z) < 2) {
        const n = Math.min(tr.amount, 2); tr.amount -= n; st.purse += n; st.coinsEarned += n;
        ev.push({ t: 'collect', n, x: tr.x, z: tr.z });
      }
    }
    // gates
    for (let g = 0; g < 2; g++) {
      const G = gates[g];
      if (!G.built) continue;
      const dx = lord.x - G.x, dz = lord.z - G.z, d2 = dx * dx + dz * dz;
      G.open = d2 < 9;
      if (G.broken) openT[g]++;
      if (G.hp < G.max && lord.stun === 0 && d2 < B.gateRepairDist * B.gateRepairDist) {
        const calm = crowd(G.x, G.z, 4, 1) === 0;
        G.hp = Math.min(G.max, G.hp + (calm ? B.gateRepairCalm : B.gateRepair * (G.broken ? 2 : 1)) * D.wallK * TICK);
        if (st.tick % 15 === 0) ev.push({ t: 'repair', i: g, hp: G.hp, calm });
        if (G.broken && G.hp >= G.max * B.gateShut) { G.broken = false; ev.push({ t: 'gateFixed', i: g, x: G.x, z: G.z }); }
      }
    }
    treeBudget = Math.min(tree.max * B.treeCap, treeBudget + tree.max * B.treeCap * TICK);
    if (tree.lit && st.phase === 'play' && --tree.waveT <= 0) { tree.waveT = sec(B.treeWaveEvery); warmWave(); }
  }
  /** How many enemies stand within r of a point (counts up to lim). */
  function crowd(x, z, r, lim) {
    const xa = cellAt(x - r), xb = cellAt(x + r), za = cellAt(z - r), zb = cellAt(z + r);
    let n = 0;
    for (let cz = za; cz <= zb; cz++) for (let k = gStart[cz * GN + xa], e = gStart[cz * GN + xb + 1]; k < e; k++) {
      const i = gItem[k], dx = E.x[i] - x, dz = E.z[i] - z;
      if (E.on[i] && dx * dx + dz * dz < r * r && ++n >= lim) return n;
    }
    return n;
  }
  function warmWave() {
    ev.push({ t: 'treewave', x: tree.x, z: tree.z, r: B.treeWaveR });
    const r2 = B.treeWaveR * B.treeWaveR, sl = sec(B.treeSlow * D.frostK);
    for (let i = 0; i < E.hi; i++) if (E.on[i]) {
      const x = E.x[i] - tree.x, z = E.z[i] - tree.z;
      if (x * x + z * z < r2) { E.slow[i] = Math.max(E.slow[i], sl); hurt(i, B.treeWaveDmg * D.frostK * N.hp, 'tree'); }
    }
  }

  // ---------- basilisk ----------
  function roadOf() {
    let a = 0, b = 0;
    for (let i = 0; i < E.hi; i++) if (E.on[i]) { if (ROUTES[E.route[i]].gate === 0) a++; else b++; }
    return st.lord.x >= st.lord.z ? (a * 2 >= b ? 0 : 1) : (b * 2 >= a ? 1 : 0);
  }
  /** Extra grunts on the road he will burn: the road is chosen now and does not change any more. */
  function column(c) {
    basFixed = roadOf();
    const R = ROUTES[basFixed], row = C.COLUMN.row; let len = 0;
    for (let i = 1; i <= R.last; i++) len += R.len[i];
    for (let u = 0; u < c.n; u++) spawn({ kind: C.E_GRUNT, road: basFixed, sneak: 0, lead: 0, hp: c.hp, off: (u % row / (row - 1) * 2 - 1) * C.COLUMN.side + (rnd() - 0.5) * 0.16, adv: len - C.COLUMN.dist - Math.floor(u / row) * 0.95 - rnd() * 0.35 });
  }
  function flight(panic) {
    // the road at the lord's side, where the player sees the fire, unless the other one holds twice as many; in panic it comes from the gate to the tree
    let len = 0;
    basRoute = panic || basFixed < 0 ? roadOf() : basFixed; if (!panic) basFixed = -1;
    const R = ROUTES[basRoute];
    for (let i = 1; i <= R.last; i++) len += R.len[i];
    basDist = panic ? len - 21 : 8; basStep = (panic ? 21 : 27) / bas.len;
    bas.on = true; bas.t = 0; bas.n++; bas.hits = 0; basPanic = panic; basMove();
    ev.push({ t: 'basilisk', phase: 'start', route: basRoute, x: bas.x, z: bas.z, n: bas.n, rescue: panic });
  }
  function basMove() {
    const R = ROUTES[basRoute];
    let wp = 1, a = basDist;
    while (wp < R.last && a > R.len[wp]) { a -= R.len[wp]; wp++; }
    bas.x = R.p[wp - 1][0] + R.sx[wp] * a; bas.z = R.p[wp - 1][1] + R.sz[wp] * a;
    const fx = bas.fx + (R.sx[wp] - bas.fx) * (bas.t ? 0.2 : 1), fz = bas.fz + (R.sz[wp] - bas.fz) * (bas.t ? 0.2 : 1), l = Math.sqrt(fx * fx + fz * fz) || 1;
    bas.fx = fx / l; bas.fz = fz / l;
  }
  function stepBasilisk() {
    if (!BA) return;
    if (basPlan.length) {
      const p = basPlan[0];
      if (p.col && st.tick >= p.at - sec(C.COLUMN.before)) { column(p.col); p.col = null; }
      if (!bas.on && st.tick >= p.at) { basPlan.shift(); bas.left--; flight(false); }
    }
    bas.next = basPlan.length ? Math.max(0, basPlan[0].at - st.tick) / C.TPS : -1;
    if (!bas.on) return;
    bas.t++; basDist += basStep; basMove();
    const r2 = BA.r * BA.r, show = bas.t % 6 === 0, dmg = BA.dmg * N.hp;
    for (let i = 0; i < E.hi; i++) if (E.on[i]) {
      const x = E.x[i] - bas.x, z = E.z[i] - bas.z;
      if (x * x + z * z >= r2) continue;
      if (eBas[i] !== bas.n) { eBas[i] = bas.n; bas.hits++; basHits++; }
      hurt(i, show ? dmg * 2 : dmg * 0.8, 'basilisk', !show);
    }
    if (bas.t >= bas.len) endFlight();
  }
  function endFlight() { bas.on = false; ev.push({ t: 'basilisk', phase: 'end', route: basRoute, x: bas.x, z: bas.z, n: bas.n, rescue: basPanic, hits: bas.hits }); }

  // ---------- quests and the arrow ----------
  function stepQuest() {
    let first = -1, n = 0;
    for (let q = 0; q < questMask.length; q++) {
      const c = C.QUEST_CHAIN[q];
      if (!questMask[q] && cnt[c.count] >= c.n) { questMask[q] = true; ev.push({ t: 'quest', id: c.id, i: q, left: 0 }); }
      if (questMask[q]) n++; else if (first < 0) first = q;
    }
    const Qs = st.quest; Qs.i = first; Qs.done = n;
    if (first >= 0) { const c = C.QUEST_CHAIN[first]; Qs.id = c.id; Qs.plot = c.plot; Qs.have = cnt[c.count]; Qs.n = c.n; }
    else { Qs.id = ''; Qs.plot = ''; }
    // what to save for
    if (first < 0) {
      const ok = (id) => { const p = plots[NATURAL[id]]; return p.on && !p.full; };
      if (st.wave >= 4) {                             // in the crush: a pad he can pay for, a few steps away; it stays while he is not far from it
        const far = (id) => { const p = plots[NATURAL[id]], x = p.x - lord.x, z = p.z - lord.z; return !ok(id) || p.left > st.purse || p.locked ? 1e9 : x * x + z * z; };
        if (!late || far(late) > B.lateFar * B.lateFar) { let bd = B.lateNear * B.lateNear; for (const id of C.LATE) if (id !== 'recruit' && far(id) < bd) { bd = far(id); late = id; } }
      }
      if (!late || !ok(late)) { late = ''; for (const id of C.LATE) if (ok(id) && (!late || plots[NATURAL[id]].left < plots[NATURAL[late]].left * 0.6)) late = id; }
    }
    const G = st.goal, gid = first >= 0 ? Qs.plot : late, p = gid ? plots[NATURAL[gid]] : null;
    G.plot = p ? gid : null; G.kind = p ? p.kind : ''; G.level = p ? p.level : 0; G.cost = p ? p.cost : 0; G.left = p ? p.left : 0; G.n = p ? p.n : 0;
    Qs.cost = first >= 0 ? G.cost : 0; Qs.left = first >= 0 ? G.left : 0; Qs.stage = first >= 0 ? p.stage : 0; Qs.stages = first >= 0 ? p.stages : 1;
    if (st.tick % 5 === 1) pickHint();
  }
  const PADS = ['quest', 'help'], STEP = { boss: 5, raiser: 5, fight: 5, tree: 0.8 };
  /** x, z = where to ride. For a living foe it is a few steps before him, on the side of the tree: the lance reaches him from there; tx, tz = he himself. */
  function setHint(kind, o) {
    const h = st.hint; h.kind = kind; h.plot = PADS.includes(kind) && o.id && NATURAL[o.id] !== undefined ? o.id : null; h.x = h.tx = o.x; h.z = h.tz = o.z;
    if (STEP[kind]) { const dx = tree.x - o.x, dz = tree.z - o.z, d = Math.sqrt(dx * dx + dz * dz) || 1, k = Math.min(STEP[kind], d * 0.6) / d; h.x += dx * k; h.z += dz * k; }
    h.need = Math.max(0, st.goal.left - st.purse); if (kind !== 'coins') coinT = -999;
  }
  // ---------- evenings 2-7: the arrow itself leads to a victory ----------
  // The same order of business as a strong player has: a threat at a gate, a useful pad, foes inside, money near by, else stand behind the pressed gate.
  const WORTH = { garrison: 9, recruit: 5, tower: 7, barracks: 6, wall: 8, forge: 5, treasury: 5, weapon: 6, towerUp: 5, townhall: 4, knights: 5, tree: 6 };
  const SIDE = { t1: 0, g1: 0, t4: 3, g4: 3 };
  const WOLF_IN = [[9.6, -6.9], [-6.9, 9.6]];         // the inner side of the places where the wolves jump over the palisade
  let held = 0, padId = '', stormT = -9999;
  const holdAt = (g) => { const b = gates[g].built && !gates[g].broken ? 10.9 : 9.4; return g === 0 ? { x: b, z: -3 } : { x: -3, z: b }; };
  function planHint() {
    const lx = lord.x, lz = lord.z, L2 = (x, z) => (x - lx) * (x - lx) + (z - lz) * (z - lz), press = [0, 0], money = st.purse;
    let near = 0, bite = 0, tx = 0, tz = 0, wolf = [0, 0], bitten = 0;
    for (let i = 0; i < E.hi; i++) if (E.on[i]) {
      const x = E.x[i], z = E.z[i], w = E.kind[i] >= C.E_MORAK ? 7 : E.kind[i] === C.E_SHIELD ? 2 : 1;
      if (L2(x, z) < 9) near += w;
      if (x < 12.8 && z < 12.8) { const a = x - tree.x, b = z - tree.z, k = w * (a * a + b * b < 30 ? 3 : 1) * (E.sneak[i] ? 2 : 1); tx += x * k; tz += z * k; bite += k; if (E.sneak[i]) bitten++; continue; }
      if (E.sneak[i]) { const g = ROUTES[E.route[i]].gate; if ((g === 0 ? x : z) < 26) wolf[g]++; }
      for (let g = 0; g < 2; g++) { const a = x - gates[g].x, b = z - gates[g].z, q = a * a + b * b; if (q < 170) press[g] += w * (q < 36 ? 2 : 1); }
    }
    const share = (g) => (gates[g].built ? gates[g].hp / gates[g].max : 0.6), need = (g) => press[g] * (1.6 - share(g)), rush = Math.max(need(0), need(1));
    const crowdAt = (x, z, r2, giant) => { let n = 0; for (let i = 0; i < E.hi; i++) if (E.on[i]) { const a = E.x[i] - x, b = E.z[i] - z; if (a * a + b * b < r2) n += E.kind[i] >= C.E_MORAK ? giant : 1; } return n; };
    // 1. the ram: into the opening of the gate, his blow is stopped there; the necromancer: only while the crowd before him is thin
    if (st.ram >= 0 && bite < 12) {
      const x = E.x[st.ram], z = E.z[st.ram], g = x > z ? 0 : 1;
      if (gates[g].built && !gates[g].broken && (g ? z : x) < 19 && Math.abs((g ? x : z) + 3) < 4) return setHint('ram', g ? { x: -3, z: 12.3 } : { x: 12.3, z: -3 });
    }
    if (st.raiser >= 0 && bite < 4 && lord.hp > lord.max * 0.6 && st.retinue >= 6) {
      const x = E.x[st.raiser], z = E.z[st.raiser];
      if (x < 23.5 && z < 23.5 && crowdAt(x, z, 60, 8) < 5 + st.retinue * 0.7) return setHint('raiser', { x, z });
    }
    // 2. the pad that is worth the ride; the chosen one stays until something is clearly better
    let best = null, bs = 0;
    for (const p of plots) {
      if (!p.on || p.full || p.locked || (p.cost > 0 ? p.left > money : st.retinue <= 2)) continue;
      let w = WORTH[p.kind];
      if (p.kind === 'recruit') w = st.retinue < 4 + st.wave * 2 ? 8 : 4;
      if (p.id === st.quest.plot) w += 3;
      if (p.kind === 'garrison' && st.retinue < 4 && p.level > 0) w = 3;
      if (SIDE[p.id] !== undefined && towers[SIDE[p.id]].men < 3) w += 12;     // first of all the towers of the side paths and the people for them: a slow rider cannot catch the wolves himself
      const v = w / (Math.sqrt(L2(p.x, p.z)) + 4) * (p.id === padId ? 1.25 : 1);
      if (v > bs) { bs = v; best = p; }
    }
    const pd = best ? L2(best.x, best.z) : 0;
    if (best && ((near < 5 && bite < 6) || pd < 16) && (rush < 45 || pd < 90)) { padId = best.id; return setHint(best.id === st.quest.plot ? 'quest' : 'help', best); }
    padId = '';
    // 3. foes inside the walls
    if (bite > 2) {
      const cx = tx / bite, cz = tz / bite;
      if (bitten >= 3) return setHint('tree', { x: cx * 0.95 + tree.x * 0.05 + 1.2, z: cz * 0.95 + tree.z * 0.05 + 1.2 });   // a pack: its middle, not one runner
      let b = -1, bd = 1e9;
      for (let i = 0; i < E.hi; i++) if (E.on[i] && E.x[i] < 12.8 && E.z[i] < 12.8) { const x = E.x[i] - cx, z = E.z[i] - cz, d = x * x + z * z; if (d < bd) { bd = d; b = i; } }
      return setHint(st.boss && st.boss.i === b ? 'boss' : 'tree', { x: E.x[b], z: E.z[b] });
    }
    // 4. wolves are coming where no tower waits for them
    for (let g = 0; g < 2; g++) if (wolf[g] > 0 && towers[g ? 3 : 0].men < 2 && rush < 20) return setHint('wolves', { x: WOLF_IN[g][0], z: WOLF_IN[g][1] });
    // 5. the horn of the storm: both sides at once, the weaker gate first
    if (st.tick - stormT < sec(6)) return setHint('storm', holdAt(gates[0].hp / gates[0].max <= gates[1].hp / gates[1].max ? 0 : 1));
    // 6. money without a fight
    const tr = st.treasury, poor = st.goal.plot ? money < st.goal.left : tr.amount >= tr.cap * 0.8;
    if (poor && tr.amount >= 10 && rush < 30) return setHint('treasury', tr);
    if (rush < 26) {
      if (st.tick - coinT < 90) for (let i = 0; i < K.hi; i++) if (K.on[i] && !K.fly[i] && Math.abs(K.x[i] - coinX) < 1.2 && Math.abs(K.z[i] - coinZ) < 1.2) return setHint('coins', { x: coinX, z: coinZ });
      let c = -1, cs = 0;
      for (let i = 0; i < K.hi; i++) if (K.on[i] && !K.fly[i] && K.x[i] < 23 && K.z[i] < 23) {
        const out = K.x[i] > 13 || K.z[i] > 13, d = Math.sqrt(L2(K.x[i], K.z[i])) + (out ? 5 : 0), v = Math.min(8, K.v[i] + 1) / (d + 3);
        if (v > cs && crowdAt(K.x[i], K.z[i], 16, 8) < (out ? 3 : 5) + st.retinue * 0.4) { cs = v; c = i; }
      }
      if (c >= 0) { setHint('coins', { x: K.x[c], z: K.z[c] }); coinT = st.tick; coinX = K.x[c]; coinZ = K.z[c]; return undefined; }
    }
    // 7. behind the pressed gate the lance, the bows and the repair work together; the leader of the Horde is struck from there too
    const n0 = need(0) * (held === 0 ? 1.3 : 1), n1 = need(1) * (held === 1 ? 1.3 : 1);
    if (n0 + n1 > 3 || share(0) < 0.95 || share(1) < 0.95) {
      held = n0 + n1 > 3 ? (n0 >= n1 ? 0 : 1) : share(0) <= share(1) ? 0 : 1;
      if (st.boss) { const x = E.x[st.boss.i], z = E.z[st.boss.i]; if ((held ? z : x) < 18 && Math.abs((held ? x : z) + 3) < 5 && bossIn(lx, lz, 15) >= 0) return setHint('boss', { x, z }); }
      return setHint(gates[held].broken ? 'gate' : 'hold', holdAt(held));
    }
    let e = -1, ed = 1e9;
    for (let i = 0; i < E.hi; i++) if (E.on[i] && E.x[i] < 24 && E.z[i] < 24) { const d = L2(E.x[i], E.z[i]); if (d < ed) { ed = d; e = i; } }
    if (e >= 0) return setHint('fight', { x: E.x[e], z: E.z[e] });
    return setHint('help', st.goal.plot ? plots[NATURAL[st.goal.plot]] : plots[NATURAL.recruit]);
  }

  function pickHint() {
    if (setup.night > 1) return planHint();
    const Pl = (id) => plots[NATURAL[id]], q = st.quest.i >= 0 ? Pl(st.quest.plot) : null, money = st.purse;
    const can = (p) => p.on && !p.full && !p.locked && (p.cost > 0 ? p.left <= money : st.retinue > 2);
    const rec = Pl('recruit');
    const G = st.goal, tr = st.treasury, poor = G.plot ? money < G.left : tr.amount >= tr.cap * 0.8;   // is the treasury of any use now
    // 0. the boss is here; then somebody gnaws the tree or the wolves have slipped inside
    if (bossIn(lord.x, lord.z, 15) >= 0) return setHint('boss', { x: E.x[st.boss.i], z: E.z[st.boss.i] });
    if (st.wave < 5 || tree.hp < tree.max * 0.5 || crowd(tree.x, tree.z, 4, 4) >= 4) {
      let b = -1, bd = 1e9;
      for (let i = 0; i < E.hi; i++) if (E.on[i] && (E.sneak[i] ? E.x[i] < 13 && E.z[i] < 13 : E.st[i] === 1)) { const x = E.x[i] - tree.x, z = E.z[i] - tree.z, d = x * x + z * z; if (d < (E.sneak[i] ? 400 : 14) && d < bd) { bd = d; b = i; } }
      if (b >= 0) return setHint('tree', { x: E.x[b], z: E.z[b] });
    }
    // the ram at a gate, the necromancer while he stands behind the crowd
    if (st.ram >= 0 && E.x[st.ram] < 21 && E.z[st.ram] < 21) return setHint('ram', { x: E.x[st.ram], z: E.z[st.ram] });
    if (st.raiser >= 0 && E.x[st.raiser] < 23 && E.z[st.raiser] < 23) return setHint('raiser', { x: E.x[st.raiser], z: E.z[st.raiser] });
    // 1. an empty tower and people to put there
    for (let t = 0; t < 4; t++) if (towers[t].level > 0 && towers[t].men < 3 && st.retinue > 3) return setHint('help', Pl('g' + (t + 1)));
    // 2. people are few
    if (cnt.recruits > 0 && can(rec) && st.retinue < 5) return setHint('help', rec);
    // evenings with wolves: the towers of the side paths come before the rest of the plan
    if (setup.night > 1 && cnt.wallS) for (let t = 0; t < 4; t += 3) if (can(Pl('t' + (t + 1)))) return setHint('help', Pl('t' + (t + 1)));
    // 3. the quest itself
    if (q && can(q)) return setHint('quest', q);
    if (G.plot && st.wave === 5 && can(Pl(G.plot))) return setHint('help', Pl(G.plot));
    // 4. a gate is almost down
    for (let g = 0; g < 2; g++) if (gates[g].built && gates[g].hp < gates[g].max * 0.35 && st.tick >= gateOff && crowd(gates[g].x, gates[g].z, 5, 4) < 4) {
      if (!gateOn) gateOn = st.tick;
      if (st.tick - gateOn < 180) return setHint('gate', gates[g]);
      gateOn = 0; gateOff = st.tick + 450;          // it was shown for 6 s, now other things
    }
    // 5. money lies in the treasury
    if (poor && tr.amount >= 12) return setHint('treasury', st.treasury);
    // 6. cheap people while saving for the step
    if (can(rec) && st.retinue < st.retinueMax && (!q || rec.left * 4 <= q.left || st.retinue < 4 + st.wave * 2 || (q.kind === 'garrison' && st.retinue <= 2))) return setHint('help', rec);
    // 7. after the chain: the best thing we can pay for
    if (!q) for (const id of C.LATE) if (can(Pl(id))) return setHint('help', Pl(id));
    // 8. a heap of coins; the arrow stays on it until it is collected
    if (st.tick - coinT < 90) for (let i = 0; i < K.hi; i++) if (K.on[i] && !K.fly[i] && Math.abs(K.x[i] - coinX) < 1.2 && Math.abs(K.z[i] - coinZ) < 1.2) return setHint('coins', { x: coinX, z: coinZ });
    let b = -1, bs = 0;
    for (let i = 0; i < K.hi; i++) if (K.on[i] && !K.fly[i]) {
      const dx = K.x[i] - lord.x, dz = K.z[i] - lord.z, d = Math.sqrt(dx * dx + dz * dz) + (walled(lord.x, lord.z, K.x[i], K.z[i]) ? 6 : 0);
      if (6 / (d + 3) <= bs) continue;               // even a big heap there would not be better
      let v = 0;
      for (let j = 0; j < K.hi && v < 6; j++) if (K.on[j] && !K.fly[j] && Math.abs(K.x[j] - K.x[i]) < 2.5 && Math.abs(K.z[j] - K.z[i]) < 2.5) v += K.v[j];
      const s = Math.min(6, v) / (d + 3);
      if (s > bs && crowd(K.x[i], K.z[i], 3.5, 5) < 5) { bs = s; b = i; }
    }
    if (b >= 0) { setHint('coins', { x: K.x[b], z: K.z[b] }); coinT = st.tick; coinX = K.x[b]; coinZ = K.z[b]; return undefined; }
    if (poor && tr.amount >= 4) return setHint('treasury', st.treasury);
    if (q && q.on && (q.cost === 0 || q.left <= money) && !q.locked && !(q.kind === 'garrison' && st.retinue <= 2)) return setHint('quest', q);
    // 9. nothing to pay with: coins come from the enemies
    let e = -1, ed = 1e9;
    for (let i = 0; i < E.hi; i++) if (E.on[i] && E.x[i] < 24 && E.z[i] < 24) { const x = E.x[i] - lord.x, z = E.z[i] - lord.z, d = x * x + z * z; if (d < ed) { ed = d; e = i; } }
    if (e >= 0) return setHint('fight', { x: E.x[e], z: E.z[e] });
    let best = rec;
    if (!q) for (const id of C.LATE) if (Pl(id).on && !Pl(id).full) { best = Pl(id); break; }
    setHint('help', best);
  }

  // ---------- step ----------
  function step(dir) {
    ev = sim.events = [];
    if (done) return;
    dir = dir >= 1 && dir <= 32 ? dir | 0 : 0;
    const T = ++st.tick;
    st.time = T / C.TPS;
    if (T === 1) ev.push({ t: 'wave', i: 0, hour: C.HOUR0 });
    if (st.wave < 5 && T >= sec(C.WAVE_START[st.wave + 1])) { st.wave++; ev.push({ t: 'wave', i: st.wave, hour: C.HOUR0 + st.wave }); }
    if (T % 10 === 0) st.clock = C.clockMinutes(st.time);
    if (st.phase === 'play' && T >= END_TICK) { st.phase = 'midnight'; win = true; if (bas.on) endFlight(); bas.next = -1; st.clock = 1440;
      if (st.boss) { const b = st.boss; ev.push({ t: 'bossfall', i: b.i, kind: b.kind, x: E.x[b.i], z: E.z[b.i] }); kill(b.i, true); }
      ev.push({ t: 'midnight' }); }
    if (relT > 0 && st.phase === 'play') { relT--; rel.left = relT / C.TPS; }
    if (st.phase === 'play') spawnDue();
    buildGrid();
    stepLord(dir);
    stepAllies();
    if (st.phase === 'play') { stepShots(); stepEnemies(); stepBasilisk(); } else {
      for (let s = 0; s < S.hi; s++) S.on[s] = 0;
      S.hi = 0;
      st.ring += C.MIDNIGHT_SPEED * TICK;
      const r2 = st.ring * st.ring;
      for (let i = 0; i < E.hi; i++) if (E.on[i]) { E.px[i] = E.x[i]; E.pz[i] = E.z[i]; E.st[i] = 2; const x = E.x[i] - tree.x, z = E.z[i] - tree.z; if (x * x + z * z < r2) kill(i, true); }
    }
    stepBoss();
    countPeople();
    stepPlots();
    countPeople();
    stepCoins();
    stepQuest();
    if (tree.hp <= 0 && !win) finish();
    else if (T >= LAST_TICK) finish();
  }
  function starsOf() { return !win ? 0 : tree.hp >= tree.max * 0.8 ? 3 : tree.hp >= tree.max * 0.4 ? 2 : 1; }
  function finish() {
    done = true; st.phase = 'end';
    ev.push({ t: 'end', win, stars: starsOf() });
  }
  function result() {
    const stars = starsOf(), pct = tree.hp / tree.max;
    const base = st.kills + st.giants * 25 + st.quest.done * 30 + (win ? 300 + Math.floor(pct * 500) : 0);
    return { done, win: done && win, stars: done ? stars : 0, ticks: st.tick, kills: st.kills, giants: st.giants, treeHp: Math.ceil(tree.hp), treeMax: tree.max,
      coinsEarned: st.coinsEarned, built, questSteps: st.quest.done, relicUses: rel.n, basilHits: basHits, cause: done && !win ? causeOf() : '', score: Math.floor(base * (1 + 0.25 * (setup.night - 1))) };
  }
  function causeOf() {                              // a threat with a third of the harm explains the defeat better than "a gate fell"
    let b = CS.tree, all = 0, t = -1;
    for (let q = 0; q < treeBy.length; q++) { all += treeBy[q]; if (treeBy[q] > treeBy[b]) b = q; if (q >= CS.sneak && (t < 0 || treeBy[q] > treeBy[t])) t = q; }
    return CAUSES[b === CS.gate && treeBy[t] > all / 3 ? t : b];
  }
  /** What would have helped: for the defeat screen. */
  function advice() {
    const t = setup.loadout.training, out = (tip, n = 0) => ({ tip, n, track, spare: st.purse > 200 && tip !== 'spend' ? st.purse : 0, secLeft: Math.max(0, Math.ceil((END_TICK - st.tick) / C.TPS)) });   // spare: coins left over, a second line under the answer to the reason
    let free = 0, track = C.TRACKS[0];
    for (const T of towers) if (T.level) free += Math.max(0, C.GARRISON_MAX - T.men);
    for (const k of C.TRACKS) if (t[k] < t[track]) track = k;
    const want = WANT[causeOf()];                   // the track that answers the reason of the defeat, unless it is already ahead of the rest
    if (want && t[want] < C.TRACK_MAX && t[want] <= t[track] + 1) track = want;
    const cause = causeOf(), open = Math.floor(Math.max(openT[0], openT[1]) / C.TPS);
    if (cause === 'sneak') { let n = 0; for (const q of [0, 3]) if (!towers[q].level || !towers[q].men) n++; return n ? out('side', n) : out('wolves'); }
    if (cause === 'raiser' || cause === 'ram' || cause === 'wall' || cause === 'boss') return out(cause);
    if (st.purse > 200 && cause !== 'storm') return out('spend', st.purse);      // no threat did it: a full purse explains the defeat
    if (cause === 'gate' || cause === 'open' || cause === 'storm') return !gates[0].built || !gates[1].built ? out('walls') : cause === 'storm' ? out('storm') : open > 25 ? out('repair', open) : out('gate');
    if (st.purse > 40) return out('spend', st.purse);
    if (free >= 3) return out('garrison', free);
    if (!gates[0].built || !gates[1].built) return out('walls');
    return tree.lit ? out('train', t[track]) : out('tree');
  }
  /** FNV-1a over the whole visible state: for tests and to compare client with server. */
  function hash() {
    let h = 0x811c9dc5 | 0;
    const f = new Float64Array(1), u = new Uint32Array(f.buffer);
    const add = (v) => { f[0] = v; h = Math.imul(h ^ u[0], 16777619); h = Math.imul(h ^ u[1], 16777619); };
    for (const v of [st.tick, st.purse, st.kills, tree.hp, lord.x, lord.z, lord.hp, rs, st.coinsEarned, gates[0].hp, gates[1].hp, st.treasury.amount, rel.n, rel.left, rel.strikes, bas.n, basHits]) add(v);
    for (let i = 0; i < E.hi; i++) if (E.on[i]) { add(i); add(E.x[i]); add(E.z[i]); add(E.hp[i]); }
    for (let i = 0; i < A.hi; i++) if (A.on[i]) { add(i); add(A.x[i]); add(A.z[i]); add(A.hp[i]); }
    for (let i = 0; i < K.hi; i++) if (K.on[i]) { add(i); add(K.x[i]); add(K.z[i]); add(K.v[i]); }
    return h >>> 0;
  }

  const sim = { setup, state: st, events: ev, step, result, advice, hash, derived: D };
  for (let i = 0; i < D.startArchers; i++) addAlly(0, lord.x + SLOTS[i][0], lord.z + SLOTS[i][1]);
  for (const c of C.START_COINS) { putCoin(c[0], c[1], 1, 0); K.born[K.hi - 1] = -60; }
  countPeople();
  buildGrid();
  for (let i = 0; i < plots.length; i++) plotInfo(i);
  stepQuest(); pickHint();
  sim.events = ev = [];
  return sim;
}

/** Where to ride first when a palisade stands between two points: the gate, then the target. Used by people and bots. */
export function navPoint(state, x, z, tx, tz) {
  const g0 = state.gates[0], g1 = state.gates[1], inA = x < 13 && z < 13, inB = tx < 13 && tz < 13;
  const crossE = g0.built && (x < 13) !== (tx < 13), crossS = g1.built && (z < 13) !== (tz < 13);
  if (!crossE && !crossS) return { x: tx, z: tz };
  let g;
  if (inA !== inB) {                                // in or out: the gate of the wall that is closer to the outer point
    const ox = inA ? tx : x, oz = inA ? tz : z;
    g = g0.built && g1.built ? (ox - 13 > oz - 13 ? 0 : 1) : g0.built ? 0 : 1;
    if (g === 0 && !crossE) g = 1; else if (g === 1 && !crossS) g = 0;
  } else return { x: Math.max(tx, 15), z: Math.max(tz, 15) };       // both outside: around the corner
  if (g === 0) {
    if (Math.abs(z + 3) > 1.1) return { x: x < 13 ? 11.8 : 14.2, z: -3 };
    return { x: x < 13 ? 14.4 : 11.6, z: -3 };
  }
  if (Math.abs(x + 3) > 1.1) return { x: -3, z: z < 13 ? 11.8 : 14.2 };
  return { x: -3, z: z < 13 ? 14.4 : 11.6 };
}

// ---------- log ----------
const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefg';      // 33 directions
/** Directions of all ticks -> run-length string: letter + count (count 1 is omitted), e.g. "A30B5C". */
export function encodeLog(dirs) {
  let s = '', i = 0;
  const n = Math.min(dirs.length, MAX_TICKS);
  while (i < n) {
    let j = i + 1;
    while (j < n && dirs[j] === dirs[i]) j++;
    s += ALPHA[dirs[i]] + (j - i > 1 ? j - i : '');
    i = j;
  }
  return s;
}
/** Strict: throws Error('bad_log') on anything encodeLog could not produce. */
export function decodeLog(str) {
  if (typeof str !== 'string' || str.length > MAX_TICKS * 2) throw new Error('bad_log');
  const out = new Uint8Array(MAX_TICKS);
  let n = 0, i = 0, prev = -1;
  while (i < str.length) {
    const d = ALPHA.indexOf(str[i++]);
    if (d < 0 || d === prev) throw new Error('bad_log');
    prev = d;
    let c = 0, digits = 0;
    while (i < str.length) {
      const k = str.charCodeAt(i) - 48;
      if (k < 0 || k > 9) break;
      if ((digits === 0 && k === 0) || ++digits > 5) throw new Error('bad_log');
      c = c * 10 + k; i++;
    }
    if (digits > 0 && c < 2) throw new Error('bad_log');
    if (digits === 0) c = 1;
    if (n + c > MAX_TICKS) throw new Error('bad_log');
    out.fill(d, n, n + c); n += c;
  }
  return out.subarray(0, n);
}
/** Plays a log (string or array). result.done = false when the log stops before the end of the battle. */
export function replay(setup, log) {
  const dirs = typeof log === 'string' ? decodeLog(log) : log, sim = createSim(setup);
  for (let i = 0; i < dirs.length && sim.state.phase !== 'end'; i++) sim.step(dirs[i]);
  const r = sim.result();
  r.hash = sim.hash();
  return r;
}
