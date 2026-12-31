// Downloads GeoNB aerial photos, one JPEG per terrain chunk, in EPSG:2953 so they line up exactly
// with the terrain grid. Output: public/data/imagery/<col>_<row>.jpg (row 0 = north).
// With --hd: 2048 px per chunk (about 0.24 m per pixel) into public/data/imagery-hd/, used for the
// chunks nearest the camera. GeoNB's 2021 photos hold real detail down to roughly that size.
import fs from "node:fs";
import path from "node:path";
import { CHUNK, EXTENT, IMAGE_PX, OUT } from "./config.mjs";

const SERVICE = "https://geonb.snb.ca/arcgis/rest/services/GeoNB_Basemap_Imagery/MapServer/export";
const HD = process.argv.includes("--hd");
const PX = HD ? 2048 : IMAGE_PX;
const dir = path.join(OUT, HD ? "imagery-hd" : "imagery");
fs.mkdirSync(dir, { recursive: true });

const cols = EXTENT.width / CHUNK;
const rows = EXTENT.height / CHUNK;
const jobs = [];
for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) jobs.push([c, r]);

async function fetchChunk([c, r]) {
  const file = path.join(dir, `${c}_${r}.jpg`);
  if (fs.existsSync(file)) return;
  const xmin = EXTENT.minX + c * CHUNK;
  const ymax = EXTENT.maxY - r * CHUNK;
  const params = new URLSearchParams({
    bbox: `${xmin},${ymax - CHUNK},${xmin + CHUNK},${ymax}`,
    bboxSR: "2953",
    imageSR: "2953",
    size: `${PX},${PX}`,
    format: "jpg",
    compressionQuality: HD ? "85" : "75",
    transparent: "false",
    f: "image",
  });
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${SERVICE}?${params}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const type = res.headers.get("content-type") ?? "";
      if (!type.startsWith("image/")) throw new Error(`unexpected ${type}: ${(await res.text()).slice(0, 200)}`);
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      return;
    } catch (err) {
      if (attempt >= 4) throw err;
      await new Promise((res) => setTimeout(res, 1500 * attempt));
    }
  }
}

// Four requests at a time to stay polite to the provincial server.
let next = 0, done = 0;
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (next < jobs.length) {
      await fetchChunk(jobs[next++]);
      if (++done % 20 === 0) console.log(`${done}/${jobs.length}`);
    }
  })
);
console.log(`Imagery done: ${jobs.length} chunks.`);
