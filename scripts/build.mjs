// Turns the cached LiDAR, footprints and aerial photos into compact files for the browser viewer.
//
// Local coordinates used in every output file:
//   u = metres east of the extent's west edge, v = metres south of the extent's north edge,
//   elevations in metres above sea level (CGVD2013).
//
// Outputs in public/data:
//   meta.json      extent, grid sizes, water level, counts
//   terrain.bin    Uint16 ground elevation in centimetres, (cols x rows), row 0 = north, TERRAIN_STEP spacing
//   buildings.json one entry per building with its footprint, ground, eave and ridge heights, roof colour
//   trees.bin      8 bytes per tree, see packTree() below
import fs from "node:fs";
import path from "node:path";
import jpeg from "jpeg-js";
import { CACHE, CHUNK, EXTENT, IMAGE_PX, OUT, TERRAIN_STEP, TREE_POS_SCALE, nbToWgs } from "./config.mjs";

const W = EXTENT.width;
const H = EXTENT.height;
const readF32 = (name) => {
  const b = fs.readFileSync(path.join(CACHE, name));
  return new Float32Array(b.buffer, b.byteOffset, b.length / 4);
};
const dtm = readF32("dtm.f32");
const dsm = readF32("dsm.f32");
fs.mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------------------------------------
// Helpers

// Bilinear sample of a 1 m raster at local (u, v). Pixel centres sit at half-metre offsets.
function sample(r, u, v) {
  const x = Math.min(Math.max(u - 0.5, 0), W - 1.001);
  const y = Math.min(Math.max(v - 0.5, 0), H - 1.001);
  const i = Math.floor(x), j = Math.floor(y), tx = x - i, ty = y - j, k = j * W + i;
  return (r[k] * (1 - tx) + r[k + 1] * tx) * (1 - ty) + (r[k + W] * (1 - tx) + r[k + W + 1] * tx) * ty;
}

// Aerial photo lookup. Chunks are decoded lazily and kept in memory (132 x 4 MB is fine).
const photoCache = new Map();
function photoPixel(u, v) {
  // Clamp to the map, since footprints at the edge can extend past it.
  u = Math.min(Math.max(u, 0), W - 0.01);
  v = Math.min(Math.max(v, 0), H - 0.01);
  const c = Math.min(Math.floor(u / CHUNK), W / CHUNK - 1);
  const r = Math.min(Math.floor(v / CHUNK), H / CHUNK - 1);
  const key = `${c}_${r}`;
  let img = photoCache.get(key);
  if (!img) {
    img = jpeg.decode(fs.readFileSync(path.join(OUT, "imagery", `${key}.jpg`)), { useTArray: true });
    photoCache.set(key, img);
  }
  const px = Math.min(IMAGE_PX - 1, Math.floor(((u - c * CHUNK) / CHUNK) * IMAGE_PX));
  const py = Math.min(IMAGE_PX - 1, Math.floor(((v - r * CHUNK) / CHUNK) * IMAGE_PX));
  const o = (py * img.width + px) * 4;
  return [img.data[o], img.data[o + 1], img.data[o + 2]];
}

function pointInPolygon(u, v, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > v !== yj > v && u < ((xj - xi) * (v - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distToRing(u, v, ring) {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j], [bx, by] = ring[i];
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(u - ax - t * dx, v - ay - t * dy));
  }
  return best;
}

function polygonArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return Math.abs(a) / 2;
}

function convexHull(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const pt of p) { while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), pt) <= 0) lower.pop(); lower.push(pt); }
  for (const pt of p.reverse()) { while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), pt) <= 0) upper.pop(); upper.push(pt); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

