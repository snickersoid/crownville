// «Рубеж»: models. GLB loading, snow on materials, instanced crowds (vertex animation texture), lord, giants, Basilisk.
//   const lib = await loadModels(renderer, {quality:'high'|'low', onProgress:p=>{}, look, base:'./models/'})
//   lib.get(name, level) -> Object3D   lib.info(name) -> {height, radius, ...}
//   lib.crowd(kind, max, {ghost, look}) -> InstancedCrowd; add crowd.mesh to the scene
//   lib.hero(name, look) -> Group with update(dt,{speed,attack,...}), setSkin(look)
//   lib.update(dt, {night 0..1, winter 0..1})   once a frame: flames, windows   lib.setSkin(look): recolours everything; lib.setLook(look): buildings only
// All models look along +z at yaw 0: yaw = Math.atan2(fx, fz). Feet at y = 0.
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { MeshoptDecoder } from '../vendor/meshopt_decoder.module.js';
import { clone as cloneSkinned } from '../vendor/SkeletonUtils.js';
import { Builder, BUILD, SLOT } from './models-build.js';

const TAU = Math.PI * 2, RAD = Math.PI / 180, V3 = THREE.Vector3, Q4 = THREE.Quaternion, M4 = THREE.Matrix4;
const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v, lerp = (a, b, t) => a + (b - a) * t;
const ss = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const vec = (x, y, z) => new V3(x, y, z);

export const DEF_LOOK = { cape: 0xb3122a, trim: 0xf0bf4a, hood: 0x8e1f2b, banner: 0xa80f26, bannerTrim: 0xf5c95a, roof: 0x8f3a2c, wood: 0x8a5a35, stone: 0x9a9ba3, glow: 0xffb347, fire: 0xffa63d, armor: 0xc9ccd4 };
const HORDE = { armor: 0x2e3744, cloak: 0x0e5868, cloak2: 0x143f78, eyes: 0x4df6ff, boss: 0x0a7f96, bone: 0xb9c0b4 };
const FROST = 0x9fdcff;

// ---- shared uniforms and shader patches --------------------------------------
const U = { uTime: { value: 0 }, uNight: { value: 0 }, uWinter: { value: 1 }, uPal: { value: Array.from({ length: 9 }, () => new THREE.Color(1, 1, 1)) } };
const NOISE = `float rzH(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5453);}
float rzN(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(rzH(i),rzH(i+vec2(1,0)),f.x),mix(rzH(i+vec2(0,1)),rzH(i+vec2(1,1)),f.x),f.y);}`;
function chain(mat, key, fn) {
  const prev = mat.onBeforeCompile, pk = mat.userData.rzKey || ''; mat.userData.rzKey = pk + key;
  mat.onBeforeCompile = (s, r) => { if (prev) prev.call(mat, s, r); fn(s); }; const k = mat.userData.rzKey; mat.customProgramCacheKey = () => k; mat.needsUpdate = true; return mat;
}
/** Snow on the faces that look up. amount 0..1 (0.3 a dusting, 1 thick). Works with instancing and skinning. */
export function winterise(material, amount = .6, mask = '1.', rough = .5) {
  const u = { value: amount }; material.userData.snow = u;
  return chain(material, 'W' + rough + mask, s => {
    s.uniforms.uSnow = u; s.uniforms.uWinter = U.uWinter;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRzP; varying vec3 vRzN;')
      .replace('#include <fog_vertex>', `#include <fog_vertex>
      { vec4 q=vec4(transformed,1.); vec3 nn=vec3(normal);
      #ifndef FLAT_SHADED
      nn=objectNormal;
      #endif
      #ifdef USE_INSTANCING
      q=instanceMatrix*q; nn=mat3(instanceMatrix)*nn;
      #endif
      vRzP=(modelMatrix*q).xyz; vRzN=mat3(modelMatrix)*nn; }`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform float uSnow; uniform float uWinter; varying vec3 vRzP; varying vec3 vRzN;\n${NOISE}`)
      .replace(s.fragmentShader.includes('/*SNOW*/') ? '/*SNOW*/' : '#include <color_fragment>', m => `${m}
      { float a=uSnow*uWinter*(${mask}); float ny=normalize(vRzN).y; float nz=rzN(vRzP.xz*2.3+vRzP.y)*.6+rzN(vRzP.xz*7.+vRzP.y*3.)*.4;
        float k=smoothstep(1.02-a*.85,1.22-a*.85,ny+(nz-.5)*${rough.toFixed(2)})*step(.05,ny); diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(.70,.79,.92),vec3(.93,.96,1.),nz),k*min(1.,a*4.)); }`);
  });
}
/** Yellow pixels of a texture shine at night (windows of the town hall, lamp). */
const nightWindows = (m, k = 1.6) => chain(m, 'N' + k, s => { s.uniforms.uNight = U.uNight; s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight;').replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n{ vec3 c=sampledDiffuseColor.rgb; float y=smoothstep(.35,.7,c.r)*smoothstep(.2,.45,c.g)*(1.-smoothstep(.12,.3,c.b)); totalEmissiveRadiance+=c*y*uNight*${k.toFixed(2)}; }`); });
const patchBuild = m => chain(m, 'B', s => {
  Object.assign(s.uniforms, { uTime: U.uTime, uNight: U.uNight, uPal: U.uPal });
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aMat; varying vec3 vMat; uniform float uTime;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
    vMat=aMat; if(aMat.z>.5){ float o=modelMatrix[3][0]*3.1+modelMatrix[3][2]*1.7; float h=color.g; float t=uTime*7.+o; transformed.x+=sin(t+position.y*7.)*.035; transformed.z+=cos(t*1.3+position.y*6.)*.035; transformed.y+=sin(t*1.7+position.x*9.)*.05; }`);
  s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vMat; uniform float uNight; uniform vec3 uPal[9];')
    .replace('#include <color_fragment>', '#include <color_fragment>\nint rzS=int(vMat.x+.5); vec3 rzP=uPal[rzS]; diffuseColor.rgb*=rzP;/*SNOW*/')
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
    if(vMat.y>.01){ if(vMat.z>.5||vMat.y>1.2) { totalEmissiveRadiance+=rzP*vColor.rgb*vMat.y*1.15; diffuseColor.rgb*=.25; } else if(rzS==5) totalEmissiveRadiance+=rzP*vColor.rgb*(.16+1.7*uNight); else totalEmissiveRadiance+=rzP*vColor.rgb*vMat.y*(.55+uNight); }`);
});

// ---- posing ------------------------------------------------------------------
const _q = new Q4(), _p = new Q4(), _r = new Q4(), _a = new V3(), _b = new V3(), _m = new M4();
class Poser {
  constructor(root) { this.root = root; this.b = {}; this.bind = []; root.updateMatrixWorld(true); root.traverse(o => { if (!this.b[o.name]) this.b[o.name] = o; if (o !== root) this.bind.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]); }); }
  reset() { for (const [o, p, q, s] of this.bind) { o.position.copy(p); o.quaternion.copy(q); o.scale.copy(s); } }
  pq(o, out) { out.identity(); for (let p = o.parent; p && p !== this.root; p = p.parent) out.premultiply(p.quaternion); return out; }
  /** turn a bone about an axis of the model, degrees */
  turn(n, ax, deg) { const o = typeof n === 'string' ? this.b[n] : n; if (!o || !deg) return; _r.setFromAxisAngle(ax, deg * RAD); this.rot(o); }
  rot(o) { this.pq(o, _p); _q.copy(_p).invert().multiply(_r).multiply(_p); o.quaternion.premultiply(_q); }
  /** point the bone n so that its child c lies in the direction d (model axes); w = weight */
  aim(n, c, d, w = 1) { const o = this.b[n], k = this.b[c]; if (!o || !k) return; this.pq(o, _p); _a.copy(k.position).applyQuaternion(o.quaternion).applyQuaternion(_p).normalize(); _b.copy(d).normalize(); _r.setFromUnitVectors(_a, _b); if (w < 1) _r.slerp(new Q4(), 1 - w); this.rot(o); }
  /** position of a bone in the space of the root's parent; call root.updateMatrixWorld first */
  pos(n, out = new V3()) { return out.setFromMatrixPosition(this.b[n].matrixWorld); }
}
const rotOf = m => { const q = new Q4(); m.decompose(new V3(), q, new V3()); return q; };
const X = vec(1, 0, 0), Y = vec(0, 1, 0), Z = vec(0, 0, 1);
/** matrix at p with +y along dir, z as close to `front` as possible */
function along(p, dir, front = Z, s = 1) { const y = dir.clone().normalize(), x = y.clone().cross(front).normalize(), z = x.clone().cross(y); return new M4().makeBasis(x.multiplyScalar(s), y.multiplyScalar(s), z.multiplyScalar(s)).setPosition(p); }

// ---- weapons and armour (vertex colours, kinds: 0 body 1 cloth 2 glow 3 trim) -----
const T0 = { tex: 'plaster' }, STEEL = { ...T0, col: [.17, .2, .25] }, DARK = { ...T0, col: [.05, .065, .09] }, WOODC = { ...T0, col: [.2, .12, .07] }, GLOW = { ...T0, slot: 2 }, TRIM = { ...T0, slot: 3 }, CLOTH = { ...T0, slot: 1 };
const gear = (fn, seed = 5) => { const b = new Builder(seed); b.ao = 0; fn(b); return b; };
const GEAR = {
  spear: () => gear(b => { b.log([0, -.85, 0], [0, 1.25, 0], .028, .024, { ...WOODC, n: 4 }); b.log([0, 1.2, 0], [0, 1.32, 0], .055, .05, { ...DARK, n: 4 }); for (const s of [0, 1]) { const w = s ? .02 : .085, d = s ? .085 : .02; b.box(0, 1.3, 0, w, .16, d, { ...STEEL, col: [.75, .85, .95], bottom: 1 }); b.box(0, 1.46, 0, w, .3, d, { ...STEEL, col: [.85, .95, 1.05], taper: .05 }); } }),
  halberd: () => gear(b => { b.log([0, -.9, 0], [0, 1.35, 0], .03, .026, { ...WOODC, n: 4 }); b.box(0, 1.3, 0, .05, .5, .05, { ...STEEL, col: [.95, .97, 1], taper: .1 }); b.box(0, 1.02, .17, .025, .34, .26, { ...STEEL, col: [.85, .88, .95] }); b.box(0, 1.1, -.12, .025, .1, .16, STEEL); }),
  sword: () => gear(b => { b.log([0, -.12, 0], [0, .14, 0], .03, .03, { ...WOODC, n: 4 }); b.box(0, .12, 0, .05, .06, .32, TRIM); b.box(0, .18, 0, .03, .85, .1, { ...STEEL, col: [.9, .94, 1], taper: .45 }); }),
  mace: () => gear(b => { b.log([0, -.2, 0], [0, .72, 0], .032, .03, { ...WOODC, n: 4 }); b.log([0, .62, 0], [0, .92, 0], .12, .1, { ...DARK, col: [.2, .25, .32], n: 6 }); for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; b.log([Math.cos(a) * .08, .77, Math.sin(a) * .08], [Math.cos(a) * .24, .8, Math.sin(a) * .24], .04, .01, { ...STEEL, n: 3 }); } }),
  staff: () => gear(b => { b.log([0, -1.0, 0], [0, .85, 0], .035, .028, { ...T0, col: [.1, .1, .13], n: 5 }); for (let i = 0; i < 3; i++) { const a = i * TAU / 3; b.beam([Math.cos(a) * .03, .82, Math.sin(a) * .03], [Math.cos(a) * .17, 1.05, Math.sin(a) * .17], .03, .03, { ...T0, col: [.1, .1, .13] }); b.beam([Math.cos(a) * .17, 1.05, Math.sin(a) * .17], [Math.cos(a) * .06, 1.32, Math.sin(a) * .06], .03, .03, { ...T0, col: [.1, .1, .13] }); } b.log([0, .92, 0], [0, 1.08, 0], .03, .13, { ...GLOW, n: 5, open: 1 }); b.log([0, 1.08, 0], [0, 1.24, 0], .13, .02, { ...GLOW, n: 5 }); }),
  bow: () => gear(b => { const p = [[-.2, -.72], [-.02, -.5], [.1, -.2], [.12, 0], [.1, .2], [-.02, .5], [-.2, .72]]; for (let i = 1; i < 7; i++) b.beam([0, p[i - 1][1], p[i - 1][0]], [0, p[i][1], p[i][0]], .045, .045, { ...T0, col: i === 3 || i === 4 ? [.5, .32, .16] : [.32, .17, .08] }); }),
  arrow: () => gear(b => { b.box(0, 0, 0, .022, .82, .022, { ...T0, col: [.85, .78, .62] }); b.box(0, .82, 0, .05, .13, .05, { ...STEEL, taper: .05 }); b.box(0, 0, 0, .09, .16, .012, { ...T0, col: [1, 1, 1] }); b.box(0, 0, 0, .012, .16, .09, { ...T0, col: [1, 1, 1] }); }),
  hammer: () => gear(b => { b.log([0, -.12, 0], [0, .4, 0], .025, .025, { ...WOODC, n: 4 }); b.box(0, .36, 0, .1, .12, .26, STEEL); }),
  lance: () => gear(b => { b.log([0, -.95, 0], [0, -.15, 0], .035, .05, { ...T0, col: [.75, .7, .62], n: 6 }); b.log([0, .05, 0], [0, 2.3, 0], .055, .022, { ...T0, col: [.92, .9, .86], n: 6 }); b.log([0, -.12, 0], [0, .06, 0], .06, .17, { ...TRIM, n: 8 }); for (let i = 0; i < 4; i++) b.log([0, .35 + i * .42, 0], [0, .42 + i * .42, 0], .058 - i * .007, .056 - i * .007, { ...CLOTH, n: 6, open: 1 }); b.box(0, 2.28, 0, .07, .3, .07, { ...STEEL, col: [.95, .97, 1], taper: .05 }); }),
  tower: () => gear(b => { // tall horde shield, outer face +z
    const w = .74, h = 1.28; for (const s of [-1, 1]) { b.at(s * w * .245, 0, 0, s * .32); b.box(0, -.62, 0, w * .52, h, .05, { ...DARK, col: [.055, .08, .115], bottom: 1 }); b.box(0, -.62, .03, w * .5, .08, .03, STEEL); b.box(0, .58, .03, w * .5, .08, .03, STEEL); b.box(s * w * .23, -.6, .03, .06, h - .04, .03, STEEL); } b.at(); b.box(0, -.7, .045, .1, h + .18, .04, { ...STEEL, taper: .8 }); b.box(0, -.05, .06, .3, .3, .06, { ...CLOTH, col: [1.5, 1.5, 1.5], mid: 1 }); b.box(0, -.05, .1, .13, .13, .05, { ...GLOW, mid: 1 });
  }),
  kite: () => gear(b => { b.shield(0, 0, 0, .74, 0); for (let i = 0; i < b.m.length; i += 3) { const face = b.m[i] === 3; b.m[i] = b.m[i] === 4 ? 3 : 0; if (face) { b.c[i] = .74; b.c[i + 1] = .68; b.c[i + 2] = .56; } } b.box(0, -.02, .1, .12, .34, .05, { ...CLOTH, col: [2.3, 2.3, 2.3], mid: 1 }); b.box(0, .06, .1, .3, .11, .05, { ...CLOTH, col: [2.3, 2.3, 2.3], mid: 1 }); }),
  greatsword: () => gear(b => { b.log([0, -.38, 0], [0, .16, 0], .035, .035, { ...DARK, n: 5 }); b.box(0, -.46, 0, .1, .1, .1, TRIM); b.box(0, .14, 0, .1, .1, .62, { ...TRIM, taper: .8 }); b.box(0, .24, 0, .055, 1.55, .24, { ...T0, col: [.35, .5, .6], taper: .72 }); b.box(0, 1.79, 0, .04, .3, .172, { ...T0, col: [.5, .7, .8], taper: .05 }); b.box(0, .3, 0, .07, 1.35, .05, { ...GLOW, taper: .4 }); }),
  club: () => gear(b => { b.log([0, -.35, 0], [0, 1.05, 0], .06, .1, { ...T0, col: [.16, .13, .12], n: 6 }); b.log([0, .95, 0], [0, 1.5, 0], .16, .2, { ...T0, col: [.2, .32, .42], n: 6 }); for (let i = 0; i < 8; i++) { const a = i * 2.4, y = 1.02 + i * .055; b.log([Math.cos(a) * .12, y, Math.sin(a) * .12], [Math.cos(a) * .42, y + .1, Math.sin(a) * .42], .075, .012, { ...T0, col: [.5, .85, 1], n: 4 }); } }),
};
const helm = (b, o) => { // conical helmet around the head joint, gorget over the open neck
  b.log([0, -.34, .0], [0, -.2, .01], .23, .2, { ...o, n: 8 }); b.log([0, -.2, .01], [0, -.05, .01], .2, .12, { ...STEEL, n: 8, open: 1 });
  b.log([0, .12, .02], [0, .27, .01], .2, .17, { ...o, n: 9, open: 1 }); b.log([0, .27, .01], [0, .4, 0], .17, .03, { ...o, n: 9 }); b.log([0, .1, .02], [0, .15, .02], .212, .208, { ...STEEL, n: 9, open: 1 }); b.box(0, .0, .215, .03, .13, .02, STEEL); b.box(0, -.1, -.17, .3, .26, .05, o); for (const s of [-1, 1]) b.box(s * .185, -.06, -.06, .035, .22, .17, o);
};
const eyes = (b, y, z, w = .055, gap = .06) => { for (const s of [-1, 1]) b.box(s * gap, y, z, w, .035, .03, GLOW); };
const horns = (b, y, r, h, o) => { for (const s of [-1, 1]) { b.log([s * r, y, .02], [s * (r + h * .55), y + h * .35, .02], .05, .035, { ...o, n: 5, open: 1 }); b.log([s * (r + h * .55), y + h * .35, .02], [s * (r + h * .6), y + h, .05], .035, .005, { ...o, n: 5 }); } };

