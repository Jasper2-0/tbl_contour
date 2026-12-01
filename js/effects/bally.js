// bally.js — Balance's credit effects (class "bally"): credit4, credit1, credit5, credit3.
// Transliterated from contour.exe's listing (0x419af0..0x41c215); addresses are the original's.
// work/re/effects/bally.md has the reading, the param structs and the status of each claim.
//
// x87 note: the exe runs with the MSVC default precision control (53-bit), so every x87 add/mul/div
// rounds to double — a JS double expression in the listing's operation order. fsin/fcos are
// Math.sin/Math.cos (not bit-identical to the x87 instruction in extended precision; every result
// is rounded to double and then to float32 before it reaches Direct3D).
// EVIDENCE: contour.show [PROVEN]
import { M } from '../engine/mem.js';
import { f32, ftol } from '../engine/crt.js';
import { Image } from '../engine/image.js';
import { MSG, Timer, register } from '../engine/show.js';

// .rdata constants, read by address. f = fld dword (float32), d = fld qword (double).
const K = {
  ZERO: M.f32(0x434378), ONE: M.f32(0x434348), B255: M.f32(0x434380),
  ONE_D: M.f64(0x4343a0),
  // credit5 (0x419ce0)
  C5_X0: M.f32(0x4343e8), C5_SPEED: M.f32(0x4343ec), C5_W2: M.f32(0x4343e4), C5_W1: M.f32(0x4343e0),
  // credit1 (0x41a2f0, 0x41a430)
  C1_DELAY: M.f32(0x434438), C1_RAMP: M.f32(0x434434), C1_F1: M.f32(0x434430), C1_A1: M.f64(0x434428),
  C1_F2: M.f32(0x434420), C1_A2: M.f64(0x434418), C1_U_K: M.f32(0x434460), C1_U_A: M.f64(0x434458),
  C1_V_K: M.f32(0x4343dc), C1_V_A: M.f64(0x434450), C1_W_K: M.f32(0x43444c), C1_W_B: M.f32(0x434448), C1_W_A: M.f64(0x434440),
  // credit4 (0x41a7e0)
  PI_D: M.f64(0x434480), C4_A1: M.f64(0x434478), C4_P2: M.f64(0x434470), C4_A2: M.f64(0x434468),
  // credit3 (0x41acf0)
  C3_GAIN: M.f64(0x4344a0), C3_BIAS: M.f64(0x434498), C3_BLUR: M.f32(0x434488),
  INV256: M.f32(0x434490), INV128: M.f32(0x43448c),
};
const RECTS = 0x43f6d0;   // credit3: 8 × {x0, y0, x1, y1} float32, the credit's rect in credits-tekst.jpg

/** A block of 24-byte XYZ|DIFFUSE|TEX1 vertices (FVF 0x142), as the original's arrays. */
class Verts {
  constructor(n) { this.n = n; this.buf = new ArrayBuffer(24 * n); this.f = new Float32Array(this.buf); this.u = new Uint32Array(this.buf); }
  /** one vertex as six raw dwords (x, y, z bits, colour, u, v bits) — the listing's immediates */
  bits(i, x, y, z, c, u, v) { const o = i * 6; this.u[o] = x; this.u[o + 1] = y; this.u[o + 2] = z; this.u[o + 3] = c >>> 0; this.u[o + 4] = u; this.u[o + 5] = v; }
}
const F = new Float32Array(1), U = new Uint32Array(F.buffer);
const fb = (x) => { F[0] = x; return U[0]; };     // a float32 value's bits
const bf = (u) => { U[0] = u; return F[0]; };     // bits → float32 value

/** DISPLAY's per-effect registration as these classes do it: [0] (owner), [2] rect (0,0,1,1),
 *  then [5] to the head or [6] to the tail. */
function addLayer(fx, where) {
  fx.layer.add([0, 0, K.ONE, K.ONE]);
  if (where === 'head') fx.layer.toHead(); else if (where === 'tail') fx.layer.toTail();
}

