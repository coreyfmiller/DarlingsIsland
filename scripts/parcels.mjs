// Property parcels (Service New Brunswick, via GeoNB) with per-parcel land statistics.
// Run after farmland.mjs, which writes the land class raster used here.
//
// Outputs:
//   public/data/parcels.json  outlines (local u/v metres) and statistics for the viewer
//   public/data/parcels.csv   the same statistics as a spreadsheet
//
// Statistics only cover the part of a parcel inside the map extent; such parcels are flagged "partial".
// The parcel layer contains PID, PAN and map references but no owner names.
import fs from "node:fs";
import path from "node:path";
import { CACHE, OUT, TREE_POS_SCALE } from "./config.mjs";
// wood.js is a browser module (the package is CommonJS), so load it as a data: URL module.
const { treeCords } = await import("data:text/javascript," + encodeURIComponent(fs.readFileSync(path.join(path.dirname(OUT), "wood.js"), "utf8")));
import { W, H, toLocal, fillPolygons, queryGeoNB, readF32 } from "./raster.mjs";

const FLOOD_ELEV = 5;
const parcels = await queryGeoNB("GeoNB_SNB_Parcels/MapServer/0", "1=1", "parcels.json");
const island = await queryGeoNB("GeoNB_DNR_NBHN/MapServer/12", "NAME1='Darlings Island'", "island.json");
const buildings = JSON.parse(fs.readFileSync(path.join(CACHE, "buildings.json"), "utf8"));
const landclass = new Uint8Array(fs.readFileSync(path.join(CACHE, "landclass.u8")));
const dtm = readF32("dtm.f32");
console.log(`Parcels ${parcels.length}`);

// Parcel id raster (index + 1; 0 = no parcel, e.g. roads and water outside any lot).
const ids = new Uint16Array(W * H);
fillPolygons(parcels, ids, (_, i) => i + 1);
const islandMask = new Uint8Array(W * H);
fillPolygons(island, islandMask);

// Class indices match CLASS in farmland.mjs.
const NAMES = ["water", "wetland", "builtYard", "road", "treed", "steep", "farmFlat", "farmGentle", "farmModerate"];
const n = parcels.length;
const counts = Array.from({ length: n }, () => new Float64Array(NAMES.length));
const pix = new Float64Array(n), onIsland = new Float64Array(n), farmLow = new Float64Array(n);
const eMin = new Float64Array(n).fill(Infinity), eMax = new Float64Array(n).fill(-Infinity), eSum = new Float64Array(n);
for (let k = 0; k < ids.length; k++) {
  const id = ids[k];
  if (!id) continue;
  const i = id - 1, c = landclass[k], z = dtm[k];
  pix[i]++;
  counts[i][c]++;
  if (islandMask[k]) onIsland[i]++;
  if (c >= 6 && z < FLOOD_ELEV) farmLow[i]++;
  if (c > 1) { eMin[i] = Math.min(eMin[i], z); eMax[i] = Math.max(eMax[i], z); eSum[i] += z; }
}

// Buildings by footprint centroid, trees by position.
const nBuildings = new Uint32Array(n), nTrees = new Uint32Array(n);
const cordsHard = new Float64Array(n), cordsSoft = new Float64Array(n); // standing firewood, see wood.js
for (const b of buildings) {
  const pts = b.geometry.rings[0].map(toLocal);
  const u = pts.reduce((s, p) => s + p[0], 0) / pts.length, v = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  if (u >= 0 && v >= 0 && u < W && v < H) { const id = ids[Math.floor(v) * W + Math.floor(u)]; if (id) nBuildings[id - 1]++; }
}
const trees = fs.readFileSync(path.join(OUT, "trees.bin"));
for (let o = 0; o < trees.length; o += 8) {
  const u = Math.floor(trees.readUInt16LE(o) / TREE_POS_SCALE), v = Math.floor(trees.readUInt16LE(o + 2) / TREE_POS_SCALE);
  const id = ids[v * W + u];
  if (id) nTrees[id - 1]++;
}
// Firewood: each tree stands for its share of the lot's wooded area (see wood.js).
for (let o = 0; o < trees.length; o += 8) {
  const u = Math.floor(trees.readUInt16LE(o) / TREE_POS_SCALE), v = Math.floor(trees.readUInt16LE(o + 2) / TREE_POS_SCALE);
  const id = ids[v * W + u];
  if (!id) continue;
  const share = counts[id - 1][4] / nTrees[id - 1]; // m� of woods per detected tree (1 m pixels)
  const cords = treeCords(trees.readUInt8(o + 6) / 4, share);
  if (trees.readUInt8(o + 7) & 128) cordsSoft[id - 1] += cords; else cordsHard[id - 1] += cords;
}

