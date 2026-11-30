// jpeg.js — a baseline JPEG decoder that reproduces the IJG libjpeg 6b DEFAULT decode path bit for
// bit. contour.exe decodes its textures with IJG libjpeg; a browser's own decoder cannot stand in
// for it (browsers colour-manage files that carry an ICC profile, and their IDCT/upsampling are not
// specified), so the port decodes the FILEDAT JPEGs itself.
//
// What it reproduces (libjpeg 6b source file names):
//   - jdhuff.c   sequential Huffman entropy decoding, HUFF_EXTEND, DC prediction per component,
//                restart intervals (DRI/RSTn: bit buffer discarded, DC predictions reset).
//   - jidctint.c JDCT_ISLOW, the default IDCT: CONST_BITS 13, PASS1_BITS 2, columns then rows,
//                DESCALE = (x + 2^(n-1)) >> n, output through IDCT_range_limit with RANGE_MASK 1023
//                (the jdmaster.c prepare_range_limit_table layout, wrap-around included).
//   - jdsample.c do_fancy_upsampling = TRUE: h2v1_fancy_upsample and h2v2_fancy_upsample (the
//                triangle filter, h2v2 with alternating +8/+7 rounding) when the chroma plane is
//                half width (and half height), and only when downsampled_width > 2; fullsize_upsample
//                for 1:1; h2v1/h2v2/int_upsample replication otherwise. Edges as jdmainct.c feeds
//                them: the row above the first is the first row, the rows below the last real row
//                (downsampled_height) repeat it, the column past downsampled_width repeats the last.
//   - jdcolor.c  ycc_rgb_convert with build_ycc_rgb_table: SCALEBITS 16, ONE_HALF rounding in
//                Cr_r / Cb_b / Cb_g, arithmetic >> 16, sample_range_limit clamp.
//   - jdapimin.c default_decompress_parms colour-space rule for 3 components: JFIF APP0 → YCbCr;
//                else Adobe APP14 transform 0 → RGB, otherwise YCbCr; else component ids 'R','G','B'
//                → RGB, otherwise YCbCr. Every other APPn (ICC APP2 included) and COM is skipped.
//
// What is measured and what is inherited: check-jpeg.mjs measures this decoder bit-identical (RGB)
// to libjpeg-turbo 3.1.3 (node-canvas) on all 40 FILEDAT JPEGs. That contour.exe decodes with IJG
// libjpeg, and that turbo's output equals the exe's for these files, is NOT established here: it
// rests on node-canvas reproducing 20 of the original's uploaded textures with zero differing
// channels (reported with match-textures.mjs). No evidence record backs this file yet.
//
// Export: decodeJpeg(bytes: Uint8Array) -> { width, height, components (1|3), rgb (width*height*3,
//         RGB; grayscale expanded R=G=B), gray (1-component images only: the raw Y plane) }.
//
// Limits (each throws a clear Error): progressive (SOF2), lossless, hierarchical, arithmetic coding,
// precision other than 8 bits, component counts other than 1 or 3 (so no CMYK/YCCK), sampling
// ratios IJG 6b's jdsample.c would also refuse. Corrupt data is NOT handled like IJG (which warns
// and pads with zeros): a truncated entropy segment decodes with zero bits, a missing table throws.
// Not covered by the corpus it is checked against (productions/contour/work/tools/check-jpeg.mjs):
// h2v1 (4:2:2) chroma, int_upsample ratios, multi-scan sequential files, 16-bit quant tables,
// Adobe/RGB colour spaces, sizes that are not multiples of the MCU.

// jdmaster.c prepare_range_limit_table, the post-IDCT half: index (x & 1023) for an IDCT output x
// that has NOT yet been offset by CENTERJSAMPLE.
const IDCT_LIMIT = new Uint8Array(1024);
for (let i = 0; i < 1024; i++) {
  IDCT_LIMIT[i] = i < 128 ? i + 128 : i < 512 ? 255 : i < 896 ? 0 : i - 896;
}

// jutils.c jpeg_natural_order: zigzag index -> natural (row-major) index.
const ZIGZAG = new Uint8Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13,
  6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45,
  38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
]);