// ---- crowd kinds --------------------------------------------------------------
// h = drawn height, clips = frames; rigid parts get a matrix for every frame
const D = (x, y, z) => vec(x, y, z);
const legsStand = (P, k = 1) => { P.turn('LeftUpLeg', X, -16 * k); P.turn('LeftLeg', X, 14 * k); P.turn('RightUpLeg', X, 12 * k); P.turn('RightLeg', X, 8 * k); };
const strike = t => ({ wind: ss(0, .34, t) * (1 - ss(.36, .48, t)), hit: ss(.36, .48, t) * (1 - ss(.62, .98, t)) });
const L3 = (a, b, t) => a.clone().lerp(b, clamp(t));
const hang = (P, s, sway = 0) => { const n = s > 0 ? 'Left' : 'Right'; P.aim(n + 'Arm', n + 'ForeArm', D(s * .32, -.92, sway * .45)); P.aim(n + 'ForeArm', n + 'Hand', D(s * .12, -.85, .35 + sway * .4)); };
const KINDS = {
  grunt: {
    src: 'c_knight', h: 1.95, r: .34, dropHead: true, head: 1, skull: 1.32, base: HORDE.armor, tintK: 4.6, cloth: HORDE.cloak, glow: HORDE.eyes, trim: 0x2f93a3, clips: { idle: 12, walk: 16, attack: 16 },
    onHead: b => { helm(b, { ...STEEL, col: [.09, .125, .17] }); eyes(b, .055, .2, .06, .062); }, body: (b, P) => pauldrons(b, P), cloak: { len: 1.32, w: .3, flare: .55 }, weapon: 'spear',
    pose(P, c, t) {
      const br = Math.sin(t * TAU);
      if (c === 'attack') { const { wind, hit } = strike(t); legsStand(P, 1.2 + hit); P.turn('Spine02', Y, -24 * wind + 22 * hit); P.turn('Spine02', X, 6 + 14 * hit); P.aim('RightArm', 'RightForeArm', L3(L3(D(-.4, -.8, .1), D(-.45, -.35, -.85), wind), D(-.25, -.25, .95), hit)); P.aim('RightForeArm', 'RightHand', D(-.02, -.02 - .1 * hit, 1)); hang(P, 1, .5); return { dir: L3(D(.08, .5, .85), D(.03, -.1, 1), wind + hit) }; }
      if (c === 'idle') { legsStand(P, .7); P.turn('Spine02', X, 3 + br); } else P.turn('Spine02', X, 7);
      const s = c === 'walk' ? Math.sin(t * TAU) * .12 : br * .03; P.aim('RightArm', 'RightForeArm', D(-.42, -.85, .12 + s)); P.aim('RightForeArm', 'RightHand', D(-.05, .12 + s, 1)); if (c === 'idle') hang(P, 1);
      return { dir: D(.1, .62 + s * .5, .78) };
    },
  },
  shield: {
    src: 'c_knight', h: 2.1, r: .42, wide: 1.12, head: 1.05, base: HORDE.armor, tintK: 4.2, cloth: HORDE.cloak2, glow: HORDE.eyes, trim: 0x4b8fc4, clips: { idle: 12, walk: 16, attack: 16 },
    onHead: b => { eyes(b, .1, .19, .07, .055); horns(b, .2, .13, .34, { ...T0, col: [.62, .66, .62] }); }, body: (b, P) => pauldrons(b, P, 1.2), cloak: { len: 1.25, w: .32, flare: .45 }, weapon: 'mace', shield: 'tower',
    pose(P, c, t) {
      const w = c === 'walk' ? Math.sin(t * TAU) * .06 : 0, { wind, hit } = c === 'attack' ? strike(t) : { wind: 0, hit: 0 }; if (c !== 'walk') legsStand(P, 1.2); P.turn('Spine02', X, 9 + 10 * hit); P.turn('Spine02', Y, -14 * wind + 16 * hit);
      P.aim('LeftArm', 'LeftForeArm', D(.45, -.7, .55)); P.aim('LeftForeArm', 'LeftHand', D(-.35, .1 + w, .95));
      P.aim('RightArm', 'RightForeArm', L3(L3(D(-.6, -.75, .05), D(-.55, .75, -.3), wind), D(-.25, -.1, .95), hit)); P.aim('RightForeArm', 'RightHand', L3(L3(D(-.2, .15 + w, 1), D(-.1, .9, -.35), wind), D(0, -.45, .9), hit));
      return { dir: L3(L3(D(-.1, .85, .35), D(-.05, .5, -.85), wind), D(.1, -.05, 1), hit), shDir: D(0, 1, -.05), shFront: D(-.05 + w * .5, 0, 1) };
    },
  },
  necro: {
    src: 'c_necro', h: 2.1, r: .34, head: 1.12, base: 0xffffff, tintK: 1, cloth: 0x0f5c74, glow: 0x6ffcff, trim: 0x5fd0de, clips: { idle: 12, walk: 16, attack: 16 }, weapon: 'staff', onHead: b => eyes(b, .06, .15, .05, .045),
    pose(P, c, t) {
      const { wind, hit } = c === 'attack' ? strike(t) : { wind: 0, hit: 0 }, br = Math.sin(t * TAU) * .05; if (c !== 'walk') { P.turn('LeftUpLeg', X, -8); P.turn('RightUpLeg', X, 6); } P.turn('Spine02', X, 8 - 14 * wind + 12 * hit);
      P.aim('RightArm', 'RightForeArm', L3(L3(D(-.6, -.55, .45), D(-.6, .55, .3), wind), D(-.3, .15, .95), hit)); P.aim('RightForeArm', 'RightHand', L3(L3(D(-.15, .25 + br, .95), D(-.2, 1, .15), wind), D(-.05, .1, 1), hit));
      P.aim('LeftArm', 'LeftForeArm', L3(D(.55, -.7, .4), D(.7, .4, .5), wind + hit)); P.aim('LeftForeArm', 'LeftHand', L3(D(.1, .2 - br, 1), D(.2, .75, .6), wind + hit));
      return { dir: L3(D(-.04, 1, .08), D(-.02, .8, .6), hit), fix: 1 };
    },
  },
  runner: {
    src: 'c_wolf', h: 1.28, r: .4, base: 0xffffff, tintK: 1.7, cloth: HORDE.cloak, glow: 0x5ff4ff, trim: 0x5ff4ff, clips: { idle: 12, walk: 16, attack: 16 }, beast: true,
    pose(P, c, t) {
      const B = P.b, leg = (n, ph, front) => { const p = (t + ph) * TAU, g = c === 'walk' ? 1 : 0, sw = Math.sin(p) * (front ? 38 : 40) * g, l = Math.max(0, -Math.cos(p)) ** 1.4 * g; P.turn(n + 0, X, sw * .55); P.turn(n + 1, X, sw * .55 + (front ? -28 : 34) * l); P.turn(n + 2, X, (front ? 62 : -58) * l); P.turn(n + 3, X, (front ? 24 : 36) * l); };
      leg('fl', 0, 1); leg('fr', .12, 1); leg('hl', .52, 0); leg('hr', .42, 0);
      const { wind, hit } = c === 'attack' ? strike(t) : { wind: 0, hit: 0 }, w = c === 'walk' ? Math.sin(t * TAU) : 0, br = Math.sin(t * TAU);
      P.turn('pelvis0', X, w * 9 - 10 * wind + 6 * hit); for (const n of ['sp0', 'sp1']) P.turn(n, X, -w * 7 - 7 * hit); for (const n of ['nk0', 'nk1']) P.turn(n, X, (c === 'walk' ? 12 + w * 5 : c === 'idle' ? 6 + br * 2 : -16 * wind + 16 * hit)); for (let i = 0; i < 5; i++) { P.turn('tl' + i, X, c === 'walk' ? -9 : 4); P.turn('tl' + i, Y, Math.sin(t * TAU - i * .7) * 7); }
      if (c === 'attack') { for (const n of ['fl', 'fr']) { P.turn(n + 0, X, -46 * hit + 12 * wind); P.turn(n + 2, X, 30 * hit); } }
      return { y: c === 'walk' ? Math.max(0, Math.sin((t + .1) * TAU)) * .14 : .1 * hit, z: hit * .35 };
    },
  },
  archer: {
    src: 'c_archer', dropHead: true, h: 1.9, r: .3, head: 1.12, base: 0xffffff, tintK: 1.3, cloth: DEF_LOOK.hood, glow: 0xffd27a, trim: DEF_LOOK.trim, ally: true, clips: { idle: 12, walk: 16, attack: 18 }, weapon: 'bow', off: 'Left', arrow: 1,
    onHead: b => { const C = { ...CLOTH, col: [1, .96, .96] }, S = { ...C, n: 10, open: 1 }; b.log([0, -.1, -.05], [0, .06, -.045], .19, .18, S); b.log([0, .06, -.045], [0, .16, -.03], .18, .175, S); b.log([0, .15, -.02], [0, .23, -.04], .18, .13, S); b.log([0, .23, -.04], [0, .3, -.09], .13, .065, S); b.log([0, .28, -.085], [0, .29, -.2], .075, .01, { ...C, n: 6 }); const F = { ...T0, col: [.42, .24, .15], n: 8 }; b.log([0, -.08, .045], [0, .05, .06], .1, .145, { ...F, open: 1 }); b.log([0, .05, .06], [0, .17, .04], .145, .09, F); b.box(0, .03, .195, .035, .06, .035, F); b.log([0, .155, -.022], [0, .2, -.028], .19, .165, { ...TRIM, n: 10, open: 1 }); b.box(.17, .16, -.06, .02, .34, .07, { ...TRIM, taper: .4 }); for (const s of [-1, 1]) b.box(s * .055, .075, .187, .035, .025, .02, { ...T0, col: [.02, .02, .02] }); },
    body: (b, P) => { const n = P.pos('neck'); b.log([n.x, n.y - .16, n.z], [n.x, n.y + .04, n.z], .27, .17, { ...CLOTH, col: [.95, .9, .9], n: 9, open: 1 }); const s = P.pos('Spine01'); b.beam([s.x - .12, s.y - .1, s.z - .2], [s.x + .16, s.y + .42, s.z - .24], .13, .13, { ...T0, col: [.3, .17, .09] }); for (let i = 0; i < 4; i++) b.beam([s.x + .1 + i * .025, s.y + .4, s.z - .2 - (i % 2) * .05], [s.x + .17 + i * .03, s.y + .58, s.z - .23 - (i % 2) * .05], .025, .05, { ...T0, col: [.95, .92, .85] }); b.beam([s.x - .26, s.y + .3, s.z + .14], [s.x + .2, s.y - .16, s.z + .15], .06, .03, { ...T0, col: [.26, .15, .08] }); },
    pose(P, c, t) {
      if (c === 'attack') {
        const up = ss(0, .22, t) * (1 - ss(.82, 1, t)), pull = ss(.18, .5, t) * (1 - ss(.55, .6, t)), rec = ss(.55, .6, t) * (1 - ss(.65, .85, t)); legsStand(P, 1.5); P.turn('Spine02', Y, -52 * up); P.turn('neck', Y, 46 * up); P.turn('Spine02', X, -3 * up);
        P.aim('LeftArm', 'LeftForeArm', L3(D(.4, -.85, .3), D(.12, .06, 1), up)); P.aim('LeftForeArm', 'LeftHand', L3(D(.1, -.5, .85), D(.02, .06, 1), up));
        P.aim('RightArm', 'RightForeArm', L3(L3(D(-.35, -.9, .1), D(-.35, .0, .75), up), D(-.75, .12, -.65), Math.max(pull, rec))); P.aim('RightForeArm', 'RightHand', L3(L3(D(-.1, -.6, .8), D(.42, .05, .9), up), D(.62, .06, .75), Math.max(pull, rec * .6)));
        return { dir: L3(D(.0, .75, .65), D(-.1, 1, -.03), up), front: L3(D(.3, -.6, .7), D(.02, .06, 1), up), arrow: t > .1 && t < .56 ? up : 0, pull };
      }
      const s = c === 'walk' ? Math.sin(t * TAU) * .2 : Math.sin(t * TAU) * .03; if (c === 'idle') { legsStand(P, .6); P.turn('Spine02', X, 2 + s * 20); } else P.turn('Spine02', X, 8);
      P.aim('LeftArm', 'LeftForeArm', D(.45, -.82, .2 - s * .5)); P.aim('LeftForeArm', 'LeftHand', D(.1, -.25, .95)); if (c === 'idle') hang(P, -1); return { dir: D(.18, .72, .68), front: D(.1, -.7, .7) };
    },
  },
  knight: {
    src: 'c_guard', h: 2.05, r: .36, head: 1.1, wide: 1.06, base: 0xffffff, tintK: 1.05, cloth: DEF_LOOK.cape, glow: 0xffe2a0, trim: DEF_LOOK.trim, ally: true, clips: { idle: 12, walk: 16, attack: 16 }, weapon: 'sword', shield: 'kite', cloak: { len: .82, w: .25, flare: .34 },
    onHead: b => { const o = { ...STEEL, col: [.4, .42, .47] }; b.log([0, -.05, .02], [0, .2, .02], .18, .18, { ...o, n: 8, open: 1 }); b.log([0, .2, .02], [0, .33, .02], .18, .06, { ...o, n: 8 }); b.box(0, .07, .185, .26, .035, .03, { ...T0, col: [.03, .03, .04] }); b.box(0, -.05, .19, .04, .3, .03, TRIM); for (let i = 0; i < 4; i++) b.box(0, .29 - i * .035, .05 - i * .085, .05, .13 - i * .015, .09, { ...CLOTH, col: [2.2, 2.2, 2.2] }); },
    body: (b, P) => { pauldrons(b, P, 1, { ...STEEL, col: [.4, .42, .47] }, TRIM); const h = P.pos('Hips'); b.box(h.x, h.y - .42, h.z + .17, .3, .5, .02, { ...CLOTH, taper: .9 }); b.box(h.x, h.y - .44, h.z + .165, .34, .05, .025, TRIM); },
    pose(P, c, t) { const p = KINDS.shield.pose(P, c, t); P.turn('Spine02', X, -5); p.shFront = D(.15, 0, 1); return p; },
  },
  smith: { src: 'c_smith', h: 1.86, r: .3, head: 1.1, base: 0xffffff, tintK: 1, cloth: DEF_LOOK.hood, glow: 0xffb347, trim: DEF_LOOK.trim, ally: true, clips: { idle: 12, walk: 16, attack: 16 }, weapon: 'hammer', pose(P, c, t) { const { wind, hit } = c === 'attack' ? strike(t) : { wind: 0, hit: 0 }; if (c !== 'walk') legsStand(P, .8); P.turn('Spine02', X, 10 - 6 * wind + 10 * hit); P.aim('LeftArm', 'LeftForeArm', D(.3, -.75, .55)); P.aim('LeftForeArm', 'LeftHand', D(-.35, -.1, .9)); P.aim('RightArm', 'RightForeArm', L3(L3(D(-.35, -.85, .25), D(-.5, .5, -.1), wind), D(-.2, -.45, .85), hit)); P.aim('RightForeArm', 'RightHand', L3(L3(D(-.1, -.2, .95), D(-.1, 1, -.1), wind), D(.05, -.45, .9), hit)); return { dir: L3(L3(D(0, .7, .7), D(0, .5, -.85), wind), D(.1, .15, 1), hit) }; } },
};
const ALIAS = { wolf: 'runner', necromancer: 'necro', guard: 'knight', shieldbearer: 'shield', skeleton: 'grunt', bow: 'archer' };
const CLIP_ALIAS = { shoot: 'attack', run: 'walk', stand: 'idle', cast: 'attack' };
function pauldrons(b, P, k = 1, o = { ...STEEL, col: [.1, .135, .18] }, e = STEEL) { for (const s of ['Left', 'Right']) { const p = P.pos(s + 'Arm'), g = s === 'Left' ? 1 : -1; b.log([p.x + g * .07, p.y - .07, p.z], [p.x + g * .02, p.y + .07 * k, p.z], .165 * k, .125 * k, { ...o, n: 8, open: 1 }); b.log([p.x + g * .02, p.y + .07 * k, p.z], [p.x - g * .01, p.y + .14 * k, p.z], .125 * k, .03, { ...o, n: 8 }); b.log([p.x + g * .085, p.y - .11, p.z], [p.x + g * .07, p.y - .065, p.z], .175 * k, .175 * k, { ...e, n: 8, open: 1 }); } }

