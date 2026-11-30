// letters.js — Scid's "Letters" (class "scid", ctor 0x41d3b0 → 0x41ce50, message handler 0x41d300):
// one line of text drawn from the font sheet letters/abc.jpg, each letter a 6x6-vertex grid.
// Transliterated from the listing of contour.exe (work/re/effects/letters.md has the reading).
//
// Facts used, by address (constants are read from the image through M, never retyped):
//   0x41ce50  ctor: index buffer (5x5 cells), 256 glyphs from the table 0x434508 (16 bytes per char
//             code: x0, y0, x1, y1 in sheet pixels), space width 0x3d499999 (immediate at 0x41d02e),
//             letters laid out centred, fade times from the parameter record, TIMER, display layer.
//   0x41ccf0  glyph: a 0x360-byte vertex block (36 x 24-byte XYZ|DIFFUSE|TEX1), colour 0xffffffff,
//             z 1.0, UVs spanning the glyph rect.
//   0x41d300  0x1001 draw: time, render modes, 0x41c970 (fade, colours, self-destroy), 0x41cda0.
//   0x41c970  the fade: alpha from fade-in / hold / fade-out; colour = alpha*0x10101 + 0xff000000.
//   0x41cda0  position/divisor interpolated over the effect's lifetime; per letter 0x41cb00 + 0x41ccc0.
//   0x41cb00  vertex positions: type 2 a z wave, otherwise a flat grid divided by the divisor.
//   0x41ccc0  SetTexture(sheet), DrawIndexedPrimitive(50 faces, 36 vertices).
//   0x41d250  destroy: layer removed.
// Precision: the listing keeps intermediates on the x87 stack; the oracle's values are reproduced
// with double intermediates and float32 at every FST/FSTP (letters.md "Precision").
// EVIDENCE: contour.show [PROVEN]
import { M } from '../engine/mem.js';
import { f32, ftol } from '../engine/crt.js';
import { MSG, Timer, register } from '../engine/show.js';

const K = {
  HALF: M.f32(0x434320), ONE: M.f32(0x434348), ZERO: M.f32(0x434378), C255: M.f32(0x434380),
  CELL: M.f32(0x4343b0),        // 1/6: the grid step of 0x41cb00
  WAVE_Z: M.f32(0x435508), WAVE_F: M.f32(0x43550c), DECAY: M.f32(0x435510),
  UV_STEP: M.f32(0x435514),     // 1/5: the UV step of 0x41ccf0
  SLOW: M.f32(0x435518),        // type 2's time scale (0x41cdb0)
  CENTRE: M.f32(0x43551c),      // -0.5: the layout's centring factor (0x41d0fc, 0x41d11b)
  WIDTH: M.f32(0x435520),       // glyph width factor (0x41d003)
};
const GLYPH_TABLE = 0x434508;   // 256 x {x0, y0, x1, y1} float32 (read from 0x41cf7a: ESI = 0x43450c = table + 4)
const fromBits = (u) => new Float32Array(new Uint32Array([u]).buffer)[0];
const SPACE_WIDTH = fromBits(0x3d499999);   // MOV dword [glyph[0x20] + 4], 0x3d499999 at 0x41d02e
const ABC_PATH = 0x439a74;                  // "c:\todemo\data\letters\abc.jpg" (WinMain 0x402cf3 → DAT_0044b118)

// 0x45da04: the effect-local time, a GLOBAL float shared by every Letters instance (each draw
// writes it first; 0x41cda0 scales it in place for type 2).
let T = 0;

// WinMain loads the sheet once into DAT_0044b118; every instance uses that one image.
const sheets = new WeakMap();
function sheet(show) {
  if (!sheets.has(show)) sheets.set(show, show.assets.image(M.cstr(ABC_PATH)));
  return sheets.get(show);
}

