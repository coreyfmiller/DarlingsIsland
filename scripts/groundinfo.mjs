// Ground information texture for the renderer: public/data/ground.png, RGB, one pixel per 2 m.
//   R: low 4 bits = land class from farmland.mjs (0 water, 1 wetland, 2 built/yard, 3 road, 4 treed,
//      5 steep, 6-8 farmland, 9 beach); high 4 bits = canopy height in 3 m steps (LiDAR surface minus ground).
//   G: for water, distance to the nearest shore in metres (0-255); 0 on land.
//   B: ambient occlusion of the terrain (255 = open sky, darker in hollows and at the foot of banks).
// Needs cache/dtm.f32, cache/dsm.f32 and cache/landclass.u8 (npm run fetch, then farmland.mjs).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { ROOT, EXTENT } from "./config.mjs";
import { readF32 } from "./raster.mjs";

const W1 = EXTENT.width, H1 = EXTENT.height; // 1 m rasters
const S = 2, W = Math.ceil(W1 / S), H = Math.ceil(H1 / S);
const meta = JSON.parse(fs.readFileSync(path.join(ROOT, "public", "data", "meta.json"), "utf8"));
const dtm = readF32("dtm.f32"), dsm = readF32("dsm.f32");
const cls = fs.readFileSync(path.join(ROOT, "cache", "landclass.u8"));

// 2 m height grid (mean of each 2x2 block).
const h = new Float32Array(W * H);
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
  let s = 0, n = 0;
  for (let dj = 0; dj < S; dj++) for (let di = 0; di < S; di++) {
    const x = i * S + di, y = j * S + dj;
    if (x < W1 && y < H1) { const v = dtm[y * W1 + x]; if (Number.isFinite(v) && v > -50) { s += v; n++; } }
  }
  h[j * W + i] = n ? s / n : 0;
}
const at = (i, j) => h[Math.min(H - 1, Math.max(0, j)) * W + Math.min(W - 1, Math.max(0, i))];

const out = Buffer.alloc(W * H * 3);
// R: class + canopy.
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
  const x = Math.min(W1 - 1, i * S + 1), y = Math.min(H1 - 1, j * S + 1), k = y * W1 + x;
  // A road anywhere in the block wins, so narrow roads survive the downsampling.
  let c = cls[k];
  for (let dj = 0; dj < S; dj++) for (let di = 0; di < S; di++) {
    const kk = Math.min(H1 - 1, j * S + dj) * W1 + Math.min(W1 - 1, i * S + di);
    if (cls[kk] === 3) c = 3;
  }
  let canopy = 0;
  for (let dj = 0; dj < S; dj++) for (let di = 0; di < S; di++) {
    const kk = Math.min(H1 - 1, j * S + dj) * W1 + Math.min(W1 - 1, i * S + di);
    const d = dsm[kk] - dtm[kk];
    if (Number.isFinite(d)) canopy = Math.max(canopy, d);
  }
  const lvl = Math.max(0, Math.min(15, Math.round(canopy / 3)));
  out[(j * W + i) * 3] = (c & 15) | (lvl << 4);
}
console.log("classes and canopy done");

