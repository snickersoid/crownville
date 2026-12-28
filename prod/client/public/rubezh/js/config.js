// «Рубеж»: map, plots, waves, balance, looks. Pure data + pure functions.
// Used by the simulation (browser and server) and by the scene: no DOM, no Date, no Math.random, no trig.
// World: metres, x right-east, z south, y up. A yaw is never stored, only unit vectors (fx,fz).

export const RULES_V = 5;              // bump on any change that alters battle results
export const TICK = 1 / 30;
export const TPS = 30;
export const MAX_TICKS = 12000;
export const MAX_ENEMIES = 520;
export const MAX_ALLIES = 64;
export const MAX_COINS = 420;
export const MAX_SHOTS = 256;

// ---------- map ----------
export const BOUNDS = { x0: -14, x1: 30, z0: -14, z1: 30 };      // the lord can ride here
export const WORLD = { x0: -26, x1: 48, z0: -26, z1: 48 };       // terrain to draw
export const VILLAGE = { x0: -13, x1: 13, z0: -13, z1: 13 };
export const CLIFF = { x: -17, z: -17 };                         // rocks beyond x<-17 and z<-17
export const LORD_START = { x: 0.6, z: 2.8 };
// the first coins lie on the way from the lord to the barracks pad: the first ride buys the first archers
export const START_COINS = [[-3.7, 2.5], [-4.05, 1.9], [-4.4, 2.6], [-4.75, 1.8], [-5.1, 2.5], [-5.45, 1.9]];
export const TREE = { x: -4, z: -4, r: 1.7 };
export const BARRACKS = { x: -9, z: 2, hx: 2.4, hz: 1.9 };       // half sizes of the footprint
export const TOWNHALL = { x: -9, z: -9, hx: 2.4, hz: 2.2 };
export const FORGE = { x: 3, z: -8, hx: 1.5, hz: 1.2 };
export const TREASURY = { x: 6, z: -2, half: 1.4 };              // flat pad, no collision
export const TOWER_R = 1.05;
export const TOWER_H = [0, 2.6, 3.0, 3.5];                       // platform height by level
// places of the 4 archers on the platform
export const TOWER_SLOTS = [[0.42, 0.42], [-0.42, 0.42], [0.42, -0.42], [-0.42, -0.42]];

export const TOWERS = [
  { id: 't1', x: 10, z: -9, garrison: [7.2, -9], up: [10, -12] },
  { id: 't2', x: 10, z: 4, garrison: [7.2, 4], up: [10, 7] },
  { id: 't3', x: 4, z: 10, garrison: [4, 7.2], up: [7, 10] },
  { id: 't4', x: -9, z: 10, garrison: [-9, 7.2], up: [-6.2, 10] },
];

// palisade: axis 'x' = the wall stands on x=at and runs along z; 'z' = on z=at along x
export const WALLS = [
  { id: 'wallE', axis: 'x', at: 13, from: -17, to: 13, gate: -3, gateHalf: 2, gx: 13, gz: -3 },
  { id: 'wallS', axis: 'z', at: 13, from: -17, to: 13, gate: -3, gateHalf: 2, gx: -3, gz: 13 },
];

// brown trampled roads to draw; width = full width of the trodden band
export const ROADS = [
  { id: 'E', width: 5.6, pts: [[46, -7], [33, -4.2], [22, -4.6], [13, -3]] },
  { id: 'S', width: 5.6, pts: [[-7, 46], [-4.2, 33], [-4.6, 22], [-3, 13]] },
  { id: 'SE', width: 5.2, pts: [[40, 40], [28, 27], [17.5, 17.5]] },
  { id: 'SEe', width: 3.6, pts: [[17.5, 17.5], [16.6, 7], [15.2, -2.6]] },
  { id: 'SEs', width: 3.6, pts: [[17.5, 17.5], [7, 16.6], [-2.6, 15.2]] },
  { id: 'inE', width: 3, pts: [[13, -3], [5, -4.6], [-1, -4]] },
  { id: 'inS', width: 3, pts: [[-3, 13], [-2, 5], [-3.6, -1]] },
];

// sunken parts of roads E and S: along = coordinate that grows away from the village
export const TRENCHES = [
  { road: 'E', axis: 'x', from: 19, to: 33, half: 3.1, side: 1.1, depth: 1.4 },
  { road: 'S', axis: 'z', from: 19, to: 33, half: 3.1, side: 1.1, depth: 1.4 },
];

// enemy routes: [x, z, half width of the column]; the last point is the tree
export const ROUTES = [
  { id: 'E', gate: 0, pts: [[45, -6.8, 2.6], [33, -4.2, 2.6], [22, -4.6, 2.6], [15.4, -3.2, 1.7], [11.5, -3, 1.4], [5, -4.4, 1.8], [-4, -4, 1]] },
  { id: 'S', gate: 1, pts: [[-6.8, 45, 2.6], [-4.2, 33, 2.6], [-4.6, 22, 2.6], [-3.2, 15.4, 1.7], [-3, 11.5, 1.4], [-2.4, 5, 1.6], [-4, -4, 1]] },
  { id: 'SEe', gate: 0, pts: [[39, 39, 2.4], [28, 27, 2.4], [17.6, 17.2, 1.8], [16.6, 7, 1.4], [15.6, -2.2, 1.3], [11.5, -3, 1.4], [5, -4.4, 1.8], [-4, -4, 1]] },
  { id: 'SEs', gate: 1, pts: [[39, 39, 2.4], [28, 27, 2.4], [17.2, 17.6, 1.8], [7, 16.6, 1.4], [-2.2, 15.6, 1.3], [-3, 11.5, 1.4], [-2.4, 5, 1.6], [-4, -4, 1]] },
  // wolves that slip past the gates: they jump over the palisade where the first two towers do not reach and run to the tree
  { id: 'SNe', gate: 0, sneak: true, pts: [[45, -6.8, 2], [33, -4.2, 2], [22, -7.6, 1.6], [16, -8.6, 1.2], [11.2, -6.9, 0.9], [5, -5.4, 1.2], [-4, -4, 1]] },
  { id: 'SNs', gate: 1, sneak: true, pts: [[-6.8, 45, 2], [-4.2, 33, 2], [-7.4, 22, 1.6], [-8.4, 16, 1.2], [-6.7, 11.2, 0.9], [-4.7, 5, 1], [-4, -4, 1]] },
];

