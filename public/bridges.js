// Bridges. The road data only has a centreline across the river, so the road ribbon would follow the
// terrain down into the water. Here each bridge road (bridge: true in roads.json) gets a level deck
// between its banks, which the road ribbon and vehicles ride on, plus a concrete slab, barriers and
// piers. Also builds the old covered bridge beside the Darlings Island Bridge (data/bridges.json,
// fitted to its roof in the LiDAR by scripts/roads.mjs).
import * as THREE from "three";

const EXT = 15;       // the deck can carry on this far past each end of the bridge line, m
const STEP = 2;       // sample spacing along the deck, m

// Deck centrelines and heights. deckAt(u, v) is the deck surface height there, or -Infinity off the deck.
export function makeDecks(bridgeRoads, heightAt) {
  const decks = [];
  for (const r of bridgeRoads) {
    const p = r.pts;
    if (p.length < 2) continue;
    const dir = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
    const d0 = dir(p[1], p[0]), d1 = dir(p[p.length - 2], p[p.length - 1]);
    // Bank height at each end: the highest ground just past it.
    const bank = (q, d) => Math.max(...[0, 3, 6, 9, 12, 15].map((s) => heightAt(q[0] + d[0] * s, q[1] + d[1] * s)));
    const hA = bank(p[0], d0), hB = bank(p[p.length - 1], d1);
    // A covered bridge ends at its portals; other decks may carry on over low ground at the ends.
    const ext = r.bridge === "covered" ? 0 : r.driveway ? 4 : EXT;
    const line = [[p[0][0] + d0[0] * ext, p[0][1] + d0[1] * EXT], ...p, [p[p.length - 1][0] + d1[0] * ext, p[p.length - 1][1] + d1[1] * ext]];
    // Resample with arc length.
    const pts = [{ u: line[0][0], v: line[0][1], s: 0 }];
    let s = 0;
    for (let i = 1; i < line.length; i++) {
      const [u0, v0] = line[i - 1], [u1, v1] = line[i], len = Math.hypot(u1 - u0, v1 - v0);
      if (len < 0.01) continue;
      const n = Math.max(1, Math.ceil(len / STEP));
      for (let k = 1; k <= n; k++) pts.push({ u: u0 + ((u1 - u0) * k) / n, v: v0 + ((v1 - v0) * k) / n, s: s + (len * k) / n });
      s += len;
    }
    const L = s;
    for (const q of pts) q.h = hA + ((hB - hA) * q.s) / L;
    const hw = r.halfWidth + 0.9; // carriageway plus the barriers
    let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
    for (const q of pts) { minU = Math.min(minU, q.u); maxU = Math.max(maxU, q.u); minV = Math.min(minV, q.v); maxV = Math.max(maxV, q.v); }
    decks.push({ pts, hw, roadHw: r.halfWidth, covered: r.bridge === "covered", box: [minU - hw, minV - hw, maxU + hw, maxV + hw] });
  }
  function deckAt(u, v) {
    let best = -Infinity;
    for (const d of decks) {
      const [a, b, c, e] = d.box;
      if (u < a || v < b || u > c || v > e) continue;
      const P = d.pts;
      for (let i = 1; i < P.length; i++) {
        const p0 = P[i - 1], p1 = P[i], du = p1.u - p0.u, dv = p1.v - p0.v;
        const t = Math.max(0, Math.min(1, ((u - p0.u) * du + (v - p0.v) * dv) / (du * du + dv * dv || 1)));
        if (Math.hypot(u - p0.u - t * du, v - p0.v - t * dv) <= d.hw) best = Math.max(best, p0.h + (p1.h - p0.h) * t);
      }
    }
    return best;
  }
  return { decks, deckAt };
}