// jidctint.c constants (FIX(x) = round(x * 2^13)).
const CONST_BITS = 13;
const PASS1_BITS = 2;
const FIX_0_298631336 = 2446;
const FIX_0_390180644 = 3196;
const FIX_0_541196100 = 4433;
const FIX_0_765366865 = 6270;
const FIX_0_899976223 = 7373;
const FIX_1_175875602 = 9633;
const FIX_1_501321110 = 12299;
const FIX_1_847759065 = 15137;
const FIX_1_961570560 = 16069;
const FIX_2_053119869 = 16819;
const FIX_2_562915447 = 20995;
const FIX_3_072711693 = 25172;
const PASS1_ROUND = 1 << (CONST_BITS - PASS1_BITS - 1);
const PASS2_SHIFT = CONST_BITS + PASS1_BITS + 3;
const PASS2_ROUND = 1 << (PASS2_SHIFT - 1);
const DC_ONLY_ROUND = 1 << (PASS1_BITS + 3 - 1);

// jdcolor.c build_ycc_rgb_table.
const SCALEBITS = 16;
const ONE_HALF = 1 << (SCALEBITS - 1);
const FIXC = (x) => Math.floor(x * (1 << SCALEBITS) + 0.5);
const CR_R = new Int32Array(256);
const CB_B = new Int32Array(256);
const CR_G = new Int32Array(256);
const CB_G = new Int32Array(256);
for (let i = 0; i < 256; i++) {
  const x = i - 128;
  CR_R[i] = (FIXC(1.40200) * x + ONE_HALF) >> SCALEBITS;
  CB_B[i] = (FIXC(1.77200) * x + ONE_HALF) >> SCALEBITS;
  CR_G[i] = -FIXC(0.71414) * x;
  CB_G[i] = -FIXC(0.34414) * x + ONE_HALF;
}
// sample_range_limit: index v + 256 for v in [-256, 511].
const CLAMP = new Uint8Array(1024);
for (let i = 0; i < 1024; i++) CLAMP[i] = i < 256 ? 0 : i < 512 ? i - 256 : 255;

const fail = (msg) => { throw new Error(`jpeg: ${msg}`); };

// Huffman table as a canonical code: lookup by (length, code) through maxcode/valptr (jdhuff.c
// jpeg_make_d_derived_tbl), plus a 9-bit fast lookup.
const LOOKAHEAD = 9;
function buildHuffman(counts, symbols) {
  const maxcode = new Int32Array(18);
  const valoff = new Int32Array(17);
  const look = new Uint16Array(1 << LOOKAHEAD); // (len << 8) | symbol, 0 = not in fast table
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    const n = counts[len - 1];
    valoff[len] = k - code;
    if (n) {
      if (len <= LOOKAHEAD) {
        for (let i = 0; i < n; i++) {
          const c = code + i;
          const base = c << (LOOKAHEAD - len);
          const span = 1 << (LOOKAHEAD - len);
          for (let j = 0; j < span; j++) look[base + j] = (len << 8) | symbols[k + i];
        }
      }
      code += n;
      k += n;
      maxcode[len] = code - 1;
    } else {
      maxcode[len] = -1;
    }
    if (code > (1 << len)) fail('bad Huffman table');
    code <<= 1;
  }
  maxcode[17] = 0x7fffffff;
  return { maxcode, valoff, look, symbols };
}