// spiked barricades: [x, z, alongX?] (length about 3 m); the lord rides around them
export const HEDGEHOGS = [
  [19, 2.5, 0], [22.5, 9, 1], [9, 21.5, 1], [2, 19.5, 1], [24, -11, 0], [18, -11.5, 0],
  [-11, 19.5, 1], [-12, 25, 0], [23, 17, 0], [15, 24.5, 1], [28.5, 4, 0], [5, 28, 1],
];
// decor with fixed places so that nothing stands on a plot: [x, z]
export const DECOR = {
  gifts: [[-2.1, -6.2], [-6.4, -4.6], [-5.6, -6.2]],
  snowmen: [[0.6, -11.4], [-12, 6], [15.8, -13.5]],
  lanterns: [[-1.2, 0.2], [2.4, 0.6], [8.6, -5.8], [-5.8, 8.2], [1.4, 12.2], [12.2, 1.6]],
  houses: [[-13.4, -3.6], [-3.2, -12.8]],
};

// ---------- pads ----------
// kind: recruit | barracks | tower | garrison | towerUp | wall | treasury | forge | weapon | townhall | knights | tree
// icon: name for the decal; cost: price of level i (free pads have none);
// stages: the building is paid in this many equal parts of `cost`, every part gives something at once; half: half side of the square
export const PLOTS = [
  { id: 'recruit', kind: 'recruit', x: -4.9, z: 2, half: 1.55, icon: 'archer' },
  { id: 'barracks', kind: 'barracks', x: -5.2, z: 5.4, half: 1.15, icon: 'chevrons', cost: [10, 40] },
  { id: 't1', kind: 'tower', tower: 0, x: 10, z: -9, half: 1.25, icon: 'bow', cost: [30] },
  { id: 't2', kind: 'tower', tower: 1, x: 10, z: 4, half: 1.25, icon: 'bow', cost: [5] },
  { id: 't3', kind: 'tower', tower: 2, x: 4, z: 10, half: 1.25, icon: 'bow', cost: [15] },
  { id: 't4', kind: 'tower', tower: 3, x: -9, z: 10, half: 1.25, icon: 'bow', cost: [30] },
  { id: 'g1', kind: 'garrison', tower: 0, x: 7.2, z: -9, half: 1.2, icon: 'helmet' },
  { id: 'g2', kind: 'garrison', tower: 1, x: 7.2, z: 4, half: 1.2, icon: 'helmet' },
  { id: 'g3', kind: 'garrison', tower: 2, x: 4, z: 7.2, half: 1.2, icon: 'helmet' },
  { id: 'g4', kind: 'garrison', tower: 3, x: -9, z: 7.2, half: 1.2, icon: 'helmet' },
  { id: 'u1', kind: 'towerUp', tower: 0, x: 10, z: -12, half: 1.15, icon: 'towerUp', cost: [45, 140] },
  { id: 'u2', kind: 'towerUp', tower: 1, x: 10, z: 7, half: 1.15, icon: 'towerUp', cost: [45, 140] },
  { id: 'u3', kind: 'towerUp', tower: 2, x: 7, z: 10, half: 1.15, icon: 'towerUp', cost: [45, 140] },
  { id: 'u4', kind: 'towerUp', tower: 3, x: -6.2, z: 10, half: 1.15, icon: 'towerUp', cost: [45, 140] },
  { id: 'wallE', kind: 'wall', wall: 0, x: 10.3, z: 0.4, half: 1.2, icon: 'wall', cost: [20] },
  { id: 'wallS', kind: 'wall', wall: 1, x: 0.4, z: 10.3, half: 1.2, icon: 'wall', cost: [25] },
  { id: 'treasury', kind: 'treasury', x: 6, z: -2, half: 1.4, icon: 'coins', cost: [25] },
  { id: 'forge', kind: 'forge', x: 3, z: -8, half: 1.5, icon: 'anvil', cost: [50] },
  { id: 'weapon', kind: 'weapon', x: 6.3, z: -6.4, half: 1.15, icon: 'sword', cost: [40, 80, 120] },
  { id: 'townhall', kind: 'townhall', x: -9, z: -9, half: 2, icon: 'crown', cost: [27], stages: 3 },
  { id: 'knights', kind: 'knights', x: -5.3, z: -9.4, half: 1.35, icon: 'shield' },
  { id: 'tree', kind: 'tree', x: -1, z: -4, half: 1.2, icon: 'star', cost: [35], stages: 3 },
];
export const PLOT_INDEX = {};
for (let i = 0; i < PLOTS.length; i++) PLOT_INDEX[PLOTS[i].id] = i;

// recruit pads: price of the n-th batch and its size (the last value repeats)
export const RECRUIT_COST = [2, 3, 4, 6, 8, 10, 12, 14, 16, 18, 20];
export const RECRUIT_SIZE = [2, 2, 3, 3, 4];
export const KNIGHT_COST = [30, 30, 40, 50];
export const KNIGHT_SIZE = 4;
export const KNIGHT_MAX = 12;
export const RETINUE_MAX = [10, 16, 24];           // by barracks level 1..3
export const GARRISON_MAX = 4;

