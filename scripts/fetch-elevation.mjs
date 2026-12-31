// Downloads the NRCan HRDEM 1 m terrain (DTM) and surface (DSM) models for the extent and
// resamples them from EPSG:3979 onto a 1 m EPSG:2953 grid. Output: cache/dtm.f32, cache/dsm.f32
// (row 0 = north edge, Float32, NaN = no data) plus cache/grid.json.
import { fromUrl } from "geotiff";
import fs from "node:fs";
import path from "node:path";
import { CACHE, EXTENT, nbToLambert } from "./config.mjs";

const BASE = "https://canelevation-dem.s3.ca-central-1.amazonaws.com/hrdem-mosaic-1m/10_3-mosaic-1m";
const NODATA = -32767;

fs.mkdirSync(CACHE, { recursive: true });
const W = EXTENT.width;
const H = EXTENT.height;
console.log(`Extent ${W} x ${H} m`, EXTENT);

// Source pixel coordinates for each output pixel centre. proj4 is evaluated on a sparse lattice and
// bilinearly interpolated, which is accurate to well under a millimetre over 25 m.
const LAT = 25;
const lw = Math.ceil(W / LAT) + 1;
const lh = Math.ceil(H / LAT) + 1;
const latX = new Float64Array(lw * lh);
const latY = new Float64Array(lw * lh);
for (let j = 0; j < lh; j++) {
  for (let i = 0; i < lw; i++) {
    const [lx, ly] = nbToLambert.forward([EXTENT.minX + i * LAT, EXTENT.maxY - j * LAT]);
    latX[j * lw + i] = lx;
    latY[j * lw + i] = ly;
  }
}
function lambertAt(px, py) {
  const fx = px / LAT, fy = py / LAT;
  const i = Math.min(Math.floor(fx), lw - 2), j = Math.min(Math.floor(fy), lh - 2);
  const tx = fx - i, ty = fy - j;
  const k = j * lw + i;
  const bl = (a) => (a[k] * (1 - tx) + a[k + 1] * tx) * (1 - ty) + (a[k + lw] * (1 - tx) + a[k + lw + 1] * tx) * ty;
  return [bl(latX), bl(latY)];
}

// Bounding box of the extent in Lambert, padded by a few metres for interpolation.
let lxMin = Infinity, lxMax = -Infinity, lyMin = Infinity, lyMax = -Infinity;
for (let k = 0; k < latX.length; k++) {
  lxMin = Math.min(lxMin, latX[k]); lxMax = Math.max(lxMax, latX[k]);
  lyMin = Math.min(lyMin, latY[k]); lyMax = Math.max(lyMax, latY[k]);
}

// Reads the window in 2048 px blocks, retrying each block, because S3 occasionally resets
// connections during large range-request bursts.
async function readWindowWithRetry(image, c0, r0, sw, sh) {
  const BLOCK = 2048;
  const out = new Float32Array(sw * sh);
  for (let by = 0; by < sh; by += BLOCK) {
    for (let bx = 0; bx < sw; bx += BLOCK) {
      const bw = Math.min(BLOCK, sw - bx), bh = Math.min(BLOCK, sh - by);
      let data;
      for (let attempt = 1; ; attempt++) {
        try {
          [data] = await image.readRasters({ window: [c0 + bx, r0 + by, c0 + bx + bw, r0 + by + bh] });
          break;
        } catch (err) {
          if (attempt >= 5) throw err;
          console.log(`  block ${bx},${by} failed (${err.cause?.code ?? err.message}), retry ${attempt}`);
          await new Promise((r) => setTimeout(r, 2000 * attempt));
        }
      }
      for (let y = 0; y < bh; y++) out.set(data.subarray(y * bw, (y + 1) * bw), (by + y) * sw + bx);
    }
  }
  return out;
}

async function fetchModel(kind) {
  if (fs.existsSync(path.join(CACHE, `${kind}.f32`))) {
    console.log(`${kind}: cached, skipping`);
    return;
  }
  const tiff = await fromUrl(`${BASE}-${kind}.tif`);
  const image = await tiff.getImage(0);
  const [ox, oy] = image.getOrigin();
  const [rx, ry] = image.getResolution(); // 1, -1
  const c0 = Math.floor((lxMin - ox) / rx) - 3;
  const c1 = Math.ceil((lxMax - ox) / rx) + 3;
  const r0 = Math.floor((lyMax - oy) / ry) - 3;
  const r1 = Math.ceil((lyMin - oy) / ry) + 3;
  const sw = c1 - c0, sh = r1 - r0;
  console.log(`${kind}: reading ${sw} x ${sh} source pixels...`);
  const src = await readWindowWithRetry(image, c0, r0, sw, sh);

  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const [lx, ly] = lambertAt(x + 0.5, y + 0.5);
      // Continuous source pixel coordinates (pixel centres at .5).
      const sx = (lx - ox) / rx - c0 - 0.5;
      const sy = (ly - oy) / ry - r0 - 0.5;
      const i = Math.floor(sx), j = Math.floor(sy);
      const tx = sx - i, ty = sy - j;
      const k = j * sw + i;
      const a = src[k], b = src[k + 1], c = src[k + sw], d = src[k + sw + 1];
      if (a === NODATA || b === NODATA || c === NODATA || d === NODATA) {
        // Fall back to nearest neighbour near no-data edges.
        const n = src[Math.round(sy) * sw + Math.round(sx)];
        out[y * W + x] = n === NODATA ? NaN : n;
      } else {
        out[y * W + x] = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
      }
    }
  }
  let nan = 0, min = Infinity, max = -Infinity;
  for (const v of out) { if (Number.isNaN(v)) nan++; else { min = Math.min(min, v); max = Math.max(max, v); } }
  console.log(`${kind}: min ${min.toFixed(2)} m, max ${max.toFixed(2)} m, no-data ${(100 * nan / out.length).toFixed(1)}%`);
  fs.writeFileSync(path.join(CACHE, `${kind}.f32`), Buffer.from(out.buffer));
}

await fetchModel("dtm");
await fetchModel("dsm");
fs.writeFileSync(path.join(CACHE, "grid.json"), JSON.stringify({ ...EXTENT, resolution: 1 }, null, 2));
console.log("Done.");