// ---------------------------------------------------------------------------------------------------
/** "credit5" (ctor 0x41a000 → 0x419af0, handler 0x419c10, frame 0x419ce0): cred-thumb.jpg with its
 *  alpha, three strips of four vertices sliding right-to-left at 20 units/s. The param is unused. */
class Credit5 {
  constructor(show, param, ev) {
    this.show = show; this.ev = ev;
    this.layer = show.newLayer(this);
    this.image = show.remasterImage('credits/cred-thumb.jpg')       // REMASTER: the 4x up-rez (same UVs)
      ?? show.assets.imageWithAlpha('c:\\todemo\\data\\credits\\cred-thumb.jpg', 'c:\\todemo\\data\\credits\\cred-thumbalpha.jpg');   // +0x15c (0x408e80)
    this.texture = this.image;                  // +0x158 DISPLAY [7]
    this.verts = new Verts(12);                 // +0x14 .. +0x133
    this.idx = new Uint16Array(18);             // +0x134 .. +0x157
  }
  onMessage(msg, arg) {
    if (msg === MSG.START) { addLayer(this, 'tail'); this.timer = new Timer(this.show); return; }   // 0x419c1f..0x419c81
    if (msg === MSG.DRAW) { this.ctx = arg; this.frame(); this.layer.invalidate(); return; }         // 0x419c92..
    if (msg === MSG.DESTROY) this.layer.remove();                                                       // 0x419bc0
  }
  /** 0x419ce0 */
  frame() {
    const t = this.timer.elapsed();                       // st0 straight from 0x40e050 (not stored)
    const x = K.C5_X0 - t * K.C5_SPEED;                  // fmuls 0x4343ec; fsubrs 0x4343e8
    const xa = fb(f32(x - K.C5_W2)), xb = fb(f32(x - K.C5_W1)), xc = fb(f32(x)), xd = fb(f32(x + K.C5_W1));
    const Y = 0x41900000, NY = 0xc1900000, Z = 0x42c80000, W = 0xffffffff, v = this.verts;
    v.bits(0, xa, Y, Z, W, 0, 0x3b800000);
    v.bits(1, xb, Y, Z, W, 0x3f7f0000, 0x3b800000);
    v.bits(2, xb, NY, Z, W, 0x3f7f0000, 0x3e980000);
    v.bits(3, xa, NY, Z, W, 0, 0x3e980000);
    v.bits(4, xb, Y, Z, W, 0, 0x3ea60000);
    v.bits(5, xc, Y, Z, W, 0x3f7e0000, 0x3ea60000);
    v.bits(6, xc, NY, Z, W, 0x3f7e0000, 0x3f1d8000);
    v.bits(7, xb, NY, Z, W, 0, 0x3f1d8000);
    v.bits(8, xc, Y, Z, W, 0, 0x3f268000);
    v.bits(9, xd, Y, Z, W, 0x3f448000, 0x3f268000);
    v.bits(10, xd, NY, Z, W, 0x3f448000, 0x3f730000);
    v.bits(11, xc, NY, Z, W, 0, 0x3f730000);
    this.idx.set([0, 1, 3, 1, 2, 3, 4, 5, 7, 5, 6, 7, 8, 9, 11, 9, 10, 11]);
    const c = this.ctx;
    c.setTexture(this.texture); c.matrices(null);
    c.setMode(2, 0); c.setMode(5, 6); c.setMode(1, 0); c.setMode(3, 1);
    c.drawIndexed(this.verts.buf, this.idx, 6, 12);
  }
}

// ---------------------------------------------------------------------------------------------------
/** 0x41ba70 (matrix object, a, b, c): the rotation the ISMMATRIX helpers build — overwrites the
 *  whole 4x4 (obj+4..+0x40 = m[0..15]). sin a and sin b are stored back to their float32 arg slots
 *  (0x41baa3, 0x41baad) before use; fsubrp %st,%st(1) here is st1 − st0 (Intel FSUBP), which the
 *  oracle's signed zeros confirm (plan-vs-oracle, credit4: m[6] = −0 when c < 0). */
