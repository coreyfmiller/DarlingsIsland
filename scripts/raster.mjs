// Helpers for burning GeoNB (EPSG:2953) vector features into 1 m rasters covering EXTENT.
// Local coordinates: u = metres east of the west edge, v = metres south of the north edge.
import fs from "node:fs";
import path from "node:path";
import { CACHE, EXTENT } from "./config.mjs";

export const W = EXTENT.width;
export const H = EXTENT.height;
export const toLocal = ([x, y]) => [x - EXTENT.minX, EXTENT.maxY - y];

// Even-odd scanline fill of all rings of each feature, so holes stay empty.
// `value` may be a function (feature, index) => value, e.g. to write parcel ids.
export function fillPolygons(features, mask, value = 1) {
  features.forEach((f, fi) => {
    const val = typeof value === "function" ? value(f, fi) : value;
    const edges = [];
    for (const ring of f.geometry.rings) {
      const pts = ring.map(toLocal);
      for (let i = 1; i < pts.length; i++) edges.push([...pts[i - 1], ...pts[i]]);
    }
    let vMin = Infinity, vMax = -Infinity;
    for (const e of edges) { vMin = Math.min(vMin, e[1], e[3]); vMax = Math.max(vMax, e[1], e[3]); }
    const xs = [];
    for (let y = Math.max(0, Math.floor(vMin)); y < Math.min(H, Math.ceil(vMax)); y++) {
      const cy = y + 0.5;
      xs.length = 0;
      for (const [x0, y0, x1, y1] of edges) if (y0 > cy !== y1 > cy) xs.push(x0 + ((cy - y0) * (x1 - x0)) / (y1 - y0));
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const a = Math.max(0, Math.ceil(xs[i] - 0.5)), b = Math.min(W - 1, Math.floor(xs[i + 1] - 0.5));
        for (let x = a; x <= b; x++) mask[y * W + x] = val;
      }
    }
  });
}

// Marks pixels within `radius` metres of any segment of the given polylines (arrays of local points).
export function bufferLines(lines, mask, radius) {
  const r2 = radius * radius;
  for (const pts of lines) {
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1;
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - radius)), x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx) + radius));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by) - radius)), y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by) + radius));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5, py = y + 0.5;
          const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
          const ex = px - ax - t * dx, ey = py - ay - t * dy;
          if (ex * ex + ey * ey <= r2) mask[y * W + x] = 1;
        }
      }
    }
  }
}

// Paged ArcGIS REST query for all features intersecting EXTENT, cached in cache/<cacheName>.
export async function queryGeoNB(layer, where, cacheName) {
  const file = path.join(CACHE, cacheName);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  const features = [];
  for (let offset = 0; ; offset += 1000) {
    const params = new URLSearchParams({
      where, geometry: `${EXTENT.minX},${EXTENT.minY},${EXTENT.maxX},${EXTENT.maxY}`,
      geometryType: "esriGeometryEnvelope", inSR: "2953", outSR: "2953",
      spatialRel: "esriSpatialRelIntersects", outFields: "*", orderByFields: "OBJECTID",
      resultOffset: String(offset), resultRecordCount: "1000", f: "json",
    });
    const res = await fetch(`https://geonb.snb.ca/arcgis/rest/services/${layer}/query?${params}`);
    const json = await res.json();
    if (json.error) throw new Error(`${layer}: ${JSON.stringify(json.error)}`);
    features.push(...json.features);
    if (!json.exceededTransferLimit && json.features.length < 1000) break;
  }
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(features));
  return features;
}

export function readF32(name) {
  const b = fs.readFileSync(path.join(CACHE, name));
  return new Float32Array(b.buffer, b.byteOffset, b.length / 4);
}
