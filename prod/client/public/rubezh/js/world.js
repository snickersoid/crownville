// «Рубеж»: the static world: snow ground, roads, cliffs, forest, the great tree, houses and New Year decor.
import * as THREE from 'three';
import * as C from './config.js';
import { winterise } from './models.js';

const TAU = Math.PI * 2, clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v), lerp = (a, b, t) => a + (b - a) * t;
const ss = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const rng = (s) => () => (s = (Math.imul(s, 48271) >>> 0) % 2147483647) / 2147483647;

// roads drawn a little longer than they are walked, so that no end is ever seen
const FAR = { E: [66, -10.5], S: [-10.5, 66], SE: [62, 62] };
const ROADS = C.ROADS.map((r) => ({ ...r, pts: FAR[r.id] ? [FAR[r.id], ...r.pts] : r.pts })), OUT = ROADS.slice(0, 3);
export const roadDist = (x, z) => Math.min(...OUT.map((r) => C.polyDist(r.pts, x, z)));
function road(x, z) {
  let m = 0;
  for (const r of ROADS) { const h = r.width * .5, d = C.polyDist(r.pts, x, z); if (d < h + .9) m = Math.max(m, 1 - ss(h * .5, h + .9, d)); }
  return m;
}
/** Drawn height: groundHeight where people walk, hills outside. */
export function landY(x, z) {
  let y = C.groundHeight(x, z);
  const a = Math.max(0, -16.8 - x), b = Math.max(0, -16.8 - z), c = Math.max(0, x - 34), d = Math.max(0, z - 34);
  if (a + b > 0) y += Math.min(7, (a + b) * .6) * ss(3.5, 9, OUT.length ? roadDist(x, z) : 99);
  if (c + d > 0) y += Math.min(5, (c + d) * .3) * ss(4.5, 13, roadDist(x, z));
  return y;
}

// ---------- ground ----------
function noiseTex() { // tileable: rg = slope of soft drifts, b = grain, a = blobs
  const n = 256, r = rng(77), oct = (f) => { const g = Float32Array.from({ length: f * f }, r); return (x, y) => { x *= f / n; y *= f / n; const i = Math.floor(x), j = Math.floor(y); let u = x - i, v = y - j; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); const q = (a, b) => g[((b % f + f) % f) * f + ((a % f + f) % f)]; return lerp(lerp(q(i, j), q(i + 1, j), u), lerp(q(i, j + 1), q(i + 1, j + 1), u), v); }; };
  const o4 = oct(5), o8 = oct(11), o16 = oct(23), o32 = oct(47), o64 = oct(97), h = (x, y) => o4(x, y) * .5 + o8(x, y) * .27 + o16(x, y) * .14 + o32(x, y) * .09, d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = (y * n + x) * 4, sx = h(x + 2, y) - h(x - 2, y), sy = h(x, y + 2) - h(x, y - 2); d[i] = clamp(128 + sx * 900, 0, 255); d[i + 1] = clamp(128 + sy * 900, 0, 255); d[i + 2] = clamp((o64(x, y) * .55 + o32(x, y) * .45) * 255, 0, 255); d[i + 3] = clamp((h(x, y) - .2) * 1.65 * 255, 0, 255); }
  const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
}
const M0 = -28, M1 = 60;
function maskTex(spots) { // r = road, g = village, b = contact shadow, a = trench
  const n = 640, d = new Uint8Array(n * n * 4), k = (M1 - M0) / n;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = M0 + (i + .5) * k, z = M0 + (j + .5) * k, q = (j * n + i) * 4; d[q] = road(x, z) * 255;
    const e = Math.max(x, z), w = Math.max(-x, -z); d[q + 1] = 255 * (1 - ss(11.2, 13.4, e)) * (1 - ss(12, 16, w)); d[q + 3] = C.trenchMask(x, z) * 255;
  }
  for (const [x, z, r, a = .5, sq = 0] of spots) { const i0 = Math.max(0, Math.floor((x - r - M0) / k)), i1 = Math.min(n - 1, Math.ceil((x + r - M0) / k)), j0 = Math.max(0, Math.floor((z - r - M0) / k)), j1 = Math.min(n - 1, Math.ceil((z + r - M0) / k)); for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const dx = Math.abs(M0 + (i + .5) * k - x) / r, dz = Math.abs(M0 + (j + .5) * k - z) / r, t = sq ? Math.max(dx, dz) : Math.hypot(dx, dz), v = (1 - ss(.55, 1, t)) * a * 255, q = (j * n + i) * 4 + 2; if (v > d[q]) d[q] = v; } }
  const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}
