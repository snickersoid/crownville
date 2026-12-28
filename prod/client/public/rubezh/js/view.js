// «Рубеж»: the 3D scene: camera, light by the clock, buildings, pads, actors. Reads sim.state, never changes it.
//   const view = await createView({canvas, look, quality:'high'|'low', season, onProgress})
//   view.newBattle(sim, {cosmetics:[...], season}); view.events(sim.events) after every step; view.frame(dt, alpha, dir)
//   view.mode('intro'|'play'|'win'|'lose'); view.setTier(0..3); view.resize()
import * as THREE from 'three';
import * as C from './config.js';
import { SLAM_WIND, navPoint } from './sim.js';
import { loadModels } from './models.js';
import { createFX, Bulbs, TILE, COIN_H, rgb } from './fx.js';
import { buildGround, buildNature, buildTree, buildVillage, landY, ROPE } from './world.js';

const TAU = Math.PI * 2, clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v), lerp = (a, b, t) => a + (b - a) * t;
const ss = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const turn = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;
const Q = Math.SQRT1_2, KIND = ['grunt', 'runner', 'shield', 'necro', 'morak', 'king', 'surmag'], STRIDE = [1.55, 2.7, 1.5, 1.6];
const MEN = .5, MID = Math.sqrt(MEN);   // size of everybody who walks or rides, looks only (Oleg 27.12)
const SUR = 1.25, big1 = (k) => (k === 6 ? SUR : MEN), bigName = (n) => (n === 'surmag' ? SUR : MEN);   // Surmag stays tall
const ESC = [1.04, 1.12, 1.06, 1.06].map((v) => v * MEN);                    // drawn a little larger than the bodies in the simulation
const FOV = 28, PITCH = 50 * Math.PI / 180, SAY = Math.sin(PITCH), CAY = Math.cos(PITCH);
const WHITE = [1, 1, 1], GOLD = [1, .78, .3], GREEN = [.24, .86, .25], RED = [.9, .13, .12], STEEL = [.35, .62, 1], WARM = [1, .62, .26], EMER = [.02, .5, .3], AMBER = [1, .54, .07], CORE = [1, .82, .34], SOOT = [.1, .1, .11], SOOTN = [.15, .19, .3], VIOLET = [.62, .2, .95];
/** Metres across a phone: close to the lord, wider only for the last waves. */
const camW = (st) => (st.wave >= 5 ? 16 : st.wave >= 4 ? 14.5 : 13.5);
const BAS_W = 25.5, BAS_R = 3.7, LORD_R = 1.7, FIRE_R = 2.2;             // the Basilisk and the lord share the picture: widest view, half sizes
const HDR = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);   // a tint may brighten as well
const RTINT = [null, HDR(1.25, 1.75, 2.9), HDR(3, 1.3, 4.6), null, HDR(1.15, .6, 2), HDR(2.6, .62, .42)], RSIZE = [1, 1.2, 1.55, 1, 1, 1.08];   // by enemies.role: wall, raiser, ram, risen, storm
const LS = 1.35 * MEN;                                         // the lord is drawn this much larger than a rider would be

// light by the clock: share of the evening, sun colour / power / height, sky colour / power, ground colour, fog, night
const LIGHT = [
  [0, 0xffdcae, 3.7, 39, 0xa9c6ff, 1.25, 0xb59c8c, 0xc3d3ea, 0],
  [.33, 0xffc88a, 3.6, 33, 0x9dbaf8, 1.2, 0xb0917f, 0xb9c6e4, .1],
  [.52, 0xffa273, 2.7, 26, 0x86a0ee, 1.3, 0x8f7688, 0x8e9ccb, .42],
  [.68, 0xb9b4f0, 1.75, 34, 0x6f8cea, 1.5, 0x57557c, 0x4d62a0, .82],
  [1, 0xa9c4ff, 1.75, 44, 0x6283e6, 1.5, 0x4c4a70, 0x34488a, 1],
];

