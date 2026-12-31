// Driveways from OpenStreetMap (highway=service: driveways and other service roads), which the NB
// Road Network doesn't include. Writes public/data/driveways.json: [{ paved, kind, bridge (true, or
// "covered" for a covered bridge; only on bridges), pts: [[u, v], ...] }].
// OSM data is © OpenStreetMap contributors, Open Database Licence (credited in the viewer and README).
import fs from "node:fs";
import path from "node:path";
import { CACHE, EXTENT, OUT, toNB, nbToWgs } from "./config.mjs";
import { toLocal } from "./raster.mjs";
const file = path.join(CACHE, "osm-driveways.json");
if (!fs.existsSync(file)) {
  const [w, s] = nbToWgs.forward([EXTENT.minX, EXTENT.minY]), [e, n] = nbToWgs.forward([EXTENT.maxX, EXTENT.maxY]);
  const q = `[out:json][timeout:90];way["highway"="service"](${s},${w},${n},${e});out tags geom;`;
  const res = await fetch("https://overpass-api.de/api/interpreter", {
    method: "POST", body: "data=" + encodeURIComponent(q),
    headers: { "User-Agent": "darlings-island-map (personal planning tool)", "Content-Type": "application/x-www-form-urlencoded" },
  });
  if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
  fs.writeFileSync(file, await res.text());
}
const osm = JSON.parse(fs.readFileSync(file, "utf8"));
const PAVED = new Set(["asphalt", "paved", "concrete", "paving_stones", "chipseal"]);
const out = [];
for (const way of osm.elements) {
  if (!way.geometry || way.geometry.length < 2) continue;
  if (way.tags.access === "no" || way.tags.area === "yes") continue;
  out.push({
    paved: PAVED.has(way.tags.surface),
    kind: way.tags.service === "driveway" ? "Driveway" : "Lane",
    ...(way.tags.bridge && way.tags.bridge !== "no" ? { bridge: way.tags.bridge === "covered" ? "covered" : true } : {}),
    pts: way.geometry.map((p) => toLocal(toNB.forward([p.lon, p.lat]))).map(([u, v]) => [+u.toFixed(1), +v.toFixed(1)]),
  });
}
fs.writeFileSync(path.join(OUT, "driveways.json"), JSON.stringify(out));
console.log(`driveways.json: ${out.length} (${out.filter((d) => d.kind === "Driveway").length} driveways, ${out.filter((d) => d.paved).length} paved)`);
