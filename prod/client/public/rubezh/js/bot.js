// Autoplay bots: casual (a usual person), good, arrow and newbie (follow the green arrow only), idle. Used by ?bot=1 and by tools/balance.mjs.
// A bot only reads sim.state and answers with a direction 0..32, the same as a finger on the joystick.
import * as C from './config.js';
import { navPoint, dirOf } from './sim.js';

export const SPEC = {
  // shop: a pad this near is bought at once when fewer than `calm` enemies press
  // skill: by evening, share of the time (4 s pieces) he plays by his own plan (master) and not by the arrow (choose): the casual one is new on evening 1
  // ram: stops the ram in the gate; hunt: how thick a crowd before the necromancer does not frighten him (0 = never rides out); back: where he stands behind a gate; deep: how far from the tree he meets a crowd inside
  // react: seconds between decisions; err: how far the aim misses (m); fight: how much he likes to chase; care: hp share to run
  casual: { ram: 1, hunt: 0, back: 10.9, deep: 0.75, skill: [0, 1, 1, 1, 1, 1, 1], react: 0.4, err: 0.5, lazy: 0.15, care: 0.3, guard: 0.5, alarm: 5, dist: 6.5, brave: 9, shop: 2.5, calm: 2 },
  // rides where the green arrow points and nothing else: the promise of the rules card is measured by him. newbie: the same with the slow hands of the casual one
  arrow: { arrow: 1, react: 0.25, err: 0.25, lazy: 0.03, care: 0.45 },
  // literal: slower still, up to a second late, and never rides back when wounded
  newbie: { arrow: 1, react: 0.4, err: 0.5, lazy: 0.15, care: 0.3 },
  literal: { arrow: 1, react: 0.65, err: 0.5, lazy: 0.05, care: 0 },
  good: { ram: 1, hunt: 5, back: 10.9, deep: 0.65, skill: [1, 1, 1, 1, 1, 1, 1], react: 0.25, err: 0.25, lazy: 0.03, care: 0.45, guard: 0.4, alarm: 14, dist: 5, brave: 16, shop: 6, calm: 6 },
};