// ---------- quest chain ----------
// done when `need(counter) >= n`; counters are in state.counts, see sim.js. text key = 'q_' + id
export const QUEST_CHAIN = [
  { id: 'recruit', plot: 'recruit', count: 'recruits', n: 1 },
  { id: 'tower', plot: 't2', count: 't2', n: 1 },
  { id: 'garrison', plot: 'g2', count: 'g2', n: 2 },
  { id: 'barracks', plot: 'barracks', count: 'barracks', n: 2 },
  { id: 'wallE', plot: 'wallE', count: 'wallE', n: 1 },
  { id: 'tower2', plot: 't3', count: 't3', n: 1 },
  { id: 'treasury', plot: 'treasury', count: 'treasury', n: 1 },
  { id: 'wallS', plot: 'wallS', count: 'wallS', n: 1 },
  { id: 'forge', plot: 'forge', count: 'forge', n: 1 },
  { id: 'townhall', plot: 'townhall', count: 'townhall', n: 1 },
  { id: 'knights', plot: 'knights', count: 'knights', n: 1 },
  { id: 'tree', plot: 'tree', count: 'tree', n: 1 },
];

// what to buy when the chain is over, by importance
export const LATE = ['u2', 'weapon', 'knights', 't1', 'u3', 't4', 'barracks', 'u1', 'u4', 'recruit'];

// ---------- enemies ----------
export const E_GRUNT = 0, E_RUNNER = 1, E_SHIELD = 2, E_NECRO = 3, E_MORAK = 4, E_KING = 5, E_SURMAG = 6;
// r = body radius, h = model height for bars and numbers, reach = metres from the body edge, cd = seconds
export const ENEMIES = [
  { id: 'grunt', hp: 40, speed: 1.75, dmg: 7, cd: 1.0, reach: 0.9, r: 0.34, h: 1.7, coin: 1 },
  { id: 'runner', hp: 30, speed: 2.9, dmg: 5, cd: 0.8, reach: 0.9, r: 0.34, h: 1.1, coin: 1 },
  { id: 'shield', hp: 110, speed: 1.4, dmg: 9, cd: 1.1, reach: 0.9, r: 0.42, h: 1.9, coin: 2 },
  { id: 'necro', hp: 60, speed: 1.5, dmg: 9, cd: 1.8, reach: 7, r: 0.34, h: 1.8, coin: 2, ranged: true },
  { id: 'morak', hp: 1500, speed: 1.05, dmg: 55, cd: 2.4, reach: 1.5, r: 1.0, h: 4.6, coin: 16, big: true, slam: 2.6 },
  { id: 'king', hp: 4200, speed: 1.0, dmg: 55, cd: 2.4, reach: 1.7, r: 1.15, h: 5.2, coin: 100, coins: true, big: true, slam: 3.0 },
  { id: 'surmag', hp: 7000, speed: 1.0, dmg: 70, cd: 2.2, reach: 1.9, r: 1.25, h: 5.8, coin: 130, coins: true, big: true, slam: 3.4 },
];

// ---------- waves ----------
// start/end in seconds; the clock shows WAVE_HOURS[i] at the start of wave i
export const WAVE_START = [0, 30, 62, 96, 132, 168];
export const BATTLE_END = 224;                      // 00:00: the tree flares up and the Horde shatters
export const MIDNIGHT_LEN = 3.2;                    // seconds of the light ring after 00:00
export const MIDNIGHT_SPEED = 20;                   // m/s of the ring
export const HOUR0 = 18;
// groups: k kind, n units at evening 1, t0..t1 seconds from the wave start, s squad size,
// roads: indexes of ROUTES used in turn, adv: metres already walked, hp: multiplier,
// sneak: slip past the gates and go only for the tree
export const WAVES = [
  { groups: [
    { k: E_GRUNT, n: 3, t0: 0, t1: 0, s: 3, roads: [0], adv: 25 },
    { k: E_GRUNT, n: 3, t0: 1.5, t1: 1.5, s: 3, roads: [2], adv: 27 },
    { k: E_GRUNT, n: 18, t0: 3, t1: 22, s: 3, roads: [0, 2, 0, 3, 0, 1], adv: 14 }] },
  { groups: [
    { k: E_GRUNT, n: 32, t0: 0, t1: 26, s: 4, roads: [0, 3, 2, 0, 1] },
    { k: E_RUNNER, n: 8, t0: 9, t1: 22, s: 4, roads: [2, 1] }] },
  { groups: [
    { k: E_GRUNT, n: 45, t0: 0, t1: 28, s: 5, roads: [0, 1, 2, 3] },
    { k: E_RUNNER, n: 8, t0: 12, t1: 24, s: 4, roads: [1, 0] },
    { k: E_SHIELD, n: 5, t0: 8, t1: 24, s: 2, roads: [0, 1] },
    { k: E_MORAK, n: 1, t0: 5, t1: 5, s: 1, roads: [0], fixed: true },
    { k: E_RUNNER, n: 5, t0: 13, t1: 13, s: 9, roads: [4], adv: 13, hp: 3, sneak: true }] },
  { groups: [
    { k: E_GRUNT, n: 66, t0: 0, t1: 30, s: 6, roads: [1, 0, 3, 2] },
    { k: E_RUNNER, n: 14, t0: 8, t1: 27, s: 5, roads: [2, 1, 0] },
    { k: E_SHIELD, n: 14, t0: 6, t1: 26, s: 3, roads: [0, 1] },
    { k: E_NECRO, n: 3, t0: 14, t1: 22, s: 1, roads: [0, 1, 2], fixed: true },
    { k: E_MORAK, n: 2, t0: 4, t1: 20, s: 1, roads: [1, 0], fixed: true },
    { k: E_RUNNER, n: 6, t0: 12, t1: 12, s: 9, roads: [5], adv: 13, hp: 3.5, sneak: true }] },
  { groups: [
    { k: E_GRUNT, n: 105, t0: 0, t1: 31, s: 9, roads: [0, 1, 2, 3] },
    { k: E_RUNNER, n: 20, t0: 6, t1: 28, s: 5, roads: [1, 0, 3] },
    { k: E_SHIELD, n: 24, t0: 5, t1: 28, s: 4, roads: [1, 0] },
    { k: E_NECRO, n: 5, t0: 8, t1: 26, s: 1, roads: [1, 0, 2], fixed: true },
    { k: E_MORAK, n: 3, t0: 3, t1: 22, s: 1, roads: [0, 1, 2], fixed: true },
    { k: E_RUNNER, n: 14, t0: 7, t1: 22, s: 7, roads: [4, 5], adv: 13, hp: 5, sneak: true }] },
  { groups: [
    { k: E_GRUNT, n: 340, t0: 0, t1: 24, s: 10, roads: [0, 1, 0, 1, 2, 3], hp: 0.95, horde: true },
    // the last column: it is at the gates when the clock strikes, and the light of the tree breaks it there
    { k: E_GRUNT, n: 230, t0: 37, t1: 49, s: 10, roads: [0, 1, 0, 1, 2, 3], adv: 13, horde: true },
    { k: E_RUNNER, n: 30, t0: 8, t1: 30, s: 6, roads: [2, 3, 0, 1] },
    { k: E_SHIELD, n: 26, t0: 2, t1: 24, s: 4, roads: [0, 1] },
    { k: E_NECRO, n: 6, t0: 6, t1: 26, s: 1, roads: [0, 1], fixed: true },
    { k: E_MORAK, n: 3, t0: 3, t1: 18, s: 1, roads: [1, 0, 2], fixed: true }] },
];