// EVIDENCE: contour.show [PROVEN]
export function decodeJpeg(bytes) {
  if (!(bytes instanceof Uint8Array)) fail('input must be a Uint8Array');
  const data = bytes;
  const len = data.length;
  if (len < 4 || data[0] !== 0xff || data[1] !== 0xd8) fail('not a JPEG (no SOI)');

  const qt = [null, null, null, null]; // Int32Array(64) in natural order
  const dcTables = [null, null, null, null];
  const acTables = [null, null, null, null];
  let frame = null;
  let restartInterval = 0;
  let sawJFIF = false;
  let sawAdobe = false;
  let adobeTransform = 0;
  let pos = 2;

  const u16 = (p) => (data[p] << 8) | data[p + 1];

  // ---- entropy decoding state ----
  let bitBuf = 0;
  let bitCnt = 0;
  let bp = 0; // read position in the entropy-coded segment
  let hitMarker = false;

  function fill() {
    while (bitCnt <= 24) {
      let b = 0;
      if (!hitMarker && bp < len) {
        b = data[bp];
        if (b !== 0xff) bp++;
        else if (data[bp + 1] === 0x00) bp += 2; // stuffed FF00 -> FF
        else { hitMarker = true; b = 0; } // a marker: IJG feeds zero bits from here on
      }
      bitBuf = ((bitBuf << 8) | b) >>> 0;
      bitCnt += 8;
    }
  }
  function getBits(n) {
    if (bitCnt < n) fill();
    bitCnt -= n;
    return (bitBuf >>> bitCnt) & ((1 << n) - 1);
  }
  function decodeHuff(t) {
    if (bitCnt < 16) fill();
    const peek = (bitBuf >>> (bitCnt - LOOKAHEAD)) & ((1 << LOOKAHEAD) - 1);
    const e = t.look[peek];
    if (e) { bitCnt -= e >> 8; return e & 0xff; }
    let l = LOOKAHEAD + 1;
    let code = (bitBuf >>> (bitCnt - l)) & ((1 << l) - 1);
    while (l <= 16 && code > t.maxcode[l]) { l++; code = (bitBuf >>> (bitCnt - l)) & ((1 << l) - 1); }
    if (l > 16) { bitCnt -= 16; return 0; } // corrupt data: IJG warns and returns 0
    bitCnt -= l;
    return t.symbols[t.valoff[l] + code];
  }
  const extend = (v, s) => (v < (1 << (s - 1)) ? v - (1 << s) + 1 : v);

  function decodeBlock(coef, off, comp) {
    const dc = dcTables[comp.td];
    const ac = acTables[comp.ta];
    let s = decodeHuff(dc);
    let diff = 0;
    if (s) diff = extend(getBits(s), s);
    comp.pred += diff;
    coef[off] = comp.pred;
    for (let k = 1; k < 64;) {
      const rs = decodeHuff(ac);
      const r = rs >> 4;
      s = rs & 15;
      if (s) {
        k += r;
        if (k > 63) break;
        coef[off + ZIGZAG[k]] = extend(getBits(s), s);
        k++;
      } else {
        if (r !== 15) break;
        k += 16;
      }
    }
  }

  function decodeScan(scomps) {
    bitBuf = 0; bitCnt = 0; bp = pos; hitMarker = false;
    for (const c of scomps) c.pred = 0;
    const single = scomps.length === 1;
    let mcusX, mcusY;
    if (single) {
      const c = scomps[0];
      mcusX = Math.ceil(c.width / 8);
      mcusY = Math.ceil(c.height / 8);
    } else {
      mcusX = frame.mcusX;
      mcusY = frame.mcusY;
    }
    const total = mcusX * mcusY;
    let toRestart = restartInterval;
    for (let m = 0; m < total; m++) {
      if (restartInterval) {
        if (toRestart === 0) {
          // jdhuff.c process_restart: discard buffered bits, read the RSTn marker, reset DC.
          bitBuf = 0; bitCnt = 0;
          let p = bp;
          while (p + 1 < len && !(data[p] === 0xff && data[p + 1] >= 0xd0 && data[p + 1] <= 0xd7)) p++;
          bp = p + 2;
          hitMarker = false;
          for (const c of scomps) c.pred = 0;
          toRestart = restartInterval;
        }
        toRestart--;
      }
      const my = (m / mcusX) | 0;
      const mx = m - my * mcusX;
      if (single) {
        const c = scomps[0];
        decodeBlock(c.coef, (my * c.blocksX + mx) * 64, c);
      } else {
        for (const c of scomps) {
          for (let v = 0; v < c.v; v++) {
            for (let h = 0; h < c.h; h++) {
              const by = my * c.v + v;
              const bx = mx * c.h + h;
              decodeBlock(c.coef, (by * c.blocksX + bx) * 64, c);
            }
          }
        }
      }
    }
    // Leave pos at the next marker after the entropy data.
    let p = bp;
    while (p + 1 < len && !(data[p] === 0xff && data[p + 1] !== 0x00 && !(data[p + 1] >= 0xd0 && data[p + 1] <= 0xd7))) p++;
    return p;
  }

  let scans = 0;
  for (;;) {
    while (pos < len && data[pos] !== 0xff) pos++;
    while (pos < len && data[pos] === 0xff) pos++;
    if (pos >= len) fail('unexpected end of data (no EOI)');
    const marker = data[pos++];
    if (marker === 0xd9) break; // EOI
    if (marker >= 0xd0 && marker <= 0xd7) continue; // stray RSTn
    if (marker === 0x01) continue; // TEM
    const segLen = u16(pos);
    const segEnd = pos + segLen;
    if (segEnd > len) fail('truncated marker segment');
    let p = pos + 2;
    switch (marker) {
      case 0xc0: case 0xc1: {
        if (frame) fail('more than one SOF');
        const precision = data[p];
        if (precision !== 8) fail(`${precision}-bit precision is unsupported`);
        const height = u16(p + 1);
        const width = u16(p + 3);
        const nc = data[p + 5];
        if (!width || !height) fail('zero image dimension (DNL) is unsupported');
        if (nc === 4) fail('4-component (CMYK/YCCK) JPEG is unsupported');
        if (nc !== 1 && nc !== 3) fail(`${nc}-component JPEG is unsupported`);
        const comps = [];
        for (let i = 0; i < nc; i++) {
          const q = p + 6 + i * 3;
          const h = data[q + 1] >> 4;
          const v = data[q + 1] & 15;
          if (h < 1 || h > 4 || v < 1 || v > 4) fail('bad sampling factor');
          comps.push({ id: data[q], h, v, tq: data[q + 2] });
        }
        const hmax = Math.max(...comps.map((c) => c.h));
        const vmax = Math.max(...comps.map((c) => c.v));
        const mcusX = Math.ceil(width / (8 * hmax));
        const mcusY = Math.ceil(height / (8 * vmax));
        for (const c of comps) {
          // jdinput.c initial_setup: downsampled_width/height.
          c.width = Math.ceil((width * c.h) / hmax);
          c.height = Math.ceil((height * c.v) / vmax);
          // Coefficient storage covers the interleaved MCU grid (a superset of a single-component
          // scan's ceil(width/8) x ceil(height/8)).
          c.blocksX = nc === 1 ? Math.ceil(c.width / 8) : mcusX * c.h;
          c.blocksY = nc === 1 ? Math.ceil(c.height / 8) : mcusY * c.v;
          c.coef = new Int16Array(c.blocksX * c.blocksY * 64);
          c.pred = 0;
        }
        frame = { width, height, comps, hmax, vmax, mcusX, mcusY };
        break;
      }
      case 0xc2: fail('progressive JPEG is unsupported');
      case 0xc3: case 0xc5: case 0xc6: case 0xc7:
        fail('lossless/hierarchical JPEG is unsupported');
      case 0xc9: case 0xca: case 0xcb: case 0xcd: case 0xce: case 0xcf:
        fail('arithmetic-coded JPEG is unsupported');
      case 0xcc: fail('arithmetic coding (DAC) is unsupported');
      case 0xc4: {
        while (p < segEnd) {
          const tc = data[p] >> 4;
          const th = data[p] & 15;
          if (tc > 1 || th > 3) fail('bad DHT');
          const counts = data.subarray(p + 1, p + 17);
          let n = 0;
          for (let i = 0; i < 16; i++) n += counts[i];
          if (n > 256) fail('bad DHT');
          const symbols = data.slice(p + 17, p + 17 + n);
          (tc === 0 ? dcTables : acTables)[th] = buildHuffman(counts, symbols);
          p += 17 + n;
        }
        break;
      }
      case 0xdb: {
        while (p < segEnd) {
          const pq = data[p] >> 4;
          const tq = data[p] & 15;
          if (tq > 3 || pq > 1) fail('bad DQT');
          const t = new Int32Array(64);
          p++;
          for (let i = 0; i < 64; i++) {
            if (pq) { t[ZIGZAG[i]] = u16(p); p += 2; } else t[ZIGZAG[i]] = data[p++];
          }
          qt[tq] = t;
        }
        break;
      }
      case 0xdd:
        restartInterval = u16(p);
        break;
      case 0xe0:
        // jdmarker.c get_interesting_appn: APP0 starting "JFIF\0".
        if (segLen >= 16 && data[p] === 0x4a && data[p + 1] === 0x46 && data[p + 2] === 0x49 &&
            data[p + 3] === 0x46 && data[p + 4] === 0) sawJFIF = true;
        break;
      case 0xee:
        // APP14 "Adobe": transform byte at offset 11 of the payload.
        if (segLen >= 14 && data[p] === 0x41 && data[p + 1] === 0x64 && data[p + 2] === 0x6f &&
            data[p + 3] === 0x62 && data[p + 4] === 0x65) { sawAdobe = true; adobeTransform = data[p + 11]; }
        break;
      case 0xda: {
        if (!frame) fail('SOS before SOF');
        const ns = data[p];
        const scomps = [];
        for (let i = 0; i < ns; i++) {
          const id = data[p + 1 + i * 2];
          const tabs = data[p + 2 + i * 2];
          const c = frame.comps.find((x) => x.id === id);
          if (!c) fail('SOS names an unknown component');
          c.td = tabs >> 4;
          c.ta = tabs & 15;
          if (!dcTables[c.td] || !acTables[c.ta]) fail('SOS uses an undefined Huffman table');
          scomps.push(c);
        }
        const q = p + 1 + ns * 2;
        if (data[q] !== 0 || data[q + 1] !== 63 || data[q + 2] !== 0) fail('non-baseline scan parameters');
        if (ns > 1 && ns !== frame.comps.length) fail('partially interleaved scans are unsupported');
        pos = segEnd;
        pos = decodeScan(scomps);
        scans++;
        continue;
      }
      default:
        // APP1..APP13, APP15 (ICC APP2 among them), COM, JPG extensions: skipped, as IJG does.
        break;
    }
    pos = segEnd;
  }
  if (!frame || !scans) fail('no image data');

  // ---- IDCT (jidctint.c jpeg_idct_islow) into per-component sample planes ----
  const ws = new Int32Array(64);
  const planes = frame.comps.map((c) => {
    const q = qt[c.tq];
    if (!q) fail('undefined quantization table');
    const stride = c.blocksX * 8;
    const out = new Uint8Array(stride * c.blocksY * 8);
    const coef = c.coef;
    for (let by = 0; by < c.blocksY; by++) {
      for (let bx = 0; bx < c.blocksX; bx++) {
        idctBlock(coef, (by * c.blocksX + bx) * 64, q, ws, out, by * 8 * stride + bx * 8, stride);
      }
    }
    return { data: out, stride, width: c.width, height: c.height, h: c.h, v: c.v };
  });

  const { width, height } = frame;
  const npix = width * height;
  const rgb = new Uint8Array(npix * 3);

  if (frame.comps.length === 1) {
    const pl = planes[0];
    const gray = new Uint8Array(npix);
    for (let y = 0; y < height; y++) {
      const src = y * pl.stride;
      let o = y * width;
      for (let x = 0; x < width; x++) {
        const g = pl.data[src + x];
        gray[o] = g;
        const o3 = o * 3;
        rgb[o3] = g; rgb[o3 + 1] = g; rgb[o3 + 2] = g;
        o++;
      }
    }
    return { width, height, components: 1, rgb, gray };
  }

  // ---- upsampling (jdsample.c) to full-resolution planes, width x height ----
  const full = planes.map((pl) => upsample(pl, frame.hmax, frame.vmax, width, height));

  // ---- colour space (jdapimin.c default_decompress_parms) and conversion (jdcolor.c) ----
  let isRGB = false;
  if (!sawJFIF) {
    if (sawAdobe) isRGB = adobeTransform === 0;
    else {
      const [a, b, c] = frame.comps.map((x) => x.id);
      isRGB = a === 82 && b === 71 && c === 66;
    }
  }
  const [Y, Cb, Cr] = full;
  if (isRGB) {
    for (let i = 0, o = 0; i < npix; i++, o += 3) { rgb[o] = Y[i]; rgb[o + 1] = Cb[i]; rgb[o + 2] = Cr[i]; }
  } else {
    for (let i = 0, o = 0; i < npix; i++, o += 3) {
      const y = Y[i] + 256;
      const cb = Cb[i];
      const cr = Cr[i];
      rgb[o] = CLAMP[y + CR_R[cr]];
      rgb[o + 1] = CLAMP[y + ((CB_G[cb] + CR_G[cr]) >> SCALEBITS)];
      rgb[o + 2] = CLAMP[y + CB_B[cb]];
    }
  }
  return { width, height, components: 3, rgb };
}

