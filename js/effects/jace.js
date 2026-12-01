// jace.js — Jace's effects (class "jace"): the shared base "leeg_effect" and its subclasses.
// Transliterated from contour.exe; addresses are the original's (work/re/ENGINE.md has the engine).
// EVIDENCE: contour.show [PROVEN]
import { M } from '../engine/mem.js';
import { f32, ftol, argb, rand } from '../engine/crt.js';
import { MSG, Timer, register } from '../engine/show.js';
import { mappingFor } from '../engine/uvmap.js';

// .rdata constants the jace code reads (by address, from the extracted image).
const K = {
  ZERO: M.f32(0x434378), ONE: M.f32(0x434348), HALF: M.f32(0x434320),
  TWO_PI: M.f32(0x435724), BYTE_TO_UNIT: M.f32(0x435798), DONE: M.f32(0x43579c),
};

/** A vertex buffer of `n` 24-byte XYZ|DIFFUSE|TEX1 vertices (FVF 0x142), as the original allocates. */
export class Verts {
  constructor(n) { this.n = n; this.buf = new ArrayBuffer(24 * n); this.f = new Float32Array(this.buf); this.u = new Uint32Array(this.buf); }
  set(i, x, y, z) { const o = i * 6; this.f[o] = x; this.f[o + 1] = y; this.f[o + 2] = z; }
  color(i, c) { this.u[i * 6 + 3] = c >>> 0; }
  uv(i, u, v) { const o = i * 6; this.f[o + 4] = u; this.f[o + 5] = v; }
}

/** The base class (ctor 0x420930, vtable 0x4357a4). Fields keep the original's offsets in names. */
export class JaceEffect {
  constructor(show, param, ev) {
    this.show = show; this.param = param; this.ev = ev;
    this.image = null;      // +0x68
    this.texture = null;    // +0x6c (the image, drawn through ctx.setTexture)
    this.cull = 0;          // +0x70
    this.wrap = 3;          // +0x74
    this.blend = 0;         // +0x78
    this.order = 0;         // +0x88: 1 → to the tail (on top) at start, -1 → to the head
    this.time = 0;          // +0x8c
    this.hidden = false;    // +0x90
    this.view = null;       // +0x20: the 4x4 handed to ctx.matrices (identity after init)
    this.layer = show.newLayer(this);
    this.ctx = null;        // +0x14
  }
  /** vtable [2] 0x420b30 → [1] 0x420a40: identity matrix, textures, geometry, the texture handle. */
  init() {
    this.view = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1].map((x) => (x ? K.ONE : K.ZERO));
    this.loadTextures();          // [6]
    this.allocGeometry();         // [8]
    if (this.image) this.texture = this.image;   // DISPLAY [7]: the image's texture
  }
  loadTextures() {}               // [6] 0x4209d0
  allocGeometry() {}              // [8] 0x420a00 (overridden by every subclass that draws)
  update() {}                     // [9]
  /** [4] 0x420d20 */
  draw() {
    const c = this.ctx;
    c.matrices(this.view);
    c.setMode(2, this.wrap); c.setMode(5, this.blend); c.setMode(1, this.cull);
    if (this.texture) c.setTexture(this.texture);
    c.drawIndexed(this.verts.buf, this.idx, this.nfaces, this.nverts);
  }
  /** [0] 0x420d90: the frame. */
  frame() {
    this.time = f32(this.timer.elapsed());
    this.update();
    if (!this.hidden) this.draw();
  }
  /** [5] 0x420d10 (`ret 8`): every message reaches it first, with its argument (0x420b94). */
  message(msg, arg) {}
  /** The message handler 0x420b80. */
  onMessage(msg, arg) {
    this.message(msg, arg);
    if (msg === MSG.FRONT) { this.layer.toHead(); return; }
    if (msg === MSG.BACK) { this.layer.toTail(); return; }
    if (msg === MSG.START) {
      this.timer = new Timer(this.show);
      this.layer.add([0, 0, K.ONE, K.ONE]);
      if (this.order === -1) this.layer.toHead();
      if (this.order === 1) this.layer.toTail();
      return;
    }
    if (msg === MSG.DRAW) {
      this.ctx = arg;
      this.frame();
      this.layer.invalidate();
      if (this.hidden) this.show.post(this, MSG.DESTROY, 0);
      return;
    }
    if (msg === MSG.DESTROY) { this.layer.remove(); }
  }
}

/** "flash" (ctor 0x41ffc0 → 0x41ff80, vtable 0x435770): a coloured disc fading in and out. */
export class Flash extends JaceEffect {
  constructor(show, param, ev) { super(show, param, ev); this.blend = 1; this.order = 1; this.init(); }
  /** [8] 0x420040: a fan of 33 rim vertices at radius r (z = r) and a centre vertex. */
  allocGeometry() {
    const p = this.param; const r = M.f32(p + 0x14);
    this.nverts = 0x22; this.nfaces = 0x21;
    this.verts = new Verts(0x22);                   // 0x330 bytes; UVs never written (no texture is set)
    this.verts.buf.unwritten = new Set(); for (let i = 0; i < 0x22; i++) { this.verts.buf.unwritten.add(i * 6 + 4); this.verts.buf.unwritten.add(i * 6 + 5); }
    this.idx = new Uint16Array(this.nfaces * 3);
    for (let i = 0; i < this.nfaces; i++) {
      this.idx[i * 3] = i; this.idx[i * 3 + 1] = (i + 1) % (this.nverts - 1); this.idx[i * 3 + 2] = this.nverts - 1;
    }
    const n = this.nverts - 1;
    for (let i = 0; i < n; i++) {
      const a = (i * K.TWO_PI) / n;                  // extended precision in the original (fild, fmul, fdiv)
      this.verts.set(i, f32(r * Math.cos(a)), f32(r * Math.sin(a)), r);
    }
    this.verts.set(n, 0, 0, r);
  }
  /** [9] 0x420160: rim colour from window [p0,p1], centre colour from [p2,p3], c0 → c1. */
  update() {
    const p = this.param; const t = this.time;
    const p0 = M.f32(p), p1 = M.f32(p + 4), p2 = M.f32(p + 8), p3 = M.f32(p + 0xc);
    let centre = f32((t - p2) / (p3 - p2));
    if (centre < K.ZERO) centre = 0; else if (centre > K.ONE) centre = 1;
    let rim = f32((t - p0) / (p1 - p0));
    if (rim < K.ZERO) rim = K.ZERO; else if (rim > K.ONE) rim = K.ONE;
    if (centre > K.DONE && rim > K.DONE) this.hidden = true;
    const c0 = M.i32(p + 0x18), c1 = M.i32(p + 0x1c);
    const r0 = f32(((c0 >> 16) & 0xff) * K.BYTE_TO_UNIT), g0 = f32(((c0 >> 8) & 0xff) * K.BYTE_TO_UNIT), b0 = f32((c0 & 0xff) * K.BYTE_TO_UNIT);
    const dr = f32(f32(((c1 >> 16) & 0xff) * K.BYTE_TO_UNIT) - r0), dg = f32(f32(((c1 >> 8) & 0xff) * K.BYTE_TO_UNIT) - g0), db = f32(f32((c1 & 0xff) * K.BYTE_TO_UNIT) - b0);
    const col = (k) => colorF(f32(dr * k + r0), f32(dg * k + g0), f32(db * k + b0), 0);
    for (let i = 0; i < this.nverts - 1; i++) this.verts.color(i, col(rim));
    this.verts.color(this.nverts - 1, col(centre));
  }
}

/** 0x4205c0 (listing): each of r, g, b, a (float32 args) clamped to [0x434378, 0x434348] = [0, 1],
 *  times the float at 0x434380, __ftol'd (x87: the product is exact in extended precision, and is in
 *  double too: a 24-bit mantissa times 255), packed by 0x4205a0 as ARGB. */