// Minimum-area bounding rectangle, testing each hull edge direction.
function minAreaRect(ring) {
  const hull = convexHull(ring);
  let best = null;
  for (let i = 0; i < hull.length; i++) {
    const [ax, ay] = hull[i], [bx, by] = hull[(i + 1) % hull.length];
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 1e-6) continue;
    const ux = (bx - ax) / len, uy = (by - ay) / len;
    let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
    for (const [x, y] of hull) {
      const a = x * ux + y * uy, b = -x * uy + y * ux;
      minA = Math.min(minA, a); maxA = Math.max(maxA, a); minB = Math.min(minB, b); maxB = Math.max(maxB, b);
    }
    const area = (maxA - minA) * (maxB - minB);
    if (!best || area < best.area) {
      const ca = (minA + maxA) / 2, cb = (minB + maxB) / 2;
      best = { area, ux, uy, cx: ca * ux - cb * uy, cy: ca * uy + cb * ux, halfA: (maxA - minA) / 2, halfB: (maxB - minB) / 2 };
    }
  }
  // Make "a" the long axis.
  if (best.halfB > best.halfA) {
    best = { ...best, ux: -best.uy, uy: best.ux, halfA: best.halfB, halfB: best.halfA };
  }
  return best;
}

const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))];

function correlation(xs, ys) {
  const n = xs.length;
  let mx = 0, my = 0;
  for (let i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
  mx /= n; my /= n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = xs[i] - mx, dy = ys[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
}

// ---------------------------------------------------------------------------------------------
// Water level: the most common elevation below 1 m, which is the flattened river surface.

const hist = new Map();
for (let k = 0; k < dtm.length; k += 3) {
  if (dtm[k] < 1) { const b = Math.round(dtm[k] * 20); hist.set(b, (hist.get(b) ?? 0) + 1); }
}
const waterBin = [...hist.entries()].sort((a, b) => b[1] - a[1])[0][0];
const waterLevel = waterBin / 20 + 0.1; // just above the flattened surface so it hides LiDAR noise
console.log(`Water level ${waterLevel.toFixed(2)} m`);

// River mask from GeoNB water body polygons (even-odd scanline fill, so islands inside are holes).
// LiDAR over water is flattened at different heights by different surveys, which shows up as
// flat "water" patches above the water surface. Inside the mask, terrain is pushed below the water.
const waterMask = new Uint8Array(W * H);
{
  const bodies = JSON.parse(fs.readFileSync(path.join(CACHE, "water.json"), "utf8"));
  let pushed = 0;
  for (const body of bodies) {
    const edges = [];
    for (const ring of body.geometry.rings) {
      for (let i = 1; i < ring.length; i++) {
        edges.push([ring[i - 1][0] - EXTENT.minX, EXTENT.maxY - ring[i - 1][1], ring[i][0] - EXTENT.minX, EXTENT.maxY - ring[i][1]]);
      }
    }
    // Only bodies at river level; inland ponds keep their own surface from the aerial photo.
    const xs = [];
    for (let y = 0; y < H; y++) {
      const cy = y + 0.5;
      xs.length = 0;
      for (const [x0, y0, x1, y1] of edges) {
        if (y0 > cy !== y1 > cy) xs.push(x0 + ((cy - y0) * (x1 - x0)) / (y1 - y0));
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const a = Math.max(0, Math.ceil(xs[i] - 0.5)), b = Math.min(W - 1, Math.floor(xs[i + 1] - 0.5));
        for (let x = a; x <= b; x++) waterMask[y * W + x] = 1;
      }
    }
  }
  // The polygons were drawn from flood-season photos in places, so they take in marsh that is dry in
  // summer. Only push down what the LiDAR shows as water: already at river level, or dead flat
  // (survey software flattens water surfaces; marsh ground varies by 5-10 cm within a few metres).
  // Decided on the untouched heights first, then a 3x3 majority vote removes speckle.
  const FLAT = 0.02; // standard deviation over 5 x 5 m that counts as a flattened water surface
  const isWater = new Uint8Array(W * H);
  for (let y = 2; y < H - 2; y++) {
    for (let x = 2; x < W - 2; x++) {
      const k = y * W + x;
      if (!waterMask[k] || !(dtm[k] < 2.5)) continue;
      if (dtm[k] < waterLevel + 0.1) { isWater[k] = 1; continue; }
      let s = 0, s2 = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const d = dtm[k + dy * W + dx]; s += d; s2 += d * d; }
      const m = s / 25;
      if (s2 / 25 - m * m < FLAT * FLAT) isWater[k] = 1;
    }
  }
  let keptMarsh = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const k = y * W + x;
      if (!waterMask[k] || !(dtm[k] < 2.5)) { waterMask[k] = 0; continue; }
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) n += isWater[k + dy * W + dx];
      if (n >= 5) { dtm[k] = Math.min(dtm[k], waterLevel - 0.8); dsm[k] = dtm[k]; pushed++; }
      else { waterMask[k] = 0; keptMarsh++; }
    }
  }
  console.log(`River mask: ${(pushed / 1e6).toFixed(2)} km2 pushed below water, ${(keptMarsh / 1e4).toFixed(0)} ha inside the outlines kept as land`);
}