const CC = 9, CR = 6; // cloak grid
function cloakVerts(P, k, clip, t, out) {
  const l = P.pos('LeftArm'), r = P.pos('RightArm'), m = l.clone().add(r).multiplyScalar(.5), sx = l.clone().sub(r).normalize(), bk = vec(-sx.z, 0, sx.x).normalize(); if (bk.z > 0) bk.negate(); // away from the chest
  const fl = k.flare * (clip === 'walk' ? 1 : clip === 'attack' ? .62 : .28), am = clip === 'walk' ? .1 : .035; let i = 0;
  for (let y = 0; y <= CR; y++) for (let x = 0; x <= CC; x++) {
    const v = y / CR, c = x / CC * 2 - 1, wd = k.w * (1.02 + v * 1.0), w = am * v * (Math.sin(TAU * (t - v * .75) + c * 1.7) + .5 * Math.sin(TAU * (2 * t - v) - c * 3)), fold = Math.cos(c * Math.PI * 3.5) * (.018 + .05 * v);
    const back = .13 * (1 - c * c) + .1 + (fl * v * (.55 + .45 * v)) * (1 - .3 * c * c) + w + fold - (1 - v) * .06 * c * c, dn = v * k.len * (1 - .16 * fl * v) - .09 * (1 - Math.abs(c)) * (1 - v) - .03;
    out[i++] = m.x + sx.x * c * wd + bk.x * back; out[i++] = m.y - dn; out[i++] = m.z + sx.z * c * wd * .4 + bk.z * back;
  }
}
const srgb = v => v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4);