function lines() { // fine where the trenches are, coarse elsewhere
  const a = [], to = (e, s) => { let v = a.length ? a[a.length - 1] : -56; while (v < e - 1e-6) { v = Math.min(e, v + s); a.push(v); } };
  a.push(-56); to(-26, 3); to(-17, 1); to(-9, 1); to(1, .5); to(13, 1.5); to(38, .5); to(48, 1.5); to(74, 3.5); return a;
}
export function buildGround(spots) {
  const L = lines(), n = L.length, p = [], ix = []; for (const z of L) for (const x of L) p.push(x, landY(x, z), z);
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { if (Math.abs(L[i] - L[j]) > 66) continue; const a = j * n + i; ix.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); g.computeVertexNormals();
  const u = { uNo: { value: noiseTex() }, uMa: { value: maskTex(spots) }, uVil: { value: .55 }, uNight: { value: 0 } }, m = new THREE.MeshLambertMaterial({ color: 0xffffff });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW,vWN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=position; vWN=normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uNo,uMa; uniform float uVil,uNight; varying vec3 vW,vWN;')
      .replace('#include <color_fragment>', `
      vec4 n1=texture2D(uNo,vW.xz*.052), n2=texture2D(uNo,vW.zx*.21+.37), n3=texture2D(uNo,vW.xz*.83), mk=texture2D(uMa,(vW.xz-(${M0.toFixed(1)}))/${(M1 - M0).toFixed(1)});
      float ny=normalize(vWN).y, ed=(n2.a-.5)*.75+(n3.b-.5)*.22+(n1.a-.5)*.95;
      float rd=smoothstep(.24,.72,mk.r+ed*.66), hal=smoothstep(.0,.42,mk.r+ed*.6)*(1.-rd);
      float vl=smoothstep(.36,.64,mk.g*(.7+uVil*.35)+(n2.a-.5)*.34+(n1.a-.5)*.42);
      vec3 snow=mix(vec3(.74,.81,.92),vec3(.93,.95,.985),smoothstep(.25,.75,n1.a*.6+n2.a*.4)); snow*=.95+.08*n3.b;
      vec3 dirt=mix(vec3(.24,.145,.095),vec3(.335,.212,.143),n2.a*.55+n3.b*.6), earth=mix(vec3(.31,.195,.13),vec3(.38,.25,.172),n2.a*.6+n3.b*.5);
      dirt=mix(dirt,vec3(.62,.62,.68),smoothstep(.72,.88,n1.a*.35+n2.a*.4+n3.b*.35)*.22); earth=mix(earth,vec3(.66,.66,.72),smoothstep(.7,.9,n2.a*.6+n3.b*.4)*.1);
      vec3 col=mix(snow,snow*vec3(.80,.74,.70),hal*.75); col=mix(col,earth,vl*.92); col=mix(col,dirt,rd*.96);
      float rk=1.-smoothstep(.74,.9,ny+(n3.b-.5)*.12); vec3 rock=mix(vec3(.13,.15,.19),vec3(.27,.30,.36),n2.b*.6+n3.a*.4)*(.72+.5*smoothstep(.2,.8,texture2D(uNo,vec2((vW.x+vW.z)*.02,vW.y*.13)).a)); rock=mix(rock,vec3(.55,.72,.86),smoothstep(.55,.8,n2.a)*.5);
      col=mix(col,rock,rk); col*=1.-mk.b*.62; diffuseColor.rgb=col;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      { float sn=1.-max(rd,vl*.8); vec2 gr=(n1.rg-.5)*(.95*sn+.15)+(n2.rg-.5)*(.42*sn+.34)+(n3.rg-.5)*(.16+.22*(1.-sn)); normal=normalize(normal-(viewMatrix*vec4(gr.x,0.,gr.y,0.)).xyz); }`)
      .replace('#include <opaque_fragment>', '{ float sp=step(.986,n3.b)*(1.-rd)*(1.-vl)*(1.-rk); outgoingLight*=1.+sp*.6; }\n#include <opaque_fragment>');
  };
  const me = new THREE.Mesh(g, m); me.receiveShadow = true; me.frustumCulled = false; me.name = 'ground'; return { mesh: me, u };
}

