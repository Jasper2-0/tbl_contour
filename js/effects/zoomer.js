// zoomer.js — Nix's "zoomer" (class "nixfx", ctor 0x418d90): the closing infinite zoom over Saffron's
// ten nested plates, then the "shun" painting and the logo fading up over it.
// Transliterated from the listing of contour.exe (0x4186b0 ctor body, 0x418860 free, 0x4188d0 plate,
// 0x418a80 message handler). work/re/effects/zoomer.md has the reading; ENGINE.md the engine.
// EVIDENCE: contour.show [PROVEN]
import { M } from '../engine/mem.js';
import { f32, ftol } from '../engine/crt.js';
import { MSG, Timer, register } from '../engine/show.js';

// .rdata constants, by address (float32 unless marked double).
const K = {
  HALF: M.f32(0x434320),          // 0.5: the plate's centre in unit space
  ONE: M.f32(0x434348),
  ZERO: M.f32(0x434378),
  QUARTER_TURN: M.f32(0x434370),  // pi/2 as float32: the first corner's angle offset
  CORNER1: M.f64(0x434360),       // double, pi/2 (the float's value widened)
  CORNER2: M.f64(0x434358),       // double, pi
  CORNER3: M.f64(0x434350),       // double, 3pi/2
  ASPECT: M.f64(0x434368),        // double, 1.333: y is stretched by it (4:3 screen)
  POW_BASE: M.f64(0x4343b8),      // double, 2.0
  RATE: M.f32(0x4343b4),          // 0.4: zoom exponent per second (one octave per 2.5 s)
  SCALE0: M.f32(0x4343b0),        // 1/6: the zoom at t = 0
  WRAP_AT: M.f32(0x4343ac),       // 4.0: a plate is replaced by the next once the zoom reaches 4
  WRAP_MUL: M.f32(0x4343a8),      // 0.25: ... and the zoom divided by 4 (plates nest at 1/4 scale)
  SHUN_DELAY: M.f64(0x4343a0),    // double, 1.0 s after the last frame on plate 7
  SPIN_A: M.f32(0x43439c),        // 0.1
  SPIN_B: M.f32(0x434398),        // 1.4
  SPIN_C: M.f64(0x434390),        // double, 3.1415
  SIZE_THIS: M.f32(0x434388),     // 1.3: the current plate's half-diagonal per unit zoom
  SIZE_NEXT: M.f32(0x43437c),     // 0.325 = 1.3/4: the next plate, nested at 1/4
  FADE_END: M.f32(0x434384),      // 2.0: the next plate is opaque from zoom 2 on
  BYTE: M.f32(0x434380),          // 255
  FADE_RATE: M.f32(0x434374),     // 128: shun alpha per second
};
const fromBits = (b) => new Float32Array(new Uint32Array([b]).buffer)[0];
// Immediates pushed as float bits in the listing.
const Z_BACK = fromBits(0x3f666666);   // 0.9  (0x418b8f)
const Z_FRONT = fromBits(0x3f000000);  // 0.5  (0x418bd6)
const Z_SHUN = fromBits(0x3dcccccd);   // 0.1  (0x418cbf)
const Z_LOGO = fromBits(0x3d4ccccd);   // 0.05 (0x418d24)
const UV_LO = fromBits(0x3b000000);    // 1/512   (0x4188ed..)
const UV_HI = fromBits(0x3f804000);    // 1+1/512
// 0x418c7b..0x418cb3: the destination rect (0,0,1,1) and the texture rect (0,0,1,0.75) of both quads.
const RECT = [0, 0, fromBits(0x3f800000), fromBits(0x3f800000)];
const UVRECT = [0, 0, fromBits(0x3f800000), fromBits(0x3f400000)];

// 0x4186b0's loads, in order (+0x58 .. +0x84).
const PLATES = [0x43f3a8, 0x43f384, 0x43f360, 0x43f33c, 0x43f318, 0x43f2f4, 0x43f2d0, 0x43f2ac, 0x43f288, 0x43f264];
const SHUN = 0x43f23c, LOGO = 0x43f224;

