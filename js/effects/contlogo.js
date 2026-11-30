// contlogo.js — Nix's "contlogo" (class "nixfx", ctor 0x419330 → 0x418df0) and Tim's scene replayer
// TimScene (0x4193a0 parse, 0x419480 frame, 0x419600 object) that it drives: the "dildo" mesh spinning
// in a layer that flies in from the right and grows to full screen, under the CONTOUR logo overlay,
// which flashes white and fades out after message 0xa001.
// Transliterated from the listing of contour.exe; work/re/effects/contlogo.md has the reading.
// EVIDENCE: contour.show [PROVEN]
import { M } from '../engine/mem.js';
import { f32, ftol } from '../engine/crt.js';
import { MSG, Timer, register } from '../engine/show.js';
import { Image } from '../engine/image.js';
import { ArseScene } from '../engine/arse.js';
import { mappingFor } from '../engine/uvmap.js';

// .rdata constants, by address.
const K = {
  ZERO: M.f32(0x434378),
  ONE: M.f32(0x434348),
  FADE_RATE: M.f32(0x434374),     // 128: fade steps per second after 0xa001
  FADE_END: M.f32(0x4343d0),      // 3.7: seconds after 0xa001 at which the effect destroys itself
  FLY_END: M.f32(0x4343ac),       // 4.0: seconds after start at which the layer is full screen
  FLY_X: M.f32(0x4343c4), FLY_X0: M.f32(0x434348),   // rect[0] = t·(−0.25) + 1
  FLY_Y: M.f32(0x4343cc), FLY_Y0: M.f32(0x4343c8),   // rect[1] = t·(−0.0925) + 0.37
  FLY_S: M.f32(0x4343c0), FLY_S0: M.f32(0x4343a8),   // rect[2] = rect[3] = t·0.1875 + 0.25
  FMOD_ONE: M.f64(0x4343a0),      // double 1.0: the key fraction is fmod(t·rate, 1.0)
};
const fromBits = (b) => new Float32Array(new Uint32Array([b]).buffer)[0];
// Immediates pushed as float bits in the listing.
const START_RECT = [fromBits(0x3ebd70a4), fromBits(0x3f800000), fromBits(0x3e800000), fromBits(0x3e800000)]; // 0x419054..0x41906c
const RECT = [0, 0, fromBits(0x3f800000), fromBits(0x3f800000)];     // 0x4190a8..0x4190c0 (0xc(%esp)..)
const UVRECT = [0, 0, fromBits(0x3f800000), fromBits(0x3f400000)];   // 0x4190c8..0x4190e0 (0x1c(%esp)..)
const Z_OVERLAY = fromBits(0x3c23d70a);                              // 0.01 (0x419133, 0x4191d2)

// 0x408e80 (colour + alpha JPEG → one IMAGE) lives in engine/assets.js (Assets.imageWithAlpha):
// bally's credits use it too.

/** TimScene (0x4193a0): the scene and its per-frame replay. */
class TimScene {
  /** remap: REMASTER ONLY — {name} of the scene file, for engine/uvmap.js's per-pixel mappings. */
  constructor(bytes, remap = null) { this.s = new ArseScene(bytes); this.remap = remap; }
  /** 0x419480(ctx, t, color): every object at key time t·rate, linearly between two keys. */
  draw(ctx, t, color) {
    const s = this.s;
    const tr = f32(s.rate * t);                     // fildll (rate, 0); fmuls t; fstps
    const k = (ftol(tr) >>> 0) % (s.frames - 1);    // __ftol, then unsigned div by frames − 1
    const frac = f32(tr % K.FMOD_ONE);              // _CIfmod (0x422f1a): fprem, exact
    for (let i = 0; i < s.nobjects; i++) {
      const m = new Array(12);
      for (let j = 0; j < 12; j++) { const a = s.key(i, k, j), b = s.key(i, k + 1, j); m[j] = f32((b - a) * frac + a); }
      this.drawObject(ctx, s.objects[i], m, color, i);
    }
  }
  /** 0x419600(ctx, object, m[12], color): the 3x4 key as the view matrix, then the mesh. */
  drawObject(ctx, o, m, color, i = 0) {
    // the matrix object at -0x44(%ebp): vtable 0x4343d4, then rows (m0 m1 m2 0)(m3 m4 m5 0)(m6 m7 m8 0)(m9 m10 m11 1)
    ctx.matrices([m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, m[9], m[10], m[11], fromBits(0x3f800000)]);
    const dv = this.s.dv;
    const buf = new ArrayBuffer(o.nverts * 24), u = new Uint32Array(buf);   // alloca, every dword written
    for (let i = 0; i < o.nverts; i++) {
      const src = o.verts + i * 32, d = i * 6;
      u[d] = dv.getUint32(src, true); u[d + 1] = dv.getUint32(src + 4, true); u[d + 2] = dv.getUint32(src + 8, true);
      u[d + 3] = color >>> 0;
      // +0xc/+0x10 (the record's 4th and 5th floats). The 32-byte ARSE vertex is position 0..0xb, normal
      // 0xc..0x17, uv 0x18..0x1f in Jace's reader (0x420dc0); whether that layout holds for dildo.bin is
      // not established. (A remaster attempt to use 0x18/0x1c here was rejected by eye, 2026-11-30.)
      u[d + 4] = dv.getUint32(src + 0xc, true); u[d + 5] = dv.getUint32(src + 0x10, true);
    }
    const idx = new Uint16Array(o.nfaces * 3);
    for (let i = 0; i < o.nfaces * 3; i++) idx[i] = dv.getUint16(o.faces + i * 2, true);
    if (this.remap) { const mp = mappingFor(this.remap.name, i, o, this.s.dv); if (mp) ctx.dev.backend?.mapNext?.(mp); }   // REMASTER
    ctx.drawIndexed(buf, idx, o.nfaces, o.nverts);
  }
}

