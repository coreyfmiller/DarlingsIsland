// Road centrelines for drive mode: NB Road Network (GeoNB_Basemap_NBRN layer 1), already cached by
// farmland.mjs. Writes public/data/roads.json: [{ name, speed (km/h or null), paved, lanes,
// bridge (true on bridge structures), pts: [[u, v], ...] }] in local metres like the other data files.
//
// The NBRN line along the raised causeway at the start of Darlings Island Road follows an older
// alignment, 8-20 m west of where the road is now. There the line is moved onto the crest of the
// embankment found in the LiDAR terrain (public/data/terrain.bin, so run build.mjs first).
import fs from "node:fs";
import path from "node:path";
import { ROOT, toNB } from "./config.mjs";
import { queryGeoNB, toLocal } from "./raster.mjs";
const roads = await queryGeoNB("GeoNB_Basemap_NBRN/MapServer/1", "1=1", "roads.json");
const clean = (s) => (s && s !== "None" && s !== "null" ? s : null);
const title = (s) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

// Terrain heights (2 m grid, cm) for snapping to the embankment.
const meta = JSON.parse(fs.readFileSync(path.join(ROOT, "public", "data", "meta.json"), "utf8"));
const { cols: TC, rows: TR, step: TS } = meta.terrain;
const terrain = new Uint16Array(fs.readFileSync(path.join(ROOT, "public", "data", "terrain.bin")).buffer.slice(0));
const hAt = (u, v) => {
  const x = Math.min(Math.max(u / TS, 0), TC - 1.001), y = Math.min(Math.max(v / TS, 0), TR - 1.001);
  const i = Math.floor(x), j = Math.floor(y), tx = x - i, ty = y - j, g = (a, b) => terrain[b * TC + a] / 100;
  return (g(i, j) * (1 - tx) + g(i + 1, j) * tx) * (1 - ty) + (g(i, j + 1) * (1 - tx) + g(i + 1, j + 1) * tx) * ty;
};

// Causeway: Darlings Island Road between the bridge and the junction at the mainland end (local v).
const CAUSEWAY = { name: "DARLINGS ISLAND Road", vMin: 5560, vMax: 6620 };
const SEARCH = 20; // metres either side of the line
const nearEnd = ([, v]) => v < CAUSEWAY.vMin + 80 || v > CAUSEWAY.vMax - 80;
function snapToCrest(pts) {
  // Resample at 4 m.
  const P = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [u0, v0] = pts[i - 1], [u1, v1] = pts[i], n = Math.max(1, Math.round(Math.hypot(u1 - u0, v1 - v0) / 4));
    for (let k = 1; k <= n; k++) P.push([u0 + ((u1 - u0) * k) / n, v0 + ((v1 - v0) * k) / n]);
  }
  const nrm = P.map((p, i) => {
    const a = P[Math.max(0, i - 2)], b = P[Math.min(P.length - 1, i + 2)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
  });
  // Offset to the middle of the flat top of the embankment (heights averaged over 7 m across).
  const raw = P.map((p, i) => {
    if (p[1] < CAUSEWAY.vMin || p[1] > CAUSEWAY.vMax) return 0;
    const [nu, nv] = nrm[i], prof = [];
    for (let o = -SEARCH - 3; o <= SEARCH + 3; o++) prof.push(hAt(p[0] + nu * o, p[1] + nv * o));
    let best = -1e9, lo = 1e9;
    const sm = [];
    for (let o = -SEARCH; o <= SEARCH; o++) {
      let s = 0;
      for (let d = -3; d <= 3; d++) s += prof[o + d + SEARCH + 3];
      sm.push(s / 7);
      best = Math.max(best, s / 7);
      lo = Math.min(lo, prof[o + SEARCH + 3]);
    }
    if (best - lo < 1) return 0; // no embankment here
    let sum = 0, n = 0;
    sm.forEach((h, k) => { if (h >= best - 0.15) { sum += k - SEARCH; n++; } });
    return sum / n;
  });
  // Smooth along the road (about 40 m) so the line doesn't wobble.
  const off = raw.map((_, i) => {
    let s = 0, n = 0;
    for (let k = -5; k <= 5; k++) { const j = i + k; if (j >= 0 && j < raw.length) { s += raw[j]; n++; } }
    // Taper to nothing over the last 24 m at the bridge and the junction so the line still meets them.
    const t0 = nearEnd(P[0]) ? i / 6 : 1, t1 = nearEnd(P[P.length - 1]) ? (raw.length - 1 - i) / 6 : 1;
    return (s / n) * Math.min(1, t0, t1);
  });
  const out = P.map((p, i) => [p[0] + nrm[i][0] * off[i], p[1] + nrm[i][1] * off[i]]);
  const moved = Math.max(...off.map(Math.abs));
  return { pts: out.filter((_, i) => i % 2 === 0 || i === out.length - 1), moved };
}