function rotation(m, a, b, c) {
  const ca = Math.cos(a), cb = Math.cos(b), cc = Math.cos(c);
  const sa = f32(Math.sin(a)), sb = f32(Math.sin(b)), sc = Math.sin(c);
  m[15] = K.ONE; m[14] = 0; m[13] = 0; m[12] = 0; m[11] = 0; m[7] = 0; m[3] = 0;
  m[0] = f32(cc * cb);
  m[1] = f32(sb * sa * cc - sc * ca);
  m[2] = f32(sb * cc * ca + sc * sa);
  m[4] = f32(sc * cb);
  m[5] = f32(sc * sb * sa + cc * ca);
  m[6] = f32(sc * sb * ca - sa * cc);
  m[8] = f32(-sb);
  m[9] = f32(sa * cb);
  m[10] = f32(cb * ca);
}
/** 0x41b700 (matrix object, s): diagonal s, s, s, 1 (0x434348), zeros (0x434378) elsewhere. */
function scaleMatrix(s) { const m = new Array(16).fill(K.ZERO); m[0] = m[5] = m[10] = f32(s); m[15] = K.ONE; return m; }

/** "credit4" (ctor 0x41a9d0 → 0x41a5a0, handler 0x41a710, frame 0x41a7e0): two 720×720 squares at
 *  z 400, credroto-bottom (opaque) and credroto-top (additive), each rocking about the view axis.
 *  param: +0 float32 period P (seconds) → +0x90. */
class Credit4 {
  constructor(show, param, ev) {
    this.show = show; this.ev = ev;
    this.period = M.f32(param);                                                         // +0x90
    this.layer = show.newLayer(this);
    // REMASTER: the 4x up-rezzes (same UVs) when the page has them
    this.bottom = show.remasterImage('credits/credroto-bottom.jpg') ?? show.assets.image('c:\\todemo\\data\\credits\\credroto-bottom.jpg');  // +0x88 → texture +0x80
    this.top = show.remasterImage('credits/credroto-top.jpg') ?? show.assets.image('c:\\todemo\\data\\credits\\credroto-top.jpg');        // +0x8c → texture +0x84
    this.verts = new Verts(4); this.idx = new Uint16Array(6);                          // +0x14, +0x74
  }
  onMessage(msg, arg) {
    if (msg === MSG.START) { this.timer = new Timer(this.show); addLayer(this, 'head'); return; }   // 0x41a71f..0x41a781
    if (msg === MSG.DRAW) { this.ctx = arg; this.frame(); this.layer.invalidate(); return; }
    if (msg === MSG.DESTROY) this.layer.remove();                                                    // 0x41a6a0
  }
  /** 0x41a7e0 */
  frame() {
    const t = f32(this.timer.elapsed());                 // fstps 0x10(%esp)
    const v = this.verts, Z = 0x43c80000, C = 0x7f7f7f;
    v.bits(0, 0xc3b40000, 0x43b40000, Z, C, 0, 0);
    v.bits(1, 0x43b40000, 0x43b40000, Z, C, 0x3f800000, 0);
    v.bits(2, 0x43b40000, 0xc3b40000, Z, C, 0x3f800000, 0x3f800000);
    v.bits(3, 0xc3b40000, 0xc3b40000, Z, C, 0, 0x3f800000);
    this.idx.set([0, 1, 3, 1, 2, 3]);
    const m = scaleMatrix(bf(0x3f800000));               // 0x41a88a: 0x41b700(1.0)
    const c = this.ctx;
    // 0x41a88f: flds P; fdivrl π → π/P; fmuls t; fsin; fmull 2.75; fstps → arg c of 0x41ba70(0, 0, c)
    rotation(m, 0, 0, f32(Math.sin((K.PI_D / this.period) * t) * K.C4_A1));
    c.setTexture(this.bottom); c.matrices(m);
    c.setMode(2, 0); c.setMode(5, 0); c.setMode(1, 0); c.setMode(3, 1);
    c.drawIndexed(v.buf, this.idx, 2, 4);
    // 0x41a925: flds P; fmull 1.43; fdivrl π; fmuls t; fcos; fmull 2.45 — the same matrix, overwritten
    rotation(m, 0, 0, f32(Math.cos((K.PI_D / (this.period * K.C4_P2)) * t) * K.C4_A2));
    c.setTexture(this.top); c.matrices(m);
    c.setMode(2, 0); c.setMode(5, 1); c.setMode(1, 0); c.setMode(3, 1);
    c.drawIndexed(v.buf, this.idx, 2, 4);
  }
}