// ---------------------------------------------------------------------------------------------
// Terrain grid

const cols = W / TERRAIN_STEP + 1;
const rows = H / TERRAIN_STEP + 1;
const terrain = new Uint16Array(cols * rows);
for (let j = 0; j < rows; j++) {
  for (let i = 0; i < cols; i++) {
    const z = sample(dtm, i * TERRAIN_STEP, j * TERRAIN_STEP);
    terrain[j * cols + i] = Math.max(0, Math.min(65535, Math.round(z * 100)));
  }
}
fs.writeFileSync(path.join(OUT, "terrain.bin"), Buffer.from(terrain.buffer));
console.log(`Terrain ${cols} x ${rows}`);

// ---------------------------------------------------------------------------------------------
// Buildings

const rawBuildings = JSON.parse(fs.readFileSync(path.join(CACHE, "buildings.json"), "utf8"));
const buildingMask = new Uint8Array(W * H); // 1 = inside a footprint or within 1.5 m of one
const buildings = [];
const WALL_COLOURS = ["#e8e4da", "#d9d2c3", "#c9c4b8", "#f2efe8", "#b9c2c8", "#d8cbb0", "#a8b4a0", "#c7b39a", "#8f9aa3", "#e0d6c2"];
let gables = 0, capped = 0, toGable = 0;
// Drop array entries in place.
const compact = (arr, keep) => { let n = 0; for (const x of arr) if (keep(x)) arr[n++] = x; arr.length = n; };