/** Bakes one kind: geometry + float texture with position and packed normal for every frame */
function bakeKind(def, lib, low) {
  const g = lib.gltf[def.src], scene = cloneSkinned(g.scene), root = new THREE.Group(); root.add(scene); const P = new Poser(root);
  const meshes = []; scene.traverse(o => { if (o.isSkinnedMesh) { o.frustumCulled = false; meshes.push(o); } }); const sm = meshes[0], lodM = meshes[1];
  const mix = new THREE.AnimationMixer(scene), wclip = g.animations.find(a => a.name === 'walk'), act = wclip && mix.clipAction(wclip); if (act) act.play();
  root.updateMatrixWorld(true);
  const ge = sm.geometry, nB = ge.attributes.position.count, at = n => { const a = ge.attributes[n], o = new Float32Array(nB * a.itemSize), get = ['getX', 'getY', 'getZ', 'getW']; for (let i = 0; i < nB; i++) for (let k = 0; k < a.itemSize; k++) o[i * a.itemSize + k] = a[get[k]](i); return o; };
  const bp = at('position'), bn = at('normal'), bc = at('color'), bj = at('skinIndex'), bw = at('skinWeight'), names = sm.skeleton.bones.map(b => b.name);
  let idx = Array.from((low && lodM ? lodM : sm).geometry.index.array); if (low && lodM && lodM.geometry.attributes.position.count !== nB) idx = Array.from(ge.index.array);
  if (def.dropHead) { const hd = i => { let k = 0; for (let q = 1; q < 4; q++) if (bw[i * 4 + q] > bw[i * 4 + k]) k = q; return names[bj[i * 4 + k]] === 'Head'; }; const o = []; for (let i = 0; i < idx.length; i += 3) if (!(hd(idx[i]) && hd(idx[i + 1]) && hd(idx[i + 2]))) o.push(idx[i], idx[i + 1], idx[i + 2]); idx = o; }
  // vertex colours: sRGB bytes -> linear, a = glow
  const col = [], kind = [], base = new THREE.Color(def.base); for (let i = 0; i < nB; i++) { const gl = bc[i * 4 + 3] > .5; for (let k = 0; k < 3; k++) { const v = srgb(bc[i * 4 + k]); col.push(gl ? v : v * [base.r, base.g, base.b][k] * (def.tintK || 1) * (def.base === 0xffffff ? 1 : 2.4)); } kind.push(gl ? 2 : 0); }
  // rigid parts: {pos, nrm, mat(frame) }
  const parts = []; let nV = nB;
  const addPart = (b, mat) => { if (!b.p.length) return; const k = { p: b.p, n: b.n, mat }; for (let i = 0; i < b.p.length / 3; i++) { col.push(b.c[i * 3], b.c[i * 3 + 1], b.c[i * 3 + 2]); kind.push(b.m[i * 3]); } for (const i of b.i) idx.push(i + nV); nV += b.p.length / 3; parts.push(k); };
  const inv = {}; const delta = n => { if (!inv[n]) return null; return new M4().multiplyMatrices(P.b[n].matrixWorld, inv[n]); };
  let heights = [1e9, -1e9]; { const v = vec(0, 0, 0), B = sm.skeleton; B.update(); for (let i = 0; i < nB; i++) { v.set(bp[i * 3], bp[i * 3 + 1], bp[i * 3 + 2]); sm.applyBoneTransform(i, v); heights[0] = Math.min(heights[0], v.y); heights[1] = Math.max(heights[1], v.y); } }
  const S = def.h / (heights[1] - heights[0]), hipX = def.beast ? 0 : P.pos('Hips').x, hipZ = def.beast ? 0 : P.pos('Hips').z;
  if (!def.beast) {
    for (const n of ['Head', 'Spine02', 'Spine01', 'Spine']) if (P.b[n]) inv[n] = P.b[n].matrixWorld.clone().invert();
    const hp = P.pos('Head');
    if (def.skull) { const sk = lib.skull(), b = gear(() => { }); for (let i = 0; i < sk.p.length; i++) b.p.push(sk.p[i] * def.skull); b.n = sk.n; for (let i = 0; i < sk.c.length; i++) b.c.push(sk.c[i]); for (let i = 0; i < sk.p.length / 3; i++) b.m.push(0, 0, 0); b.i = sk.i; for (let i = 0; i < b.p.length; i += 3) { b.p[i] += hp.x; b.p[i + 1] += hp.y; b.p[i + 2] += hp.z; } addPart(b, () => delta('Head')); }
    if (def.onHead) { const b = gear(def.onHead); for (let i = 0; i < b.p.length; i += 3) { b.p[i] += hp.x; b.p[i + 1] += hp.y; b.p[i + 2] += hp.z; } addPart(b, () => delta('Head')); }
    if (def.body) { const b = gear(q => def.body(q, P)); addPart(b, () => delta(P.b.Spine && P.b.Spine.children.length > 1 ? 'Spine' : 'Spine02')); }
  }
  let F = {}; // values of the current frame
  const hand = def.off || 'Right';
  if (def.weapon) addPart(GEAR[def.weapon](), () => { const p = P.pos(hand + 'Hand'); if (F.fix) p.y = Math.max(p.y, 1.0); return along(p, F.dir || Y, F.front || Z); });
  if (def.shield) addPart(GEAR[def.shield](), () => { const p = P.pos('LeftHand').addScaledVector(F.shFront, .1); return along(p, F.shDir, F.shFront); });
  if (def.arrow) addPart(GEAR.arrow(), () => { const k = F.arrow > .4 ? 1 : .0001, h = P.pos('LeftHand'), r = P.pos('RightHand'), d = h.clone().sub(r).normalize(); return along(k === 1 ? r : h, d, Y, k); });
  let ck = -1; if (def.cloak) { ck = nV; const n = CC + 1; for (let y = 0; y <= CR; y++) for (let x = 0; x <= CC; x++) { const c = x / CC * 2 - 1, f = (.78 + .38 * Math.cos(c * Math.PI * 3.5)) * (.72 + .4 * y / CR), h = y === CR || x === 0 || x === CC; col.push(f, f, f); kind.push(h ? 3 : 1); } for (let y = 0; y < CR; y++) for (let x = 0; x < CC; x++) { const a = nV + y * n + x; idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); } nV += n * (CR + 1); }
  // frames
  const clips = {}; let nF = 0; for (const c in def.clips) { clips[c] = [nF, def.clips[c]]; nF += def.clips[c]; }
  const W = 1024, H = Math.ceil(nF * nV / W), data = new Float32Array(W * H * 4), pos = new Float32Array(nV * 3), nor = new Float32Array(nV * 3), cl = new Float32Array((CC + 1) * (CR + 1) * 3), bm = new Float32Array(names.length * 16), fu = new Float32Array(1), v = vec(0, 0, 0); let o = 0, maxR = 0, first = null;
  for (const c in clips) for (let f = 0; f < clips[c][1]; f++) {
    const t = f / clips[c][1]; P.reset(); if (act && c === 'walk') { act.time = t * wclip.duration; mix.update(0); }
    if (def.head && P.b.Head) P.b.Head.scale.multiplyScalar(def.head);
    F = def.pose(P, c, t) || {}; root.updateMatrixWorld(true);
    sm.skeleton.bones.forEach((b, i) => { _m.multiplyMatrices(b.matrixWorld, sm.skeleton.boneInverses[i]); _m.toArray(bm, i * 16); });
    const hx = def.beast ? 0 : P.pos('Hips').x - hipX, hz = def.beast ? 0 : P.pos('Hips').z - hipZ;
    for (let i = 0; i < nB; i++) { let x = 0, y = 0, z = 0, a = 0, b = 0, d = 0; const px = bp[i * 3], py = bp[i * 3 + 1], pz = bp[i * 3 + 2], qx = bn[i * 3], qy = bn[i * 3 + 1], qz = bn[i * 3 + 2]; for (let k = 0; k < 4; k++) { const w = bw[i * 4 + k]; if (w < .004) continue; const m = bj[i * 4 + k] * 16; x += w * (bm[m] * px + bm[m + 4] * py + bm[m + 8] * pz + bm[m + 12]); y += w * (bm[m + 1] * px + bm[m + 5] * py + bm[m + 9] * pz + bm[m + 13]); z += w * (bm[m + 2] * px + bm[m + 6] * py + bm[m + 10] * pz + bm[m + 14]); a += w * (bm[m] * qx + bm[m + 4] * qy + bm[m + 8] * qz); b += w * (bm[m + 1] * qx + bm[m + 5] * qy + bm[m + 9] * qz); d += w * (bm[m + 2] * qx + bm[m + 6] * qy + bm[m + 10] * qz); } pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z; nor[i * 3] = a; nor[i * 3 + 1] = b; nor[i * 3 + 2] = d; }
    let k = nB * 3; for (const p of parts) { const e = p.mat().elements; for (let i = 0; i < p.p.length; i += 3) { const x = p.p[i], y = p.p[i + 1], z = p.p[i + 2], a = p.n[i], b = p.n[i + 1], d = p.n[i + 2]; for (let r = 0; r < 3; r++) { pos[k + r] = e[r] * x + e[4 + r] * y + e[8 + r] * z + e[12 + r]; nor[k + r] = e[r] * a + e[4 + r] * b + e[8 + r] * d; } k += 3; } }
    if (ck >= 0) { cloakVerts(P, def.cloak, c, t, cl); pos.set(cl, ck * 3); const n = CC + 1; for (let y = 0; y <= CR; y++) for (let x = 0; x <= CC; x++) { const q = (yy, xx) => (clamp(yy, 0, CR) * n + clamp(xx, 0, CC)) * 3, a = q(y, x + 1), b = q(y, x - 1), d = q(y + 1, x), e = q(y - 1, x), ux = cl[a] - cl[b], uy = cl[a + 1] - cl[b + 1], uz = cl[a + 2] - cl[b + 2], wx = cl[d] - cl[e], wy = cl[d + 1] - cl[e + 1], wz = cl[d + 2] - cl[e + 2], j = (ck + y * n + x) * 3; nor[j] = wy * uz - wz * uy; nor[j + 1] = wz * ux - wx * uz; nor[j + 2] = wx * uy - wy * ux; } }
    const wd = def.wide || 1;
    for (let i = 0; i < nV; i++) { const x = (pos[i * 3] - hipX - hx) * S * wd, y = (pos[i * 3 + 1] - heights[0] + (F.y || 0)) * S, z = (pos[i * 3 + 2] - hipZ - hz + (F.z || 0)) * S * wd; let a = nor[i * 3], b = nor[i * 3 + 1], d = nor[i * 3 + 2]; const l = Math.hypot(a, b, d) || 1; data[o++] = x; data[o++] = y; data[o++] = z; data[o++] = Math.round((a / l * .5 + .5) * 255) + Math.round((b / l * .5 + .5) * 255) * 256 + Math.round((d / l * .5 + .5) * 255) * 65536; if (y > maxR) maxR = y; }
    if (!first) first = data.slice(0, nV * 4);
  }
  mix.stopAllAction(); mix.uncacheRoot(scene);
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType); tex.needsUpdate = true;
  const geo = new THREE.BufferGeometry(), pp = new Float32Array(nV * 3); for (let i = 0; i < nV; i++) for (let k = 0; k < 3; k++) pp[i * 3 + k] = first[i * 4 + k];
  geo.setAttribute('position', new THREE.BufferAttribute(pp, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(nV * 3).fill(64), 3, true)); geo.setAttribute('aCol', new THREE.BufferAttribute(new Float32Array(col), 3)); geo.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array(kind), 1)); geo.setIndex(new THREE.BufferAttribute(new Uint16Array(idx), 1));
  return { geo, tex, clips, nV, tris: idx.length / 3 };
}

const CV = `attribute vec3 aCol; attribute float aKind; attribute vec4 iPos; attribute vec4 iAnim; attribute vec4 iTint; attribute float iFlash;
uniform highp sampler2D uVat; uniform int uNV; uniform vec3 uCloth,uTrim,uGlow; varying vec3 vCol; varying vec4 vFx; varying vec3 vLoc;
vec4 rzF(float f){ int i=int(f+.5)*uNV+gl_VertexID; return texelFetch(uVat,ivec2(i&1023,i>>10),0); }
vec3 rzUn(float w){ float b=floor(w/65536.); w-=b*65536.; float g=floor(w/256.); return vec3(w-g*256.,g,b)/127.5-1.; }
vec3 rzPos,rzNor; void rzVat(){ vec4 a=rzF(iAnim.x),b=rzF(iAnim.y); vec3 p=mix(a.xyz,b.xyz,iAnim.z),n=rzUn(iAnim.z<.5?a.w:b.w); vLoc=p; float die=iTint.w;
 if(die>0.){ float g=min(1.,die*1.7); g=g*g*1.5; float c=cos(g),s=sin(g); p=vec3(p.x,p.y*c+p.z*s,-p.y*s+p.z*c); n=vec3(n.x,n.y*c+n.z*s,-n.y*s+n.z*c); p.y+=.12*sin(min(1.,die*1.7)*3.14)-max(0.,die-.65)*.5; }
 float c=cos(iPos.w),s=sin(iPos.w); p*=iAnim.w; rzPos=vec3(p.x*c+p.z*s,p.y,-p.x*s+p.z*c)+iPos.xyz; rzNor=vec3(n.x*c+n.z*s,n.y,-n.x*s+n.z*c); }`;
/** Up to max animated units in one draw call. */
export class InstancedCrowd {
  constructor(kind, max, bake, def, opt = {}) {
    this.kind = kind; this.max = max; this.clips = bake.clips; this.count = 0; this.height = def.h; this.radius = def.r; this.ghost = !!opt.ghost;
    const g = new THREE.InstancedBufferGeometry(); g.index = bake.geo.index; for (const n in bake.geo.attributes) g.setAttribute(n, bake.geo.attributes[n]);
    const mk = (n, s) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * s), s); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, a); return a; };
    this.aP = mk('iPos', 4); this.aA = mk('iAnim', 4); this.aT = mk('iTint', 4); this.aF = mk('iFlash', 1); g.instanceCount = 0; this.geometry = g;
    const u = this.u = { uVat: { value: bake.tex }, uNV: { value: bake.nV }, uCloth: { value: new THREE.Color(def.cloth) }, uTrim: { value: new THREE.Color(def.trim) }, uGlow: { value: new THREE.Color(def.glow) } }; this.def = def;
    const gh = this.ghost, m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, transparent: gh, opacity: gh ? .62 : 1, depthWrite: true });
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + CV).replace('#include <beginnormal_vertex>', 'rzVat(); vec3 objectNormal=rzNor;').replace('#include <begin_vertex>', `vec3 transformed=rzPos; vFx=vec4(aKind,iTint.w,iFlash,0.);
        vCol=aKind>2.5?uTrim*aCol*1.15:aKind>1.5?uGlow:aKind>.5?uCloth*aCol*1.15:aCol; if(aKind<1.5||aKind>2.5) vCol*=iTint.rgb;`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vCol; varying vec4 vFx; varying vec3 vLoc;\n${NOISE}`)
        .replace('#include <color_fragment>', `diffuseColor.rgb=${gh ? 'vec3(.92,.95,1.)*(.75+.5*dot(vCol,vec3(.33)))' : 'vCol'}; if(vFx.y>.3){ float h=rzN(vLoc.xy*16.+vLoc.z*9.); float k=(vFx.y-.3)*1.45; if(h<k) discard; diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.7,.9,1.),smoothstep(k+.22,k,h)); }`)
        .replace('#include <opaque_fragment>', `{ float rim=pow(1.-clamp(abs(dot(normal,normalize(vViewPosition))),0.,1.),3.); outgoingLight+=(diffuseColor.rgb*.8+vec3(.05,.06,.08))*rim*.9; }
        if(vFx.x>1.5&&vFx.x<2.5) outgoingLight=vCol*1.7; ${gh ? 'outgoingLight+=vec3(.25,.28,.33);' : ''} if(vFx.z>.01) outgoingLight+=(diffuseColor.rgb*1.6+vec3(.10,.13,.16)+vec3(.5,.6,.7)*pow(1.-clamp(abs(dot(normal,normalize(vViewPosition))),0.,1.),2.))*vFx.z;\n#include <opaque_fragment>`);
    }; m.customProgramCacheKey = () => 'rzCrowd' + gh; this.material = m;
    const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }); d.onBeforeCompile = s => { Object.assign(s.uniforms, u); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + CV).replace('#include <begin_vertex>', 'rzVat(); vec3 transformed=rzPos; vFx=vec4(0.); vCol=vec3(0.);'); }; d.customProgramCacheKey = () => 'rzCrowdD';
    this.mesh = new THREE.Mesh(g, m); this.mesh.customDepthMaterial = d; this.mesh.frustumCulled = false; this.mesh.castShadow = !gh; this.mesh.receiveShadow = !gh; this.mesh.name = 'crowd-' + kind; this.mesh.renderOrder = gh || def.ally ? 3 : 0; if (opt.look) this.setSkin(opt.look);
    this._ids = ['idle', 'walk', 'attack']; this._c = new THREE.Color();
  }
  begin() { this.count = 0; }
  /** clip: 'idle' | 'walk' | 'attack' | 'shoot' or 0..2; phase in cycles; tint: hex, Color or null; die, flash 0..1 */
  add(x, y, z, yaw = 0, phase = 0, clip = 1, scale = 1, tint = null, die = 0, flash = 0) {
    const i = this.count; if (i >= this.max) return -1; this.count++;
    const c = this.clips[typeof clip === 'number' ? this._ids[clip > 2 ? 2 : clip] : clip] || this.clips[CLIP_ALIAS[clip]] || this.clips.idle; let p = phase - Math.floor(phase); if (!(p >= 0)) p = 0; const f = p * c[1], a = Math.floor(f) % c[1];
    const P = this.aP.array, A = this.aA.array, T = this.aT.array, j = i * 4; P[j] = x; P[j + 1] = y; P[j + 2] = z; P[j + 3] = yaw; A[j] = c[0] + a; A[j + 1] = c[0] + (a + 1) % c[1]; A[j + 2] = f - Math.floor(f); A[j + 3] = scale;
    if (tint === null || tint === undefined || tint === 0xffffff) T[j] = T[j + 1] = T[j + 2] = 1; else { const q = tint.isColor ? tint : this._c.set(tint); T[j] = q.r; T[j + 1] = q.g; T[j + 2] = q.b; } T[j + 3] = die; this.aF.array[i] = flash; return i;
  }
  end() { const n = this.count; this.geometry.instanceCount = n; this.mesh.visible = n > 0; if (!n) return; for (const [a, s] of [[this.aP, 4], [this.aA, 4], [this.aT, 4], [this.aF, 1]]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * s); a.needsUpdate = true; } }
  setSkin(look) {
    if (!this.def.ally || !look) return; const l = { ...DEF_LOOK, ...look }, c = this.u.uCloth.value, t = this.u.uTrim.value, h = {}; t.set(l.hood).getHSL(h);
    if (this.kind === 'knight') { c.set(l.cape).multiplyScalar(.3); t.set(l.trim).multiplyScalar(.42); } else { c.set(h.h > .4 && h.h < .85 ? 0x8b8e98 : 0x94704c).lerp(t, .08); t.set(l.cape); }
  }
  dispose() { this.geometry.dispose(); this.material.dispose(); }
}

