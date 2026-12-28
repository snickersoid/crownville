// Procedural geometry of «Рубеж»: textured timber, stone and tiles in one draw call per building.
// Vertex attributes: color = own shade, aMat = (palette slot, glow, flame phase). Texture = models/atlas.webp (wood | stone | plaster | rough).
import * as THREE from 'three';

export const SLOT = { NONE: 0, WOOD: 1, ROOF: 2, BANNER: 3, TRIM: 4, FIRE: 5, STONE: 6, FROST: 7, SNOW: 8 };
const S = SLOT, V = (x, y, z) => new THREE.Vector3(x, y, z);
const TEX = { wood: [0, .5, 1.3], stone: [.5, .5, 1.7], plaster: [0, 0, 2.4], rough: [.5, 0, 1.6] };
function rng(seed) { let s = seed >>> 0 || 1; return () => { s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9 | 0; const t = s ^ (s >>> 13); return ((Math.imul(t, 3266489917) ^ (t >>> 16)) >>> 0) / 4294967296; }; }

export class Builder {
  constructor(seed = 1) { this.p = []; this.n = []; this.u = []; this.c = []; this.m = []; this.i = []; this.r = rng(seed); this.M = new THREE.Matrix4(); this.ao = 1; }
  /** local frame for the next pieces */
  at(x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0) { this.M = new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), V(1, 1, 1)); return this; }
  /** polygon (3-4 corners, counter-clockwise from outside) */
  poly(pts, o = {}) {
    const q = pts.map(v => v.clone().applyMatrix4(o.M || this.M)), e1 = q[1].clone().sub(q[0]), e2 = q[q.length - 1].clone().sub(q[0]), n = e1.clone().cross(e2).normalize();
    const T = TEX[o.tex || 'wood'], L1 = e1.length(), L2 = e2.length(), swap = o.grain === 'u' || (o.grain !== 'v' && T === TEX.wood && L1 > L2);
    const su = Math.min(.92, (swap ? L2 : L1) / T[2] * (T === TEX.wood ? 1.6 : 1)), sv = Math.min(.92, (swap ? L1 : L2) / T[2]), ou = .04 + this.r() * (.92 - su), ov = .04 + this.r() * (.92 - sv);
    const k = 1 + (this.r() - .5) * (o.vary ?? .16), c = o.col || [1, 1, 1], b = this.p.length / 3, sl = o.slot || 0, gl = o.glow || 0;
    q.forEach((v, i) => {
      const uv = [[0, 0], [1, 0], [1, 1], [0, 1]][q.length === 3 && i === 2 ? 3 : i]; const a = swap ? uv[1] : uv[0], d = swap ? uv[0] : uv[1];
      this.p.push(v.x, v.y, v.z); const nn = o.nrm ? o.nrm[i].clone().transformDirection(o.M || this.M) : n; this.n.push(nn.x, nn.y, nn.z);
      this.u.push(T[0] + (ou + a * su) * .5, T[1] + (ov + d * sv) * .5);
      const s = this.ao && !gl ? .62 + .38 * Math.min(1, Math.max(0, v.y / .9)) : 1, g = o.grad ? o.grad[i] : 1; this.c.push(c[0] * k * s * g, c[1] * k * s * g, c[2] * k * s * g); this.m.push(sl, gl, o.flame ? 1 : 0);
    });
    this.i.push(b, b + 1, b + 2); if (q.length === 4) this.i.push(b, b + 2, b + 3); return this;
  }
  /** box centred at x,z with its bottom at y (o.mid: centred in y too); skip: string of faces to leave out: 'xXyYzZ' */
  box(x, y, z, w, h, d, o = {}) {
    const a = w / 2, c = d / 2, y0 = o.mid ? y - h / 2 : y, y1 = y0 + h, t = o.taper ?? 1, A = a * t, C = c * t, s = o.skip || '';
    const q = (l, f) => s.includes(f) || this.poly(l.map(p => V(x + p[0], p[1], z + p[2])), o);
    q([[-a, y0, c], [a, y0, c], [A, y1, C], [-A, y1, C]], 'Z'); q([[a, y0, -c], [-a, y0, -c], [-A, y1, -C], [A, y1, -C]], 'z');
    q([[a, y0, c], [a, y0, -c], [A, y1, -C], [A, y1, C]], 'X'); q([[-a, y0, -c], [-a, y0, c], [-A, y1, C], [-A, y1, -C]], 'x');
    q([[-A, y1, C], [A, y1, C], [A, y1, -C], [-A, y1, -C]], 'Y'); if (o.bottom) q([[-a, y0, -c], [a, y0, -c], [a, y0, c], [-a, y0, c]], 'y'); return this;
  }
  /** beam between two points */
  beam(a, b, w, h, o = {}) {
    const A = V(...a), B = V(...b), L = A.distanceTo(B), m = this.M, z = B.clone().sub(A).normalize(), up = Math.abs(z.y) > .95 ? V(1, 0, 0) : V(0, 1, 0), x = up.clone().cross(z).normalize(), y = z.clone().cross(x);
    this.M = m.clone().multiply(new THREE.Matrix4().makeBasis(x, y, z).setPosition(A.add(B).multiplyScalar(.5))); this.box(0, 0, 0, w, h, L, { bottom: 1, mid: 1, ...o }); this.M = m; return this;
  }
  /** round post; r1 = top radius, tip = length of the sharpened end */
  log(a, b, r, r1 = r, o = {}) {
    const A = V(...a), B = V(...b), z = B.clone().sub(A), L = z.length(); z.normalize(); const up = Math.abs(z.y) > .95 ? V(1, 0, 0) : V(0, 1, 0), x = up.clone().cross(z).normalize(), y = z.clone().cross(x), n = o.n || 6;
    const ring = (d, R) => Array.from({ length: n }, (_, i) => { const t = i / n * 6.2832; return A.clone().addScaledVector(z, d).addScaledVector(x, Math.cos(t) * R).addScaledVector(y, Math.sin(t) * R); });
    const nr = Array.from({ length: n }, (_, i) => { const t = i / n * 6.2832; return V(0, 0, 0).addScaledVector(x, Math.cos(t)).addScaledVector(y, Math.sin(t)); });
    const tip = o.tip || 0, R0 = ring(0, r), R1 = ring(L - tip, r1), top = A.clone().addScaledVector(z, L), k = { ...o, grain: 'v' };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n; this.poly([R0[i], R0[j], R1[j], R1[i]], { ...k, nrm: [nr[i], nr[j], nr[j], nr[i]], vary: .06 });
      if (tip) this.poly([R1[i], R1[j], top], { ...k, col: o.tipCol || [1.45, 1.35, 1.2] }); else if (!o.open) this.poly([R1[i], R1[j], top], { ...k, col: o.tipCol || o.col || [1.25, 1.2, 1.1] });
    } return this;
  }
  /** smooth sheet of snow: pts[row][col] in the local frame, rows go down the slope, columns to the right as seen from outside */
  sheet(pts, up) {
    const R = pts.length, C = pts[0].length, b = this.p.length / 3, P = pts.map(r => r.map(v => v.clone().applyMatrix4(this.M))), at = (r, c) => P[Math.max(0, Math.min(R - 1, r))][Math.max(0, Math.min(C - 1, c))];
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) { const v = P[r][c], n = at(r + 1, c).clone().sub(at(r - 1, c)).cross(at(r, c + 1).clone().sub(at(r, c - 1))).normalize(); if (up && r === 0) n.copy(up); this.p.push(v.x, v.y, v.z); this.n.push(n.x, n.y, n.z); this.u.push(.25, .25); this.c.push(.87, .915, .985); this.m.push(S.SNOW, 0, 0); }
    for (let r = 0; r < R - 1; r++) for (let c = 0; c < C - 1; c++) { const a = b + r * C + c; this.i.push(a, a + C, a + 1, a + 1, a + C, a + C + 1); } return this;
  }
  /** pointed roof on four sides with a cap of snow */
  spire(x, y, z, w, h) {
    const m = this.M; for (let k = 0; k < 4; k++) { this.M = m.clone().multiply(new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, k * Math.PI / 2, 0)), V(1, 1, 1))); const n = 5, a = w / 2, q = t => a * (1 - t) ** 1.12 + .015;
      for (let i = 0; i < 3; i++) { const t = i / n, u = (i + 1) / n, l = .05; this.poly([V(-q(t) - l, h * t - .04, q(t) + l), V(q(t) + l, h * t - .04, q(t) + l), V(q(u), h * u, q(u)), V(-q(u), h * u, q(u))], { slot: S.ROOF, tex: 'rough', col: i % 2 ? [.85, .85, .85] : [1.02, 1, .98], vary: .04, grad: [1.1, 1.1, .75, .75] }); }
      const row = (t, o) => [-1, -.5, 0, .5, 1].map((c, i) => V(c * (q(t) + o), h * (t + (i % 2 ? -.035 : i === 2 ? .02 : 0) * (o > 0 && t < .5 ? 1 : 0)), q(t) + o)); this.sheet([row(1, .01), row(.72, .075), row(.45, .085), row(.36, .0)]); }
    this.M = m; this.log([x, y + h * .97, z], [x, y + h + .5, z], .035, .02, { n: 5, slot: S.TRIM, tex: 'plaster' }); this.box(x, y + h + .3, z, .2, .2, .2, { slot: S.TRIM, tex: 'plaster', bottom: 1 }); return this;
  }
  /** round clock face, glows like a window */
  clock(side, off, y, dist, r) { const m = this.M; this.M = m.clone().multiply(new THREE.Matrix4().makeRotationY({ Z: 0, X: Math.PI / 2 }[side])); const z = dist, T = { tex: 'plaster', vary: 0 }; this.log([off, y, z], [off, y, z + .08], r * 1.16, r * 1.16, { ...T, slot: S.TRIM, n: 14 }); this.log([off, y, z + .05], [off, y, z + .1], r, r, { ...T, slot: S.FIRE, glow: .85, n: 14, col: [1.1, 1.05, .9], tipCol: [1.1, 1.05, .9] }); const K = { tex: 'rough', col: [.08, .06, .06], bottom: 1 }; this.beam([off, y, z + .12], [off, y + r * .82, z + .12], .055, .03, K); this.beam([off, y, z + .12], [off - r * .42, y + r * .36, z + .12], .07, .03, K); this.M = m; return this; }
  /** tongue of fire: glow 2 makes the shader move it */
  flame(x, y, z, r, h, slot = S.FIRE) {
    for (let k = 0; k < 3; k++) { const R = r * (1 - k * .28), H = h * (1 - k * .22), n = 5, a0 = k * .7; for (let i = 0; i < n; i++) { const a = a0 + i / n * 6.2832, b = a0 + (i + 1) / n * 6.2832, m = H * .32; const l = [[1, .5, .3], [1.1, .95, .6], [1.3, 1.5, 1.6]][k], p = [V(x + Math.cos(b) * R * .6, y, z + Math.sin(b) * R * .6), V(x + Math.cos(a) * R * .6, y, z + Math.sin(a) * R * .6), V(x + Math.cos(a) * R, y + m, z + Math.sin(a) * R), V(x + Math.cos(b) * R, y + m, z + Math.sin(b) * R)], o = { slot, glow: 1.25, flame: 1, tex: 'plaster', col: slot === S.FROST ? l.map(v => .35 + v * .6) : l, vary: 0 }; this.poly(p, o); this.poly([p[3], p[2], V(x, y + H, z)], o); } } return this;
  }
  /** pointed crystal */
  crystal(x, y, z, r, h, tilt = 0, dir = 0) { const m = this.M; this.M = m.clone().multiply(new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.cos(dir) * tilt, 0, -Math.sin(dir) * tilt)), V(1, 1, 1))); for (let i = 0; i < 5; i++) { const a = i / 5 * 6.2832, b = (i + 1) / 5 * 6.2832, A = V(Math.cos(b) * r, h * .62, Math.sin(b) * r), B = V(Math.cos(a) * r, h * .62, Math.sin(a) * r), o = { slot: S.FROST, glow: .42, tex: 'plaster', vary: .35 }; this.poly([V(A.x * .7, 0, A.z * .7), V(B.x * .7, 0, B.z * .7), B, A], o); this.poly([A, B, V(0, h, 0)], { ...o, col: [1.3, 1.3, 1.3] }); } this.M = m; return this; }
  /** tiled gable roof; ridge along local x: length L, span W, eaves at y, ridge at y+h */
  roof(L, W, y, h, o = {}) {
    const m = this.M, run = Math.hypot(W / 2, h), a = Math.atan2(h, W / 2), rows = Math.max(3, Math.round(run / .34)), cols = Math.max(3, Math.round(L / .36)), rs = run / rows, cs = L / cols, sn = o.snow ?? .7, ph = this.r() * 6, lim = run * sn, up = V(0, 1, 0).transformDirection(m);
    for (const side of [1, -1]) {
      const F = new THREE.Matrix4().compose(V(0, y + h, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, side > 0 ? 0 : Math.PI, 0)), V(1, 1, 1)); const T = new THREE.Matrix4().makeRotationX(a);
      this.M = m.clone().multiply(F).multiply(T); // local z runs down the slope, y = outside
      this.box(0, -.09, run / 2, L * .985, .05, run, { slot: S.WOOD, col: [.5, .5, .5], bottom: 1, skip: 'Y' });
      const edge = (x) => lim * (1 + .11 * Math.sin(x * 2.2 + ph + side) + .06 * Math.sin(x * 4.7 + ph * 2));
      if (sn) {
        const nx = Math.max(7, Math.round(L / .3)), H = .17, xs = [-L / 2 - .07, -L / 2 + .02]; for (let i = 1; i < nx; i++) xs.push(-L / 2 + .02 + (L - .04) * i / nx); xs.push(L / 2 - .02, L / 2 + .07);
        this.sheet([[0, 1], [.3, 1], [.7, .97], [.93, .8], [1, -.2]].map(([t, k], j) => xs.map((x, i) => { const e = i === 0 || i === xs.length - 1 ? .05 : 1, y = j === 4 ? -.03 : Math.max(.035, H * k * e); return V(x, y, j ? edge(x) * t : -y * Math.tan(a)); })), up);
      }
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const x = -L / 2 + (c + .5) * cs; if (sn && (r + 1) * rs < edge(x) * .95) continue; /* under the snow */ const x0 = x + (r % 2 ? .04 : -.04), z = (r + .5) * rs, k = .82 + this.r() * .4, j = (this.r() - .5) * .02, lift = .035 + (this.r() > .93 ? .03 : 0);
        const w = cs * .95, d = rs * 1.12, col = [k * (1.02 + j * 3), k * (.98 + j), k * .96], q = [V(x - w / 2, lift + .055, z + d / 2), V(x + w / 2, lift + .055, z + d / 2), V(x + w / 2, -.02, z - d / 2), V(x - w / 2, -.02, z - d / 2)], oo = { slot: S.ROOF, col, tex: 'rough', vary: .05, grad: [1.12, 1.12, .72, .72] };
        this.poly(q, oo); const e = V(0, -.075, 0); this.poly([q[0].clone().add(e), q[1].clone().add(e), q[1], q[0]], { ...oo, grad: null, col: col.map(v => v * .62) });
        if (c === 0 || c === cols - 1 || this.r() > .7) { const s = c === 0 ? 0 : 1; this.poly(s ? [q[1].clone().add(e), q[2].clone().add(e), q[2], q[1]] : [q[3].clone().add(e), q[0].clone().add(e), q[0], q[3]], { ...oo, grad: null, col: col.map(v => v * .7) }); }
      }
      // barge boards on the gables
      for (const s of [-1, 1]) this.box(s * (L / 2 + .02), -.12, run / 2, .09, .2, run + .08, { slot: S.WOOD, col: [.78, .74, .7], bottom: 1 });
    }
    this.M = m; if (!sn) this.box(0, y + h - .02, 0, L + .06, .12, .2, { slot: S.ROOF, col: [.7, .68, .66], tex: 'rough' });
    if (o.finial) for (const s of [-1, 1]) this.log([s * L / 2, y + h, 0], [s * L / 2, y + h + .55, 0], .035, .012, { n: 4, slot: S.WOOD, col: [.4, .4, .42] });
    return this;
  }
  /** half-timbered house: walls w x d, wall height h, gable roof of height rh, ridge along x */
  house(w, d, h, rh, o = {}) {
    const m = this.M, base = o.base ?? .45, P = { tex: 'plaster', col: o.plaster || [1.3, 1.22, 1.08], vary: .06 }, B = { slot: S.WOOD, col: [.72, .66, .6] }, bw = .13;
    this.box(0, 0, 0, w + .12, base, d + .12, { tex: 'stone', slot: S.STONE, col: [.95, .93, .92], skip: '' });
    this.box(0, base, 0, w, h - base, d, { ...P, skip: 'Y' });
    for (const s of [-1, 1]) this.poly(s > 0 ? [V(w / 2, h, d / 2), V(w / 2, h, -d / 2), V(w / 2, h + rh, 0)] : [V(-w / 2, h, -d / 2), V(-w / 2, h, d / 2), V(-w / 2, h + rh, 0)], P);
    // frame: posts, rails and braces on all four sides
    for (const s of [-1, 1]) {
      const x = s * (w / 2 + .01), z = s * (d / 2 + .01);
      for (const t of [-1, 1]) this.box(t * w / 2, base, z - s * .01, bw + .05, h - base, bw + .05, B);
      const nx = Math.max(2, Math.round(w / 1.1)); for (let i = 1; i < nx; i++) this.box(-w / 2 + w * i / nx, base, z, bw * .8, h - base, bw * .7, B);
      const nz = Math.max(2, Math.round(d / 1.1)); for (let i = 1; i < nz; i++) this.box(x, base, -d / 2 + d * i / nz, bw * .7, h - base, bw * .8, B);
      for (const y of [base, h - .1]) { this.box(0, y, z, w + .1, .12, bw * .8, B); this.box(x, y, 0, bw * .8, .12, d + .1, B); }
      this.beam([-w / 2, base + .1, z], [-w / 2 + w / nx, h - .1, z], .09, .09, B); this.beam([w / 2, base + .1, z], [w / 2 - w / nx, h - .1, z], .09, .09, B);
      this.beam([x, base + .1, -d / 2], [x, h - .1, -d / 2 + d / nz], .09, .09, B); this.beam([x, base + .1, d / 2], [x, h - .1, d / 2 - d / nz], .09, .09, B);
      this.box(x, h, 0, bw * .8, rh * .96, bw, B); this.beam([x, h, -d * .28], [x, h + rh * .5, 0], .08, .08, B); this.beam([x, h, d * .28], [x, h + rh * .5, 0], .08, .08, B);
    }
    const ov = o.over ?? .34; this.roof(w + ov * 2, d + ov * 2, h - rh * ov * 2 / d * .96, rh * (1 + ov * 2 / d) + .02, o);
    this.M = m; return this;
  }
  /** opening on a wall: side 'X','x','Z','z' ; lit window or a door */
  window(side, off, y, dist, w = .42, h = .5) { const m = this.M; this.M = m.clone().multiply(new THREE.Matrix4().makeRotationY({ Z: 0, X: Math.PI / 2, z: Math.PI, x: -Math.PI / 2 }[side])); const z = dist + .03; this.box(off, y - .06, z, w + .16, h + .14, .08, { slot: S.WOOD, col: [.5, .46, .42] }); this.poly([V(off - w / 2, y, z + .045), V(off + w / 2, y, z + .045), V(off + w / 2, y + h, z + .045), V(off - w / 2, y + h, z + .045)], { slot: S.FIRE, glow: .85, tex: 'plaster', col: [.95, .9, .75], vary: .05 }); this.box(off, y, z + .03, .04, h, .06, { slot: S.WOOD, col: [.45, .4, .38] }); this.box(off, y + h * .5, z + .03, w, .04, .06, { slot: S.WOOD, col: [.45, .4, .38] }); this.box(off, y - .12, z + .06, w + .26, .07, .2, { slot: S.WOOD, col: [.7, .65, .6] }); this.M = m; return this; }
  door(side, off, dist, w = .75, h = 1.25) { const m = this.M; this.M = m.clone().multiply(new THREE.Matrix4().makeRotationY({ Z: 0, X: Math.PI / 2, z: Math.PI, x: -Math.PI / 2 }[side])); const z = dist + .04; this.box(off, 0, z, w + .26, h + .14, .12, { slot: S.WOOD, col: [.52, .47, .43] }); for (let i = 0; i < 3; i++) this.box(off - w / 2 + (i + .5) * w / 3, .04, z + .05, w / 3 - .02, h - .04, .08, { slot: S.WOOD, col: [.95, .7, .52] }); for (const y of [.25, .85]) this.box(off, y, z + .08, w * .9, .07, .06, { tex: 'rough', col: [.2, .2, .23] }); this.box(off, 0, z + .24, w + .4, .09, .42, { tex: 'stone', slot: S.STONE }); this.M = m; return this; }
  /** heraldic shield with a bow, as on the roof of the barracks */
  shield(x, y, z, s, ry, rx = 0) {
    const m = this.M; this.M = m.clone().multiply(new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, 0, 'YXZ')), V(s, s, s)));
    const face = (k, zz, o) => { const p = [[-.5, .5], [.5, .5], [.5, -.05], [0, -.6], [-.5, -.05]].map(q => V(q[0] * k, q[1] * k, zz)); this.poly([p[4], p[2], p[1], p[0]], o); this.poly([p[4], p[3], p[2]], o); };
    this.box(0, .22, 0, 1, .55, .1, { slot: S.TRIM, tex: 'plaster', mid: 1 }); face(1.06, .05, { slot: S.TRIM, tex: 'plaster', vary: 0 }); face(.9, .07, { slot: S.BANNER, tex: 'plaster', vary: 0 });
    const g = { slot: S.TRIM, tex: 'plaster', col: [1.25, 1.2, 1.1], bottom: 1 }; const arc = [[-.12, .36], [.12, .2], [.17, 0], [.1, -.2], [-.12, -.36]]; for (let i = 1; i < 5; i++) this.beam([arc[i - 1][0], arc[i - 1][1], .1], [arc[i][0], arc[i][1], .1], .06, .05, g);
    this.beam([-.12, .36, .1], [-.12, -.36, .1], .02, .02, g); this.beam([-.3, 0, .11], [.32, 0, .11], .035, .035, g); this.M = m; return this;
  }
  /** hanging cloth with a swallow tail */
  cloth(x, y, z, w, h, ry = 0, slot = S.BANNER) { const m = this.M; this.M = m.clone().multiply(new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), V(1, 1, 1))); const n = 4, o = { slot, tex: 'plaster', vary: .04 }; for (const [k, zz, s] of [[1.08, 0, S.TRIM], [.9, .012, slot]]) for (let c = 0; c < n; c++) { const a = (-.5 + c / n) * w * k, b = (-.5 + (c + 1) / n) * w * k, t = (q) => -h * (k > 1 ? 1.03 : 1) - (Math.abs(q) / w * .5) * h * .3, wv = q => Math.sin(q / w * 9) * .03 + zz; this.poly([V(a, t(a), wv(a)), V(b, t(b), wv(b)), V(b, 0, wv(b)), V(a, 0, wv(a))], { ...o, slot: s, grad: c % 2 ? [.85, 1.05, 1.05, .85] : [1.05, .85, .85, 1.05] }); if (k > 1) this.poly([V(b, t(b), wv(b) - .01), V(a, t(a), wv(a) - .01), V(a, 0, wv(a) - .01), V(b, 0, wv(b) - .01)], { ...o, slot: s }); } this.M = m; return this; }
  geometry() {
    const g = new THREE.BufferGeometry(), f = (a, n, T = THREE.Float32BufferAttribute) => new T(a, n);
    g.setAttribute('position', f(this.p, 3)); g.setAttribute('normal', f(this.n, 3)); g.setAttribute('uv', f(this.u, 2)); g.setAttribute('color', f(this.c, 3)); g.setAttribute('aMat', f(this.m, 3)); g.setIndex(this.i); g.computeBoundingSphere(); g.computeBoundingBox(); return g;
  }
}