// ---------- threats: one new every evening from the second on, the earlier ones stay in a weaker form ----------
// id: text keys th_<id> and th_<id>_d; icon: name for the client
export const THREATS = [null,
  { id: 'horde', icon: 'horde' },      // 1 the crowd itself
  { id: 'wolves', icon: 'wolf' },      // 2 packs jump over the palisade by a side path: towers t1 and t4 or the lord
  { id: 'wall', icon: 'shield' },      // 3 a shield wall stops arrows from the front: strikes of the lord, side towers, frost-fire
  { id: 'raiser', icon: 'skull' },     // 4 a necromancer stands behind and raises the fallen: ride out and kill him
  { id: 'ram', icon: 'ram' },          // 5 a giant who goes only for a gate: a close strike of the lord stops his blow
  { id: 'storm', icon: 'gates' },      // 6 both gates at the same moment, in the former pauses
  { id: 'surmag', icon: 'crown' },     // 7 the second phase of Surmag: faster, wider blows, the dead rise around him
];
export const R_WALL = 1, R_RAISER = 2, R_RAM = 3, R_RISEN = 4, R_STORM = 5;     // enemies.role
// like groups of WAVES, plus: th = number of the threat (comes from this evening on), w = index in WAVES, late = share of n on the later evenings (the wolves: NIGHTS.wolf),
// role, row = men in a row, pair = every squad comes on both roads at once
export const THREAT_GROUPS = [
  { th: 2, w: 1, k: E_RUNNER, n: 10, t0: 14, t1: 14, s: 12, roads: [5], adv: 13, hp: 1.9, sneak: true },
  { th: 2, w: 2, k: E_RUNNER, n: 12, t0: 21, t1: 21, s: 12, roads: [5], adv: 13, hp: 2.3, sneak: true },
  { th: 2, w: 3, k: E_RUNNER, n: 16, t0: 21, t1: 21, s: 12, roads: [4], adv: 13, hp: 2.6, sneak: true },
  { th: 2, w: 4, k: E_RUNNER, n: 24, t0: 12, t1: 27, s: 9, roads: [5, 4], adv: 13, hp: 3, sneak: true },
  { th: 2, w: 5, k: E_RUNNER, n: 30, t0: 14, t1: 34, s: 8, roads: [4, 5], adv: 13, hp: 3, sneak: true },
  { th: 3, w: 2, k: E_SHIELD, n: 8, late: 0.6, t0: 19, t1: 19, s: 12, row: 5, roads: [1], role: R_WALL },
  { th: 3, w: 3, k: E_SHIELD, n: 11, late: 0.6, t0: 10, t1: 10, s: 15, row: 6, roads: [0], role: R_WALL },
  { th: 3, w: 4, k: E_SHIELD, n: 22, late: 0.6, t0: 9, t1: 20, s: 15, row: 6, roads: [1, 0], role: R_WALL },
  { th: 3, w: 5, k: E_SHIELD, n: 22, late: 0.6, t0: 5, t1: 18, s: 15, row: 6, roads: [0, 1], role: R_WALL },
  { th: 4, w: 3, k: E_NECRO, n: 2, late: 0.5, t0: 9, t1: 18, s: 1, roads: [0, 1], role: R_RAISER, hp: 7 },
  { th: 4, w: 4, k: E_NECRO, n: 3, late: 0.4, t0: 7, t1: 20, s: 1, roads: [1, 0], role: R_RAISER, hp: 7 },
  { th: 4, w: 5, k: E_NECRO, n: 4, late: 0.5, t0: 8, t1: 26, s: 1, roads: [0, 1], role: R_RAISER, hp: 7 },
  { th: 5, w: 4, k: E_MORAK, n: 2, late: 0.5, t0: 8, t1: 20, s: 1, roads: [1, 0], role: R_RAM, hp: 3 },
  { th: 5, w: 5, k: E_MORAK, n: 3, late: 0.6, t0: 6, t1: 26, s: 1, roads: [0, 1], role: R_RAM, hp: 3 },
  { th: 6, w: 2, k: E_GRUNT, n: 14, late: 0.5, t0: 29, t1: 29, s: 50, roads: [0], adv: 20, role: R_STORM, hp: 1.1, pair: true },
  { th: 6, w: 3, k: E_GRUNT, n: 22, late: 0.5, t0: 31, t1: 31, s: 50, roads: [0], adv: 20, role: R_STORM, hp: 1.1, pair: true },
  { th: 6, w: 4, k: E_GRUNT, n: 31, late: 0.5, t0: 31, t1: 31, s: 50, roads: [0], adv: 20, role: R_STORM, hp: 1.1, pair: true },
  { th: 6, w: 5, k: E_GRUNT, n: 35, late: 0.5, t0: 28, t1: 28, s: 50, roads: [0], adv: 20, role: R_STORM, hp: 1.1, pair: true },
];
export const THREAT = {
  wallArrow: 0.25, wallFront: 0.6,                 // share of an arrow that hits from the front; cosine that still counts as the front
  raiseEvery: 4.5, raiseR: 9, raiseMax: 5, raiseAge: 14, raiseHp: 0.6, raiseStop: 9,      // seconds, metres, men, seconds since the death, share of hp, metres outside of a whole gate where he stands
  stormCoin: 0.1,                                 // share of the usual coins of a man of the storm
  ramGate: 4, ramStop: 1.1, ramSpeed: 1.25,      // his blow on a gate; seconds without a blow after a close strike of the lord
  phaseHp: 0.5, phaseAt: 26, phaseSpeed: 1.45, phaseDmg: 1.25, phaseR: 1.2, phaseDead: 14,      // the second phase of Surmag: share of hp or seconds since his arrival
};