// ---------------------------------------------------------------------------------------------------
/** The bally base "leeg_effect" (ctor 0x41b360, vtable 0x4344cc) and "grid_fx" (0x41b060, vtable
 *  0x4344a8), as far as credit1 (vtable 0x4343f0) uses them. Fields keep the original offsets. */
class BallyGrid {
  constructor(show, param, ev) {
    this.show = show; this.ev = ev; this.param = param;
    this.view = scaleMatrix(bf(0x3f800000));   // +0x1c object (0x41b700(1.0)); +0x20.. its 16 floats
    this.cull = 0;      // +0x68
    this.wrap = 3;      // +0x6c
    this.blend = 0;     // +0x70
    this.order = 0;     // +0x80: 1 → [6] to the tail at start, −1 → [5] to the head
    this.time = 0;      // +0x84
    this.layer = show.newLayer(this);
  }
  /** [1] 0x41b470: time 0, identity at +0x20 (0x434348 / 0x434378), [5], [6]. Reached from [2]
   *  0x41b530, which the class's constructor wrapper calls. */
  init() {
    this.time = 0;
    this.view = scaleMatrix(K.ONE);
    this.params();      // [5]
    this.geometry();    // [6] 0x41b1b0
  }
  /** [6] 0x41b1b0: an n88 × n8c grid in x ∈ ±w90, y ∈ ±h94 at z98; two triangles per cell. */
  geometry() {
    const n88 = this.n88, n8c = this.n8c;
    this.nverts = n8c * n88;                               // +0x7c
    this.nfaces = (n88 * 2 - 2) * (n8c - 1);               // +0x78 (the listing's count: twice the cells)
    this.verts = new Verts(this.nverts);                   // +0x60
    this.idx = new Uint16Array(this.nfaces * 3);           // +0x64 (nfaces*6 bytes)
    const f = this.verts.f;
    for (let i = 0, o = 0; i < n88; i++) {
      const twoI = i + i;                                  // fildl; fadd %st,%st(0)
      for (let j = 0; j < n8c; j++, o += 6) {
        f[o] = f32((twoI / (n88 - 1) - K.ONE) * this.w90);   // fdivr %st(1),%st = st1/st0; fsubs 1; fmuls +0x90
        f[o + 1] = f32(((j + j) / (n8c - 1) - K.ONE) * this.h94);
        this.verts.u[o + 2] = fb(this.z98);
      }
    }
    let k = 0;
    for (let i = 0; i < n88 - 1; i++) {
      for (let j = 0; j < n8c - 1; j++) {
        const c = (n8c * i + j) & 0xffff;
        this.idx[k++] = c; this.idx[k++] = c + 1; this.idx[k++] = n8c + c;
        this.idx[k++] = c + 1; this.idx[k++] = n8c + c + 1; this.idx[k++] = n8c + c;
      }
    }
    // nfaces·6 bytes = nfaces·3 indices allocated, (n88−1)(n8c−1)·6 written: equal for every grid.
  }
  onMessage(msg, arg) {
    if (msg === MSG.START) {                               // 0x41b580
      this.layer.add([0, 0, K.ONE, K.ONE]);
      if (this.order === -1) this.layer.toHead();
      if (this.order === 1) this.layer.toTail();
      this.timer = new Timer(this.show);
      return;
    }
    if (msg === MSG.DRAW) { this.ctx = arg; this.frame(); this.layer.invalidate(); return; }
    if (msg === MSG.DESTROY) this.layer.remove();          // [8] → 0x41b4f0: DISPLAY [1]
  }
  /** [0] 0x41b6c0: time (float32) → +0x84, [7] update, [4] draw. */
  frame() { this.time = f32(this.timer.elapsed()); this.update(); this.draw(); }
  update() {}
  draw() {}
}