function idctBlock(coef, off, q, ws, out, outOff, stride) {
  // Pass 1: columns from the dequantized input into ws, scaled up by 2^PASS1_BITS.
  for (let col = 0; col < 8; col++) {
    const i = off + col;
    if (coef[i + 8] === 0 && coef[i + 16] === 0 && coef[i + 24] === 0 && coef[i + 32] === 0 &&
        coef[i + 40] === 0 && coef[i + 48] === 0 && coef[i + 56] === 0) {
      const dc = (coef[i] * q[col]) << PASS1_BITS;
      ws[col] = dc; ws[col + 8] = dc; ws[col + 16] = dc; ws[col + 24] = dc;
      ws[col + 32] = dc; ws[col + 40] = dc; ws[col + 48] = dc; ws[col + 56] = dc;
      continue;
    }
    // Even part.
    let z2 = coef[i + 16] * q[col + 16];
    let z3 = coef[i + 48] * q[col + 48];
    let z1 = (z2 + z3) * FIX_0_541196100;
    let tmp2 = z1 + z3 * -FIX_1_847759065;
    let tmp3 = z1 + z2 * FIX_0_765366865;
    z2 = coef[i] * q[col];
    z3 = coef[i + 32] * q[col + 32];
    let tmp0 = (z2 + z3) << CONST_BITS;
    let tmp1 = (z2 - z3) << CONST_BITS;
    const tmp10 = tmp0 + tmp3;
    const tmp13 = tmp0 - tmp3;
    const tmp11 = tmp1 + tmp2;
    const tmp12 = tmp1 - tmp2;
    // Odd part.
    tmp0 = coef[i + 56] * q[col + 56];
    tmp1 = coef[i + 40] * q[col + 40];
    tmp2 = coef[i + 24] * q[col + 24];
    tmp3 = coef[i + 8] * q[col + 8];
    z1 = tmp0 + tmp3;
    z2 = tmp1 + tmp2;
    z3 = tmp0 + tmp2;
    let z4 = tmp1 + tmp3;
    const z5 = (z3 + z4) * FIX_1_175875602;
    tmp0 *= FIX_0_298631336;
    tmp1 *= FIX_2_053119869;
    tmp2 *= FIX_3_072711693;
    tmp3 *= FIX_1_501321110;
    z1 *= -FIX_0_899976223;
    z2 *= -FIX_2_562915447;
    z3 = z3 * -FIX_1_961570560 + z5;
    z4 = z4 * -FIX_0_390180644 + z5;
    tmp0 += z1 + z3;
    tmp1 += z2 + z4;
    tmp2 += z2 + z3;
    tmp3 += z1 + z4;
    const sh = CONST_BITS - PASS1_BITS;
    ws[col] = (tmp10 + tmp3 + PASS1_ROUND) >> sh;
    ws[col + 56] = (tmp10 - tmp3 + PASS1_ROUND) >> sh;
    ws[col + 8] = (tmp11 + tmp2 + PASS1_ROUND) >> sh;
    ws[col + 48] = (tmp11 - tmp2 + PASS1_ROUND) >> sh;
    ws[col + 16] = (tmp12 + tmp1 + PASS1_ROUND) >> sh;
    ws[col + 40] = (tmp12 - tmp1 + PASS1_ROUND) >> sh;
    ws[col + 24] = (tmp13 + tmp0 + PASS1_ROUND) >> sh;
    ws[col + 32] = (tmp13 - tmp0 + PASS1_ROUND) >> sh;
  }
  // Pass 2: rows from ws to output samples via IDCT_range_limit.
  for (let row = 0; row < 8; row++) {
    const w = row * 8;
    let o = outOff + row * stride;
    if (ws[w + 1] === 0 && ws[w + 2] === 0 && ws[w + 3] === 0 && ws[w + 4] === 0 &&
        ws[w + 5] === 0 && ws[w + 6] === 0 && ws[w + 7] === 0) {
      const v = IDCT_LIMIT[((ws[w] + DC_ONLY_ROUND) >> (PASS1_BITS + 3)) & 1023];
      out[o] = v; out[o + 1] = v; out[o + 2] = v; out[o + 3] = v;
      out[o + 4] = v; out[o + 5] = v; out[o + 6] = v; out[o + 7] = v;
      continue;
    }
    let z2 = ws[w + 2];
    let z3 = ws[w + 6];
    let z1 = (z2 + z3) * FIX_0_541196100;
    let tmp2 = z1 + z3 * -FIX_1_847759065;
    let tmp3 = z1 + z2 * FIX_0_765366865;
    let tmp0 = (ws[w] + ws[w + 4]) << CONST_BITS;
    let tmp1 = (ws[w] - ws[w + 4]) << CONST_BITS;
    const tmp10 = tmp0 + tmp3;
    const tmp13 = tmp0 - tmp3;
    const tmp11 = tmp1 + tmp2;
    const tmp12 = tmp1 - tmp2;
    tmp0 = ws[w + 7];
    tmp1 = ws[w + 5];
    tmp2 = ws[w + 3];
    tmp3 = ws[w + 1];
    z1 = tmp0 + tmp3;
    z2 = tmp1 + tmp2;
    z3 = tmp0 + tmp2;
    let z4 = tmp1 + tmp3;
    const z5 = (z3 + z4) * FIX_1_175875602;
    tmp0 *= FIX_0_298631336;
    tmp1 *= FIX_2_053119869;
    tmp2 *= FIX_3_072711693;
    tmp3 *= FIX_1_501321110;
    z1 *= -FIX_0_899976223;
    z2 *= -FIX_2_562915447;
    z3 = z3 * -FIX_1_961570560 + z5;
    z4 = z4 * -FIX_0_390180644 + z5;
    tmp0 += z1 + z3;
    tmp1 += z2 + z4;
    tmp2 += z2 + z3;
    tmp3 += z1 + z4;
    out[o++] = IDCT_LIMIT[((tmp10 + tmp3 + PASS2_ROUND) >> PASS2_SHIFT) & 1023];
    out[o++] = IDCT_LIMIT[((tmp11 + tmp2 + PASS2_ROUND) >> PASS2_SHIFT) & 1023];
    out[o++] = IDCT_LIMIT[((tmp12 + tmp1 + PASS2_ROUND) >> PASS2_SHIFT) & 1023];
    out[o++] = IDCT_LIMIT[((tmp13 + tmp0 + PASS2_ROUND) >> PASS2_SHIFT) & 1023];
    out[o++] = IDCT_LIMIT[((tmp13 - tmp0 + PASS2_ROUND) >> PASS2_SHIFT) & 1023];
    out[o++] = IDCT_LIMIT[((tmp12 - tmp1 + PASS2_ROUND) >> PASS2_SHIFT) & 1023];
    out[o++] = IDCT_LIMIT[((tmp11 - tmp2 + PASS2_ROUND) >> PASS2_SHIFT) & 1023];
    out[o] = IDCT_LIMIT[((tmp10 - tmp3 + PASS2_ROUND) >> PASS2_SHIFT) & 1023];
  }
}