class Zoomer {
  constructor(show, param, ev) {
    this.show = show; this.param = param; this.ev = ev;
    this.layer = show.newLayer(this);       // +0xc (DISPLAY)
    this.flag = false;                      // +0x20 (byte): plate 7 has been reached
    this.shunStart = 0;                     // +0x24
    this.time = 0;                          // +0x14
    this.zoom = 0;                          // +0x1c
    const img = (va) => show.assets.image(M.cstr(va));
    this.plates = PLATES.map(img);          // +0x58..+0x7c; textures +0x2c..+0x50
    this.shun = img(SHUN);                  // +0x80; texture +0x54
    this.logo = img(LOGO);                  // +0x84; texture +0x88 (null if the load failed)
  }

  /** 0x4188d0(ctx, tex, angle, size, alpha): one plate, a square of half-diagonal `size` (unit
   *  space, y scaled by 1.333) turned by `angle` about the screen centre, as two 2D triangles. */
  plate(c, tex, angle, size, alpha) {
    const a = angle + K.QUARTER_TURN;       // extended: never stored
    const col = ((alpha << 24) | 0xffffff) >>> 0;
    const corner = (t, u, v) => ({ x: f32(Math.sin(t) * size + K.HALF), y: f32(-(Math.cos(t) * size) * K.ASPECT + K.HALF), color: col, u, v });
    const v0 = corner(a, UV_LO, UV_LO);
    const v1 = corner(a + K.CORNER1, UV_HI, UV_LO);
    const v2 = corner(a + K.CORNER2, UV_HI, UV_HI);
    const v3 = corner(a + K.CORNER3, UV_LO, UV_HI);
    c.setMode(3, 1);
    c.setMode(5, alpha !== 0xff ? 6 : 0);
    c.setTexture(tex);
    c.matrices(null);
    c.setMode(1, 0);
    c.tri2d(v0, v1, v2);
    c.tri2d(v0, v2, v3);
  }

  /** 0x418a80 (via 0x418840, the "messagehandler" registered by the ctor). */
  onMessage(msg, arg) {
    if (msg === MSG.START) {
      this.layer.add(RECT);                  // DISPLAY [0] register, [2] rect (0,0,1,1)
      this.timer = new Timer(this.show);     // +0x10 TIMER
      return;
    }
    if (msg === MSG.DRAW) { this.draw(arg); return; }
    if (msg === MSG.DESTROY) { this.layer.remove(); }   // 0x418860 (frees images, DISPLAY [1])
  }

  draw(c) {
    const t = f32(this.timer.elapsed());     // 0x40e050 → fsts/fstps +0x14
    this.time = t;
    // zoom = 2^(t·0.4) / 6 (_CIpow 0x421d10), then folded into [1, 4) one plate at a time (at most 9)
    const raw = Math.pow(K.POW_BASE, t * K.RATE) * K.SCALE0;
    this.zoom = f32(raw);
    let n = 0;
    let cmp = raw;                           // fcomps compares the unrounded st(0) (fsts keeps it)
    while (!(cmp < K.WRAP_AT) && n < 9) { cmp = this.zoom * K.WRAP_MUL; this.zoom = f32(cmp); n++; }
    if (this.zoom > K.ONE && n === 7) { this.flag = true; this.shunStart = f32(t + K.SHUN_DELAY); }
    const angle = f32(((t * K.SPIN_A) * K.SPIN_B + K.CORNER1) * K.SPIN_C);
    if (this.show.remaster) { this.drawRemaster(c, t); this.layer.invalidate(); return; }
    c.setZ(Z_BACK);
    this.plate(c, this.plates[n], angle, f32(this.zoom * K.SIZE_THIS), 0xff);
    c.setZ(Z_FRONT);
    if (n + 1 < 10 && this.zoom > K.ONE) {
      const alpha = this.zoom < K.FADE_END ? ftol((this.zoom - K.ONE) * K.BYTE) : 0xff;
      this.plate(c, this.plates[n + 1], angle, f32(this.zoom * K.SIZE_NEXT), alpha);
    }
    if (this.flag && t - this.shunStart > K.ZERO) {
      c.setMode(5, 6);
      c.setZ(Z_SHUN);
      const a = ftol((t - this.shunStart) * K.FADE_RATE);
      c.quad(RECT, (((a > 0xff ? 0xff : a) << 24) | 0xffffff) >>> 0, this.shun, UVRECT);
      if (a > 0x800) {
        const b = a - 0x800 > 0xff ? 0xff : a - 0x800;
        c.setZ(Z_LOGO);
        c.quad(RECT, ((b << 24) | 0xffffff) >>> 0, this.logo, UVRECT);
      }
    }
    this.layer.invalidate();                 // DISPLAY [4](0)
  }
}

