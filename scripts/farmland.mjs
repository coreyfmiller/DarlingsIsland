// Rough estimate of usable farmland on Darlings Island and across the whole map extent.
//
// A 1 m pixel counts as usable farmland when it is:
//   - open: LiDAR canopy (surface minus terrain) under 1.5 m, so no trees or tall shrubs
//   - not water or a mapped wetland (GeoNB hydrographic network)
//   - not a building, a house yard (within 20 m of a building) or a road (within 6 m of a centreline)
//   - slope 15% or less, measured on the bare-earth model over 6 m
// Results are split by slope and by elevation (land below 5 m floods in big spring freshets), and
// compared with the land DNR mapped as agricultural in its 2013 non-forest inventory.
//
// Output: printed table, cache/farmland.json, cache/landclass.u8 (class per pixel) and
// cache/farmland-map.jpg (colour-coded map).
import fs from "node:fs";
import path from "node:path";
import jpeg from "jpeg-js";
import { CACHE } from "./config.mjs";
import { W, H, toLocal, fillPolygons, bufferLines, queryGeoNB as query, readF32 } from "./raster.mjs";
const OPEN_MAX = 1.5, SLOPE_MAX = 0.15, YARD = 20, ROAD = 6, FLOOD_ELEV = 5;

// ------------------------------------------------------------------------------------------------
// Data

const dtm = readF32("dtm.f32");
const dsm = readF32("dsm.f32");
const island = await query("GeoNB_DNR_NBHN/MapServer/12", "NAME1='Darlings Island'", "island.json");
const wetlands = await query("GeoNB_DNR_NBHN/MapServer/11", "1=1", "wetlands.json");
const agriculture = await query("GeoNB_DNR_NonForest/MapServer/0", "1=1", "agriculture.json");
const roads = await query("GeoNB_Basemap_NBRN/MapServer/1", "1=1", "roads.json");
const water = JSON.parse(fs.readFileSync(path.join(CACHE, "water.json"), "utf8"));
const buildings = JSON.parse(fs.readFileSync(path.join(CACHE, "buildings.json"), "utf8"));
console.log(`Island polygons ${island.length}, wetlands ${wetlands.length}, agricultural ${agriculture.length}, roads ${roads.length}, buildings ${buildings.length}`);

// ------------------------------------------------------------------------------------------------
// Masks

const islandMask = new Uint8Array(W * H); fillPolygons(island, islandMask);
const waterMask = new Uint8Array(W * H); fillPolygons(water, waterMask);
const wetMask = new Uint8Array(W * H); fillPolygons(wetlands, wetMask);
const agMask = new Uint8Array(W * H); fillPolygons(agriculture, agMask);
const builtMask = new Uint8Array(W * H);
// Yards: buffer every footprint edge (outline rings as lines), plus the footprints themselves.
fillPolygons(buildings, builtMask);
bufferLines(buildings.flatMap((b) => b.geometry.rings.map((r) => r.map(toLocal))), builtMask, YARD);
const roadMask = new Uint8Array(W * H);
bufferLines(roads.flatMap((f) => f.geometry.paths.map((p) => p.map(toLocal))), roadMask, ROAD);

// Slope from the bare-earth model using a 6 m baseline (central difference over +/-3 m).
function slopeAt(x, y) {
  const s = 3;
  const xa = Math.max(0, x - s), xb = Math.min(W - 1, x + s), ya = Math.max(0, y - s), yb = Math.min(H - 1, y + s);
  const gx = (dtm[y * W + xb] - dtm[y * W + xa]) / (xb - xa);
  const gy = (dtm[yb * W + x] - dtm[ya * W + x]) / (yb - ya);
  return Math.hypot(gx, gy);
}

// ------------------------------------------------------------------------------------------------
// Classification and tallies

const CLASS = { WATER: 0, WET: 1, BUILT: 2, ROAD: 3, TREED: 4, STEEP: 5, FARM_FLAT: 6, FARM_GENTLE: 7, FARM_MODERATE: 8 };
const COLOURS = [[40, 80, 110], [90, 140, 130], [200, 70, 60], [120, 120, 120], [30, 90, 40], [150, 110, 70], [250, 230, 80], [200, 220, 80], [150, 190, 90]];
const blank = () => ({ total: 0, classes: new Array(9).fill(0), farmLow: 0, farmInAg: 0, agTotal: 0, agOpen: 0 });
const stats = { island: blank(), map: blank() };
const img = Buffer.alloc(W * H * 4);
const classRaster = new Uint8Array(W * H);