const SCALE = M.f32(0x434380);
const clamp01 = (x) => (x < K.ZERO ? K.ZERO : x > K.ONE ? K.ONE : x);
export function colorF(r, g, b, a) {
  return argb(ftol(clamp01(f32(a)) * SCALE), ftol(clamp01(f32(r)) * SCALE), ftol(clamp01(f32(g)) * SCALE), ftol(clamp01(f32(b)) * SCALE));
}

// ---------------------------------------------------------------------------------------------------
// The ARSE scene player (0x420dc0 ctor, 0x420e70 draw objects, 0x421000 draw one object, 0x4214e0
// draw camera-space sprites). File layout, as 0x420dc0/0x420e40 walk it (dwords, little-endian):
//   +0 "ARSE" (compared with the dword at 0x43f450), +4 nFrames, +8 frames per second, +0xc nObjects,
//   +0x10 nTracks; +0x20 keyframes: per object, nFrames 4x3 matrices (12 floats, 0x30 bytes);
//   then per object {nverts, nfaces, (2 pointers the player fills), type, nverts x 32-byte vertices
//   (x y z, nx ny nz, u v), nfaces x 3 WORD indices}; then nTracks x nFrames x 12 bytes; then
//   (+0x408) nFrames 4x3 matrices (the camera the sprites are placed with).
const ARSE_MAGIC = M.u32(0x43f450);
const ONE_D = M.f64(0x4343a0);          // the double 1.0 handed to _CIfmod (0x422f1a)
export class ArseScene {
  constructor(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.dv = dv;
    if (dv.getUint32(0, true) !== ARSE_MAGIC) throw new Error('ARSE: bad magic');
    this.nFrames = dv.getUint32(4, true); this.fps = dv.getUint32(8, true);
    const nObj = dv.getUint32(0xc, true), nTracks = dv.getUint32(0x10, true);
    this.kf = 0x20;
    let p = 0x20 + this.nFrames * nObj * 0x30;
    this.objects = [];
    for (let o = 0; o < nObj; o++) {
      const nverts = dv.getUint32(p, true), nfaces = dv.getUint32(p + 4, true), type = dv.getUint32(p + 0x10, true);
      const verts = p + 0x14, idx = verts + nverts * 32;
      this.objects.push({ nverts, nfaces, type, verts, idx });
      p = idx + nfaces * 6;
    }
    this.cam = p + nTracks * this.nFrames * 12;     // +0x408
  }
  /** The frame/fraction both draws compute: Tf = f32(fps * T); kf = __ftol(Tf) mod (nFrames-1)
   *  (unsigned div); frac = f32(fmod(Tf, 1.0)). */
  _time(T) {
    const tf = f32(this.fps * T);
    return { kf: (ftol(tf) >>> 0) % (this.nFrames - 1), frac: f32(tf % ONE_D) };
  }
  /** 12 floats at `at` and `at + 0x30`, interpolated: f32((next - cur) * frac + cur). */
  _lerp12(at, frac) {
    const m = new Array(12);
    for (let k = 0; k < 12; k++) { const c = this.dv.getFloat32(at + 4 * k, true), n = this.dv.getFloat32(at + 0x30 + 4 * k, true); m[k] = f32((n - c) * frac + c); }
    return m;
  }
  /** 0x420e70(ctx, T, colour): every object whose type is not 2, at its interpolated matrix. */
  draw(ctx, T, colour) {
    const { kf, frac } = this._time(T);
    let at = this.kf + kf * 0x30;
    for (const o of this.objects) {
      const m = this._lerp12(at, frac);
      if (o.type !== 2) this._drawObject(ctx, o, m, colour, this.objects.indexOf(o));
      at += this.nFrames * 0x30;
    }
  }
  /** 0x421000: the 4x3 as a 4x4 (0 0 0 1 column), vertices copied without their normals. */
  _drawObject(ctx, o, m, colour, i = 0) {
    ctx.matrices([m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, m[9], m[10], m[11], 1]);
    const v = new Verts(o.nverts);
    for (let i = 0; i < o.nverts; i++) {
      const s = o.verts + i * 32, d = i * 6;
      v.u[d] = this.dv.getUint32(s, true); v.u[d + 1] = this.dv.getUint32(s + 4, true); v.u[d + 2] = this.dv.getUint32(s + 8, true);
      v.u[d + 3] = colour >>> 0; v.u[d + 4] = this.dv.getUint32(s + 0x18, true); v.u[d + 5] = this.dv.getUint32(s + 0x1c, true);
    }
    const idx = new Uint16Array(o.nfaces * 3);
    for (let k = 0; k < o.nfaces * 3; k++) idx[k] = this.dv.getUint16(o.idx + 2 * k, true);
    if (this.remap) { const mp = mappingFor(this.remap.name, i, o, this.dv); if (mp) ctx.dev.backend?.mapNext?.(mp); }   // REMASTER
    ctx.drawIndexed(v.buf, idx, o.nfaces, o.nverts);
  }
  /** 0x4214e0(ctx, T, colour, n, points, sx, sy): n points (24-byte records: x y z, colour) placed by
   *  the camera track, each a camera-space quad of 4 vertices / 2 faces, drawn additively with an
   *  identity view. Colour 0x01020304 means "each point's own" (+0xc). */
  sprites(ctx, T, colour, n, pts, sx, sy) {
    const { kf, frac } = this._time(T);
    ctx.matrices(null);
    ctx.setMode(5, 1);
    const c = this._lerp12(this.cam + kf * 0x30, frac);
    const v = new Verts(4 * n); const idx = new Uint16Array(6 * n);
    const pf = new Float32Array(pts), pu = new Uint32Array(pts);
    const A = c[9] - sx, B = c[10] - sx, w = sx + sx, h = sy + sy;   // both offsets subtract sx (listing 0x4216ad..)
    for (let i = 0; i < n; i++) {
      const q = 4 * i; idx.set([q, q + 1, q + 2, q + 1, q + 3, q + 2], 6 * i);
      const p0 = pf[i * 6], p1 = pf[i * 6 + 1], p2 = pf[i * 6 + 2];
      const x = f32(c[0] * p0 + c[6] * p2 + c[3] * p1 + A);
      const y = f32(c[1] * p0 + c[7] * p2 + c[4] * p1 + B);
      const z = f32(c[2] * p0 + c[8] * p2 + c[5] * p1 + c[11]);
      const col = colour === 0x01020304 ? pu[i * 6 + 3] : colour;
      const x1 = f32(x + w), y1 = f32(y + h);
      v.set(q, x, y, z); v.color(q, col); v.uv(q, 0, 0);
      v.set(q + 1, x1, y, z); v.color(q + 1, col); v.uv(q + 1, 1, 0);
      v.set(q + 2, x, y1, z); v.color(q + 2, col); v.uv(q + 2, 0, 1);
      v.set(q + 3, x1, y1, z); v.color(q + 3, col); v.uv(q + 3, 1, 1);
    }
    ctx.drawIndexed(v.buf, idx, 2 * n, 4 * n);
  }
}

/** The attractor orbits rogplay (0x41d5a8..0x41d6ba) and flarefx (0x41dc10..0x41dd30) build with the
 *  same code: S parameter sets (a, b, c, d, contraction k) from .rdata, each iterated N times from
 *  (0,0,0): x' = sin(a*y) - cos(b*x)*z, y' = sin(c*x)*z - cos(d*y), z' = sin(x), each stored float32;
 *  AFTER its use the source point is multiplied by k in place (so every stored point but the last of
 *  a set ends up contracted). Record i holds the S sets' points, 24 bytes apart (x y z written). */