// ---------------------------------------------------------------------------------------------
// REMASTER ONLY (?remaster): the zoomer as coat / Solar's standalone recreation draws it
// (demoscene-archeology/contour), on the original's clock:
//  - several plates at once, the largest first as the backdrop and each 4x smaller plate on top with
//    a radial feather, so the centre is always drawn from the plate that holds it at full resolution
//    (the original draws two, the smaller one over the larger, with a linear alpha ramp);
//  - mipmapped trilinear textures at the native resolution;
//  - shun pinned to the last plate: the painting sits dead centre in image9a at full width, turned a
//    quarter turn, so it is drawn rigidly attached to plate 9 and the girl's face registers with the
//    plate's. The zoom and the spin keep the original's rates and are slowed together onto the one
//    pose where plate 9 holds shun exactly full frame and upright; the spin's rate is trimmed (by
//    4.1%, over the whole run) so its total lands there. ONLY THEN does shun fade in, over the
//    settled plates, at the original's own rate (128 alpha/s: 2 s; coat / Solar, 2026-12-02 — it
//    used to dissolve during the last 5 s of the deceleration, while still turning). shun then stays
//    drawn at that pose (not the original's quad: see below), and the logo fades up on the
//    original's own schedule.
const LOG4_6 = Math.log(6) / Math.log(4);
const RATE_U = 0.2;                          // plates per second: 2^(0.4 t) is 4^(0.2 t)
const SPIN = 0.1 * 1.4 * 3.1415;             // rad/s, the original's angle slope
const ANGLE0 = (Math.PI / 2) * 3.1415;       // the original's angle at t = 0
// plate 9's half-diagonal when shun (its full width = the plate's side) fills the 640-wide screen
const U_END = 9 + Math.log(Math.SQRT1_2 / 1.3) / Math.log(4);
const TAU_END = (U_END + LOG4_6) / RATE_U;   // the profile's "time" when it stops
/** THE ENDING'S SETTINGS (tuned with ?tune, web/js/tune.js; the page may replace them live through
 *  show.remaster.zoomerEnd):
 *   glide     seconds of deceleration (cubic ease-out) onto the final pose
 *   offset    when shun's transition starts, in seconds from the moment the rotation stops
 *             (negative: while still turning — shun is pinned to plate 9, so it turns with it)
 *   duration  the transition's length in seconds (255/128: the original's shun fade, 128 alpha/s)
 *   type      linear | smooth | easein | easeout (opacity curves); luma (shun's bright areas
 *             first, dark last); radial (a soft circle grows from (cx, cy))
 *   softness  the edge width of luma / radial, as a fraction of the sweep
 *   cx, cy    radial's centre in the painting (0..1; the girl's face by default) */
// tuned by coat / Solar with ?tune (2026-12-02): a 2 s glide, and a radial reveal from the face that
// starts 2 s before the rotation stops and takes 1.95 s
export const ZOOMER_END = { glide: 2, offset: -2, duration: 1.95, type: 'radial', softness: 0.15, cx: 0.66, cy: 0.33 };
export const timing = (E) => { const T_GLIDE = TAU_END - E.glide / 3; return { T_GLIDE, T_END: T_GLIDE + E.glide }; };
const SHUN_TURN = Math.PI / 2;         // shun relative to plate 9 (screen y down)
const UPRIGHT = -3 * Math.PI / 4;            // plate angle whose texture is upright (corner a = angle + pi/2)
const wrapPi = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
const SPIN_END = ANGLE0 + SPIN * TAU_END + wrapPi(UPRIGHT - SHUN_TURN - (ANGLE0 + SPIN * TAU_END));
const SPIN_R = (SPIN_END - ANGLE0) / TAU_END;
const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const profile = (t, G, T_GLIDE) => (t <= T_GLIDE ? t : T_GLIDE + G * (1 - Math.pow(1 - Math.min(1, (t - T_GLIDE) / G), 3)) / 3);
const CURVES = { linear: (p) => p, smooth, easein: (p) => p * p, easeout: (p) => 1 - (1 - p) * (1 - p) };