// Beaches (class 9): low, gently sloping, open ground right at the edge of wide water. At summer
// water levels these show as sand or gravel strips; the spring-flood photos have them under water.
//   - 0 to 1.5 m above the water level, within 16 m of the water, slope under 12 %,
//   - no LiDAR canopy over 1 m, not mapped as wetland, yard or road,
//   - within 30 m of "wide" water (at least 40 m from any land, so bays and channels ~80 m across,
//     not marsh pools), with at least a quarter of the surrounding 40 m square under water,
//   - patches of 160 m2 or more.
const BEACH = 9;
{
  const wl = meta.waterLevel, B = { maxH: 1.5, maxD: 16, slope: 0.12, canopy: 1, wide: 40, near: 30, minCells: 40 };
  const chamfer = (d) => {
    const D1 = S, D2 = S * Math.SQRT2;
    for (const fwd of [true, false]) for (let jj = 0; jj < H; jj++) for (let ii = 0; ii < W; ii++) {
      const j = fwd ? jj : H - 1 - jj, i = fwd ? ii : W - 1 - ii, k = j * W + i, sg = fwd ? -1 : 1;
      if (!d[k]) continue;
      let v = d[k];
      if (i + sg >= 0 && i + sg < W) v = Math.min(v, d[k + sg] + D1);
      if (j + sg >= 0 && j + sg < H) {
        const r = k + sg * W;
        v = Math.min(v, d[r] + D1);
        if (i > 0) v = Math.min(v, d[r - 1] + D2);
        if (i < W - 1) v = Math.min(v, d[r + 1] + D2);
      }
      d[k] = v;
    }
    return d;
  };
  const BIG = 1e9, N = W * H;
  const toWater = chamfer(Float32Array.from(h, (z) => (z < wl ? 0 : BIG)));
  const toLand = chamfer(Float32Array.from(h, (z) => (z < wl ? BIG : 0)));
  const toWide = chamfer(Float32Array.from(toLand, (d) => (d >= B.wide ? 0 : BIG)));
  const canopyOf = (k) => (out[k * 3] >> 4) * 3, classOf = (k) => out[k * 3] & 15;
  const beach = new Uint8Array(N);
  for (let j = 2; j < H - 2; j++) for (let i = 2; i < W - 2; i++) {
    const k = j * W + i, c = classOf(k);
    if (!(toWater[k] > 0 && toWater[k] <= B.maxD) || h[k] - wl > B.maxH || toWide[k] > B.wide + B.near) continue;
    if (c === 1 || c === 2 || c === 3) continue;
    let cm = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) cm = Math.max(cm, canopyOf(k + dy * W + dx));
    if (cm > B.canopy) continue;
    if (Math.hypot(h[k + 1] - h[k - 1], h[k + W] - h[k - W]) / (2 * S) > B.slope) continue;
    let wc = 0, tot = 0;
    for (let dy = -20; dy <= 20; dy += 4) for (let dx = -20; dx <= 20; dx += 4) {
      const x = i + dx, y = j + dy;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      tot++;
      if (h[y * W + x] < wl) wc++;
    }
    if (wc / tot >= 0.25) beach[k] = 1;
  }
  const seen = new Uint8Array(N), stack = [];
  let cells = 0;
  for (let k = 0; k < N; k++) {
    if (!beach[k] || seen[k]) continue;
    const patch = [];
    stack.push(k); seen[k] = 1;
    while (stack.length) {
      const q = stack.pop(); patch.push(q);
      for (const o of [1, -1, W, -W]) { const r = q + o; if (r >= 0 && r < N && beach[r] && !seen[r]) { seen[r] = 1; stack.push(r); } }
    }
    if (patch.length < B.minCells) continue;
    for (const q of patch) out[q * 3] = (out[q * 3] & 0xf0) | BEACH;
    cells += patch.length;
  }
  console.log(`beaches: ${((cells * S * S) / 1e4).toFixed(1)} ha`);
}

// G: distance from water to the shore (two-pass chamfer distance transform).
const INF = 1e9;
const dist = new Float32Array(W * H);
for (let k = 0; k < W * H; k++) dist[k] = h[k] < meta.waterLevel ? INF : 0;
const D1 = S, D2 = S * Math.SQRT2;
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
  const k = j * W + i;
  if (!dist[k]) continue;
  let d = dist[k];
  if (i > 0) d = Math.min(d, dist[k - 1] + D1);
  if (j > 0) {
    d = Math.min(d, dist[k - W] + D1);
    if (i > 0) d = Math.min(d, dist[k - W - 1] + D2);
    if (i < W - 1) d = Math.min(d, dist[k - W + 1] + D2);
  }
  dist[k] = d;
}
for (let j = H - 1; j >= 0; j--) for (let i = W - 1; i >= 0; i--) {
  const k = j * W + i;
  if (!dist[k]) continue;
  let d = dist[k];
  if (i < W - 1) d = Math.min(d, dist[k + 1] + D1);
  if (j < H - 1) {
    d = Math.min(d, dist[k + W] + D1);
    if (i < W - 1) d = Math.min(d, dist[k + W + 1] + D2);
    if (i > 0) d = Math.min(d, dist[k + W - 1] + D2);
  }
  dist[k] = d;
}
for (let k = 0; k < W * H; k++) out[k * 3 + 1] = Math.min(255, Math.round(dist[k] >= INF ? 255 : dist[k]));
console.log("shore distance done");

// B: horizon-based ambient occlusion: 8 directions, horizon angle up to 60 m away.
const steps = [2, 4, 6, 10, 14, 20, 28, 40, 60];
const dirs = Array.from({ length: 8 }, (_, d) => [Math.cos((d * Math.PI) / 4), Math.sin((d * Math.PI) / 4)]);
for (let j = 0; j < H; j++) {
  for (let i = 0; i < W; i++) {
    const h0 = h[j * W + i];
    let occ = 0;
    for (const [dx, dy] of dirs) {
      let best = 0;
      for (const s of steps) {
        const t = (at(i + Math.round((dx * s) / S), j + Math.round((dy * s) / S)) - h0) / s;
        if (t > best) best = t;
      }
      occ += best / Math.sqrt(1 + best * best); // sine of the horizon angle
    }
    const ao = 1 - occ / dirs.length;
    out[(j * W + i) * 3 + 2] = Math.max(0, Math.min(255, Math.round(255 * ao)));
  }
}
console.log("ambient occlusion done");

// Minimal PNG writer (8-bit RGB, no filtering).
function png(width, height, rgb) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) rgb.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
const file = path.join(ROOT, "public", "data", "ground.png");
fs.writeFileSync(file, png(W, H, out));
console.log(`ground.png: ${W} x ${H}, ${(fs.statSync(file).size / 1e6).toFixed(1)} MB`);