const ORBIT_SETS = [[0x435554, 0x435550, 0x43554c, 0x435548, 0x435544], [0x435540, 0x43553c, 0x435538, 0x435534, 0x434348], [0x435530, 0x43552c, 0x435528, 0x435524, 0x435544]];
function attractorOrbits(N, S) {
  const out = new Float32Array(N * S * 6);
  for (let s = 0; s < S; s++) {
    const [a, b, cc, d, k] = ORBIT_SETS[s].map((va) => M.f32(va));
    let src = new Float32Array(3); let so = 0;                              // a zeroed stack point, then each output
    for (let i = 0; i < N; i++) {
      const o = (i * S + s) * 6, x = src[so], y = src[so + 1], z = src[so + 2];
      out[o] = f32(Math.sin(a * y) - Math.cos(b * x) * z);
      out[o + 1] = f32(Math.sin(cc * x) * z - Math.cos(d * y));
      out[o + 2] = f32(Math.sin(x));
      src[so] = f32(k * x); src[so + 1] = f32(k * y); src[so + 2] = f32(k * z);
      src = out; so = o;
    }
  }
  return out;
}

/** 0x4208e0(x): (sin((x - 0.5f) * pi_f) + 1.0) * 0.5 — an ease, returned unrounded (x87). */
const frand = (k) => Math.trunc(rand() / 30) * M.f32(0x4357a0) * k;
const ease = (x) => (Math.sin((x - K.HALF) * M.f32(0x435578)) + ONE_D) * M.f64(0x435570);
/** 0x420900(k): int(rand() / 30) * 0.00091575 (0x4357a0) * k — uses the CRT rand(). */

/** 0x4204b0(h, s, v): an integer HSV → 0x00RRGGBB (no alpha), h in 0..255 (six sectors of 256/6). */
export function hsv(h, s, v) {
  const p = ((256 - s) * v) >> 8, h6 = h * 6;
  let f = (((h6 & 0xff) + 1) * v) >> 8;
  if (h6 & 0x100) f = v - f;
  const t = v - (((v - f) * (s + 1)) >> 8);
  const pack = (a, b, c) => ((((a << 8) + b) << 8) + c) >>> 0;
  switch (h6 >> 8) {                                                        // jump table 0x420588
    case 0: return pack(v, t, p);
    case 1: return pack(t, v, p);
    case 2: return pack(p, v, t);
    case 3: return pack(p, t, v);
    case 4: return pack(t, p, v);
    case 5: return pack(v, p, t);
    default: return pack(h, s, v);
  }
}

/** ISMMATRIX 0x41b700(s): diag(s, s, s, 1); 0x41ba70(a, b, c): a rotation (listing order kept: the
 *  sines of a and b are stored float32 first, cosines and sin(c) stay unrounded); 0x41b9f0: p' = M p. */
function rotation(a, b, c) {
  const ca = Math.cos(a), cb = Math.cos(b), cc = Math.cos(c);
  const sa = f32(Math.sin(a)), sb = f32(Math.sin(b)), sc = Math.sin(c);
  const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  m[0] = f32(cc * cb);
  m[1] = f32(sb * sa * cc - sc * ca);
  m[2] = f32(sb * cc * ca + sc * sa);
  m[3] = 0;
  m[4] = f32(sc * cb);
  m[5] = f32(sc * sb * sa + cc * ca);
  m[6] = f32(sc * sb * ca - sa * cc);
  m[7] = 0;
  m[8] = f32(-sb); m[9] = f32(sa * cb); m[10] = f32(cb * ca); m[11] = 0;
  m[12] = 0; m[13] = 0; m[14] = 0; m[15] = 1;
  return m;
}
function transform(m, p, o) {
  const x = p[o], y = p[o + 1], z = p[o + 2];
  p[o] = f32(z * m[2] + y * m[1] + x * m[0] + m[3]);
  p[o + 1] = f32(z * m[6] + y * m[5] + x * m[4] + m[7]);
  p[o + 2] = f32(z * m[10] + y * m[9] + x * m[8] + m[11]);
}

/** "flarefx" (factory 0x41db50, ctor 0x41db10, vtable 0x43557c): 2000 points morphing between the
 *  three attractor orbits, rotated, each a flare8 quad with a cycling HSV colour, additive. */
export class FlareFx extends JaceEffect {
  constructor(show, param, ev) { super(show, param, ev); this.blend = 1; this.order = 1; this.wrap = 0; this.init(); }
  /** [6] 0x41dbc0 */
  loadTextures() {
    this.umax = K.ONE; this.vmax = K.ONE;                                   // +0x94, +0x98
    this.n = 0x7d0; this.sets = 3;                                          // +0xa4, +0xa8
    this.orbits = attractorOrbits(this.n, this.sets);                       // +0xa0
    this.image = this.show.assets.image(M.cstr(0x43f7dc));                  // flare8.jpg
  }
  /** [8] 0x41e020: quads (4 vertices, 2 faces each), UVs and colour 0x30ffe0 fixed here. */
  allocGeometry() {
    const n = this.n;
    this.nverts = 4 * n; this.nfaces = 2 * n;
    this.pts = new Float32Array(n * 6);                                     // +0x9c (x y z written)
    this.verts = new Verts(4 * n); this.idx = new Uint16Array(6 * n);
    for (let i = 0; i < n; i++) {
      const q = 4 * i;
      this.verts.uv(q, 0, 0); this.verts.uv(q + 1, this.umax, 0); this.verts.uv(q + 2, 0, this.vmax); this.verts.uv(q + 3, this.umax, this.vmax);
      for (let k = 0; k < 4; k++) this.verts.color(q + k, 0x30ffe0);
      this.idx.set([q, q + 1, q + 2, q + 3, q + 1, q + 2], 6 * i);
    }
  }
  /** [9] 0x41dd70 */
  update() {
    const t = this.time, m = t * M.f32(0x43556c);
    const whole = ftol(m);
    const s = f32(ease(f32(ease(f32(m - whole)))));
    const r = f32(K.ONE - s);
    const cur = whole % this.sets, nxt = (cur + 1) % this.sets;
    const rot = rotation(f32(t * M.f32(0x435508)), f32(t * K.HALF), f32(t * M.f32(0x4355c0)));
    const P = this.pts, O = this.orbits;
    for (let i = 0; i < this.n; i++) {
      const a = (i * this.sets + nxt) * 6, b = (i * this.sets + cur) * 6, o = i * 6;
      for (let k = 0; k < 3; k++) P[o + k] = f32(s * O[a + k] + r * O[b + k]);
      transform(rot, P, o);
    }
    const V = this.verts;
    let hue = 0;
    for (let i = 0; i < this.n; i++) {
      const it = i + t;
      const size = f32(Math.sin(t) * M.f64(0x4355b8) + M.f64(0x4355b0));
      const cs = f32(Math.cos(it)), sn = f32(Math.sin(it));
      const col = hsv((hue - ftol(t * M.f32(0x4355ac))) & 0xff, 0x3c, 0xff);
      hue += 7;
      const px = P[i * 6], py = P[i * 6 + 1], pz = P[i * 6 + 2], q = 4 * i;
      const dx = cs * M.f32(0x4355a8), dy = sn * M.f32(0x4355a4), e = sn * M.f32(0x4355a8), fy = cs * M.f32(0x4355a4);
      const z = f32(size + pz);
      V.set(q, f32(dx + px), f32(dy + py), z);
      V.set(q + 1, f32(px - e), f32(fy + py), z);
      V.set(q + 2, f32(e + px), f32(py - f32(fy)), z);
      V.set(q + 3, f32(px - dx), f32(py - f32(dy)), z);
      for (let k = 0; k < 4; k++) V.color(q + k, col);
    }
  }
}

/** "picflash" (factory 0x41fd30, ctor 0x41fce0, vtable 0x435728): one textured square, alpha-blended
 *  through the texture (blend mode 4), spinning and shrinking over a duration, then gone.
 *  Parameter (+0x94): r0 r1 a0 a1 z0 duration alphaScale (floats), path (char*) at +0x1c. */
