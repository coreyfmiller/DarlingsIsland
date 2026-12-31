// Road centrelines for drive mode: NB Road Network (GeoNB_Basemap_NBRN layer 1), already cached by
// farmland.mjs. Writes public/data/roads.json: [{ name, speed (km/h or null), paved, lanes,
// pts: [[u, v], ...] }] in local metres like the other data files.
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./config.mjs";
import { queryGeoNB, toLocal } from "./raster.mjs";

const roads = await queryGeoNB("GeoNB_Basemap_NBRN/MapServer/1", "1=1", "roads.json");
const clean = (s) => (s && s !== "None" && s !== "null" ? s : null);
const title = (s) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const out = [];
for (const f of roads) {
  const a = f.attributes;
  const street = clean(a.Formatted_Street_Name) ?? clean(a.Left_Street_Name);
  const route = clean(a.Route_Number_1);
  const name = street ? title(street) : route ? `Route ${route}` : null;
  const speed = [a.Speed_Restrictions_Both, a.Speed_Restrictions_Left, a.Speed_Restrictions_Right].find((s) => s > 0) ?? null;
  for (const p of f.geometry?.paths ?? []) {
    out.push({
      name, speed, lanes: a.Number_Of_Lanes > 0 ? a.Number_Of_Lanes : 2,
      paved: clean(a.Paved_Status) === "Paved",
      pts: p.map(toLocal).map(([u, v]) => [+u.toFixed(1), +v.toFixed(1)]),
    });
  }
}
fs.writeFileSync(path.join(ROOT, "public", "data", "roads.json"), JSON.stringify(out));
console.log(`roads.json: ${out.length} road lines, ${out.filter((r) => r.name).length} named`);
