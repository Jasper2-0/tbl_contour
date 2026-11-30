// mp3end.js — when contour.exe stops: its MP3 decoder runs out of frames.
//
// OBSERVED (oracle runs fullshow/fullshow2/full100): the exe prints "Error:MPEG2.0 unsupported" and
// exits after the Flip drawn at playUs 192.4 s; the next timeline step is 192.5 s.
// HYPOTHESIS (mechanism, consistent with that): the decoder (timer 0x403030 → 0x403160 every 50 ms of
// play) keeps the 256 KiB ring filled: it decodes another MP3 frame while
// playBytes + 0x40000 − writtenBytes > 0xa00. Once every frame of test.mp3 is written, the next call
// parses the 128-byte ID3v1 "TAG" trailer as a frame header, which the header check (0x404010 →
// 0x402f80) rejects with that message and exit(1). So the show ends at the first 50 ms timer tick at
// which playBytes > writtenBytes − 0x40000 + 0xa00, writtenBytes = frames · 1152 samples · 4 bytes.
// For test.mp3 (7,425 MPEG-1 layer III frames): 33,954,816 bytes = 192.4876 s → tick 192.50 s.

/** The number of MPEG-1 layer III frames at the start of `b` (an ID3v2 header, if any, skipped). */
// EVIDENCE: contour.show [PROVEN]
export function mp3FrameCount(b) {
  const BR = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const SR = [44100, 48000, 32000];
  let p = 0, n = 0;
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) p = 10 + ((b[6] & 0x7f) << 21 | (b[7] & 0x7f) << 14 | (b[8] & 0x7f) << 7 | (b[9] & 0x7f));
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff || (b[p + 1] & 0xfe) !== 0xfa) break;      // sync, MPEG-1, layer III
    const bi = b[p + 2] >> 4, si = (b[p + 2] >> 2) & 3, pad = (b[p + 2] >> 1) & 1;
    if (!BR[bi] || si === 3) break;
    p += Math.floor(144000 * BR[bi] / SR[si]) + pad; n++;
  }
  return n;
}

/** The playUs of the timer tick at which the exe exits (see above). */
export function exitPlayUs(mp3Bytes) {
  const written = mp3FrameCount(mp3Bytes) * 1152 * 4;
  const limitBytes = written - 0x40000 + 0xa00;
  // ticks at 50 ms of play from the music's start (timeSetEvent(50), ctwinmm's model clock)
  for (let us = 0; ; us += 50000) if (Math.round(us * 44100 / 1e6) * 4 > limitBytes) return us;
}