Zoomer.prototype.drawRemaster = function (c, t) {
  const be = c.dev.backend;
  const E = this.show.remaster?.zoomerEnd ?? ZOOMER_END, { T_GLIDE, T_END } = timing(E);
  const tau = profile(t, E.glide, T_GLIDE), u = RATE_U * tau - LOG4_6, angle = ANGLE0 + SPIN_R * tau;
  // a square plate of half-diagonal `size` (x-units: 1 = screen width), as 0x4188d0 places its corners
  // a plate of half-diagonal `size` (x-units: 1 = screen width) at `ang`, its corners where 0x4188d0
  // puts them (corner k at ang + pi/2 + k·pi/2: texture top-left, top-right, bottom-right, bottom-left).
  // hw, hh: a centred sub-rect in the plate's own axes (shun's 4:3); v1: the texture's v extent.
  const pose = (size, ang, hw = 1, hh = 1, v1 = 1) => {
    const at = (a) => ({ x: (Math.sin(a) * size + 0.5) * 640, y: (-(Math.cos(a) * size) * (4 / 3) + 0.5) * 480 });
    const a = ang + Math.PI / 2;
    const tl = at(a), tr = at(a + Math.PI / 2), br = at(a + Math.PI), bl = at(a + 3 * Math.PI / 2);
    const lerp = (A, B, k) => ({ x: A.x + (B.x - A.x) * k, y: A.y + (B.y - A.y) * k });
    const P = (lx, ly) => lerp(lerp(tl, tr, lx), lerp(bl, br, lx), ly);
    const x0 = 0.5 - hw / 2, x1 = 0.5 + hw / 2, y0 = 0.5 - hh / 2, y1 = 0.5 + hh / 2;
    return [{ ...P(x0, y0), u: 0, v: 0 }, { ...P(x1, y0), u: 1, v: 0 }, { ...P(x0, y1), u: 0, v: v1 }, { ...P(x1, y1), u: 1, v: v1 }];
  };
  // the transition's progress; settled once the rotation has stopped AND the transition is done
  const p = Math.min(1, Math.max(0, (t - (T_END + E.offset)) / Math.max(1e-3, E.duration)));
  const settled = t >= T_END && p >= 1;
  const fx = E.type === 'luma' || E.type === 'radial'
    ? { mode: E.type === 'luma' ? 1 : 2, p, soft: E.softness, cx: E.cx, cy: E.cy } : null;
  const dissolve = fx ? (p > 0 ? 1 : 0) : (CURVES[E.type] ?? CURVES.linear)(p);
  if (be && !settled) {
    const K0 = Math.max(0, Math.min(9, Math.floor(u))), f = u - K0;
    for (let j = 0; j < 5 && K0 + j <= 9; j++) {
      const size = 1.3 * Math.pow(4, f - j);
      if (size < 0.002) break;
      const a = j === 4 ? smooth(f) : 1;
      be.remasterQuad(this.plates[K0 + j], pose(size, angle), a, j === 0 ? 2 : 0.85);
    }
    // shun on plate 9: full width of the plate, 4:3 (the texture's top 0.75 is the painting)
    if (dissolve > 0) be.remasterQuad(this.shun, pose(1.3 * Math.pow(4, u - 9), angle + SHUN_TURN, 1, 0.75, 0.75), dissolve, 2, fx);
  }
  if (settled) {
    // shun stays drawn the way it arrived, at the final pose (full screen, upright). Handing over to
    // the original's quad here made a one-frame jump: 0x417ef0 places its near corner at −1 px, so
    // that quad spans 641x481 of the 640x480 screen — a pixel off the pinned pose, 2-4 device px at
    // native resolution (measured: 1.38 levels of frame-to-frame change in one frame, ~0 around it).
    if (be) be.remasterQuad(this.shun, pose(1.3 * Math.pow(4, u - 9), angle + SHUN_TURN, 1, 0.75, 0.75), 1);
    else { c.setMode(5, 6); c.setZ(Z_SHUN); c.quad(RECT, 0xffffffff, this.shun, UVRECT); }
  }
  if (this.flag && t - this.shunStart > K.ZERO) {
    const a = ftol((t - this.shunStart) * K.FADE_RATE);
    if (a > 0x800 && settled) {
      const b = a - 0x800 > 0xff ? 0xff : a - 0x800;
      c.setMode(5, 6); c.setZ(Z_LOGO);
      c.quad(RECT, ((b << 24) | 0xffffff) >>> 0, this.logo, UVRECT);
    }
  }
};

register('0x418d90', Zoomer);
export { Zoomer };