export class PicFlash extends JaceEffect {
  constructor(show, param, ev) { super(show, param, ev); this.wrap = 0; this.blend = 4; this.order = 1; this.init(); }
  /** [6] 0x41fda0 */
  loadTextures() { this.image = this.show.assets.image(M.cstr(M.u32(this.param + 0x1c))); }
  /** [8] 0x41fdc0: 4 vertices, faces (0 2 1) (0 3 2). */
  allocGeometry() {
    this.nverts = 4; this.nfaces = 2;
    this.verts = new Verts(4); this.idx = Uint16Array.from([0, 2, 1, 0, 3, 2]);
  }
  /** [9] 0x41fe30 */
  update() {
    const p = this.param, t = this.time;
    const kx = t / M.f32(p + 0x14), k = f32(kx);
    if (kx > K.ONE) this.hidden = true;
    const ang = f32((M.f32(p + 0xc) - M.f32(p + 8)) * k + M.f32(p + 8) + M.f64(0x435768));
    const rad = f32(((M.f32(p + 4) - M.f32(p)) * k + M.f32(p)) * M.f32(0x435760));
    const A = Math.cos(ang) * rad, B = Math.sin(ang) * rad;
    let al = (K.ONE - k) * M.f32(p + 0x18);
    const z = f32(k * M.f64(0x435758) + M.f32(p + 0x10));
    if (al < K.ZERO) al = K.ZERO; else if (al > K.ONE) al = K.ONE;
    const a = ftol(al * M.f32(0x435750));                                   // x -255 (the float at 0x435750)
    const col = (0xffffff - (a << 24)) >>> 0;
    const V = this.verts;
    V.set(0, f32(-A), f32(-B), z); V.uv(0, 0, 0);
    V.set(1, f32(B), f32(-A), z); V.uv(1, 1, 0);
    V.set(2, f32(A), f32(B), z); V.uv(2, 1, 1);
    V.set(3, f32(-B), f32(A), z); V.uv(3, 0, 1);
    for (let i = 0; i < 4; i++) V.color(i, col);
  }
}

/** "linefx" (factory 0x41f470, ctor 0x41f4e0, vtable 0x4356ec): up to 30 "lines" spawned over time,
 *  each a ribbon of n points along an arc (angle and radius interpolated between two ends), drawn as
 *  2D triangles (display slot 7) with a black-colour-black cross section, additive, fading in/out.
 *  Parameter P (the timeline's struct; float unless noted): per spawned line, each of eight values is
 *  P[b] + P[a] * birthTime (spawn 0x41f920) plus P[c] * age at draw time, as (b, a, c):
 *    cx (0x00,0x08,0x04), cy (0x0c,0x14,0x10), w (0x18,0x20,0x1c; times 0.001), B (0x28,0x30,0x2c),
 *    a0 (0x34,0x3c,0x38), a1 (0x40,0x48,0x44) in turns, r0 (0x4c,0x54,0x50), r1 (0x58,0x60,0x5c);
 *  colour 0x24 (int RGB), fade-in 0x64, hold 0x68, fade-out 0x6c, spawn interval 0x70, spawn until
 *  0x74, max spawns 0x78 (int), points per line 0x7c (int, clamped to 1..0x46). */
const LINE_SLOTS = 0x1e;
const bitsF = (u) => new Float32Array(new Uint32Array([u]).buffer)[0];
export class LineFx extends JaceEffect {
  constructor(show, param, ev) { super(show, param, ev); this.order = 1; this.blend = 1; this.cull = 0; this.vz = bitsF(0x3e99999a); this.init(); }   // +0xb0 = 0.3
  /** [6] 0x41f530 (no textures: the layout) */
  loadTextures() {
    const P = this.param;
    let n = M.i32(P + 0x7c); if (n > 0x46 || n < 1) n = 0x46;            // the original writes it back into P
    this.n = n;
    this.vpl = 3 * n; this.fpl = 4 * n - 4;                                 // +0xa4, +0xa8
    this.last = f32(-M.f32(P + 0x70));                                      // +0xac
    this.nverts = LINE_SLOTS * this.vpl; this.nfaces = LINE_SLOTS * this.fpl;   // +0x94, +0x98
    this.count = 0; this.spawned = 0;                                       // +0x9c, +0xa0
    this.slots = Array.from({ length: LINE_SLOTS }, () => new Float32Array(11));   // +0xb8 + 0x2c k
  }
  /** [8] 0x41fc80: vertex buffer (z = +0xb0 = 0.3 in every vertex; u, v never written) and index buffer. */
  allocGeometry() {
    this.verts = new Verts(this.nverts); this.idx = new Uint16Array(this.nfaces * 3);
    for (let i = 0; i < this.nverts; i++) this.verts.f[i * 6 + 2] = this.vz;   // never reaches Direct3D itself (slot 7 copies x y colour u v)
  }
  /** 0x41f920: a new line in slot `count`; its faces (written once, for slot `count`). */
  spawn() {
    if (this.count >= LINE_SLOTS) return;
    const P = this.param, t = this.time, s = this.slots[this.count];
    const at = (a, b) => f32(M.f32(P + a) * t + M.f32(P + b));
    s[0] = 1; s[10] = t;                                                    // flag, birth (+0xe0)
    s[5] = at(0x3c, 0x34); s[6] = at(0x48, 0x40); s[7] = at(0x54, 0x4c); s[8] = at(0x60, 0x58);
    s[3] = at(0x20, 0x18); s[4] = at(0x30, 0x28); s[1] = at(0x08, 0x00); s[2] = at(0x14, 0x0c);
    let v = this.vpl * this.count, k = this.fpl * this.count * 3;
    for (let j = 0; j < this.n - 1; j++, v += 3) {
      for (let e = 0; e < 2; e++) { const b = v + e; this.idx.set([b, b + 1, b + 3, b + 3, b + 1, b + 4], k); k += 6; }
    }
    this.count++; this.spawned++;
  }
  /** 0x41fb50(k): the last line moves into slot k (the index buffer is not touched). */
  removeLine(k) {
    this.count--;
    if (k < this.count) this.slots[k].set(this.slots[this.count]);
    this.slots[this.count][0] = 0;
  }
  /** [9] 0x41f5c0 */
  update() {
    const P = this.param, t = this.time, pf = (o) => M.f32(P + o);
    if (t - this.last > pf(0x70) && t < pf(0x74) && this.spawned < M.i32(P + 0x78)) { this.last = t; this.spawn(); }
    for (let k = 0; k < this.count;) {
      const s = this.slots[k], age = t - s[10]; s[9] = age;
      if (age > pf(0x6c) + pf(0x68) + pf(0x64)) this.removeLine(k); else k++;
    }
    const f = this.verts.f, u = this.verts.u, TWO_PI = M.f32(0x435724), ASPECT = M.f64(0x435718);
    for (let k = 0; k < this.count; k++) {
      const s = this.slots[k], age = s[9];
      const X0 = age * pf(0x38) + s[5];
      const Y0 = f32(age * pf(0x44) + s[6]);
      const r0 = f32(age * pf(0x50) + s[7]), r1 = f32(age * pf(0x5c) + s[8]);
      const cx = f32(age * pf(0x04) + s[1]), cy = f32(age * pf(0x10) + s[2]), wv = f32(age * pf(0x1c) + s[3]);
      let B = age * pf(0x2c) + s[4];
      if (age < pf(0x64)) B *= age / pf(0x64);
      if (pf(0x68) + pf(0x64) < age) B *= K.ONE - (age - pf(0x64) - pf(0x68)) / pf(0x6c);
      if (B < K.ZERO) B = K.ZERO; else if (B > K.ONE) B = K.ONE;
      const c = M.i32(P + 0x24);
      const R = ftol(((c >> 16) & 0xff) * B) << 16, G = ftol(((c >> 8) & 0xff) * B) << 8;
      const col = (ftol(R + G + (c & 0xff) * B) | 0xff000000) >>> 0;
      const a0 = f32(X0 * TWO_PI), a1 = Y0 * TWO_PI, w = f32(wv * M.f32(0x435720));
      const n = this.n, dA = a1 - a0, dR = r1 - r0;
      let o = k * this.vpl * 6;
      for (let j = 0; j < n; j++, o += 18) {
        const q = j / (n - 1);
        const a = f32(dA * q + a0), r = f32(dR * q + r0);
        const cs = Math.cos(a), sn = Math.sin(a);
        const rin = r - w, rout = r + w;
        u[o + 3] = 0xff000000; f[o] = f32(rin * cs + cx); f[o + 1] = f32(rin * sn * ASPECT + cy);
        u[o + 9] = col; f[o + 6] = f32(r * cs + cx); f[o + 7] = f32(r * sn * ASPECT + cy);
        u[o + 15] = 0xff000000; f[o + 12] = f32(rout * cs + cx); f[o + 13] = f32(f32(rout) * sn * ASPECT + cy);
      }
    }
  }
  /** [4] 0x41fbb0: identity view; if any line: blend, cull, z 0.01, then each face as a 2D triangle. */
  draw() {
    const c = this.ctx;
    c.matrices(null);
    if (!this.count) return;
    c.setMode(5, this.blend); c.setMode(1, this.cull); c.setZ(bitsF(0x3c23d70a));   // pushed at 0x41fbec
    const f = this.verts.f, u = this.verts.u;
    if (this.show.remaster) {
      // REMASTER: the same triangles, in the same order and state, as ONE draw. The original issues
      // one DrawPrimitive per triangle (0x41fbb0 → slot 7) — up to 276 per ring, thousands a frame
      // when the rings spawn (~102 s), which is where phones stuttered. Additive blending: the
      // picture is the same. Vertices as slot 7 (0x4185b0) writes them: x·sx + ox, y·sy + oy, z, rhw 1.
      const N = this.fpl * this.count * 3;
      if (!this.batch || this.batch.n < N) { const b = new ArrayBuffer(N * 28); this.batch = { b, n: N, f: new Float32Array(b), u: new Uint32Array(b) }; }
      const B = this.batch, z = c.z;
      for (let i = 0; i < N; i++) {
        const v = this.idx[i], o = i * 7;
        B.f[o] = f32(f[v * 6] * c.sx + c.ox); B.f[o + 1] = f32(f[v * 6 + 1] * c.sy + c.oy); B.f[o + 2] = z; B.f[o + 3] = 1;
        B.u[o + 4] = u[v * 6 + 3]; B.f[o + 5] = 0; B.f[o + 6] = 0;
      }
      c.dev.DrawPrimitive(4, 0x144, B.b, N, 0x18);
      return;
    }
    const vx = (i) => ({ x: f[i * 6], y: f[i * 6 + 1], color: u[i * 6 + 3], u: 0, v: 0, uvUnwritten: true });
    for (let i = 0; i < this.fpl * this.count; i++) c.tri2d(vx(this.idx[3 * i]), vx(this.idx[3 * i + 1]), vx(this.idx[3 * i + 2]));
  }
}