// ---------- instancing helper: one mesh per cell, so that the far ones are not drawn ----------
export function scatter(group, src, items, cell = 22, shadow = true) { // items: {x,y,z,ry,sx,sy,sz}
  const by = new Map(); for (const it of items) { const k = Math.floor(it.x / cell) + ':' + Math.floor(it.z / cell); (by.get(k) || by.set(k, []).get(k)).push(it); }
  const o = new THREE.Object3D(); o.rotation.order = 'YXZ';
  for (const l of by.values()) { const m = new THREE.InstancedMesh(src.geometry, src.material, l.length); l.forEach((it, i) => { o.position.set(it.x, it.y, it.z); o.rotation.set(it.rx || 0, it.ry || 0, 0); o.scale.set(it.sx, it.sy ?? it.sx, it.sz ?? it.sx); o.updateMatrix(); m.setMatrixAt(i, o.matrix); if (it.c) m.setColorAt(i, new THREE.Color(it.c, it.c, it.c * 1.03)); }); m.castShadow = shadow; m.receiveShadow = true; m.computeBoundingSphere(); group.add(m); }
}

// ---------- pine: five toothed skirts, snow on the shoulders, one of three shapes; height 1 ----------
function pineGeometry(seed, tiers = 5) {
  const r = rng(seed), p = [], n = [], c = [], ix = [], N = 11, K = (h) => new THREE.Color(h), D = K(0x123a2a), G = K(0x2f7a4c), S = K(0xe9f1fb), T = K(0x4a3222), v = (x, y, z, nx, ny, nz, q) => { p.push(x, y, z); n.push(nx, ny, nz); c.push(q.r, q.g, q.b); return p.length / 3 - 1; };
  for (let i = 0; i < 6; i++) { const a = i / 6 * TAU, b = (i + 1) / 6 * TAU, k = .036, q = v(Math.cos(a) * k, 0, Math.sin(a) * k, Math.cos(a), 0, Math.sin(a), T), w = v(Math.cos(b) * k, 0, Math.sin(b) * k, Math.cos(b), 0, Math.sin(b), T), e = v(Math.cos(a) * k * .8, .2, Math.sin(a) * k * .8, Math.cos(a), 0, Math.sin(a), T), f = v(Math.cos(b) * k * .8, .2, Math.sin(b) * k * .8, Math.cos(b), 0, Math.sin(b), T); ix.push(q, e, w, w, e, f); }
  for (let t = 0; t < tiers; t++) {
    const k = t / (tiers - 1), y0 = lerp(.13, .7, k), y1 = y0 + lerp(.32, .3, k), R = lerp(.265, .1, k ** .9), tw = r() * TAU, ox = (r() - .5) * .02, oz = (r() - .5) * .02, top = [], mid = [], rim = [];
    const M = N * 2; for (let i = 0; i <= M; i++) { const j = i % M, a = j / M * TAU + tw, tooth = j % 2, q = R * (tooth ? 1 + ((j * 7 + t * 3) % 5) * .035 : .74), m = R * .56, ca = Math.cos(a), sa = Math.sin(a), sn = ((j * 13 + t * 5 + seed) % 7) / 7, white = S.clone().lerp(G, sn < .5 ? .22 : .6);
      top.push(v(ox * .4 + ca * R * .06, y1, oz * .4 + sa * R * .06, ca * .45, .9, sa * .45, S)); mid.push(v(ox + ca * m, lerp(y0, y1, .4), oz + sa * m, ca * .6, .8, sa * .6, white)); rim.push(v(ox + ca * q, y0 - (tooth ? .035 : 0), oz + sa * q, ca * .72, .62, sa * .72, tooth ? (sn < .32 ? S.clone().lerp(G, .35) : G) : D)); }
    const u = v(ox, y0 + .05, oz, 0, -1, 0, D); for (let i = 0; i < M; i++) { ix.push(top[i], mid[i + 1], mid[i], top[i], top[i + 1], mid[i + 1], mid[i], mid[i + 1], rim[i], mid[i + 1], rim[i + 1], rim[i]); if (t < 1) ix.push(u, rim[i], rim[i + 1]); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); g.setIndex(ix); return g;
}

// ---------- cliffs, rocks, forest ----------
export function buildNature(lib, low) {
  const g = new THREE.Group(), r = rng(4242), rock = lib.get('rock'), crag = lib.get('crag'), pm = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), pines = [11, 29, 53].map((s) => ({ geometry: pineGeometry(s, s === 29 ? 6 : 5), material: pm })), dead = lib.get('deadtree'), R = [], K = [], P = [], D = [];
  const y = (x, z) => landY(x, z);
  // three rows of cliffs along the north and the west
  const wall = (t, row, side) => {
    const off = [20.4, 27.5, 37][row] + (r() - .5) * 2.2, w = [3.1, 4.3, 5.6][row] * (.85 + r() * .35), h = [5.6, 10.5, 16][row] * (.72 + r() * .55), x = side ? -off : t, z = side ? t : -off;
    if (roadDist(x, z) < 7) return; R.push({ x, z, y: Math.min(y(x, z), row * 2) - h * .16, ry: r() * TAU, sx: w, sy: h, sz: w * (.85 + r() * .3), c: .82 + r() * .3 });
  };
  for (let row = 0; row < 3; row++) { const st = [4.3, 6, 8][row]; for (let t = -40; t < 27 + row * 5; t += st * (.85 + r() * .3)) { if (t > -19 || row > 0) { wall(t, row, 0); wall(t + r() * 2, row, 1); } } }
  for (const [x, z, s, h] of [[-18.6, -18.6, 4.2, 9], [-17.6, -12.5, 1.7, 2.6], [-17.2, 5.2, 1.5, 2.2], [-12, -17.6, 1.6, 2.8], [8.5, -17.9, 1.7, 2.4], [20, -17, 1.6, 2.1], [-17.3, 17, 1.8, 2.4], [28, -18.5, 2.4, 3.4], [-19, 27, 2.6, 3.6]]) R.push({ x, z, y: y(x, z) - h * .12, ry: r() * TAU, sx: s, sy: h, sz: s, c: .95 });
  for (const [x, z, s, h] of [[-23, -9, 5, 5], [-9, -24, 5, 5.5], [14, -25, 5, 5], [-24, 14, 5, 5]]) K.push({ x, z, y: y(x, z) - .4, ry: r() * TAU, sx: s, sy: h, sz: s });
  // stones along the trenches and here and there
  for (const T of C.TRENCHES) { const pts = C.ROADS.find((q) => q.id === T.road).pts; for (let a = T.from; a < T.to; a += 4.2 + r() * 2.6) for (const s of [-1, 1]) { if (r() < .22) continue; let c = 0; for (let v = -14; v < 6; v += .25) { const d = T.axis === 'x' ? C.polyDist(pts, a, v) : C.polyDist(pts, v, a); if (Math.abs(d - T.half - T.side) < .2 && (s < 0 ? v < -4.5 : v > -4.5)) { c = v; break; } } if (!c) continue; const x = T.axis === 'x' ? a : c + s * .3, z = T.axis === 'x' ? c + s * .3 : a, k = .6 + r() * .4; R.push({ x, z, y: y(x, z) - k * .4, ry: r() * TAU, sx: k * 1.15, sy: k * (.85 + r() * .3), sz: k, c: .95 }); } }
  const free = (x, z, m) => roadDist(x, z) > m && C.HEDGEHOGS.every((h) => Math.hypot(h[0] - x, h[1] - z) > 2.6) && !(x < 15.5 && z < 15.5);
  for (let i = 0; i < 13; i++) { const x = -14 + r() * 48, z = -15 + r() * 49; if (!free(x, z, 3.7)) continue; const k = .75 + r() * .5; for (let q = 0; q < 2; q++) { const e = k * (1 - q * .28), X = x + (q ? (r() - .5) * k * 2.4 : 0), Z = z + (q ? (r() - .5) * k * 2.4 : 0); R.push({ x: X, z: Z, y: y(X, Z) - e * .45, rx: (r() - .5) * .3, ry: r() * TAU, sx: e, sy: e * (.75 + r() * .3), sz: e * (.7 + r() * .5), c: .9 }); } }
  // forest: thick around the field, single trees inside
  const pn = (x, z, h) => P.push({ x, z, y: y(x, z) - .12, ry: r() * TAU, rx: (r() - .5) * .05, sx: h * (.98 + r() * .3), sy: h, c: .8 + r() * .35 });
  for (const [x, z, h] of [[17, -14.6, 6.2], [15.6, -16, 5], [25.5, 12.6, 5.6], [26.8, 13.6, 4.2], [12.6, 26.2, 5.4], [-12.8, 16.2, 5.8], [-14.6, 15, 4.4], [-13, 29.5, 5], [30.6, -12.6, 5.2], [33.5, 18.5, 6], [18.5, 33, 6.2], [21, 5.8, 3.2], [-15.2, 8.6, 5.2], [-16, 10.4, 6.2], [-15.8, -8, 5.6], [-7.4, -15.8, 5.6], [1.6, -16.2, 6], [5, -15.4, 4.6], [-15.6, .4, 4.8], [10.5, -16.4, 5.4]]) pn(x, z, h);
  const want = low ? 260 : 430, put = []; for (let i = 0; i < 9000 && put.length < want; i++) {
    const x = -46 + r() * 112, z = -46 + r() * 112; if (Math.abs(x - z) > 58 || x + z > 104) continue; const inX = x > -17 && x < 33 && z > -17 && z < 33, rd = roadDist(x, z); if (inX || rd < 4.6) continue; if ((x < -17 || z < -17) && r() < .45) continue;
    if (put.some((q) => (q[0] - x) ** 2 + (q[1] - z) ** 2 < (rd < 9 ? 3 : 4.4))) continue; put.push([x, z]); pn(x, z, 4.8 + r() * 3.4);
  }
  for (const [x, z, h] of [[30.5, 9.5, 3], [-9, 33, 3.4], [34, -11, 3.6]]) if (h) D.push({ x, z, y: y(x, z) - .05, ry: r() * TAU, sx: h });
  scatter(g, rock, R, 26); scatter(g, crag, K, 60); { const n0 = g.children.length; pines.forEach((s, k) => scatter(g, s, P.filter((_, i) => i % 3 === k), 24, true)); g.userData.pines = g.children.slice(n0); } scatter(g, lib.get('hedgehog'), C.HEDGEHOGS.map(([x, z, al], i) => ({ x, z, y: y(x, z) - .04, ry: (al ? 0 : Math.PI / 2) + ((i * 7) % 5 - 2) * .05, sx: 1.05 })), 26); scatter(g, dead, D, 80);
  return g;
}

