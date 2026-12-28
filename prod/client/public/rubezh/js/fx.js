// «Рубеж»: effects. Everything is pooled and instanced: sprites (2 draw calls), beams, coins, ice shards, falling snow, bulbs.
//   const fx = createFX(scene, {look, low, ground:(x,z)=>y})
//   per frame: fx.begin(); ...fx.spr / fx.bar / fx.beam / fx.coin...; fx.end(dt, camera, night)
import * as THREE from 'three';

const TAU = Math.PI * 2, clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v), lerp = (a, b, t) => a + (b - a) * t;
export const rgb = (hex) => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];

// ---------- atlas: 8 x 4 tiles of 128 px, drawn once ----------
export const TILE = { glow: 0, puff: 1, ring: 2, spark: 3, disc: 4, solid: 5, chevron: 6, shock: 7, circle: 8, flame: 9, shadow: 10, danger: 11, zzz: 12, digit: 16, minus: 26, plus: 27 };
function atlas() {
  const c = document.createElement('canvas'), S = 128; c.width = 1024; c.height = 512;
  const g = c.getContext('2d');
  const at = (i, f) => { g.save(); g.beginPath(); g.rect((i % 8) * S, (i >> 3) * S, S, S); g.clip(); g.translate((i % 8) * S + 64, (i >> 3) * S + 64); f(); g.restore(); };
  const rad = (r, st) => { const q = g.createRadialGradient(0, 0, 0, 0, 0, r); for (const [o, a] of st) q.addColorStop(o, `rgba(255,255,255,${a})`); g.fillStyle = q; g.fillRect(-64, -64, S, S); };
  at(0, () => rad(63, [[0, 1], [.18, .72], [.45, .26], [.75, .06], [1, 0]]));
  at(1, () => { let r = 7; const R = () => (r = (r * 16807) % 2147483647) / 2147483647; for (let i = 0; i < 26; i++) { const a = R() * TAU, d = R() * 30, s = 14 + R() * 18; g.save(); g.translate(Math.cos(a) * d, Math.sin(a) * d); const q = g.createRadialGradient(0, 0, 0, 0, 0, s); q.addColorStop(0, 'rgba(255,255,255,.34)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.beginPath(); g.arc(0, 0, s, 0, TAU); g.fill(); g.restore(); } });
  at(2, () => rad(63, [[0, 0], [.7, 0], [.82, .5], [.89, 1], [.94, .5], [1, 0]]));
  at(3, () => { for (const [w, l] of [[7, 60], [60, 7]]) { g.save(); g.scale(w / 60, l / 60); rad(60, [[0, 1], [.3, .6], [1, 0]]); g.restore(); } rad(22, [[0, 1], [.5, .7], [1, 0]]); });
  at(4, () => { g.fillStyle = '#fff'; g.beginPath(); g.arc(0, 0, 60, 0, TAU); g.fill(); });
  at(5, () => { g.fillStyle = '#fff'; g.fillRect(-64, -64, S, S); });
  at(6, () => { g.strokeStyle = '#fff'; g.lineWidth = 17; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath(); g.moveTo(-34, 18); g.lineTo(0, -16); g.lineTo(34, 18); g.stroke(); });
  at(7, () => rad(63, [[0, 0], [.35, .05], [.8, .55], [.93, 1], [.97, .5], [1, 0]]));
  at(8, () => { g.strokeStyle = '#fff'; g.lineWidth = 4.5; g.beginPath(); g.arc(0, 0, 58, 0, TAU); g.stroke(); rad(60, [[0, .08], [1, .08]]); });
  at(9, () => { const q = g.createRadialGradient(0, 18, 2, 0, 12, 50); q.addColorStop(0, 'rgba(255,255,255,1)'); q.addColorStop(.5, 'rgba(255,255,255,.6)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.beginPath(); g.moveTo(0, -60); g.bezierCurveTo(14, -24, 44, -6, 40, 26); g.bezierCurveTo(36, 62, -36, 62, -40, 26); g.bezierCurveTo(-44, -6, -14, -24, 0, -60); g.fill(); });
  at(10, () => rad(63, [[0, 1], [.4, .75], [.75, .25], [1, 0]]));
  at(11, () => { rad(63, [[0, .28], [.86, .34], [.9, 1], [.955, 1], [.98, 0], [1, 0]]); });
  g.font = '900 104px Arial, "Helvetica Neue", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  const glyph = (i, s) => at(i, () => { g.lineWidth = 15; g.strokeStyle = 'rgba(22,26,38,.92)'; g.strokeText(s, 0, 6); g.fillStyle = '#fff'; g.fillText(s, 0, 6); });
  for (let i = 0; i < 10; i++) glyph(16 + i, String(i)); glyph(26, '-'); glyph(27, '+');
  const t = new THREE.CanvasTexture(c); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 2; return t;
}

const dyn = (g, n, max, s) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * s), s); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, a); return a; };
const flush = (list, n) => { for (const a of list) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; } };
const PREMULT = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };

/** Quads: mode 0 faces the camera, mode 1 lies on the ground. `add` 0 = normal, 1 = additive. Colours are display values. */
class Sprites {
  constructor(max, tex, over) {
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-.5, -.5, 0, .5, -.5, 0, .5, .5, 0, -.5, .5, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.max = max; this.n = 0; this.A = dyn(g, 'aA', max, 4); this.B = dyn(g, 'aB', max, 4); this.C = dyn(g, 'aC', max, 4); this.D = dyn(g, 'aD', max, 3); g.instanceCount = 0;
    const m = new THREE.ShaderMaterial({
      ...PREMULT, depthTest: !over, uniforms: { t: { value: tex } }, side: THREE.DoubleSide,
      vertexShader: `attribute vec4 aA,aB,aC; attribute vec3 aD; varying vec2 vU; varying vec4 vC; varying float vA;
      void main(){ vC=aC; vA=aD.x; vec2 p=position.xy; float i=aB.z; vU=(vec2(mod(i,8.),3.-floor(i/8.))+(p*.97+.5))/vec2(8.,4.);
       float c=cos(aA.w),s=sin(aA.w); p*=aB.xy; p=vec2(p.x*c-p.y*s,p.x*s+p.y*c); vec4 v;
       if(aB.w>.5){ v=viewMatrix*vec4(aA.x+p.x,aA.y,aA.z-p.y,1.); v.z+=.22; } else { v=viewMatrix*vec4(aA.xyz,1.); v.xy+=p+aD.yz; v.z+=${over ? '0.' : '.6'}; }
       gl_Position=projectionMatrix*v; }`,
      fragmentShader: 'uniform sampler2D t; varying vec2 vU; varying vec4 vC; varying float vA; void main(){ vec4 q=texture2D(t,vU); float a=q.a*vC.a; if(a<.004) discard; gl_FragColor=vec4(q.rgb*vC.rgb*a,a*(1.-vA)); }',
    });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = over ? 20 : 8; this.g = g;
  }
  put(x, y, z, w, h, tile, c, a = 1, add = 0, rot = 0, flat = 0, ox = 0, oy = 0) {
    const i = this.n; if (i >= this.max) return; this.n++;
    let j = i * 4; const A = this.A.array, B = this.B.array, C = this.C.array, D = this.D.array;
    A[j] = x; A[j + 1] = y; A[j + 2] = z; A[j + 3] = rot; B[j] = w; B[j + 1] = h; B[j + 2] = tile; B[j + 3] = flat; C[j] = c[0]; C[j + 1] = c[1]; C[j + 2] = c[2]; C[j + 3] = a;
    j = i * 3; D[j] = add; D[j + 1] = ox; D[j + 2] = oy;
  }
  end() { this.g.instanceCount = this.n; this.mesh.visible = this.n > 0; if (this.n) flush([this.A, this.B, this.C, this.D], this.n); this.n = 0; }
}

/** Streaks from A (tail) to B (head), always turned to the camera. */
class Beams {
  constructor(max) {
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, -.5, 0, 1, -.5, 0, 1, .5, 0, 0, .5, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.max = max; this.n = 0; this.A = dyn(g, 'aA', max, 4); this.B = dyn(g, 'aB', max, 4); this.C = dyn(g, 'aC', max, 4); this.D = dyn(g, 'aD', max, 2); g.instanceCount = 0;
    const m = new THREE.ShaderMaterial({
      ...PREMULT, side: THREE.DoubleSide,
      vertexShader: `attribute vec4 aA,aB,aC; attribute vec2 aD; varying vec4 vC; varying float vA,vY; void main(){ vec4 a=viewMatrix*vec4(aA.xyz,1.),b=viewMatrix*vec4(aB.xyz,1.); vec2 d=b.xy-a.xy; d/=max(length(d),1e-4);
       vec4 v=mix(a,b,position.x); v.xy+=vec2(-d.y,d.x)*position.y*mix(aA.w,aB.w,position.x); v.z+=.3; vY=position.y*2.; vC=vec4(aC.rgb,aC.a*mix(aD.y,1.,position.x)); vA=aD.x; gl_Position=projectionMatrix*v; }`,
      fragmentShader: 'varying vec4 vC; varying float vA,vY; void main(){ float a=vC.a*smoothstep(1.,.45,abs(vY)); gl_FragColor=vec4(vC.rgb*a,a*(1.-vA)); }',
    });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 9; this.g = g;
  }
  put(ax, ay, az, bx, by, bz, wa, wb, c, a = 1, add = 0, tail = 0) {
    const i = this.n; if (i >= this.max) return; this.n++; const j = i * 4, A = this.A.array, B = this.B.array, C = this.C.array;
    A[j] = ax; A[j + 1] = ay; A[j + 2] = az; A[j + 3] = wa; B[j] = bx; B[j + 1] = by; B[j + 2] = bz; B[j + 3] = wb; C[j] = c[0]; C[j + 1] = c[1]; C[j + 2] = c[2]; C[j + 3] = a; this.D.array[i * 2] = add; this.D.array[i * 2 + 1] = tail;
  }
  end() { this.g.instanceCount = this.n; this.mesh.visible = this.n > 0; if (this.n) flush([this.A, this.B, this.C, this.D], this.n); this.n = 0; }
}

// ---------- coin ----------
function coinTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#c98a1c'; g.fillRect(0, 0, 128, 128);
  const q = g.createRadialGradient(52, 48, 6, 64, 64, 64); q.addColorStop(0, '#ffe88a'); q.addColorStop(.6, '#f7bf33'); q.addColorStop(1, '#d08a14'); g.fillStyle = q; g.beginPath(); g.arc(64, 64, 62, 0, TAU); g.fill();
  g.lineWidth = 7; g.strokeStyle = '#a9680c'; g.beginPath(); g.arc(64, 64, 47, 0, TAU); g.stroke(); g.lineWidth = 5; g.strokeStyle = '#ffe58c'; g.beginPath(); g.arc(64, 64, 58, 0, TAU); g.stroke();
  g.fillStyle = '#9c5f0a'; g.beginPath(); g.moveTo(36, 82); g.lineTo(32, 46); g.lineTo(50, 60); g.lineTo(64, 38); g.lineTo(78, 60); g.lineTo(96, 46); g.lineTo(92, 82); g.closePath(); g.fill(); g.fillStyle = '#ffe27a'; g.fillRect(38, 74, 52, 5);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export const COIN_R = .36, COIN_H = .125;
function coinGeometry(n) {
  const p = [], u = [], nn = [], ix = [], b = COIN_H / 2, r = COIN_R, k = r * .9;
  const cap = (y, s) => { const o = p.length / 3; p.push(0, y, 0); u.push(.5, .5); nn.push(0, s, 0); for (let i = 0; i <= n; i++) { const a = i / n * TAU, x = Math.cos(a), z = Math.sin(a); p.push(x * k, y, z * k); u.push(.5 + x * .47, .5 - z * .47); nn.push(x * .25, s, z * .25); } for (let i = 1; i <= n; i++) s > 0 ? ix.push(o, o + i + 1, o + i) : ix.push(o, o + i, o + i + 1); };
  cap(b, 1); const o = p.length / 3;
  for (let i = 0; i <= n; i++) { const a = i / n * TAU, x = Math.cos(a), z = Math.sin(a); for (const [R, y, v, s] of [[k, b, .97, .7], [r, b * .45, .99, .1], [r, -b, .78, -.1]]) { p.push(x * R, y, z * R); u.push(.5 + x * .47 * v, .5 - z * .47 * v); nn.push(x, s, z); } }
  for (let i = 0; i < n; i++) for (let q = 0; q < 2; q++) { const a = o + i * 3 + q, d = a + 3; ix.push(a, d, a + 1, a + 1, d, d + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nn, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2)); g.setIndex(ix); return g;
}
const dynC = (max) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * 3).fill(1), 3); a.setUsage(THREE.DynamicDrawUsage); return a; };
class Coins {
  constructor(max, low) {
    const map = coinTexture(), m = new THREE.MeshPhongMaterial({ map, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: .3, shininess: 60, specular: 0x9a7a30 });
    this.mesh = new THREE.InstancedMesh(coinGeometry(low ? 9 : 14), m, max); this.mesh.frustumCulled = false; this.mesh.castShadow = true; this.mesh.renderOrder = 3; this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.max = max; this.n = 0; this.mat = m; this.mesh.instanceColor = dynC(max);
  }
  /** tilt around a horizontal axis (angle a), spin = heading of the axis */
  put(x, y, z, spin = 0, tilt = 0, s = 1, tone = 1) {
    const i = this.n; if (i >= this.max) return; this.n++; const e = this.mesh.instanceMatrix.array, j = i * 16, c = Math.cos(spin), q = Math.sin(spin), a = Math.cos(tilt), b = Math.sin(tilt);
    e[j] = c * s; e[j + 1] = 0; e[j + 2] = -q * s; e[j + 4] = q * b * s; e[j + 5] = a * s; e[j + 6] = c * b * s; e[j + 8] = q * a * s; e[j + 9] = -b * s; e[j + 10] = c * a * s; e[j + 12] = x; e[j + 13] = y; e[j + 14] = z; e[j + 3] = e[j + 7] = e[j + 11] = 0; e[j + 15] = 1; const o = this.mesh.instanceColor.array, h = i * 3; o[h] = tone; o[h + 1] = tone * (tone < 1 ? .93 : 1); o[h + 2] = tone * (tone < 1 ? .8 : 1);
  }
  end() { const m = this.mesh; m.count = this.n; m.visible = this.n > 0; if (this.n) { m.instanceMatrix.clearUpdateRanges(); m.instanceMatrix.addUpdateRange(0, this.n * 16); m.instanceMatrix.needsUpdate = true; m.instanceColor.clearUpdateRanges(); m.instanceColor.addUpdateRange(0, this.n * 3); m.instanceColor.needsUpdate = true; } this.n = 0; }
}