/** 0x420820(t, x, y, P, lo, hi) → 0x4206c0: q_k = f32(hi * P[k] + lo) for the ten floats P[0..9], then
 *  (sin(t q0 + x q4 + q8 sin(t q2 + y q6)) * sin(t q1 + y q5 + q9 sin(t q3 + x q7)) + 1) * 0.5. */
function field(t, x, y, P, lo, hi, ints = false) { return fieldQ(t, x, y, fieldCoeffs(P, lo, hi, ints)); }
/** The ten q_k of field(): they depend on the table only, so a caller that evaluates many points
 *  computes them once (the same values, so the same results). */
function fieldCoeffs(P, lo, hi, ints = false) {
  // 0x420730 is the same but q4..q7 go through __ftol first (truncated to integers): ints = true.
  const q = new Float64Array(10);
  for (let k = 0; k < 10; k++) q[k] = ints && k >= 4 && k <= 7 ? f32(ftol(hi * P[k] + lo)) : f32(hi * P[k] + lo);
  return q;
}
function fieldQ(t, x, y, q) {
  const s1 = Math.sin(t * q[2] + y * q[6]) * q[8];
  const A = Math.sin(t * q[0] + x * q[4] + s1);
  const s2 = Math.sin(t * q[3] + x * q[7]) * q[9];
  const B = Math.sin(t * q[1] + y * q[5] + s2);
  return (A * B + ONE_D) * M.f64(0x435570);
}

/** "bloem" (factory 0x41e980, ctor 0x41e9f0, vtable 0x435628). Its ctor chains to 0x41b060 → 0x41b360,
 *  ANOTHER base (vtable 0x4344cc/0x4344a8, "grid fx"), but the vtable it ends with is leeg_effect's,
 *  so the jace base code runs on fields that base never set: +0x78 (blend) and +0x90 (hidden) are
 *  uninitialised heap — OBSERVED 0 in every traced frame (setMode(5, 0); drawn). A 60 x 19 grid of
 *  quads (6840 vertices, 2280 faces, indices 0..6839) that goes, by a timed state machine (+0xcc):
 *  0 a swirling disc → 1 morph to a cloud of random triangles → 2 the cloud, spinning → 3 morph to
 *  the closed-form flower → 4 the flower, spinning. */