/** "credit1" (ctor 0x41a0f0 → 0x41a070, vtable 0x4343f0): five credbk-N images (colour + alpha JPEG)
 *  on a 10×10 wavy grid, cross-fading from one to the next. param: +0 float32 period (s) → +0xec. */
class Credit1 extends BallyGrid {
  constructor(show, param, ev) {
    super(show, param, ev);
    this.count = 5;                     // +0xf0
    this.period = M.f32(param);         // +0xec
    this.order = 1;                     // +0x80
    this.z98 = bf(0x41f00000);          // +0x98 (overwritten by [5])
    this.cull = 0;                      // +0x68
    this.init();                        // 0x41a141: [2] → [1]
  }
  /** [5] 0x41a160 */
  params() {
    this.n88 = 10; this.n8c = 10;
    this.z98 = bf(0x42340000); this.w90 = bf(0x42200000); this.h94 = bf(0x422c0000);
    this.images = [];                   // +0x9c..+0xac; textures +0xc4..
    for (let k = 1; k <= this.count; k++) {
      this.images.push(this.show.remasterImage(`credits/credbk-${k}-image.jpg`)   // REMASTER: the 4x up-rez (same UVs)
        ?? this.show.assets.imageWithAlpha(`c:\\todemo\\data\\Credits\\credbk-${k}-image.jpg`, `c:\\todemo\\data\\Credits\\credbk-${k}-alpha.jpg`));
    }
  }
  /** [7] 0x41a2f0 */
  update() {
    if (this.time < K.C1_DELAY) return;                    // fcomps; test $0x1,%ah
    const d = this.time - K.C1_DELAY;                      // fsubs (double: exact)
    this.time = f32(d);                                    // fsts 0x84(%esi) — st0 keeps d
    let i = ftol(Math.floor(d / this.period));             // fdivs +0xec; fstpl; floor 0x422f7f; __ftol
    const n = this.count;
    let prev = i - 1;
    if (i >= n) i = n - 1;
    const f = this.time / this.period - i;                 // flds +0x84; fdivs; fisubl
    if (prev >= n) prev = n - 1;
    // v = f·1.1 − sin(f·22π)·0.07 − sin(f·9π)·0.08 (fsubrp %st,%st(1): st1 − st0)
    let v = f * K.C1_RAMP - Math.sin(f * K.C1_F1) * K.C1_A1;
    v = v - Math.sin(f * K.C1_F2) * K.C1_A2;
    if (v < K.ZERO) v = K.ZERO; else if (!(v < K.ONE || v === K.ONE)) v = K.ONE;
    const a = ftol(v * K.B255);
    this.grid(i, 6, (a << 24) >>> 0, this.z98);
    if (prev !== -1) this.grid(prev, 6, ((-1 - a) << 24) >>> 0, this.z98);
  }
  /** 0x41a430 (image index, blend, colour, z): ripple the UVs, then draw the grid. */
  grid(k, blend, color, z) {
    const c = this.ctx, n88 = this.n88, n8c = this.n8c, t = this.time;
    c.setTexture(this.images[k]);
    const col = (color | 0xffffff) >>> 0, zb = fb(z), f = this.verts.f, u32 = this.verts.u;
    for (let i = 0, o = 0; i < n88; i++) {
      for (let j = 0; j < n8c; j++, o += 6) {
        const u = i / (n88 - 1);                           // fildl (n88-1); fdivr %st(1),%st
        const v = f32(j / (n8c - 1));                      // fidivl; fstps 0x18(%esp)
        const cosPart = Math.cos((u - v) * K.C1_U_K + (t + t)) * K.C1_U_A;
        const sinPart = Math.sin(v * K.C1_V_K + t) * K.C1_V_A;
        f[o + 4] = f32((cosPart + sinPart) + u);
        u32[o + 2] = zb; u32[o + 3] = col;
        f[o + 5] = f32(K.ONE_D - (Math.cos(t * K.C1_W_K + K.C1_W_B) * K.C1_W_A + v));   // fsubrl 0x4343a0
      }
    }
    c.matrices(this.view);
    c.setMode(2, this.wrap); c.setMode(5, blend); c.setMode(1, this.cull);
    c.drawIndexed(this.verts.buf, this.idx, this.nfaces, this.nverts);
  }
}

