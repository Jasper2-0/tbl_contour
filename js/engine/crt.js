// crt.js — the MSVC runtime pieces contour.exe's effects call, with the original's semantics.

// EVIDENCE: contour.show [PROVEN]
export const f32 = Math.fround;

// __ftol (0x4214xx): x87 FISTP with the control word's rounding set to CHOP — truncation toward
// zero into a signed 32-bit integer. Out-of-range values give the x87 "integer indefinite"
// 0x80000000.
export function ftol(x) {
  if (!(x > -2147483649 && x < 2147483648)) return -2147483648;
  return Math.trunc(x) | 0;
}

// rand()/srand(): the MSVC LCG — state = state * 214013 + 2531011; return (state >> 16) & 0x7fff.
// CORRECTION (listing, 2026-11-30): rand 0x423091 is the MULTITHREADED CRT's — it calls _getptd
// (0x424a47) and keeps the state at +0x14 of the CALLING THREAD's data, so each thread has its own
// sequence starting from 1 (srand 0x423084 has no direct caller in the objdump listing). All callers (0x41e280 grid1fx [6], 0x41ea3a
// bloem [6], 0x420901 via bloem [8]) run in constructors, i.e. on WinMain's thread at t = 0, so one
// port-side state is equivalent for this exe. Original note: ONE state for the whole process, so every caller
// advances the same sequence in call order. Seed 1 at start, as the CRT initialises it.
let seed = 1;
export function srand(s) { seed = s >>> 0; }
export function rand() { seed = (Math.imul(seed, 214013) + 2531011) >>> 0; return (seed >>> 16) & 0x7fff; }
export function randState() { return seed; }

// D3DCOLOR packing as the effects' helper 0x4205a0 does it: ((a*256 + r)*256 + g)*256 + b with
// 32-bit wraparound.
export function argb(a, r, g, b) { return ((((a * 256 + r) | 0) * 256 + g | 0) * 256 + b) >>> 0; }