// ---------- icons of the pads: drawn in a box of about 64 x 64 around 0,0 ----------
const line = (g, ...p) => { g.beginPath(); p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); }, poly = (g, ...p) => { g.beginPath(); p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill(); };
const ICON = {
  bow(g) { g.beginPath(); g.moveTo(-26, 22); g.quadraticCurveTo(-30, -26, 22, -26); g.stroke(); g.lineWidth = 3; line(g, [-26, 22], [22, -26]); g.lineWidth = 6; line(g, [-24, -24], [24, 24]); poly(g, [31, 31], [12, 25], [25, 12]); },
  archer(g) { ICON.bow(g); }, chevrons(g) { g.lineWidth = 9; for (const y of [-20, 0, 20]) line(g, [-22, y + 9], [0, y - 9], [22, y + 9]); },
  helmet(g) { g.beginPath(); g.moveTo(-25, 24); g.lineTo(-25, -4); g.quadraticCurveTo(-22, -32, 0, -34); g.quadraticCurveTo(22, -32, 25, -4); g.lineTo(25, 24); g.lineTo(9, 30); g.lineTo(6, 6); g.lineTo(-6, 6); g.lineTo(-9, 30); g.closePath(); g.fill(); g.globalCompositeOperation = 'destination-out'; g.fillRect(-19, -7, 38, 7); g.globalCompositeOperation = 'source-over'; },
  towerUp(g) { poly(g, [-28, 30], [-24, -8], [-30, -8], [-30, -26], [-20, -26], [-20, -18], [-12, -18], [-12, -26], [-2, -26], [-2, -18], [4, -18], [4, -8], [-2, -8], [2, 30]); g.lineWidth = 8; line(g, [20, 28], [20, -12]); poly(g, [20, -32], [4, -10], [36, -10]); },
  wall(g) { for (const x of [-27, -13.5, 0, 13.5]) poly(g, [x, 28], [x, -16], [x + 6, -30], [x + 12, -16], [x + 12, 28]); g.fillRect(-31, -4, 62, 5); g.fillRect(-31, 14, 62, 5); },
  coins(g) { for (const [x, y] of [[-14, 18], [-14, 8], [-14, -2], [14, 18], [14, 8], [0, 26], [0, -14]]) { g.beginPath(); g.ellipse(x, y, 13, 7, 0, 0, TAU); g.fill(); g.save(); g.strokeStyle = 'rgba(60,40,30,.9)'; g.lineWidth = 2; g.stroke(); g.restore(); } },
  anvil(g) { poly(g, [-34, -16], [26, -16], [26, -4], [10, 2], [10, 12], [20, 24], [-18, 24], [-8, 12], [-8, 2], [-22, -4]); g.lineWidth = 6; line(g, [2, -24], [22, -34]); },
  sword(g) { g.lineWidth = 8; line(g, [-14, 14], [22, -22]); poly(g, [32, -32], [27, -14], [14, -27]); g.lineWidth = 6; line(g, [-24, 4], [-4, 24]); line(g, [-14, 14], [-28, 28]); },
  crown(g) { poly(g, [-30, 20], [-34, -18], [-14, 0], [0, -28], [14, 0], [34, -18], [30, 20]); g.fillRect(-29, 24, 58, 7); },
  shield(g) { g.beginPath(); g.moveTo(0, -34); g.quadraticCurveTo(14, -24, 28, -24); g.quadraticCurveTo(30, 16, 0, 34); g.quadraticCurveTo(-30, 16, -28, -24); g.quadraticCurveTo(-14, -24, 0, -34); g.fill(); g.save(); g.strokeStyle = 'rgba(60,40,30,.85)'; g.lineWidth = 5; line(g, [0, -20], [0, 18]); line(g, [-14, -6], [14, -6]); g.restore(); },
  star(g) { g.beginPath(); for (let i = 0; i < 10; i++) { const a = i / 10 * TAU - Math.PI / 2, r = i % 2 ? 14 : 34; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); g.fill(); },
};
/** Square on the ground: white dashed corners, icon, coin with the rest of the price, coloured fill from the bottom. */
class Pad {
  constructor(p, scene, look) {
    this.p = p; this.cv = document.createElement('canvas'); this.cv.width = this.cv.height = 256; this.g = this.cv.getContext('2d'); this.t = new THREE.CanvasTexture(this.cv); this.t.colorSpace = THREE.SRGBColorSpace; this.t.anisotropy = 4;
    this.m = new THREE.MeshLambertMaterial({ map: this.t, emissiveMap: this.t, emissive: 0xffffff, emissiveIntensity: .35, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
    this.o = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.m); this.o.position.set(p.x, .06, p.z); this.o.renderOrder = 2; this.o.receiveShadow = true; this.o.visible = false; this.k = 0; this.key = ''; this.look = look; scene.add(this.o);
  }
  draw(p) {
    const g = this.g, S = 256, a = '#' + this.look.accent.toString(16).padStart(6, '0'); g.clearRect(0, 0, S, S);
    g.fillStyle = 'rgba(62,42,34,.86)'; g.fillRect(6, 6, S - 12, S - 12);
    if (p.cost > 0 && p.fill > 0) { const h = (S - 12) * p.fill; const q = g.createLinearGradient(0, S - h, 0, S); q.addColorStop(0, a); q.addColorStop(1, a); g.fillStyle = q; g.fillRect(6, S - 6 - h, S - 12, h); g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(6, S - 6 - h, S - 12, 4); }
    g.strokeStyle = g.fillStyle = '#fff'; g.lineWidth = 11; g.lineCap = 'butt'; const e = 13, l = 48;
    for (const [x, y, sx, sy] of [[e, e, 1, 1], [S - e, e, -1, 1], [e, S - e, 1, -1], [S - e, S - e, -1, -1]]) line(g, [x + sx * l, y], [x, y], [x, y + sy * l]);
    for (const [x, y, w, h] of [[S / 2 - 21, e - 5.5, 42, 11], [S / 2 - 21, S - e - 5.5, 42, 11], [e - 5.5, S / 2 - 21, 11, 42], [S - e - 5.5, S / 2 - 21, 11, 42]]) g.fillRect(x, y, w, h);
    const people = p.kind === 'recruit' || p.kind === 'knights', icon = (x, y, k, al = 1) => { const c = Pad.ic || (Pad.ic = document.createElement('canvas')); c.width = c.height = 128; const q = c.getContext('2d'); q.translate(64, 64); q.scale(1.5, 1.5); q.strokeStyle = q.fillStyle = '#fff'; q.lineWidth = 6; q.lineCap = q.lineJoin = 'round'; (ICON[p.icon] || ICON.star)(q); g.globalAlpha = al; g.drawImage(c, x - 64 * k, y - 64 * k, 128 * k, 128 * k); g.globalAlpha = 1; };
    if (p.cost > 0 && !p.full) {
      if (!people) icon(S / 2, 88, .95);
      const y = people ? 190 : 186, s = String(p.left), fs = people ? 88 : 80; g.font = `800 ${fs}px Rubik, "Arial Black", Arial, sans-serif`; g.textAlign = 'left'; g.textBaseline = 'middle'; const w = g.measureText(s).width, r = 31, x0 = S / 2 - (w + r * 2 + 10) / 2;
      const q = g.createRadialGradient(x0 + r - 8, y - 9, 3, x0 + r, y, r); q.addColorStop(0, '#fff0a0'); q.addColorStop(.6, '#f7bf36'); q.addColorStop(1, '#c47d12'); g.fillStyle = q; g.beginPath(); g.arc(x0 + r, y, r, 0, TAU); g.fill(); g.strokeStyle = '#8d5209'; g.lineWidth = 4; g.beginPath(); g.arc(x0 + r, y, r - 8, 0, TAU); g.stroke(); g.fillStyle = '#8d5209'; poly(g, [x0 + r - 15, y + 10], [x0 + r - 17, y - 9], [x0 + r - 7, y - 1], [x0 + r, y - 14], [x0 + r + 7, y - 1], [x0 + r + 17, y - 9], [x0 + r + 15, y + 10]);
      g.fillStyle = '#fff'; g.fillText(s, x0 + r * 2 + 10, y + 5);
    } else icon(S / 2, S / 2, people ? 1.1 : 1.35, p.full ? .5 : 1);
    if (p.stages > 1 && !p.full) for (let i = 0; i < p.stages; i++) { g.fillStyle = i < p.stage ? a : 'rgba(255,255,255,.35)'; g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(S / 2 + (i - (p.stages - 1) / 2) * 32, 34, 10, 0, TAU); g.fill(); g.stroke(); }
    this.t.needsUpdate = true;
  }
  update(dt, night, quiet) {
    const p = this.p, on = p.on && !quiet; this.sh = Math.max(0, (this.sh || 0) - dt); this.o.position.x = p.x + Math.sin(this.sh * 55) * .16 * Math.min(1, this.sh * 4); this.m.opacity = p.locked ? .42 : 1; this.k = clamp(this.k + (on ? dt * 3.2 : -dt * 6)); this.o.visible = this.k > .01; if (!this.o.visible) return; const e = this.k < 1 ? 1 + 2.2 * (this.k - 1) ** 3 + 1.2 * (this.k - 1) ** 2 : 1; const s = p.half * 2 * e * (p.inside ? 1.04 : 1); this.o.scale.set(s, 1, s); this.m.emissiveIntensity = .34 + night * .12;
    if (!on) return; const key = `${p.left}|${(p.fill * 60) | 0}|${p.full}|${p.cost > 0}|${p.stage}`; if (key !== this.key) { this.key = key; this.draw(p); }
  }
}

export async function createView({ canvas, look, quality = 'high', season = true, onProgress = () => {} }) {
  const safe = quality === 'safe', low = safe || quality === 'low';   // safe: this phone has already lost the picture once
  const R = new THREE.WebGLRenderer({ canvas, antialias: !low, stencil: true, powerPreference: safe ? 'default' : 'high-performance', preserveDrawingBuffer: false });
  R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = 1.12; R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFShadowMap; R.info.autoReset = true;
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(FOV, 1, 10, 260); scene.background = new THREE.Color(0xc3d3ea); scene.fog = new THREE.Fog(0xc3d3ea, 80, 150);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 1), sun = new THREE.DirectionalLight(0xffffff, 3), warm = new THREE.PointLight(0xffb765, 0, 26, 1.3), torch = new THREE.PointLight(0xffc890, 0, 13, 1.5); scene.add(hemi, sun, sun.target, warm, torch); warm.position.set(C.TREE.x + 3, 6.5, C.TREE.z + 3);
  sun.castShadow = true; Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 20, bottom: -15, near: 5, far: 130 }); sun.shadow.bias = -.0004; sun.shadow.normalBias = .035;

  const lib = await loadModels(R, { quality: low ? 'low' : quality, look, onProgress: (p) => onProgress(p * .72) });
  const step = async (p) => { onProgress(p); await new Promise((r) => setTimeout(r, 0)); };
  // height grid for the feet: cheaper than groundHeight for hundreds of units
  const GN = 210, G0 = -20, GK = .4, hg = new Float32Array(GN * GN); for (let j = 0; j < GN; j++) for (let i = 0; i < GN; i++) hg[j * GN + i] = landY(G0 + i * GK, G0 + j * GK);
  const gy = (x, z) => { let a = (x - G0) / GK, b = (z - G0) / GK; a = clamp(a, 0, GN - 1.01); b = clamp(b, 0, GN - 1.01); const i = a | 0, j = b | 0, u = a - i, v = b - j, k = j * GN + i; return (hg[k] * (1 - u) + hg[k + 1] * u) * (1 - v) + (hg[k + GN] * (1 - u) + hg[k + GN + 1] * u) * v; };
  await step(.75);
  const T = C.TREE, Bk = C.BARRACKS;
  const ground = buildGround([[T.x, T.z, 3.3, .75], [Bk.x, Bk.z, 3.2, .7, 1], [-13.8, -3.6, 2.6, .7, 1], [-3.2, -13.3, 2.6, .6, 1], [6.2, -14.9, 2.4, .7, 1], [-14.9, 4.6, 2.2, .7, 1]]); scene.add(ground.mesh);
  await step(.79); const nature = buildNature(lib, low), cliffs = new Map(); scene.add(nature); nature.traverse((o) => { if (o.material && o.material.color) cliffs.set(o.material, o.material.color.clone()); }); await step(.82);
  const bulbs = new Bulbs(), tree = buildTree(look, bulbs, season), town = buildVillage(lib, look, bulbs, season); scene.add(tree.group, town.group);
  const fx = createFX(scene, { look, low, ground: gy });

  // ---------- crowds ----------
  const crowd = {}; for (const [k, n] of [['grunt', 470], ['runner', 90], ['shield', 90], ['necro', 24], ['archer', 70], ['knight', 16], ['smith', 1]]) { crowd[k] = lib.crowd(k, n); scene.add(crowd[k].mesh); await step(.82 + .02 * Object.keys(crowd).length); }
  const ghostA = lib.crowd('archer', 6, { ghost: true }), ghostK = lib.crowd('knight', 6, { ghost: true }); scene.add(ghostA.mesh, ghostK.mesh);
  const lord = lib.hero('lord', look); lord.scale.setScalar(MEN); scene.add(lord);
  const heroes = { morak: [], king: [], surmag: [] }, takeHero = (k) => { const h = heroes[k].pop() || lib.hero(k, look); scene.add(h); h.scale.setScalar(bigName(k)); h.visible = true; return h; }, dropHero = (k, h) => { h.visible = false; h.update(0, {}); heroes[k].push(h); };
  let basil = null;

  // ---------- buildings that appear in the battle ----------
  const pops = [], pop = (o, dur = .75, s = 1) => { pops.push({ o, t: 0, dur, s }); o.scale.set(s, .01, s); };
  const place = (name, x, z, lv = 1, ry = 0, s = 1) => { const o = lib.get(name, lv); o.position.set(x, 0, z); o.rotation.y = ry; o.scale.setScalar(s); scene.add(o); return o; };
  const cols = look.bulbs, GR = { E: 2, S: 3, tower: (i, l) => 4 + i * 3 + l - 1, gold: (i, l) => 20 + i * 3 + l - 1, hall: 16, barn: 17, forge: 18 };
  if (season) {
    for (const [ax, grp] of [['x', GR.E], ['z', GR.S]]) { const P = (a) => (ax === 'x' ? [12.86, 1.72, a] : [a, 1.72, 12.86]); for (let a = -17; a < 13; a += 2) { if (a === -5 || a === -3) continue; bulbs.string(P(a), P(a + 2), .16, 4, cols, grp, .19); } }
    C.TOWERS.forEach((t, i) => { for (let l = 1; l <= 3; l++) { const p = l === 1 ? 1.3 : 1.38, y = C.TOWER_H[l] + (l === 1 ? .5 : .05), E = [[p, -p], [p, p], [-p, p]]; for (let q = 0; q < 2; q++) bulbs.string([t.x + E[q][0], y, t.z + E[q][1]], [t.x + E[q + 1][0], y, t.z + E[q + 1][1]], .16, 6, cols, GR.tower(i, l), .17); for (const [x, z] of [[p, p], [p, -p], [-p, p]]) bulbs.string([t.x + x, y, t.z + z], [t.x + x * 1.5, .5, t.z + z * 1.5], .22, 8, [look.trim, look.glow], GR.gold(i, l), .17); } });
    const H = C.TOWNHALL; bulbs.string([H.x - 2.3, 2.6, H.z + 1.55], [H.x + .5, 2.6, H.z + 1.55], .12, 8, cols, GR.hall, .19); bulbs.string([H.x + .72, 2.72, H.z - .06], [H.x + 2.2, 2.72, H.z - .06], .08, 5, cols, GR.hall, .19); bulbs.string([H.x + 2.26, 2.72, H.z - .1], [H.x + 2.26, 2.72, H.z - 1.6], .08, 5, cols, GR.hall, .19);
    bulbs.string([C.FORGE.x - 1.4, 1.9, C.FORGE.z + .45], [C.FORGE.x + 1.4, 1.9, C.FORGE.z + .45], .14, 8, cols, GR.forge, .17);
  }
  scene.add(bulbs.build());
  const D = {}; // what is drawn now
  const wallMesh = C.WALLS.map((w) => {
    const g = new THREE.Group(), y = w.axis === 'x' ? Math.PI / 2 : 0, items = [], P = (a) => (w.axis === 'x' ? [w.at, a] : [a, w.at]);
    for (let a = w.from + 1; a < w.to; a += 2) if (Math.abs(a - w.gate) > w.gateHalf) items.push([...P(a), y, Math.abs(a - w.gate)]);
    const by = [[], [], []]; items.forEach((it, i) => by[i % 3].push(it)); const ms = by.map((l, v) => { const s = lib.get('palisade', v), m = new THREE.InstancedMesh(s.geometry, s.material, l.length); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.userData.l = l; g.add(m); return m; });
    const gate = lib.get('gate'); gate.position.set(w.gx, 0, w.gz); gate.rotation.y = y; g.add(gate); const posts = []; for (const [x, z] of [P(w.to), P(w.gate - 2.05), P(w.gate + 2.05)].slice(0, 1)) { const o = lib.get('post'); o.position.set(x, 0, z); g.add(o); posts.push(o); }
    g.visible = false; scene.add(g); return { g, ms, gate, posts, t: 0, open: 0, br: 0, shake: 0, y };
  });
  const o3 = new THREE.Object3D(), layWall = (W, t) => { for (const m of W.ms) { m.userData.l.forEach(([x, z, y, d], i) => { const k = clamp((t - d * .045) / .5), e = k <= 0 ? .001 : 1 - Math.exp(-6 * k) * Math.cos(k * 13); o3.position.set(x, 0, z); o3.rotation.y = y; o3.scale.set(1, k >= 1 ? 1 : e, 1); o3.updateMatrix(); m.setMatrixAt(i, o3.matrix); }); m.instanceMatrix.needsUpdate = true; } };
  wallMesh.forEach((W) => layWall(W, 0));
  // green arrow
  const as = new THREE.Shape(); [[-.2, .95], [.2, .95], [.2, .38], [.46, .38], [0, -.3], [-.46, .38], [-.2, .38]].forEach(([x, y], i) => (i ? as.lineTo(x, y) : as.moveTo(x, y)));
  const arrow = new THREE.Mesh(new THREE.ExtrudeGeometry(as, { depth: .26, bevelEnabled: true, bevelSize: .05, bevelThickness: .05, bevelSegments: 1 }).translate(0, 0, -.13), new THREE.MeshPhongMaterial({ color: 0x18e02c, emissive: 0x0b9a18, emissiveIntensity: .9 })); arrow.castShadow = true; scene.add(arrow);
  let pads = [];

  // ---------- state of the drawing ----------
  const NE = C.MAX_ENEMIES, eYaw = new Float32Array(NE), ePh = new Float32Array(NE), eFl = new Float32Array(NE), eDm = new Float32Array(NE), eDt = new Float32Array(NE), eFt = new Float32Array(NE), eHero = new Array(NE).fill(null), aYaw = new Float32Array(C.MAX_ALLIES), aPh = new Float32Array(C.MAX_ALLIES);
  // coins that lie close together are drawn as one stack
  const CK = .95, CN = 84, cellN = new Uint8Array(CN * CN), cellX = new Float32Array(CN * CN), cellZ = new Float32Array(CN * CN), cellU = [];
  const lordShot = new Uint8Array(C.MAX_SHOTS), dying = [], fly = [], bigDead = [];
  const cur = { x: 0, z: 0, w: 13.5, ax: 0, az: 0 }, colm = { n: 0, bx: 0, bz: 0, vx: 0, vz: 0, x: 0, y: 0, z: 0, purse: 0 };
  let nest = 0, nestS = 1, home = 1, dome = null, firs = [];
  let sim = null, mode = 'play', modeT = 0, time = 0, night = 0, lit = 0, shake = 0, tier = 0, blob = false, lordYaw = .78, lordFl = 0, treeFl = 0, fwT = 0, dust = 0, flame = 0, vil = .5, basT = 0, basOut = 0, cosm = [], fwGold = false, aspect = 1, ph = 800, basPos = { x: 0, y: 6, z: 0 }, skipT = 0, nightF = -1, smokeT = 0, tail = 0, noDraw = false, big = null, show = null, thr = { x: 0, z: 0, n: 0 }, fl = null, burnS = 0, bx0 = 0, bz0 = 0, aimT = 0, aimX = 0, aimZ = 0, aimx = 0, aimz = 0, late = [], fall = null, winAt = null, fwN = 0, cliffK = 1; const burns = [];
  const lampC = rgb(look.fire), glowC = rgb(look.glow), accent = rgb(look.accent), bulbC = cols.map(rgb);

  function lightAt(k) {
    let i = 0; while (i < LIGHT.length - 2 && k > LIGHT[i + 1][0]) i++; const a = LIGHT[i], b = LIGHT[i + 1], t = ss(a[0], b[0], k), mix = (o, n) => o.set(a[n]).lerp(tmpC.set(b[n]), t);
    mix(sun.color, 1); sun.intensity = lerp(a[2], b[2], t); const el = lerp(a[3], b[3], t) * Math.PI / 180, az = Math.atan2(-.62, 1); sunDir.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
    mix(hemi.color, 4); hemi.intensity = lerp(a[5], b[5], t); mix(hemi.groundColor, 6); mix(scene.fog.color, 7); scene.background.copy(scene.fog.color); night = lerp(a[8], b[8], t);
  }
  const tmpC = new THREE.Color(), sunDir = new THREE.Vector3(1, 1, 0), rgt = new THREE.Vector3(), upv = new THREE.Vector3(), foc = new THREE.Vector3();
  const TIER = [{ dpr: 2, sh: 2048 }, { dpr: 1.6, sh: 1536 }, { dpr: 1.3, sh: 1024 }, { dpr: 1, sh: 0 }];
  function setTier(t) {
    tier = clamp(t | 0, 0, 3); const q = TIER[tier], s = sun.shadow; blob = !q.sh; sun.castShadow = !blob;
    if (q.sh && s.mapSize.x !== q.sh) { s.mapSize.set(q.sh, q.sh * .6 | 0); if (s.map) { s.map.dispose(); s.map = null; } } resize();
  }
  function resize() { const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight; R.setPixelRatio(Math.min(devicePixelRatio || 1, TIER[tier].dpr)); R.setSize(w, h, false); aspect = w / h; cam.aspect = aspect; ph = R.domElement.height; }
  function camera(x, z, w) { // w = metres across a phone; a wide screen keeps the height of the picture
    const f = Math.tan(FOV * Math.PI / 360), d = aspect < .62 ? w / 2 / (f * aspect) : w * .84 / f; cam.position.set(x + Q * CAY * d, SAY * d, z + Q * CAY * d); if (shake > .001) { cam.position.x += Math.sin(time * 71) * shake; cam.position.y += Math.sin(time * 83 + 1) * shake; }
    cam.lookAt(x + (cam.position.x - x - Q * CAY * d), cam.position.y - SAY * d, z); cam.updateProjectionMatrix(); cam.updateMatrixWorld(); const far = mode === 'win' ? ss(0, 1.6, modeT) : 0; scene.fog.near = d + lerp(12, 1, far); scene.fog.far = d + lerp(62, 34, far);
    // shadow box follows the picture and moves by whole texels
    const s = sun.shadow, k = w / 17, c = s.camera; const L = 30 * Math.max(.8, k * .96), Tp = 20 * Math.max(.84, k * .9), Bt = 15 * Math.max(.84, k * .9); if (Math.abs(c.right - L) > .3) { c.left = -L; c.right = L; c.top = Tp; c.bottom = -Bt; c.updateProjectionMatrix(); }
    foc.set(x - 3.2 * k, 0, z - 3.2 * k); rgt.set(sunDir.z, 0, -sunDir.x).normalize(); upv.crossVectors(sunDir, rgt); const tx = 2 * L / s.mapSize.x, a = foc.dot(rgt), b = foc.dot(upv); foc.addScaledVector(rgt, Math.round(a / tx) * tx - a).addScaledVector(upv, Math.round(b / tx) * tx - b); sun.target.position.copy(foc); sun.position.copy(foc).addScaledVector(sunDir, 62); sun.target.updateMatrixWorld();
  }

  // ---------- the nest: a rock behind the barracks ----------
  const NEST = { x: -14.2, z: 1.3, top: 2.3 }, nestRock = lib.get('rock'); nestRock.position.set(NEST.x, gy(NEST.x, NEST.z) - .5, NEST.z); nestRock.scale.set(1.5, NEST.top + .75, 1.5); nestRock.visible = false; scene.add(nestRock);
  const nestY = () => gy(NEST.x, NEST.z) + NEST.top + 1.9 * nestS;
  function hatch(a) { nest = a; nestS = C.BASIL_SCALE[a] || 1; nestRock.visible = a > 0; if (a && !basil) { basil = lib.hero('basilisk', look); scene.add(basil); } if (basil) { basil.visible = false; basil.userData.in = 0; if (a) basil.setAge(a, nestS); } home = 1; }
  /** a picture of the Basilisk of this age for the camp: he sits on his rock, the Baby in his egg shell; dark = only the shape, the age that comes next */
  const PSIZE = [1, .5, .68, .85, 1.02], PBG = [0x131a33, 0x5a7f4a, 0x1f6f78, 0x2b3f86, 0x8a4f12];
  function portrait(a, dark = false, N = 320) {
    if (!basil) { basil = lib.hero('basilisk', look); basil.visible = false; scene.add(basil); }
    const h = basil, k = { v: h.visible, p: h.position.clone(), r: h.rotation.y }, S2 = new THREE.Scene(), c2 = new THREE.PerspectiveCamera(26, 1, .1, 60), key = new THREE.DirectionalLight(0xfff0d8, 3.6), rim = new THREE.DirectionalLight([0, 0x7dffb0, 0x59ffe0, 0x9cc4ff, 0xffc25a][a], 3); key.position.set(3, 6, 6); rim.position.set(-5, 4, -5);
    const own = [], add = (g, m, f) => { const q = new THREE.Mesh(g, m); f(q); S2.add(q); own.push(g, m); }, k0 = PSIZE[a] || 1, foot = -2.15 * k0, rock = lib.get('rock'); rock.position.set(0, -3.5, 0); rock.scale.set(1.5, Math.max(.3, (foot + 3.5) * .95), 1.5); rock.traverse((q) => { if (q.isMesh) { q.material = q.material.clone(); q.material.color.multiplyScalar(.42); own.push(q.material); } }); S2.add(rock);
    if (a === 1) for (const [x, z, r] of [[-.2, .55, .25], [1.5, .9, 2.4]]) add(new THREE.SphereGeometry(r === .25 ? 1.15 : .6, 18, 9, 0, TAU, Math.PI * .56, Math.PI * .44), new THREE.MeshStandardMaterial({ color: 0xf3ead2, roughness: .6, side: THREE.DoubleSide }), (q) => { q.position.set(x, foot + (r === .25 ? .95 : .45), z); q.rotation.set(.12, r, .1); q.scale.y = 1.15; });
    if (dark) { const m = new THREE.MeshBasicMaterial({ color: 0x0a1226 }); own.push(m); S2.overrideMaterial = m; }
    S2.add(new THREE.HemisphereLight(0xcfe0ff, 0x54506a, 2.1), key, rim); h.setAge(a, k0); S2.add(h); h.visible = true; h.position.set(0, 0, 0); h.rotation.y = .62; h.updateMatrixWorld(true); for (let i = 0; i < 6; i++) h.update(.05, { perch: 1, still: 1 });
    c2.position.set(.5, 1.9, 10.8); c2.lookAt(.5, .15, 0); let url = ''; const bg = R.getClearColor(new THREE.Color()), ba = R.getClearAlpha(), ex = R.toneMappingExposure;
    try { R.setPixelRatio(1); R.setSize(N, N, false); R.setClearColor(dark ? 0x3d5f80 : PBG[a] || PBG[0], 1); R.toneMappingExposure = 1.25; R.render(S2, c2); const c = document.createElement('canvas'); c.width = c.height = N; c.getContext('2d').drawImage(R.domElement, 0, 0); url = c.toDataURL('image/webp', .9); }
    finally { R.toneMappingExposure = ex; R.setClearColor(bg, ba); scene.add(h); h.visible = k.v; h.position.copy(k.p); h.rotation.y = k.r; if (nest) h.setAge(nest, nestS); key.dispose(); rim.dispose(); for (const x of own) x.dispose(); resize(); R.clear(); }
    return url;
  }
  /** the trees between the camera and a place go down for the length of a shot */
  function lowerFirs(x, z) {
    raiseFirs(); for (const m of nature.userData.pines || []) for (let i = 0; i < m.count; i++) { m.getMatrixAt(i, o3.matrix); const e = o3.matrix.elements, dx = e[12] - x, dz = e[14] - z, a = (dx + dz) * Q, b = Math.abs(dx - dz) * Q; if (a > .6 && a < 13 && b < 5) firs.push({ m, i, k: o3.matrix.clone() }); }
  }
  function fadeFirs(k) { for (const f of firs) { o3.matrix.copy(f.k); const e = o3.matrix.elements; for (let q = 4; q < 7; q++) e[q] *= 1 - .9 * k; for (const q of [0, 1, 2, 8, 9, 10]) e[q] *= 1 - .45 * k; f.m.setMatrixAt(f.i, o3.matrix); f.m.instanceMatrix.needsUpdate = true; } }
  function raiseFirs() { if (firs.length) fadeFirs(0); firs = []; }

  // ---------- a new battle ----------
  function newBattle(s, o = {}) {
    sim = s; const st = s.state; cosm = o.cosmetics || []; fwGold = cosm.includes('fireworks'); mode = 'play'; modeT = 0; fx.clear(); dying.length = fly.length = 0; for (const b of bigDead) dropHero(b.k, b.h); bigDead.length = 0; eHero.forEach((h, i) => { if (h) { dropHero(h.kind, h); eHero[i] = null; } });
    const lk = cosm.includes('cape') ? { ...look, cape: 0x17306e, trim: 0xe9f2ff } : { ...look }; lk.antlers = cosm.includes('antlers'); lord.setSkin(lk); lord.setRelic(st.relic ? st.relic.kind : ''); hatch(o.nest || (s.setup.loadout.basilisk ? s.setup.loadout.basilisk.age : 0)); dome = null; raiseFirs();
    for (const k in D) { if (D[k].o) scene.remove(D[k].o); delete D[k]; } pops.length = 0; for (const W of wallMesh) { W.g.visible = false; W.t = 0; W.open = W.br = 0; layWall(W, 0); }
    for (const p of pads) { scene.remove(p.o); p.t.dispose(); p.m.dispose(); p.o.geometry.dispose(); } pads = st.plots.map((p) => new Pad(p, scene, look));
    for (let g = 0; g < 40; g++) bulbs.level(g, g === 0 ? 1 : 0); eFl.fill(0); lit = 0; night = 0; shake = 0; vil = .45; basOut = 0; basT = 0;
    cur.x = st.lord.x; cur.z = st.lord.z; cur.w = camW(st); cur.ax = cur.az = 0; big = show = fl = fall = winAt = null; burns.length = late.length = 0; fwN = 0; fx.quiet = false; fx.dim = 1; tree.setFade(0); tree.mat.color.setRGB(1, 1, 1); tree.star.position.set(0, tree.top, 0); tree.star.rotation.z = 0; tree.group.rotation.set(0, 0, 0); bulbs.u.uCut.value = bulbs.u.uHi.value = -1; colm.n = st.purse; colm.purse = st.purse; lordYaw = .78; sync(true);
    const need = { morak: s.setup.night >= 5 ? 6 : 3, king: s.setup.night >= 3 && s.setup.night < 7 ? 1 : 0, surmag: s.setup.night === 7 ? 1 : 0 }; for (const k in need) while (heroes[k].length < need[k]) { const h = lib.hero(k, look); h.visible = false; scene.add(h); heroes[k].push(h); }
  }
  /** Buildings follow the state, so a fast-forward needs no events. */
  function sync(quiet) {
    const st = sim.state, has = (id, lv, make, dust = 1.6) => { if (!lv) return; const d = D[id]; if (d && d.lv === lv) return; if (d) scene.remove(d.o); const o = make(lv); D[id] = { lv, o }; if (!quiet) { pop(o, .8); fx.puff(o.position.x, .3, o.position.z, low ? 6 : 16, dust, { pow: 3.4, up: 1.4, life: .8 }); fx.ring(o.position.x, 0, o.position.z, .5, dust * 2.1, .5, GOLD); fx.sparks(o.position.x, 1.5, o.position.z, 14, GOLD, { pow: 4, up: 5 }); } };
    has('barracks', st.barracks.level, (l) => place('barracks', Bk.x, Bk.z, l, 0, 1), 2.4);
    st.towers.forEach((t, i) => { has('t' + i, t.level, (l) => place('tower', t.x, t.z, l), 1.5); if (t.level) for (let l = 1; l <= 3; l++) { bulbs.level(GR.tower(i, l), l === t.level ? 1 : 0); bulbs.level(GR.gold(i, l), l === t.level && cosm.includes('garlands') ? 1 : 0); } });
    { const hp = st.plots[C.PLOT_INDEX.townhall]; has('hall', st.townhall.built ? 3 : Math.min(2, hp.stage || 0), (l) => place('townhall', C.TOWNHALL.x, C.TOWNHALL.z, l, 0, 1), 2.8); if (st.townhall.built) bulbs.level(GR.hall, 1); }
    { const tp = st.plots[C.PLOT_INDEX.tree]; bulbs.u.uHi.value = st.tree.lit ? -1 : tp.stage ? .6 + tp.stage / tp.stages * 8.6 : -1; }
    if (st.forge.built) { has('forge', 1, () => place('forge', C.FORGE.x, C.FORGE.z, 1, 0, 1.05), 1.8); bulbs.level(GR.forge, 1); }
    if (st.treasury.built) has('chest', 1, () => place('treasury', st.treasury.x, st.treasury.z), 1.5);
    st.gates.forEach((G, i) => { const W = wallMesh[i]; if (G.built && !W.g.visible) { W.g.visible = true; W.t = quiet ? 9 : 0; layWall(W, W.t); } if (W.g.visible) bulbs.level(i ? GR.S : GR.E, ss(.6, 1.4, W.t)); });
  }

  // ---------- events ----------
  const coinFly = (x, y, z, to, dur = .38, wait = 0, h = 1.1) => { if (fly.length < 420) fly.push({ x, y, z, to, t: -wait, d: dur, h, s: Math.random() * TAU }); };
  /** a fountain of coins for the eyes only: they land around and go out */
  const shower = (x, y, z, n, r0, r1, h) => { for (let i = 0; i < n; i++) { const a = i * 2.4 + Math.random(), r = r0 + (r1 - r0) * Math.random(), X = x + Math.cos(a) * r, Z = z + Math.sin(a) * r; coinFly(x, y + (i % 12) * .25, z, { x: X, y: gy(X, Z) + .1, z: Z }, .9 + Math.random() * .6, (i % 10) * .03, h * (.6 + Math.random() * .6)); } };
  const bossBreak = (x, z) => { const y = gy(x, z); fx.shatter(x, y, z, 3.2 * MID); fx.shatter(x, y + 1.6 * MEN, z, 2.4 * MID); fx.ring(x, y, z, .5, 7, .7, [.6, .9, 1]); fx.ring(x, y, z, .5, 11, 1, GOLD); shake = Math.max(shake, .42); };
  function events(list) {
    const st = sim.state;
    for (const e of list) switch (e.t) {
      case 'spawn': eYaw[e.i] = Math.atan2(st.enemies.fx[e.i], st.enemies.fz[e.i]); ePh[e.i] = Math.random(); eFl[e.i] = eDm[e.i] = eDt[e.i] = eFt[e.i] = 0; if (e.kind >= 5) { big = { i: e.i, kind: KIND[e.kind] }; if (mode === 'play') show = { i: e.i, t: 0 }; } break;
      case 'threat': { const y = gy(e.x, e.z), c = { sneak: VIOLET, wall: STEEL, raiser: VIOLET, ram: AMBER, storm: RED, surmag: VIOLET }[e.id] || VIOLET; for (let i = 0; i < (e.first ? 3 : 1); i++) fx.part({ x: e.x, y: y + .15, z: e.z, life: 1 + i * .25, s0: 1.5, s1: 9 + i * 3, tile: TILE.ring, c, a: .9 - i * .2, add: 1, flat: 1, r: 0, wait: i * .2 }); break; }
      case 'block': fx.sparks(e.x, gy(e.x, e.z) + 1.3, e.z, 3, [.7, .88, 1], { s: .26, pow: 2.6 }); fx.part({ x: e.x + .3, y: gy(e.x, e.z) + 1.2, z: e.z + .3, life: .14, s0: .9, s1: 1.3, tile: TILE.spark, c: [.75, .9, 1], add: 1, a: .8 }); break;
      case 'raise': { const y0 = gy(e.x, e.z); fx.ring(e.x, y0, e.z, .5, 4.5, .7, VIOLET); fx.sparks(e.x, y0 + 2.6, e.z, 16, VIOLET, { pow: 4, up: 4, life: .8, s: .4 }); for (const id of e.ids) { const x = st.enemies.x[id], z = st.enemies.z[id], y = gy(x, z); fx.part({ x, y: y + 1.6, z, vy: 1.4, life: .7, s0: 1.7, s1: 2.6, c: VIOLET, add: 1, a: .9 }); fx.ring(x, y, z, .2, 1.3, .6, VIOLET); for (let i = 0; i < 4; i++) fx.part({ x: x + (Math.random() - .5) * .7, y: y + .1, z: z + (Math.random() - .5) * .7, vy: 2.4 + Math.random() * 2, life: .7, s0: .9, s1: .15, tile: TILE.flame, c: VIOLET, add: .7, r: 0 }); } break; }
      case 'stagger': { const y = gy(e.x, e.z); eFl[e.i] = 1; fx.ring(e.x, y, e.z, .5, 3.6, .4, GOLD); fx.sparks(e.x, y + 2.4, e.z, 18, GOLD, { pow: 5, up: 5, s: .4, tile: TILE.spark }); for (let i = 0; i < 3; i++) fx.part({ x: e.x + (i - 1) * .8, y: y + 5, z: e.z - (i - 1) * .8, vy: .5, life: .9, s0: .9, s1: .5, tile: TILE.spark, c: GOLD, add: 1, spin: 5 }); shake = Math.max(shake, .22); break; }
      case 'phase': { const y = gy(e.x, e.z); for (let i = 0; i < 3; i++) fx.ring(e.x, y, e.z, .6, 6 + i * 3, .8 + i * .25, i ? VIOLET : RED); fx.sparks(e.x, y + 3, e.z, low ? 16 : 40, VIOLET, { pow: 8, up: 7, life: 1.2, s: .55 }); fx.puff(e.x, y + .3, e.z, 14, 1.8, { pow: 5, c: [.5, .3, .7] }); shake = Math.max(shake, .4); break; }
      case 'relic': { const y = gy(e.x, e.z);
        if (e.kind === 'sword') { fx.part({ x: e.x, y: y + .9, z: e.z, life: .34, s0: e.r * 1.1, s1: e.r * 2.3, tile: TILE.shock, c: [1, .8, .3], a: 1, add: 1, flat: 1, spin: 9 }); fx.ring(e.x, y + .5, e.z, .8, e.r * 1.1, .42, GOLD); fx.ring(e.x, y + 1, e.z, .5, e.r, .3, [1, .95, .7]); for (let i = 0; i < 14; i++) { const a = i / 14 * TAU; fx.part({ x: e.x + Math.cos(a) * 1.4, y: y + 1.1, z: e.z + Math.sin(a) * 1.4, vx: Math.cos(a) * 9, vz: Math.sin(a) * 9, drag: 2.6, life: .42, s0: 1, s1: .2, tile: TILE.spark, c: GOLD, add: 1 }); } shake = Math.max(shake, .12); }
        else { dome = { x: e.x, z: e.z, r: e.r, t: 0 }; fx.ring(e.x, y, e.z, .6, e.r, .5, [.85, .94, 1]); fx.ring(e.x, y, e.z, .6, e.r * 1.4, .7, GOLD); fx.sparks(e.x, y + 2, e.z, 26, [.85, .94, 1], { pow: 7, up: 5, life: .8, s: .45, tile: TILE.spark }); shake = Math.max(shake, .2); } break; }
      case 'kill': {
        const y = gy(e.x, e.z); eFl[e.i] = 0;
        if (e.big) { const h = eHero[e.i]; if (h) { eHero[e.i] = null; bigDead.push({ h, k: KIND[e.kind], t: 0 }); } if (big && big.i === e.i) big = show = null; if (fall && fall.i === e.i) { if (h) bigDead[bigDead.length - 1].t = -.5; const X = e.x, Z = e.z; late.push({ t: .72, f: () => bossBreak(X, Z) }); } else { fx.shatter(e.x, y, e.z, 3.2); fx.ring(e.x, y, e.z, .5, 6, .7, [.6, .9, 1]); shake = Math.max(shake, .35); } }
        else { if (dying.length < 190) dying.push({ k: e.kind, x: e.x, y, z: e.z, yaw: eYaw[e.i], ph: ePh[e.i], t: 0, vx: -e.fx * 2.2, vz: -e.fz * 2.2 }); if (!e.shatter || Math.random() < .5) fx.shatter(e.x, y, e.z, MID); }
        break;
      }
      case 'bosskill': { const y = gy(e.x, e.z); bossBreak(e.x, e.z); fx.sparks(e.x, y + 3, e.z, low ? 20 : 46, GOLD, { pow: 8, up: 8, life: 1.1, s: .5, tile: TILE.spark }); fx.part({ x: e.x, y: y + 3, z: e.z, life: .4, s0: 4, s1: 11, c: [1, .9, .6], add: .8, a: .8 }); shower(e.x, y + 1.5, e.z, low ? 24 : 50, 2, 6.5, 5); break; }
      case 'bossfall': fall = { i: e.i, x: e.x, z: e.z }; break;
      case 'bag': fx.part({ x: e.x, y: gy(e.x, e.z) + .7, z: e.z, vy: .8, life: .25, s0: .5, s1: .9, tile: TILE.spark, c: GOLD, add: 1, a: .6 }); break;
      case 'shot': lordShot[e.i] = e.lord ? 1 : 0; break;
      case 'hit': {
        if (!e.big) eFl[e.i] = Math.max(eFl[e.i], e.src === 'tree' ? .5 : .85); else if (time - eFt[e.i] > .35) { eFt[e.i] = time; eFl[e.i] = 1; } const h = C.ENEMIES[e.kind].h * big1(e.kind), y = gy(e.x, e.z);
        if (e.big) { eDm[e.i] += e.dmg; if (Math.random() < .5) fx.sparks(e.x, y + h * .6, e.z, 3, [.8, .95, 1], { s: .25 }); }
        else if (e.src === 'lance') { fx.number(e.x, y + h, e.z, -e.dmg, { size: .42, c: [1, .93, .6], life: .6 }); fx.sparks(e.x, y + 1.1, e.z, 5, [1, .9, .6], { s: .22 }); }
        else if (e.src === 'relic') fx.sparks(e.x, y + 1.1, e.z, 5, GOLD, { s: .34, pow: 4 });
        else if (Math.random() < .35) fx.sparks(e.x, y + 1, e.z, 2, e.src === 'frost' ? [.5, .9, 1] : [1, .95, .8], { s: .2, pow: 2 });
        if (e.src === 'basilisk' && e.i % 2) fx.part({ x: e.x, y: y + .8, z: e.z, vy: 1.6, life: .55, s0: 1.1, s1: .3, tile: TILE.flame, c: e.i % 4 > 1 ? AMBER : EMER, add: .3, a: .7, r: 0 }); break;
      }
      case 'lance': if (Math.hypot(e.tx - e.x, e.tz - e.z) < 4.4) { const d = Math.hypot(e.tx - e.x, e.tz - e.z) || 1; fx.part({ x: e.x + (e.tx - e.x) / d * 2, y: 1.3 * MEN, z: e.z + (e.tz - e.z) / d * 2, life: .16, s0: 1.5 * MID, s1: 2.8 * MID, tile: TILE.spark, c: [1, .92, .7], add: 1, a: .8 }); } break;
      case 'slam': { const y = gy(e.x, e.z); fx.ring(e.x, y, e.z, .4, e.r * 1.15, .4, [.75, .9, 1]); fx.puff(e.x, y + .1, e.z, low ? 7 : 16, 1.3, { pow: 5.5, up: 1.6, life: .7 }); for (let i = 0; i < 9; i++) fx.shard(e.x, y + .2, e.z, 3.6, 1.1); shake = Math.max(shake, .24); break; }
      case 'allyHit': fx.puff(e.x, 1, e.z, 1, .5, { c: [1, .85, .8], life: .3 }); break;
      case 'allyDown': fx.puff(e.x, .5, e.z, 4, .8); fx.part({ x: e.x, y: 1.1, z: e.z, vy: 1.8, life: .8, s0: 1.1, s1: 1.5, c: [1, .9, .75], add: 1, a: .7 }); break;
      case 'lordHit': lordFl = .8; break;
      case 'lordDown': fx.puff(e.x, .4, e.z, 12, 1.3, { pow: 3 }); shake = .3; colm.n = Math.min(colm.n, st.purse); break;
      case 'lordUp': fx.ring(st.lord.x, 0, st.lord.z, .4, 3.4, .5, GOLD); break;
      case 'pick': fx.part({ x: st.lord.x, y: (2 + Math.random()) * MEN, z: st.lord.z, vy: 1.5, life: .22, s0: .7, s1: 1.2, tile: TILE.spark, c: GOLD, add: 1, a: .7 }); break;
      case 'pay': { const n = Math.min(3, e.n); for (let i = 0; i < n; i++) coinFly(colm.x, colm.y, colm.z, { x: e.x + (Math.random() - .5) * 1.3, y: .1, z: e.z + (Math.random() - .5) * 1.3 }, .34, i * .02); break; }
      case 'collect': for (let i = 0; i < e.n; i++) coinFly(e.x + (Math.random() - .5), .9, e.z + (Math.random() - .5), null, .4, i * .03); break;
      case 'build': fx.ring(e.x, 0, e.z, .6, 4.5, .6, accent); shake = Math.max(shake, .06); if (e.kind === 'tree') lightTree(); if (e.kind === 'weapon') fx.sparks(C.FORGE.x, 1.6, C.FORGE.z, 26, [1, .6, .2], { pow: 5, up: 6 }); break;
      case 'recruit': for (const id of e.ids) { const a = st.allies, x = a.x[id], z = a.z[id]; for (let i = 0; i < 5; i++) fx.part({ x: x + (Math.random() - .5) * .6, y: .2 + Math.random() * .8, z: z + (Math.random() - .5) * .6, vy: 2 + Math.random() * 2, life: .5 + Math.random() * .3, s0: .85, s1: .15, tile: TILE.flame, c: i % 2 ? [1, .55, .12] : [1, .85, .35], add: 1, r: 0 }); fx.pool(x, 0, z, 3, GOLD, .7); } break;
      case 'garrison': { const t = st.towers[e.tower], y = C.TOWER_H[t.level]; fx.puff(st.allies.x[e.i], y + .4, st.allies.z[e.i], 3, .6, { life: .35 }); fx.ring(t.x, y + .1, t.z, .3, 1.8, .35, GOLD); break; }
      case 'gate': { const G = st.gates[e.i]; wallMesh[e.i].shake = .3; if (Math.random() < .3) wood(G, 1); if (e.dmg > 30) fx.number(G.x, 3.2, G.z, -e.dmg, { size: .5, c: [1, .75, .6] }); break; }
      case 'leap': fx.puff(e.x, .3, e.z, 5, .8, { pow: 2.4, up: 2 }); fx.ring(e.x, gy(e.x, e.z), e.z, .3, 1.8, .4, [.7, .45, 1]); break;
      case 'bells': for (let i = 0; i < 3; i++) fx.part({ x: e.x, y: .2, z: e.z, life: .9 + i * .25, s0: 2, s1: e.r * 2, tile: i ? TILE.ring : TILE.shock, c: GOLD, a: .85 - i * .2, add: 1, flat: 1, r: 0, wait: i * .16 }); fx.sparks(e.x, 6, e.z, 26, GOLD, { pow: 6, up: 4, life: 1, s: .5, tile: TILE.spark }); shake = Math.max(shake, .15); break;
      case 'stage': fx.ring(e.x, 0, e.z, .6, 4, .55, accent); fx.sparks(e.x, 1.4, e.z, 14, GOLD, { pow: 3.5, up: 5 }); if (e.kind === 'tree') fx.sparks(T.x, 1 + e.stage / e.stages * 7, T.z, 22, GOLD, { pow: 5, up: 2, life: .9, s: .4 }); break;
      case 'deny': pads[C.PLOT_INDEX[e.plot]].sh = .4; break;
      case 'sweep': fx.part({ x: e.x, y: .8, z: e.z, vy: 1.2, life: .25, s0: .6, s1: 1, tile: TILE.spark, c: GOLD, add: 1, a: .7 }); break;
      case 'gateDown': wood(st.gates[e.i], 18); fx.puff(e.x, .5, e.z, 14, 1.7, { pow: 3.4 }); shake = .35; break;
      case 'gateFixed': fx.ring(e.x, 0, e.z, .5, 3.4, .5, GREEN); break;
      case 'repair': { const G = st.gates[e.i]; fx.sparks(G.x, 1.3, G.z, 4, GOLD, { s: .2 }); fx.part({ x: G.x + (Math.random() - .5) * 2, y: 1.6, z: G.z + (Math.random() - .5) * 2, vy: 1.2, life: .7, s0: .7, s1: .7, tile: TILE.plus, c: [.45, 1, .45], r: 0 }); break; }
      case 'treeHit': treeFl = 1; if (Math.random() < .25) { const a = Math.random() * TAU; fx.part({ x: T.x + Math.cos(a) * 2, y: 2 + Math.random() * 3, z: T.z + Math.sin(a) * 2, vx: Math.cos(a) * 2, vy: 1, vz: Math.sin(a) * 2, g: 6, life: .9, s0: .3, s1: .2, c: bulbC[(Math.random() * 4) | 0], add: 1 }); } break;
      case 'treewave': fx.ring(e.x, .1, e.z, 1, e.r, .95, [1, .72, .3], { a: 1 }); fx.ring(e.x, .15, e.z, .6, e.r * .9, 1.15, [1, .9, .6], { tile: TILE.shock, a: .55 }); fx.glow(e.x, 5, e.z, 14, WARM, .8); fx.sparks(e.x, tree.top, e.z, 18, GOLD, { pow: 6, up: 3, life: .9 }); break;
      case 'giant': shake = Math.max(shake, .1); break;
      case 'basilisk': if (e.phase === 'start') { basT = .001; basOut = 0; } else basOut = .001; break;
      case 'quest': fx.ring(st.lord.x, 0, st.lord.z, .5, 3, .6, GOLD); fx.sparks(st.lord.x, 3, st.lord.z, 12, GOLD, { pow: 3, up: 4, tile: TILE.spark, s: .5 }); break;
      case 'midnight': { lightTree(); mode = 'win'; modeT = 0; fwT = 0; show = null; const N = st.coins; for (let i = 0; i < N.hi; i++) if (N.on[i]) coinFly(N.x[i], gy(N.x[i], N.z[i]) + .2, N.z[i], null, .55 + (i % 7) * .06, .05 + (i % 40) * .02); shower(colm.x, 2.4, colm.z, Math.min(low ? 40 : 90, Math.ceil(st.purse * .4) + 16), 1.5, 7, 6); break; }
      case 'end': if (!e.win) { mode = 'lose'; modeT = 0; fx.puff(T.x, 2, T.z, 24, 3, { pow: 4, life: 1.2 }); } break;
      default:
    }
  }
  const wood = (G, n) => { for (let i = 0; i < n; i++) fx.shard(G.x + (Math.random() - .5) * (G.axis === 'x' ? .5 : 3), .6 + Math.random(), G.z + (Math.random() - .5) * (G.axis === 'x' ? 3 : .5), 3, 1.25, 0x9a6236); };
  /** A bag of coins that lay together: a tight heap of short stacks, taller when richer; quieter at night. */
  function heap(x, z, v, i, k) {
    const n = v < 16 ? 3 : v < 45 ? 4 : 5, y = gy(x, z) + .08, tone = (1 - .28 * night); if (k < .02) return; fx.shadow(x, y - .05, z, 2 * k, .3);
    for (let q = 0; q < n; q++) { const a = i * 1.7 + q / n * TAU, r = n < 4 ? .4 : .52, m = 2 + ((q * 2 + i) % 3) + (v > 30 ? 1 : 0); for (let j = 0; j < m; j++) fx.coin(x + Math.cos(a) * r * k + Math.sin(j * 5 + q) * .03, y + j * COIN_H * 1.1 * k, z + Math.sin(a) * r * k + Math.cos(j * 3 + q) * .03, j * 2 + q, 0, 1.05 * k, (j % 2 ? .84 : 1) * tone); }
    fx.coin(x, y + .42 * k, z, i, .35, 1.15 * k, tone); if ((i + (time | 0)) % 5 === 0) fx.spr(x, y + .7, z, .8, .8, TILE.spark, [1, .95, .7], .5 + .4 * Math.sin(time * 5 + i), 1);
  }
  function lightTree() { fx.ring(T.x, .1, T.z, 1, 12, 1.1, GOLD); fx.sparks(T.x, tree.top, T.z, 40, GOLD, { pow: 7, up: 4, life: 1.2, s: .45 }); fx.part({ x: T.x, y: tree.top, z: T.z, life: .7, s0: 4, s1: 16, c: [1, .85, .5], add: 1 }); }

  // ---------- the flight of the Basilisk ----------
  // The simulation burns the road from its far end. The picture begins the flight at the first place that fits on the screen together with the lord
  // and ends it where the simulation does: what the fire has touched dies a moment later.
  const WAYS = [0, 1].map((r) => [...C.ROADS[r].pts, ...C.ROADS[5 + r].pts.slice(1)]), wa = { x: 0, z: 0 }, wb = { x: 0, z: 0 };
  function wayAt(r, s, o) { const p = WAYS[r]; for (let i = 1; i < p.length; i++) { const dx = p[i][0] - p[i - 1][0], dz = p[i][1] - p[i - 1][1], l = Math.hypot(dx, dz); if (s < l || i === p.length - 1) { const k = clamp(s / l, i === 1 ? -9 : 0, i === p.length - 1 ? 9 : 1); o.x = p[i - 1][0] + dx * k; o.z = p[i - 1][1] + dz * k; return o; } s -= l; } return o; }
  const basR = () => Math.max(1.7, BAS_R * nestS);
  function flightOf(Ba, lx, lz) {
    let r = 0, s = 0, bd = 1e9; for (let q = 0; q < 2; q++) for (let a = 0; a < 44; a += .5) { wayAt(q, a, wa); const d = (wa.x - Ba.x) ** 2 + (wa.z - Ba.z) ** 2; if (d < bd) { bd = d; r = q; s = a; } }
    const done = Ba.t / Ba.len; let from = s - done * 27, to = from + 27; if (from > 11) { from = s - done * 21; to = from + 21; }
    const wide = aspect < .62 ? 1 : 1.68 * aspect, reach = BAS_W * wide * .76 - basR() - LORD_R, see = BAS_W * wide * .76 - FIRE_R - LORD_R, mine = (lx - lz) * Q; while (from < to - 9) { wayAt(r, from, wa); if (Math.abs((wa.x - wa.z) * Q - mine) < see) break; from += .5; }
    burnS = aimT = aimX = aimZ = aimx = aimz = 0; bx0 = 1e3; return { r, from, to, reach, see };
  }
  /** Tongues of fire from the jaws to the ground: an emerald edge, a gold heart; long shapes turned along the jet, not a cloud of light. */
  function breath(m, dt) {
    const X = basPos.tx, Z = basPos.tz, Y = gy(X, Z) + .3, dx = X - m.x, dy = Y - m.y, dz = Z - m.z, len = Math.hypot(dx, dy, dz) || 1, rot = Math.atan2(-(dx - dz) * Q, dy * CAY - (dx + dz) * Q * SAY), n = low ? 5 : 8, bs = .52 + .48 * nestS;
    // three tongues side by side that part toward the ground, each of its own length
    for (let pass = 0; pass < 2; pass++) for (let b = -1; b < 2; b++) for (let i = 0; i < n; i++) {
      const f = (time * 1.9 + i / n + b * .37 + 1) % 1, k = f * (b < 0 ? .86 : b ? .94 : 1.04), w = bs * (.5 + 2.8 * k) * (pass ? .7 : 1), h = bs * (1.7 + 2.1 * k) * (pass ? .88 : 1), j = bs * b * 1.55 * k * k + Math.sin(time * 9 + i * 2.6 + b) * .3 * k, a = Math.min(1, f * 7) * (1 - f ** 4) * (b ? .85 : 1);
      fx.spr(m.x + dx * k + j * Q, m.y + dy * k + Math.sin(i * 4 + time * 6) * .15 * k, m.z + dz * k - j * Q, w, h, TILE.flame, pass ? (k < .3 ? CORE : AMBER) : EMER, (pass ? .95 : .55) * a, pass ? .16 : .1, rot + b * .13 * k + Math.sin(i * 3.1 + time * 5) * .16);
    }
    fx.glow(m.x, m.y, m.z, 1.5, AMBER, .5); fx.pool(X, Y, Z, 7.5, AMBER, .26 + .1 * night);
    for (let i = 0; i < 5; i++) { const q = (time * 2.6 + i * .2) % 1, a = i * 2.51 + Math.floor(time * 2.6 + i * .2) * 1.7, r = .4 + 1.5 * q; fx.spr(X + Math.cos(a) * r, Y + .6 + .5 * q, Z + Math.sin(a) * r, 1.9 * (1 - q * .5), 2.7 * (1 - q * .4), TILE.flame, i % 2 ? AMBER : CORE, .8 * (1 - q * q), .16, Math.cos(a) * .5); }
    // the road behind the jet burns: a flame every half a metre across the whole width
    { let d = Math.hypot(X - bx0, Z - bz0); if (d > 6) { bx0 = X; bz0 = Z; d = 0; } const ux = d ? (X - bx0) / d : 0, uz = d ? (Z - bz0) / d : 0, st = low ? .8 : .5; for (; d >= st; d -= st) { bx0 += ux * st; bz0 += uz * st; const o = [-.75, .15, .85, -.3][++burnS % 4] + (Math.random() - .5) * .3; burns.push({ x: bx0 - uz * o, z: bz0 + ux * o, t: 0, s: .85 + Math.random() * .4, k: Math.random() * 9, d: 2.1 + Math.random() * .8, n: burnS }); if (burns.length > 64) burns.shift(); } }
    if (Math.random() < dt * (low ? 4 : 9)) fx.part({ x: X + Math.random() * 2 - 1, y: Y + 3.2, z: Z + Math.random() * 2 - 1, vx: .5, vy: 2.6, life: 1.7, s0: 1, s1: 3, tile: TILE.puff, c: night > .5 ? SOOTN : SOOT, a: .3, wait: .25, spin: .5 });
  }
  function embers(dt) {
    for (let i = burns.length - 1; i >= 0; i--) { const b = burns[i]; b.t += dt; if (b.t > b.d) { burns.splice(i, 1); continue; } const e = Math.min(1, b.t * 7) * (1 - ss(b.d * .55, b.d, b.t)), f = 1 + Math.sin(time * 13 + b.k) * .14, y = gy(b.x, b.z), sw = Math.sin(time * 6 + b.k) * .14;
      b.e = e; b.h = f; fx.spr(b.x, y + 1.25 * b.s * e, b.z, 1.7 * b.s * e, 3.2 * b.s * f * e, TILE.flame, EMER, .45 * e, .1, sw); if (b.n % 2) { fx.spr(b.x, y + .08, b.z, 4.4, 4.4, TILE.glow, [1, .3, .03], .5 * e, .45, 0, 1); if (b.n % 6 === 1) fx.pool(b.x, y, b.z, 7, AMBER, .2 * e); } }
    for (const b of burns) if (b.e > .02) { const y = gy(b.x, b.z), sw = Math.sin(time * 6 + b.k) * .2; fx.spr(b.x + .2, y + 1.0 * b.s * b.e, b.z + .2, 1.35 * b.s * b.e, 2.6 * b.s * b.h * b.e, TILE.flame, AMBER, .75 * b.e, .2, sw); fx.spr(b.x + .3, y + .6 * b.s * b.e, b.z + .3, .6 * b.s * b.e, 1.4 * b.s * b.h * b.e, TILE.flame, CORE, .5 * b.e, .25, sw); }
  }

  // ---------- one frame ----------
  function frame(dt, al = 1) {
    if (!sim) return; time += dt; modeT += dt; const st = sim.state, tick = st.tick + al - 1, E = st.enemies, A = st.allies, L = st.lord, K = Math.min(1, dt * 11);
    const slo = show && show.t < SHOW1 ? SLOW : 1;
    lightAt(clamp(clockShare(st.time))); if (mode === 'lose') { const d = ss(0, 1.5, modeT); sun.intensity *= 1 - d * .5; hemi.intensity *= 1 - d * .3; hemi.color.lerp(tmpC.set(0x5f8fe0), d * .6); scene.background.lerp(tmpC.set(0x14203f), d * .7); scene.fog.color.copy(scene.background); }
    if (mode === 'win') { const d = ss(0, 1.6, modeT); sun.intensity *= 1 - d * .38; hemi.intensity *= 1 - d * .4; scene.background.multiplyScalar(1 - d * .45); scene.fog.color.copy(scene.background); }
    { const d = mode === 'win' ? 1 - .72 * ss(0, .8, modeT) : 1; if (d !== cliffK) { cliffK = d; for (const [m, c] of cliffs) m.color.copy(c).multiplyScalar(d); } }   // the fireworks need a dark wall behind them
    const ending = mode === 'win' || mode === 'lose', gone = mode === 'lose' ? ss(.1, 1.3, modeT) : 0; fx.quiet = ending; fx.dim = 1 - .75 * gone;
    for (let i = late.length - 1; i >= 0; i--) if ((late[i].t -= dt) <= 0) late.splice(i, 1)[0].f();
    lit += ((st.tree.lit || mode === 'win' ? 1 : 0) - lit) * Math.min(1, dt * 2.5); if (mode === 'lose') lit *= 1 - Math.min(1, dt * 5);
    lib.update(dt, { night, winter: 1 }); ground.u.uNight.value = night; sync(false); fx.begin();
    vil += ((.45 + (st.gates[0].built ? .25 : 0) + (st.gates[1].built ? .25 : 0)) - vil) * Math.min(1, dt * .8); ground.u.uVil.value = vil;
    for (let i = pops.length - 1; i >= 0; i--) { const p = pops[i]; p.t += dt; const k = p.t / p.dur; if (k >= 1) { p.o.scale.setScalar(p.o.userData.s || p.s); pops.splice(i, 1); continue; } const e = Math.exp(-5.5 * k) * Math.cos(k * 14), s = p.s; p.o.scale.set(s * (1 + e * .28), s * Math.max(.01, 1 - e), s * (1 + e * .28)); }

    // ---- lord
    let lx = lerp(L.px, L.x, al), lz = lerp(L.pz, L.z, al), sp = Math.hypot(L.vx, L.vz) * slo, hail = 0, face = Math.atan2(L.fx, L.fz);
    if (mode === 'win') { // rides out in front of the tree and greets, three quarters to us
      const t0 = fall ? 1 : .15, X = T.x + 2, Z = T.z + 6.5; if (!winAt) winAt = { x: lx, z: lz }; let ax = winAt.x - X, az = winAt.z - Z; const d = Math.hypot(ax, az), q = d > 11 && modeT > t0 + .1 ? 11 / d : 1, k = ss(t0, t0 + 1.7, modeT); ax *= q; az *= q; lx = X + ax * (1 - k); lz = Z + az * (1 - k); sp = k > 0 && k < .97 && d > 1 ? 5.5 * Math.min(1, d / 5) : 0; hail = ss(t0 + 1.1, t0 + 1.8, modeT); face = turn(sp ? Math.atan2(-ax, -az) : face, Math.PI / 4 + .62, hail); }
    const ly = gy(lx, lz), since = tick - L.hitT, strike = since >= 0 && since < 16; lordYaw = turn(lordYaw, strike && since < 9 && !hail ? Math.atan2(L.hx, L.hz) : face, Math.min(1, dt * (strike ? 13 : 9))); lordFl = Math.max(0, lordFl - dt * 5);
    lord.position.set(lx, ly, lz); lord.rotation.y = lordYaw; lord.updateMatrixWorld(true); lord.update(dt, { salute: hail, speed: L.stun && mode !== 'win' ? 0 : sp, attack: mode === 'win' ? 0 : strike ? .3 + since / 16 * .7 : 0, flash: Math.max(lordFl, L.safe > 0 && (L.safe >> 2) % 2 ? .35 : 0), die: L.stun > 0 && mode !== 'win' ? Math.min(.44, (90 - L.stun) / 16, L.stun / 14) : 0, stun: L.stun > 0 && mode !== 'win' });
    if (L.stun > 0 && !ending) for (let i = 0; i < 4; i++) { const a = time * 4 + i * TAU / 4; fx.over(lx + Math.cos(a) * .9 * MID, ly + 3.7 * MEN + .1, lz + Math.sin(a) * .9 * MID, .6 * MID, .6 * MID, TILE.spark, GOLD, 1, .6); }
    if (!ending) fx.spr(lx, ly + .07, lz, 4.3 * MEN, 4.3 * MEN, TILE.circle, WHITE, .9, 0, 0, 1); if (blob) fx.shadow(lx, ly, lz, 4.2 * MEN, .5); if (L.hp < L.max - 1 && !L.stun) fx.bar(lx, ly + 4.7 * MEN + .2, lz, 1.9 * MID, L.hp / L.max, GREEN, .16);
    if (cosm.includes('trail') && sp > 2 && !L.stun) { tail += dt; if (tail > .05) { tail = 0; fx.part({ x: lx - L.fx * 1.3 * MEN + (Math.random() - .5) * .7, y: ly + .25, z: lz - L.fz * 1.3 * MEN + (Math.random() - .5) * .7, vy: .9, life: .9, s0: .5, s1: .1, tile: TILE.spark, c: GOLD, add: 1 }); } }
    if (sp > 3.5 && !L.stun) { dust += dt; if (dust > .09) { dust = 0; fx.puff(lx - Math.sin(lordYaw) * 1.1 * MEN, ly + .1, lz - Math.cos(lordYaw) * 1.1 * MEN, 1, .55 * MID, { pow: .5, a: .5, life: .5 }); } }
    if (mode === 'play' && !L.stun) { const hid = (x, z, w, h) => { const a = (x - lx + z - lz) * Q, b = Math.abs(x - lx - z + lz) * Q; return a > .3 && a < h * .84 + w - 1.2 && b < w; }; if (hid(Bk.x, Bk.z, 2.4, 4) || (st.townhall.built && hid(C.TOWNHALL.x, C.TOWNHALL.z, 2.8, 4.5)) || (st.forge.built && hid(C.FORGE.x, C.FORGE.z, 1.6, 2.6)) || (st.treasury.built && st.treasury.amount > 12 && hid(st.treasury.x, st.treasury.z, 1.3, .4 + st.treasury.amount / 4 * COIN_H * 1.24)) || st.towers.some((t) => t.level && hid(t.x, t.z, 1.4, 3.4))) mark(lx, ly + 4.2 * MEN, lz, GREEN); }
    // ---- column of coins behind the rider: a bent spring
    if (mode === 'win') colm.n = 0; else colm.n += clamp(st.purse * (1 - gone) - colm.n, -dt * (ending ? 400 : 60), dt * 60); const ax = (L.vx - colm.vx), az = (L.vz - colm.vz); colm.vx += ax * Math.min(1, dt * 7); colm.vz += az * Math.min(1, dt * 7); const wob = Math.sin(time * 6.5) * .012 * Math.min(1, sp); colm.bx += (-ax * .016 - colm.bx - L.vx * .003 + wob) * Math.min(1, dt * 9); colm.bz += (-az * .016 - colm.bz - L.vz * .003 - wob) * Math.min(1, dt * 9);
    const cn = Math.ceil(colm.n), n = Math.min(32, cn < 18 ? cn : 18 + Math.ceil((cn - 18) * .1)), CS = 1.22 * MEN * 1.2, CH = COIN_H * CS, sx = Math.sin(lordYaw), sz = Math.cos(lordYaw), cx = lx - sx * 1.42 * MEN, cz = lz - sz * 1.42 * MEN, cy = ly + (L.stun ? .1 : 1.62 * LS) + Math.abs(Math.sin(time * 9)) * .05 * Math.min(1, sp / 5); let tx = cx, tz = cz;
    if (!L.stun) { const m = Math.hypot(colm.bx, colm.bz), q = Math.min(.35, m * n * .16) / (.0001 + m); for (let i = 0; i < n; i++) { const k = q * (i / n) ** 1.25; tx = cx + colm.bx * k; tz = cz + colm.bz * k; fx.coin(tx + Math.sin(i * 7.1) * .02, cy + i * CH * 1.02, tz + Math.cos(i * 5.3) * .02, i * 1.7, 0, CS, i % 2 ? .8 : 1); } } colm.x = tx; colm.z = tz; colm.y = cy + n * CH;

    // ---- enemies
    for (const k in crowd) crowd[k].begin(); let bars = 0; const fk = .25 * (1 - .4 * night), cheer = mode === 'lose' && modeT > .8; thr.x = thr.z = thr.n = 0;
    for (let i = 0; i < E.hi; i++) {
      if (!E.on[i]) { if (eHero[i]) { dropHero(eHero[i].kind, eHero[i]); eHero[i] = null; } continue; }
      const k = E.kind[i], def = C.ENEMIES[k], x = lerp(E.px[i], E.x[i], al), z = lerp(E.pz[i], E.z[i], al), hop = E.hop[i], y = gy(x, z) + hop, v = Math.hypot(E.x[i] - E.px[i], E.z[i] - E.pz[i]) * 30 * slo, atk = E.st[i] === 1, hit = tick - E.hitT[i]; eYaw[i] = turn(eYaw[i], Math.atan2(E.fx[i], E.fz[i]), K); eFl[i] = Math.max(0, eFl[i] - dt * (def.big ? 11 : 9)); { const d = (x - lx) ** 2 + (z - lz) ** 2; if (d < 210 && d > 4) { thr.x += x - lx; thr.z += z - lz; thr.n++; } }
      if (def.big) {
        const nm = KIND[k]; let h = eHero[i]; if (h && h.kind !== nm) { dropHero(h.kind, h); h = null; } if (!h) h = eHero[i] = takeHero(nm); h.position.set(x, y, z); h.rotation.y = eYaw[i]; h.updateMatrixWorld(true); if (k === C.E_MORAK) h.setRam(E.role[i] === C.R_RAM);
        const a = hit < 0 ? 0 : hit < SLAM_WIND ? .01 + hit / SLAM_WIND * .43 : hit < SLAM_WIND + 22 ? .44 + (hit - SLAM_WIND) / 22 * .56 : 0; h.update(dt, { speed: a ? 0 : v, attack: a, flash: eFl[i] * .25, slow: 1 });
        if (hit >= 0 && hit < SLAM_WIND) { const q = hit / SLAM_WIND, r = def.slam, X = x + E.fx[i] * (def.r + .6), Z = z + E.fz[i] * (def.r + .6), Y = gy(X, Z) + .1; fx.spr(X, Y, Z, r * 2, r * 2, TILE.danger, [1, .22, .12], .75, .15, 0, 1); fx.spr(X, Y, Z, r * 2 * q, r * 2 * q, TILE.disc, [1, .25, .12], .4, .2, 0, 1); }
        eDt[i] += dt; if (eDm[i] >= 1 && eDt[i] > .3) { fx.number(x, y + def.h * big1(k) + .75, z, -Math.round(eDm[i]), { size: .66, jit: .9, life: .8 }); eDm[i] = eDt[i] = 0; } fx.bar(x, y + def.h * big1(k) + (k === 6 ? 1 : .45), z, 2.3 * Math.sqrt(big1(k)), E.hp[i] / E.max[i], RED, .19); if (blob) fx.shadow(x, y, z, 4.4 * big1(k), .55); if (h.isRam) { fx.pool(x, y, z, 7 * MID, AMBER, .5); mark(x, y + def.h * MEN + 1, z, AMBER); if (Math.random() < dt * 9) fx.puff(x, y + .1, z, 1, .8, { pow: 1 }); }
        if (k === 6) { const p2 = st.boss && st.boss.phase === 2 ? 1 : 0; if (p2) { fx.pool(x, y, z, 15 * SUR, RED, .5 + .15 * Math.sin(time * 6)); fx.spr(x, y + 3.2 * SUR, z, 7 * SUR, 9 * SUR, TILE.flame, [.8, .12, .75], .3 + .08 * Math.sin(time * 9), .9); } fx.pool(x, y, z, 10 * SUR, VIOLET, .55); fx.glow(x, y + 5.4 * SUR, z, (4.5 + 3 * p2) * SUR, VIOLET, .3 + .25 * p2); if (Math.random() < dt * (14 + 26 * p2)) fx.part({ x: x + (Math.random() - .5) * 3, y: y + .3, z: z + (Math.random() - .5) * 3, vy: 2.2, life: 1.3, s0: .55, s1: .1, c: VIOLET, add: 1 }); } else if (night > .4) fx.pool(x, y, z, 6 * MID, [.2, .7, .9], .3 * night); continue;
      }
      ePh[i] += v * dt / (STRIDE[k] * MID); const moving = v > .35 * slo, frost = E.slow[i] > 0, ph = cheer ? .22 + .12 * Math.sin(time * 5 + i) : atk && hit >= 0 && hit < 40 ? (hit + 11) / 32 : ePh[i] + (moving ? 0 : time * .4), ro = E.role[i], s = ESC[k] * (.95 + (i * 37 % 11) * .01) * (RSIZE[ro] || 1);
      crowd[KIND[k]].add(x, y, z, eYaw[i], ph, cheer || (atk && hit < 40) ? 2 : moving ? 1 : 0, s, E.sneak[i] ? 0xc79bff : frost ? 0x9fe0ff : RTINT[ro] || null, 0, eFl[i] * fk);
      if (ro) {
        if (ro === C.R_WALL) { fx.pool(x + E.fx[i] * .7 * MEN, y, z + E.fz[i] * .7 * MEN, 2.5 * MID, STEEL, .42); if ((i + (time * 1.5 | 0)) % 6 === 0) fx.spr(x + E.fx[i] * .55 * MEN, y + 1.55 * MEN, z + E.fz[i] * .55 * MEN, .7 * MID, .7 * MID, TILE.spark, [.8, .92, 1], .7, 1); }
        else if (ro === C.R_RAISER) { const p = 1 + .12 * Math.sin(time * 5 + i); fx.pool(x, y, z, 7 * p, VIOLET, .75); fx.spr(x, y + .12, z, 3.6 * p, 3.6 * p, TILE.ring, VIOLET, .9, 1, time, 1); fx.spr(x, y + 4.6, z, 2.2, 13, TILE.glow, [.72, .3, 1], .95, 1); fx.glow(x + E.fx[i] * .4 * MEN, y + 2.9 * MEN, z + E.fz[i] * .4 * MEN, 2.6 * p * MID, [.85, .45, 1], 1); mark(x, y + def.h * s + 1, z, [.8, .4, 1]); }
        else if (ro === C.R_RISEN) { fx.pool(x, y, z, 1.9 * MID, VIOLET, .5); if ((i * 7 + (time * 4 | 0)) % 5 === 0) fx.spr(x, y + 1.7 * MEN, z, .8 * MEN, 1.1 * MEN, TILE.flame, VIOLET, .55, .8); }
        else if (ro === C.R_STORM) { const f = 1 + .15 * Math.sin(time * 13 + i * 2); fx.pool(x, y, z, 2.2 * MID, RED, .5); if (i % 2) { fx.spr(x - E.fz[i] * .45 * MEN, y + 2.35 * MEN, z + E.fx[i] * .45 * MEN, .75 * f * MEN, 1.15 * f * MEN, TILE.flame, i % 4 > 1 ? AMBER : CORE, .95, .5); } }
      }
      if (blob || hop > 0) fx.shadow(x, y - hop, z, 1.5 * MEN, .5); if (E.sneak[i]) { fx.pool(x, y - hop, z, 2.6 * MID, VIOLET, .5); fx.glow(x + E.fx[i] * .55 * MEN, y + MEN, z + E.fz[i] * .55 * MEN, .8 * MID, [1, .35, .95], .9); } if (tick - E.hurtT[i] < 60 && E.hp[i] < E.max[i] && bars < 90) { bars++; fx.bar(x, y + def.h * ESC[k] + .35, z, .95 * MID, E.hp[i] / E.max[i], RED, .1); }
    }
    for (let i = dying.length - 1; i >= 0; i--) { const d = dying[i]; d.t += dt; if (d.t > .62) { dying[i] = dying[dying.length - 1]; dying.pop(); continue; } const f = Math.max(0, 1 - d.t * 3); d.x += d.vx * dt * f; d.z += d.vz * dt * f; crowd[KIND[d.k]].add(d.x, gy(d.x, d.z), d.z, d.yaw, d.ph, 0, ESC[d.k], null, d.t / .62, Math.max(0, .25 - d.t * 2)); }
    for (let i = bigDead.length - 1; i >= 0; i--) { const b = bigDead[i]; b.t += dt / 1.25; if (b.t >= 1) { dropHero(b.k, b.h); bigDead.splice(i, 1); } else b.h.update(dt, { die: Math.max(0, b.t), flash: b.t < 0 ? .5 + b.t : Math.max(0, .25 - b.t * 2) }); }

    // ---- our people
    for (let i = 0; i < A.hi; i++) {
      if (!A.on[i]) continue; const x = lerp(A.px[i], A.x[i], al), z = lerp(A.pz[i], A.z[i], al), role = A.role[i], v = Math.hypot(A.x[i] - A.px[i], A.z[i] - A.pz[i]) * 30 * slo, hit = tick - A.hitT[i], age = tick - A.born[i], s = age < 9 && st.tick > 9 ? .3 + .7 * clamp(age / 7) + Math.sin(clamp(age / 9) * Math.PI) * .2 : 1; let y = gy(x, z); if (role === 1) y = C.TOWER_H[st.towers[A.tower[i]].level] + .02; aYaw[i] = turn(aYaw[i], Math.atan2(A.fx[i], A.fz[i]), Math.min(1, dt * 14)); aPh[i] += v * dt / (1.5 * MID);
      if (role === 2) crowd.knight.add(x, y, z, aYaw[i], hit < 24 ? (hit + 9) / 26 : aPh[i] + (v > .4 ? 0 : time * .4), hit < 17 ? 2 : v > .4 ? 1 : 0, s * 1.04 * MEN, null, 0, 0);
      else { let c = v > .4 ? 1 : 0, p = c ? aPh[i] : time * .35 + i * .13; if (hit >= 0 && hit < 9) { c = 2; p = .56 + hit / 9 * .3; } else if (hit >= 9 && hit < 38 && v < 3) { c = 2; p = hit < 14 ? .86 + (hit - 9) / 5 * .13 : Math.min(.53, (hit - 14) / 18 * .53); } if (mode === 'win' && c === 0) { c = 2; p = .36 + .1 * Math.sin(time * 5 + i); } crowd.archer.add(x, y, z, aYaw[i], p, c, s * (role ? .96 : 1) * MEN, A.lvl[i] > 2 ? 0xffe9c8 : A.lvl[i] > 1 ? 0xfff2e0 : null, 0, 0); }
      if (blob && role !== 1) fx.shadow(x, y, z, 1.3 * MEN, .45); if (role !== 1 && A.hp[i] < A.max[i] * .98) fx.bar(x, y + 2.05 * MEN + .3, z, .8 * MID, A.hp[i] / A.max[i], GREEN, .085);
    }
    if (st.forge.built) crowd.smith.add(C.FORGE.x + .85, 0, C.FORGE.z + 1.75, Math.PI, time * .9, 2, MEN); for (const k in crowd) crowd[k].end();
    // ghosts of the next recruits
    ghostA.begin(); ghostK.begin(); if (!ending) for (const p of st.plots) if (p.on && !p.full && (p.kind === 'recruit' || p.kind === 'knights')) { const kn = p.kind === 'knights', g = kn ? ghostK : ghostA; for (let i = 0; i < p.n; i++) g.add(p.x + (i % 2 ? .62 : -.62), .06, p.z - .78 + (i > 1 ? .95 : 0), .78, time * .3 + i * .2, 0, MEN); } ghostA.end(); ghostK.end();

    // ---- walls and gates
    st.gates.forEach((G, i) => {
      const W = wallMesh[i]; if (!W.g.visible) return; if (W.t < 2) { W.t += dt; layWall(W, W.t); const e = clamp(W.t / .6); W.gate.scale.set(1, Math.max(.01, 1 - Math.exp(-6 * e) * Math.cos(e * 13)), 1); if (W.t < .8) fx.puff(G.x + (G.axis === 'x' ? 0 : (Math.random() - .5) * 26 * W.t), .2, G.z + (G.axis === 'x' ? (Math.random() - .5) * 26 * W.t : 0), 1, .9, { pow: 1.6 }); }
      W.open += ((G.open ? 1 : 0) - W.open) * Math.min(1, dt * 7); W.br += ((G.broken ? 1 : 0) - W.br) * Math.min(1, dt * 8); W.shake = Math.max(0, W.shake - dt); const u = W.gate.userData; u.open(W.open); for (const l of [u.left, u.right]) { l.rotation.x = W.br * -1.42; l.position.y = W.br * .12; l.visible = true; } W.gate.position.x = G.x + (G.axis === 'x' ? Math.sin(time * 60) * W.shake * .12 : 0); W.gate.position.z = G.z + (G.axis === 'x' ? 0 : Math.sin(time * 60) * W.shake * .12);
      if (tick - G.hurtT < 150 || G.hp < G.max * .999) fx.bar(G.x, 3.5, G.z, 2.8, G.hp / G.max, G.broken ? RED : GREEN, .17);
    });

    // ---- coins on the ground, in the treasury and in the air
    const N = st.coins, mag = st.magnet || C.BAL.magnet; for (const c of cellU) cellN[c] = 0; cellU.length = 0; if (mode !== 'win' && gone < 1) for (let i = 0; i < N.hi; i++) {
      if (!N.on[i]) continue; const age = tick - N.born[i]; let x = N.x[i], z = N.z[i], y, til, s = (N.v[i] >= 10 ? 1.5 : N.v[i] > 1 ? 1.14 : 1) * (1 - gone);
      if (N.v[i] >= 10 && !N.fly[i] && age >= 12) { heap(x, z, N.v[i], i, 1 - gone); continue; }
      if (N.fly[i] === 2) { const h = Math.atan2(N.x[i] - st.treasury.x, N.z[i] - st.treasury.z); fx.coin(x, gy(x, z) + .42 + Math.abs(Math.sin(time * 7 + i)) * .1, z, h + Math.PI / 2 + Math.sin(time * 5 + i) * .25, Math.PI / 2, s * 1.1); continue; }
      if (N.fly[i] && age >= 12) { const d = Math.hypot(lx - x, lz - z); y = gy(x, z) + 1.7 * (1 - clamp(d / mag)) + .25; til = time * 12 + i; } else if (age < 26) { const k = clamp(age / 12); x = lerp(N.sx[i], x, k); z = lerp(N.sz[i], z, k); y = gy(x, z) + .09 + (k < 1 ? Math.sin(k * Math.PI) * (1.3 + (i % 5) * .2) : Math.abs(Math.sin((age - 12) / 14 * Math.PI)) * .28); til = k < 1 ? age * .8 + i : (26 - age) * .05; } else { const a = clamp((x + 26) / CK, 0, CN - 1) | 0, b = clamp((z + 26) / CK, 0, CN - 1) | 0, c = b * CN + a, h = cellN[c]; if (!h) { cellX[c] = x; cellZ[c] = z; cellU.push(c); } if (h < 200) cellN[c]++; if (h > 8) continue; const k = clamp((age - 26) / 8); x = lerp(x, cellX[c] + Math.sin(i * 5) * .03, k); z = lerp(z, cellZ[c] + Math.cos(i * 3) * .03, k); y = gy(x, z) + .1 + h * COIN_H * 1.12 * k; til = h ? 0 : (i % 5 - 2) * .05; s = 1.08; }
      fx.coin(x, y, z, i * 2.4, til, s * 1.05, (i % 3 ? 1 : .86) * (1 - .22 * night)); if ((i + (time * 2 | 0)) % 23 === 0 && age > 26) fx.spr(x, y + .25, z, .6, .6, TILE.spark, [1, .95, .7], .6 + .4 * Math.sin(time * 9 + i), 1);
    }
    if (st.treasury.built && gone < 1) { const t = st.treasury, m = Math.ceil(t.amount * (1 - gone)); for (let i = 0; i < m; i++) { const q = i % 4; fx.coin(t.x + (q & 1 ? .5 : -.5) + Math.sin(i * 3) * .02, .24 + (i >> 2) * COIN_H * 1.24, t.z + (q & 2 ? .5 : -.5) + Math.cos(i * 5) * .02, i, 0, 1.3, (i >> 2) % 2 ? .84 : 1); } }
    for (let i = fly.length - 1; i >= 0; i--) { const f = fly[i]; f.t += dt; if (f.t < 0) continue; const k = f.t / f.d; if (k >= 1) { if (f.to) fx.part({ x: f.to.x, y: .25, z: f.to.z, life: .2, s0: .5, s1: 1, tile: TILE.spark, c: GOLD, add: 1, a: .8 }); fly[i] = fly[fly.length - 1]; fly.pop(); continue; } const q = f.to || colm, e = k * k * (3 - 2 * k); fx.coin(lerp(f.x, q.x, e), lerp(f.y, q.y, e) + Math.sin(k * Math.PI) * f.h, lerp(f.z, q.z, e), f.s, k * 9, 1.05); }
    // ---- shots
    const S = st.shots; for (let i = 0; i < S.hi; i++) if (S.on[i]) { const p = clamp((tick - S.t0[i]) / S.len[i]); fx.arrow(S.kind[i], S.sx[i], (S.kind[i] === 1 || S.kind[i] === 2 ? S.sy[i] : S.sy[i] * (S.sy[i] < 2.3 ? MEN : 1) + gy(S.sx[i], S.sz[i])), S.sz[i], S.x[i], S.y[i] * MEN + gy(S.x[i], S.z[i]), S.z[i], p, lordShot[i]); }

    // ---- pads, arrow, chevrons
    for (const p of pads) p.update(dt, night, ending); const h = st.hint, hp = h.plot ? st.plots[C.PLOT_INDEX[h.plot]] : null, far = Math.hypot(h.x - lx, h.z - lz), showHint = mode === 'play' && !frame.clean; arrow.visible = showHint && !(hp && hp.inside);
    if (arrow.visible) { const b = Math.abs(Math.sin(time * 4)); const bi = h.kind === 'boss' && st.boss ? st.boss.i : h.kind === 'raiser' ? st.raiser : h.kind === 'ram' ? st.ram : -1, at = bi >= 0 && Math.hypot(E.x[bi] - h.x, E.z[bi] - h.z) < 1.5, hx = at ? E.x[bi] : h.x, hz = at ? E.z[bi] : h.z; arrow.position.set(hx - (h.kind === 'gate' ? 1 : 0), gy(hx, hz) + (at ? C.ENEMIES[E.kind[bi]].h * big1(E.kind[bi]) + 1.3 : 0) + (hp && (hp.kind === 'recruit' || hp.kind === 'knights') ? 2.7 : 1.5) + b * .55, hz); arrow.rotation.y = Math.PI / 4 + Math.sin(time * 2) * .5; arrow.scale.setScalar(1.12);
      if (far > 4.2) { const nv = navPoint(st, lx, lz, h.x, h.z), pts = [[lx, lz]]; if (Math.hypot(nv.x - h.x, nv.z - h.z) > .5) pts.push([nv.x, nv.z]); pts.push([h.x, h.z]); let acc = -2.1 - (time * 1.5 % 1) * .8 + .8, cnt = 0, total = 0; for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); let done = 0; for (let i = 1; i < pts.length; i++) { const [ax2, az2] = pts[i - 1], dx = pts[i][0] - ax2, dz = pts[i][1] - az2, l = Math.hypot(dx, dz) || 1; for (; acc < l && cnt < 26; acc += .8) { if (acc < 0) continue; const at = done + acc; if (at < 2 || at > total - 1.7) continue; const x = ax2 + dx / l * acc, z = az2 + dz / l * acc; fx.spr(x, gy(x, z) + .09, z, .62, .62, TILE.chevron, WHITE, .8 * clamp((at - 2) * 1.5) * clamp((total - 1.7 - at) * 1.5), 0, Math.atan2(-dx, -dz), 1); cnt++; } acc -= l; done += l; } } }

    // ---- fires, lamps, smoke
    flame += dt; const pulse = 1 + Math.sin(time * 11) * .06 + Math.sin(time * 7.3) * .05, dim = 1 - .8 * gone;
    if (night > .03) { const q = night * dim; for (const l of town.lamps) { fx.glow(l[0], l[1], l[2], 1.9, lampC, .8 * q * pulse); fx.pool(l[0], .02, l[2], 7, WARM, .42 * q); } for (const f of town.fires) { fx.pool(f[0], .02, f[2], f[3] * 2.3, WARM, .45 * q * pulse); fx.glow(f[0], f[1], f[2], f[3] * .85, lampC, .5 * q); } st.gates.forEach((G) => { if (G.built) fx.pool(G.x, .02, G.z, 6.5, WARM, .32 * q); }); st.towers.forEach((t) => { if (t.level) { fx.pool(t.x, .02, t.z, 6, WARM, .28 * q); if (t.level === 3) fx.glow(t.x, 4.6, t.z, 5, [.4, .85, 1], .5 * q); } }); fx.pool(Bk.x + 2.6, .02, Bk.z + 1.6, 6, WARM, .4 * q); if (st.townhall.built) fx.pool(C.TOWNHALL.x + 1.5, .02, C.TOWNHALL.z + 2.6, 8, WARM, .42 * q); }
    if (st.forge.built) { fx.glow(C.FORGE.x - .65, 1.5, C.FORGE.z + .45, 2.6 * pulse, [1, .5, .15], .55); fx.pool(C.FORGE.x - .4, .02, C.FORGE.z + 1.4, 6, [1, .5, .18], .28 + .3 * night); if (Math.random() < dt * 7) fx.sparks(C.FORGE.x - .65, 1.6, C.FORGE.z + .45, 1, [1, .6, .2], { pow: .8, up: 3.5, g: 1, life: 1, s: .2 }); }
    st.towers.forEach((t) => { if (t.level === 3 && Math.random() < dt * 5) fx.part({ x: t.x + (Math.random() - .5) * 2.4, y: 4.2, z: t.z + (Math.random() - .5) * 2.4, vy: 1, life: 1, s0: .4, s1: .1, c: [.5, .9, 1], add: 1 }); });
    smokeT += dt; if (smokeT > .3) { smokeT = 0; for (const s of town.smoke) fx.part({ x: s[0], y: s[1], z: s[2], vx: -.45, vy: 1.15, vz: .2, life: 3.4, s0: .5, s1: 2.3, tile: TILE.puff, c: night > .5 ? [.55, .62, .8] : [.93, .93, .96], a: .4, spin: .3 }); }
    for (const f of town.fires) if (f[4]) { for (let i = 0; i < 3; i++) { const q = (time * (1.5 + i * .3) + i * .37 + f[0]) % 1, s = (.95 - q * .55) * (1 - .55 * gone); fx.spr(f[0] + Math.sin(time * 5 + i * 2) * .08, f[1] + .05 + q * .55, f[2], s, s * 1.35, TILE.flame, i ? [1, .55, .14] : [1, .82, .34], .85 * (1 - q * q) * (1 - .85 * gone), .85); } fx.glow(f[0], f[1] + .2, f[2], 2.1 * pulse, lampC, .4 * dim); }
    // ---- the great tree
    treeFl = Math.max(0, treeFl - dt * 4); const hurt = 1 - st.tree.hp / st.tree.max, on = (mode === 'lose' ? Math.max(0, 1 - modeT * .8) : 1) * (hurt > .6 && Math.sin(time * 23) > .7 ? .4 : 1); const seen = 1 - tree.fade.value; bulbs.level(1, on * (.62 + .38 * lit) * seen); bulbs.level(0, mode === 'lose' ? Math.max(.05, 1 - modeT) : 1); bulbs.level(ROPE, (mode === 'lose' ? Math.max(.05, 1 - modeT) : 1) * (seen > .97 ? 1 : seen * .9)); { const w = mode === 'win' ? 0 : ss(.15, .95, hurt) * .85; tree.mat.color.setRGB(1 + (3.4 + 1.2 * gone) * w, 1 - (.3 + .3 * gone) * w, 1 - (.5 + .2 * gone) * w); } bulbs.u.uT.value = time; bulbs.u.uN.value = Math.max(night, lit * .75); bulbs.u.uS.value = ph / (2 * Math.tan(FOV * Math.PI / 360));
    tree.mat.emissive.setRGB(.16 * treeFl + .035 * lit * night, .02 * lit * night + .03 * treeFl, 0); if (gone) { tree.mat.emissive.r += .016 * gone; tree.mat.emissive.g += .006 * gone; } tree.starMat.emissiveIntensity = .22 + lit * 1.5; tree.star.rotation.y = Math.PI / 4 + Math.sin(time * .7) * .25; tree.group.rotation.z = Math.sin(time * 40) * .008 * treeFl; if (mode === 'lose') { const k = ss(.5, 2, modeT), f = clamp((modeT - .9) / .8); bulbs.level(1, 1); bulbs.u.uCut.value = modeT * 9.5; tree.group.rotation.set(-k * .092, 0, -k * .092); tree.star.position.set(f * 2.6, lerp(tree.top, .5, f * f), f * 1.6); tree.star.rotation.z = f * 2.6; if (f > 0 && f < 1) fx.part({ x: T.x + f * 2.6, y: tree.star.position.y, z: T.z + f * 1.6, life: .6, s0: .7, s1: .1, tile: TILE.spark, c: GOLD, add: 1 }); if (modeT > .5 && modeT < 1.6 && Math.random() < dt * 40) { const a = Math.random() * TAU, h = 1 + Math.random() * 7, q = (9 - h) * .3; fx.part({ x: T.x + Math.cos(a) * q, y: h, z: T.z + Math.sin(a) * q, g: 6, vy: .5, life: 1, s0: .9, s1: 1.4, tile: TILE.puff, c: [.93, .97, 1], a: .8 }); } } if (lit > .02) { const W = mode === 'win' ? 1.7 : 1; fx.glow(T.x, tree.top, T.z, 2.8 * lit * pulse * W, [1, .82, .4], .5 * lit * seen); fx.spr(T.x, tree.top, T.z, 4 * lit * W, 4 * lit * W, TILE.spark, [1, .9, .6], .6 * lit * seen, 1, time * .15); fx.glow(T.x, 4, T.z, 15, WARM, (.04 + .05 * night) * lit * seen); }
    fx.pool(T.x + 1, .02, T.z + 1, 17, WARM, Math.min(.2, .1 * lit + .15 * night) * on * dim);
    { const dx = T.x - lx, dz = T.z - lz, a = (dx + dz) * Q, s = Math.abs(dx - dz) * Q; const to = mode === 'play' && a > -.4 && a < 9.5 && s < 3.4 ? .78 : 0, v = tree.fade.value + (to - tree.fade.value) * Math.min(1, dt * 7); tree.setFade(!to && v < .02 ? 0 : v); }
    warm.intensity = (6 * lit + 11 * night) * on * dim; torch.position.set(lx + 1.6, ly + 6, lz + 1.6); torch.intensity = 40 * night * dim;

    // ---- basilisk
    if (dome) { dome.t += dt; const k = dome.t / .5, m = domeMesh(); if (k >= 1) { dome = null; m.visible = false; } else { const g = 1 - (1 - Math.min(1, k * 3.2)) ** 3; m.visible = true; m.position.set(dome.x, gy(dome.x, dome.z), dome.z); m.scale.setScalar(dome.r * (.35 + .65 * g)); m.material.opacity = .45 * (1 - ss(.55, 1, k)); } } else if (domeM) domeM.visible = false;
    const Ba = st.basilisk; if (nest && !(Ba.on || basOut > 0)) nesting(dt, Ba); if (basil && nest && (Ba.on || basOut > 0)) {
      if (Ba.on && Ba.t < 8 && home >= 0) { home = -1; basil.userData.in = 0; } basil.visible = true; basT += dt;
      if (Ba.on) {
        if (!fl) fl = flightOf(Ba, lx, lz); basOut = 0; const f2 = fl, tk = Ba.t + al - 1, sd = lerp(f2.from, f2.to, clamp(tk / Ba.len)); wayAt(f2.r, sd - .7, wa); wayAt(f2.r, sd + .7, wb); const l = Math.hypot(wb.x - wa.x, wb.z - wa.z) || 1, dx = (wb.x - wa.x) / l, dz = (wb.z - wa.z) / l; wayAt(f2.r, sd, wa);
        // the body flies on the far side of the road and turns its jaws to the road and to us: nothing hides the fire; it never leaves the picture that it shares with the lord; then only the jet reaches further
        const aw = (3.4 + 3.6 * nestS) * Q; let X = wa.x - dx * 2.6 * nestS - aw, Z = wa.z - dz * 2.6 * nestS - aw; const side = (X - Z) * Q, mine = (lx - lz) * Q, off = clamp(side, mine - f2.reach, mine + f2.reach) - side; X += off * Q; Z -= off * Q; basPos.x = X; basPos.z = Z; basPos.y = FLY() + 7.5 * (1 - ss(0, 13, tk));
        let tx = wa.x + dx * 1.4, tz = wa.z + dz * 1.4;
        if ((aimT -= dt) <= 0) { aimT = .15; let best = 1; aimX = aimZ = 0; const near = []; for (let i = 0; i < E.hi; i++) if (E.on[i] && (E.x[i] - tx) ** 2 + (E.z[i] - tz) ** 2 < 16) near.push(i); for (const i of near) { let n = 0, sx = 0, sz = 0; for (const j of near) if ((E.x[i] - E.x[j]) ** 2 + (E.z[i] - E.z[j]) ** 2 < 2.6) { n++; sx += E.x[j]; sz += E.z[j]; } if (n > best) { best = n; aimX = sx / n - tx; aimZ = sz / n - tz; } } }
        { const k = Math.min(1, dt * 6); aimx += (aimX - aimx) * k; aimz += (aimZ - aimz) * k; tx += aimx; tz += aimz; } const sf = (tx - tz) * Q, of = clamp(sf, mine - f2.see, mine + f2.see) - sf; tx += of * Q; tz -= of * Q; const q = Math.hypot(tx - X, tz - Z) || 1; basPos.fx = (tx - X) / q; basPos.fz = (tz - Z) / q; basPos.tx = tx; basPos.tz = tz;
      } else { fl = null; basOut += dt; const v = 7.5 + basOut * 7; basPos.x += basPos.fx * v * dt; basPos.z += basPos.fz * v * dt; basPos.y += dt * (2 + basOut * 6); if (basOut > 2.4) { basOut = 0; home = 0; } }
      const by = gy(basPos.x, basPos.z), yaw = Math.atan2(basPos.fx, basPos.fz); if (!basil.userData.in) { basil.userData.in = 1; basil.rotation.y = yaw; basil.position.set(basPos.x, basPos.y + by, basPos.z); } basil.position.lerp(foc.set(basPos.x, basPos.y + by, basPos.z), Math.min(1, dt * 12)); basil.rotation.y = turn(basil.rotation.y, yaw, Math.min(1, dt * 7)); basil.updateMatrixWorld(true); basil.update(dt, { speed: 8, attack: Ba.on ? .4 : 0, flap: 1.3, glide: Ba.on ? .25 : 0 });
      if (Ba.on && Ba.t > 6) breath(foc.setFromMatrixPosition(basil.mouth.matrixWorld), dt);
      if (nest === 4) legend(dt, basil.position);
    } else fl = null;
    embers(dt);

    // ---- midnight
    if (st.phase !== 'play' && mode === 'win') { const r = st.ring; if (r < 70) { fx.spr(T.x, .3, T.z, r * 2, r * 2, TILE.shock, [1, .85, .5], .2 * clamp(1.4 - r / 60), 1, 0, 1); fx.spr(T.x, .3, T.z, r * 2.1, r * 2.1, TILE.ring, [1, .82, .42], .6 * clamp(1.4 - r / 60), 1, 0, 1); }
      // four or five large ones are alive at any moment, each in its own part of the sky
      fwT -= dt; if (fwT <= 0 && modeT > (fall ? .9 : .08)) { fwT = fwN < 3 ? .13 : low ? .5 : .36; const i = fwN++, side = [-4.6, 4.4, -.4, 6.2, -6.4, 2][i % 6] + Math.random() - .5, back = -7 - (i * 3 % 4), up = [9.5, 8.5, 12, 6, 6.5, 11][i % 6] + Math.random(); fx.firework(T.x + (back + side) * Q, up, T.z + (back - side) * Q, fwGold ? GOLD : [[1, .12, .16], [1, .72, .1], [.12, .85, .35], [.2, .5, 1], [.85, .22, 1]][i % 5], (1.05 + (i % 3) * .14) * cur.w / 18.5); }
      if (modeT < 6) for (let i = low ? 1 : 0; i < 3; i++) if (Math.random() < dt * 34) fx.part({ x: cur.x + (Math.random() - .5) * 16, y: 11 + Math.random() * 3, z: cur.z + (Math.random() - .5) * 16, vx: Math.random() - .5, vy: -1.6, vz: Math.random() - .5, g: .5, life: 3.4, s0: .26, s1: .2, tile: TILE.solid, c: i ? [1, .8, .28] : bulbC[(Math.random() * 4) | 0], spin: 8 * (Math.random() - .5) }); }

    // ---- camera
    { // looks ahead: where he rides, and when he stands, where the fight is
      let ax = L.vx / C.BAL.lordSpeed * 1.8, az = L.vz / C.BAL.lordSpeed * 1.8; if (sp < 1 && thr.n > 2) { const d = Math.hypot(thr.x, thr.z) || 1; ax = thr.x / d * 1.4; az = thr.z / d * 1.4; } const k = Math.min(1, dt * 1.7); cur.ax += (ax - cur.ax) * k; cur.az += (az - cur.az) * k; }
    let gx = lx + .5 + cur.ax, gz = lz + .5 + cur.az, gw = camW(st); const kc = Math.min(1, dt * 5.5);
    if (Ba.on && basil && fl) { // both in the picture with a margin of 12% at the sides, clear of the clock above
      const wide = aspect < .62 ? 1 : 1.68 * aspect, tall = aspect < .62 ? 1 / aspect : 1.68, al1 = (lx - lz) * Q, bl = (basPos.x - basPos.z) * Q, u1 = (lx + lz) * Q, u2 = (basPos.x + basPos.z) * Q, v1 = -u1 * SAY, v2 = -u2 * SAY + FLY() * CAY;
      const fa = (basPos.tx - basPos.tz) * Q, a0 = Math.min(al1 - LORD_R, bl - basR(), fa - FIRE_R), a1 = Math.max(al1 + LORD_R, bl + basR(), fa + FIRE_R), b0 = Math.min(v1 - 1, v2 - 2 - 3 * nestS), b1 = Math.max(v1 + 6, v2 + 1.2 + 1.8 * nestS); gw = clamp(Math.max((a1 - a0) / .76 / wide, (b1 - b0) / .64 / tall), gw, BAS_W);
      const h = gw * wide * .38 - LORD_R, am = clamp((a0 + a1) / 2, al1 - h, al1 + h), um = -((b0 + b1) / 2 - .03 * gw * tall) / SAY; gx = (um + am) * Q; gz = (um - am) * Q; const q = Math.min(1, dt * 9), q2 = Math.min(1, dt * 6); cur.x += (gx - cur.x) * q; cur.z += (gz - cur.z) * q; cur.w += (gw - cur.w) * q2;
    } else if (Ba.next > 0 && Ba.next < .5 && mode === 'play') { gw = 13 + 7 * nestS; cur.w += (gw - cur.w) * Math.min(1, dt * 4); }
    // the king of the evening is shown when he comes
    if (show && mode === 'play') { if (!show.t) lowerFirs(E.x[show.i], E.z[show.i]); show.t += dt; const k = ss(0, .55, show.t) * (1 - ss(SHOW1, SHOW1 + .6, show.t)), i = show.i; if (show.t > SHOW1 + .6 || !E.on[i]) { show = null; raiseFirs(); } else { fadeFirs(k); gx = lerp(gx, E.x[i] - 1.95 * big1(E.kind[i]), k); gz = lerp(gz, E.z[i] - 1.95 * big1(E.kind[i]), k); gw = lerp(gw, 10.5 * Math.max(.62, big1(E.kind[i])), k); cur.w += (gw - cur.w) * Math.min(1, dt * 5); const q = Math.min(1, dt * 9); cur.x += (gx - cur.x) * q; cur.z += (gz - cur.z) * q; } }
    if (mode === 'win') { const k = ss(0, 2.4, modeT); const far = 1 - ss(1.3, 2.7, modeT), c = .6 + 3 * far; gx = lerp(gx, T.x + c, Math.max(k, far * ss(0, .5, modeT))); gz = lerp(gz, T.z + c, Math.max(k, far * ss(0, .5, modeT))); gw = lerp(18.5, 26, far); cur.w += (gw - cur.w) * Math.min(1, dt * 3.5);   // first both gates: the light breaks the last column there
      if (fall) { const q = 1 - ss(1.15, 1.9, modeT), e = Math.min(1, dt * 10); gx = lerp(gx, fall.x, q); gz = lerp(gz, fall.z, q); gw = lerp(gw, 18, q); cur.x += (gx - cur.x) * e; cur.z += (gz - cur.z) * e; cur.w += (gw - cur.w) * Math.min(1, dt * 5); } } if (mode === 'lose') { const k = ss(0, 1.4, modeT); gx = lerp(gx, T.x + 1, k); gz = lerp(gz, T.z + 1, k); gw = lerp(gw, 15, k); }
    shake = Math.max(0, shake - dt * .9);
    if (mode === 'intro') { const k = ss(0, INTRO, modeT); if (modeT >= INTRO) { mode = 'play'; modeT = 0; } cur.x = lerp(17, gx, k); cur.z = lerp(-1, gz, k) + Math.sin(k * Math.PI) * -2; cur.w = lerp(27, gw, k); } else { cur.x += (gx - cur.x) * kc; cur.z += (gz - cur.z) * kc; cur.w += (gw - cur.w) * Math.min(1, dt * 1.6); }
    camera(cur.x, cur.z, cur.w); fx.center(cur.x, 0, cur.z); fx.end(dt, cam, night, bulbs.u.uS.value); if (!noDraw) R.render(scene, cam);
  }
  /** a mark over the head of the one who must fall first */
  const mark = (x, y, z, c) => { const b = Math.abs(Math.sin(time * 4)) * .3; fx.over(x, y + .55 + b, z, 1.25, 1.25, TILE.chevron, [.08, .04, .12], .75, 0, Math.PI); fx.over(x, y + .55 + b, z, .95, .95, TILE.chevron, c, 1, 0, Math.PI); };
  const FLY = () => 1.9 + 2.8 * nestS;
  function legend(dt, p) { fx.glow(p.x, p.y, p.z, 9, GOLD, .22); if (Math.random() < dt * 26) fx.part({ x: p.x + (Math.random() - .5) * 5, y: p.y + (Math.random() - .5) * 2, z: p.z + (Math.random() - .5) * 5, vy: -.8, g: .6, life: 1.1, s0: .5, s1: .1, tile: TILE.spark, c: GOLD, add: 1 }); }
  /** he sits on his rock, rises just before a flight and comes down after it */
  function nesting(dt, Ba) {
    const up = Ba.next > 0 && Ba.next < .8; home = up ? Math.max(-1, (home > 1 ? 1 : home) - dt * 1.6) : Math.min(1, Math.max(0, home) + dt * .75); const k = ss(0, 1, Math.max(0, home)), y = nestY();
    basil.visible = mode !== 'lose' || modeT < 1.2; basil.userData.in = 1; basil.position.set(NEST.x - 5 * (1 - k), y + 9 * (1 - k), NEST.z - 5 * (1 - k)); basil.rotation.y = turn(basil.rotation.y, .95 + Math.sin(time * .35) * .22, Math.min(1, dt * 3)); basil.updateMatrixWorld(true); basil.update(dt, { perch: k, flap: k > .97 ? .22 : 1.5, glide: k > .97 ? .8 : 0 });
    if (nest === 4) { fx.pool(NEST.x + 1, .1, NEST.z + 1, 8, GOLD, .22 + .3 * night); if (Math.random() < dt * 5) fx.part({ x: NEST.x + (Math.random() - .5) * 4, y: y + Math.random() * 2, z: NEST.z + (Math.random() - .5) * 4, vy: 1, life: 1.4, s0: .4, s1: .1, tile: TILE.spark, c: GOLD, add: 1 }); } else if (night > .2) fx.pool(NEST.x + 1, .1, NEST.z + 1, 4 + 2 * nestS, [.15, .75, .5], .35 * night);
  }
  let domeM = null; const domeMesh = () => { if (domeM) return domeM; const g = new THREE.SphereGeometry(1, 28, 10, 0, TAU, 0, Math.PI / 2), p = g.attributes.position, c = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) { const k = .02 + .14 * (1 - p.getY(i)) ** 2.5; c.set([k * .85, k * .95, k * 1.1], i * 3); } g.setAttribute('color', new THREE.BufferAttribute(c, 3)); domeM = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false })); domeM.renderOrder = 4; scene.add(domeM); return domeM; };
  const pv = new THREE.Vector3(), page = (x, y, z) => { pv.set(x, y, z).project(cam); const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight; return { x: (pv.x + 1) / 2 * w, y: (1 - pv.y) / 2 * h, w, h }; };
  const INTRO = 2.9, SLOW = .25, SHOW1 = 1.75;
  const clockShare = (t) => { const w = t >= C.BATTLE_END ? 6 : C.WAVE_START.filter((x) => x <= t).length - 1; if (w >= 6) return 1; const a = C.WAVE_START[w], b = C.WAVE_START[w + 1] ?? C.BATTLE_END; return (w + (t - a) / (b - a)) / 6; };

  setTier(safe ? 3 : low ? 2 : 0); onProgress(.97);
  addEventListener('resize', resize);
  return {
    newBattle, events, frame, portrait, setTier, resize, dispose() { removeEventListener('resize', resize); try { R.dispose(); } catch { /* the context is gone */ } }, renderer: R, scene, cam, lib, fx, cur,
    get tier() { return tier; }, get inIntro() { return mode === 'intro'; },
    mode(m) { mode = m; modeT = 0; }, skipIntro() { if (mode === 'intro') modeT = Math.max(modeT, INTRO - .5); },
    /** speed of the battle: slow while the camera shows the king of the evening; a touch cuts the shot short */
    get pace() { return show && mode === 'play' && show.t < SHOW1 ? SLOW : 1; }, skipShow() { if (show) show.t = Math.max(show.t, SHOW1); },
    clean(v) { frame.clean = v; }, noDraw(v) { noDraw = v; },
    /** the king of the evening for the HUD: {kind, hp 0..1, x, y in px, seen} or null */
    boss() { if (!big || !sim || mode !== 'play') return null; const E = sim.state.enemies, i = big.i; if (!E.on[i]) return null; const p = page(E.x[i], 3 * bigName(big.kind), E.z[i]); const B = sim.state.boss; return { kind: big.kind, bar: B === undefined || !!B && (B.near || B.hit), hp: E.hp[i] / E.max[i], ...p, seen: p.x > 0 && p.x < p.w && p.y > 0 && p.y < p.h }; },
    /** a place in the world -> pixels of the page */
    at(x, y, z) { return page(x, gy(x, z) + y, z); },
    /** one frame from another place (tests) */
    peek(x, z, w = 13.5) { camera(x, z, w); R.render(scene, cam); },
    /** compile everything before the first battle, so that nothing stutters later */
    warm() { for (const k of ['morak']) if (!heroes[k].length) heroes[k].push(lib.hero(k, look)); heroes.morak.forEach((h) => { h.visible = true; scene.add(h); }); try { camera(0, 0, 13.5); R.compile(scene, cam); } catch (e) { console.warn(e); } heroes.morak.forEach((h) => { h.visible = false; }); },
    settle(n = 40) { for (let i = 0; i < n; i++) { cur.x += (sim.state.lord.x + .5 - cur.x) * .3; cur.z += (sim.state.lord.z + .5 - cur.z) * .3; } },
    jump() { const st = sim.state, E = st.enemies; cur.x = st.lord.x + .5; cur.z = st.lord.z + .5; cur.w = camW(st); big = null; for (let i = 0; i < E.hi; i++) if (E.on[i] && E.kind[i] >= 5) big = { i, kind: KIND[E.kind[i]] }; colm.n = sim.state.purse; lit = sim.state.tree.lit ? 1 : 0; sync(true); },
  };
}
