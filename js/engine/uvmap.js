// uvmap.js — REMASTER ONLY: per-object texture mappings for the two ARSE scenes, computed per pixel.
//
// The original textures dildo.bin (contlogo, Tim's reader: UVs from the vertex's +0xc/+0x10, which are
// the normal's x and y) and neuron.bin (rogplay, Jace's reader: the file's +0x18/+0x1c) with UVs that do
// not fit the meshes; Trepaan's Phlubby Gnome (Ambience 2000) re-used both scenes with the texturing
// fixed. These mappings were chosen by eye in work/inspect/objects.html (2026-11-30): per object a
// projection about the object's own bounding box, evaluated PER PIXEL in the backend's mapping shader
// (backend-gl.js mapNext), so poles and seams carry no interpolation artefacts.
// `sub`/`lv`/`weld`: the mesh up-rez (engine/subdivide.js), built once per object: PN triangles from the
// file's own vertex normals (+0xc..+0x17), the corners unmoved; drawn by the same mapping shader.
// Only engine/show.js's `remaster` mode reaches this file; the verified port never does.
import { subdivide } from './subdivide.js';

/** scene → object number (1-based, as in the inspector) → mapping. */
export const REMASTER_UV = {
  'scenes/neuron.bin': {
    1: { map: 'sphere', axis: 'y', flipAxis: false, su: 3, sv: 3, ou: 0, ov: 0, fu: false, fv: false, sub: 'pn', lv: 2, weld: true },
    2: { map: 'cube', axis: 'y', flipAxis: false, su: 1, sv: 1, ou: 0, ov: 0, fu: false, fv: false, sub: 'none', lv: 1, weld: true },
    // 3..10: the cones, all as object 3 (chosen 2026-12-01)
    ...Object.fromEntries([3, 4, 5, 6, 7, 8, 9, 10].map((i) => [i, { map: 'cone', axis: 'x', flipAxis: false, su: 2, sv: 5, ou: 0, ov: 0, fu: false, fv: false, sub: 'pn', lv: 2, weld: true }])),
  },
  // dildo.bin sits inside a sphere: spherical about z, repeated 5x (chosen 2026-11-30); PN x2 (2026-12-01)
  'scenes/dildo.bin': {
    1: { map: 'sphere', axis: 'z', flipAxis: false, su: 5, sv: 5, ou: 0, ov: 0, fu: false, fv: false, sub: 'pn', lv: 2, weld: true },
  },
};

const MODE = { sphere: 1, cylinder: 2, cone: 3, cube: 5 };
const AX = { x: 0, y: 1, z: 2 };

/** The shader parameters for object `objIndex` (0-based) of `scene`, whose vertices are 32-byte records
 *  at `verts` in `dv` (position at +0). Cached on the object. Returns null for a mapping not handled. */
const cache = new Map();   // "scene#object" → params: the up-rez is built once per page, not per show
export function mappingFor(sceneName, objIndex, obj, dv) {
  const m = REMASTER_UV[sceneName]?.[objIndex + 1];
  if (!m || !MODE[m.map]) return null;
  const key = sceneName + '#' + objIndex;
  if (cache.has(key)) return cache.get(key);
  const r = build(m, obj, dv);
  cache.set(key, r);
  return r;
}
/** At page load: build every object's params (the PN up-rez of dildo.bin takes ~0.1 s), so the first
 *  frame of a scene does not. scenes: [name, objects, DataView] from either ARSE reader. */
export function warmMappings(scenes) {
  for (const [name, objects, dv] of scenes) objects.forEach((o, i) => mappingFor(name, i, o, dv));
}
function build(m, obj, dv) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], P = [];
  for (let i = 0; i < obj.nverts; i++) {
    const a = obj.verts + i * 32; const p = [dv.getFloat32(a, true), dv.getFloat32(a + 4, true), dv.getFloat32(a + 8, true)];
    P.push(p); for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  }
  const a = AX[m.axis], ctr = lo.map((l, k) => (l + hi[k]) / 2);
  const hRange = m.flipAxis ? [-(hi[a] - ctr[a]), -(lo[a] - ctr[a])] : [lo[a] - ctr[a], hi[a] - ctr[a]];
  const apex = ctr.slice(); apex[a] += m.flipAxis ? lo[a] - ctr[a] : hi[a] - ctr[a];
  const dmax = Math.max(...P.map((p) => Math.hypot(p[0] - apex[0], p[1] - apex[1], p[2] - apex[2]))) || 1;
  let mesh = null;
  if (m.sub && m.sub !== 'none') {
    const N = [], T = [], J = [], F = [], faces = obj.faces ?? obj.idx;
    for (let i = 0; i < obj.nverts; i++) { const a = obj.verts + i * 32; N.push([dv.getFloat32(a + 0xc, true), dv.getFloat32(a + 0x10, true), dv.getFloat32(a + 0x14, true)]); T.push([0, 0]); J.push([0, 0]); }
    for (let f = 0; f < obj.nfaces; f++) F.push([0, 1, 2].map((k) => dv.getUint16(faces + (f * 3 + k) * 2, true)));
    const g = subdivide({ P, N, T, J, F }, m.sub, m.lv ?? 1, m.weld ?? true);
    mesh = { pos: new Float32Array(g.P.flat()), idx: new Uint32Array(g.F.flat()), nverts: g.P.length };
  }
  return ({ mode: MODE[m.map], axis: a, flip: m.flipAxis ? -1 : 1, ctr, hRange, apex, dmax, lo, hi, rep: [m.su, m.sv], off: [m.ou, m.ov], flipUV: [m.fu ? 1 : 0, m.fv ? 1 : 0], mesh });
}