export class Bloem extends JaceEffect {
  constructor(show, param, ev) {
    super(show, param, ev);
    this.order = -1; this.wrap = 3; this.cull = 0;
    this.blend = 0;          // +0x78 never written (see above): OBSERVED 0
    this.mode = 0;           // +0xcc (set in [8])
    this.init();
  }
  /** [6] 0x41ea30: the static table 0x45da08..0x45db98 (100 floats) = int(rand()/200) * 0.0061349692;
   *  grid 60 x 20, scale 90, 90 (+0x9c/+0xa0), 20.0 at +0xa4 (unused here); fx8.jpg. */
  loadTextures() {
    this.table = new Float32Array(100);
    for (let i = 0; i < 100; i++) this.table[i] = f32(Math.trunc(rand() / 200) * M.f32(0x435650));
    this.nu = 0x3c; this.nv = 0x14; this.sx = f32(90); this.sy = f32(90);
    // REMASTER: a 2x finer grid, 120 x 38 bands (27,360 vertices). vden: the disc's v denominator,
    // kept at the original's 20 steps scaled, so the fine disc samples the original's surface.
    this.fine = this.show.remaster ? 2 : 1;
    this.vden = this.nv * this.fine;
    if (this.fine > 1) { this.nu *= this.fine; this.nv = (this.nv - 1) * this.fine + 1; }
    this.image = this.show.assets.image(M.cstr(0x43f824));
  }
  /** [8] 0x41eae0: buffers, identity indices, and the two target shapes: +0xc8 the flower
   *  R = (3 + 1.5 sin(10A + 0.8pi sin 2B)) (0.7 - 0.3 cos 4B), and +0xc4 a cloud of triangles (rand). */
  allocGeometry() {
    const NU = this.nu, NV = this.nv;
    this.nfaces = (NV - 1) * NU * 2; this.nverts = 3 * this.nfaces;
    this.verts = new Verts(this.nverts); this.idx = new Uint16Array(3 * this.nfaces);
    for (let i = 0; i < 3 * this.nfaces; i++) this.idx[i] = i;
    this.cloud = new Float32Array(this.nverts * 6); this.flower = new Float32Array(this.nverts * 6);   // +0xc4, +0xc8
    const PI = M.f32(0x435578), Fn = this.fine, rm = this.show.remaster;
    // the cloud: built on the ORIGINAL 60 x 19 grid from the process-wide rand(), exactly as the
    // original does (the same 3 x 6840 draws, so nothing after it shifts). The remaster's finer grid
    // then treats each original triangle as one shard: the 4 fine triangles inside it go to the points
    // of that shard their barycentric position gives, so every shard is the original's, flat and whole.
    const coarse = Fn > 1 ? this._cloud(NU / Fn, (NV - 1) / Fn + 1) : (this.cloud = this._cloud(NU, NV), null);
    let o = 0;
    for (let i = 0; i < NU; i++) for (let j = 0; j < NV - 1; j++) for (let c = 0; c < 6; c++, o += 6) {
      const di = c === 2 || c === 3 || c === 5 ? 1 : 0, dj = c === 1 || c === 4 || c === 5 ? 1 : 0;   // jump table 0x41ee48
      // REMASTER: v runs to the bottom pole ((NV-1) rows over NV steps leaves a hole there), and the
      // petal term fades out over the 30 degrees around each pole, where it spread the pole row
      // along the axis into a fan of slivers.
      const u = f32((i + di) / NU), v = f32((j + dj) / (rm ? NV - 1 : NV));
      const A = u * PI, Bf = f32(v * PI);
      const B = v * PI;                                                     // 2B uses the unrounded B (fst, then fadd st0,st0)
      let w = 1;
      if (rm) { const x = Math.min(1, Math.abs(Math.sin(B)) / 0.5); w = x * x * (3 - 2 * x); }
      const R1 = Math.sin(A * 10 + Math.sin(B + B) * M.f64(0x435680)) * M.f64(0x4355b0) * w + M.f64(0x435678);
      const Rf = f32(R1 * (M.f64(0x435668) - Math.cos(Bf * M.f32(0x4343ac)) * M.f64(0x435670)));
      const sB = Math.sin(Bf);
      this.flower[o] = f32(Math.cos(A + A) * Rf * sB);
      this.flower[o + 2] = f32(Math.sin(A + A) * Rf * sB);
      this.flower[o + 1] = f32(Math.cos(Bf) * Rf * M.f64(0x435660));
      if (coarse) {
        // the fine triangle's coarse cell and half (by its centroid), then this corner's barycentrics
        const NV0 = (NV - 1) / Fn + 1, second = c >= 3;
        const cx = (i + (second ? 2 / 3 : 1 / 3)) / Fn, cy = (j + (second ? 2 / 3 : 1 / 3)) / Fn;
        const ci = Math.min(NU / Fn - 1, Math.floor(cx)), cj = Math.min(NV0 - 2, Math.floor(cy));
        const half = cx - ci + (cy - cj) < 1 ? 0 : 1;
        const lx = (i + di) / Fn - ci, ly = (j + dj) / Fn - cj;
        // first half: corners (0,0) (0,1) (1,0); second: (1,0) (0,1) (1,1) — the jump table's order
        const bc = half === 0 ? [1 - lx - ly, ly, lx] : [1 - ly, 1 - lx, lx + ly - 1];
        const base = ((ci * (NV0 - 1) + cj) * 6 + 3 * half) * 6;
        for (let k = 0; k < 3; k++) this.cloud[o + k] = f32(bc[0] * coarse[base + k] + bc[1] * coarse[base + 6 + k] + bc[2] * coarse[base + 12 + k]);
      }
    }
    this.mode = 0;
  }
  /** The cloud of [8] for an NU x NV grid: per triangle a random corner in a box, the other two
   *  within half a unit of the corner before them; 3 rand() per vertex, in grid order. */
  _cloud(NU, NV) {
    const F16 = 16, C = new Float32Array((NV - 1) * NU * 6 * 6);
    let o = 0;
    for (let i = 0; i < NU; i++) for (let j = 0; j < NV - 1; j++) for (let c = 0; c < 6; c++, o += 6) {
      if (c % 3 === 0) {
        C[o] = f32(frand(F16) * M.f64(0x435558) - M.f64(0x435658));
        C[o + 1] = f32(frand(F16) * M.f64(0x435558) - M.f64(0x435658));
        C[o + 2] = f32(frand(F16) - M.f32(0x434438));
      } else {
        const p = o - (c % 3 === 1 ? 6 : 12);                               // the previous corner / the one before
        C[o] = f32(frand(K.ONE) + C[p] - K.HALF);
        C[o + 1] = f32(frand(K.ONE) + C[p + 1] - K.HALF);
        C[o + 2] = f32(frand(K.ONE) + C[p + 2] - K.HALF);
      }
    }
    return C;
  }
  /** [9] 0x41ee60 */
  update() {
    const t = this.time = f32(this.time - 0);                               // minus the int at 0x45db98 (always 0)
    if (t > M.f32(0x4356e8)) this.hidden = true;
    let k;
    switch (this.mode) {                                                    // jump table 0x41f434
      case 0: if (t > M.f64(0x4356e0)) { this.mode = 1; this.t1 = t; this.k = 0; } break;
      case 1: k = (t - this.t1) * M.f64(0x4356d8); this.k = f32(k); if (k > ONE_D) { this.mode = 2; this.t2 = t; this.held = 0; } break;
      case 2: k = t - this.t2; this.held = f32(k); if (k > M.f64(0x4356d0)) { this.mode = 3; this.t3 = t; this.k = 0; } break;
      case 3: k = (t - this.t3) * M.f64(0x4356c8); this.k = f32(k); if (k > ONE_D) { this.mode = 4; this.t4 = t; this.held4 = 0; } break;
      case 4: this.held4 = f32(t - this.t4); break;
    }
    let rot = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];               // 0x41b700(1.0)
    if (this.mode > 1) {
      let d = t - this.t2; if (d < K.ONE) d = d * d;
      rot = rotation(f32(d * M.f64(0x435618)), f32(d * M.f64(0x435620)), 0);
    }
    const NU = this.nu, NV = this.nv, f = this.verts.f, u32 = this.verts.u, P = this.table.subarray(35, 45);   // 0x45da94
    const col = colorF(K.ONE, K.ONE, K.ONE, 0);
    // Every value below depends on the grid point (i+di, j+dj) and the frame only, and each point is
    // a corner of up to 6 triangles: computed once per point per frame, then copied to its corners
    // (the same arithmetic, so the same bits).
    const T = f32(t * M.f32(0x43444c)), ta = f32(t * M.f32(0x4356b4)), tb = f32(t * M.f32(0x4356b0));
    const L = this.mode > 2 ? M.f32(0x4355f4) : this.mode === 2 ? this.k + M.f32(0x434384) : M.f32(0x434384);
    const q = fieldCoeffs(P, f32(-3), f32(6));
    const kH = M.f64(0x435570) / NU, kPi = M.f64(0x434358), k5 = M.f32(0x4343dc), kA = M.f64(0x4356c0), kB = M.f64(0x4356b8);
    const k1 = M.f64(0x435668), k2 = M.f32(0x4355f4), k3 = M.f64(0x435670), k4 = M.f64(0x4356a8), k6 = M.f32(0x4356a0), k7 = M.f64(0x435698);
    const kV = M.f32(0x435690), kZ = M.f32(0x4343d8);
    const GP = NV, G = this._grid ??= new Float32Array((NU + 1) * GP * 5);
    for (let gi = 0; gi <= NU; gi++) for (let gj = 0; gj < GP; gj++) {
      const uu = gi / NU, v = f32(gj / this.vden);                          // vden = NV unless remastered
      const th = (uu + uu + kH) * kPi;
      const rr = f32((Math.sin(th * k5) * kA + ONE_D) * v * kB);
      const s1 = Math.sin(T * k1 + rr * k2) * k3;
      const s2 = Math.sin(T * k4 + rr * k6);
      const phi = th + (s1 + s2) * k7;
      const x = f32(Math.cos(phi) * rr), y = f32(Math.sin(phi) * rr);
      const g = (gi * GP + gj) * 5;
      G[g] = x; G[g + 1] = y; G[g + 2] = f32(fieldQ(t, x, y, q) * kZ);
      G[g + 3] = f32(L * uu + ta); G[g + 4] = f32(v * kV - tb);
    }
    const morph = this.mode === 1 || this.mode === 3, e = morph ? f32(ease(this.k)) : 0, r = K.ONE - e;
    let o = 0;
    for (let i = 0; i < NU; i++) for (let j = 0; j < NV - 1; j++) for (let c = 0; c < 6; c++, o += 6) {
      const di = c === 2 || c === 3 || c === 5 ? 1 : 0, dj = c === 1 || c === 4 || c === 5 ? 1 : 0;   // jump table 0x41f448
      const g = ((i + di) * GP + j + dj) * 5;
      f[o + 4] = G[g + 3];
      f[o + 5] = G[g + 4];
      f[o + 2] = G[g + 2];
      f[o] = f32(G[g] * this.sx); f[o + 1] = f32(this.sy * G[g + 1]);
      if (this.mode === 2) { f[o] = this.cloud[o]; f[o + 1] = this.cloud[o + 1]; f[o + 2] = this.cloud[o + 2]; }
      if (this.mode === 4) { f[o] = this.flower[o]; f[o + 1] = this.flower[o + 1]; f[o + 2] = this.flower[o + 2]; }
      if (morph) {
        const A = this.mode === 1 ? f : this.cloud, B = this.mode === 1 ? this.cloud : this.flower;
        const a0 = A[o], a1 = A[o + 1], a2 = A[o + 2];
        f[o] = f32(r * a0 + e * B[o]); f[o + 1] = f32(r * a1 + e * B[o + 1]); f[o + 2] = f32(r * a2 + e * B[o + 2]);
      }
      if (this.mode !== 0) transform(rot, f, o);
      f[o + 4] = f32(f[o + 4] - Math.floor(f[o + 4]));
      f[o + 5] = f32(f[o + 5] - Math.floor(f[o + 5]));
      u32[o + 3] = col;
      f[o] = f32(f[o] * M.f32(0x4343d8)); f[o + 1] = f32(f[o + 1] * M.f32(0x43568c)); f[o + 2] = f32(f[o + 2] + M.f32(0x435688));
    }
  }
}

