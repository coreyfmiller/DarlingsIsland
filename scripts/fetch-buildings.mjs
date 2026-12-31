// Downloads GeoNB building footprints for the extent in EPSG:2953. Output: cache/buildings.json
import fs from "node:fs";
import path from "node:path";
import { CACHE, EXTENT } from "./config.mjs";

const SERVICE = "https://geonb.snb.ca/arcgis/rest/services/GeoNB_SNB_Buildings/MapServer/0/query";
const PAGE = 1000;

fs.mkdirSync(CACHE, { recursive: true });
const features = [];
for (let offset = 0; ; offset += PAGE) {
  const params = new URLSearchParams({
    where: "1=1",
    geometry: `${EXTENT.minX},${EXTENT.minY},${EXTENT.maxX},${EXTENT.maxY}`,
    geometryType: "esriGeometryEnvelope",
    inSR: "2953",
    outSR: "2953",
    spatialRel: "esriSpatialRelIntersects",
    outFields: "BuildingID,min_g_elev,max_b_elev,year,source",
    orderByFields: "OBJECTID",
    resultOffset: String(offset),
    resultRecordCount: String(PAGE),
    f: "json",
  });
  const res = await fetch(`${SERVICE}?${params}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(JSON.stringify(json.error));
  features.push(...json.features);
  console.log(`fetched ${features.length}`);
  if (!json.exceededTransferLimit && json.features.length < PAGE) break;
}
fs.writeFileSync(path.join(CACHE, "buildings.json"), JSON.stringify(features));
console.log(`Buildings: ${features.length}`);