/** makeBot(name, seed) -> (sim) => dir */
export function makeBot(name = 'casual', seed = 1) {
  if (name === 'idle') return () => 0;
  const P = SPEC[name] || SPEC.casual, every = Math.round(P.react * C.TPS);
  let r = (seed ^ 0x2f6e2b1) >>> 0, next = 0, goal = null, ex = 0, ez = 0, wait = 0, dir = 0, turn = 0, smart = false;
  const rnd = () => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return r / 4294967296; };

  function choose(s) {
    const L = s.lord, E = s.enemies, plot = (id) => s.plots[C.PLOT_INDEX[id]];
    const d2 = (o) => (o.x - L.x) * (o.x - L.x) + (o.z - L.z) * (o.z - L.z);
    // enemies close to the lord, and those who gnaw a gate or the tree
    let near = 0, atTree = 0, tx = 0, tz = 0;
    const atGate = [0, 0];
    for (let i = 0; i < E.hi; i++) if (E.on[i]) {
      const x = E.x[i], z = E.z[i], w = E.kind[i] >= 4 ? 8 : 1;
      if ((x - L.x) * (x - L.x) + (z - L.z) * (z - L.z) < 9) near += w;
      const dx = x - s.tree.x, dz = z - s.tree.z;
      if (dx * dx + dz * dz < 49 || (x < 13 && z < 13)) { atTree += w; tx += x * w; tz += z * w; }
      for (let g = 0; g < 2; g++) { const a = x - s.gates[g].x, b = z - s.gates[g].z; if (a * a + b * b < 36) atGate[g] += w; }
    }
    if (L.hp < L.max * P.care && near > 1) return { x: s.tree.x + 2.6, z: s.tree.z + 3.4 };
    // the boss beside him: the arrow says to beat him, a person keeps the distance of a javelin
    if (s.hint.kind === 'boss' && L.stun === 0 && near < P.brave) {
      const x = s.hint.tx, z = s.hint.tz, dx = s.tree.x - x, dz = s.tree.z - z, d = Math.sqrt(dx * dx + dz * dz) || 1, k = Math.min(P.dist, d) / d;
      return { x: x + dx * k, z: z + dz * k };
    }
    // a pad a few steps away that can be paid now, and nobody presses: buys at once
    if (near < P.calm && atTree < P.calm * 2 && s.purse >= 30) {
      let b = null, bd = P.shop * P.shop;
      for (const q of s.plots) if (q.on && !q.full && !q.locked && q.cost > 0 && q.left <= s.purse) { const d = d2(q) * (q.id === s.goal.plot ? 0.3 : 1); if (d < bd) { bd = d; b = q; } }
      if (b) return b;
    }
    if (atTree > 2) {                               // defend: stand between, not inside the crowd
      const x = tx / atTree, z = tz / atTree;
      return { x: x * 0.55 + s.tree.x * 0.45 + 1.5, z: z * 0.55 + s.tree.z * 0.45 + 1.5 };
    }
    // wolves at the tree: ride to them, but not at once
    if (s.hint.kind === 'tree' && s.wave < 5 && (s.hint.tx - s.tree.x) * (s.hint.tx - s.tree.x) + (s.hint.tz - s.tree.z) * (s.hint.tz - s.tree.z) < P.alarm * P.alarm) return { x: s.hint.tx * 0.6 + s.tree.x * 0.4 + 1, z: s.hint.tz * 0.6 + s.tree.z * 0.4 + 1 };
    // bought here: step aside, the pad takes nothing until he leaves it
    for (const p of s.plots) if (p.locked) return { x: p.x + (L.x > p.x ? 1 : -1) * (p.half + 1.6), z: p.z + (L.z > p.z ? 1 : -1) * (p.half + 1.6) };
    const h = s.hint, p = h.plot ? plot(h.plot) : null;
    const pay = (q) => q.on && !q.full && !q.locked && (q.cost > 0 ? q.left <= s.purse : s.retinue > 2);
    if (p && pay(p) && near < 9) return p;
    if (s.treasury.amount >= 14 && near < 6) return s.treasury;
    // worst gate: come and shoot from behind it, it also mends
    let g = -1;
    for (let k = 0; k < 2; k++) if (s.gates[k].built && (atGate[k] > 5 || s.gates[k].hp < s.gates[k].max * P.guard) && (g < 0 || s.gates[k].hp < s.gates[g].hp)) g = k;
    if (g >= 0 && near < 12) return g === 0 ? { x: 10.4, z: -3.6 } : { x: -3.6, z: 10.4 };
    // coins, but not in the middle of a crowd
    const K = s.coins;
    let best = null, bd = 1e9;
    for (let i = 0; i < K.hi; i++) if (K.on[i] && !K.fly[i]) {
      const c = { x: K.x[i], z: K.z[i] }, far = c.x > 13 || c.z > 13;
      let d = d2(c) + (far && s.wave >= 4 ? 160 : 0);
      if (c.x > 24 || c.z > 24) d += 300;
      if (d < bd) { bd = d; best = c; }
    }
    if (best && bd < 520) {
      let crowd = 0;
      for (let i = 0; i < E.hi; i++) if (E.on[i]) { const a = E.x[i] - best.x, b = E.z[i] - best.z; if (a * a + b * b < 12) crowd += E.kind[i] >= 4 ? 6 : 1; }
      if (crowd < 4 + s.retinue * 0.5) return best;
    }
    // go where the horde is, keep the distance of a bow
    let b = -1; bd = 1e9;
    for (let i = 0; i < E.hi; i++) if (E.on[i]) { const x = E.x[i] - s.tree.x, z = E.z[i] - s.tree.z, d = x * x + z * z; if (d < bd) { bd = d; b = i; } }
    if (b >= 0) {
      const x = E.x[b] - s.tree.x, z = E.z[b] - s.tree.z, d = Math.sqrt(bd) || 1, k = Math.max(3, Math.min(d - 6, 14)) / d;
      return { x: s.tree.x + x * k, z: s.tree.z + z * k };
    }
    return p || { x: 5, z: 3 };
  }

  // ---------- the good player: plans purchases himself, holds the pressed gate from behind it, answers every threat ----------
  const WORTH = { garrison: 9, recruit: 5, tower: 7, barracks: 6, wall: 8, forge: 5, treasury: 5, weapon: 6, towerUp: 5, townhall: 4, knights: 5, tree: 6 };
  let held = 0;
  function master(s) {
    const L = s.lord, E = s.enemies, d2 = (x, z) => (x - L.x) * (x - L.x) + (z - L.z) * (z - L.z);
    let near = 0, bite = 0, tx = 0, tz = 0, inN = 0, big = 0;
    const press = [0, 0];
    for (let i = 0; i < E.hi; i++) if (E.on[i]) {
      const x = E.x[i], z = E.z[i], b = E.kind[i] >= 4, w = b ? 7 : E.kind[i] === 2 ? 2 : 1, d = d2(x, z);
      if (d < 9) near += w;
      if (b && d < 25 && x < 13 && z < 13) big++;
      if (x < 12.8 && z < 12.8) { const q = (x + 4) * (x + 4) + (z + 4) * (z + 4), k = w * (q < 30 ? 3 : 1) * (E.sneak[i] ? 2 : 1); inN += w; tx += x * k; tz += z * k; bite += k; }
      else for (let g = 0; g < 2; g++) { const a = x - s.gates[g].x, c = z - s.gates[g].z, q = a * a + c * c; if (q < 170) press[g] += w * (q < 36 ? 2 : 1); }
    }
    const G = s.gates, share = (g) => G[g].built ? G[g].hp / G[g].max : 0.6;
    if (L.hp < L.max * P.care && near > 1) {        // back to the tree, away from the crowd
      const x = tx / (bite || 1), z = tz / (bite || 1);
      return bite > 3 ? { x: s.tree.x + (s.tree.x - x) * 0.6 - 2, z: s.tree.z + (s.tree.z - z) * 0.6 - 2 } : { x: 1, z: 1 };
    }
    // the ram at a gate: into the opening, his blow is stopped by the lance; the necromancer: a quick ride out while the crowd before him is thin
    if (P.ram && s.ram >= 0 && bite < 12) {
      const x = E.x[s.ram], z = E.z[s.ram], g = x > z ? 0 : 1;
      if (G[g].built && !G[g].broken && (g ? z : x) < 19 && Math.abs((g ? x : z) + 3) < 4) return g ? { x: -3, z: 12.3 } : { x: 12.3, z: -3 };
    }
    if (P.hunt && s.raiser >= 0 && bite < 4 && L.hp > L.max * 0.6 && s.retinue >= 6) {
      const x = E.x[s.raiser], z = E.z[s.raiser]; let n = 0;
      if (x < 23.5 && z < 23.5) {
        for (let i = 0; i < E.hi; i++) if (E.on[i] && E.x[i] + E.z[i] > 6) { const p = E.x[i] - x, q = E.z[i] - z; if (p * p + q * q < 60) n += E.kind[i] >= 4 ? 8 : 1; }
        const d = Math.sqrt(d2(x, z)) || 1;
        if (n < P.hunt + s.retinue * 0.7) return { x: x + (L.x - x) / d * Math.min(d, 6), z: z + (L.z - z) / d * Math.min(d, 6) };
      }
    }
    const free = near < 5 && bite < 6;
    // pads: the most useful for the ride
    let best = null, bs = 0;
    for (const q of s.plots) {
      if (!q.on || q.full || q.locked) continue;
      if (q.cost > 0 ? q.left > s.purse : s.retinue <= 2) continue;
      let w = WORTH[q.kind];
      if (q.kind === 'recruit') w = s.retinue < 4 + s.wave * 2 ? 8 : 4;
      if (q.id === s.quest.plot) w += 3;
      if (q.kind === 'garrison' && s.retinue < 4 && q.level > 0) w = 3;
      const v = w / (Math.sqrt(d2(q.x, q.z)) + 4);
      if (v > bs) { bs = v; best = q; }
    }
    const rush = Math.max(press[0] * (1.6 - share(0)), press[1] * (1.6 - share(1)));
    if (best && (free || d2(best.x, best.z) < 16) && (rush < 45 || d2(best.x, best.z) < 90)) return best;
    if (bite > 2) {                                 // inside the walls: strike them, giants from the distance of a javelin
      const x = tx / bite, z = tz / bite, k = big ? P.deep * 0.55 : P.deep;
      return { x: x * k + s.tree.x * (1 - k) + 1.2, z: z * k + s.tree.z * (1 - k) + 1.2 };
    }
    for (const p of s.plots) if (p.locked) return { x: p.x + (L.x > p.x ? 1 : -1) * (p.half + 1.6), z: p.z + (L.z > p.z ? 1 : -1) * (p.half + 1.6) };
    if (s.treasury.amount >= 10 && rush < 30) return s.treasury;
    // coins that lie safely
    const K = s.coins; let c = null, cs = 0;
    for (let i = 0; i < K.hi; i++) if (K.on[i] && K.fly[i] !== 1 && K.x[i] < 23 && K.z[i] < 23) {
      const out = K.x[i] > 13 || K.z[i] > 13, d = Math.sqrt(d2(K.x[i], K.z[i])) + (out ? 5 : 0), v = Math.min(8, K.v[i] + 1) / (d + 3);
      if (v > cs) { let n = 0; for (let j = 0; j < E.hi; j++) if (E.on[j]) { const a = E.x[j] - K.x[i], b = E.z[j] - K.z[i]; if (a * a + b * b < 16) n += E.kind[j] >= 4 ? 8 : 1; } if (n < (out ? 3 : 5) + s.retinue * 0.4) { cs = v; c = { x: K.x[i], z: K.z[i] }; } }
    }
    if (c && rush < 26) return c;
    // the pressed gate: from behind it the lance, the bows and the repair work together
    const v0 = press[0] * (1.6 - share(0)) * (held === 0 ? 1.3 : 1), v1 = press[1] * (1.6 - share(1)) * (held === 1 ? 1.3 : 1);
    if (v0 + v1 > 3 || share(0) < 0.95 || share(1) < 0.95) {
      held = v0 + v1 > 3 ? (v0 >= v1 ? 0 : 1) : share(0) <= share(1) ? 0 : 1;
      const back = G[held].built && !G[held].broken ? P.back : 9.4;
      return held === 0 ? { x: back, z: -3 } : { x: -3, z: back };
    }
    return c || { x: 6.5, z: 6.5 };
  }
  // ---------- follows the arrow of the game: sim.state.hint is all he knows; only a badly wounded lord goes back to the tree ----------
  function away(s) {                                // from the foes inside the walls, else to the middle of the yard
    const E = s.enemies; let n = 0, x = 0, z = 0;
    for (let i = 0; i < E.hi; i++) if (E.on[i] && E.x[i] < 12.8 && E.z[i] < 12.8) { n++; x += E.x[i]; z += E.z[i]; }
    return n > 2 ? { x: s.tree.x + (s.tree.x - x / n) * 0.6 - 2, z: s.tree.z + (s.tree.z - z / n) * 0.6 - 2 } : { x: 1, z: 1 };
  }
  function follow(s) {
    const L = s.lord, E = s.enemies, h = s.hint;
    if (L.hp < L.max * P.care) for (let i = 0, n = 0; i < E.hi; i++) if (E.on[i] && (E.x[i] - L.x) * (E.x[i] - L.x) + (E.z[i] - L.z) * (E.z[i] - L.z) < 9 && ++n > 1) return away(s);
    return h;                                       // right to the point: for a living foe the game itself stops a few steps before him
  }
  return (sim) => {
    const s = sim.state, L = s.lord;
    if (s.phase !== 'play') return 0;
    if (s.tick >= next) {
      next = s.tick + every + Math.floor(rnd() * every * 0.5);
      if (rnd() < P.lazy) wait = every;             // a person looks around sometimes
      if (s.tick >= turn) { turn = s.tick + 120; smart = rnd() < (P.skill ? P.skill[s.night - 1] : 0); }
      { const g = (P.arrow ? follow : smart ? master : choose)(s); goal = { x: g.x, z: g.z }; }
      ex = (rnd() - 0.5) * 2 * P.err; ez = (rnd() - 0.5) * 2 * P.err;
      const t = goal, n = navPoint(s, L.x, L.z, t.x + ex, t.z + ez), dx = n.x - L.x, dz = n.z - L.z;
      dir = dx * dx + dz * dz < 0.5 ? 0 : dirOf(dx, dz);
    }
    if (wait > 0) { wait--; return 0; }
    if (goal && dir) {                              // stop in time on the pad
      const dx = goal.x + ex - L.x, dz = goal.z + ez - L.z;
      if (dx * dx + dz * dz < 0.45) dir = 0;
    }
    if (dir && s.tick % 6 === 0 && goal) dir = around(s, dir);
    return dir;
  };

  // a building on the way: turn a little to the side
  function around(s, d0) {
    const L = s.lord, n = navPoint(s, L.x, L.z, goal.x + ex, goal.z + ez), dx = n.x - L.x, dz = n.z - L.z;
    let d = dirOf(dx, dz) || d0;
    if (L.vx * L.vx + L.vz * L.vz < 2.5 && s.lord.stun === 0) d = ((d - 1 + (r & 64 ? 9 : 23)) % 32) + 1;
    return d;
  }
}