/** "grid1fx" (factory 0x41e1d0, ctor 0x41e190, vtable 0x4355c4; the same foreign 0x41b060 base as
 *  bloem: +0x78 (blend), +0x88 (order), +0x90 (hidden) never written — OBSERVED: blend 0, drawn, the
 *  layer at the head). A 51 x 20 vertex sphere-like grid whose radius is driven by two sin fields,
 *  coloured by three more; [9] draws it itself (fx8, rotation + z 300), and after message 0x9005
 *  ([5] 0x41e930 sets +0xa8) [4] draws it again with line6.jpg at fixed per-vertex UVs and a second,
 *  scaled and translated matrix. */
export class Grid1Fx extends JaceEffect {
  constructor(show, param, ev) {
    super(show, param, ev);
    this.wrap = 0; this.lines = false;           // +0x74, +0xa8
    this.blend = 0; this.order = 0;              // never written by the original (see above): OBSERVED
    this.init();
  }
  /** [5] 0x41e930 */
  message(msg) { if (msg === 0x9005) this.lines = true; }
  /** [6] 0x41e240: 51 x 20, 60.0 (+0xa4), 40.0 (+0x9c/+0xa0); +0xac: 100 floats int(rand()/1000) / 32. */
  loadTextures() {
    this.W = 0x33; this.H = 0x14;
    this.table = new Float32Array(100);
    for (let i = 0; i < 100; i++) this.table[i] = f32(Math.trunc(rand() / 1000) * M.f32(0x4355ec));
    this.image = this.show.assets.image(M.cstr(0x43f824));                  // fx8.jpg (+0x68)
    this.lineTex = this.show.assets.image(M.cstr(0x43f800));                // line6.jpg (+0x23c/+0x240)
  }
  /** [8] 0x41e780: W*H vertices; per cell (row b, column a, next = (a+1) mod W) the faces
   *  (bW+a, bW+next, (b+1)W+a) ((b+1)W+a, bW+next, (b+1)W+next). */
  allocGeometry() {
    const W = this.W, H = this.H;
    this.nverts = W * H; this.nfaces = (H - 1) * W * 2;
    this.verts = new Verts(this.nverts); this.idx = new Uint16Array(this.nfaces * 3);
    let k = 0;
    for (let b = 0; b < H - 1; b++) for (let a = 0; a < W; a++) {
      const nx = (a + 1) % W;
      this.idx.set([b * W + a, b * W + nx, (b + 1) * W + a, (b + 1) * W + a, b * W + nx, (b + 1) * W + nx], k); k += 6;
    }
  }
  /** [9] 0x41e2f0 (it draws, too) */
  update() {
    const t = this.time, c = this.ctx, W = this.W, H = this.H;
    const rot = rotation(f32(t * M.f64(0x435618)), f32(t * M.f64(0x435620)), 0);
    const view = rot.slice();
    for (let k = 4; k < 8; k++) view[k] = f32(view[k] * M.f64(0x435610));
    const UT = [0x3e480000, 0x3f470000, 0x3ef88000].map(bitsF), VT = [0x3e480000, 0x3e480000, 0x3f134000].map(bitsF);
    const f = this.verts.f;
    this._fill(this.verts, W, H, t, this.show.remaster, null, !!this.show.remaster);
    // REMASTER: the first pass draws a 3x finer grid (same closed-form surface, same pole taper)
    let mesh = this;
    if (this.show.remaster) {
      if (!this.fine) {
        const FW = W * 3, FH = (H - 1) * 3 + 1;
        this.fine = { W: FW, H: FH, nverts: FW * FH, nfaces: (FH - 1) * FW * 2, verts: new Verts(FW * FH), idx: new Uint16Array((FH - 1) * FW * 6) };
        let k = 0;
        for (let b = 0; b < FH - 1; b++) for (let a = 0; a < FW; a++) { const nx = (a + 1) % FW; this.fine.idx.set([b * FW + a, b * FW + nx, (b + 1) * FW + a, (b + 1) * FW + a, b * FW + nx, (b + 1) * FW + nx], k); k += 6; }
      }
      this._fill(this.fine.verts, this.fine.W, this.fine.H, t, true, { W, H, E: this.E });
      mesh = this.fine;
    }
    const L = rot.slice(); L[12] = 0; L[13] = 0; L[14] = bitsF(0x43960000);   // (0, 0, 300)
    c.matrices(L);
    c.setMode(2, 3); c.setMode(5, this.blend); c.setMode(1, this.cull);
    if (this.texture) c.setTexture(this.texture);
    c.drawIndexed(mesh.verts.buf, mesh.idx, mesh.nfaces, mesh.nverts);
    for (let j = 0, q = 0; j < H; j++) for (let i = 0; i < W; i++, q += 6) { const k = (2 * j + i) % 3; f[q + 4] = UT[k]; f[q + 5] = VT[k]; }
    for (let k = 0; k < 12; k++) view[k] = f32(view[k] * M.f32(0x4355f0));
    view[14] = bitsF(0x42c80000); view[12] = bitsF(0x42280000); view[13] = bitsF(0xc2340000);
    this.view = view; this.wrap = 0;
  }
  /** The surface at grid W x H into `verts`. `taper` (REMASTER ONLY): the original's radius keeps the
   *  term 50 S(u) S2(B) at the poles, where sin B = 0 should collapse each pole row to one point; its
   *  vertices are spread along the axis instead, a fan of slivers and a spike. The remaster fades that
   *  term (and only it) to zero over the 30 degrees around each pole. */
  /** coarse (REMASTER ONLY): {W, H, E} — the eased colour fields of the original grid, computed by the
   *  previous call; the fine grid interpolates them (bilinear, wrapping in u like the mesh) instead of
   *  evaluating three more fields per vertex: the colours are seen only as Gouraud colour, which on
   *  the original's own grid is exactly this interpolation. keep: store this grid's fields in this.E. */
  _fill(verts, W, H, t, taper, coarse = null, keep = false) {
    if (keep) this.E = (this.E && this.E.length === W * H * 3) ? this.E : new Float32Array(W * H * 3);
    const PI = M.f32(0x435578), f = verts.f, u32 = verts.u, P = this.table;
    // per frame, not per vertex: the four fields' coefficients and their times
    const qF = fieldCoeffs(P.subarray(0, 10), f32(-8), f32(16), true), q1 = fieldCoeffs(P.subarray(2, 12), f32(-8), f32(16));
    const q2 = fieldCoeffs(P.subarray(12, 22), f32(-8), f32(16)), q3 = fieldCoeffs(P.subarray(22, 32), f32(-8), f32(16));
    const tF = f32(t * M.f32(0x43439c)), tc = f32(t * M.f32(0x4343b0));
    const kF = M.f32(0x435608), kS = M.f64(0x435610), kAu = M.f32(0x434438), kS2 = M.f64(0x435558), kBv = M.f32(0x4343ac), kA = M.f64(0x435600), kR = M.f64(0x4355f8), H05 = M.f64(0x435570), kU = M.f32(0x4355f4);
    let o = 0;
    for (let j = 0; j < H; j++) {
      const jf = f32(j);
      for (let i = 0; i < W; i++, o += 6) {
        const u = f32(i / W), v = f32(jf / (H - 1));
        const Au = f32(u * PI), Bx = v * PI, Bv = f32(Bx), sinB = Math.sin(Bx);
        const F = fieldQ(tF, u, v, qF) * kF * sinB;
        const S = Math.sin(t * kS + Au * kAu);
        const S2 = Math.sin(t * kS2 + Bv * kBv);
        let w = 1;
        if (taper) { const x = Math.min(1, Math.abs(sinB) / 0.5); w = x * x * (3 - 2 * x); }
        const R = F + S * S2 * kA * w + kR;
        f[o] = f32(Math.cos(Au + Au) * R * sinB);
        f[o + 2] = f32(Math.sin(Au + Au) * R * sinB);
        f[o + 1] = f32(R * Math.cos(Bv));
        let e1, e2, e3;
        if (coarse) {
          const cx = i * coarse.W / W, cy = j * (coarse.H - 1) / (H - 1);
          const i0 = Math.floor(cx), j0 = Math.min(coarse.H - 2, Math.floor(cy)), fx = cx - i0, fy = cy - j0;
          const ia = i0 % coarse.W, ib = (i0 + 1) % coarse.W, E = coarse.E;
          const at = (ii, jj, k) => E[(jj * coarse.W + ii) * 3 + k];
          const lerp2 = (k) => (at(ia, j0, k) * (1 - fx) + at(ib, j0, k) * fx) * (1 - fy) + (at(ia, j0 + 1, k) * (1 - fx) + at(ib, j0 + 1, k) * fx) * fy;
          e1 = lerp2(0); e2 = lerp2(1); e3 = lerp2(2);
        } else {
          const c1 = f32((fieldQ(tc, u, v, q1) + ONE_D) * H05);
          const c2 = f32((fieldQ(tc, u, v, q2) + ONE_D) * H05);
          const c3 = f32((fieldQ(tc, u, v, q3) + ONE_D) * H05);
          e1 = f32(ease(c1)); e2 = f32(ease(c2)); e3 = f32(ease(c3));
          if (keep) { const q = (j * W + i) * 3; this.E[q] = e1; this.E[q + 1] = e2; this.E[q + 2] = e3; }
        }
        const U = u * kU, V = f32(v + v);
        f[o + 4] = f32(U - Math.floor(U)); f[o + 5] = f32(V - Math.floor(V));
        u32[o + 3] = colorF(e1, e2, e3, 0);
      }
    }
  }
  /** [4] 0x41e8b0: the second pass, only after 0x9005. */
  draw() {
    if (!this.lines) return;
    const c = this.ctx;
    c.matrices(this.view);
    c.setMode(2, 0); c.setMode(5, this.blend); c.setMode(1, this.cull);
    if (this.lineTex) c.setTexture(this.lineTex);
    c.drawIndexed(this.verts.buf, this.idx, this.nfaces, this.nverts);
  }
}

