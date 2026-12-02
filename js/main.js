// main.js — CONTOUR in the browser: the port's show (engine/show.js) drawing through the D3D6 facade
// onto WebGL2, its clock taken from the music's playback position as the original's is (0x402e00:
// the waveOut play position).
import { Device3 } from './engine/d3d6.js';
import { GLBackend } from './engine/backend-gl.js';
import { Show } from './engine/show.js';
import { Assets } from './engine/assets.js';
import { Image } from './engine/image.js';
import { ArseScene as TimArse } from './engine/arse.js';
import { ArseScene as JaceArse } from './effects/jace.js';
import { warmMappings } from './engine/uvmap.js';
import { exitPlayUs } from './engine/mp3end.js';
import './effects/index.js';

const canvas = document.getElementById('screen');
// A lost WebGL context draws nothing and throws nothing: say so (Safari drops contexts under GPU
// memory pressure; the remaster holds a large framebuffer and its 2048² textures).
canvas.addEventListener('webglcontextlost', (e) => {
  console.error('[contour] WebGL context lost', e);
  const st = document.getElementById('status'); if (st) st.textContent = 'the WebGL context was lost (GPU memory?) — reload, or try ?original';
});
const status = document.getElementById('status');
const startEl = document.getElementById('start');
const inspect = new URLSearchParams(location.search).has('inspect');

const ASSETS = ['./assets/filedat.pack', './assets/music.mp3'];
// THE LOADING BAR (#bar, as wonder's page): the fraction of bytes received, then the last 5% for
// decoding the music and drawing the title frame. It only ever grows.
const barFill = document.querySelector('#bar > i');
let shown = 0;
const progress = (p, text) => {
  shown = Math.max(shown, p);
  barFill.style.width = `${(100 * shown).toFixed(1)}%`;
  startEl.textContent = text ?? `loading… ${Math.round(100 * shown)}%`;
};
async function fetchAll(urls = ASSETS) {
  const got = urls.map(() => 0); const size = urls.map(() => 0);
  const show = () => {
    const total = size.reduce((a, b) => a + b, 0); const have = got.reduce((a, b) => a + b, 0);
    const known = size.every((n) => n > 0); const f = known ? Math.min(1, have / total) : 0;
    progress(0.95 * f, known ? undefined : `loading… ${(have / 1e6).toFixed(1)} MB`);
  };
  return Promise.all(urls.map(async (url, k) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    size[k] = Number(res.headers.get('content-length')) || 0;
    if (!res.body) { const b = await res.arrayBuffer(); got[k] = b.byteLength; show(); return b; }
    const reader = res.body.getReader(); const parts = [];
    for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got[k] += value.length; show(); }
    return new Blob(parts).arrayBuffer();
  }));
}
function unpack(buf) {
  const v = new DataView(buf); const n = v.getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  const files = new Map();
  for (const [name, [off, len]] of Object.entries(header)) files.set(name, new Uint8Array(buf, 4 + n + off, len));
  return files;
}

// THE VIEWER DEFAULT IS THE REMASTER (as lapsus's): native resolution and full colour, the 3D scenes'
// texturing fixed, Jace's spheres closed at the poles and finer, Sjaak's credit whole, and the zoomer
// landing on shun. Every remaster change is additive behind `remaster` (engine/uvmap.js, the
// `show.remaster` branches); without it the page is the verified port.
//   ?original      the verified port: 640x480, RGB565, the original's every call (the gates' artifact)
//   ?remaster      the remaster, also under a harness URL
// HARNESS URLS NEVER FLIP: ?inspect=1 and ?wine (tools/inspect, frames-vs-oracle, plan-digests) get the
// verified port unless they ask for ?remaster, so no gate silently moves onto the remaster.
const params = new URLSearchParams(location.search);
const harness = params.has('inspect') || params.has('wine');
const remaster = (params.has('remaster') || (!harness && !params.has('original')))
  ? { scale: Math.min(4, Math.max(1, (Math.min(innerWidth, innerHeight * 4 / 3) * (devicePixelRatio || 1)) / 640)) } : null;