const ha = (px) => +(px / 10000).toFixed(2);
const out = [];
parcels.forEach((f, i) => {
  if (!pix[i]) return; // touches the extent box but no pixel centre inside
  const a = f.attributes, c = counts[i];
  const farm = c[6] + c[7] + c[8];
  out.push({
    pid: a.PID,
    pan: a.PAN_CODE || null,
    county: a.COUNTY,
    propertyMap: a.PROPERTY_MAP,
    titles: a.Titles_Status,
    updated: a.LAST_UPDATE,
    areaHa: +(a.Shape_Area / 10000).toFixed(2),
    partial: a.Shape_Area > pix[i] * 1.02,
    island: onIsland[i] / pix[i] > 0.5,
    farmHa: ha(farm),
    farmFlatHa: ha(c[6]),
    farmGentleHa: ha(c[7]),
    farmModerateHa: ha(c[8]),
    farmBelow5mHa: ha(farmLow[i]),
    treedHa: ha(c[4]),
    wetlandHa: ha(c[1]),
    waterHa: ha(c[0]),
    builtYardHa: ha(c[2]),
    roadHa: ha(c[3]),
    steepOpenHa: ha(c[5]),
    buildings: nBuildings[i],
    trees: nTrees[i],
    cordsHard: Math.round(cordsHard[i]),
    cordsSoft: Math.round(cordsSoft[i]),
    elevMin: Number.isFinite(eMin[i]) ? +eMin[i].toFixed(1) : null,
    elevMax: Number.isFinite(eMax[i]) ? +eMax[i].toFixed(1) : null,
    rings: f.geometry.rings.map((r) => r.map(toLocal).map(([u, v]) => [+u.toFixed(1), +v.toFixed(1)])),
  });
});
out.sort((a, b) => a.pid.localeCompare(b.pid));
fs.writeFileSync(path.join(OUT, "parcels.json"), JSON.stringify(out));

const cols = ["pid", "pan", "county", "propertyMap", "titles", "updated", "areaHa", "partial", "island", "farmHa", "farmFlatHa",
  "farmGentleHa", "farmModerateHa", "farmBelow5mHa", "treedHa", "wetlandHa", "waterHa", "builtYardHa", "roadHa", "steepOpenHa",
  "buildings", "trees", "cordsHard", "cordsSoft", "elevMin", "elevMax"];
const csv = [cols.join(",")].concat(out.map((p) => cols.map((k) => {
  const v = p[k] ?? "";
  return typeof v === "string" && /[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}).join(","))).join("\r\n");
fs.writeFileSync(path.join(OUT, "parcels.csv"), csv);

const isl = out.filter((p) => p.island);
const top = [...isl].sort((a, b) => b.farmHa - a.farmHa).slice(0, 10);
console.log(`Wrote ${out.length} parcels (${isl.length} on the island).`);
console.log(`Island farmland across parcels: ${isl.reduce((s, p) => s + p.farmHa, 0).toFixed(1)} ha`);
console.log("Top island parcels by usable farmland:");
for (const p of top) console.log(`  PID ${p.pid}  ${String(p.areaHa).padStart(6)} ha lot  ${String(p.farmHa).padStart(5)} ha farmland  ${String(p.treedHa).padStart(5)} ha trees`);