// evenings 1..7: multipliers of the horde; hordeN = multiplier of the last crowd (screen limit),
// wolf = multiplier of the packs of WAVES (the packs of THREAT_GROUPS after evening 2 take 0.4 of it), coin = multiplier of the coins of a kill (the crowd is larger), bossK = multiplier of the health of the boss (tuned by tools/balance.mjs, column boss%)
export const NIGHTS = [
  { hp: 1.13, n: 1.0, wolf: 1, hordeN: 1.0, dmg: 1.42, coin: 1, boss: -1 },
  { hp: 3.57, n: 1.4, wolf: 1.4, hordeN: 1.02, dmg: 1.75, coin: 0.75, boss: -1 },
  { hp: 3.55, n: 1.45, wolf: 0.45, hordeN: 1.04, dmg: 1.85, coin: 0.75, boss: E_KING, bossK: 3.6 },
  { hp: 3.63, n: 1.5, wolf: 0.8, hordeN: 1.06, dmg: 2, coin: 0.75, boss: E_KING, bossK: 4.1 },
  { hp: 3.77, n: 1.55, wolf: 1.2, hordeN: 1.07, dmg: 2.48, coin: 0.71, boss: E_KING, bossK: 6 },
  { hp: 4, n: 1.6, wolf: 0.5, hordeN: 1.08, dmg: 2.35, coin: 0.75, boss: E_KING, bossK: 7.1 },
  { hp: 4, n: 1.65, wolf: 0.5, hordeN: 1.1, dmg: 2.6, coin: 0.75, boss: E_SURMAG, bossK: 4.4 },
];
// coins from a kill are multiplied by the wave factor: fast start, then the crowd pays by its size
export const WAVE_COIN = [3.4, 3.2, 3.3, 1.6, 0.75, 0.5];
export const BOSS_AT = 3;                           // seconds from the start of wave 6
export const BOSS_ADV = 9;                          // metres of the road he has already walked
export const NIGHT_COUNT = 7;

// ---------- balance of our side ----------
export const BAL = {
  lordSpeed: 5.8, lordHp: 170, lordRegen: 7, lordRegenDelay: 2.5, lordStun: 3, lordLoss: 0.2,
  lanceDmg: 26, lanceCd: 0.6, lanceRange: 3.1, javelinRange: 7.5, lanceHits: 3,
  magnet: 4.2, startCoins: 0, startArchers: 3,
  bagWave: 4, bagAge: 2.5, bagR: 2.5, bagV: 20, bags: 12, bagFar: 9, bagSpeed: 5,     // from this wave on lying coins gather into bags
  sweepEvery: 0.4, sweepAge: 7, sweepFar: 6, sweepSpeed: 5,    // villagers roll the forgotten coins to the treasury
  archerHp: 42, archerRegen: 2, archerDmg: 20, archerCd: 1.15, archerRange: 8.5, archerSpeed: 6.6,
  barracksDmg: [1, 1.25, 1.6],
  knightHp: 170, knightDmg: 34, knightCd: 0.8, knightSpeed: 6.4, knightAggro: 5.5,
  towerDmg: [0, 1.3, 1.75, 2.3], towerRange: [0, 11, 12.5, 14], towerCd: [0, 1.0, 0.9, 0.8],
  towerSplash: 1.5, towerSplashK: 0.55, towerSlow: 1.2,    // level 3 frost-fire
  weaponDmg: [1, 1.25, 1.55, 1.9],
  gateHp: 800, gateRepair: 14, gateRepairCalm: 40, gateRepairDist: 4.2, gateShut: 0.25,
  treeHp: 1000, treeArmor: 0.38, treeCap: 0.06, sneakBites: 6, sneakDmg: 3, bellsAt: 0.5, bellsR: 13, bellsSlow: 4, bellsPush: 12, treeWaveEvery: 10, treeWaveR: 14, treeWaveDmg: 34, treeSlow: 2.5, slowK: 0.5,
  treasuryRate: 1, treasuryCap: 24, treasuryCap2: 40,      // the second cap comes with the town hall
  payDelay: 0.25, payTime: 1.1, paySpeed: 2.2, payPause: 0.8, payReach: 0.35,
  payDelay6: 0.1, payTime6: 0.8, paySpeed6: 4.4, payReach6: 1,      // waves 5-6: a pad next to the lord takes coins while he fights; a full gallop still pays nothing
  garrisonEvery: 0.18,
  lateNear: 8, lateFar: 11,                         // waves 5-6, the chain is over: the arrow prefers an affordable pad this near, and leaves it only this far
  basiliskLen: 3.6, basiliskTreeHp: 0.3,           // length of a flight, s; the rescue of the Legend comes below this share of the tree
};