// ---- heroes -------------------------------------------------------------------
const flashPatch = (m, u, own = 0, rim = null) => chain(m, 'F' + own + (rim || ''), s => { s.uniforms.uFlash = u; s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec2 uFlash;').replace('#include <opaque_fragment>', `{ float rim=pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.); outgoingLight+=diffuseColor.rgb*(rim*.7+${own.toFixed(2)}+uFlash.x*1.6)+vec3(.5,.6,.7)*rim*uFlash.x; ${rim ? `outgoingLight+=vec3(${rim.join()})*pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),2.2);` : ''} }\n#include <opaque_fragment>`).replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif(uFlash.y>.02&&fract(sin(dot(floor(gl_FragCoord.xy/3.),vec2(12.9,78.2)))*43758.5)<uFlash.y) discard;'); });
/** The horse and the rider of the lord. No rim and hardly any light of their own: the form comes from the sun and from a cool shade below.
 *  horse: colours of the vertices (paintHorse) on a calmer white; rider: dark grey of the texture -> bright steel, brown borders -> gold */
const formPatch = (m, u, kind, trim) => chain(m, 'L' + kind, s => {
  s.uniforms.uFlash = u; s.uniforms.uNight = U.uNight; s.uniforms.uTrimC = trim; const horse = kind === 'horse';
  s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec2 uFlash; uniform float uNight; uniform vec3 uTrimC;')
    .replace('#include <color_fragment>', horse ? '#include <color_fragment>\ndiffuseColor.rgb*=vec3(1.3,1.28,1.26);' : `#include <color_fragment>
    { vec3 c=diffuseColor.rgb; float l=dot(c,vec3(.3,.59,.11)), mx=max(c.r,max(c.g,c.b)), sat=(mx-min(c.r,min(c.g,c.b)))/max(mx,.001); float skin=smoothstep(.3,.42,l)*step(c.b,c.r*.86), edge=smoothstep(.42,.6,sat)*(1.-skin);
      vec3 steel=vec3(.70,.78,.92)*min(.95,.13+l*2.7); diffuseColor.rgb=mix(mix(steel,uTrimC*min(1.2,.45+l*2.6),edge),c,skin); }`)
    .replace('#include <opaque_fragment>', `{ float up=inverseTransformDirection(normal,viewMatrix).y; outgoingLight*=mix(${horse ? 'vec3(.40,.47,.62)' : 'vec3(.55,.60,.74)'},vec3(1.),smoothstep(-.45,.5,up)); outgoingLight+=diffuseColor.rgb*(${horse ? '.03+.09*uNight' : '.07+.13*uNight'}+uFlash.x*1.6); }\n#include <opaque_fragment>`)
    .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif(uFlash.y>.02&&fract(sin(dot(floor(gl_FragCoord.xy/3.),vec2(12.9,78.2)))*43758.5)<uFlash.y) discard;');
});
class Cloth { // analytic cape: anchors in the group space, wind grows with speed
  constructor(cols, rows, color, trim) {
    this.c = cols; this.r = rows; const n = (cols + 1) * (rows + 1), g = this.g = new THREE.BufferGeometry(); this.pos = new Float32Array(n * 3); const col = new Float32Array(n * 3), a = [], b = [];
    for (let y = 0; y <= rows; y++) for (let x = 0; x <= cols; x++) { const f = .82 + .3 * Math.cos((x / cols * 2 - 1) * Math.PI * 3); col.fill(f, (y * (cols + 1) + x) * 3, (y * (cols + 1) + x) * 3 + 3); }
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) { const i = y * (cols + 1) + x, e = y === rows - 1 || x === 0 || x === cols - 1; (e ? b : a).push(i, i + cols + 1, i + 1, i + 1, i + cols + 1, i + cols + 2); }
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setIndex([...a, ...b]); g.addGroup(0, a.length, 0); g.addGroup(a.length, b.length, 1);
    const mk = (c, r) => new THREE.MeshStandardMaterial({ color: c, side: THREE.DoubleSide, vertexColors: true, roughness: r }); this.m = [mk(color, .8), mk(trim, .45)]; this.mesh = new THREE.Mesh(g, this.m); this.mesh.frustumCulled = false; this.mesh.castShadow = true; this.w = 0; this.t = 0;
  }
  update(dt, L, R, o) { // L, R shoulders; o: len, wind 0..1, spread, gap
    this.w += (o.wind - this.w) * Math.min(1, dt * 5); this.t += dt * (2.6 + 5.5 * this.w); const w = this.w, m = L.clone().add(R).multiplyScalar(.5), sx = L.clone().sub(R), half = sx.length() / 2 * (o.top || 1.05); sx.normalize(); const bk = vec(-sx.z, 0, sx.x); if (bk.z > 0) bk.negate(); bk.normalize(); let i = 0;
    for (let y = 0; y <= this.r; y++) { const v = this.ry(y), a = (o.lift ?? .28) + w * (o.fly ?? 1.0) * (.5 + .5 * v) + Math.sin(this.t * .7) * .06; for (let x = 0; x <= this.c; x++) { const c = this.cx(x), wv = (Math.sin(this.t * 1.7 - v * 4.2 + c * 1.3) * .6 + Math.sin(this.t * 2.6 - v * 6.5 - c * 2.4) * .4) * (.03 + .16 * w + .03 * (1 - w)) * v * o.len, fo = Math.cos(c * Math.PI * 3) * (.015 + .045 * v) * o.len, d = v * o.len, out = Math.sin(a) * d + (.1 + .1 * (1 - c * c)) * (o.gap || 1), dn = Math.cos(a) * d - .06 * (1 - c * c), hw = half * (1 + v * (o.spread ?? .75)); this.pos[i++] = m.x + sx.x * c * hw + bk.x * (out + (wv + fo) * Math.cos(a)); this.pos[i++] = Math.max(o.floor ?? .08, m.y - dn + (wv + fo) * Math.sin(a)); this.pos[i++] = m.z + sx.z * c * hw + bk.z * (out + (wv + fo) * Math.cos(a)); } }
    this.g.attributes.position.needsUpdate = true; this.g.computeVertexNormals();
  }
  cx(x) { return x === 0 ? -1 : x === this.c ? 1 : -.93 + 1.86 * (x - 1) / (this.c - 2); }
  ry(y) { return y === this.r ? 1 : y / (this.r - 1) * .955; }
  color(c, t) { this.m[0].color.set(c); this.m[1].color.set(t); }
}
/** gear of the crowd as a mesh for heroes; palette: [body, cloth, glow, trim] */
function gearMesh(b, pal) { const g = b.geometry(), c = g.attributes.color.array, m = g.attributes.aMat.array, q = [0xffffff, pal[0], pal[1], pal[2]].map(v => new THREE.Color(v)), glow = [], solid = [], ix = g.index.array; for (let i = 0; i < c.length / 3; i++) { const k = q[m[i * 3]] || q[0], s = m[i * 3] === 2 ? 2.2 : 1; c[i * 3] *= k.r * s; c[i * 3 + 1] *= k.g * s; c[i * 3 + 2] *= k.b * s; } for (let i = 0; i < ix.length; i += 3) (m[ix[i] * 3] === 2 ? glow : solid).push(ix[i], ix[i + 1], ix[i + 2]); g.setIndex([...solid, ...glow]); g.addGroup(0, solid.length, 0); g.addGroup(solid.length, glow.length, 1); const me = new THREE.Mesh(g, [new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .5 }), new THREE.MeshBasicMaterial({ vertexColors: true })]); me.castShadow = true; me.frustumCulled = false; return me; }

