// assets.js — FILEDAT files by the name the exe uses ("c:\todemo\data\...") and the images made of them.
//
// The files are the FILEDAT resource of contour.exe (work/tools/extract-filedat.mjs, manifest
// work/verify/filedat-manifest.json). Whoever runs the port hands them in: node reads
// work/unpacked/filedat/, the page fetches its packed copy. Images are decoded with engine/jpeg.js
// (bit-exact with libjpeg: gate jpeg-decoder) into the 32-bit A8R8G8B8 layout the original uploads
// (bytes B, G, R, A; alpha 255 for a single JPEG — OBSERVED in every uploaded single-JPEG texture).
// EVIDENCE: contour.show [PROVEN]
import { decodeJpeg } from './jpeg.js';
import { Image } from './image.js';

export const PREFIX = 'c:\\todemo\\data\\';
export const norm = (name) => name.toLowerCase().replace(/^c:\\todemo\\data\\/, '').replace(/\\/g, '/');

export class Assets {
  /** files: Map of FILEDAT-relative name ("credits/credbk-1-image.jpg") → Uint8Array */
  constructor(files) { this.files = new Map([...files].map(([k, v]) => [k.toLowerCase(), v])); this.images = new Map(); }
  bytes(name) {
    const b = this.files.get(norm(name));
    if (!b) throw new Error(`assets: no FILEDAT file ${name}`);
    return b;
  }
  /** 0x408e20(path): the JPEG as an Image (cached per path, like the effects' own loads are not —
   *  each load in the original makes a new IMAGE; identical bytes give the identical texture). */
  image(name) {
    const j = decodeJpeg(this.bytes(name));
    const n = j.width * j.height, bgra = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) { bgra[i * 4] = j.rgb[i * 3 + 2]; bgra[i * 4 + 1] = j.rgb[i * 3 + 1]; bgra[i * 4 + 2] = j.rgb[i * 3]; bgra[i * 4 + 3] = 255; }
    return new Image(name, { width: j.width, height: j.height, bgra });
  }
  /** 0x408e80(colour path, alpha path) → 0x408b50: two IJG decodes into one A8R8G8B8 IMAGE. Each colour
   *  scanline is read together with one alpha scanline; pixel = alpha[x] << 24 | R << 16 | G << 8 | B.
   *  The alpha decoder's memory source (0x409cc0, arguments at 0x408ccb..0x408cd9) is given the alpha
   *  BUFFER but the COLOUR file's SIZE (0xc(%ebp), where 0x14(%ebp) would be the alpha's), and its
   *  fill_input_buffer (0x409d30) returns FALSE: when the alpha stream is longer than the colour file,
   *  libjpeg suspends at the first iMCU row whose data is cut off, jpeg_read_scanlines returns 0 from
   *  then on, and the row buffer keeps the last row decoded. Ported for the case that can be decided
   *  from the file alone: a 1-component alpha restarted (DRI) once per MCU row, where iMCU row k is
   *  complete iff the marker that ends it (RSTn, or EOI) lies wholly inside the given size. */
  imageWithAlpha(colorPath, alphaPath) {
    const assets = this;
    const cb = assets.bytes(colorPath), ab = assets.bytes(alphaPath);
    const c = assets.jpeg(colorPath), a = assets.jpeg(alphaPath);
    if (a.components !== 1 || a.width !== c.width) throw new Error(`assets: alpha ${alphaPath} is not a 1-component image of the colour's width (not ported)`);
    const W = c.width, H = c.height;
    let rows = a.height;
    if (ab.length > cb.length) rows = Math.min(rows, 8 * completeIMcuRows(ab, cb.length, a.width));
    const bgra = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) {
      const ay = Math.min(y, rows - 1);    // stalled alpha: the buffer keeps its last row
      for (let x = 0; x < W; x++) {
        const i = y * W + x, o = i * 4;
        bgra[o] = c.rgb[i * 3 + 2]; bgra[o + 1] = c.rgb[i * 3 + 1]; bgra[o + 2] = c.rgb[i * 3]; bgra[o + 3] = a.gray[ay * W + x];
      }
    }
    return new Image(colorPath, { width: W, height: H, bgra });
  }

  /** The decoded JPEG itself (for effects that combine an alpha JPEG with a colour one). */
  jpeg(name) { return decodeJpeg(this.bytes(name)); }
}

/** How many iMCU rows (8 lines, 1-component 1x1) a suspending libjpeg completes from the first `size`
 *  bytes: row k needs the bytes up to and including the marker that ends it. */
function completeIMcuRows(b, size, width) {
  let p = 2, dri = 0, sos = -1;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) throw new Error('assets: alpha JPEG marker walk lost sync');
    const m = b[p + 1], len = (b[p + 2] << 8) | b[p + 3];
    if (m === 0xdd) dri = (b[p + 4] << 8) | b[p + 5];
    if (m === 0xda) { sos = p + 2 + len; break; }
    p += 2 + len;
  }
  const mcusPerRow = Math.ceil(width / 8);
  if (sos < 0 || dri !== mcusPerRow) throw new Error(`assets: alpha JPEG restart interval ${dri} is not one MCU row (${mcusPerRow}): suspension point not ported`);
  let rows = 0;
  for (let i = sos; i + 1 < b.length; i++) {
    if (b[i] !== 0xff) continue;
    const m = b[i + 1];
    if ((m >= 0xd0 && m <= 0xd7) || m === 0xd9) { if (i + 2 > size) break; rows++; if (m === 0xd9) break; }
  }
  return rows;
}

/** node: the unpacked FILEDAT directory as a file map. */
export async function nodeAssets(dir) {
  const fs = await import('node:fs'); const path = await import('node:path');
  const files = new Map();
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.set(path.relative(dir, p).split(path.sep).join('/'), new Uint8Array(fs.readFileSync(p))); } };
  walk(dir);
  return new Assets(files);
}