/** 0x41ccf0: a glyph (16 bytes: +0 vertex block, +4 width, +8 height, +0xc texture). */
class Glyph {
  constructor(tex, u0, v0, u1, v1) {
    this.buf = new ArrayBuffer(0x360);
    this.f = new Float32Array(this.buf); this.u = new Uint32Array(this.buf);
    for (let o = 0; o < 0x360 / 4; o += 6) { this.u[o + 3] = 0xffffffff; this.f[o + 2] = 1; }   // +0xc, +8
    this.tex = tex;
    const du = u1 - u0, dv = v1 - v0;          // kept on the x87 stack
    for (let i = 0; i < 6; i++) {
      const uu = i * du * K.UV_STEP + u0;      // FILD i; FMUL ST2; FMUL [0x435514]; FADD u0 (kept; FST per vertex)
      for (let j = 0; j < 6; j++) {
        const o = (i * 6 + j) * 6;
        this.f[o + 4] = uu;
        this.f[o + 5] = j * dv * K.UV_STEP + v0;
      }
    }
    this.width = 0; this.height = 0;
  }
}

/** The effect (0x584 bytes). Field offsets in comments. */
export class Letters {
  constructor(show, param, ev) {
    this.show = show; this.param = param; this.ev = ev;     // +0x30 param
    const img = sheet(show);                                // +0x38
    // index buffer +0x34 (0x12c bytes): per cell c: c, c+1, c+6, c+1, c+7, c+6, rows of 5 cells
    this.idx = new Uint16Array(150);
    for (let row = 0, n = 0; row < 0x1e; row += 6) for (let c = row; c < row + 5; c++) { this.idx.set([c, c + 1, c + 6, c + 1, c + 7, c + 6], n); n += 6; }
    // image [1] (0x41cf67) / [2] (0x41d03b) bracket reading its width/height ([esp+0x10], [esp+0x14])
    const w = img.width, h = img.height, wf = f32(w);
    const tex = img;                                        // +0x3c: DISPLAY [7] (the image's texture)
    this.glyphs = new Array(256);                           // +0x84
    for (let c = 0; c < 256; c++) {
      const r = GLYPH_TABLE + 16 * c;
      const x0 = M.f32(r), y0 = M.f32(r + 4), x1 = M.f32(r + 8), y1 = M.f32(r + 12);
      const g = new Glyph(tex, f32(x0 / wf), f32(y0 / h), f32(x1 / wf), f32(y1 / h));
      g.width = f32(((x1 - x0) / w) * K.WIDTH);
      g.height = f32(((y0 - y1) / h) * K.HALF);
      this.glyphs[c] = g;
    }
    this.glyphs[0x20].width = SPACE_WIDTH;
    // text (strcpy to +0x40, length byte +0x80) → letters +0x484 (0x34-byte objects, 0x41cad0)
    const text = M.cstr(M.u32(param));
    if (text.length > 63) throw new Error('Letters: text overflows +0x40');
    this.letters = [];
    let sum = 0;                                            // [esp+0x44], float32 per step
    for (const chr of text) {
      const ch = chr.charCodeAt(0);
      if (ch > 0x7f) throw new Error('Letters: MOVSX char index above 0x7f not ported');
      const g = this.glyphs[ch];
      this.letters.push({ g, ch, w: g.width, h: g.height, amp: K.ONE, xoff: 0, yoff: 0 });   // +0x24, +0x28, +0x2c
      sum = f32(sum + g.width);
    }
    let run = sum * K.CENTRE;                               // stays on the stack (FST, not FSTP)
    for (const L of this.letters) {
      L.xoff = f32(run);                                    // +0xc
      L.yoff = f32(L.h * K.CENTRE);                         // +0x10
      run = run + L.w;
    }
    this.alpha = 0xff;                                      // +0x14 (+0x18 = 0.1, +0x1c = 0: unread here)
    const type = M.i32(param + 4);
    if (type === 1 || type === 2 || type === 3) {
      this.fadeIn = M.f32(param + 0x24); this.hold = M.f32(param + 0x28); this.fadeOut = M.f32(param + 0x2c);   // +0x20..+0x28
    }
    this.total = f32(M.f32(param + 0x2c) + M.f32(param + 0x28) + M.f32(param + 0x24));                       // +0x2c
    this.timer = new Timer(show);                           // +0x10: TIMER (0x40dfc0 → 0x40e030 start = clock)
    this.layer = show.newLayer(this);                       // DISPLAY [0] register
    this.layer.add([0, 0, K.ONE, K.ONE]);                   // [2] rect (0,0,1,1)
    this.layer.toTail();                                    // [6]
  }