class Hero extends THREE.Group {
  constructor(name, lib, look) { super(); this.name = 'hero-' + name; this.kind = name; this.lib = lib; this.time = Math.random() * 9; this.ph = Math.random(); this.g = 0; this.fl = { value: new THREE.Vector2(0, 0) }; this.auto = -1; this.inner = new THREE.Group(); this.add(this.inner); this.look = { ...DEF_LOOK, ...look }; }
  load(src, height, o = {}) { // -> {P, scene, mix, clips}
    const g = this.lib.gltf[src], scene = cloneSkinned(g.scene), hold = new THREE.Group(); hold.add(scene); this.inner.add(hold); const P = new Poser(hold); let sm = null; const mats = new Map();
    scene.traverse(q => { if (q.isMesh) { q.castShadow = true; q.receiveShadow = false; q.frustumCulled = false; if (!mats.has(q.material)) mats.set(q.material, o.form ? formPatch(q.material.clone(), this.fl, o.form, o.trim) : flashPatch(q.material.clone(), this.fl, o.own, o.rim)); q.material = mats.get(q.material); if (o.tint) q.material.color.set(o.tint); q.material.roughness = o.rough ?? .75; if (q.isSkinnedMesh) sm = q; } });
    const box = new THREE.Box3(), v = vec(0, 0, 0); scene.updateMatrixWorld(true); if (sm) { sm.skeleton.update(); const n = sm.geometry.attributes.position.count; for (let i = 0; i < n; i += 3) { sm.getVertexPosition(i, v); box.expandByPoint(v.applyMatrix4(sm.matrixWorld)); } } else box.setFromObject(scene); const s = o.scale || height / (box.max.y - box.min.y); hold.scale.setScalar(s); hold.position.y = -box.min.y * s; const mix = new THREE.AnimationMixer(scene), acts = {}; for (const a of g.animations) acts[a.name] = mix.clipAction(a); return { P, scene, hold, mix, acts, s, box, sm };
  }
  /** attack: 0..1 phase, true = play by itself, false/<0 = none */
  atk(dt, o) { let a = o.attack; if (a === true) { if (this.auto < 0) this.auto = 0; } else if (typeof a === 'number' && a > 0) return Math.min(a, 1); if (this.auto >= 0) { this.auto += dt / (this.atkLen || 1); if (this.auto >= 1) this.auto = -1; else return this.auto; } return -1; }
  common(dt, o) { this.time += dt; this.fl.value.x = o.flash || 0; this.fl.value.y = o.die ? clamp((o.die - .45) * 1.8) : 0; const d = o.die ? ss(0, .55, o.die) : 0; this.inner.rotation.x = -d * 1.45; this.g += (clamp((o.speed || 0) / (this.walkV || 1)) - this.g) * Math.min(1, dt * 7); }
  setSkin(look) { this.look = { ...DEF_LOOK, ...look }; }
  local(m) { return new M4().copy(this.matrixWorld).invert().multiply(m); }
  lp(P, n) { return new V3().setFromMatrixPosition(P.b[n].matrixWorld).applyMatrix4(this._inv); }
  /** put a weapon mesh into the hand: dir and front in the hero's axes */
  hold(mesh, P, n, dir, front, s) { const m = along(this.lp(P, n), dir, front, s); mesh.matrixAutoUpdate = false; mesh.matrix.copy(m); }
}
class Lord extends Hero {
  constructor(lib, look) {
    super('lord', lib, look); this.inner.scale.setScalar(1.55); this.walkV = 5.8; this.atkLen = .5; const HS = 1.22; this.body = new THREE.Group(); this.inner.add(this.body);
    const h = this.H = this.load('horse', 0, { scale: HS, rough: .7, form: 'horse', trim: this.trimC = { value: new THREE.Color(this.look.trim) } }); this.body.add(h.hold); const r = this.R = this.load('lord', 0, { scale: .95, rough: .36, form: 'rider', trim: this.trimC }); this.body.add(r.hold); this.seat = vec(0, 1.25 * HS - .02, -.09 * HS); r.hipY = r.P.pos('Hips').y; // measured before scaling is applied to the matrices
    this.paintHorse(h);
    this.legs = [['Bone_039', 'Bone_038', 'Bone_037', 'Bone_036', .45, 1], ['Bone_015', 'Bone_014', 'Bone_013', 'Bone_012', .1, 0], ['Bone_033', 'Bone_032', 'Bone_031', 'Bone_030', .6, 1], ['Bone_021', 'Bone_020', 'Bone_019', 'Bone_018', 1, 0]];
    this.cape = new Cloth(12, 9, this.look.cape, this.look.trim); this.inner.add(this.cape.mesh); this.mane = new Cloth(7, 3, 0x6d7084, 0x83869a); this.mane.mesh.castShadow = false; this.inner.add(this.mane.mesh); this.info = { height: 4.1, radius: .8 }; this.dress();
    // where something hides him, one flat crimson figure with a thin gold edge shows through; the stencil keeps its parts from adding up
    this.inner.traverse(q => { if (q.isMesh) q.renderOrder = 2; }); const gm = (color, opacity) => new THREE.MeshBasicMaterial({ color, opacity, toneMapped: false, depthFunc: THREE.GreaterDepth, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp }); this.ghostM = gm(this.look.cape, .5); this.edgeM = gm(this.look.trim, .9);   // blended, but still in the queue before the lord himself
    this.edgeM.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nmvPosition.xy+=normalize(transformedNormal.xy+vec2(1e-4))*.055; gl_Position=projectionMatrix*mvPosition;'); };
    for (const k of [this.H, this.R]) k.scene.traverse(q => { if (q.isSkinnedMesh && !k.gm) { k.gm = [this.ghostM, this.edgeM].map((mt, i) => { const m = new THREE.SkinnedMesh(q.geometry, mt); m.bind(q.skeleton, q.bindMatrix); m.bindMode = q.bindMode; m.frustumCulled = false; m.renderOrder = 1 + i * .5; return m; }); k.gp = q; } }); for (const k of [this.H, this.R]) if (k.gm) for (const m of k.gm) { k.gp.parent.add(m); m.position.copy(k.gp.position); m.quaternion.copy(k.gp.quaternion); m.scale.copy(k.gp.scale); } this.yawS = 0; this.lastYaw = null;
  }
  /** Dark hooves, muzzle and tail; and a cloth over the back, cut by the body of the horse itself. */
  paintHorse({ sm, box, s }) {
    const g = sm.geometry, n = g.attributes.position.count, c = new Float32Array(n * 3), v = vec(0, 0, 0), sz = box.getSize(vec(0, 0, 0)), names = sm.skeleton.bones.map(b => b.name), J = g.attributes.skinIndex, W = g.attributes.skinWeight, G = ['getX', 'getY', 'getZ', 'getW'], tail = new Set(['Bone_009', 'Bone_008', 'Bone_007', 'Bone_006', 'Bone_005']);
    const NZ = 13, z0 = box.min.z + sz.z * .2, z1 = box.min.z + sz.z * .57, wide = new Float32Array(NZ), top = new Float32Array(NZ).fill(-9), Q = [];
    const mix = (a, b, k) => a + (b - a) * k; for (let i = 0; i < n; i++) {
      sm.getVertexPosition(i, v).applyMatrix4(sm.matrixWorld); let tw = 0; for (let k = 0; k < 4; k++) { const b = names[J[G[k]](i)], w = W[G[k]](i); if (tail.has(b)) tw += w; }
      const y = (v.y - box.min.y) / sz.y, z = (v.z - box.min.z) / sz.z; let q = [1, 1, 1]; const to = (t, k) => { q = q.map((a, j) => mix(a, t[j], clamp(k))); };
      to([.60, .62, .70], (1 - ss(.10, .34, y)) * .9); to([.07, .065, .08], 1 - ss(.045, .075, y)); if (y > .45) to([.26, .22, .25], ss(.90, .975, z)); to([.17, .18, .24], ss(.35, .8, tw)); c.set(q, i * 3);
      Q.push(v.x, v.y, v.z, tw < .3 && y > .4 ? 1 : 0);
    }
    const ix0 = g.index.array, put = (x, y, z) => { if (y < box.min.y + sz.y * .46) return; const k = Math.round((z - z0) / (z1 - z0) * (NZ - 1)); if (k >= 0 && k < NZ) { wide[k] = Math.max(wide[k], Math.abs(x)); top[k] = Math.max(top[k], y); } };   // few and large triangles on the sides: points inside of them count too
    for (let i = 0; i < ix0.length; i += 3) { const [a, b, d] = [ix0[i] * 4, ix0[i + 1] * 4, ix0[i + 2] * 4]; if (!Q[a + 3] || !Q[b + 3] || !Q[d + 3]) continue; for (let e = 0; e <= 6; e++) for (let h = 0; h <= 6 - e; h++) { const r = 6 - e - h, m = (o) => (Q[a + o] * e + Q[b + o] * h + Q[d + o] * r) / 6; put(m(0), m(1), m(2)); } }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3)); sm.material.vertexColors = true; sm.material.needsUpdate = true;
    // over the back, then straight down, wider at the hem; doubled lines keep the gold border sharp
    const yb = box.min.y, p = [], ix = [], lim = [...top].sort((x, y) => x - y)[NZ >> 1] + .05, at = (r, f) => { const i = Math.min(NZ - 2, Math.floor(f)); return lerp(r[i], r[i + 1], f - i); };
    const KS = [[0, 1], [.05, 1], [.051, 0], ...Array.from({ length: 8 }, (_, i) => [.051 + (i + 1) / 9 * .898, 0]), [.949, 0], [.95, 1], [1, 1]], AS = [[-1, 1], [-.93, 1], [-.929, 0], [-.66, 0], [-.42, 0], [-.3, 0], [-.15, 0], [0, 0]]; for (let i = 6; i >= 0; i--) AS.push([-AS[i][0], AS[i][1]]); const A = AS.length; this.capK = [];
    for (const [kf, kg] of KS) for (const [t, ag] of AS) {
      const f = kf * (NZ - 1), u = Math.abs(t), w = at(wide, f) + .03, Y = Math.min(lim, at(top, f)) + .04, hem = yb + sz.y * .36, arc = Math.min(1, u / .42), d = clamp((u - .42) / .58);
      p.push(Math.sign(t) * (Math.sin(arc * Math.PI / 2) ** .85 * w + d * d * .06 + Math.sin(f * 1.9) * .014 * d) * s, (lerp(Y - (1 - Math.cos(arc * Math.PI / 2)) * w * .75, hem, d) - yb) * s, lerp(z0, z1, kf) * s); this.capK.push(kg || ag); }
    for (let k = 0; k < KS.length - 1; k++) for (let a = 0; a < A - 1; a++) { const i = k * A + a; ix.push(i, i + A, i + 1, i + 1, i + A, i + A + 1); }
    const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); cg.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(p.length), 3)); cg.setIndex(ix); cg.computeVertexNormals();
    this.cap = new THREE.Mesh(cg, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .75 })); this.cap.castShadow = this.cap.receiveShadow = false; this.cap.frustumCulled = false; this.body.add(this.cap);
  }
  dress() {
    { const a = this.cap.geometry.attributes.color, c = new THREE.Color(this.look.cape), t = new THREE.Color(this.look.trim); this.capK.forEach((k, i) => { const q = k ? t : c; a.setXYZ(i, q.r, q.g, q.b); }); a.needsUpdate = true; this.trimC.value.copy(t); }
    for (const m of [this.lance, this.crown, this.ant]) if (m) { m.removeFromParent(); m.geometry.dispose(); } const p = [this.look.cape, 0xffffff, this.look.trim]; this.cape.color(this.look.cape, this.look.trim);
    this.lance = gearMesh(GEAR.lance(), p); this.inner.add(this.lance);
    this.crown = gearMesh(gear(b => { b.log([0, .15, .02], [0, .23, .02], .155, .165, { ...TRIM, n: 10, open: 1 }); b.log([0, .15, .02], [0, .21, .02], .15, .15, { ...CLOTH, n: 10 }); for (let i = 0; i < 10; i++) { const a = i / 10 * TAU; b.log([Math.cos(a) * .162, .21, .02 + Math.sin(a) * .162], [Math.cos(a) * .185, i % 2 ? .31 : .37, .02 + Math.sin(a) * .185], .03, .006, { ...TRIM, n: 4 }); } for (let i = 0; i < b.p.length; i++) b.p[i] *= .86; }), p); this.inner.add(this.crown);
    this.ant = gearMesh(gear(b => { const o = { ...T0, col: [.42, .27, .15], n: 5 }; for (const s of [-1, 1]) { b.log([s * .07, 0, 0], [s * .28, .32, -.08], .03, .024, o); b.log([s * .28, .32, -.08], [s * .3, .66, .05], .024, .008, o); b.log([s * .2, .2, -.05], [s * .22, .42, .12], .02, .006, o); b.log([s * .29, .45, -.03], [s * .47, .6, .02], .02, .006, o); b.log([s * .06, .02, .03], [s * .1, .06, .06], .05, .05, { ...TRIM, n: 6 }); } }), p); this.ant.visible = !!this.look.antlers; this.inner.add(this.ant);
  }
  setSkin(look) { super.setSkin(look); this.dress(); for (const m of [this.lance, this.crown, this.ant]) m.renderOrder = 2; this.ghostM.color.set(this.look.cape); this.edgeM.color.set(this.look.trim); }
  /** the keepsake of the battle: 'sword' = a golden blade instead of the lance, 'shield' = a silver kite shield on the left arm, '' = none */
  setRelic(kind) {
    this.relic = kind || ''; for (const m of [this.blade, this.kite]) if (m) { m.removeFromParent(); m.traverse(q => q.geometry && q.geometry.dispose()); } this.blade = this.kite = null; this.lance.visible = this.relic !== 'sword';
    if (this.relic === 'sword') {
      this.blade = gearMesh(gear(b => { b.log([0, -.42, 0], [0, .1, 0], .045, .045, { ...WOODC, n: 6 }); b.log([0, -.52, 0], [0, -.4, 0], .09, .09, { ...TRIM, n: 6 }); b.box(0, .08, 0, .12, .13, .74, TRIM); b.box(0, .2, 0, .075, 1.65, .27, { ...TRIM, bottom: 1 }); b.box(0, 1.85, 0, .075, .42, .27, { ...TRIM, taper: .06 }); b.box(0, .24, 0, .1, 1.5, .07, { ...GLOW }); }), [0xffffff, 0xffc24a, 0xffcf5a]); this.blade.renderOrder = 2; this.inner.add(this.blade); }
    if (this.relic === 'shield') {
      const kite = (k) => { const s = new THREE.Shape(); s.moveTo(0, .62 * k); s.quadraticCurveTo(.34 * k, .6 * k, .46 * k, .44 * k); s.quadraticCurveTo(.46 * k, -.3 * k, 0, -.86 * k); s.quadraticCurveTo(-.46 * k, -.3 * k, -.46 * k, .44 * k); s.quadraticCurveTo(-.34 * k, .6 * k, 0, .62 * k); return s; }, ex = (s, d) => new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: true, bevelSize: .025, bevelThickness: .025, bevelSegments: 1, curveSegments: 8 });
      const g = this.kite = new THREE.Group(), M = (c, e) => new THREE.MeshStandardMaterial({ color: c, roughness: .4, metalness: .1, emissive: c, emissiveIntensity: e }), add = (ge, m, z) => { const o = new THREE.Mesh(ge, m); o.position.z = z; o.castShadow = true; o.renderOrder = 2; g.add(o); };
      add(ex(kite(1), .05), M(0xffc24a, .25), 0); add(ex(kite(.84), .05), M(0xdfe8f6, .22), .05); add(new THREE.BoxGeometry(.09, 1.02, .05), M(0xffc24a, .3), .15); add(new THREE.BoxGeometry(.6, .09, .05), M(0xffc24a, .3), .152); this.inner.add(g); }
  }
  update(dt, o = {}) {
    dt = Math.min(dt, .1); this.common(dt, o); const { P } = this.H, g = this.g, gl = ss(.35, .75, g), at = this.atk(dt, o); if (o.stun) this.inner.rotation.z = Math.sin(this.time * 14) * .03;
    // turning: lean into it
    const yaw = Math.atan2(this.matrixWorld.elements[8], this.matrixWorld.elements[10]); if (this.lastYaw !== null && dt > 0) { let d = yaw - this.lastYaw; d = Math.atan2(Math.sin(d), Math.cos(d)); this.yawS += (clamp(d / dt, -5, 5) - this.yawS) * Math.min(1, dt * 6); } this.lastYaw = yaw;
    this.ph += dt * (.35 + 2.15 * g - .35 * gl); const t = this.ph, idle = 1 - clamp(g * 4); P.reset();
    const rz = [0, .5, .5, 0]; this.legs.forEach((l, i) => { const p = (t + lerp([0, 0, .5, .5][i], l[4], gl)) * TAU, f = l[5], sw = (Math.sin(p) * (26 + 15 * gl) - (f ? 7 : -3) * gl) * g, c = Math.max(0, -Math.cos(p)), li = c * c * (3 - 2 * c) * g * (1 + .3 * gl), ld = Math.max(0, Math.cos(p)) * g; P.turn(l[0], X, sw); P.turn(l[1], X, (f ? -32 : 30) * li); P.turn(l[2], X, (f ? 88 : -60) * li); P.turn(l[3], X, (f ? 42 : 45) * li - 10 * ld); });
    if (idle > .01) { P.turn('Bone_014', X, 14 * idle); P.turn('Bone_013', X, -30 * idle); P.turn('Bone_012', X, 38 * idle); }
    const rock = Math.cos((t - .05) * TAU) * 4 * gl * g, nod = Math.sin(t * TAU * 2) * 5 * g * (1 - gl) + Math.sin(this.time * .9) * 3 * idle + (8 + rock * 1.4) * gl, look = clamp(this.yawS * 7, -18, 18) + Math.sin(this.time * .5) * 9 * idle; for (const n of ['Bone_027', 'Bone_026', 'Bone_025']) { P.turn(n, X, nod / 3); P.turn(n, Y, look / 3); }
    ['Bone_009', 'Bone_008', 'Bone_007'].forEach((n, i) => { const k = .6 + i * .45, tt = this.time * (1.6 + 7 * g); P.turn(n, X, [30, 12, 8][i] * g + Math.sin(tt * 1.35 - i * 1.2) * 11 * g * k); P.turn(n, Y, Math.sin(tt - i * .9) * (5 + 12 * g) * k); });
    const bob = (((.5 - .5 * Math.cos(t * TAU * 2)) * .06 * (1 - gl)) + (.5 + .5 * Math.cos((t - .8) * TAU)) * .13 * gl) * g; this.body.position.y = bob; this.body.rotation.set(-rock * RAD, 0, clamp(-this.yawS * .045, -.16, .16) * g);
    // rider
    const R = this.R.P, hit = at >= 0 ? strike(at) : { wind: 0, hit: 0 }; R.reset(); const lag = Math.sin((t - .12) * TAU) * 5 * gl * g;
    R.turn('Spine02', X, 4 + 7 * g + lag + 12 * hit.hit - 6 * hit.wind); R.turn('Spine02', Y, 10 * hit.wind - 20 * hit.hit); R.turn('neck', X, -4 - 5 * g - lag);
    for (const s of [1, -1]) { const n = s > 0 ? 'Left' : 'Right'; R.aim(n + 'UpLeg', n + 'Leg', D(s * .62, -.5, .62)); R.aim(n + 'Leg', n + 'Foot', D(s * .06, -1, -.22 - .1 * g)); R.turn(n + 'Foot', X, -18); }
    R.aim('LeftArm', 'LeftForeArm', D(.35, -.75, .45)); R.aim('LeftForeArm', 'LeftHand', D(-.25, -.02 + lag * .006, 1));
    R.aim('RightArm', 'RightForeArm', L3(L3(D(-.42, -.82, .05), D(-.4, -.25, -.85), hit.wind), D(-.28, -.05, .95), hit.hit)); R.aim('RightForeArm', 'RightHand', L3(D(-.12, -.05, .98), D(-.02, -.12, 1), hit.hit));
    const sal = o.salute || 0; if (sal > 0) { R.aim('RightArm', 'RightForeArm', D(-.42, .72, .3), sal); R.aim('RightForeArm', 'RightHand', D(-.12, 1, .16), sal); }   // greets with the lance held high
    const rh = this.R.hold; rh.position.set(this.seat.x, this.seat.y + Math.abs(lag) * .006 + .02, this.seat.z); rh.position.y -= this.hipH(); rh.position.z -= this.hipZ;
    this.updateMatrixWorld(true); this._inv = _m.copy(this.inner.matrixWorld).invert().clone();
    this.hold(this.lance, R, 'RightHand', L3(D(.1, .34 - .2 * g, .94), D(.06, -.2, 1), Math.max(hit.wind, hit.hit)).lerp(D(-.08, 1, .1), sal), sal > .5 ? D(0, 0, -1) : Y, .84);
    if (this.blade) this.hold(this.blade, R, 'RightHand', L3(D(-.3, .95, .35), D(-.15, -.05, 1), Math.max(hit.hit, 0)).lerp(D(-.08, 1, .1), sal), D(0, 0, 1).lerp(Y, hit.hit).add(D(.01, 0, 0)), .98);
    if (this.kite) { const p = this.lp(R, 'LeftForeArm').lerp(this.lp(R, 'LeftHand'), .5).add(vec(.16, .06, .06)), m = along(p, D(.05, 1, -.08), D(.8, 0, .6), 1.02); this.kite.matrixAutoUpdate = false; this.kite.matrix.copy(m); }
    const hd = new M4().multiplyMatrices(this._inv, R.b.Head.matrixWorld), dq = rotOf(hd).multiply(this.hq); this.crown.matrixAutoUpdate = false; this.crown.matrix.compose(this.lp(R, 'Head').add(vec(0, .0, 0)), dq, vec(1, 1, 1));
    const L = this.lp(R, 'LeftArm'), Rr = this.lp(R, 'RightArm'); L.y += .07; Rr.y += .07; this.cape.update(dt, L, Rr, { len: 1.95, wind: clamp(g * .95 + .05), fly: .62, lift: .46, spread: 1.05, top: 1.25, floor: .3 });
    const a = this.lp(P, 'Bone_027'), b = this.lp(P, 'Bone_025'); const top = b.clone().add(vec(0, .2, -.02)), bot = a.clone().add(vec(0, .3, -.12)); this.maneUp(dt, top, bot, g);
    if (this.ant.visible) { const e = this.lp(P, 'Bone_023'), q = rotOf(new M4().multiplyMatrices(this._inv, P.b.Bone_023.matrixWorld)).multiply(this.aq); this.ant.matrixAutoUpdate = false; this.ant.matrix.compose(e.add(vec(0, .2, .02)), q, vec(1, 1, 1)); }
  }
  hipH() { if (this._hh === undefined) { const { P, hold } = this.R; const sv = hold.position.clone(); hold.position.set(0, 0, 0); P.reset(); this.updateMatrixWorld(true); const i = new M4().copy(hold.matrixWorld).invert(), v = P.pos('Hips').applyMatrix4(i).multiplyScalar(hold.scale.x); this._hh = v.y; this.hipZ = v.z; const inv = rotOf(new M4().copy(this.inner.matrixWorld).invert().multiply(P.b.Head.matrixWorld)).invert(); this.hq = inv; this.H.P.reset(); this.updateMatrixWorld(true); this.aq = rotOf(new M4().copy(this.inner.matrixWorld).invert().multiply(this.H.P.b.Bone_023.matrixWorld)).invert(); hold.position.copy(sv); this.__re = 1; } return this._hh; }
  maneUp(dt, top, bot, g) { const m = this.mane; m.t += dt * (3 + 8 * g); let i = 0; for (let y = 0; y <= m.r; y++) for (let x = 0; x <= m.c; x++) { const u = x / m.c, v = y / m.r, w = Math.sin(m.t - u * 3 - v * 2.4) * (.03 + .07 * g) * v; m.pos[i++] = lerp(bot.x, top.x, u) + (.05 + .16 * v) * .6 + w; m.pos[i++] = lerp(bot.y, top.y, u) - v * .3 * (1 - .45 * g) + w * .5; m.pos[i++] = lerp(bot.z, top.z, u) - v * (.08 + .26 * g) + Math.sin(u * 20) * .012; } m.g.attributes.position.needsUpdate = true; m.g.computeVertexNormals(); }
}
class Giant extends Hero {
  constructor(name, lib, look) {
    super(name, lib, look); const C = { morak: { src: 'morak', h: 4.4, wv: 1.05, st: 2.9, cloak: 1, len: 2.0, atk: 1.25 }, king: { src: 'king', h: 4.9, wv: 1, st: 2.7, cloak: 1, len: 2.9, atk: 1.2, rim: [.12, .5, .62], own: .12 }, surmag: { src: 'surmag', h: 6.3, wv: 1, st: 3.2, atk: 1.3, rim: [.45, .12, .7], own: .3 } }[name]; this.C = C; this.walkV = C.wv; this.atkLen = C.atk;
    this.M = this.load(C.src, C.h, { rough: .7, rim: C.rim, own: C.own }); this.info = { height: C.h, radius: { morak: 1, king: 1.15, surmag: 1.25 }[name] }; const pal = [HORDE.boss, HORDE.eyes, name === 'king' ? 0xd9b45a : 0x57c7d6];
    if (name === 'morak') { this.w = gearMesh(GEAR.club(), pal); this.ws = 1.75; } if (name === 'king') { this.w = gearMesh(GEAR.greatsword(), pal); this.ws = 2.0; } if (this.w) this.inner.add(this.w);
    if (C.cloak) { this.cape = new Cloth(10, 7, HORDE.boss, 0x3fb3c4); this.inner.add(this.cape.mesh); }
    this.eyes = new THREE.Group(); const em = new THREE.MeshBasicMaterial({ color: new THREE.Color(name === 'surmag' ? 0xff5cf0 : HORDE.eyes).multiplyScalar(1.8) }), eg = new THREE.IcosahedronGeometry(1, 0); for (const s of [-1, 1]) { const e = new THREE.Mesh(eg, em); e.position.x = s; this.eyes.add(e); } this.eyes.visible = name !== 'surmag'; this.inner.add(this.eyes);   // Surmag has no glowing eyes (Oleg 28.12)
  }
  /** the ram breaker of the fifth evening: the same giant in red bronze with a log and an iron head instead of the club */
  setRam(on) {
    on = !!on; if (this.kind !== 'morak' || this.isRam === on) return; this.isRam = on;
    this.M.scene.traverse(q => { if (q.isMesh) { const m = q.material; if (!m.userData.c0) m.userData.c0 = m.color.clone(); m.color.copy(m.userData.c0); if (on) { m.color.r *= 4.2; m.color.g *= 1.5; m.color.b *= .8; } if (m.emissive) { m.emissive.set(on ? 0xff3c0a : 0); m.emissiveIntensity = on ? .07 : 1; } } }); this.w.visible = !on;
    if (on && !this.log) {
      const g = this.log = new THREE.Group(), M = (c, e = 0) => new THREE.MeshLambertMaterial({ color: c, emissive: c, emissiveIntensity: e }), add = (ge, m, z) => { const o = new THREE.Mesh(ge.rotateX(Math.PI / 2), m); o.position.z = z; o.castShadow = true; g.add(o); };
      add(new THREE.CylinderGeometry(.34, .38, 3.6, 10), M(0x7a4a26), 0); for (const z of [-1.2, .1, 1.3]) add(new THREE.CylinderGeometry(.43, .43, .2, 10), M(0x39414f), z); add(new THREE.CylinderGeometry(.3, .56, .5, 8), M(0x4b5566), 1.95); add(new THREE.ConeGeometry(.42, .7, 6), M(0xff5a1e, .7), 2.5); this.inner.add(g); }
    if (this.log) this.log.visible = on;
  }
  update(dt, o = {}) {
    if (this.isRam) { this.log.position.set(-.95, 1.9, .9 + (o.attack > .3 ? 1.1 : 0)); this.log.rotation.x = o.attack > 0 && o.attack < .44 ? -.28 : .04; }
    dt = Math.min(dt, .1); this.common(dt, o); const { P, mix, acts } = this.M, n = this.kind, g = this.g, at = this.atk(dt, o), k = at >= 0 ? strike(at) : { wind: 0, hit: 0 }, T = this.time; this.ph += dt * Math.max(o.speed || 0, g * .5) / this.C.st * (o.slow || 1); const p = this.ph * TAU, s = Math.sin(p); P.reset();
    if (n !== 'morak') {   // the king and the ordinary Surmag (Oleg 28.12: not his true face)
      if (g > .05) { const a = acts.walk; a.play(); a.time = (this.ph % 1) * a.getClip().duration; a.setEffectiveWeight(1); mix.update(0); } else legsStand(P, .8);
      P.turn('Spine02', X, 6 - 12 * k.wind + 24 * k.hit); P.turn('Spine02', Y, -18 * k.wind + 22 * k.hit + Math.sin(T * .8) * 2);
      P.aim('RightArm', 'RightForeArm', L3(L3(D(-.55, -.78, .15), D(-.55, .8, -.15), k.wind), D(-.25, -.2, .95), k.hit)); P.aim('RightForeArm', 'RightHand', L3(L3(D(-.2, -.25, .95), D(-.05, .95, -.4), k.wind), D(.05, -.5, .9), k.hit)); P.aim('LeftArm', 'LeftForeArm', L3(D(.5, -.82, .05 - s * .2 * g), D(.7, -.2, .5), k.wind)); P.aim('LeftForeArm', 'LeftHand', D(.12, -.5, .8));
      for (const c of ['L', 'C', 'R']) for (let i = 0; i < 4; i++) P.turn('Cape' + c + i, X, (i ? 3 : 8) * g + Math.sin(T * 3 - i * .8) * 3);
    } else {
      const lu = s * g, dip = Math.abs(s) * g; ['l', 'r'].forEach((q, i) => { const a = Math.sin(p + (i ? Math.PI : 0)), li = Math.max(0, -Math.cos(p + (i ? Math.PI : 0))) * g; P.turn('l' + q + 0, X, a * 26 * g + 8 * g - 10 * li); P.turn('l' + q + 1, X, 34 * li); P.turn('l' + q + 2, X, -22 * li); });
      const hu = -8 + 5 * dip + Math.sin(T * 1.3) * 2 - 26 * k.wind + 34 * k.hit; for (const b of ['sp0', 'sp1', 'sp2', 'sp3']) { P.turn(b, X, hu / 4); P.turn(b, Z, lu * 8 / 4); P.turn(b, Y, -lu * 6 / 4); } for (const b of ['nk0', 'nk1', 'nk2']) { P.turn(b, X, (-hu * .8 - 4) / 3); P.turn(b, Y, Math.sin(T * .9) * 14 / 3); }
      P.aim('al1', 'al2', L3(L3(D(.55, -.8, .1 + s * .35 * g), D(.55, .75, .1), k.wind), D(.35, -.45, .9), k.hit)); P.aim('al2', 'al3', L3(L3(D(.1, -.75, .6), D(-.2, .9, -.2), k.wind), D(0, -.7, .75), k.hit));
      P.aim('ar1', 'ar2', L3(L3(D(-.6, -.75, .1 - s * .35 * g), D(-.55, .8, 0), k.wind), D(-.3, -.35, .95), k.hit)); P.aim('ar2', 'ar3', L3(L3(D(-.15, -.35, .9), D(-.05, .95, -.35), k.wind), D(.05, -.6, .85), k.hit));
    }
    this.inner.position.y = Math.abs(Math.cos(p)) * .1 * g; this.updateMatrixWorld(true); this._inv = new M4().copy(this.inner.matrixWorld).invert();
    if (this.w) this.hold(this.w, P, n === 'king' ? 'RightHand' : 'ar3', L3(L3(D(-.25, .55, .8), D(.1, .35, -.95), k.wind), D(.05, -.25, 1), k.hit), Y.clone().add(D(0, 0, -.3)), this.ws);
    if (this.cape) { const L = this.lp(P, n === 'king' ? 'LeftArm' : 'al1'), R = this.lp(P, n === 'king' ? 'RightArm' : 'ar1'); L.y += .16; R.y += .16; this.cape.update(dt, L, R, { len: this.C.len, wind: .16 + .3 * g + .3 * k.hit, spread: .6, gap: n === 'king' ? 2.6 : 2.2, top: 1.02, floor: .12 }); }
    const E = { morak: ['nk2', .0, .12, .42, .13, .075], king: ['Head', -.08, .2, .42, .1, .05], surmag: ['Head', 0, .25, .62, .16, .08] }[n]; if (P.b[E[0]]) { const m = new M4().multiplyMatrices(this._inv, P.b[E[0]].matrixWorld); if (!this.eq) { const sv = P.bind; this.eq = this.eyeQuat(P, E[0]); } const q = rotOf(m).multiply(this.eq), at0 = new V3().setFromMatrixPosition(m).add(vec(E[1], E[2], E[3]).applyQuaternion(q)); this.eyes.position.copy(at0); this.eyes.quaternion.copy(q); this.eyes.children.forEach((e, i) => { e.position.set((i ? 1 : -1) * E[4], 0, 0); e.scale.setScalar(E[5]); }); }
  }
  eyeQuat(P, n) { const keep = P.bind.map(([o]) => o.quaternion.clone()); P.reset(); this.updateMatrixWorld(true); const q = rotOf(new M4().copy(this.inner.matrixWorld).invert().multiply(P.b[n].matrixWorld)).invert(); P.bind.forEach(([o], i) => o.quaternion.copy(keep[i])); this.updateMatrixWorld(true); return q; }
}
const WL = ['Bone_027', 'Bone_026', 'Bone_049', 'Bone_048', 'Bone_056', 'Bone_055', 'Bone_054', 'Bone_059', 'Bone_058', 'Bone_057', 'Bone_062', 'Bone_061', 'Bone_060', 'Bone_047', 'Bone_046'], WR = ['Bone_029', 'Bone_028', 'Bone_053', 'Bone_052', 'Bone_065', 'Bone_064', 'Bone_063', 'Bone_068', 'Bone_067', 'Bone_066', 'Bone_071', 'Bone_070', 'Bone_069', 'Bone_051', 'Bone_050'], WD = [0, .5, 1, 1.5, 2, 2.5, 3, 2, 2.5, 3, 2, 2.5, 3, 1, 1.5];
class Basilisk extends Hero { // flies: put the group at the wanted height; attack = breath 0..1, `mouth` = Object3D of the jaws
  constructor(lib, look) { super('basilisk', lib, look); this.atkLen = 3.4; this.M = this.load('basilisk', 0, { scale: 3.4, rough: .55 }); this.M.hold.position.y = -2.6; this.info = { height: 5, radius: 4 }; this.mouth = new THREE.Object3D(); this.inner.add(this.mouth); this.age = 4; }
  /** 1 Baby .. 4 Legend: size, colour and inner light; the model is the same */
  setAge(a, k) {
    this.age = a; const hd = this.M.P.bind.find(([o]) => o.name === 'Bone_031'); if (hd) hd[3].setScalar([1, 1.5, 1.25, 1, 1][a] || 1);   // the young ones have a big head
    this.scale.setScalar(k); const [c, e, i] = [[0xffffff, 0, 0], [0xc4ffc8, 0x2fd07a, .1], [0xa8f0e0, 0x12a58a, .07], [0xffffff, 0, 0], [0xffe2a8, 0xffa22e, .06]][a] || [0xffffff, 0, 0];
    this.M.scene.traverse(q => { if (q.isMesh) { q.material.color.set(c); if (q.material.emissive) { q.material.emissive.set(e || 0); q.material.emissiveIntensity = i; } } });
  }
  update(dt, o = {}) {
    dt = Math.min(dt, .1); this.common(dt, o); const { P } = this.M, at = this.atk(dt, o), br = at >= 0 ? ss(0, .18, at) * (1 - ss(.85, 1, at)) : 0, glide = o.glide || 0; this.ph += dt * (o.flap || 1.15) * (1 - .4 * glide); const ph = this.ph; P.reset();
    const nZ = vec(0, 0, -1); [[WL, 1], [WR, -1]].forEach(([W, s]) => { P.turn(W[0], X, 85); P.turn(W[0], Y, -60 * s); W.forEach((n, i) => { const d = WD[i], q = ph - d * .075, up = Math.sin(q * TAU), rise = Math.max(0, Math.cos(q * TAU)); P.turn(n, s > 0 ? nZ : Z, (up * (13 + 13 * d / 3) - rise * 9 * d / 3 + 4 * glide) * .57 * (1 - .65 * glide)); }); });
    for (const [c, f] of [[['Bone_038', 'Bone_037', 'Bone_036'], 1], [['Bone_044', 'Bone_043', 'Bone_042'], 1], [['Bone_017', 'Bone_016', 'Bone_015'], 0], [['Bone_023', 'Bone_022', 'Bone_021'], 0]]) { P.turn(c[0], X, f ? 38 : 55); P.turn(c[1], X, f ? -30 : 18); P.turn(c[2], X, 20 + Math.sin(ph * TAU) * 5); }
    ['Bone_009', 'Bone_008', 'Bone_007', 'Bone_006', 'Bone_005', 'Bone_004'].forEach((n, i) => { P.turn(n, Y, 25 + Math.sin(this.time * 3.2 - i * .9) * (2 + i * 1.6)); P.turn(n, X, Math.sin(this.time * 2.1 - i * .7) * 3); });
    ['Bone_033', 'Bone_032', 'Bone_031'].forEach((n, i) => { P.turn(n, X, 6 + br * 20 + Math.sin(this.time * 2 - i) * 2); P.turn(n, Y, Math.sin(this.time * 1.4 - i * .5) * (4 + br * 9)); });
    this.inner.position.y = -Math.sin((ph - .12) * TAU) * .28 * (1 - glide); this.inner.rotation.x += .1 + br * .12; this.inner.rotation.z = o.bank || 0; this.updateMatrixWorld(true); this._inv = new M4().copy(this.inner.matrixWorld).invert(); this.mouth.position.copy(this.lp(P, 'Bone_031')).add(vec(0, -.1, 1.1));
  }
}