for (const f of rawBuildings) {
  // Outer ring only, converted to local u/v. Drop the closing duplicate vertex.
  const ring = f.geometry.rings[0].map(([x, y]) => [x - EXTENT.minX, EXTENT.maxY - y]);
  if (ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1]) ring.pop();
  if (ring.length < 3) continue;
  const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
  const minU = Math.floor(Math.min(...xs)), maxU = Math.ceil(Math.max(...xs));
  const minV = Math.floor(Math.min(...ys)), maxV = Math.ceil(Math.max(...ys));
  if (maxU < 0 || maxV < 0 || minU >= W || minV >= H) continue;

  // Ground: lowest terrain at the corners, so walls never float.
  let ground = Infinity;
  const cornerG = ring.map(([u, v]) => sample(dtm, u, v)).sort((a, b) => a - b);
  for (const g of cornerG) ground = Math.min(ground, g);
  const groundMid = cornerG[Math.floor(cornerG.length / 2)];

  // Surface samples inside the footprint. Prefer pixels at least 1 m in from the walls, since edge
  // pixels mix roof and ground.
  const inner = [], all = [], innerPts = [];
  const r = [0, 0, 0];
  let rn = 0;
  for (let v = Math.max(0, minV - 2); v <= Math.min(H - 1, maxV + 2); v++) {
    for (let u = Math.max(0, minU - 2); u <= Math.min(W - 1, maxU + 2); u++) {
      const cu = u + 0.5, cv = v + 0.5;
      const inside = pointInPolygon(cu, cv, ring);
      const d = distToRing(cu, cv, ring);
      if (inside || d < 1.5) buildingMask[v * W + u] = 1;
      if (!inside) continue;
      const h = dsm[v * W + u] - ground;
      all.push(h);
      if (d >= 1) {
        inner.push(h);
        innerPts.push([cu, cv, h, d]);
        const [pr, pg, pb] = photoPixel(cu, cv);
        r[0] += pr; r[1] += pg; r[2] += pb; rn++;
      }
    }
  }
  // GeoNB's footprints come with the building's top elevation, taken from LiDAR points classified as
  // building. Surface pixels well above it are trees hanging over the roof, which made small sheds
  // under trees come out several storeys tall.
  const geoTop = f.attributes.max_b_elev;
  const topH = geoTop > ground + 1.5 ? geoTop - ground : null;
  let treeCovered = false;
  if (topH != null) {
    const ok = (h) => h <= topH + 0.6;
    // Mostly hidden under trees: what's left after removing the canopy is mostly ground and walls.
    treeCovered = all.filter(ok).length < all.length * 0.6;
    if (inner.filter(ok).length >= 6) { compact(inner, ok); compact(innerPts, (p) => ok(p[2])); }
    compact(all, ok);
  }
  const samples = (inner.length >= 6 ? inner : all).sort((a, b) => a - b);
  let ridge = samples.length ? percentile(samples, 0.95) : 4;
  let eave = samples.length ? percentile(samples, 0.08) : 3;
  if (!(ridge > 2)) ridge = 2.5; // sheds and LiDAR gaps
  eave = Math.min(Math.max(eave, 2), ridge);

  if (!rn) for (const [u, v] of ring) { const [pr, pg, pb] = photoPixel(u, v); r[0] += pr; r[1] += pg; r[2] += pb; rn++; }
  const roofColour = r.map((c) => Math.round(c / rn));

  const rect = minAreaRect(ring);
  const fill = polygonArea(ring) / (4 * rect.halfA * rect.halfB);
  const entry = {
    ground: +ground.toFixed(2),
    eave: +(ground + eave).toFixed(2),
    ridge: +(ground + ridge).toFixed(2),
    roof: roofColour,
    wall: WALL_COLOURS[buildings.length % WALL_COLOURS.length],
  };

  // Gable roof when the footprint is close to a rectangle and the surface clearly peaks along one axis.
  if (fill > 0.82 && ridge - eave > 1 && innerPts.length >= 8) {
    const acrossLong = [], acrossShort = [], hs = [];
    for (const [u, v, h] of innerPts) {
      const du = u - rect.cx, dv = v - rect.cy;
      acrossLong.push(-Math.abs(-du * rect.uy + dv * rect.ux) / rect.halfB);
      acrossShort.push(-Math.abs(du * rect.ux + dv * rect.uy) / rect.halfA);
      hs.push(h);
    }
    const cLong = correlation(acrossLong, hs), cShort = correlation(acrossShort, hs);
    if (Math.max(cLong, cShort) > 0.3) {
      // Ridge runs along the axis whose perpendicular distance best explains height.
      const ridgeAlongLong = cLong >= cShort;
      // Fit height = ridge + slope * (distance from ridge line), then extrapolate to the wall line
      // for the eave. Percentiles alone overestimate the eave because edge pixels are excluded.
      const halfWid = ridgeAlongLong ? rect.halfB : rect.halfA;
      const ds = ridgeAlongLong ? acrossLong.map((a) => -a * rect.halfB) : acrossShort.map((a) => -a * rect.halfA);
      let md = 0, mh = 0;
      for (let i = 0; i < ds.length; i++) { md += ds[i]; mh += hs[i]; }
      md /= ds.length; mh /= ds.length;
      let sdh = 0, sdd = 0;
      for (let i = 0; i < ds.length; i++) { sdh += (ds[i] - md) * (hs[i] - mh); sdd += (ds[i] - md) ** 2; }
      const slope = sdd ? sdh / sdd : 0;
      if (slope < 0) {
        const fitRidge = mh - slope * md;
        const fitEave = fitRidge + slope * halfWid;
        // The 1 m surface model softens ridges and eaves, which flattens fitted pitches, so pitches are
        // kept between 22 and 50 degrees (typical for NB houses).
        const rise = Math.min(Math.max(fitRidge - fitEave, halfWid * 0.4), halfWid * 1.2);
        entry.ridge = +(ground + Math.max(fitRidge, 3)).toFixed(2);
        entry.eave = +Math.max(entry.ground + 2.2, entry.ridge - rise).toFixed(2);
      }
      Object.assign(entry, {
        type: "gable",
        center: [+rect.cx.toFixed(2), +rect.cy.toFixed(2)],
        axis: ridgeAlongLong ? [+rect.ux.toFixed(4), +rect.uy.toFixed(4)] : [+(-rect.uy).toFixed(4), +rect.ux.toFixed(4)],
        halfLen: +(ridgeAlongLong ? rect.halfA : rect.halfB).toFixed(2),
        halfWid: +(ridgeAlongLong ? rect.halfB : rect.halfA).toFixed(2),
      });
      gables++;
    }
  }
  // Hip roof for any other footprint shape when height rises with distance from the walls. The viewer
  // builds the roof surface as height = eave + slope * (distance to nearest wall), capped at the ridge,
  // which matches a hipped roof on rectangles and gives sensible roofs on L- and T-shaped houses.
  if (!entry.type && ridge - eave > 1 && innerPts.length >= 8) {
    const ds = innerPts.map((p) => p[3]), hs = innerPts.map((p) => p[2]);
    if (correlation(ds, hs) > 0.3) {
      let md = 0, mh = 0;
      for (let i = 0; i < ds.length; i++) { md += ds[i]; mh += hs[i]; }
      md /= ds.length; mh /= ds.length;
      let sdh = 0, sdd = 0;
      for (let i = 0; i < ds.length; i++) { sdh += (ds[i] - md) * (hs[i] - mh); sdd += (ds[i] - md) ** 2; }
      const slope = Math.min(1.2, Math.max(0.4, sdd ? sdh / sdd : 0.6));
      const fitEave = Math.min(mh - slope * md, ridge - 0.8);
      Object.assign(entry, {
        type: "hip",
        eave: +Math.max(entry.ground + 2.2, ground + fitEave).toFixed(2),
        slope: +slope.toFixed(3),
        ring: ring.map(([u, v]) => [+u.toFixed(2), +v.toFixed(2)]),
      });
      entry.ridge = +Math.max(entry.ridge, entry.eave + 0.8).toFixed(2);
    }
  }
  if (!entry.type) {
    entry.type = "flat";
    entry.ridge = +(ground + (samples.length ? percentile(samples, 0.6) : 3)).toFixed(2);
    if (entry.ridge - entry.ground < 2.2) entry.ridge = +(entry.ground + 2.2).toFixed(2);
    entry.eave = entry.ridge;
    entry.ring = ring.map(([u, v]) => [+u.toFixed(2), +v.toFixed(2)]);
  }
  // Height limits. Nothing on the island is taller than a two-storey house or a large barn, and small
  // buildings are one storey at most. Heights are capped at GeoNB's building top as well. Wall heights
  // are measured from the middle ground level, so walk-out basements on slopes keep their tall
  // downhill wall.
  const area = polygonArea(ring);
  const ridgeCap = Math.min(topH != null ? topH + 0.3 : Infinity, area < 40 ? 4.5 : area < 70 ? 7 : 13);
  const eaveCap = groundMid + (area < 40 ? 3 : area < 70 ? 3.8 : 6.5);
  if (treeCovered && entry.type === "flat") entry.ridge = +(ground + topH).toFixed(2);
  if (entry.ridge > ground + ridgeCap + 0.05 || treeCovered) {
    if (entry.ridge > ground + ridgeCap + 0.05) capped++;
    entry.ridge = +Math.min(entry.ridge, ground + ridgeCap).toFixed(2);
    // A flat box was usually the result of trees hiding the roof shape. Rectangular ones get a plain
    // gable along the long side instead.
    if (entry.type === "flat" && fill > 0.75 && rect.halfB > 1 && entry.ridge - entry.ground > 3) {
      const rise = Math.min(rect.halfB * 0.55, entry.ridge - entry.ground - 2.2);
      delete entry.ring;
      Object.assign(entry, {
        type: "gable",
        eave: +(entry.ridge - rise).toFixed(2),
        center: [+rect.cx.toFixed(2), +rect.cy.toFixed(2)],
        axis: [+rect.ux.toFixed(4), +rect.uy.toFixed(4)],
        halfLen: +rect.halfA.toFixed(2),
        halfWid: +rect.halfB.toFixed(2),
      });
      toGable++;
    }
  }
  if (entry.type === "flat") {
    entry.ridge = +Math.max(entry.ground + 2.2, Math.min(entry.ridge, eaveCap + 0.5)).toFixed(2);
    entry.eave = entry.ridge;
  } else {
    entry.eave = +Math.max(entry.ground + 2.2, Math.min(entry.eave, eaveCap, entry.ridge - 0.5)).toFixed(2);
    if (entry.ridge < entry.eave + 0.5) entry.ridge = +(entry.eave + 0.5).toFixed(2);
  }
  // For the building info panel: GeoNB's ID, floor area and outline.
  entry.id = f.attributes.BuildingID;
  entry.area = Math.round(area);
  entry.fp = ring.map(([u, v]) => [+u.toFixed(1), +v.toFixed(1)]);
  buildings.push(entry);
}
fs.writeFileSync(path.join(OUT, "buildings.json"), JSON.stringify(buildings));
const hips = buildings.filter((b) => b.type === "hip").length;
console.log(`Buildings ${buildings.length} (${gables + toGable} gable, ${hips} hip, ${buildings.length - gables - toGable - hips} flat); ${capped} height-capped`);

