// display.js — contour.exe's display manager, display context and per-effect layer (ISM DISPLAY).
// Addresses are the original's; work/re/ENGINE.md has the reading.
// EVIDENCE: contour.show [PROVEN]
import { f32, ftol } from './crt.js';

// D3D6 render states and enums used here (d3dtypes.h, DirectX 6).
export const RS = { TEXTUREADDRESS: 3, WRAPU: 5, WRAPV: 6, ZENABLE: 7, ZWRITEENABLE: 0xe, TEXTUREMAG: 0x11, TEXTUREMIN: 0x12, SRCBLEND: 0x13, DESTBLEND: 0x14, CULLMODE: 0x16, ZFUNC: 0x17, ALPHABLENDENABLE: 0x1b };
export const TSS = { COLOROP: 1, COLORARG1: 2, COLORARG2: 3, ALPHAOP: 4, ALPHAARG1: 5, ALPHAARG2: 6 };

const SCREEN_W = 640, SCREEN_H = 480;

// The projection 0x4181f0(out, near, far, fovX, fovY): cot(fov/2) on the diagonal, Q = far/(far-near).
function projection(near, far, fovX, fovY) {
  const half = f32(0.5); // _DAT_00434320 (.rdata), read in the listing as the 0.5 the fovs are scaled by
  const cx = f32(Math.cos(fovX * half) / Math.sin(fovX * half));
  const cy = f32(Math.cos(fovY * half) / Math.sin(fovY * half));
  const q = f32(far / f32(far - near));
  const m = new Array(16).fill(0);
  m[0] = cx; m[5] = cy; m[10] = q; m[11] = 1; m[14] = f32(-f32(q * near));
  return m;
}
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const fromBits = (u) => new Float32Array(new Uint32Array([u]).buffer)[0];
// The call 0x4180fb..: near 0x3e4ccccd, far 0x457a0000, fov 0x3f9c6149 for both axes — taken as BITS
// (writing the decimal 1.2217 gives a different float and a 1-ULP-wrong matrix: plan-vs-oracle, flash).
const PROJ = projection(fromBits(0x3e4ccccd), fromBits(0x457a0000), fromBits(0x3f9c6149), fromBits(0x3f9c6149));

