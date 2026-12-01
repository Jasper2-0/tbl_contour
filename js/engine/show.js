// show.js — the show: clock, timeline (0x403ce0), messages, effects, and one frame per step.
//
// One step = what the oracle defines a frame to be (work/oracle/ctwinmm, work/re/NOTES.md "The
// oracle"): the clock advances (after the previous Flip), WinMain's timeline pass runs on the new
// time, then the render thread's loop (0x409000) continues: it drains the message queue (MSGSYS
// [0] 0x40a1d0, called from 0x409060 after the frame function, i.e. before the NEXT frame), then
// draws the frame (display [0] 0x415d90). OBSERVED order (run msglog, CT_LOG_MSG=1): one drain per
// frame, on the render thread, caller 0x409060.
// Messages: timeline CREATE runs the constructor at once on WinMain's thread (0x403a80); timeline
// MESSAGE and DESTROY are POSTED (0x403c90 → MSGSYS [2] 0x40a030, 0x403c10 → [1] 0x40a0a0), as are
// effects' own posts (jace's self-destroy 0x420cd8, Letters 0x41ca56, credit3 0x41ad78): all wait
// for the render thread's drain. Direct sends (MSGSYS 0x40a150/0x40a0f0) are synchronous: the
// display's per-layer 0x1001 (0x417820) is one.
// EVIDENCE: contour.show [PROVEN]
import { norm } from './assets.js';
import { TIMELINE } from '../timeline-data.js';
import { M } from './mem.js';
import { f32, srand } from './crt.js';
import { DisplayManager, Layer } from './display.js';

export const MSG = { DESTROY: 0x10, START: 0x20, DRAW: 0x1001, FRONT: 0x9010, BACK: 0x9011 };

/** The effect classes, by the constructor address the timeline names (filled by effects/*.js). */
export const REGISTRY = new Map();
export function register(ctorVA, cls) { REGISTRY.set(ctorVA, cls); }

/** TIMER (0x40e030 / 0x40e050): start = float32(clock) at creation; elapsed = clock - start. */
export class Timer {
  constructor(show) { this.show = show; this.start = f32(show.clock()); }
  elapsed() { return this.show.clock() - this.start; }
}

export class Show {
  /** REMASTER ONLY: the replacement texture for FILEDAT file `name` (web/remaster/, made by
   *  work/tools/pack-remaster.mjs from coat / Solar's 4x up-rezzes), or null. The port never has one. */
  remasterImage(name) { return this.remaster?.textures?.get(norm(name)) ?? null; }
  /** dev: a Device3 (engine/d3d6.js); assets: engine/assets.js Assets (FILEDAT files, images). */
  /** remaster: null for the verified port (everything the gates check), or the ?remaster page's set of
   *  corrections — effects consult it ONLY to depart from the original on purpose (work/re/REMASTER.md). */
  constructor({ dev, assets, remaster = null }) {
    this.dev = dev; this.assets = assets; this.remaster = remaster;
    // A show is a fresh run of the exe: the CRT's rand() starts from seed 1 (bloem and grid1fx lay
    // out their shards and colours from it at construction). Without this a second Show in the same
    // page — the title frame, then playback — continued the first one's sequence and drew different
    // shards (frames-vs-oracle, frames 826-1051, 2026-11-30).
    srand(1);
    this.display = new DisplayManager(dev);
    this.playUs = 0; this.playing = false; this.seekBytes = 0;
    this.next = 0;                      // the timeline's +0x10c
    this.instances = [];                // the timeline's 64-slot table: {key, cls, name, fx}
    this.missing = new Set();           // effect classes not ported yet (the frame says so)
    this.queue = [];                    // posted messages: {target: instance slot, msg, arg}
  }
  /** MSGSYS post: delivered at the render thread's next drain. */
  post(fx, msg, arg = 0) { this.queue.push({ fx, msg, arg }); }
  /** MSGSYS [0] 0x40a1d0: deliver everything queued, in order (a message posted while draining is
   *  delivered in the same drain: the loop re-reads the queue head until it is empty). */
  drain() {
    while (this.queue.length) { const { fx, msg, arg } = this.queue.shift(); fx.onMessage(msg, arg); }
  }
  /** 0x402e00 (via waveOutGetPosition): play position + seek offset, in seconds. Before the music
   *  opens the original reads an uninitialised MMTIME (NOTES.md); the port returns 0 there. */
  clock() {
    if (!this.playing) return 0;
    const samples = Math.round(this.playUs * 44100 / 1e6);
    return (samples + this.seekBytes / 4) / 44100;
  }
  find(key, cls, name) { return this.instances.find((s) => s.key === key && s.cls === cls && s.name === name); }
  /** 0x403ce0: run every event whose time has come, in table order; stop at the first in the future. */
  timelinePass() {
    while (this.next < TIMELINE.length) {
      const e = TIMELINE[this.next];
      if (e.kind === 'end') return;
      if (this.clock() < e.time) return;
      this.next++;
      if (e.kind === 'create') {
        const Cls = REGISTRY.get(e.ctor);
        if (!Cls) { this.missing.add(`${e.cls}/${e.name} (${e.ctor})`); this.instances.push({ key: e.slotKey, cls: e.cls, name: e.name, fx: null }); continue; }
        const fx = new Cls(this, parseInt(e.param, 16), e);
        this.instances.push({ key: e.slotKey, cls: e.cls, name: e.name, fx });
      } else if (e.kind === 'destroy') {
        const s = this.find(e.slotKey, e.cls, e.name);
        if (s) { this.instances.splice(this.instances.indexOf(s), 1); if (s.fx) this.post(s.fx, MSG.DESTROY, 0); }
      } else if (e.kind === 'message') {
        const s = this.find(e.slotKey, e.cls, e.name);
        if (s?.fx) this.post(s.fx, parseInt(e.a, 16), parseInt(e.b, 16));
      } else if (e.kind === 'music') {
        this.playing = true;                // 0x4030a0 → waveOutWrite: play position 0 from here
      } else if (e.kind === 'seek') {
        this.seekBytes = e.seconds * 176400;
      }
    }
  }
  newLayer(owner) { return new Layer(this.display, owner); }
  /** One step: the clock to playUs, the timeline pass, the drain, the frame. `pass: false` skips the
   *  timeline pass — the oracle's very first frame can be drawn before WinMain's first pass (a race
   *  at startup; the run's trace.log says which happened). */
  step(playUs, { pass = true } = {}) {
    // the exe's end (engine/mp3end.js): its decoder exits at this tick, before drawing the frame
    if (this.quitUs !== undefined && this.playing && playUs >= this.quitUs) { this.quit = true; return; }
    this.playUs = playUs;
    if (pass) this.timelinePass();
    this.drain();
    this.display.frame((layer, ctx) => layer.owner.onMessage(MSG.DRAW, ctx));
  }
}

/** Read a timeline parameter struct field (helpers for effects). */
export const P = { f32: (p, o) => M.f32(p + o), u32: (p, o) => M.u32(p + o), i32: (p, o) => M.i32(p + o), str: (p, o) => M.cstr(M.u32(p + o)) };