// ---------- help of the nest, Relics, lessons of defeats ----------
// by age: planned flights (w = index in WAVES, at = seconds from its start, in time order; column = extra grunts on the road he will burn),
// dmg of one burn (x the hp of the evening), r = half width of the fire, rescue = one more flight when the tree is almost lost
export const BASIL = [null,
  { flights: [{ w: 5, at: 19 }], dmg: 3, r: 1.3, rescue: false },                                                                   // 1 Baby
  { flights: [{ w: 5, at: 19 }], dmg: 3.6, r: 1.7, rescue: false },                                                                 // 2 Teen
  { flights: [{ w: 4, at: 18, column: { n: 18, hp: 0.4 } }, { w: 5, at: 19 }], dmg: 2, r: 1.8, rescue: false },                   // 3 Adult
  { flights: [{ w: 4, at: 18, column: { n: 18, hp: 0.4 } }, { w: 5, at: 19 }, { w: 5, at: 38 }], dmg: 2.8, r: 1.9, rescue: true },    // 4 Legend
];
export const BASIL_SCALE = [0, 0.35, 0.55, 0.8, 1];                                     // size of the model by age, looks only
export const COLUMN = { before: 4, dist: 31, row: 5, side: 0.6 };       // the column appears this many seconds before the flight, its head many metres of road from the tree; rows of 5, narrow enough for the fire
export const RELIC = {
  sword: { every: 3, r: 4.2, k: 1.2, max: 8 },                                         // every 3rd close strike cuts a crowd
  shield: { cool: 80, r: 5, dmg: 25, slow: 2, gate: 0.25, safe: 1.5 },                   // saves the lord or a gate, then recharges
};
export const RELICS = ['sword', 'shield'];
export const GRIT = { k: 0.04 }, GRIT_MAX = 8;                                          // damage of our people per lesson

// ---------- loadout ----------
export const TRACKS = ['lordDmg', 'archers', 'towers', 'walls', 'purse', 'forge'];
export const TRACK_MAX = 10;
export const CITY_KEYS = ['townhall', 'archers', 'infantry', 'forge', 'fortress'];
export const BONUS_KEYS = ['coin', 'tower', 'wall', 'lord', 'frost'];
// training, per level
export const TRAIN = { lordDmg: 0.09, archers: 0.075, towers: 0.085, walls: 0.11, purseCoins: 2, purseGain: 0.03, purseMagnet: 0.2, forgeCheap: 0.03, forgeDmg: 0.03 };
// real city buildings, per level
export const CITY = { townhallTree: 0.04, archersDmg: 0.03, infantryKnight: 0.04, forgeCheap: 0.04, fortressWall: 0.06, heroLord: 0.02 };

// the first levels give the most: what the levels 0..10 of training and 0..5 (0..10 of the hero) of the city are worth, in full levels
export const TRAIN_WORTH = [0, 1, 2, 3, 4, 4.75, 5.35, 5.6, 5.8, 5.95, 6.05];
export const CITY_WORTH = [0, 1, 2, 2.25, 2.45, 2.6], HERO_WORTH = [0, 1, 2, 3, 4, 4.4, 4.7, 4.95, 5.15, 5.3, 5.4];