const backend = new GLBackend(canvas, { remaster });
{
  const el = document.getElementById('mode');
  if (el) {
    const q = new URLSearchParams(params); q.delete('remaster'); q.delete('original'); q.set(remaster ? 'original' : 'remaster', '');
    const href = '?' + q.toString().replace(/=(&|$)/g, '$1');
    el.innerHTML = remaster
      ? `remaster: native resolution &middot; <a href="${href}">the original, as verified (640&times;480)</a>`
      : `the original, as verified (640&times;480) &middot; <a href="${href}">the remaster</a>`;
  }
}
// ?wine: draw as the oracle's Wine does (no texture wrapping): for frames-vs-oracle only.
backend.wineWrap = new URLSearchParams(location.search).has('wine');
// ?cpusmear: credit3's remaster smear on the CPU (its fallback), to compare against the GPU path.
backend.smearOff = params.has('cpusmear');
let assets = null;   // one Assets for every show: decoded files are shared
const newShow = () => new Show({ dev: new Device3({ backend }), assets, remaster });

/** The remaster's textures as A8R8G8B8 Images (bytes B, G, R, A), by FILEDAT name: the colour JPEG and
 *  the optional alpha JPEG decoded by the browser (both opaque, so canvas readback is exact). */
async function decodeRemasterTextures(manifest, bytes) {
  const pixels = async (file) => {
    const bmp = await createImageBitmap(new Blob([bytes.get(file)], { type: 'image/jpeg' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const cv = new OffscreenCanvas(bmp.width, bmp.height), g = cv.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0); bmp.close?.();
    return g.getImageData(0, 0, cv.width, cv.height).data;
  };
  const out = new Map();
  for (const [name, e] of Object.entries(manifest.textures)) {
    const c = await pixels(e.color.file), a = e.alpha ? await pixels(e.alpha.file) : null;
    const n = e.width * e.height, bgra = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) { const o = i * 4; bgra[o] = c[o + 2]; bgra[o + 1] = c[o + 1]; bgra[o + 2] = c[o]; bgra[o + 3] = a ? a[o] : 255; }
    out.set(name, new Image('remaster:' + name, { width: e.width, height: e.height, bgra, id: 'remaster:' + name }));
  }
  return out;
}

/** Steps a fresh show along `clocks` (playUs per frame, frame 1 first) without drawing, then draws
 *  the last one: the instant the clocks reach, as the original would have drawn it. */
function replay(clocks, { firstPass = true } = {}) {
  const show = new Show({ dev: new Device3({ backend: null }), assets, remaster });
  for (let k = 0; k < clocks.length - 1; k++) show.step(clocks[k], { pass: k > 0 || firstPass });
  show.dev = show.display.dev = new Device3({ backend });
  show.step(clocks.at(-1), { pass: clocks.length > 1 || firstPass });
  return show;
}
const STEP = 100000;   // the oracle's grid: 100 ms of show time per frame
const gridTo = (seconds) => [0, ...Array.from({ length: Math.round(seconds * 1e6 / STEP) + 1 }, (_, i) => i * STEP)];

async function boot() {
  document.body.classList.add('loading', 'poster');
  progress(0);
  // ?remaster: the replacement textures (web/remaster/manifest.json, work/tools/pack-remaster.mjs)
  // load with the rest and count toward the bar; the port's page never requests them.
  const rmManifest = remaster ? await fetch('./remaster/manifest.json').then((r) => (r.ok ? r.json() : null), () => null) : null;
  const rmFiles = rmManifest ? Object.values(rmManifest.textures).flatMap((e) => [e.color.file, e.alpha?.file].filter(Boolean)) : [];
  const [pack, mp3, ...rmBytes] = await fetchAll([...ASSETS, ...rmFiles.map((f) => './remaster/' + f)]);
  if (rmManifest) {
    progress(0.955, 'decoding textures…');
    remaster.textures = await decodeRemasterTextures(rmManifest, new Map(rmFiles.map((f, k) => [f, rmBytes[k]])));
    backend.preloadTextures(remaster.textures.values());   // uploaded now, not on the frame that first needs one
  }

  const files = unpack(pack);
  assets = new Assets(files);
  if (remaster) {
    // the two ARSE scenes' mappings and PN up-rez, built now rather than on their first frame
    progress(0.958, 'shaping…'); await new Promise((r) => setTimeout(r, 0));
    const d = new TimArse(assets.bytes('c:\\todemo\\data\\scenes\\dildo.bin')), n = new JaceArse(assets.bytes('c:\\todemo\\data\\scenes\\neuron.bin'));
    warmMappings([['scenes/dildo.bin', d.objects, d.dv], ['scenes/neuron.bin', n.objects, n.dv]]);
  }
  progress(0.96, 'decoding music…');
  // decode on an OFFLINE context: it needs no user gesture. The context that plays is made inside the
  // click (browsers keep a context created before any gesture suspended, and then the page fell back
  // to the wall clock in silence).
  const music = await new OfflineAudioContext(2, 44100, 44100).decodeAudioData(mp3.slice(0));
  let audio = null;
  const quitUs = exitPlayUs(new Uint8Array(mp3));   // when the original exits (192.5 s)
  // the title background is the demo itself: the "THE BLACK LOTUS" title at 8 s
  progress(0.98, 'drawing…');
  await new Promise((r) => setTimeout(r, 0));
  try { replay(gridTo(8)); } catch (e) { console.error('[contour title frame]', e); status.textContent = `title frame error: ${e?.message ?? e}`; }
  progress(1, 'play');
  document.body.classList.remove('loading');
  startEl.disabled = false;
  window.__contourReady = true;

  // ?inspect=1: tools/inspect's adapter. render() replays the show from the start on the oracle's
  // own 100 ms grid (the original's effects keep state across frames: timers, posted messages) and
  // draws only the requested instant, so a frame is a function of its arguments.
  if (inspect) installAdapter();

  let src = null; let raf = 0;
  /** fromSec: start the show and the music this far in (the ?tune panel's "play from"); 0 = the top. */
  const play = async (fromSec = 0) => {
    if (typeof fromSec !== 'number') fromSec = 0;
    audio ??= new AudioContext();                 // synchronously inside the click / key event
    if (audio.state !== 'running') await audio.resume().catch(() => {});
    status.textContent = audio.state === 'running' ? '' : 'no sound: the browser did not allow audio to start (click play again)';
    src?.stop(); src = null;
    // from a later point: the show stepped there first, on the oracle's 100 ms grid (its state is a
    // function of the step sequence) — BEFORE the music is scheduled, or the music would run on
    // while the replay blocks and the picture would jump to catch up
    const show = fromSec > 0 ? replay(gridTo(fromSec)) : newShow(); show.quitUs = quitUs;
    src = audio.createBufferSource(); src.buffer = music; src.connect(audio.destination);
    // SAFARI (26.6, measured over WebDriver 2026-12-01): on a FRESH context, currentTime read after
    // resume() in the click reported 121875.8 s — and kept advancing smoothly from there for a while
    // (so no continuity test catches it) before the context's real clock took over from ~0. The
    // music, scheduled in that "past", starts at once; a show clock anchored there stayed at 0 for
    // good: the music played over a frozen picture. The anchor is taken as usual; seconds() below
    // re-anchors it when the running clock is absurdly far from it.
    const lat = audio.outputLatency || audio.baseLatency || 0;
    let t0 = audio.currentTime + 0.05 + lat - fromSec;
    src.start(t0 + fromSec - lat, fromSec);
    document.body.classList.remove('ended'); document.body.classList.add('playing');
    cancelAnimationFrame(raf);
    // The show clock is the audio clock (the original's is the waveOut play position). If it does
    // not move, the wall clock carries the picture: after 1.5 s when it never started (no output
    // device; a Bluetooth device still waking up can take a second), after 300 ms when it stalls
    // mid-show. When the audio clock moves again it takes back over, and the show clock never runs
    // backwards: the picture holds until the sound catches up.
    let lastA = audio.currentTime, lastMove = performance.now(), moved = false, wall = false, wallFrom = 0, wallBase = fromSec, shown = fromSec;
    const seconds = () => {
      const now = performance.now(), a = audio.currentTime;
      if (a !== lastA) {
        lastA = a; lastMove = now; moved = true;
        if (wall) { wall = false; status.textContent = ''; }
      } else if (!wall && now - lastMove > (moved ? 300 : 1500)) {
        wall = true; wallFrom = now; wallBase = shown;
        status.textContent = `no sound: the audio clock is not running, timing from the wall clock [state ${audio.state}, ${audio.sampleRate} Hz, currentTime ${a.toFixed(3)} s, base latency ${(audio.baseLatency ?? 0).toFixed(3)} s, output latency ${(audio.outputLatency ?? 0).toFixed(3)} s, sinkId '${audio.sinkId ?? '-'}']`;
        console.warn('[contour audio]', status.textContent);
      }
      // an anchor absurdly far from the running clock (Safari's, above) is re-anchored to it: the
      // music started at once when the bogus schedule time passed, so "now" is its start
      if (!wall && moved && Math.abs(a - t0) > 600) { t0 = a - shown; console.warn('[contour audio] re-anchored the show clock'); }
      shown = Math.max(shown, wall ? wallBase + (now - wallFrom) / 1000 : a - t0);
      return shown;
    };
    window.__contour = { show, seconds, audio, source: src, music, clock: () => ({ wall, moved, t0, shown, ticks }) };
    // An exception in a frame must not end the loop in silence (the music would play on over a
    // frozen picture): the first one is put on screen and in the console, and the loop goes on.
    let reported = false;
    let ticks = 0;
    const tick = () => {
      ticks++;
      try { show.step(Math.round(seconds() * 1e6)); }
      catch (e) { if (!reported) { reported = true; console.error('[contour frame]', e); status.textContent = `frame error: ${e?.message ?? e}`; } }
      if (show.quit) { stop(); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  };
  // the end (the exe exits) or esc: the launcher comes back over the last frame
  const stop = () => {
    cancelAnimationFrame(raf); src?.stop(); src = null;
    document.body.classList.remove('playing'); document.body.classList.add('ended');
    startEl.textContent = 'play again';
  };
  startEl.addEventListener('click', () => play());
  // ?tune: the panel that tunes the zoomer's ending live (web/js/tune.js); loaded only when asked for
  if (params.has('tune') && remaster) {
    import('./tune.js').then(({ installTuner }) => installTuner({ remaster, play, stop, scrub: (sec) => replay(gridTo(sec)) }))
      .catch((e) => { status.textContent = `tune panel: ${e.message}`; });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'f' || e.key === 'F') { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {}); }
    if ((e.key === ' ' || e.key === 'Enter') && !startEl.disabled && !document.body.classList.contains('playing')) { e.preventDefault(); play(); }
    if (e.key === 'Escape' && document.body.classList.contains('playing')) stop();
  });
}