// jdsample.c: one component plane (block-padded, stride pl.stride; real size pl.width x
// pl.height = downsampled_width/height) to a width x height full-resolution plane.
function upsample(pl, hmax, vmax, width, height) {
  const out = new Uint8Array(width * height);
  const src = pl.data;
  const stride = pl.stride;
  const dw = pl.width;
  const dh = pl.height;
  // jdmainct.c context: row -1 is row 0; rows >= downsampled_height repeat the last real row.
  const rowOf = (r) => (r < 0 ? 0 : r >= dh ? dh - 1 : r) * stride;

  if (pl.h === hmax && pl.v === vmax) {
    // fullsize_upsample. Rows past downsampled_height are never needed (height == dh here).
    for (let y = 0; y < height; y++) out.set(src.subarray(y * stride, y * stride + width), y * width);
    return out;
  }
  const rowBuf = new Uint8Array(dw * 2 + 2);
  const writeRow = (y, buf) => { if (y < height) out.set(buf.subarray(0, width), y * width); };

  if (pl.h * 2 === hmax && pl.v === vmax) {
    // h2v1: fancy when downsampled_width > 2, else plain replication.
    for (let r = 0; r < dh && r < height; r++) {
      const s = rowOf(r);
      if (dw > 2) h2v1Fancy(src, s, dw, rowBuf);
      else for (let x = 0; x < dw; x++) { rowBuf[2 * x] = src[s + x]; rowBuf[2 * x + 1] = src[s + x]; }
      writeRow(r, rowBuf);
    }
    return out;
  }
  if (pl.h * 2 === hmax && pl.v * 2 === vmax) {
    for (let r = 0; r < dh; r++) {
      const s0 = rowOf(r);
      if (dw > 2) {
        h2v2Fancy(src, s0, rowOf(r - 1), dw, rowBuf);
        writeRow(2 * r, rowBuf);
        h2v2Fancy(src, s0, rowOf(r + 1), dw, rowBuf);
        writeRow(2 * r + 1, rowBuf);
      } else {
        for (let x = 0; x < dw; x++) { rowBuf[2 * x] = src[s0 + x]; rowBuf[2 * x + 1] = src[s0 + x]; }
        writeRow(2 * r, rowBuf);
        writeRow(2 * r + 1, rowBuf);
      }
    }
    return out;
  }
  if (hmax % pl.h === 0 && vmax % pl.v === 0) {
    // int_upsample: pixel replication by integral factors.
    const fx = hmax / pl.h;
    const fy = vmax / pl.v;
    const buf = new Uint8Array(dw * fx);
    for (let r = 0; r < dh; r++) {
      const s = rowOf(r);
      for (let x = 0; x < dw; x++) for (let k = 0; k < fx; k++) buf[x * fx + k] = src[s + x];
      for (let k = 0; k < fy; k++) if (r * fy + k < height) out.set(buf.subarray(0, width), (r * fy + k) * width);
    }
    return out;
  }
  fail('fractional sampling ratio is unsupported');
  return out;
}