for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const k = y * W + x;
    let c;
    if (waterMask[k]) c = CLASS.WATER;
    else if (wetMask[k]) c = CLASS.WET;
    else if (builtMask[k]) c = CLASS.BUILT;
    else if (roadMask[k]) c = CLASS.ROAD;
    else if (dsm[k] - dtm[k] >= OPEN_MAX) c = CLASS.TREED;
    else {
      const s = slopeAt(x, y);
      c = s > SLOPE_MAX ? CLASS.STEEP : s <= 0.05 ? CLASS.FARM_FLAT : s <= 0.10 ? CLASS.FARM_GENTLE : CLASS.FARM_MODERATE;
    }
    classRaster[k] = c;
    const farm = c >= CLASS.FARM_FLAT;
    for (const [name, inArea] of [["map", true], ["island", islandMask[k] === 1]]) {
      if (!inArea) continue;
      const st = stats[name];
      st.total++;
      st.classes[c]++;
      if (farm && dtm[k] < FLOOD_ELEV) st.farmLow++;
      if (farm && agMask[k]) st.farmInAg++;
      if (agMask[k]) { st.agTotal++; if (dsm[k] - dtm[k] < OPEN_MAX) st.agOpen++; }
    }
    const col = COLOURS[c];
    const o = k * 4;
    // Outside the island, colours are dimmed so the island stands out.
    const f = islandMask[k] ? 1 : 0.55;
    img[o] = col[0] * f; img[o + 1] = col[1] * f; img[o + 2] = col[2] * f; img[o + 3] = 255;
  }
}

// ------------------------------------------------------------------------------------------------
// Report

const ha = (px) => px / 10000;
const ac = (px) => px / 4046.86;
const row = (label, px) => console.log(`  ${label.padEnd(42)} ${ha(px).toFixed(0).padStart(6)} ha ${ac(px).toFixed(0).padStart(7)} acres`);
const result = {};
for (const [name, st] of Object.entries(stats)) {
  const farm = st.classes[6] + st.classes[7] + st.classes[8];
  console.log(`\n${name === "island" ? "DARLINGS ISLAND" : `WHOLE MAP (${W / 1000} x ${H / 1000} km)`}`);
  row("Total land and water", st.total);
  row("Water", st.classes[0]);
  row("Mapped wetland", st.classes[1]);
  row("Buildings and yards (20 m)", st.classes[2]);
  row("Roads", st.classes[3]);
  row("Trees and shrubs over 1.5 m", st.classes[4]);
  row("Open but steeper than 15%", st.classes[5]);
  row("USABLE OPEN FARMLAND", farm);
  row("   flat (0-5% slope)", st.classes[6]);
  row("   gentle (5-10%)", st.classes[7]);
  row("   moderate (10-15%)", st.classes[8]);
  row("   of which below 5 m elevation (floods)", st.farmLow);
  row("   of which in DNR-mapped agriculture", st.farmInAg);
  row("DNR-mapped agricultural land (2013)", st.agTotal);
  row("   of it still open today", st.agOpen);
  result[name] = { hectares: Object.fromEntries(Object.entries(CLASS).map(([n, i]) => [n, +ha(st.classes[i]).toFixed(1)])), farmHa: +ha(farm).toFixed(1), farmBelow5mHa: +ha(st.farmLow).toFixed(1), farmInDnrAgHa: +ha(st.farmInAg).toFixed(1), dnrAgHa: +ha(st.agTotal).toFixed(1), dnrAgOpenHa: +ha(st.agOpen).toFixed(1) };
}
fs.writeFileSync(path.join(CACHE, "farmland.json"), JSON.stringify(result, null, 2));
// Per-pixel class (see CLASS) for scripts/parcels.mjs.
fs.writeFileSync(path.join(CACHE, "landclass.u8"), classRaster);

// Half-resolution map image for checking the classification.
const hw = W / 2, hh = H / 2, small = Buffer.alloc(hw * hh * 4);
for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) {
  const s = ((y * 2) * W + x * 2) * 4, d = (y * hw + x) * 4;
  small[d] = img[s]; small[d + 1] = img[s + 1]; small[d + 2] = img[s + 2]; small[d + 3] = 255;
}
fs.writeFileSync(path.join(CACHE, "farmland-map.jpg"), jpeg.encode({ data: small, width: hw, height: hh }, 85).data);
console.log("\nSaved cache/farmland.json and cache/farmland-map.jpg");