function clampInt(v, lo, hi) {
  v = Number(v);
  if (!(v >= lo)) return lo;                        // NaN goes here too
  if (v > hi) return hi;
  return Math.floor(v);
}
/** Bring any setup to the legal form; the server stores exactly this object. */
export function normalizeSetup(s) {
  s = s || {};
  const l = s.loadout || {}, tr = l.training || l, c = l.city || {}, b = l.bonus || {};
  const training = {}, city = {}, bonus = {};
  for (const k of TRACKS) training[k] = clampInt(tr[k], 0, TRACK_MAX);
  for (const k of CITY_KEYS) city[k] = clampInt(c[k], 0, 5);
  city.hero = clampInt(c.hero, 0, 10);
  const relic = RELICS.includes(l.relic) ? l.relic : '';
  let top = '';                                     // one keepsake in a battle: a Relic, or the largest bonus of one skin
  for (const k of BONUS_KEYS) { bonus[k] = clampInt(b[k], 0, 25); if (bonus[k] > (top ? bonus[top] : 0)) top = k; }
  for (const k of BONUS_KEYS) if (relic || k !== top) bonus[k] = 0;
  const kp = l.keepsake || {}, keepsake = relic ? { type: 'relic', id: relic } : kp.type === 'skin' && SKINS.includes(kp.id) ? { type: 'skin', id: kp.id } : { type: 'none', id: '' };
  const age = l.basilisk && typeof l.basilisk === 'object' && typeof l.basilisk.age === 'number' ? l.basilisk.age : 0;
  return {
    v: RULES_V, seed: (Number(s.seed) || 0) >>> 0, loc: 1, night: clampInt(s.night, 1, NIGHT_COUNT),
    loadout: { training, city, basilisk: age >= 1 && age < Infinity ? { age: clampInt(age, 1, 4) } : null, relic, keepsake, bonus, grit: clampInt(l.grit, 0, GRIT_MAX) }, season: s.season !== false,
  };
}
/** Loadout -> numbers used in the battle (also good for the camp screen). `setup` must be normalised. */
export function derive(setup) {
  const l = setup.loadout, b = l.bonus, t = {}, c = {}, C = CITY, T = TRAIN, G = 1 + setup.loadout.grit * GRIT.k;
  for (const k of TRACKS) t[k] = TRAIN_WORTH[l.training[k]];
  for (const k of CITY_KEYS) c[k] = CITY_WORTH[l.city[k]];
  c.hero = HERO_WORTH[l.city.hero];
  return {
    startCoins: BAL.startCoins + Math.floor(t.purse * T.purseCoins + 0.5),
    startArchers: BAL.startArchers + (l.city.archers >= 1 ? 1 : 0) + (l.city.archers >= 3 ? 1 : 0) + (l.city.archers >= 5 ? 1 : 0),
    magnet: BAL.magnet + t.purse * T.purseMagnet,
    coinK: 1 + t.purse * T.purseGain + b.coin / 100,
    lordK: (1 + t.lordDmg * T.lordDmg) * (1 + c.hero * C.heroLord) * (1 + b.lord / 100) * G,
    lordHp: BAL.lordHp * (1 + t.lordDmg * 0.05),
    archerK: (1 + t.archers * T.archers) * (1 + c.archers * C.archersDmg) * G,          // tower crews use it too
    archerHp: BAL.archerHp * (1 + t.archers * 0.05),
    knightK: (1 + c.infantry * C.infantryKnight + t.lordDmg * 0.04) * G,
    towerK: (1 + t.towers * T.towers) * (1 + b.tower / 100),
    wallK: (1 + t.walls * T.walls) * (1 + c.fortress * C.fortressWall) * (1 + b.wall / 100),
    treeHp: Math.floor(BAL.treeHp * (1 + c.townhall * C.townhallTree + t.walls * 0.05)),
    forgeCost: 1 - Math.min(0.5, t.forge * T.forgeCheap + c.forge * C.forgeCheap),
    forgeK: 1 + t.forge * T.forgeDmg,
    frostK: 1 + b.frost / 100,
  };
}

// ---------- looks ----------
export const SEASON = { id: 'ny2027', from: '2026-12-12', to: '2027-01-15' };
export const SKINS = ['classic', 'ice', 'goth', 'cyber', 'zone', 'atlantis', 'coast', 'istanbul'];
// colours: cape/trim of the lord and hoods; banner; roof; wood (towers, palisade tint); shot + glow of
// projectiles; fire = forge, lanterns and windows; accent = plots fill and HUD; bulbs = garland
export const SKIN_LOOK = {
  classic: { cape: 0xb3122a, trim: 0xf0bf4a, hood: 0x8e1f2b, banner: 0xa80f26, bannerTrim: 0xf5c95a, roof: 0x8f3a2c, wood: 0x8a5a35, stone: 0x9a9ba3, shot: 0xfff1cf, glow: 0xffb347, fire: 0xffa63d, accent: 0xc4182f, armor: 0xc9ccd4, bulbs: [0xff4a3d, 0xffc53d, 0x4fc36b, 0x4aa8ff] },
  ice: { cape: 0x1f63c4, trim: 0xe3f3ff, hood: 0x2f5f9e, banner: 0x1b57b0, bannerTrim: 0xd8efff, roof: 0x4b7fb5, wood: 0x7a6c66, stone: 0xb5cfe2, shot: 0xdff6ff, glow: 0x63d4ff, fire: 0x7fdcff, accent: 0x1f74d6, armor: 0xd5e6f2, bulbs: [0x9fe8ff, 0xffffff, 0x5fa8ff, 0xffd98a] },
  goth: { cape: 0x5b1a78, trim: 0xc7a2ff, hood: 0x3d1b4e, banner: 0x4a1266, bannerTrim: 0xd43a55, roof: 0x3a2f4d, wood: 0x4a3a3c, stone: 0x6d6878, shot: 0xe1b8ff, glow: 0xb04dff, fire: 0xff5470, accent: 0x7a2aa5, armor: 0x8d8798, bulbs: [0xb04dff, 0xff3b5c, 0xffc46b, 0x7c6bff] },
  cyber: { cape: 0xe0218a, trim: 0x2ff3ff, hood: 0x3a2a66, banner: 0xc31a7c, bannerTrim: 0x2ff3ff, roof: 0x2b2f55, wood: 0x4c5068, stone: 0x6f7690, shot: 0xb8fbff, glow: 0x21e6ff, fire: 0xff3fb4, accent: 0xd81b86, armor: 0xa9b4cf, bulbs: [0x21e6ff, 0xff2fa8, 0xf8f32b, 0x7b5cff] },
  zone: { cape: 0x8a7a1f, trim: 0xd7f24a, hood: 0x4d5230, banner: 0x6f7a22, bannerTrim: 0xe4f56a, roof: 0x5c5a40, wood: 0x6b5a40, stone: 0x83867a, shot: 0xf3ffc0, glow: 0xb7f23a, fire: 0xffb02e, accent: 0x8c991f, armor: 0x9ba089, bulbs: [0xb7f23a, 0xffb02e, 0xff6a3d, 0xeaffb0] },
  atlantis: { cape: 0x0f8f8a, trim: 0xffd98a, hood: 0x1f5f6d, banner: 0x0b7a86, bannerTrim: 0xffe0a0, roof: 0x2d8a93, wood: 0x7d6a58, stone: 0x9cc4bf, shot: 0xd0fff4, glow: 0x3df0d0, fire: 0x6fffe0, accent: 0x0f9d9a, armor: 0xb9ddd6, bulbs: [0x3df0d0, 0xffd98a, 0xff8f7a, 0x5fb8ff] },
  coast: { cape: 0xff5a5f, trim: 0xffe066, hood: 0xb8445f, banner: 0xff4f7a, bannerTrim: 0xffe066, roof: 0xe0785a, wood: 0xa87a52, stone: 0xcbb8a4, shot: 0xfff0d0, glow: 0xff8ac2, fire: 0xffa24d, accent: 0xf2476a, armor: 0xe0d5cc, bulbs: [0xff5aa5, 0x37e0d8, 0xffe066, 0xff8a4a] },
  istanbul: { cape: 0xb5121b, trim: 0xffd36b, hood: 0x7c1a24, banner: 0xc40f1c, bannerTrim: 0xffffff, roof: 0x2f7f8c, wood: 0x8b5e3b, stone: 0xd6c6a8, shot: 0xffeec2, glow: 0xffc14a, fire: 0xffb648, accent: 0xc4141f, armor: 0xd9c89a, bulbs: [0xffc14a, 0xd42a35, 0x35b7c4, 0xffffff] },
};
// the Horde of Surmag
export const HORDE_LOOK = { armor: 0x2e3744, cloak: 0x0e5868, cloak2: 0x143f78, eyes: 0x4df6ff, boss: 0x0a7f96, bone: 0xb9c0b4 };