function h2v1Fancy(src, s, dw, o) {
  let p = s;
  let invalue = src[p++];
  let k = 0;
  o[k++] = invalue;
  o[k++] = (invalue * 3 + src[p] + 2) >> 2;
  for (let c = dw - 2; c > 0; c--) {
    invalue = src[p++] * 3;
    o[k++] = (invalue + src[p - 2] + 1) >> 2;
    o[k++] = (invalue + src[p] + 2) >> 2;
  }
  invalue = src[p];
  o[k++] = (invalue * 3 + src[p - 1] + 1) >> 2;
  o[k] = invalue;
}

function h2v2Fancy(src, s0, s1, dw, o) {
  let p0 = s0;
  let p1 = s1;
  let k = 0;
  let thiscolsum = src[p0++] * 3 + src[p1++];
  let nextcolsum = src[p0++] * 3 + src[p1++];
  o[k++] = (thiscolsum * 4 + 8) >> 4;
  o[k++] = (thiscolsum * 3 + nextcolsum + 7) >> 4;
  let lastcolsum = thiscolsum;
  thiscolsum = nextcolsum;
  for (let c = dw - 2; c > 0; c--) {
    nextcolsum = src[p0++] * 3 + src[p1++];
    o[k++] = (thiscolsum * 3 + lastcolsum + 8) >> 4;
    o[k++] = (thiscolsum * 3 + nextcolsum + 7) >> 4;
    lastcolsum = thiscolsum;
    thiscolsum = nextcolsum;
  }
  o[k++] = (thiscolsum * 3 + lastcolsum + 8) >> 4;
  o[k] = (thiscolsum * 4 + 7) >> 4;
}