/** The display context (ctor 0x417ca0, vtable 0x434324): one per frame, owns BeginScene..Flip. */
export class Context {
  constructor(dev) {
    this.dev = dev;
    this.z = f32(0.99);                       // +0x3c = 0x3f7d70a4
    this.dst = [0, 0, 1, 1]; this.src = [0, 0, 1, 1];   // +0x40.., +0x50..
    dev.BeginScene();
    dev.SetRenderState(RS.ZENABLE, 1);
    dev.SetRenderState(RS.ZFUNC, 4);          // LESSEQUAL
    dev.SetRenderState(RS.CULLMODE, 1);       // NONE
    dev.SetRenderState(RS.TEXTUREMIN, 2);     // LINEAR
    dev.SetRenderState(RS.TEXTUREMAG, 2);
    this._layout();
  }
  /** slot 0 (0x418280) */
  setMode(kind, v) {
    const d = this.dev;
    if (kind === 1) { if (v === 0) d.SetRenderState(RS.CULLMODE, 1); else if (v === 1) d.SetRenderState(RS.CULLMODE, 2); else if (v === 2) d.SetRenderState(RS.CULLMODE, 3); return; }
    if (kind === 2) { d.SetRenderState(RS.WRAPU, v & 1 ? 1 : 0); d.SetRenderState(RS.WRAPV, v & 2 ? 1 : 0); return; }
    if (kind === 3) { d.SetRenderState(RS.TEXTUREADDRESS, v === 1 ? 3 : 1); return; }
    if (kind !== 5) return;
    if (v === 0) { d.SetRenderState(RS.ALPHABLENDENABLE, 0); d.SetRenderState(RS.ZWRITEENABLE, 1); }
    else if (v === 1) { d.SetRenderState(RS.SRCBLEND, 2); d.SetRenderState(RS.DESTBLEND, 2); d.SetRenderState(RS.ALPHABLENDENABLE, 1); d.SetRenderState(RS.ZWRITEENABLE, 0); }
    if (v & 2) { d.SetRenderState(RS.SRCBLEND, 5); d.SetRenderState(RS.DESTBLEND, 6); d.SetRenderState(RS.ALPHABLENDENABLE, 1); d.SetRenderState(RS.ZWRITEENABLE, 0); }
    if (v & 4) {
      d.SetRenderState(RS.ALPHABLENDENABLE, 1); d.SetRenderState(RS.SRCBLEND, 5); d.SetRenderState(RS.DESTBLEND, 6);
      d.SetTextureStageState(0, TSS.COLORARG1, 2); d.SetTextureStageState(0, TSS.COLORARG2, 0); d.SetTextureStageState(0, TSS.COLOROP, 4);
      d.SetTextureStageState(0, TSS.ALPHAARG1, 2); d.SetTextureStageState(0, TSS.ALPHAARG2, 0); d.SetTextureStageState(0, TSS.ALPHAOP, 4);
      d.SetTextureStageState(1, TSS.COLOROP, 1); d.SetTextureStageState(1, TSS.ALPHAOP, 1);
      d.SetRenderState(RS.ZWRITEENABLE, 0);
    }
  }
  /** slot 1 (0x418040): an Image's texture, or null. */
  setTexture(img) { this.dev.SetTexture(0, img ? img.texture() : null); }
  /** slot 2 (0x4180a0): projection, view = view16 (a 16-float D3D matrix) or identity, world = identity. */
  matrices(view16) {
    this.dev.SetTransform(3, PROJ);
    this.dev.SetTransform(2, view16 ? Array.from(view16, f32) : IDENTITY);
    this.dev.SetTransform(1, IDENTITY);
  }
  /** slot 3 (0x418030): the z the 2D draws write. */
  setZ(v) { this.z = f32(v); }
  /** slot 6 (0x418550): one 3D triangle, three 6-dword XYZ|DIFFUSE|TEX1 vertices. */
  tri3d(a, b, c) { const buf = new ArrayBuffer(72); const u = new Uint32Array(buf); u.set(a, 0); u.set(b, 6); u.set(c, 12); this.dev.DrawPrimitive(4, 0x142, buf, 3, 0x18); }
  /** slot 8 (0x418510): DrawIndexedPrimitive(TRIANGLELIST, 0x142, verts, nverts, idx, nfaces*3, 0x18). */
  drawIndexed(verts, idx, nfaces, nverts) { this.dev.DrawIndexedPrimitive(4, 0x142, verts, nverts, idx, nfaces * 3, 0x18); }
  // slot 4 (0x417da0, a quad with fixed UVs): ported with the first effect that calls it.
  /** slot 5 (0x417ef0): a screen quad. rect, uv: [x, y, w, h] (float32, the layer's unit space and
   *  texture space); color: D3DCOLOR; tex: an Image or null. Corners (listing): x0 = rect.x·sx + ox − 1,
   *  y0 = sy·rect.y + oy − 1, x1 = (rect.w + rect.x)·sx + ox, y1 = (rect.h + rect.y)·sy + oy (the −1 is on
   *  the near corner only); z = +0x3c, rhw 1; u0 = uv.x, u1 = uv.w + uv.x, likewise v. Vertex order
   *  (x0,y0) (x1,y0) (x1,y1) (x0,y1). Then SetTexture, SetMode(1,0), SetMode(2,0) and
   *  DrawPrimitive(TRIANGLEFAN, 0x144, 4 vertices, 0x18). (First caller: nixfx/zoomer.) */
  quad(rect, color, tex, uv) {
    const one = 1;   // 0x434348
    const x0 = f32(rect[0] * this.sx + this.ox - one), y0 = f32(this.sy * rect[1] + this.oy - one);
    const x1 = f32((rect[2] + rect[0]) * this.sx + this.ox), y1 = f32((rect[3] + rect[1]) * this.sy + this.oy);
    const u1 = f32(uv[2] + uv[0]), v1 = f32(uv[3] + uv[1]);
    const buf = new ArrayBuffer(4 * 28), f = new Float32Array(buf), u = new Uint32Array(buf);
    const put = (i, x, y, tu, tv) => { const o = i * 7; f[o] = x; f[o + 1] = y; f[o + 2] = this.z; f[o + 3] = 1; u[o + 4] = color >>> 0; f[o + 5] = tu; f[o + 6] = tv; };
    put(0, x0, y0, uv[0], uv[1]); put(1, x1, y0, u1, uv[1]); put(2, x1, y1, u1, v1); put(3, x0, y1, uv[0], v1);
    this.setTexture(tex);
    this.setMode(1, 0); this.setMode(2, 0);
    this.dev.DrawPrimitive(6, 0x144, buf, 4, 0x18);
  }
  /** slot 7 (0x4185b0): a screen triangle. a, b, c: {x, y, color, u, v} in the layer's unit space (the
   *  caller's 6-dword vertex: x +0, y +4, color +0xc, u +0x10, v +0x14; +8 is not read). Each corner:
   *  x·sx + ox, y·sy + oy, z = +0x3c, rhw 1. DrawPrimitive(TRIANGLELIST, 0x144, 3 vertices, 0x18).
   *  (First caller: nixfx/zoomer.) */
  tri2d(a, b, c) {
    const buf = new ArrayBuffer(3 * 28), f = new Float32Array(buf), u = new Uint32Array(buf);
    [a, b, c].forEach((p, i) => { const o = i * 7; f[o] = f32(p.x * this.sx + this.ox); f[o + 1] = f32(p.y * this.sy + this.oy); f[o + 2] = this.z; f[o + 3] = 1; u[o + 4] = p.color >>> 0; f[o + 5] = p.u; f[o + 6] = p.v; });
    // p.uvUnwritten: the caller never stored u/v (heap contents reach Direct3D; d3d6.js records ????????).
    if (a.uvUnwritten || b.uvUnwritten || c.uvUnwritten) buf.unwritten = new Set([a, b, c].flatMap((p, i) => (p.uvUnwritten ? [i * 7 + 5, i * 7 + 6] : [])));
    this.dev.DrawPrimitive(4, 0x144, buf, 3, 0x18);
  }