const out = [];
const joins = new Map(); // where two causeway segments meet: both use the first one's moved point
for (const f of roads) {
  const a = f.attributes;
  const street = clean(a.Formatted_Street_Name) ?? clean(a.Left_Street_Name);
  const route = clean(a.Route_Number_1);
  const name = street ? title(street) : route ? `Route ${route}` : null;
  const speed = [a.Speed_Restrictions_Both, a.Speed_Restrictions_Left, a.Speed_Restrictions_Right].find((s) => s > 0) ?? null;
  const bridge = clean(a.Struc_Type) === "Bridge";
  for (const p of f.geometry?.paths ?? []) {
    let pts = p.map(toLocal);
    if (street === CAUSEWAY.name && !bridge && pts.some(([, v]) => v > CAUSEWAY.vMin && v < CAUSEWAY.vMax)) {
      const key = (q) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`;
      const ends = [key(pts[0]), key(pts[pts.length - 1])];
      const s = snapToCrest(pts);
      ends.forEach((k, e) => {
        const i = e ? s.pts.length - 1 : 0;
        if (joins.has(k)) s.pts[i] = joins.get(k); else joins.set(k, s.pts[i]);
      });
      console.log(`causeway segment ${a.OBJECTID}: moved up to ${s.moved.toFixed(1)} m onto the embankment`);
      pts = s.pts;
    }
    out.push({
      name, speed, lanes: a.Number_Of_Lanes > 0 ? a.Number_Of_Lanes : 2,
      paved: clean(a.Paved_Status) === "Paved",
      ...(bridge ? { bridge: true } : {}),
      pts: pts.map(([u, v]) => [+u.toFixed(1), +v.toFixed(1)]),
    });
  }
}
fs.writeFileSync(path.join(ROOT, "public", "data", "roads.json"), JSON.stringify(out));
console.log(`roads.json: ${out.length} road lines, ${out.filter((r) => r.name).length} named, ${out.filter((r) => r.bridge).length} bridge`);

// The old covered bridge just west of the Darlings Island Bridge isn't in the road or building data.
// Its roof shows in the LiDAR surface (cache/dsm.f32, 1 m) as a ridge about 6 m above the deck; fit
// a box to it. Writes public/data/bridges.json: { covered: [{ a, b, width, deck, ridge }] }.
const dsmFile = path.join(ROOT, "cache", "dsm.f32");
const covered = [];
if (fs.existsSync(dsmFile)) {
  const W1 = meta.extent.width, fd = fs.openSync(dsmFile, "r");
  const BOX = { u0: 2084, u1: 2104, v0: 5550, v1: 5600 }; // around the roof, clear of the road bridge
  const cells = [];
  for (let v = BOX.v0; v <= BOX.v1; v++) {
    const buf = Buffer.alloc((BOX.u1 - BOX.u0 + 1) * 4);
    fs.readSync(fd, buf, 0, buf.length, (v * W1 + BOX.u0) * 4);
    const row = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
    row.forEach((h, k) => { if (h > 9.5 && h < 13.5 && hAt(BOX.u0 + k, v) < 3) cells.push([BOX.u0 + k + 0.5, v + 0.5, h]); });
  }
  fs.closeSync(fd);
  if (cells.length > 100) {
    // Principal axis of the roof cells.
    const n = cells.length, mu = cells.reduce((s, c) => s + c[0], 0) / n, mv = cells.reduce((s, c) => s + c[1], 0) / n;
    let suu = 0, svv = 0, suv = 0;
    for (const [u, v] of cells) { suu += (u - mu) ** 2; svv += (v - mv) ** 2; suv += (u - mu) * (v - mv); }
    const ang = 0.5 * Math.atan2(2 * suv, suu - svv), du = Math.cos(ang), dv = Math.sin(ang);
    const along = cells.map(([u, v]) => (u - mu) * du + (v - mv) * dv).sort((a, b) => a - b);
    const across = cells.map(([u, v]) => Math.abs(-(u - mu) * dv + (v - mv) * du)).sort((a, b) => a - b);
    const lo = along[Math.floor(n * 0.01)], hi = along[Math.floor(n * 0.99)];
    const ridge = cells.map((c) => c[2]).sort((a, b) => a - b)[Math.floor(n * 0.95)];
    let a = [mu + du * lo, mv + dv * lo], b = [mu + du * hi, mv + dv * hi];
    // OpenStreetMap maps the crossing (bridge=covered); its ends are where the old lanes meet the
    // portals, so use them when they're close to the LiDAR fit.
    const osmFile = path.join(ROOT, "cache", "osm-driveways.json");
    const way = fs.existsSync(osmFile) && JSON.parse(fs.readFileSync(osmFile, "utf8")).elements
      .filter((w) => w.tags?.bridge === "covered" && w.geometry?.length >= 2)
      .map((w) => [w.geometry[0], w.geometry[w.geometry.length - 1]].map((p) => toLocal(toNB.forward([p.lon, p.lat]))))
      .find(([p, q]) => Math.min(Math.hypot(p[0] - a[0], p[1] - a[1]), Math.hypot(q[0] - a[0], q[1] - a[1])) < 12);
    if (way) {
      const [p, q] = way, swap = Math.hypot(p[0] - a[0], p[1] - a[1]) > Math.hypot(q[0] - a[0], q[1] - a[1]);
      [a, b] = swap ? [q, p] : [p, q];
      console.log("covered bridge ends taken from OpenStreetMap");
    }
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    // Deck at the banks: the highest ground just beyond each end.
    const eu = (b[0] - a[0]) / len, ev = (b[1] - a[1]) / len;
    const bank = ([u, v], s) => Math.max(...[2, 4, 6, 8].map((d) => hAt(u + eu * d * s, v + ev * d * s)));
    const deck = Math.min(ridge - 5, Math.max(ridge - 7.5, bank(a, -1), bank(b, 1)));
    covered.push({
      a: a.map((x) => +x.toFixed(1)), b: b.map((x) => +x.toFixed(1)),
      // Roof width from the median distance off the axis (a quarter of the width for an even spread).
      width: +Math.min(9, Math.max(5, 4 * across[Math.floor(n / 2)])).toFixed(1), deck: +deck.toFixed(2), ridge: +ridge.toFixed(2),
    });
    console.log(`covered bridge: ${len.toFixed(0)} m long, roof ${covered[0].width} m wide, deck ${deck.toFixed(1)} m, ridge ${ridge.toFixed(1)} m`);
  }
}
fs.writeFileSync(path.join(ROOT, "public", "data", "bridges.json"), JSON.stringify({ covered }));