const W = (k = 1) => ({ slot: S.WOOD, col: [k, k * .98, k * .96] }), ST = (k = 1) => ({ slot: S.STONE, tex: 'stone', col: [k, k, k] });

// ---- buildings: level -> Builder; heights follow TOWER_H in config.js ---------------------------
export const BUILD = {
  tower(lv) {
    const b = new Builder(10 + lv);
    if (lv === 1) {
      const H = 2.6, r = .98, t = 1.0;
      for (const x of [-1, 1]) for (const z of [-1, 1]) { b.beam([x * r * 1.06, 0, z * r * 1.06], [x * t * .94, H, z * t * .94], .2, .2, W(.92)); b.box(x * r * 1.06, 0, z * r * 1.06, .34, .16, .34, ST(.9)); }
      for (const s of [-1, 1]) for (const y of [.75, 2.15]) { b.beam([-r, y, s * r], [r, y, s * r], .1, .13, W(.85)); b.beam([s * r, y, -r], [s * r, y, r], .1, .13, W(.85)); }
      for (const s of [-1, 1]) { b.beam([-r, .8, s * r * 1.02], [r, 2.15, s * r * 1.02], .07, .1, W(.75)); b.beam([s * r * 1.02, .8, r], [s * r * 1.02, 2.15, -r], .07, .1, W(.75)); }
      platform(b, H, 1.28, W, 1.05); ladder(b, 0, H, 1.18);
      b.cloth(1.33, H + .02, 0, .62, .82, Math.PI / 2);
    } else {
      const H = lv === 2 ? 3 : 3.5, w = lv === 2 ? 1.95 : 2.05, k = lv === 2 ? .98 : 1.12;
      b.box(0, 0, 0, w + .42, .3, w + .42, ST(k * .85)); b.box(0, .3, 0, w + .22, .3, w + .22, ST(k * .92));
      const n = 4, hh = (H - .7) / n; for (let i = 0; i < n; i++) b.box(0, .6 + i * hh, 0, w + .08 - i * .05, hh, w + .08 - i * .05, { ...ST(k * (i % 2 ? 1 : .95)), skip: 'Y', vary: .1 });
      for (const x of [-1, 1]) for (const z of [-1, 1]) for (let i = 0; i < 7; i++) b.box(x * (w / 2 - .02 - i * .015), .6 + i * .32, z * (w / 2 - .02 - i * .015), i % 2 ? .3 : .42, .3, i % 2 ? .42 : .3, { ...ST(k * 1.12), skip: 'Y' });
      for (const s of ['X', 'Z']) b.window(s, 0, 1.55, w / 2 - .04, .2, .55); b.door('Z', .3, w / 2 + .03, .55, .95);
      for (let i = -2; i <= 2; i++) for (const s of [-1, 1]) { b.box(i * .46, H - .42, s * (w / 2 + .12), .16, .3, .3, ST(k * .9)); b.box(s * (w / 2 + .12), H - .42, i * .46, .3, .3, .16, ST(k * .9)); }
      const p = w / 2 + .3; b.box(0, H - .14, 0, p * 2, .14, p * 2, { ...ST(k * .95), bottom: 1 });
      for (let i = -2; i <= 2; i++) for (const s of [-1, 1]) for (const [x, z, a, d] of [[i * .52, s * (p - .1), .3, .2], [s * (p - .1), i * .52, .2, .3]]) b.box(x, H, z, a, i % 2 ? .28 : .5, d, ST(k * (i % 2 ? .95 : 1.08)));
      if (lv === 2) { for (const x of [-1, 1]) for (const z of [-1, 1]) b.log([x * p * .93, H, z * p * .93], [x * p * .93, H + .78, z * p * .93], .07, .05, { ...W(.8), tip: .16 }); b.cloth(p + .03, H - .1, 0, .7, 1.25, Math.PI / 2); b.cloth(0, H - .1, p + .03, .7, 1.25); }
      else {
        b.box(0, H - .24, 0, p * 2 + .06, .08, p * 2 + .06, { slot: S.TRIM, tex: 'plaster', bottom: 1 });
        for (const x of [-1, 1]) for (const z of [-1, 1]) { const X = x * p * .92, Z = z * p * .92; b.box(X, H, Z, .36, .72, .36, ST(k * 1.05)); b.box(X, H + .72, Z, .46, .09, .46, { slot: S.TRIM, tex: 'plaster' }); b.crystal(X, H + .78, Z, .13, .75); for (let i = 0; i < 4; i++) b.crystal(X + Math.cos(i * 1.57 + .7) * .1, H + .78, Z + Math.sin(i * 1.57 + .7) * .1, .07, .42, .5, i * 1.57 + .7); b.flame(X, H + .82, Z, .2, .95, S.FROST); }
        for (const s of [-1, 1]) for (const i of [-.55, 0, .55]) { b.crystal(i * p, H + .3, s * p * .98, .06, .42, .3, s > 0 ? 0 : 3.14); b.crystal(s * p * .98, H + .3, i * p, .06, .42, .3, s * 1.57); }
        b.cloth(p + .03, H - .3, 0, .8, 1.5, Math.PI / 2); b.cloth(0, H - .3, p + .03, .8, 1.5);
      }
    } return b;
  },
  // panel 2 m long, runs along local x, outer side = +z
  palisade(v) {
    const b = new Builder(40 + v), n = 9; for (let i = 0; i < n; i++) { const x = -1 + (i + .5) * 2 / n, h = 1.66 + (b.r() - .5) * .3, w = 2 / n * .96, lean = (b.r() - .5) * .05, k = 1.1 + b.r() * .5, o = { slot: S.WOOD, col: [k, k * .97, k * .93] }; b.at(x, 0, 0, 0, 0, lean); b.box(0, 0, 0, w, h - .2, .1, { ...o, skip: 'Y' }); const a = w / 2, c = .05, y = h - .2, t = [1.5, 1.4, 1.25].map(q => q * k); for (const q of [[[-a, c], [a, c]], [[a, -c], [-a, -c]], [[a, c], [a, -c]], [[-a, -c], [-a, c]]]) b.poly([V(q[0][0], y, q[0][1]), V(q[1][0], y, q[1][1]), V(0, h, 0)], { ...o, col: t }); }
    b.at(); for (const y of [.5, 1.12]) b.box(0, y, -.1, 2.02, .13, .09, { ...W(.7), bottom: 1 }); b.log([.98, 0, -.13], [.98, 1.5, -.13], .085, .075, W(.75)); b.beam([.98, .95, -.16], [.98, 0, -.75], .09, .09, W(.68)); return b;
  },
  // corner / end post of the palisade
  post() { const b = new Builder(48); b.log([0, 0, 0], [0, 2.05, 0], .15, .13, { ...W(.85), tip: .28 }); b.box(0, 1.35, 0, .33, .09, .33, { tex: 'rough', col: [.28, .28, .32] }); return b; },
  gateFrame() {
    const b = new Builder(50); for (const s of [-1, 1]) { b.log([s * 2.12, 0, 0], [s * 2.12, 2.75, 0], .19, .16, { ...W(.85), tip: .34 }); b.log([s * 2.12, 0, -.42], [s * 2.12, 1.9, -.42], .12, .1, { ...W(.75), tip: .2 }); for (const y of [.55, 1.5]) b.box(s * 2.12, y, 0, .43, .1, .43, { tex: 'rough', col: [.26, .26, .3] }); b.cloth(s * 2.12, 2.1, .2, .42, .95); b.box(s * 2.12, 0, 0, .52, .2, .52, ST(.85)); } return b;
  },
  // leaf 2 m wide, hinge at x=0, grows to +x
  gateLeaf() {
    const b = new Builder(52), n = 7, w = 1.93 / n; for (let i = 0; i < n; i++) { const h = 1.72 + .34 * Math.sin((i + .5) / n * 1.57) + (b.r() - .5) * .07, k = .95 + b.r() * .3, x = .04 + (i + .5) * w, o = { slot: S.WOOD, col: [k * 1.08, k * 1.02, k * .92] }; b.box(x, .06, 0, w * .96, h - .22, .1, { ...o, skip: 'Y', bottom: 1 }); const a = w * .48, c = .05, y = h - .16; for (const q of [[[-a, c], [a, c]], [[a, -c], [-a, -c]], [[a, c], [a, -c]], [[-a, -c], [-a, c]]]) b.poly([V(x + q[0][0], y, q[0][1]), V(x + q[1][0], y, q[1][1]), V(x, h, 0)], o); }
    for (const s of [-1, 1]) { for (const y of [.4, 1.38]) b.box(1, y, s * .08, 1.9, .15, .07, { ...W(.72), bottom: 1 }); b.beam([.1, .48, s * .085], [1.88, 1.42, s * .085], .14, .06, W(.72)); for (const y of [.44, 1.42]) for (const x of [.25, .9, 1.6]) b.box(x, y, s * .125, .07, .07, .03, { tex: 'rough', col: [.22, .22, .26] }); } return b;
  },
  barracks(lv) {
    const b = new Builder(60 + lv);
    if (lv === 1) { b.house(2.9, 2.5, 1.55, 1.35, { finial: 1 }); b.door('X', .1, 1.45); b.window('Z', -.72, .75, 1.25); b.window('Z', .72, .75, 1.25); roofShield(b, .1, 1.55, 1.35, 2.5, .62); b.at(); barrel(b, 1.75, 1.0); return b; }
    if (lv === 2) {
      b.at(-.55, 0, -.35).house(3, 2.5, 1.95, 1.5, { finial: 1 }); b.window('Z', -.8, 1.05, 1.25); b.window('X', .5, 1.05, 1.5); roofShield(b, -.75, 1.95, 1.5, 2.5, .66);
      b.at(.62, 0, .72, -Math.PI / 2).house(2.3, 1.9, 1.5, 1.15, { finial: 1 }); b.at(.62, 0, .72); b.door('Z', 0, 1.15); b.window('X', .1, .75, .95); b.shield(0, 2.05, 1.32, .42, 0); b.at(); barrel(b, 1.9, .2); barrel(b, 2.15, .55); return b;
    }
    b.at(-.75, 0, -.55).house(3, 2.6, 2.75, 1.65, { finial: 1 }); for (const x of [-.8, .8]) b.window('Z', x, 1.85, 1.3); b.window('X', .3, 1.85, 1.5); roofShield(b, .35, 2.75, 1.65, 2.6, .85); b.box(-.9, 2.8, -.5, .5, 2.05, .5, ST(.85)); b.box(-.9, 4.85, -.5, .62, .12, .62, ST(1));
    b.at(1.2, 0, -.6).house(1.9, 2.1, 1.75, 1.2, { finial: 1 }); b.window('X', 0, .85, .95);
    b.at(.35, 0, .95, -Math.PI / 2).house(2.3, 2.15, 1.9, 1.35, { finial: 1 }); b.at(.35, 0, .95); b.door('Z', 0, 1.15, .85, 1.3); b.window('X', .3, .95, 1.075); b.shield(0, 2.5, 1.33, .55, 0); b.at(-1.55, 0, 1.0); b.window('Z', 0, .8, -.24); b.at();
    for (const s of [-1, 1]) { b.log([.35 + s * 1.25, 0, 2.2], [.35 + s * 1.25, 2.4, 2.2], .05, .04, W(.7)); b.cloth(.35 + s * 1.25, 2.35, 2.25, .46, 1.05); } barrel(b, 2.35, .75); barrel(b, 2.1, 1.1); return b;
  },
  house_b() { const b = new Builder(80); b.house(2.6, 2.2, 1.7, 1.45, { plaster: [1.24, 1.16, 1.02] }); b.box(-.7, 1.9, -.4, .42, 1.75, .42, ST(.8)); b.box(-.7, 3.62, -.4, .52, .1, .52, ST(1)); b.door('X', .3, 1.3, .65, 1.15); b.window('X', -.55, .75, 1.3, .36, .45); b.window('Z', -.6, .8, 1.1); b.window('Z', .6, .8, 1.1); barrel(b, 1.6, -.9); return b; },
  house_c() { const b = new Builder(84); b.house(3.1, 2.3, 1.75, 1.6, { finial: 1 }); b.box(.85, 1.9, -.45, .46, 1.95, .46, ST(.85)); b.box(.85, 3.82, -.45, .56, .1, .56, ST(1)); b.box(.85, 3.92, -.45, .5, .1, .5, { slot: S.SNOW, tex: 'plaster', col: [.87, .915, .985], taper: .7 }); b.door('Z', .55, 1.15, .7, 1.2); b.window('Z', -.75, .8, 1.15, .5, .52); b.window('X', 0, .8, 1.55, .46, .5); barrel(b, 1.75, .95); return b; },
  crates() { const b = new Builder(142), one = (x, y, z, s, ry) => { b.at(x, y, z, ry); b.box(0, 0, 0, s, s * .9, s, W(1.05)); for (const X of [-1, 1]) for (const Z of [-1, 1]) b.box(X * s * .48, 0, Z * s * .48, .09, s * .94, .09, W(.7)); for (const q of [-1, 1]) for (const Y of [0, s * .8]) { b.box(0, Y, q * s * .49, s, .09, .06, W(.72)); b.box(q * s * .49, Y, 0, .06, .09, s, W(.72)); } b.box(0, s * .9, 0, s * .96, .1, s * .96, { slot: S.SNOW, tex: 'plaster', col: [.87, .915, .985], taper: .86, vary: 0 }); }; one(-.42, 0, .1, .72, .2); one(.42, 0, -.12, .64, -.25); one(-.05, .72, -.02, .5, .5); b.at(); barrel(b, .35, .62); return b; },
  // 1 = foundation, 2 = walls in scaffolding, 3 = ready
  townhall(lv) {
    const b = new Builder(160 + lv); b.box(0, 0, 0, 4.7, .14, 4.3, ST(.82));
    if (lv < 3) {
      const w = 1.95, d = 1.75, h = lv === 1 ? .55 : 2.1; for (const [x, z, a, c] of [[0, -d, w * 2, .3], [-w, 0, .3, d * 2]]) { b.box(x, .14, z, a, Math.min(h, .6), c, ST(.98)); if (lv > 1) { b.box(x, .74, z, a - .06, h - .74, c * .7, { tex: 'plaster', col: [1.3, 1.22, 1.08] }); } }
      if (lv > 1) for (const t of [-1, -.35, .35, 1]) { b.box(t * w, .7, -d + .13, .15, h - .5, .12, W(.72)); b.box(-w + .13, .7, t * d, .12, h - .5, .15, W(.72)); }
      const H = lv === 1 ? 1.7 : 3.1; for (const x of [-1, 0, 1]) for (const z of [-1, 1]) if (z < 0 || lv > 1 && x < 0 || x < 0) b.log([x * 2.2, 0, z * 2.05], [x * 2.2, H, z * 2.05], .06, .05, { ...W(.95), n: 5 });
      for (const y of lv === 1 ? [1.4] : [1.5, 2.8]) { b.beam([-2.3, y, -2.05], [2.3, y, -2.05], .08, .08, W(.9)); b.beam([-2.2, y, -2.1], [-2.2, y, 2.1], .08, .08, W(.9)); if (lv > 1) { b.box(0, y + .05, -2.0, 4.4, .06, .4, W(1.1)); b.box(-2.15, y + .05, 0, .4, .06, 4, W(1.1)); } }
      b.beam([-2.2, .1, 2.05], [-2.2, H - .2, -2.05], .06, .06, W(.85)); b.beam([2.2, .1, -2.05], [-2.2, H - .2, -2.05], .06, .06, W(.85)); for (let i = 0; i < 4; i++) b.box(1.4, .14 + i * .1, 1.75 - i * .04, 1.4, .09, .5 - i * .08, W(1 + (i % 2) * .15)); return b;
    }
    b.at(-.35, .1, -.45).house(3.7, 2.9, 2.75, 1.9, { finial: 1, base: .6 }); for (const x of [-1.35, 1.0]) b.window('Z', x, 1.6, 1.45, .5, .7); b.window('X', -.6, 1.6, 1.85, .5, .7);
    b.at(-.55, .1, 1.0, -Math.PI / 2).house(1.9, 1.9, 1.75, 1.25, { finial: 1 }); b.at(-.55, .1, 1.0); b.door('Z', 0, .95, .85, 1.35); b.shield(0, 2.3, 1.12, .5, 0);
    const X = 1.45, Z = -.85, w = 1.45; b.at(X, .1, Z); b.box(0, 0, 0, w + .2, .7, w + .2, ST(.95)); b.box(0, .7, 0, w, 3.9, w, { tex: 'plaster', col: [1.3, 1.22, 1.08], skip: 'Y' }); for (const x of [-1, 1]) for (const z of [-1, 1]) for (let i = 0; i < 9; i++) b.box(x * (w / 2 - .06), .7 + i * .433, z * (w / 2 - .06), i % 2 ? .24 : .34, .42, i % 2 ? .34 : .24, { ...ST(1.05), skip: 'Y' });
    for (const y of [2.6, 4.45]) b.box(0, y, 0, w + .22, .16, w + .22, { ...ST(1.1), bottom: 1 }); b.box(0, 4.55, 0, w + .34, .07, w + .34, { slot: S.TRIM, tex: 'plaster', bottom: 1 }); for (const s of ['X', 'Z']) { b.clock(s, 0, 3.55, w / 2, .46); b.window(s, 0, 1.45, w / 2, .4, .75); } b.spire(0, 4.62, 0, w + .5, 2.2);
    b.cloth(w / 2 + .09, 2.55, .52, .3, 1.2, Math.PI / 2); b.at(); for (const s of [-1, 1]) { b.log([-.55 + s * .95, .1, 2.12], [-.55 + s * .95, 2.3, 2.12], .05, .04, W(.7)); b.cloth(-.55 + s * .95, 2.25, 2.16, .4, 1); } return b;
  },
  forge(lv) {
    const b = new Builder(90), I = { tex: 'rough', col: [.2, .2, .235], vary: .1 };
    // canopy over the back half
    for (const x of [-1, 1]) for (const z of [-1.05, .1]) b.box(x * 1.28, 0, z, .15, 1.95 - (z > 0 ? 0 : 0), .15, W(.75)); b.beam([-1.35, 1.95, .1], [1.35, 1.95, .1], .13, .15, W(.8)); b.beam([-1.35, 1.95, -1.05], [1.35, 1.95, -1.05], .13, .15, W(.8));
    b.at(0, 0, -.48).roof(3.0, 1.75, 1.95, .72); b.at(); for (let i = 0; i < 9; i++) b.box(-1.2 + i * .3, 0, -1.08, .28, 1.95, .07, W(.62 + b.r() * .25));
    // furnace
    b.at(-.62, 0, .42); for (const [y, r, r1, h] of [[0, .62, .58, .3], [.3, .55, .62, .55], [.85, .62, .54, .35]]) b.log([0, y, 0], [0, y + h, 0], r, r1, { ...I, n: 10, open: 1 }); for (const y of [.28, .8, 1.16]) b.log([0, y, 0], [0, y + .07, 0], .66, .66, { tex: 'rough', col: [.33, .31, .32], n: 10 });
    b.log([0, 1.12, 0], [0, 1.2, 0], .5, .5, { slot: S.FIRE, glow: 1.5, tex: 'rough', n: 9, col: [1.1, .8, .55], tipCol: [1.3, 1, .7] }); b.flame(0, 1.18, 0, .3, .62); b.flame(.18, 1.18, .12, .16, .4); for (let i = 0; i < 7; i++) b.box((b.r() - .5) * .6, 1.16, (b.r() - .5) * .6, .16, .1, .14, { tex: 'rough', col: [.12, .1, .1] });
    b.at(-.62, 0, .42, .5); b.box(0, .38, .57, .42, .34, .1, { tex: 'rough', col: [.12, .11, .12] }); b.box(0, .42, .62, .3, .22, .03, { slot: S.FIRE, glow: 1.6, tex: 'rough', col: [1.2, .9, .6] });
    // anvil on a stump
    b.at(.72, 0, .62, .6); b.log([0, 0, 0], [0, .42, 0], .3, .27, { ...W(.7), n: 9 }); const A = { tex: 'rough', col: [.36, .38, .43] }; b.box(0, .42, 0, .42, .1, .24, A); b.box(0, .52, 0, .22, .14, .16, A); b.box(.04, .66, 0, .62, .16, .24, { ...A, col: [.5, .53, .6] }); b.beam([-.27, .75, 0], [-.55, .77, 0], .14, .09, A); b.box(.1, .82, 0, .3, .035, .06, { slot: S.FIRE, glow: 1.4, col: [1.2, .8, .5], tex: 'rough' });
    // rack with blades
    b.at(1.32, 0, -.45, -Math.PI / 2); for (const x of [-.4, .4]) b.box(x, 0, 0, .08, 1.15, .1, W(.8)); b.box(0, 1.05, 0, .95, .08, .1, W(.8)); b.box(0, .3, 0, .95, .08, .1, W(.8)); for (let i = 0; i < 4; i++) { b.beam([-.3 + i * .2, .3, .1], [-.3 + i * .2, 1.25, .04], .05, .02, { tex: 'rough', col: [.85, .9, 1] }); b.box(-.3 + i * .2, .42, .1, .17, .04, .04, { slot: S.TRIM, tex: 'plaster' }); }
    b.at(); barrel(b, 1.35, .95, .8); return b;
  },
  treasury() {
    const b = new Builder(100), w = 2.5; b.ao = 0; b.box(0, 0, 0, w, .12, w, { ...ST(.72), vary: .05 }); const n = 7; for (let i = 0; i < n; i++) b.box(-w / 2 + (i + .5) * w / n, .12, 0, w / n * .95, .06, w - .1, W(.62 + b.r() * .14));
    for (const s of [-1, 1]) { b.box(0, .1, s * w / 2, w + .22, .2, .17, W(.95)); b.box(s * w / 2, .1, 0, .17, .2, w + .22, W(.95)); } for (const x of [-1, 1]) for (const z of [-1, 1]) { b.box(x * w / 2, .08, z * w / 2, .3, .3, .3, W(1.05)); b.box(x * w / 2, .38, z * w / 2, .2, .07, .2, { slot: S.TRIM, tex: 'plaster', taper: .5 }); } return b;
  },
  hedgehog() {
    const b = new Builder(110); b.log([-1.5, .52, 0], [1.5, .56, 0], .1, .09, { ...W(.75), n: 6 }); for (let i = 0; i < 9; i++) { const x = -1.38 + i * .345, s = i % 2 ? 1 : -1, j = (b.r() - .5) * .1, k = .75 + b.r() * .35; b.log([x + j, .02, -s * .52], [x - j, 1.12 + b.r() * .16, s * .5], .075, .06, { slot: S.WOOD, col: [k, k * .96, k * .9], tip: .26, n: 5 }); } for (const x of [-.7, .7]) b.box(x, .43, 0, .1, .24, .24, { tex: 'plaster', col: [.62, .52, .36] }); return b;
  },
  brazier() { const b = new Builder(120), I = { tex: 'rough', col: [.24, .24, .28], n: 7 }; for (let i = 0; i < 3; i++) { const a = i * 2.094 + .5; b.log([Math.cos(a) * .34, 0, Math.sin(a) * .34], [Math.cos(a) * .14, .75, Math.sin(a) * .14], .035, .03, { ...I, n: 4 }); } b.log([0, .62, 0], [0, .92, 0], .16, .36, { ...I, open: 1 }); b.log([0, .88, 0], [0, .96, 0], .38, .38, { ...I, col: [.36, .34, .36], open: 1 }); b.log([0, .84, 0], [0, .9, 0], .32, .32, { slot: S.FIRE, glow: 1.3, tex: 'rough', n: 7, col: [1, .7, .5] }); b.flame(0, .88, 0, .24, .72); return b; },
  banner() { const b = new Builder(130); b.log([0, 0, 0], [0, 3.1, 0], .06, .045, W(.75)); b.box(0, 0, 0, .3, .18, .3, ST(.9)); b.beam([-.42, 2.85, .05], [.42, 2.85, .05], .05, .05, W(.8)); b.cloth(0, 2.85, .07, .72, 1.45); b.box(0, 3.08, 0, .12, .16, .12, { slot: S.TRIM, tex: 'plaster', taper: .1 }); return b; },
  crate() { const b = new Builder(140); b.box(0, 0, 0, .7, .62, .7, W(1.05)); for (const x of [-1, 1]) for (const z of [-1, 1]) b.box(x * .34, 0, z * .34, .1, .66, .1, W(.7)); for (const s of [-1, 1]) for (const y of [0, .56]) { b.box(0, y, s * .345, .7, .1, .06, W(.72)); b.box(s * .345, y, 0, .06, .1, .7, W(.72)); } return b; },
  target() { const b = new Builder(150); for (const s of [-1, 1]) b.beam([s * .4, 0, -.12], [s * .1, 1.4, 0], .07, .07, W(.7)); b.beam([0, 0, -.6], [0, 1.25, 0], .07, .07, W(.7)); [[.5, [.85, .72, .48]], [.38, [.9, .88, .82]], [.27, [.7, .12, .14]], [.14, [.95, .8, .3]]].forEach(([r, c], i) => b.log([0, .85, .04], [0, .85 + .02, .16 + i * .015], r, r, { n: 10, tex: 'plaster', col: c, tipCol: c })); return b; },
};
function platform(b, H, p, W, rail) {
  const n = 9; for (let i = 0; i < n; i++) b.box(-p + (i + .5) * 2 * p / n, H - .09, 0, 2 * p / n * .95, .09, p * 2 + (b.r() - .5) * .08, { ...W(.92 + b.r() * .25), bottom: 1 });
  for (const s of [-1, 1]) { b.box(s * p * .8, H - .24, 0, .15, .15, p * 2, W(.7)); b.box(0, H - .24, s * p * .8, p * 2, .15, .13, W(.7)); }
  for (const s of [-1, 1]) { for (const t of [-1, 0, 1]) { b.box(t * p * .95, H, s * p * .95, .1, .56, .1, W(.85)); if (t) continue; b.box(s * p * .95, H, 0, .1, .56, .1, W(.85)); } for (const y of [.24, .5]) { b.box(0, H + y, s * p * .95, p * 2, .09, .07, { ...W(1), bottom: 1 }); b.box(s * p * .95, H + y, 0, .07, .09, p * 2, { ...W(1), bottom: 1 }); } }
}
function ladder(b, x, H, z) { for (const s of [-.2, .2]) b.beam([x + s, 0, z + .5], [x + s, H + .1, z + .05], .06, .07, W(.8)); for (let i = 1; i < 8; i++) { const t = i / 8; b.box(x, H * t, z + .5 - .45 * t, .42, .05, .05, { ...W(1), bottom: 1 }); } }
function roofShield(b, x, h, rh, d, s) { const a = Math.atan2(rh, d / 2); b.shield(x, h + rh * .56 + Math.cos(a) * .24, d * .22 + Math.sin(a) * .24, s, 0, -(Math.PI / 2 - a)); }
function barrel(b, x, z, k = 1) { b.log([x, 0, z], [x, .3 * k, z], .2 * k, .25 * k, { ...W(.9), n: 8, open: 1 }); b.log([x, .3 * k, z], [x, .62 * k, z], .25 * k, .2 * k, { ...W(.9), n: 8 }); for (const y of [.1, .48]) b.log([x, y * k, z], [x, (y + .06) * k, z], .245 * k, .25 * k, { n: 8, tex: 'rough', col: [.28, .28, .32], open: 1 }); }