  /** 0x417c70 / 0x417c40: the layer's rects; each recomputes the viewport (0x417a80). */
  setSrcRect(r) { this.src = r.slice(); this._layout(); this._viewport(); }
  setDstRect(r) { this.dst = r.slice(); this._layout(); this._viewport(); }
  _layout() {
    // +0x14/+0x18 scale, +0x1c/+0x20 offset (0x417a80's first lines): screen size times the dest rect.
    this.sx = f32(SCREEN_W * this.dst[2]); this.sy = f32(SCREEN_H * this.dst[3]);
    this.ox = f32(this.dst[0] * SCREEN_W); this.oy = f32(this.dst[1] * SCREEN_H);
  }
  _viewport() {
    // 0x417a80 (listing 0x417ad7..0x417c26; first ported for nixfx/contlogo, whose layer rect moves).
    // +0x24/+0x28 = 640.0/480.0, +0x2c/+0x30 = 0 (the ctor 0x417ca0 zeroes them), dst +0x40.., src
    // +0x50... Arithmetic in JS doubles, f32 at each fstps: this matches the oracle bit for bit on 124
    // moving-rect frames (nixfx/contlogo, run contlogo-dense); which x87 precision mode (53 or 64 bit)
    // the render thread runs in is NOT established by that.
    const W = SCREEN_W, H = SCREEN_H, half = 0.5;          // 0x434320
    const [dx, dy, dw, dh] = this.dst, [sx, sy, sw, sh] = this.src;
    const cx = dw * half + dx;                             // kept on the x87 stack, never stored
    const cy = f32(dh * half + dy);                        // fstps 0x10(%esp)
    const X = ftol((sx - 0) * W), Y = ftol((sy - 0) * H);  // (src − +0x2c/+0x30) · screen
    let Wd = ftol(W * sw), Hd = ftol(H * sh);
    const a = f32(cx - sx);
    const clipX = f32(-(a / (cx - dx)));                   // fdiv st0,st1; fchs
    const b = f32(cy - sy), d = f32(cy - dy);
    const clipY = f32(b / d);
    const clipW = f32((a - sw) / ((cx - dx) - dw) - clipX);   // fdivp (DE F9): st1 / st0
    const clipH = f32((b - sh) / (d - dh) + clipY);
    if ((Y + Hd) >>> 0 > H) Hd = ftol(H - Y);              // fildll of (Y+H, 0): unsigned
    if ((X + Wd) >>> 0 > W) Wd = ftol(W - X);
    this.dev.SetViewport2({ x: X, y: Y, w: Wd, h: Hd, clipX, clipY, clipW, clipH, minZ: -1, maxZ: 1 });
  }
  /** 0x4179e0: end of frame. The Clear2 is for the next frame. */
  present() {
    this.dev.SetTexture(0, null);
    this.dev.EndScene();
    this.dev.backend?.Flip?.();
    this.dev.Clear2([[0, 0, SCREEN_W, SCREEN_H]], 3, 0, 1.0, 0);
  }
}