// ---------- garland bulbs and wires ----------
/** Bulbs of all garlands in one draw call. Groups are switched by level(group, 0..1). */
export class Bulbs {
  constructor() { this.p = []; this.c = []; this.k = []; this.w = []; this.wg = []; this.lv = new Float32Array(40).fill(0); this.u = { uT: { value: 0 }, uS: { value: 800 }, uN: { value: 0 }, uL: { value: this.lv }, uCut: { value: -1 }, uHi: { value: -1 } }; this.group = new THREE.Group(); }
  add(x, y, z, hex, grp = 0, size = .2) { const c = rgb(hex); this.p.push(x, y, z); this.c.push(c[0], c[1], c[2]); this.k.push((this.p.length * .37) % 1, grp, size); }
  /** hanging wire with n bulbs between two points */
  string(a, b, sag, n, cols, grp = 0, size = .2) {
    let q = null; const m = Math.max(n + 1, 6);
    for (let i = 0; i <= m; i++) { const t = i / m, p = [lerp(a[0], b[0], t), lerp(a[1], b[1], t) - sag * 4 * t * (1 - t), lerp(a[2], b[2], t)]; if (q) { this.w.push(...q, ...p); this.wg.push(grp, grp); } q = p; }
    for (let i = 0; i < n; i++) { const t = (i + .5) / n; this.add(lerp(a[0], b[0], t), lerp(a[1], b[1], t) - sag * 4 * t * (1 - t) - .05, lerp(a[2], b[2], t), cols[i % cols.length], grp, size); }
  }
  build() {
    const g = new THREE.BufferGeometry(), F = (a, n) => new THREE.Float32BufferAttribute(a, n); g.setAttribute('position', F(this.p, 3)); g.setAttribute('aC', F(this.c, 3)); g.setAttribute('aK', F(this.k, 3));
    const m = new THREE.ShaderMaterial({
      ...PREMULT, uniforms: this.u,
      vertexShader: `attribute vec3 aC,aK; uniform float uT,uS,uN,uCut,uHi; uniform float uL[40]; varying vec3 vC; varying float vB;
      void main(){ float l=uL[int(aK.y+.5)]; bool tr=abs(aK.y-1.)<.1; if(tr&&position.y<uCut) l=0.; vC=aC; float s=step(.5,fract(uT*.42+aK.x*3.))*.75+.25; vB=l*(.35+.65*s)*(.42+.9*uN); if(tr&&position.y<uHi) vB=max(vB,.8+.5*s); vec4 v=viewMatrix*modelMatrix*vec4(position,1.); v.z+=.12; gl_Position=projectionMatrix*v; gl_PointSize=l<.02?0.:aK.z*min(1.,l*2.)*4.2*uS/-v.z; if(l<.02) gl_Position=vec4(9.,9.,9.,1.); }`,
      fragmentShader: 'varying vec3 vC; varying float vB; void main(){ vec2 q=gl_PointCoord*2.-1.; float d=length(q); if(d>1.) discard; float k=smoothstep(.27,.2,d),h=pow(1.-d,2.6)*vB*1.25; float s=smoothstep(.12,.0,length(q-vec2(-.08,-.09))); vec3 c=vC*(.5+.75*vB)+vec3(1.,.95,.8)*(s*.7+vB*vB*.35); gl_FragColor=vec4(c*k+vC*h,k); }',
    });
    const pts = new THREE.Points(g, m); pts.frustumCulled = false; pts.renderOrder = 7; this.group.add(pts);
    const wg = new THREE.BufferGeometry(); wg.setAttribute('position', F(this.w, 3)); wg.setAttribute('aG', F(this.wg, 1));
    const wm = new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: 'attribute float aG; uniform float uL[40]; void main(){ gl_Position=uL[int(aG+.5)]<.3?vec4(9.,9.,9.,1.):projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'void main(){ gl_FragColor=vec4(.05,.13,.08,1.); }' });
    const ln = new THREE.LineSegments(wg, wm); ln.frustumCulled = false; this.group.add(ln); return this.group;
  }
  level(g, v) { this.lv[g] = v; }
}

