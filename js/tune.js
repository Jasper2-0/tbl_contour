// tune.js — REMASTER ONLY, loaded only under ?tune (main.js): a panel to tune the zoomer's ending —
// the glide onto the final pose and the transition from image9a to shun (effects/zoomer.js
// ZOOMER_END). Every change is live: the show reads remaster.zoomerEnd on every frame. "play from"
// replays the show to a point and plays on with the music; the scrub slider draws single frames.
// The settings persist in this browser (localStorage) and are shown as JSON to paste back into
// ZOOMER_END, which is what the published page uses.
import { ZOOMER_END, timing } from './effects/zoomer.js';

const ZOOMER_START = 108;   // show seconds: the zoomer's START message (timeline event 89); its timer runs from here
const KEY = 'contour-zoomer-end';
const TYPES = [['linear', 'crossfade — linear'], ['smooth', 'crossfade — smoothstep'], ['easein', 'crossfade — ease-in'], ['easeout', 'crossfade — ease-out'], ['luma', 'luminance dissolve (bright first)'], ['radial', 'radial reveal']];

export function installTuner({ remaster, play, stop, scrub }) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch {}
  const E = remaster.zoomerEnd = { ...ZOOMER_END, ...(saved ?? {}) };

  const css = document.createElement('style');
  css.textContent = `
  #tune { position: fixed; top: 12px; right: 12px; z-index: 50; width: 300px; max-height: calc(100vh - 24px); overflow-y: auto;
    background: rgba(12,10,9,.88); color: #e8dfd3; border: 1px solid #4a4036; border-radius: 6px; padding: 12px 14px;
    font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace; backdrop-filter: blur(6px); }
  #tune h2 { font-size: 13px; margin: 0 0 8px; color: #d6aa6e; font-weight: 600; letter-spacing: .03em; }
  #tune label { display: grid; grid-template-columns: 92px 1fr 46px; align-items: center; gap: 6px; margin: 5px 0; }
  #tune label.sel { grid-template-columns: 92px 1fr; }
  #tune input[type=range] { width: 100%; accent-color: #d6aa6e; }
  #tune input[type=number], #tune select { background: #0b0a09; color: #e8dfd3; border: 1px solid #4a4036; border-radius: 3px; font: inherit; padding: 2px 4px; width: 100%; box-sizing: border-box; }
  #tune .v { text-align: right; color: #d6aa6e; }
  #tune .row { display: flex; gap: 6px; margin: 8px 0; flex-wrap: wrap; }
  #tune button { background: transparent; color: #e8dfd3; border: 1px solid #4a4036; border-radius: 3px; font: inherit; padding: 4px 9px; cursor: pointer; }
  #tune button:hover { border-color: #d6aa6e; color: #d6aa6e; }
  #tune .note { color: #9a9087; font-size: 11px; margin: 6px 0; }
  #tune textarea { width: 100%; height: 118px; box-sizing: border-box; background: #0b0a09; color: #e8dfd3; border: 1px solid #4a4036; border-radius: 3px; font: 11px/1.4 ui-monospace, monospace; }
  #tune hr { border: 0; border-top: 1px solid #3a342e; margin: 10px 0; }`;
  document.head.append(css);

  const el = document.createElement('div');
  el.id = 'tune';
  el.innerHTML = `
    <h2>zoomer ending — tune</h2>
    <label>glide (s)<input type="range" id="tGlide" min="0.5" max="15" step="0.1"><span class="v" id="vGlide"></span></label>
    <label>start (s)<input type="range" id="tOffset" min="-8" max="6" step="0.05"><span class="v" id="vOffset"></span></label>
    <label>length (s)<input type="range" id="tDuration" min="0.1" max="10" step="0.05"><span class="v" id="vDuration"></span></label>
    <label class="sel">type<select id="tType">${TYPES.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select></label>
    <label id="lSoft">softness<input type="range" id="tSoftness" min="0.01" max="0.5" step="0.01"><span class="v" id="vSoftness"></span></label>
    <label id="lCx">centre x<input type="range" id="tCx" min="0" max="1" step="0.01"><span class="v" id="vCx"></span></label>
    <label id="lCy">centre y<input type="range" id="tCy" min="0" max="1" step="0.01"><span class="v" id="vCy"></span></label>
    <p class="note" id="times"></p>
    <hr>
    <label>play from (s)<input type="number" id="tFrom" min="0" max="190" step="0.5" value="150"><span></span></label>
    <div class="row"><button id="bPlay">▶ play from</button><button id="bStop">■ stop</button><button id="bReset">defaults</button></div>
    <label>scrub (s)<input type="range" id="tScrub" min="140" max="175" step="0.1" value="160"><span class="v" id="vScrub"></span></label>
    <hr>
    <textarea id="tOut" readonly></textarea>
    <div class="row"><button id="bCopy">copy JSON</button></div>
    <p class="note">start is relative to the moment the rotation stops (negative: while still turning). Paste the JSON back to bake it into the page.</p>`;
  document.body.append(el);
  // keys typed into the panel are the panel's (space would otherwise start the show)
  el.addEventListener('keydown', (e) => e.stopPropagation());

  const $ = (id) => el.querySelector('#' + id);
  const fields = [['glide', 'Glide', 1], ['offset', 'Offset', 2], ['duration', 'Duration', 2], ['softness', 'Softness', 2], ['cx', 'Cx', 2], ['cy', 'Cy', 2]];
  const sync = () => {
    for (const [k, id, dp] of fields) { $('t' + id).value = E[k]; $('v' + id).textContent = Number(E[k]).toFixed(dp); }
    $('tType').value = E.type;
    const fx = E.type === 'luma' || E.type === 'radial';
    $('lSoft').style.display = fx ? '' : 'none';
    $('lCx').style.display = $('lCy').style.display = E.type === 'radial' ? '' : 'none';
    const { T_END } = timing(E), stopAt = ZOOMER_START + T_END, from = stopAt + E.offset;
    $('times').textContent = `rotation stops ≈ ${stopAt.toFixed(2)} s · transition ${from.toFixed(2)} → ${(from + E.duration).toFixed(2)} s (show time)`;
    const out = { glide: +E.glide, offset: +E.offset, duration: +(+E.duration).toFixed(3), type: E.type };
    if (fx) out.softness = +E.softness;
    if (E.type === 'radial') { out.cx = +E.cx; out.cy = +E.cy; }
    $('tOut').value = JSON.stringify({ zoomerEnd: out }, null, 1);
    try { localStorage.setItem(KEY, JSON.stringify(E)); } catch {}
  };
  for (const [k, id] of fields) $('t' + id).addEventListener('input', (e) => { E[k] = Number(e.target.value); sync(); });
  $('tType').addEventListener('input', (e) => { E.type = e.target.value; sync(); });
  $('bReset').addEventListener('click', () => { Object.assign(E, ZOOMER_END); sync(); });
  $('bPlay').addEventListener('click', () => play(Math.max(0, Math.min(190, Number($('tFrom').value) || 0))));
  $('bStop').addEventListener('click', () => stop());
  let pending = 0;
  $('tScrub').addEventListener('input', (e) => {
    const sec = Number(e.target.value); $('vScrub').textContent = sec.toFixed(1);
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(() => { stop(); document.body.classList.remove('ended'); document.body.classList.add('playing'); scrub(sec); });
  });
  $('bCopy').addEventListener('click', () => navigator.clipboard?.writeText($('tOut').value));
  $('vScrub').textContent = Number($('tScrub').value).toFixed(1);
  sync();
}
