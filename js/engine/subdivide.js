// subdivide.js — REMASTER ONLY: mesh up-rez for the two ARSE scenes (and work/inspect/objects.js, where
// the settings were chosen). Geometry only: nothing in the port's path calls this.
// One level splits every triangle into four at its edge midpoints. A midpoint vertex is shared by the
// triangles that share the edge's two VERTEX INDICES (so a split vertex — same point, two normals — gives
// two midpoints at the same place, keeping hard edges hard). Attributes (normal, both UV pairs) are the
// endpoints' mean; the position is:
//   flat  the straight midpoint (more triangles, same shape: for the texture mapping only)
//   pn    the midpoint of the PN-triangle edge curve (Vlachos et al. 2001): the cubic through both ends
//         whose tangents lie in each end's tangent plane, mid = (P0+P1)/2 + ((P0−P1)·n1 + (P1−P0)·n0... )
//         — exactly (P0 + 3·b210 + 3·b120 + P1)/8 with b210 = (2P0+P1 − ((P1−P0)·n0) n0)/3. The original
//         corners stay put; the shape bulges along the normals. 'weld': the normals that bend the
//         curve are averaged per POINT, so both sides of a split edge bend alike (no cracks).
//   loop  Loop subdivision on the welded mesh (approximating: corners move, the shape smooths and shrinks)
const keyOf = (p) => p.map((x) => Math.round(x * 1e3)).join(',');
const norm3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
export function subdivideOnce(g, mode, weld) {
  const P = g.P.slice(), N = g.N.slice(), T = g.T.slice(), J = g.J.slice(), F = [];
  // welded point ids and per-point mean normals
  const ids = new Map(), wid = g.P.map((p) => { const k = keyOf(p); if (!ids.has(k)) ids.set(k, ids.size); return ids.get(k); });
  const WN = Array.from({ length: ids.size }, () => [0, 0, 0]);
  g.N.forEach((n, v) => { const w = WN[wid[v]]; w[0] += n[0]; w[1] += n[1]; w[2] += n[2]; });
  const WNn = WN.map(norm3);
  const bendN = (v) => (weld ? WNn[wid[v]] : norm3(g.N[v]));
  // Loop: welded positions, edge -> opposite welded vertices, vertex -> welded neighbours
  let loopEdge = null, loopVert = null;
  if (mode === 'loop') {
    const WP = Array.from({ length: ids.size }); g.P.forEach((p, v) => { WP[wid[v]] = p; });
    const edges = new Map(), nb = Array.from({ length: ids.size }, () => new Set());
    const ek = (a, b) => (a < b ? a + ':' + b : b + ':' + a);
    for (const t of g.F) { const w = t.map((v) => wid[v]); for (let k = 0; k < 3; k++) { const a = w[k], b = w[(k + 1) % 3], c = w[(k + 2) % 3]; if (a === b) continue; const e = ek(a, b); (edges.get(e) ?? edges.set(e, []).get(e)).push(c); nb[a].add(b); nb[b].add(a); } }
    const boundary = new Map();
    for (const [e, opp] of edges) if (opp.length === 1) { const [a, b] = e.split(':').map(Number); (boundary.get(a) ?? boundary.set(a, []).get(a)).push(b); (boundary.get(b) ?? boundary.set(b, []).get(b)).push(a); }
    loopEdge = (a, b) => {
      const opp = edges.get(ek(a, b)) ?? [];
      const pa = WP[a], pb = WP[b];
      if (opp.length !== 2) return pa.map((x, k) => (x + pb[k]) / 2);
      const pc = WP[opp[0]], pd = WP[opp[1]];
      return pa.map((x, k) => 0.375 * (x + pb[k]) + 0.125 * (pc[k] + pd[k]));
    };
    const moved = WP.map((p, v) => {
      const bn = boundary.get(v);
      if (bn) { if (bn.length !== 2) return p; const [a, b] = bn.map((u) => WP[u]); return p.map((x, k) => 0.75 * x + 0.125 * (a[k] + b[k])); }
      const n = nb[v].size; if (n < 3) return p;
      const beta = n === 3 ? 3 / 16 : 3 / (8 * n); const s = [0, 0, 0]; for (const u of nb[v]) for (let k = 0; k < 3; k++) s[k] += WP[u][k];
      return p.map((x, k) => (1 - n * beta) * x + beta * s[k]);
    });
    loopVert = (v) => moved[wid[v]];
    for (let v = 0; v < P.length; v++) P[v] = loopVert(v);
  }
  const mids = new Map();
  const mid = (a, b) => {
    const key = a < b ? a + ':' + b : b + ':' + a;
    if (mids.has(key)) return mids.get(key);
    const pa = g.P[a], pb = g.P[b];
    let p;
    if (mode === 'pn') {
      const na = bendN(a), nb_ = bendN(b), d = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
      const wa = d[0] * na[0] + d[1] * na[1] + d[2] * na[2], wb = -(d[0] * nb_[0] + d[1] * nb_[1] + d[2] * nb_[2]);
      const b210 = pa.map((x, k) => (2 * x + pb[k] - wa * na[k]) / 3), b120 = pb.map((x, k) => (2 * x + pa[k] - wb * nb_[k]) / 3);
      p = pa.map((x, k) => (x + 3 * b210[k] + 3 * b120[k] + pb[k]) / 8);
    } else if (mode === 'loop') p = loopEdge(wid[a], wid[b]);
    else p = pa.map((x, k) => (x + pb[k]) / 2);
    const i = P.length;
    P.push(p); N.push(norm3(g.N[a].map((x, k) => x + g.N[b][k]))); T.push([(g.T[a][0] + g.T[b][0]) / 2, (g.T[a][1] + g.T[b][1]) / 2]); J.push([(g.J[a][0] + g.J[b][0]) / 2, (g.J[a][1] + g.J[b][1]) / 2]);
    mids.set(key, i); return i;
  };
  for (const [a, b, c] of g.F) { const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a); F.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]); }
  return { P, N, T, J, F };
}
/** g = {P, N, T, J, F} (arrays of [x,y,z] / [u,v] / [a,b,c]); `levels` times subdivideOnce. */
export function subdivide(g, mode, levels, weld = true) {
  if (!mode || mode === 'none') return g;
  for (let l = 0; l < levels; l++) g = subdivideOnce(g, mode, weld);
  return g;
}