// ---------------------------------------------------------------------------------------------
// Trees: local maxima of the canopy height model (surface minus terrain), away from buildings and water.

const chm = new Float32Array(W * H);
for (let k = 0; k < chm.length; k++) {
  const h = dsm[k] - dtm[k];
  chm[k] = buildingMask[k] || dtm[k] < waterLevel + 0.3 || !(h > 0) ? 0 : h;
}
// 3x3 smoothing removes single-pixel LiDAR spikes so one crown yields one tree.
const smooth = new Float32Array(W * H);
for (let y = 1; y < H - 1; y++) {
  for (let x = 1; x < W - 1; x++) {
    const k = y * W + x;
    smooth[k] = (4 * chm[k] + 2 * (chm[k - 1] + chm[k + 1] + chm[k - W] + chm[k + W]) +
      chm[k - W - 1] + chm[k - W + 1] + chm[k + W - 1] + chm[k + W + 1]) / 16;
  }
}

const MIN_TREE = 3; // metres; lower vegetation is left to the aerial photo
const treeBuf = [];
let conifers = 0;
// Deterministic pseudo-random jitter so rebuilds are identical.
let seed = 12345;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

for (let y = 4; y < H - 4; y++) {
  for (let x = 4; x < W - 4; x++) {
    const k = y * W + x;
    const h = smooth[k];
    // Over 45 m is a tower, wire or LiDAR noise; no tree in New Brunswick is that tall.
    if (h < MIN_TREE || h > 45) continue;
    // Search radius grows with height: tall trees have wide crowns.
    const rad = h < 8 ? 2 : h < 16 ? 3 : 4;
    let isMax = true;
    for (let dy = -rad; dy <= rad && isMax; dy++) {
      for (let dx = -rad; dx <= rad; dx++) {
        if ((dx || dy) && dx * dx + dy * dy <= rad * rad) {
          const o = smooth[k + dy * W + dx];
          // Tie-break on index so a flat top gives exactly one tree.
          if (o > h || (o === h && dy * W + dx < 0)) { isMax = false; break; }
        }
      }
    }
    if (!isMax) continue;

    const u = x + 0.5, v = y + 0.5;
    // The photos were taken in early spring with leaves off: conifers are green, hardwoods grey-brown.
    let exg = 0;
    for (const [du, dv] of [[0, 0], [0.7, 0], [-0.7, 0], [0, 0.7], [0, -0.7]]) {
      const [pr, pg, pb] = photoPixel(u + du, v + dv);
      exg += 2 * pg - pr - pb;
    }
    const conifer = exg / 5 > 12;
    if (conifer) conifers++;
    const crown = Math.min(6, Math.max(1.2, (conifer ? 0.16 : 0.24) * h + 0.8 + (rand() - 0.5) * 0.6));
    treeBuf.push(packTree(u, v, dtm[k], dsm[k] - dtm[k], crown, conifer));
  }
}

