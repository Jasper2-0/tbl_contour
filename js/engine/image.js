// image.js — the IMAGE objects effects load (0x408e20(path)) and the textures the display makes of
// them (DISPLAY [7] / 0x415f20, cached per image and re-made when the image's version changes).
//
// identity: the texture as the oracle names it — FNV-1a 64 over the texel rows in the surface's byte
// order (BGRA, A8R8G8B8 little-endian), as work/oracle/ctwinmm/d3dtrace.c hashes them. Until an
// image has pixels (node recording before decoding), its identity is its path.

// 64-bit FNV-1a (basis 0xcbf29ce484222325, prime 0x100000001b3) in two 32-bit halves.
// EVIDENCE: contour.show [PROVEN]
export function fnv1a64(bytes) {
  let lo = 0x84222325 >>> 0, hi = 0xcbf29ce4 >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    lo = (lo ^ bytes[i]) >>> 0;
    // (hi:lo) * 0x00000100_000001b3
    const loLo = (lo & 0xffff) * 0x1b3, loHi = (lo >>> 16) * 0x1b3;
    const mid = (loLo >>> 16) + loHi;
    const newLo = ((mid & 0xffff) << 16 | (loLo & 0xffff)) >>> 0;
    const carry = Math.floor(mid / 0x10000);
    const newHi = (Math.imul(hi, 0x1b3) + carry + (lo << 8)) >>> 0;   // + lo * 2^40 → hi += lo << 8
    lo = newLo; hi = newHi;
  }
  return hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0');
}

export class Image {
  /** id (REMASTER ONLY): a fixed identity instead of the content hash — the remaster's 4x textures
   *  are megabytes, and hashing one per upload (credit3 re-uploads every frame) costs frames. */
  constructor(path, { width = 0, height = 0, bgra = null, id = null } = {}) {
    this.path = path; this.width = width; this.height = height; this.bgra = bgra; this.version = 0; this.id = id;
    this._hash = null; this._hashVersion = -1;
  }
  /** The texture made of this image: itself, with a hash for identity. */
  texture() { return this; }
  get hash() {
    if (this.id) return `${this.id}#${this.version}`;
    if (!this.bgra) return this.path;
    if (this._hashVersion !== this.version) { this._hash = fnv1a64(this.bgra); this._hashVersion = this.version; }
    return this._hash;
  }
  /** The image changed (an effect drew into it): the display re-makes its texture. */
  touch() { this.version++; }
}