// ---------------------------------------------------------------------------------------------------
// credit3's shared source image DAT_0045d9b0 (credits-tekst.jpg, loaded by the first instance) — one
// per show here.
const TEKST = new WeakMap();
const s16 = (x) => (x << 16) >> 16;

/** 0x41c0c0 (pixels, k64, w, h): in groups of three rows (floor(h/3) groups by the 0xaaaaaaab
 *  multiply, so rows 126 and 127 of 128 stay as they are), a first-order IIR smear along each row,
 *  left to right then right to left, per byte lane in 16-bit MMX arithmetic:
 *  acc += ((pixel − acc) · k) >> 7 (psubw, pmullw low word, psraw 7, paddw), pixel = sat_u8(acc). */
function smear(px, w, h, k) {
  if (h - 2 <= 0) return;
  const groups = Math.floor((h * 0xaaaaaaab) / 4294967296) >>> 1;
  const acc = new Int32Array(4);
  const lanePass = (rowByte, x) => {
    const o = rowByte + x * 4;
    for (let l = 0; l < 4; l++) {
      const d = s16(px[o + l] - acc[l]);
      acc[l] = s16(acc[l] + (s16(Math.imul(d, k)) >> 7));
      px[o + l] = acc[l] < 0 ? 0 : acc[l] > 255 ? 255 : acc[l];
    }
  };
  for (let g = 0; g < groups; g++) {
    for (let r = 0; r < 3; r++) {
      const row = (g * 3 + r) * w * 4;
      acc.fill(0); for (let x = 0; x < w; x++) lanePass(row, x);
      acc.fill(0); for (let x = w - 1; x >= 0; x--) lanePass(row, x);
    }
  }
}

/** "credit3" (ctor 0x41aff0 → 0x41aa40, handler 0x41ac90, frame 0x41acf0): one credit cut out of
 *  credits-tekst.jpg into a private 256×128 IMAGE, smeared, drawn additively on a quad that pulses in
 *  grey; after its duration it posts itself DESTROY. param (28 bytes): +0 credit index (int, row of
 *  the rect table 0x43f6d0), +4 duration (float32 s), +8/+0xc/+0x10/+0x14 quad x0, y0, x1, y1
 *  (float32), +0x18 byte: last instance (frees the shared image at destroy). */
