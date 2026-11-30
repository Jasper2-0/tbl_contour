// d3d6.js — the IDirect3DDevice3 / IDirect3DViewport3 surface contour.exe calls, as a facade.
//
// Every call is (a) optionally RECORDED as a text line in exactly the format the oracle's tracer
// writes (work/oracle/ctwinmm/d3dtrace.c: floats as their IEEE-754 bits in hex), so a port frame and
// an oracle frame compare line by line (work/verify/plan-vs-oracle.mjs), and (b) forwarded to a
// BACKEND that draws (web/js/engine/backend-gl.js over minid3d7) or to none (node, recording only).
//
// Vertex blocks are what the original hands Direct3D: an ArrayBuffer of `stride`-byte vertices
// (FVF 0x142: x y z f32, diffuse u32, u v f32 = 24 bytes; 0x144: x y z rhw, diffuse, u v = 28).

const F = new Float32Array(1), U = new Uint32Array(F.buffer);
// EVIDENCE: contour.show [PROVEN]
export const bits = (x) => { F[0] = x; return U[0]; };
const h8 = (v) => (v >>> 0).toString(16).padStart(8, '0');
const hx = (v) => (v >>> 0).toString(16);

export function fvfSize(fvf) {
  let s = { 0x2: 12, 0x4: 16, 0x6: 16, 0x8: 20, 0xa: 24, 0xc: 28 }[fvf & 0xe] ?? 0;
  if (fvf & 0x10) s += 12; if (fvf & 0x20) s += 4; if (fvf & 0x40) s += 4; if (fvf & 0x80) s += 4;
  return s + ((fvf >> 8) & 0xf) * 8;
}

export class Device3 {
  constructor({ backend = null, record = false } = {}) {
    this.backend = backend;
    this.lines = record ? [] : null;
  }
  _l(s) { if (this.lines) this.lines.push(s); }
  /** A marker in the recording only ('#' lines: the comparer uses them to delimit layers). */
  mark(s) { if (this.lines) this.lines.push('# ' + s); }
  _mat(tag, m) { this._l(tag + ' ' + Array.from(m, (x) => h8(bits(x))).join(' ')); }

  BeginScene() { this._l('BEGIN'); this.backend?.BeginScene(); }
  EndScene() { this._l('END'); this.backend?.EndScene(); }
  SetRenderState(s, v) { this._l(`RS ${hx(s)} ${hx(v)}`); this.backend?.SetRenderState(s, v >>> 0); }
  SetTextureStageState(st, t, v) { this._l(`TSS ${st} ${hx(t)} ${hx(v)}`); this.backend?.SetTextureStageState(st, t, v >>> 0); }
  /** m: 16 numbers, D3D row-major (_11.._44); they are what the original stores, as float32. */
  SetTransform(t, m) { this._mat(`XF ${hx(t)}`, m); this.backend?.SetTransform(t, Float32Array.from(m)); }
  /** tex: a Texture (engine/texture.js) or null. Recorded by its identity (content hash). */
  SetTexture(stage, tex) {
    if (this.lines) this._l(tex ? `TEX ${stage} ${tex.hash}` : `TEX ${stage} null`);
    this.backend?.SetTexture(stage, tex);
  }
  _verts(fvf, buf, n) {
    if (!this.lines) return;
    const w = fvfSize(fvf) >> 2; const u = new Uint32Array(buf instanceof ArrayBuffer ? buf : buf.buffer, buf.byteOffset ?? 0, n * w);
    // `unwritten` (a Set of dword indices, attached to the buffer by the effect): fields the original
    // never stores — they reach Direct3D as whatever the heap held. Recorded as ????????, which the
    // comparer accepts against any value. Used only where the field cannot affect the picture.
    const un = buf.unwritten;
    for (let i = 0; i < n; i++) { let s = 'V'; for (let k = 0; k < w; k++) s += ' ' + (un?.has(i * w + k) ? '????????' : h8(u[i * w + k])); this._l(s); }
  }
  DrawPrimitive(pt, fvf, verts, n, flags) {
    this._l(`DP ${hx(pt)} ${hx(fvf)} ${n} ${hx(flags)}`); this._verts(fvf, verts, n);
    this.backend?.DrawPrimitive(pt, fvf, verts, n, flags);
  }
  /** idx: Uint16Array (D3D6 indices are WORD). */
  DrawIndexedPrimitive(pt, fvf, verts, nv, idx, ni, flags) {
    this._l(`DIP ${hx(pt)} ${hx(fvf)} ${nv} ${ni} ${hx(flags)}`); this._verts(fvf, verts, nv);
    // d3dtrace.c h_DIP: an 'I' line is flushed once it passes 4000 characters (k > 4000), so long
    // index lists span several lines — record them the same way.
    if (this.lines) { let s = 'I'; for (let i = 0; i < ni; i++) { s += ' ' + idx[i]; if (s.length > 4000 || i === ni - 1) { this._l(s); s = 'I'; } } }
    this.backend?.DrawIndexedPrimitive(pt, fvf, verts, nv, idx, ni, flags);
  }
  // ---- IDirect3DViewport3 ----
  /** vp: {x, y, w, h, clipX, clipY, clipW, clipH, minZ, maxZ} (ints, then floats). */
  SetViewport2(vp) {
    this._l('VP2 ' + [vp.x, vp.y, vp.w, vp.h].map(h8).join(' ') + ' ' + [vp.clipX, vp.clipY, vp.clipW, vp.clipH, vp.minZ, vp.maxZ].map((x) => h8(bits(x))).join(' '));
    this.backend?.SetViewport2(vp);
  }
  Clear2(rects, flags, color, z, stencil) {
    this._l(`CLR2 ${rects.length} ${hx(flags)} ${h8(color)} ${h8(bits(z))} ${hx(stencil)}`);
    if (rects.length) this._l('RECTS ' + rects.flat().map(h8).join(' '));
    this.backend?.Clear2(rects, flags, color, z, stencil);
  }
}
