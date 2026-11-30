// uvmap.js — REMASTER ONLY: per-object texture mappings for the two ARSE scenes, computed per pixel.
//
// The original textures dildo.bin (contlogo, Tim's reader: UVs from the vertex's +0xc/+0x10, which are
// the normal's x and y) and neuron.bin (rogplay, Jace's reader: the file's +0x18/+0x1c) with UVs that do
// not fit the meshes; Trepaan's Phlubby Gnome (Ambience 2000) re-used both scenes with the texturing
// fixed. These mappings were chosen by eye in work/inspect/objects.html (2026-11-30): per object a
// projection about the object's own bounding box, evaluated PER PIXEL in the backend's mapping shader
// (backend-gl.js mapNext), so poles and seams carry no interpolation artefacts.
// Only engine/show.js's `remaster` mode reaches this file; the verified port never does.

/** scene → object number (1-based, as in the inspector) → mapping. */
export const REMASTER_UV = {
  'scenes/neuron.bin': {
    1: { map: 'sphere', axis: 'y', flipAxis: false, su: 3, sv: 3, ou: 0, ov: 0, fu: false, fv: false },
    2: { map: 'cube', axis: 'y', flipAxis: false, su: 1, sv: 1, ou: 0, ov: 0, fu: false, fv: false },
    // 3..10: the cones, all as object 3 (chosen 2026-11-30)
    ...Object.fromEntries([3, 4, 5, 6, 7, 8, 9, 10].map((i) => [i, { map: 'cone', axis: 'x', flipAxis: false, su: 2, sv: 2, ou: 0, ov: 0, fu: false, fv: false }])),
  },
  // dildo.bin sits inside a sphere: spherical about z, repeated 5x (chosen 2026-11-30)
  'scenes/dildo.bin': {
    1: { map: 'sphere', axis: 'z', flipAxis: false, su: 5, sv: 5, ou: 0, ov: 0, fu: false, fv: false },
  },
};

const MODE = { sphere: 1, cylinder: 2, cone: 3, cube: 5 };
const AX = { x: 0, y: 1, z: 2 };

/** The shader parameters for object `objIndex` (0-based) of `scene`, whose vertices are 32-byte records
 *  at `verts` in `dv` (position at +0). Cached on the object. Returns null for a mapping not handled. */
export function mappingFor(sceneName, objIndex, obj, dv) {
  const m = REMASTER_UV[sceneName]?.[objIndex + 1];
  if (!m || !MODE[m.map]) return null;
  if (obj._uvmap) return obj._uvmap;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], P = [];
  for (let i = 0; i < obj.nverts; i++) {
    const a = obj.verts + i * 32; const p = [dv.getFloat32(a, true), dv.getFloat32(a + 4, true), dv.getFloat32(a + 8, true)];
    P.push(p); for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  }
  const a = AX[m.axis], ctr = lo.map((l, k) => (l + hi[k]) / 2);
  const hRange = m.flipAxis ? [-(hi[a] - ctr[a]), -(lo[a] - ctr[a])] : [lo[a] - ctr[a], hi[a] - ctr[a]];
  const apex = ctr.slice(); apex[a] += m.flipAxis ? lo[a] - ctr[a] : hi[a] - ctr[a];
  const dmax = Math.max(...P.map((p) => Math.hypot(p[0] - apex[0], p[1] - apex[1], p[2] - apex[2]))) || 1;
  return (obj._uvmap = { mode: MODE[m.map], axis: a, flip: m.flipAxis ? -1 : 1, ctr, hRange, apex, dmax, lo, hi, rep: [m.su, m.sv], off: [m.ou, m.ov], flipUV: [m.fu ? 1 : 0, m.fv ? 1 : 0] });
}