// ---------- small shapes with vertex colours ----------
class Mix { // merges simple geometries into one mesh
  constructor() { this.p = []; this.n = []; this.c = []; }
  add(g, x, y, z, hex, { ry = 0, rx = 0, rz = 0, s = 1, sy } = {}) { g = g.index ? g.toNonIndexed() : g.clone(); g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(s, sy ?? s, s))); const c = new THREE.Color(hex), k = g.attributes.position.count; this.p.push(...g.attributes.position.array); this.n.push(...g.attributes.normal.array); for (let i = 0; i < k; i++) this.c.push(c.r, c.g, c.b); return this; }
  mesh(mat) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); const m = new THREE.Mesh(g, mat || new THREE.MeshLambertMaterial({ vertexColors: true })); m.castShadow = m.receiveShadow = true; return m; }
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), ball = (r, n = 10) => new THREE.SphereGeometry(r, n, Math.ceil(n * .7)), cone = (r, h, n = 8) => new THREE.ConeGeometry(r, h, n).translate(0, h / 2, 0), cyl = (a, b, h, n = 10) => new THREE.CylinderGeometry(a, b, h, n).translate(0, h / 2, 0);
function gift(m, x, y, z, s, c, rib, ry) { m.add(box(s, s * .82, s), x, y, z, c, { ry }); m.add(box(s * 1.04, s * .18, s * 1.04), x, y + s * .7, z, c, { ry }); m.add(box(s * .2, s * .92, s * 1.06), x, y, z, rib, { ry }); m.add(box(s * 1.06, s * .92, s * .2), x, y, z, rib, { ry }); for (const q of [-1, 1]) m.add(ball(s * .17, 6), x + Math.cos(ry) * q * s * .16, y + s * .98, z - Math.sin(ry) * q * s * .16, rib); }
function snowman(m, x, z, ry, look) { const y = landY(x, z), f = (a, b, c) => [x + Math.cos(ry) * a + Math.sin(ry) * c, y + b, z - Math.sin(ry) * a + Math.cos(ry) * c], W = 0xeef4fb; m.add(ball(.62, 14), ...f(0, .5, 0), W); m.add(ball(.44, 14), ...f(0, 1.3, 0), W); m.add(ball(.32, 12), ...f(0, 1.9, 0), W); m.add(new THREE.ConeGeometry(.065, .42, 6).rotateX(Math.PI / 2), ...f(0, 1.9, .46), 0xf07a1e, { ry }); for (const s of [-1, 1]) { m.add(ball(.045, 6), ...f(s * .12, 2.0, .29), 0x14161c); m.add(new THREE.CylinderGeometry(.025, .035, .75, 4).rotateZ(s * 1.05), ...f(s * .68, 1.5, 0), 0x4a2f1b, { ry }); } for (const q of [1.15, 1.35, 1.52]) m.add(ball(.045, 6), ...f(0, q, .43), 0x14161c); m.add(new THREE.TorusGeometry(.31, .085, 6, 14).rotateX(Math.PI / 2), ...f(0, 1.63, 0), look.cape); m.add(box(.17, .5, .07), ...f(.17, 1.17, .36), look.cape, { ry }); m.add(cyl(.34, .34, .05, 14), ...f(0, 2.13, 0), 0x23262e); m.add(cyl(.23, .23, .38, 14), ...f(0, 2.16, 0), 0x23262e); m.add(cyl(.237, .237, .09, 14), ...f(0, 2.18, 0), look.trim); }