class ContLogo {
  /** 0x418df0 (param: the scene's path, 0x439784 = "c:\todemo\data\scenes\dildo.bin", handed to the
   *  FILEDAT open 0x401070 at 0x418e89). */
  constructor(show, param, ev) {
    this.show = show; this.param = param; this.ev = ev;
    this.layer = show.newLayer(this);                          // +0xc (DISPLAY)
    this.fadeStart = 0;                                        // +0x1c (0x418e83), set by 0xa001
    this.scene = new TimScene(show.assets.bytes(M.cstr(param)), show.remaster ? { name: 'scenes/' + M.cstr(param).split('\\').pop() } : null);   // +0x18 buffer, +0x14 TimScene
    this.mesh = show.assets.image(M.cstr(0x43f42c));           // +0x30 / +0x2c: textures\dildo.jpg
    this.overlay = show.assets.imageWithAlpha(M.cstr(0x43f3cc), M.cstr(0x43f3fc));   // +0x28 / +0x24
    this.timer = null;                                         // +0x10
  }
  /** The message handler 0x419010 (via 0x418f50). */
  onMessage(msg, arg) {
    if (msg === MSG.START) {
      this.timer = new Timer(this.show);
      this.layer.add(START_RECT);                              // DISPLAY [0] register, [2] rect
      this.layer.setDst(START_RECT);                           // [3]
      this.layer.toTail();                                     // [6]: drawn last
      return;
    }
    if (msg === MSG.DRAW) { this.draw(arg); return; }
    if (msg === MSG.DESTROY) { this.layer.remove(); return; }  // 0x418f70: ... DISPLAY [1]
    if (msg === 0xa001) { this.fadeStart = f32(this.timer.elapsed()); }
  }
  /** 0x4190a4..0x4192f4 */
  draw(ctx) {
    const t = f32(this.timer.elapsed());                       // 0x4190e8: fstps 0x30(%esp)
    if (this.fadeStart === K.ZERO) {
      ctx.setTexture(this.mesh); ctx.setMode(1, 1);
      this.scene.draw(ctx, t, 0xffffffff);
      ctx.setMode(5, 4); ctx.setZ(Z_OVERLAY);
      ctx.quad(RECT, 0xffffffff, this.overlay, UVRECT);
    } else {
      let f = ftol((t - this.fadeStart) * K.FADE_RATE);        // fsubs, fmuls, __ftol
      if (f > 0xff) f = 0xff;
      const g = 0xff - f;
      ctx.setTexture(this.mesh); ctx.setMode(1, 1);
      this.scene.draw(ctx, t, (((-1 - f) << 24) | (g << 16) | (g << 8) | g) >>> 0);
      ctx.setMode(5, 4); ctx.setZ(Z_OVERLAY);
      ctx.quad(RECT, ((g << 24) | (g << 16) | (g << 8) | g) >>> 0, this.overlay, UVRECT);
      ctx.setMode(5, 1);
      ctx.quad(RECT, ((((f << 8) | f) << 8 | f) << 8 | f) >>> 0, this.overlay, UVRECT);
      if (t - this.fadeStart > K.FADE_END) this.show.post(this, MSG.DESTROY, 0);   // MSGSYS +4
    }
    let r;
    if (t < K.FLY_END) {
      const s = f32(t * K.FLY_S + K.FLY_S0);
      r = [f32(t * K.FLY_X + K.FLY_X0), f32(t * K.FLY_Y + K.FLY_Y0), s, s];
    } else r = [0, 0, fromBits(0x3f800000), fromBits(0x3f800000)];
    this.layer.add(r);                                         // DISPLAY [2]
    this.layer.setDst(r);                                      // DISPLAY [3]
  }
}

register('0x419330', ContLogo);
export { ContLogo, TimScene };