// Geometry helpers: all faces go into one array of positions plus a colour per vertex.
function builder() {
  const pos = [], col = [];
  const tri = (a, b, c, colour) => { pos.push(...a, ...b, ...c); for (let k = 0; k < 3; k++) col.push(colour.r, colour.g, colour.b); };
  const quad = (a, b, c, d, colour) => { tri(a, b, c, colour); tri(a, c, d, colour); };
  // A beam following a path: cross-section from offset o0 to o1 (m, left of travel) and y0 to y1
  // relative to each point's height. Faces on all four sides, plus end caps.
  function beam(P, nrm, o0, o1, y0, y1, colour, toX, toZ) {
    const at = (i, o, y) => [toX(P[i].u + nrm[i][0] * o), P[i].h + y, toZ(P[i].v + nrm[i][1] * o)];
    for (let i = 0; i < P.length - 1; i++) {
      const j = i + 1;
      quad(at(i, o0, y1), at(i, o1, y1), at(j, o1, y1), at(j, o0, y1), colour); // top
      quad(at(i, o1, y0), at(i, o0, y0), at(j, o0, y0), at(j, o1, y0), colour); // bottom
      quad(at(i, o0, y0), at(i, o0, y1), at(j, o0, y1), at(j, o0, y0), colour); // side at o0
      quad(at(i, o1, y1), at(i, o1, y0), at(j, o1, y0), at(j, o1, y1), colour); // side at o1
    }
    const n = P.length - 1;
    quad(at(0, o0, y0), at(0, o1, y0), at(0, o1, y1), at(0, o0, y1), colour);
    quad(at(n, o1, y0), at(n, o0, y0), at(n, o0, y1), at(n, o1, y1), colour);
  }
  // Axis-aligned box rotated about the vertical by ang, centred at (x, z) from y0 to y1.
  function box(x, z, ang, hx, hz, y0, y1, colour) {
    const c = Math.cos(ang), s = Math.sin(ang);
    const p = (a, b, y) => [x + a * c - b * s, y, z + a * s + b * c];
    const A = p(-hx, -hz, 0), B = p(hx, -hz, 0), C = p(hx, hz, 0), D = p(-hx, hz, 0);
    const up = (q) => [q[0], y1, q[2]], dn = (q) => [q[0], y0, q[2]];
    quad(up(A), up(D), up(C), up(B), colour);
    quad(dn(A), dn(B), dn(C), dn(D), colour);
    quad(dn(A), up(A), up(B), dn(B), colour);
    quad(dn(B), up(B), up(C), dn(C), colour);
    quad(dn(C), up(C), up(D), dn(D), colour);
    quad(dn(D), up(D), up(A), dn(A), colour);
  }
  function geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
  return { tri, quad, beam, box, geometry };
}

const srgb = (hex) => new THREE.Color(hex);