/** A layer (the DISPLAY "INSTANCE" object, vtable 0x434300): one per effect that draws. */
export class Layer {
  constructor(manager, owner) { this.manager = manager; this.owner = owner; this.rect = [0, 0, 1, 1]; this.dstRect = [0, 0, 1, 1]; }
  /** [2] 0x417880: set the rect and add to the list (at the head if new). */
  add(rect) { this.rect = rect.slice(); this.manager.add(this); }
  /** [3] 0x4178c0 */ setDst(rect) { this.dstRect = rect.slice(); }
  /** [4] 0x4178f0: invalidate — every layer overlapping (0,0,1,1) redraws; all of them do. */
  invalidate() {}
  /** [5] 0x417800: to the head (drawn first). */ toHead() { this.manager.toHead(this); }
  /** [6] 0x417810: to the tail (drawn last, on top). */ toTail() { this.manager.toTail(this); }
  /** [1] 0x4177d0: destroy — remove from the list. */ remove() { this.manager.remove(this); }
}

/** The display manager: the layer list and the frame function 0x415d90. */
export class DisplayManager {
  constructor(dev) { this.dev = dev; this.layers = []; }   // layers[0] = the list head
  add(l) { if (!this.layers.includes(l)) this.layers.unshift(l); }
  remove(l) { const i = this.layers.indexOf(l); if (i >= 0) this.layers.splice(i, 1); }
  toHead(l) { const i = this.layers.indexOf(l); if (i > 0) { this.layers.splice(i, 1); this.layers.unshift(l); } }
  toTail(l) { const i = this.layers.indexOf(l); if (i >= 0 && i !== this.layers.length - 1) { this.layers.splice(i, 1); this.layers.push(l); } }
  /** 0x415d90: one frame. drawLayer(layer, ctx) delivers message 0x1001 to the layer's owner. */
  frame(drawLayer) {
    const ctx = new Context(this.dev);
    // The frame invalidates (0,0,1,1), so every layer is drawn, from the head; a layer removed or
    // added while drawing (by a message) changes the list the loop walks (the original's linked list
    // is followed through `next` after the draw) — iterate a snapshot of `next` links the same way.
    for (let i = 0; i < this.layers.length; i++) {
      const l = this.layers[i];
      this.dev.mark?.(`LAYER ${l.owner.ev ? `${l.owner.ev.cls}/${l.owner.ev.name} ${l.owner.ev.slotKey}` : '?'}`);
      ctx.setMode(1, 0); ctx.setMode(5, 0); ctx.setTexture(null);
      ctx.setSrcRect(l.rect); ctx.setDstRect(l.dstRect);
      ctx.setMode(3, 0); ctx.setMode(2, 0); ctx.setZ(f32(0.999));   // 0x3f7fbe77
      drawLayer(l, ctx);
    }
    ctx.present();
  }
}
export { ftol };