/** quantised / interleaved GLB geometry -> plain floats */
function plain(s) { const g = new THREE.BufferGeometry(), G = ['getX', 'getY', 'getZ', 'getW']; for (const [n, k] of [['position', 3], ['normal', 3], ['uv', 2]]) { const a = s.attributes[n], o = new Float32Array(a.count * k); for (let i = 0; i < a.count; i++) for (let q = 0; q < k; q++) o[i * k + q] = a[G[q]](i); g.setAttribute(n, new THREE.BufferAttribute(o, k)); } g.setIndex(new THREE.BufferAttribute(s.index.array, 1)); return g; }

// ---- library ------------------------------------------------------------------
const FILES = ['c_knight', 'c_skull', 'c_necro', 'c_wolf', 'c_archer', 'c_guard', 'c_smith', 'lord', 'horse', 'morak', 'king', 'surmag', 'basilisk', 'rock', 'crag', 'pine', 'deadtree', 'lamp'];
const SNOW = { rock: .74, crag: .7, pine: .3, deadtree: .7, lamp: .45 };
const HEIGHT = { tower: [0, 2.6, 3, 3.5], palisade: 1.7, gate: 2.75, gateFrame: 2.75, gateLeaf: 2.05, barracks: [0, 3.1, 3.7, 5], townhall: 7.4, forge: 2.7, house_b: 3.7, house_c: 4, treasury: .3, hedgehog: 1.25, crates: 1.05, crate: .66, brazier: 1.5, lamp: 2.6, banner: 3.2, target: 1.4, rock: 1, crag: 1, pine: 1, deadtree: 1, post: 2.05 };
const RADIUS = { tower: 1.35, palisade: 1, gate: 2.3, barracks: 2.4, townhall: 2.4, forge: 1.6, house_b: 1.6, house_c: 1.7, treasury: 1.4, hedgehog: 1.5, crates: .9, crate: .45, brazier: .4, lamp: .3, banner: .4, target: .5, rock: 1.1, crag: 1.1, pine: .27, deadtree: .6, post: .16 };