// ---------- the great tree ----------
function branchTex() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256; const g = c.getContext('2d'), r = rng(9); g.lineCap = 'round';
  const twig = (x, y, a, l, w) => { const n = Math.ceil(l / 2.4); for (let i = 0; i <= n; i++) { const t = i / n, px = x + Math.cos(a) * l * t, py = y + Math.sin(a) * l * t, k = w * (1 - t * .55); for (const s of [-1, 1]) { const b = a + s * (.75 + r() * .35), v = .5 + r() * .6; g.strokeStyle = `rgb(${52 * v | 0},${136 * v | 0},${74 * v | 0})`; g.lineWidth = 2.1; g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.cos(b) * k, py + Math.sin(b) * k); g.stroke(); } } };
  for (let i = 0; i < 17; i++) { const t = i / 17, y = 250 - t * 196, l = lerp(52, 20, t) * (.85 + r() * .25); for (const s of [-1, 1]) twig(64, y, -Math.PI / 2 + s * (1.02 - t * .3), l, 12); } twig(64, 252, -Math.PI / 2, 236, 13);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
export function buildTree(look, bulbs, season) {
  const G = new THREE.Group(), r = rng(31), H = 9.2, p = [], n = [], u = [], c = [], ix = [], tips = []; G.position.set(C.TREE.x, 0, C.TREE.z);
  const T = 13; for (let t = 0; t < T; t++) {
    const k = t / (T - 1), y0 = lerp(1.55, H - 1.0, k ** .92), R = lerp(2.95, .62, k ** .86), N = Math.round(lerp(21, 9, k));
    for (let lay = 0; lay < 2; lay++) for (let i = 0; i < N; i++) {
      const a = (i + (t % 2) * .5 + lay * .5 + (r() - .5) * .3) / N * TAU, len = R * (lay ? .8 : 1) * (.9 + r() * .2), w = lerp(.72, .36, k) * (1 + r() * .2), dy = len * (lay ? .2 : .36), y = y0 + (lay ? .28 : 0), ca = Math.cos(a), sa = Math.sin(a), b = p.length / 3, S = 4;
      for (let s = 0; s <= S; s++) { const v = s / S, d = .12 + (len - .12) * v, yy = y + .1 * v - dy * v * v * 1.0 + (v > .9 ? .05 : 0), h = [-1, 0, 1]; for (const e of h) { p.push(ca * d - sa * e * w, yy - Math.abs(e) * w * .45, sa * d + ca * e * w); const nx = ca * .55 - sa * e * .45, nz = sa * .55 + ca * e * .45; const L = Math.hypot(nx, .85, nz); n.push(nx / L, .85 / L, nz / L); u.push(.5 + e * .5, v * .98 + .01); const f = lerp(.6, 1.5, v) * (lay ? 1.08 : .92); c.push(f, f, f); } }
      for (let s = 0; s < S; s++) for (let e = 0; e < 2; e++) { const q = b + s * 3 + e; ix.push(q, q + 1, q + 3, q + 1, q + 4, q + 3); }
      if (!lay) tips.push([ca * len * .93, y + .1 - dy * .9 - .12, sa * len * .93, k]);
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); g.setIndex(ix);
  // when the lord rides behind, the tree becomes real glass: a second set of materials with alpha, drawn after the solid world; depth of the branches goes first, so that they do not pile up
  const fade = { value: 0 }, pairs = [], glass = (mesh) => { const m = mesh.material, t = m.clone(), k = m.customProgramCacheKey.call(m); t.onBeforeCompile = m.onBeforeCompile; t.customProgramCacheKey = () => k + 'glass'; t.transparent = true; for (const c of ['color', 'emissive']) if (m[c]) t[c] = m[c]; pairs.push([mesh, m, t]); return mesh; };
  const tm = new THREE.MeshLambertMaterial({ map: branchTex(), vertexColors: true, alphaTest: .4, side: THREE.DoubleSide, emissive: 0x000000 }); tm.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal=normalize(vNormal);'); }; tm.userData.rzKey = 'T'; winterise(tm, .13);
  const leaf = new THREE.Mesh(g, tm); leaf.castShadow = leaf.receiveShadow = true; G.add(glass(leaf));
  const pre = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tm.map, alphaTest: .4, side: THREE.DoubleSide, colorWrite: false, transparent: true })); pre.renderOrder = 4; pre.visible = false; G.add(pre);
  const core = new Mix(); core.add(cyl(.26, .42, 2.4, 9), 0, 0, 0, 0x4a3020); core.add(new THREE.ConeGeometry(1.75, 7.2, 14).translate(0, 5.1, 0), 0, 0, 0, 0x1b4a2a); core.add(new THREE.SphereGeometry(2.6, 20, 6, 0, TAU, 0, 1.2).scale(1, .16, 1), 0, -.06, 0, 0xe9f1fa);
  const cm = core.mesh(); cm.castShadow = false; G.add(glass(cm));
  // balls
  const B = season ? tips.filter(() => r() < .62) : [], bg = new THREE.SphereGeometry(1, 12, 9), bm = new THREE.MeshPhongMaterial({ shininess: 90, specular: 0xffffff }); const bl = new THREE.InstancedMesh(bg, bm, Math.max(1, B.length)); const o = new THREE.Object3D(), BC = [look.bulbs[0], look.trim, look.cape, look.bulbs[3], look.bulbs[1], 0xf2f5fa]; B.forEach((q, i) => { const s = lerp(.235, .13, q[3]) * (.85 + r() * .4); o.position.set(q[0], q[1] - s * .5, q[2]); o.scale.setScalar(s); o.updateMatrix(); bl.setMatrixAt(i, o.matrix); bl.setColorAt(i, new THREE.Color(BC[(i * 7 + (i >> 2)) % BC.length])); }); bl.count = B.length; bl.castShadow = false; G.add(glass(bl));
  // spiral of lights; positions in world space because all bulbs share one mesh
  if (season) for (let i = 0; i < 190; i++) { const t = i / 190, y = lerp(1.35, H - .9, t ** .9), k = clamp((y - 1.55) / (H - 2.55)), R = lerp(2.86, .55, k ** .86) * (.86 + .1 * r()), a = t * TAU * 7.5; bulbs.add(C.TREE.x + Math.cos(a) * R, y - .16 - R * .1, C.TREE.z + Math.sin(a) * R, look.bulbs[i % 4], 1, lerp(.2, .15, k)); }
  // star
  const sp = [], si = []; for (let i = 0; i < 10; i++) { const a = i / 10 * TAU + Math.PI / 2, q = i % 2 ? .36 : .86; sp.push(Math.cos(a) * q, Math.sin(a) * q, 0); } sp.push(0, 0, .24, 0, 0, -.24); for (let i = 0; i < 10; i++) { const j = (i + 1) % 10; si.push(10, i, j, 11, j, i); }
  let sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)); sg.setIndex(si); sg = sg.toNonIndexed(); sg.computeVertexNormals(); const sm = new THREE.MeshPhongMaterial({ color: 0xffc63a, emissive: 0xffa51e, emissiveIntensity: .25, shininess: 80, flatShading: true }), star = new THREE.Mesh(sg, sm); star.position.y = H + .55; star.rotation.y = Math.PI / 4; star.visible = !!season; G.add(glass(star));
  // gifts under the tree
  if (season) { const m = new Mix(), col = [[look.cape, look.trim], [0x2f7a4a, 0xf4f4f4], [0x2c5fb0, look.trim], [0xf0e6d0, look.cape], [look.trim, look.cape], [0x7a3fa0, 0xf4f4f4]]; let i = 0; for (const a of [.1, .55, .95, 1.4, 1.95, -.35, 2.5]) { const q = col[i % 6]; gift(m, Math.cos(a) * (2.25 + (i % 2) * .35), .1, Math.sin(a) * (2.25 + (i % 2) * .35), .5 + (i * 7 % 5) * .075, q[0], q[1], a + i); i++; } for (const d of C.DECOR.gifts) { const q = col[i++ % 6]; gift(m, d[0] - C.TREE.x, .02, d[1] - C.TREE.z, .72, q[0], q[1], i); gift(m, d[0] - C.TREE.x + .62, .02, d[1] - C.TREE.z + .3, .46, col[i % 6][0], col[i % 6][1], i * 2); } G.add(glass(m.mesh())); }
  let on = false; const setFade = (v) => { fade.value = v; const q = v > .02; if (q !== on) { on = pre.visible = q; for (const [o, a, t] of pairs) { o.material = q ? t : a; o.renderOrder = q ? 5 : 0; } } if (q) for (const [, a, t] of pairs) { t.opacity = 1 - v; if (a.alphaTest) t.alphaTest = a.alphaTest * (1 - v); if (a.emissiveIntensity !== undefined) t.emissiveIntensity = a.emissiveIntensity; } };
  return { setFade, group: G, star, leaf, top: H + .55, fade, mat: tm, ballMat: bm, starMat: sm };
}