class Credit3 {
  constructor(show, param, ev) {
    this.show = show; this.ev = ev; this.param = param;            // +0x90
    this.z = 0x42200000;                                            // +0x88 (bits)
    let shared = TEKST.get(show);
    if (!shared) { shared = show.remasterImage('credits/credits-tekst.jpg') ?? show.assets.image('c:\\todemo\\data\\credits\\credits-tekst.jpg'); TEKST.set(show, shared); }   // DAT_0045d9b0
    this.src = shared;
    // REMASTER: the 4x sheet (2048x1024) is cut into a 4x private image; S = 1 for the port.
    this.S = this.src.width / 512;
    // +0x84: a new IMAGE (vtable 0x43262c) sized 256×128 (0x40e0d0: w·h·4 bytes from SYSTEM's
    // allocator), then locked for writing (mode 2) and cleared to zero (0x41ab5b..0x41ab79).
    this.image = this.S === 1
      ? new Image(`credit3#${ev.slotKey}`, { width: 0x100, height: 0x80, bgra: new Uint8Array(0x100 * 0x80 * 4) })
      : new Image(`credit3#${ev.slotKey}`, { width: 0x100 * this.S, height: 0x80 * this.S, bgra: new Uint8Array(0x100 * 0x80 * 4 * this.S * this.S), id: `remaster:credit3#${ev.slotKey}` });
    this.texture = this.image;                                     // +0x80 DISPLAY [7]
    this.timer = new Timer(show);                                  // +0x10, at construction (WinMain's pass)
    this.layer = show.newLayer(this);
    addLayer(this, 'tail');                                        // 0x41aba2..0x41abe9
    this.verts = new Verts(4); this.idx = new Uint16Array(6);      // +0x14, +0x74
  }
  onMessage(msg, arg) {
    if (msg === MSG.DRAW) { this.ctx = arg; this.frame(); this.layer.invalidate(); return; }   // 0x41ac90
    if (msg === MSG.DESTROY) this.layer.remove();                                               // 0x41ac20
  }
  /** 0x41bbc0 (src, dst, k64, rect): dst [0](256,128) (same size: nothing), the rect copied into the
   *  centre of dst (0x41bc40, plain dword copy), then the smear 0x41c0c0 over dst. */
  blit(r, k) {
    if (this.S !== 1) return this.blitRemaster(r, k);
    const s = this.src.bgra, d = this.image.bgra, srcPitch = this.src.width * 4;
    const w = r[2] - r[0], h = r[3] - r[1];
    let dOff = (((0x80 - h) >> 1) << 10) + (((0x100 - w) << 1) & ~3);
    let sOff = r[1] * srcPitch + r[0] * 4;
    for (let y = 0; y < h; y++, sOff += srcPitch, dOff += 0x400) d.set(s.subarray(sOff, sOff + w * 4), dOff);
    smear(d, this.image.width, this.image.height, (k & 0xffff) >>> 1);   // psrlw $1 of each 16-bit lane of k·0x0001000100010001
    // The display re-uploads a dynamic IMAGE at every SetTexture: its upload (0x415890) locks it with
    // mode 1, which bumps the version (0x40e13f), and 0x416070 compares against the version cached
    // at creation. The port's Image re-hashes when its version moves.
    this.image.touch();
  }
  /** REMASTER ONLY: blit() on the 4x sheet. The same rect (x S) into the same place of the S-times
   *  larger image; the smear's per-pixel decay (1 − k/128, k the shifted weight) taken to the S-th root
   *  so the streak keeps its length on screen, in floats (the MMX lanes' 8-bit steps would band at 4x). */
  blitRemaster(r, k) {
    const S = this.S, W = this.image.width, H = this.image.height, s = this.src.bgra, d = this.image.bgra, sp = this.src.width * 4;
    const w = (r[2] - r[0]) * S, h = (r[3] - r[1]) * S;
    const x0 = ((0x100 - (r[2] - r[0])) >> 1) * S, y0 = ((0x80 - (r[3] - r[1])) >> 1) * S;
    const kk0 = (k & 0xffff) >>> 1, a0 = 1 - Math.pow(Math.max(0, 1 - kk0 / 128), 1 / S);
    // the GPU does the paste and the smear when it can (backend-gl.js smearCard): the 4x smear on the
    // CPU cost 3-4 ms a frame through all of the credits; the CPU path below is the fallback (no
    // backend: the tooling's un-drawn replay steps; or no float render targets)
    const be = this.ctx?.dev?.backend;
    if (be?.smearCard && be.smearCard(this.image, this.src, r[0] * S, r[1] * S, w, Math.min(h, Math.floor(H / 3) * 3 - y0), x0, y0, a0)) return;
    for (let y = 0; y < h; y++) d.set(s.subarray((r[1] * S + y) * sp + r[0] * S * 4, (r[1] * S + y) * sp + (r[0] * S + w) * 4), ((y0 + y) * W + x0) * 4);
    // NOTE no early-out at k = 0: the smear is also the card's fade — with a weight near 0 the running
    // value never catches up and the rows are wiped to black (the original at k = 0 writes 0 everywhere).
    const kk = (k & 0xffff) >>> 1, a = 1 - Math.pow(Math.max(0, 1 - kk / 128), 1 / S);
    {
      // only the card's rows: every other row is zeros (cleared at construction, never blitted), and
      // the smear of a zero row is zeros; the original leaves h mod 3 rows unsmeared
      const rows = Math.floor(H / 3) * 3;
      for (let y = y0; y < Math.min(rows, y0 + h); y++) {
        const row = y * W * 4, end = row + W * 4;
        let b = 0, g = 0, r = 0, q = 0;                     // the four lanes in one pass each way
        for (let o = row; o < end; o += 4) {
          b += (d[o] - b) * a; g += (d[o + 1] - g) * a; r += (d[o + 2] - r) * a; q += (d[o + 3] - q) * a;
          d[o] = b + 0.5; d[o + 1] = g + 0.5; d[o + 2] = r + 0.5; d[o + 3] = q + 0.5;
        }
        b = g = r = q = 0;
        for (let o = end - 4; o >= row; o -= 4) {
          b += (d[o] - b) * a; g += (d[o + 1] - g) * a; r += (d[o + 2] - r) * a; q += (d[o + 3] - q) * a;
          d[o] = b + 0.5; d[o + 1] = g + 0.5; d[o + 2] = r + 0.5; d[o + 3] = q + 0.5;
        }
      }
    }
    this.image.dirtyRows = [y0, y0 + h];                     // the backend uploads only these rows
    this.image.touch();
  }
  /** 0x41acf0 */
  frame() {
    const P = this.param, dur = M.f32(P + 4);
    const t = this.timer.elapsed();
    const q = t / dur;                                     // fdivs 0x4(%edi)
    const fr = f32(q - ftol(q));                           // fsubr %st(1),%st; fstps 0x18(%esp)
    const a = ftol((Math.sin((fr + fr) * K.PI_D) * K.C3_GAIN + K.C3_BIAS) * K.B255);
    const grey = (((a << 8) + a) << 8) + a;
    if (!(t < dur || t === dur)) {                         // fcomps 0x4(%edi); test $0x41,%ah
      this.show.post(this, MSG.DESTROY, 0);                // 0x41ad75: MSGSYS [1] (post) to itself
      return;
    }
    const k = M.i32(P), R = RECTS + k * 16;
    const r = [ftol(M.f32(R)), ftol(M.f32(R + 4)), ftol(M.f32(R + 8)), ftol(M.f32(R + 12))];
    // REMASTER: row 6 (SICK SJAAK) ends at x 344 in the rect table, cutting "modelling" to "modelli";
    // the word's last pixel in credits-tekst.jpg is x 358 (measured on the decoded sheet, rows 210..229).
    const fixSjaak = this.show.remaster && k === 6, oldW = r[2] - r[0];
    if (fixSjaak) r[2] = 361;
    const hx = (r[0] - r[2] + 0x100) >> 1, hy = (r[1] - r[3] + 0x80) >> 1;
    const u0 = f32(hx * K.INV256), v0 = f32(hy * K.INV128);
    const u1 = f32((r[2] - r[0]) * K.INV256 + u0), v1 = f32((r[3] - r[1]) * K.INV128 + v0);
    this.blit(r, ftol(Math.sin(fr * K.PI_D) * K.C3_BLUR));   // flds fr; fmull π; fsin; fmuls 150; __ftol
    let v = this.verts, z = this.z, X0 = M.u32(P + 8), Y0 = M.u32(P + 0xc), X1 = M.u32(P + 0x10), Y1 = M.u32(P + 0x14);
    if (fixSjaak) {   // widen the quad by the same ratio about its centre so the glyphs keep their shape
      const x0 = M.f32(P + 8), x1 = M.f32(P + 0x10), c = (x0 + x1) / 2, h = (x1 - x0) / 2 * (r[2] - r[0]) / oldW;
      X0 = fb(f32(c - h)); X1 = fb(f32(c + h));
    }
    v.bits(0, X0, Y0, z, grey, fb(u0), fb(v0));
    v.bits(1, X1, Y0, z, grey, fb(u1), fb(v0));
    v.bits(2, X1, Y1, z, grey, fb(u1), fb(v1));
    v.bits(3, X0, Y1, z, grey, fb(u0), fb(v1));
    this.idx.set([0, 1, 3, 1, 2, 3]);
    const c = this.ctx;
    c.setTexture(this.texture); c.matrices(null);
    c.setMode(2, 0); c.setMode(5, 1); c.setMode(1, 0); c.setMode(3, 1);
    c.drawIndexed(v.buf, this.idx, 2, 4);
  }
}

register('0x41a9d0', Credit4);
register('0x41a0f0', Credit1);
register('0x41a000', Credit5);
register('0x41aff0', Credit3);
