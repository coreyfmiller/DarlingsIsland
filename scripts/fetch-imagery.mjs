// Downloads GeoNB aerial photos, one JPEG per terrain chunk, in EPSG:2953 so they line up exactly
// with the terrain grid. Output: public/data/imagery/<col>_<row>.jpg (row 0 = north).
import fs from "node:fs";
import path from "node:path";
import { CHUNK, EXTENT, IMAGE_PX, OUT } from "./config.mjs";

const SERVICE = "https://geonb.snb.ca/arcgis/rest/services/GeoNB_Basemap_Imagery/MapServer/export";
const dir = path.join(OUT, "imagery");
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
    size: `${IMAGE_PX},${IMAGE_PX}`,
    format: "jpg",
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