  /** 0x41c970: false → the effect posted its own destroy (and draws nothing). */
  fade() {
    const p = this.param, type = M.i32(p + 4);
    if (type === 1 || type === 2) {
      let x = null;
      if (T < this.fadeIn && this.fadeIn !== K.ZERO) x = (T * K.C255) / this.fadeIn;
      else {
        const st = this.hold + this.fadeIn;                 // FLD [+0x24]; FADD [+0x20] (kept)
        if (T < st && this.hold !== K.ZERO) this.alpha = 0xff;
        else if (!(T <= st) && this.fadeOut !== K.ZERO) x = (K.ONE - (T - this.hold - this.fadeIn) / this.fadeOut) * K.C255;   // FSUBR [0x434348]
      }
      if (x !== null) this.alpha = ftol(x);                 // 0x421880
    }
    if (!(T <= this.total)) { this.show.post(this, MSG.DESTROY, 0); return false; }   // MSGSYS [1], caller 0x41ca56
    if (this.alpha < 0) this.alpha = 0;
    if (this.alpha > 0xff) this.alpha = 0xff;
    const col = (Math.imul(this.alpha, 0x10101) + 0xff000000) >>> 0;
    for (const L of this.letters) for (let k = 0; k < 0x24; k++) L.g.u[k * 6 + 3] = col;
    return true;
  }

  /** 0x41cda0 */
  place(ctx) {
    const p = this.param;
    if (M.i32(p + 4) === 2) T = f32(T * K.SLOW);
    const k = T / this.total;
    const x = f32((M.f32(p + 0x18) - M.f32(p + 0xc)) * k + M.f32(p + 0xc));
    const y = f32((M.f32(p + 0x1c) - M.f32(p + 0x10)) * k + M.f32(p + 0x10));
    const s = f32((M.f32(p + 0x20) - M.f32(p + 0x14)) * k + M.f32(p + 0x14));
    for (const L of this.letters) {
      this.shape(L, x, y, s);                               // 0x41cb00
      ctx.setTexture(L.g.tex);                              // 0x41ccc0: slot 1, slot 8
      ctx.drawIndexed(L.g.buf, this.idx, 0x32, 0x24);
    }
  }

  /** 0x41cb00(param, x, y, s) on letter L. */
  shape(L, x, y, s) {
    const f = L.g.f;
    if (M.i32(this.param + 4) === 2) {
      for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
        const a = K.ONE - T * K.DECAY;                      // FST [+0x2c]; FCOMP 0
        L.amp = a < K.ZERO ? 0 : f32(a);
        const o = (i * 6 + j) * 6;
        f[o] = i * L.w * K.CELL + L.xoff + x;
        f[o + 1] = j * L.h * K.CELL + L.yoff + y;
        const c = Math.cos(j * (L.amp * K.HALF) * K.WAVE_F + T);   // FLD amp; FMUL 0.5; FMULP (j); FMUL; FADD T; FCOS
        const sn = Math.sin(i * L.amp * K.WAVE_F + T);             // FLD i; FMUL amp; FMUL; FADD T; FSIN
        f[o + 2] = c + sn * K.WAVE_Z + K.ONE;                      // FMUL [0x435508]; FADDP; FADD 1
      }
      return;
    }
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
      const o = (i * 6 + j) * 6;
      f[o] = (i * L.w * K.CELL + L.xoff) / s + x;
      f[o + 1] = (j * L.h * K.CELL + L.yoff) / s + y;
      f[o + 2] = 1;
      if (f[o + 4] < K.ZERO) f[o + 4] = 0;
      if (f[o + 5] < K.ZERO) f[o + 5] = 0;
      if (f[o + 4] > K.ONE) f[o + 4] = 1;
      if (f[o + 5] > K.ONE) f[o + 5] = 1;
    }
  }

  /** 0x41d300 */
  onMessage(msg, arg) {
    if (msg === MSG.DRAW) {
      const ctx = arg;
      T = f32(this.timer.elapsed());
      ctx.setMode(2, 0); ctx.setMode(1, 0); ctx.setMode(5, 1); ctx.setMode(3, 1);
      ctx.matrices(null);
      if (this.fade()) { this.place(ctx); this.layer.invalidate(); }
      return;
    }
    if (msg === MSG.DESTROY) this.layer.remove();             // 0x41d250
  }
}

register('0x41d3b0', Letters);