// location 1 is built; the others are listed as "soon". Text keys: 'loc_' + id
export const LOCATIONS = [
  { id: 'ny', n: 1, skin: 'classic', open: true, season: true },
  { id: 'goth', n: 2, skin: 'goth', open: false },
  { id: 'cyber', n: 3, skin: 'cyber', open: false },
  { id: 'zone', n: 4, skin: 'zone', open: false },
  { id: 'atlantis', n: 5, skin: 'atlantis', open: false },
  { id: 'coast', n: 6, skin: 'coast', open: false },
  { id: 'istanbul', n: 7, skin: 'istanbul', open: false },
];

// ---------- ground ----------
function smooth(a, b, v) {
  let t = (v - a) / (b - a);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
}
function hash2(ix, iz) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  let u = x - ix, v = z - iz;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** Distance from a point to a polyline [[x,z],...]. */
export function polyDist(pts, x, z) {
  let best = 1e9;
  for (let i = 1; i < pts.length; i++) {
    const ax = pts[i - 1][0], az = pts[i - 1][1], dx = pts[i][0] - ax, dz = pts[i][1] - az;
    let t = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = ax + dx * t - x, qz = az + dz * t - z, d = qx * qx + qz * qz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}
/** 0..1: how trampled the ground is (1 = middle of a road). */
export function roadMask(x, z) {
  let m = 0;
  for (const r of ROADS) {
    const h = r.width * 0.5, d = polyDist(r.pts, x, z);
    if (d < h + 0.6) { const v = 1 - smooth(h * 0.45, h + 0.6, d); if (v > m) m = v; }
  }
  return m;
}
/** 0..1: depth of the trench at a point (1 = floor). */
export function trenchMask(x, z) {
  let m = 0;
  for (let i = 0; i < TRENCHES.length; i++) {
    const t = TRENCHES[i], a = t.axis === 'x' ? x : z;
    if (a <= t.from - 2 || a >= t.to + 3) continue;
    const d = polyDist(ROADS[i].pts, x, z);         // ROADS[0]=E, ROADS[1]=S
    if (d >= t.half + t.side) continue;
    const v = (1 - smooth(t.half, t.half + t.side, d)) * smooth(t.from - 2, t.from + 2, a) * (1 - smooth(t.to - 1, t.to + 3, a));
    if (v > m) m = v;
  }
  return m;
}
/** Height of the ground; the same for terrain and actors. */
export function groundHeight(x, z) {
  // drifts only outside of the village and off the roads
  const ox = x > 13 ? x - 13 : x < -13 ? -13 - x : 0, oz = z > 13 ? z - 13 : z < -13 ? -13 - z : 0;
  const out = smooth(0.5, 6, ox > oz ? ox : oz);
  let y = 0;
  if (out > 0) {
    const road = roadMask(x, z);
    y = (noise(x * 0.17 + 7.3, z * 0.17 + 3.1) * 0.75 + noise(x * 0.43, z * 0.43) * 0.22 - 0.25) * out * (1 - road * 0.9);
    const t = trenchMask(x, z);
    if (t > 0) y = y * (1 - t) - 1.4 * t;
  }
  return y;
}

/** Text of the HUD clock: minutes since 00:00 of the last evening, 1080 (18:00) .. 1440 (midnight). */
export function clockMinutes(sec) {
  if (sec >= BATTLE_END) return 1440;
  let w = 5;
  while (w > 0 && sec < WAVE_START[w]) w--;
  const a = WAVE_START[w], b = w < 5 ? WAVE_START[w + 1] : BATTLE_END;
  return (HOUR0 + w) * 60 + Math.floor((sec - a) / (b - a) * 60);
}