/** Garlands that hang from the tree have their own group: they fade together with it. */
export const ROPE = 39;
// ---------- the village that stands from the start ----------
export function buildVillage(lib, look, bulbs, season) {
  const g = new THREE.Group(), lamps = [], smoke = [], fires = [], put = (n, x, z, ry = 0, s = 1, lv = 1) => { const o = lib.get(n, lv); o.position.set(x, landY(x, z) - .02, z); o.rotation.y = ry; o.scale.setScalar(s); g.add(o); return o; };
  const H = C.DECOR.houses; put('house_b', H[0][0] - .4, H[0][1], 0, 1.12); put('house_c', H[1][0], H[1][1] - .5, 0, 1.12); put('house_b', -14.9, 4.6, .12, .95); put('house_b', 6.2, -14.9, -Math.PI / 2, 1);
  smoke.push([H[0][0] - 1.2, 4.3, H[0][1] - .45], [H[1][0] + .95, 4.7, H[1][1] - 1], [-15.6, 3.8, 4.3], [6.6, 4, -15.6]);
  fires.push([-12.4, 1.4, -3.6, 1.6], [-3.2, 1.4, -11.2, 1.6], [6.2, 1.3, -13.4, 1.4]);
  put('crates', -12.4, 8.9, .5, .8); put('crates', .3, -9.6, 1.1, .72); put('crate', -6.2, -11.9, .3); put('crate', -5.5, -12.2, 1); put('target', -12.2, -.6, .9); put('target', -12.7, .5, 1.1); put('crates', 11.7, 10.9, 2, .7); put('banner', -6.6, 4.1, .8, .9); put('banner', -6.5, -.2, .8, .9);
  for (const [x, z] of [[1.9, -1.6], [-2.4, 2.4 + 5.6], [9.2, 1.6]]) { put('brazier', x, z, 0, .95); fires.push([x, 1.25, z, 3.2, 1]); }
  C.DECOR.lanterns.forEach(([x, z], i) => { const ry = [.6, 2.4, 1.2, .2, 2.8, 1][i]; put('lamp', x, z, ry, .95); lamps.push([x + Math.cos(ry) * .48, 1.02, z - Math.sin(ry) * .48]); });
  if (season) {
    const m = new Mix(); C.DECOR.snowmen.forEach(([x, z], i) => snowman(m, x, z, [.7, .9, .8][i], look)); g.add(m.mesh());
    const cols = look.bulbs, L = lamps.map((l) => [l[0], 2.45, l[2]]), top = [C.TREE.x, 6.4, C.TREE.z];
    // strings from the tree to the posts, and along the eaves
    for (const i of [0, 1, 3]) bulbs.string([top[0] + Math.sign(L[i][0] - top[0]) * .9, 6, top[2] + .9], L[i], 1.0, 17, cols, ROPE, .17);
    const eave = (x0, z0, x1, z1, y, n) => bulbs.string([x0, y, z0], [x1, y, z1], .1, n, cols, 0, .16);
    eave(-12, -5.6, -12, -1.6, 1.75, 11); eave(-5.1, -11.5, -1.3, -11.5, 1.9, 11); eave(4.5, -13.4, 7.9, -13.4, 1.6, 9);
  }
  return { group: g, lamps, smoke, fires };
}
export { Mix, box, ball, cone, cyl };