// 8 bytes per tree: u, v as Uint16 in 1/TREE_POS_SCALE m; ground as Uint16 centimetres;
// height as Uint8 quarter-metres; crown radius as 7 bits of decimetres plus a conifer flag in bit 7.
function packTree(u, v, ground, height, crown, conifer) {
  const b = Buffer.alloc(8);
  b.writeUInt16LE(Math.round(u * TREE_POS_SCALE), 0);
  b.writeUInt16LE(Math.round(v * TREE_POS_SCALE), 2);
  b.writeUInt16LE(Math.max(0, Math.round(ground * 100)), 4);
  b.writeUInt8(Math.min(255, Math.round(height * 4)), 6);
  b.writeUInt8(Math.min(127, Math.round(crown * 10 / 0.5) >> 1) | (conifer ? 128 : 0), 7);
  return b;
}
fs.writeFileSync(path.join(OUT, "trees.bin"), Buffer.concat(treeBuf));
console.log(`Trees ${treeBuf.length} (${conifers} conifer)`);

// ---------------------------------------------------------------------------------------------
// Overview photo: every chunk box-filtered down to OVERVIEW_PX and stitched into one image, used to
// texture distant terrain so only nearby chunks need full-resolution photos in GPU memory.

const OVERVIEW_PX = 256;
const chunkCols = W / CHUNK, chunkRows = H / CHUNK;
const ow = chunkCols * OVERVIEW_PX, oh = chunkRows * OVERVIEW_PX;
const overview = Buffer.alloc(ow * oh * 4, 255);
const f = IMAGE_PX / OVERVIEW_PX;
for (let r = 0; r < chunkRows; r++) {
  for (let c = 0; c < chunkCols; c++) {
    const img = jpeg.decode(fs.readFileSync(path.join(OUT, "imagery", `${c}_${r}.jpg`)), { useTArray: true });
    for (let y = 0; y < OVERVIEW_PX; y++) {
      for (let x = 0; x < OVERVIEW_PX; x++) {
        const acc = [0, 0, 0];
        for (let sy = 0; sy < f; sy++) for (let sx = 0; sx < f; sx++) {
          const o = ((y * f + sy) * img.width + x * f + sx) * 4;
          acc[0] += img.data[o]; acc[1] += img.data[o + 1]; acc[2] += img.data[o + 2];
        }
        const o = ((r * OVERVIEW_PX + y) * ow + c * OVERVIEW_PX + x) * 4;
        overview[o] = acc[0] / (f * f); overview[o + 1] = acc[1] / (f * f); overview[o + 2] = acc[2] / (f * f);
      }
    }
  }
}
fs.writeFileSync(path.join(OUT, "overview.jpg"), jpeg.encode({ data: overview, width: ow, height: oh }, 88).data);
console.log(`Overview photo ${ow} x ${oh}`);

// ---------------------------------------------------------------------------------------------

const [lon, lat] = nbToWgs.forward([EXTENT.minX + W / 2, EXTENT.maxY - H / 2]);
const meta = {
  name: "Darlings Island, New Brunswick",
  crs: "EPSG:2953",
  extent: EXTENT,
  center: { lon: +lon.toFixed(6), lat: +lat.toFixed(6) },
  chunk: CHUNK,
  chunkCols,
  chunkRows,
  imagePx: IMAGE_PX,
  terrain: { file: "terrain.bin", cols, rows, step: TERRAIN_STEP, units: "cm" },
  waterLevel: +waterLevel.toFixed(2),
  buildings: buildings.length,
  trees: treeBuf.length,
  treePosScale: TREE_POS_SCALE,
  sources: [
    "Elevation: NRCan HRDEM Mosaic 1 m (DTM/DSM), Open Government Licence - Canada",
    "Aerial photos and building footprints: Government of New Brunswick, GeoNB",
  ],
};
fs.writeFileSync(path.join(OUT, "meta.json"), JSON.stringify(meta, null, 2));
console.log("Build complete.");