/** "rogplay" (factory 0x41d8d0, ctor 0x41d420; NOT a leeg_effect: a 0x44-byte object with its own
 *  message handler 0x41d7a0). An ARSE scene (the timeline parameter is its path) with texture fx6,
 *  and 3000 points that morph between three attractor orbits, drawn as flare1 sprites. */
const ROG = { SETS: 3, N: 0xbb8, TSCALE: M.f64(0x435558), MORPH: M.f32(0x43556c), W: M.f32(0x435568), FADE: M.f32(0x435564), GROW: M.f32(0x435560), SIZE: M.f32(0x4343ac) };
export class RogPlay {
  constructor(show, param, ev) {
    this.show = show; this.ev = ev; this.dead = false;
    this.layer = show.newLayer(this);
    this.scene = new ArseScene(show.assets.bytes(M.cstr(param)));
    if (show.remaster) this.scene.remap = { name: 'scenes/' + M.cstr(param).split('\\').pop() };   // REMASTER: engine/uvmap.js          // +0x14 (0x401070 loads the file)
    this.fading = false; this.fadeStart = 0;                                // +0x1c, +0x20
    this.tex = show.assets.image(M.cstr(0x43995c));                         // +0x2c/+0x24 fx6.jpg
    this.flare = show.assets.image(M.cstr(0x43f7b8));                       // +0x30/+0x28 flare1.jpg
    this.orbits = attractorOrbits(ROG.N, ROG.SETS);                       // +0x40 (loop 0x41d5a8..0x41d6ba)
    this.pts = new ArrayBuffer(ROG.N * 24);                                 // +0x3c (only x y z written)
  }
  /** 0x41d7a0 */
  onMessage(msg, arg) {
    if (this.dead) return;
    if (msg === MSG.START) { this.timer = new Timer(this.show); this.layer.add([0, 0, K.ONE, K.ONE]); return; }
    if (msg === 0x9004) { this.fading = true; this.fadeStart = f32(this.timer.elapsed()); return; }
    if (msg === MSG.DRAW) {
      const ctx = arg;
      const T = f32(this.timer.elapsed() * ROG.TSCALE), T9 = f32(this.fadeStart * ROG.TSCALE);
      ctx.setTexture(this.tex); ctx.setMode(1, 1);
      this.scene.draw(ctx, T, 0xffffff);
      this._points(ctx, T, T9);
      this.layer.invalidate();
      return;
    }
    if (msg === MSG.DESTROY) { this.dead = true; this.layer.remove(); }
  }
  /** 0x41d940(ctx, T, T9) */
  _points(ctx, T, T9) {
    ctx.setMode(1, 0);
    const m = T * ROG.MORPH, m32 = f32(m);
    const frac = f32(m - Math.floor(m));                                    // 0x422f7f floor of the double
    const s = (Math.sin((frac - K.HALF) * M.f32(0x435578)) + ONE_D) * M.f64(0x435570);   // 0x41daf0
    const cur = ftol(m32) % ROG.SETS, nxt = (cur + 1) % ROG.SETS;
    let w0 = f32((K.ONE - s) * ROG.W), w1 = f32(s * ROG.W), fade = 0;
    if (this.fading) {
      const f = (T - T9) * ROG.FADE; fade = f32(f);
      if (f > K.ONE) this.show.post(this, MSG.DESTROY, 0);
      const d = fade * ROG.GROW; w0 = f32(d + w0); w1 = f32(d + w1);
    }
    const out = new Float32Array(this.pts);
    for (let i = 0; i < ROG.N; i++) {
      const a = (i * ROG.SETS + nxt) * 6, b = (i * ROG.SETS + cur) * 6;
      for (let k = 0; k < 3; k++) out[i * 6 + k] = f32(w1 * this.orbits[a + k] + w0 * this.orbits[b + k]);
    }
    ctx.setTexture(this.flare);
    const size = f32(fade + fade + ROG.SIZE);
    this.scene.sprites(ctx, T, 0xffffff, ROG.N, this.pts, size, size);
  }
}

register('0x41ffc0', Flash);
register('0x41d8d0', RogPlay);
register('0x41db50', FlareFx);
register('0x41fd30', PicFlash);
register('0x41f470', LineFx);
register('0x41e980', Bloem);
register('0x41e1d0', Grid1Fx);
export { K, rand };