function installAdapter() {
  document.documentElement.classList.add('headless');
  window.__contourBackend = backend;   // for probes: the GL backend under test
  backend.sabotage = new URLSearchParams(location.search).get('sabotage') ?? '';   // frames-vs-oracle's sabotage
  window.__demo = {
    id: 'contour',
    schedule: () => [{ name: 'show', phase: 0, start: 0, dur: 192.5, captureStart: 0 }],
    plan: (step) => Array.from({ length: Math.floor(192.5 / step) }, (_, i) => ({ part: 'show', phase: 0, local: i * step, captureTime: i * step })),
    /** The instant `local` seconds, reached on the 100 ms grid. */
    async render({ local }) {
      const show = replay(gridTo(Math.max(0, local)));
      return { missing: [...show.missing] };
    },
    /** The oracle's own clock sequence (from a run's trace.log), for frames-vs-oracle. */
    async renderClocks(clocks, firstPass) { const show = replay(clocks, { firstPass }); return { missing: [...show.missing] }; },
    /** frames-vs-oracle: step one show along the oracle's clocks DRAWING EVERY FRAME (GL state carries
     *  from frame to frame as in the original), and read back the frames in `want` (1-based) as RGB. */
    async renderSeries(clocks, firstPass, want) {
      const show = new Show({ dev: new Device3({ backend }), assets, remaster });
      const gl = canvas.getContext('webgl2'); const out = {}; const px = new Uint8Array(640 * 480 * 4);
      const wanted = new Set(want);
      for (let k = 0; k < clocks.length; k++) {
        show.step(clocks[k], { pass: k > 0 || firstPass });
        if (wanted.has(k + 1)) {
          gl.readPixels(0, 0, 640, 480, gl.RGBA, gl.UNSIGNED_BYTE, px);
          const rgb = new Uint8Array(640 * 480 * 3);   // top row first
          for (let y = 0; y < 480; y++) for (let x = 0; x < 640; x++) { const s = ((479 - y) * 640 + x) * 4, d = (y * 640 + x) * 3; rgb[d] = px[s]; rgb[d + 1] = px[s + 1]; rgb[d + 2] = px[s + 2]; }
          let bin = ''; for (let i = 0; i < rgb.length; i += 0x8000) bin += String.fromCharCode.apply(null, rgb.subarray(i, i + 0x8000));
          out[k + 1] = btoa(bin);
        }
      }
      return { frames: out, missing: [...show.missing] };
    },
    state: () => null,
  };
}

boot().catch((e) => { status.textContent = `failed to start: ${e.message}`; console.error(e); });