export function makeBridgeMeshes({ decks, covered = [], heightAt, toX, toZ, waterLevel, lift }) {
  const B = builder();
  const concrete = srgb(0xa8a59d), concreteDark = srgb(0x86837c), rail = srgb(0xb9b6ae);
  for (const d of decks) {
    if (d.covered) continue; // built below
    // Only the part that actually stands clear of the ground (plus a little) gets a structure.
    const P = d.pts, clear = P.map((q) => q.h - heightAt(q.u, q.v) > 0.6);
    let first = clear.indexOf(true), last = clear.lastIndexOf(true);
    if (first < 0) continue;
    first = Math.max(0, first - 3); last = Math.min(P.length - 1, last + 3);
    const S = P.slice(first, last + 1);
    const nrm = S.map((p, i) => {
      const a = S[Math.max(0, i - 1)], b = S[Math.min(S.length - 1, i + 1)], l = Math.hypot(b.u - a.u, b.v - a.v) || 1;
      return [-(b.v - a.v) / l, (b.u - a.u) / l];
    });
    const hw = d.roadHw;
    // Slab under the road surface, with a thin overhang.
    B.beam(S, nrm, -hw - 1.0, hw + 1.0, -1.1, lift - 0.03, concreteDark, toX, toZ);
    // Concrete barriers either side.
    for (const side of [-1, 1]) {
      const o0 = side * (hw + 0.45), o1 = side * (hw + 0.95);
      B.beam(S, nrm, Math.min(o0, o1), Math.max(o0, o1), lift - 0.05, lift + 0.85, rail, toX, toZ);
    }
    // Piers about every 20 m where the deck is over water or low ground: two columns and a cap.
    const span = S[S.length - 1].s - S[0].s, nPiers = Math.max(1, Math.round(span / 20) - 1);
    for (let k = 1; k <= nPiers; k++) {
      const s = S[0].s + (span * k) / (nPiers + 1);
      const i = S.findIndex((q) => q.s >= s);
      if (i < 0) continue;
      const q = S[i], [nu, nv] = nrm[i];
      const ground = Math.min(heightAt(q.u, q.v), waterLevel) - 3;
      if (q.h - heightAt(q.u, q.v) < 2) continue;
      const ang = Math.atan2(nv, nu);
      for (const o of [-hw * 0.6, hw * 0.6]) B.box(toX(q.u + nu * o), toZ(q.v + nv * o), ang, 0.55, 0.55, ground, q.h - 1.6, concrete);
      B.box(toX(q.u), toZ(q.v), ang, hw * 0.6 + 0.9, 0.6, q.h - 1.6, q.h - 1.1, concrete);
    }
  }

  // Covered bridge: board walls, a gable roof, open portals at each end, and a stone pier mid-river.
  // The material is double-sided, so each wall and roof face is drawn once.
  const wall = srgb(0x7b3326), wallDark = srgb(0x5a251c), roof = srgb(0x9ea4a7), floor = srgb(0x6e5a44), stone = srgb(0x8c867b);
  for (const c of covered) {
    const [au, av] = c.a, [bu, bv] = c.b;
    const len = Math.hypot(bu - au, bv - av), du = (bu - au) / len, dv = (bv - av) / len, nu = -dv, nv = du;
    // Floor at the deck height vehicles use (from the OpenStreetMap crossing), if there is one.
    const cd = decks.find((d) => d.covered && Math.hypot(d.pts[0].u - au, d.pts[0].v - av) + Math.hypot(d.pts[0].u - bu, d.pts[0].v - bv) < len + 6);
    const deck = cd ? cd.pts.reduce((s, q) => s + q.h, 0) / cd.pts.length : c.deck, ridge = c.ridge, eave = deck + Math.max(3.8, (ridge - deck) * 0.62);
    const halfW = c.width / 2 - 0.6; // walls inside the roof overhang
    const P = [{ u: au, v: av, h: deck, s: 0 }, { u: bu, v: bv, h: deck, s: len }];
    const nrm = [[nu, nv], [nu, nv]];
    B.beam(P, nrm, -halfW, halfW, -0.6, 0, floor, toX, toZ);
    for (const side of [-1, 1]) {
      const o = side * halfW;
      B.beam(P, nrm, Math.min(o, o - side * 0.15), Math.max(o, o - side * 0.15), 0, eave - deck, wall, toX, toZ);
      // Daylight slot under the eaves along each side.
      const s0 = o + side * 0.02, s1 = o - side * 0.18;
      B.beam(P, nrm, Math.min(s0, s1), Math.max(s0, s1), eave - deck - 0.5, eave - deck - 0.38, wallDark, toX, toZ);
    }
    // Gable ends above the portal opening, and the roof.
    const pt = (s, o, y) => [toX(au + du * s + nu * o), y, toZ(av + dv * s + nv * o)];
    const over = 0.6, oh = c.width / 2;
    for (const s of [0, len]) {
      const portalTop = deck + 4.3;
      B.quad(pt(s, -halfW, portalTop), pt(s, halfW, portalTop), pt(s, halfW, eave), pt(s, -halfW, eave), wall);
      B.tri(pt(s, -halfW, eave), pt(s, halfW, eave), pt(s, 0, ridge - 0.15), wall);
    }
    const roofEave = eave - (ridge - eave) * (over / halfW) * 0.5;
    for (const side of [-1, 1]) {
      const a = pt(-over, side * oh, roofEave), b = pt(len + over, side * oh, roofEave);
      const r0 = pt(-over, 0, ridge), r1 = pt(len + over, 0, ridge);
      B.quad(a, b, r1, r0, roof);
    }
    // Stone abutments at the banks and a pier in the middle.
    const ang = Math.atan2(dv, du);
    const mid = [au + du * len * 0.5, av + dv * len * 0.5];
    const bed = Math.min(heightAt(mid[0], mid[1]), waterLevel) - 3;
    B.box(toX(mid[0]), toZ(mid[1]), ang, 1.2, halfW + 0.3, bed, deck - 0.6, stone);
    for (const s of [0, len]) {
      const q = [au + du * s, av + dv * s];
      B.box(toX(q[0]), toZ(q[1]), ang, 1.0, halfW + 0.4, Math.min(heightAt(q[0], q[1]), waterLevel) - 3, deck - 0.6, stone);
    }
  }
  const mesh = new THREE.Mesh(B.geometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, side: THREE.DoubleSide }));
  mesh.name = "bridges";
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