// ---------- the whole set ----------
export function createFX(scene, { look, low = false, ground = () => 0 } = {}) {
  const tex = atlas(), W = new Sprites(2200, tex, false), O = new Sprites(900, tex, true), B = new Beams(420), C = new Coins(1100, low);
  scene.add(W.mesh, O.mesh, B.mesh, C.mesh);
  let shotC = rgb(look.shot), glowC = rgb(look.glow);

  // particles
  const NP = low ? 700 : 1300, P = Array.from({ length: NP }, () => ({ l: 0 })); let pi = 0;
  /** o: x y z vx vy vz g(ravity) drag life s0 s1 tile c a add spin flat floor */
  function part(o) { const p = P[pi]; pi = (pi + 1) % NP; p.x = o.x; p.y = o.y; p.z = o.z; p.vx = o.vx || 0; p.vy = o.vy || 0; p.vz = o.vz || 0; p.g = o.g || 0; p.drag = o.drag || 0; p.T = p.l = o.life || .6; p.s0 = o.s0 ?? .5; p.s1 = o.s1 ?? p.s0; p.tile = o.tile || 0; p.c = o.c || WHITE; p.a = o.a ?? 1; p.add = o.add || 0; p.r = o.r ?? Math.random() * TAU; p.spin = o.spin || 0; p.flat = o.flat || 0; p.wait = o.wait || 0; p.trail = o.trail || 0; p.hold = o.hold || .5; return p; }
  const WHITE = [1, 1, 1], SNOW = [.93, .97, 1], ICE = [.62, .86, 1], GOLD = [1, .8, .32], R = Math.random;

  // ice shards
  const NS = low ? 160 : 420, sg = new THREE.OctahedronGeometry(.13, 0); sg.scale(.62, 1.7, .5);
  const sm = new THREE.MeshPhongMaterial({ color: 0xbfe6ff, emissive: 0x3f86b8, emissiveIntensity: .55, specular: 0xffffff, shininess: 40, flatShading: true });
  const SH = new THREE.InstancedMesh(sg, sm, NS); SH.frustumCulled = false; SH.instanceMatrix.setUsage(THREE.DynamicDrawUsage); SH.count = 0; scene.add(SH); SH.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(NS * 3).fill(1), 3);
  const S = Array.from({ length: NS }, () => ({ l: 0 })); let si = 0; const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
  function shard(x, y, z, pow, size, hex) { const s = S[si]; si = (si + 1) % NS; const a = R() * TAU, v = pow * (.35 + R() * .75); s.x = x; s.y = y; s.z = z; s.vx = Math.cos(a) * v; s.vz = Math.sin(a) * v; s.vy = pow * (.7 + R() * .9); s.l = .55 + R() * .5; s.s = size * (.6 + R() * .9); s.r = R() * 9; s.w = (R() - .5) * 22; s.c = hex; }

  // falling snow (moved by the shader, wraps around the target)
  const nf = low ? 240 : 620, fp = new Float32Array(nf * 3), fk = new Float32Array(nf); for (let i = 0; i < nf; i++) { fp[i * 3] = R(); fp[i * 3 + 1] = R(); fp[i * 3 + 2] = R(); fk[i] = R(); }
  const fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.BufferAttribute(fp, 3)); fg.setAttribute('aK', new THREE.BufferAttribute(fk, 1));
  const fu = { uT: { value: 0 }, uC: { value: new THREE.Vector3() }, uS: { value: 800 }, uA: { value: .8 } };
  const fall = new THREE.Points(fg, new THREE.ShaderMaterial({
    ...PREMULT, uniforms: fu, vertexShader: `attribute float aK; uniform float uT,uS; uniform vec3 uC; varying float vA; void main(){ vec3 b=vec3(46.,26.,46.); vec3 p=position*b; p.y-=uT*(1.5+aK*1.3); p.x-=uT*(.7+aK*.5)+sin(uT*.8+aK*40.)*.5; p.z+=sin(uT*.6+aK*60.)*.5+uT*.25;
      vec3 o=uC-b*.5; p=o+mod(p-o,b); p.y=mod(p.y,26.); vA=smoothstep(0.,2.,p.y)*smoothstep(26.,20.,p.y)*(.5+.5*aK); vec4 v=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*v; gl_PointSize=(.07+.09*aK)*uS/-v.z; }`,
    fragmentShader: 'uniform float uA; varying float vA; void main(){ float d=length(gl_PointCoord*2.-1.); float a=smoothstep(1.,.2,d)*vA*uA; gl_FragColor=vec4(vec3(.97,.985,1.)*a,a); }',
  })); fall.frustumCulled = false; fall.renderOrder = 10; scene.add(fall);

  // numbers
  const N = Array.from({ length: 70 }, () => ({ l: 0 })); let ni = 0;

  const fx = {
    tex, coins: C, fall, quiet: false, dim: 1,
    setLook(l) { shotC = rgb(l.shot); glowC = rgb(l.glow); },
    part, shard,
    begin() { /* pools are filled during the frame */ },
    /** one-frame sprites */
    spr: (...a) => W.put(...a), over: (...a) => O.put(...a),
    glow(x, y, z, s, c, a = 1) { W.put(x, y, z, s, s, TILE.glow, c, a, 1); },
    pool(x, y, z, s, c, a = 1) { W.put(x, y + .05, z, s, s, TILE.glow, c, a, 1, 0, 1); },
    shadow(x, y, z, s, a = .4) { W.put(x, y + .02, z, s, s, TILE.shadow, [.05, .09, .2], a, 0, 0, 1); },
    /** health bar in metres; col = colour of the full part */
    bar(x, y, z, w, k, col, h = .13) { if (fx.quiet) return; O.put(x, y, z, w + .07, h + .07, TILE.solid, [.07, .06, .08], .82); const f = w * clamp(k); if (f > .01) O.put(x, y, z, f, h, TILE.solid, col, 1, 0, 0, 0, -(w - f) / 2, 0); },
    beam: (...a) => B.put(...a),
    coin: (...a) => C.put(...a),
    /** arrow in flight: kind 0 archer, 1 tower, 2 frost-fire, 3 necromancer; p = progress 0..1 */
    arrow(kind, x0, y0, z0, x1, y1, z1, p, lord) {
      const dx = x1 - x0, dz = z1 - z0, d = Math.hypot(dx, dz) || 1, hi = kind === 3 ? .5 : .35 + d * .055, at = (t) => [x0 + dx * t, lerp(y0, y1, t) + hi * 4 * t * (1 - t), z0 + dz * t];
      const len = kind === 3 ? 1.2 : lord ? 3.2 : 2.7, a = at(p), t = at(Math.max(0, p - len / d)), h = at(Math.max(0, p - .42 / d));
      if (kind === 2) { B.put(...t, ...a, .02, .3, [.45, .85, 1], .95, .7, 0); W.put(...a, 1, 1, TILE.glow, [.55, .9, 1], 1, 1); W.put(...a, .4, .4, TILE.glow, WHITE, 1, .6); return; }
      if (kind === 3) { B.put(...t, ...a, .02, .26, [.35, .75, 1], .8, .6, 0); W.put(...a, .8, .8, TILE.glow, [.4, .85, 1], 1, .9); return; }
      const w = lord ? .15 : kind === 1 ? .115 : .085; B.put(...t, ...a, .015, w, lord ? GOLD : shotC, lord ? .95 : .92, 0, 0); B.put(...h, ...a, w * .7, w * .7, [.2, .13, .1], 1, 0, 1); if (lord) W.put(...a, .7, .7, TILE.glow, GOLD, .8, 1);
    },
    number(x, y, z, v, o = {}) { const n = N[ni]; ni = (ni + 1) % N.length; n.x = x; n.y = y; n.z = z; n.s = o.size || .5; n.c = o.c || WHITE; n.T = n.l = o.life || .85; n.j = (R() - .5) * (o.jit ?? .5); n.t = (v < 0 ? '-' : o.plus ? '+' : '') + Math.abs(v); },
    puff(x, y, z, n, s, o = {}) { for (let i = 0; i < n; i++) { const a = R() * TAU, v = (o.pow || 1.4) * (.4 + R()); part({ x: x + Math.cos(a) * s * .3, y: y + R() * s * .4, z: z + Math.sin(a) * s * .3, vx: Math.cos(a) * v, vy: (o.up ?? .8) * R(), vz: Math.sin(a) * v, drag: 2.4, life: (o.life || .6) * (.7 + R() * .6), s0: s * .55, s1: s * (1.2 + R() * .5), tile: 1, c: o.c || SNOW, a: o.a ?? .75, spin: (R() - .5) * 1.5 }); } },
    sparks(x, y, z, n, c, o = {}) { for (let i = 0; i < n; i++) { const a = R() * TAU, v = (o.pow || 3) * (.4 + R()); part({ x, y, z, vx: Math.cos(a) * v, vy: (o.up ?? 3) * (.3 + R()), vz: Math.sin(a) * v, g: o.g ?? 7, drag: 1, life: (o.life || .5) * (.6 + R() * .8), s0: o.s || .3, s1: .05, tile: o.tile ?? 0, c, a: 1, add: 1 }); } },
    ring(x, y, z, r0, r1, life, c, o = {}) { part({ x, y: y + .08, z, life, s0: r0 * 2, s1: r1 * 2, tile: o.tile ?? 2, c, a: o.a ?? .9, add: o.add ?? 1, flat: 1, r: 0 }); },
    /** a body breaks into ice and snow */
    shatter(x, y, z, k = 1, hex) { const n = low ? 3 : k > 2 ? 34 : 6; for (let i = 0; i < n; i++) shard(x + (R() - .5) * .5 * k, y + .5 * k + R() * .8 * k, z + (R() - .5) * .5 * k, 2.3 + k * .8, .8 + k * .35, hex); fx.puff(x, y + .5 * k, z, low ? 1 : k > 2 ? 12 : 2, .75 * k, { pow: 1.2 * k, a: .6 }); part({ x, y: y + .9 * k, z, life: .16, s0: 1.7 * k, s1: 2.3 * k, c: ICE, a: .75, add: 1 }); },
    firework(x, y, z, c, size = 1) { const n = low ? 24 : 58, c2 = [c[0] * .6 + .4, c[1] * .6 + .4, c[2] * .6 + .4]; for (let i = 0; i < n; i++) { const u = R() * 2 - 1, a = R() * TAU, q = Math.sqrt(1 - u * u), v = (i % 3 ? 6.6 + R() * .7 : 3.8 + R() * .7) * size; part({ x, y, z, vx: q * Math.cos(a) * v, vy: u * v, vz: q * Math.sin(a) * v, g: 1.3, drag: 1.3, life: 1.55 + R() * .3, s0: 1.15 * size, s1: .6 * size, c: i % 3 ? c : c2, a: 1, add: 1, trail: size, hold: .55 }); } part({ x, y, z, life: .28, s0: 3.5 * size, s1: 7 * size, c, a: .45, add: 1 }); part({ x, y: .1, z, life: .5, s0: 13 * size, s1: 16 * size, c, a: .25, add: 1, flat: 1 }); },
    end(dt, cam, night = 0, px = 800) {
      // particles
      for (const p of P) {
        if (p.l <= 0) continue; if (p.wait > 0) { p.wait -= dt; continue; } p.l -= dt; if (p.l <= 0) continue;
        const f = Math.max(0, 1 - p.drag * dt); p.vx *= f; p.vz *= f; p.vy = p.vy * f - p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.r += p.spin * dt; const k = 1 - p.l / p.T, e = 1 - (1 - k) * (1 - k), s = lerp(p.s0, p.s1, e), a = p.a * (k < .08 ? k / .08 : k > p.hold ? (1 - k) / (1 - p.hold) : 1);
        if (!p.flat && p.g && !p.trail) { const y = ground(p.x, p.z) + .05; if (p.y < y) { p.y = y; p.vy *= -.35; p.vx *= .6; p.vz *= .6; } }
        W.put(p.x, p.y, p.z, s, s, p.tile, p.c, a, p.add, p.r, p.flat); if (p.trail) { const q = .16 + .34 * k; B.put(p.x - p.vx * q, p.y - p.vy * q, p.z - p.vz * q, p.x, p.y, p.z, .03, .24 * p.trail, p.c, a * .9, 1, 0); }
      }
      // shards
      let n = 0; for (const s of S) { if (s.l <= 0) continue; s.l -= dt; s.vy -= 13 * dt; s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt; s.r += s.w * dt; const y = ground(s.x, s.z) + .06; if (s.y < y) { s.y = y; s.vy *= -.3; s.vx *= .5; s.vz *= .5; s.w *= .5; } const k = Math.min(1, s.l * 5) * s.s; _q.setFromEuler(_e.set(s.r, s.r * .7, s.r * .4)); SH.setMatrixAt(n, _m.compose(_v.set(s.x, s.y, s.z), _q, _s.set(k, k, k))); SH.setColorAt(n, _c.set(s.c ?? 0xffffff)); n++; }
      SH.count = n; SH.visible = n > 0; if (n) { SH.instanceMatrix.needsUpdate = true; SH.instanceColor.needsUpdate = true; }
      // numbers
      for (const q of N) { if (q.l <= 0) continue; q.l -= dt; const k = 1 - q.l / q.T, a = k > .65 ? (1 - k) / .35 : 1, s = q.s * (k < .12 ? .6 + k * 5 : 1.2 - Math.min(.2, k)), w = s * .56, L = q.t.length; for (let i = 0; i < L; i++) { const ch = q.t[i], g = ch === '-' ? 26 : ch === '+' ? 27 : 16 + +ch; O.put(q.x, q.y + k * 1.5, q.z, s, s, g, q.c, a, 0, 0, 0, q.j + (i - (L - 1) / 2) * w, 0); } }
      C.mat.emissiveIntensity = (.28 - night * .05) * fx.dim; C.mat.color.setScalar((1 - night * .12) * fx.dim); W.end(); O.end(); B.end(); C.end();
      fu.uT.value += dt; fu.uS.value = px; fu.uA.value = .85 - night * .2;
    },
    center(x, y, z) { fu.uC.value.set(x, y, z); },
    clear() { for (const p of P) p.l = 0; for (const s of S) s.l = 0; for (const q of N) q.l = 0; },
    glowColor: () => glowC,
  };
  return fx;
}