export async function loadModels(renderer, { quality = 'high', onProgress, look, base } = {}) {
  const low = quality === 'low', dir = base || new URL('../models/', import.meta.url).href, L = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), gltf = {}; let done = 0; const total = FILES.length + 1, tick = () => { done++; onProgress && onProgress(done / total); };
  const one = async n => { for (let k = 0; ; k++) { try { gltf[n] = await L.loadAsync(dir + n + '.glb'); break; } catch (e) { if (k >= 2) throw new Error('model ' + n + ': ' + (e && e.message)); await new Promise(r => setTimeout(r, 400 * (k + 1))); } } tick(); };
  const q = FILES.slice(), run = async () => { while (q.length) await one(q.shift()); };
  const [atlas] = await Promise.all([new THREE.TextureLoader().loadAsync(dir + 'atlas.webp').then(t => { tick(); return t; }), ...Array.from({ length: 6 }, run)]);
  const aniso = Math.min(4, renderer?.capabilities?.getMaxAnisotropy?.() || 1); atlas.colorSpace = THREE.SRGBColorSpace; atlas.anisotropy = aniso; atlas.flipY = true;
  const Mat = low ? THREE.MeshLambertMaterial : THREE.MeshStandardMaterial, mat = new Mat({ map: atlas, vertexColors: true, ...(low ? {} : { roughness: .88 }) }); patchBuild(mat); winterise(mat, .6, '(vMat.y>.01?0.:vMat.x<.5?.3:vMat.x<5.5?0.:vMat.x<7.5?.9:0.)', .15);
  const clothMat = mat; void clothMat; const statics = {};
  for (const n in SNOW) { const g = gltf[n]; g.scene.updateMatrixWorld(true); let me = null; g.scene.traverse(o => { if (o.isMesh) me = o; }); const ge = plain(me.geometry); ge.applyMatrix4(me.matrixWorld); if (n === 'pine') { const p = ge.attributes.position, o = ge.attributes.normal, a = vec(0, 0, 0); for (let i = 0; i < p.count; i++) { a.set(p.getX(i), .28 + (p.getY(i) - .55) * .25, p.getZ(i)).normalize(); o.setXYZ(i, a.x, a.y, a.z); } } ge.computeBoundingSphere(); const m = new Mat({ map: me.material.map, ...(low ? {} : { roughness: .9 }) }); if (m.map) m.map.anisotropy = aniso; if (n === 'pine') { m.alphaTest = .45; m.side = THREE.DoubleSide; m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal=normalize(vNormal);'); }; m.userData.rzKey = 'P'; } if (n === 'lamp') nightWindows(m, 2.4); winterise(m, SNOW[n]); statics[n] = { geo: ge, mat: m }; }
  const geos = {}, bakes = {}, heroes = { lord: Lord, morak: Giant, giant: Giant, king: Giant, surmag: Giant, basilisk: Basilisk };
  const mesh = (g, m, n) => { const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; o.name = n; return o; };
  const built = (n, lv) => geos[n + lv] || (geos[n + lv] = BUILD[n](lv).geometry());
  let skullC = null; const made = [];
  const lib = {
    gltf, material: mat, uniforms: U, quality, kinds: Object.keys(KINDS), names: [...Object.keys(BUILD), 'gate', ...Object.keys(SNOW)],
    /** Object3D ready to place; geometry and material are shared, so child 0 may also feed an InstancedMesh */
    get(name, level = 1) {
      if (name === 'gate') { const g = new THREE.Group(), a = mesh(built('gateLeaf', 1), mat, 'leafL'), b = mesh(built('gateLeaf', 1), mat, 'leafR'); a.position.x = -1.96; b.position.x = 1.96; b.scale.x = -1; const bm = mat; b.material = bm; g.add(mesh(built('gateFrame', 1), mat, 'frame'), a, b); g.name = 'gate'; g.userData = { left: a, right: b, open(t) { a.rotation.y = t * 1.75; b.rotation.y = -t * 1.75; } }; return g; }
      if (statics[name]) return mesh(statics[name].geo, statics[name].mat, name);
      if (!BUILD[name]) throw new Error('no model ' + name); const lv = name === 'palisade' ? ((level % 3) + 3) % 3 : (name === 'tower' || name === 'barracks' || name === 'townhall') ? clamp(level | 0, 1, 3) : 1; return mesh(built(name, lv), mat, name);
    },
    info(name, level = 1) { name = ALIAS[name] || name; if (KINDS[name]) return { height: KINDS[name].h, radius: KINDS[name].r }; const h = HEIGHT[name] ?? { lord: 3.4, morak: 4.4, giant: 4.4, king: 4.9, surmag: 6.3, basilisk: 5 }[name] ?? 1, r = RADIUS[name] ?? { lord: .8, morak: 1, giant: 1, king: 1.15, surmag: 1.25, basilisk: 4 }[name] ?? .5; return { height: Array.isArray(h) ? h[clamp(level | 0, 1, 3)] : h, radius: r, length: name === 'palisade' ? 2 : name === 'hedgehog' ? 3 : name === 'gate' ? 4 : undefined }; },
    skull() { if (skullC) return skullC; const sc = cloneSkinned(gltf.c_skull.scene); sc.updateMatrixWorld(true); let m = null, hd = null; sc.traverse(o => { if (o.isSkinnedMesh) m = o; if (o.name === 'Head') hd = o; }); m.skeleton.update(); const h = new V3().setFromMatrixPosition(hd.matrixWorld), a = m.geometry.attributes, p = [], c = [], v = vec(0, 0, 0), g = new THREE.BufferGeometry(); for (let i = 0; i < a.position.count; i++) { m.getVertexPosition(i, v); p.push(v.x - h.x, v.y - h.y - .02, v.z - h.z); for (const k of ['getX', 'getY', 'getZ']) c.push(srgb(a.color[k](i)) * .8); } const ix = Array.from(m.geometry.index.array); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); g.computeVertexNormals(); return skullC = { p, c, i: ix, n: Array.from(g.attributes.normal.array) }; },
    crowd(kind, max = 100, opt = {}) { const k = ALIAS[kind] || kind, d = KINDS[k]; if (!d) throw new Error('no kind ' + kind); const b = bakes[k] || (bakes[k] = bakeKind(d, lib, low)); const c = new InstancedCrowd(k, max, b, d, { look: lib.look, ...opt }); made.push(c); return c; },
    stats(kind) { const b = bakes[ALIAS[kind] || kind]; return b && { tris: b.tris, verts: b.nV }; },
    hero(name, lk) { const C = heroes[name]; if (!C) throw new Error('no hero ' + name); const h = C === Giant ? new Giant(name === 'giant' ? 'morak' : name, lib, lk) : new C(lib, lk || lib.look); made.push(h); return h; },
    setLook(l) { lib.look = { ...DEF_LOOK, ...l }; const p = U.uPal.value, k = lib.look, s = (i, c, m, d = 0) => { p[i].set(c); const l = p[i].r * .3 + p[i].g * .59 + p[i].b * .11; p[i].lerp(new THREE.Color(l, l, l), d).multiplyScalar(m); }; s(SLOT.WOOD, k.wood, 1.7, .3); s(SLOT.ROOF, k.roof, 1.45, .18); s(SLOT.BANNER, k.banner, 1.25); s(SLOT.TRIM, k.trim, 1.05); s(SLOT.FIRE, k.fire, 1.1); s(SLOT.STONE, k.stone, 1.35); s(SLOT.FROST, FROST, 1); p[SLOT.SNOW].set(0xffffff); },
    /** Buildings plus every crowd and hero made so far */
    setSkin(l) { lib.setLook(l); for (const x of made) x.setSkin(lib.look); },
    update(dt, o = {}) { U.uTime.value = (U.uTime.value + dt) % 1000; if (o.night !== undefined) U.uNight.value = o.night; if (o.winter !== undefined) U.uWinter.value = o.winter; },
  };
  lib.setLook(look || DEF_LOOK); return lib;
}
