// Downloads GeoNB hydrographic network water body polygons (NBHN layer 13) for the extent in
// EPSG:2953. Output: cache/water.json
import fs from "node:fs";
import path from "node:path";
import { CACHE, EXTENT } from "./config.mjs";

const SERVICE = "https://geonb.snb.ca/arcgis/rest/services/GeoNB_DNR_NBHN/MapServer/13/query";
const params = new URLSearchParams({
  where: "1=1",
  geometry: `${EXTENT.minX},${EXTENT.minY},${EXTENT.maxX},${EXTENT.maxY}`,
  geometryType: "esriGeometryEnvelope",
  inSR: "2953",
  outSR: "2953",
  spatialRel: "esriSpatialRelIntersects",
  outFields: "*",
  f: "json",
});
const res = await fetch(`${SERVICE}?${params}`);
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const json = await res.json();
if (json.error) throw new Error(JSON.stringify(json.error));
fs.mkdirSync(CACHE, { recursive: true });
fs.writeFileSync(path.join(CACHE, "water.json"), JSON.stringify(json.features));
console.log(`Water bodies: ${json.features.length}, rings: ${json.features.reduce((n, f) => n + f.geometry.rings.length, 0)}`);
