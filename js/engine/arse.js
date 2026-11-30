// arse.js — Tim's "ARSE" scene files (scenes/*.bin) as TimScene reads them (ctor 0x4193a0).
//
// What the original does with the bytes (listing 0x4193a0..0x419441 and 0x419450..0x41946d; the
// file is loaded whole into one buffer by nixfx/contlogo's ctor 0x418df0 and parsed in place):
//   +0x00 u32  magic, compared with the dword at 0x43f450 ('ARSE' = 0x45535241); no match → no scene
//   +0x04 u32  frames       — keys per object
//   +0x08 u32  rate         — keys per second (0x419480: fildll of (rate, 0), i.e. unsigned)
//   +0x0c u32  objects
//   +0x10 u32  points       — a second key track (see `points` below)
//   +0x14..+0x1f            — not read by any TimScene code in this exe
//   +0x20      objects × frames keys of 12 float32 (48 bytes), object-major: object i, key k at
//              +0x20 + (i·frames + k)·48   (TimScene +4 points here)
//   then per object (0x419450): u32 nverts, u32 nfaces, two u32 slots the reader overwrites with
//              pointers, one more u32; nverts × 32-byte vertices; nfaces × 6-byte faces (3 × u16).
//              The next object starts right after the faces (no alignment).
//   then       points × frames × 12 bytes (TimScene +0x40c), then frames × 48 bytes (TimScene +0x408).
//              These two are read only by 0x419780, which nothing in the exe calls (no call, no
//              pointer to it in any section — scan in work/re/effects/contlogo.md).
// A vertex (as 0x419600 copies it): x, y, z float32 at +0, +4, +8; u, v float32 at +0xc, +0x10;
// +0x14..+0x1f are not read by the draw.
// EVIDENCE: contour.show [PROVEN]
import { M } from './mem.js';

export class ArseScene {
  /** bytes: the FILEDAT file (Uint8Array). Throws where the original would read nothing. */
  constructor(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.bytes = bytes; this.dv = dv;
    if (dv.getUint32(0, true) !== M.u32(0x43f450)) throw new Error('arse: not an ARSE scene (magic at 0x43f450)');
    this.frames = dv.getUint32(4, true);
    this.rate = dv.getUint32(8, true);
    this.nobjects = dv.getUint32(0xc, true);
    this.npoints = dv.getUint32(0x10, true);
    this.keys = 0x20;                                  // TimScene +4
    let p = 0x20 + this.frames * this.nobjects * 48;   // 0x4193f3..0x4193fc: frames·objects·0x30
    this.objects = [];
    for (let i = 0; i < this.nobjects; i++) {          // TimScene +8 + 4i
      const nverts = dv.getUint32(p, true), nfaces = dv.getUint32(p + 4, true);
      const verts = p + 0x14, faces = verts + nverts * 32;
      this.objects.push({ at: p, nverts, nfaces, verts, faces });
      p = faces + nfaces * 6;
    }
    this.points = p;                                   // TimScene +0x40c
    this.camera = p + this.npoints * this.frames * 12; // TimScene +0x408
    if (this.camera > bytes.byteLength) throw new Error('arse: scene shorter than its header says');
  }
  /** float32 j of object i's key k (j = 0..11) */
  key(i, k, j) { return this.dv.getFloat32(this.keys + ((i * this.frames + k) * 12 + j) * 4, true); }
}
