// Property assessment and sales for the properties on the map, from Service New Brunswick's open
// data (Property Assessment Data, GeoNB, Open Government Licence - New Brunswick). Updated monthly.
//
// Downloads cache/evan.zip (about 35 MB) if it isn't there, unpacks it to cache/evan/, and writes
// public/data/assessment.json. Pass --refresh to download it again.
//
// Only non-identifying fields are kept: assessed value and tax levy by year, property type,
// civic address and sale dates and prices. The file has no owner names.
//
// Sales: prices under $1,000 are transfers at a nominal price (family, estate, corrections), not
// market sales; they are counted, not listed. The same price recorded twice within 90 days is one sale.
//
// Output: { updated, pidPan: { pid: pan }, pans: { pan: { addr, type, years: [[year, value, tax]],
//           sales: [[date, price]], transfers, pids } } }

import { existsSync, readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";

const ZIP = "cache/evan.zip", DIR = "cache/evan";
const URL = "https://geonb.snb.ca/downloads/evan/geonb_evan_tsv.zip";
const NOMINAL = 1000, SAME_SALE_DAYS = 90;

if (process.argv.includes("--refresh") || !existsSync(ZIP) || statSync(ZIP).size < 1e6) {
  console.log("Downloading", URL);
  const r = await fetch(URL);
  if (!r.ok) throw new Error(`download failed: HTTP ${r.status}`);
  writeFileSync(ZIP, Buffer.from(await r.arrayBuffer()));
}
if (process.argv.includes("--refresh") || !existsSync(`${DIR}/Sales.tsv`)) {
  mkdirSync(DIR, { recursive: true });
  // bsdtar (built into Windows 10+ and macOS) reads zip files.
  execFileSync("tar", ["-xf", ZIP, "-C", DIR]);
}

const rows = (f) => readFileSync(`${DIR}/${f}`, "utf8").split(/\r?\n/).slice(1).filter(Boolean).map((l) => l.split("\t"));
const updated = readFileSync(`${DIR}/read_me.txt`, "utf8").match(/\*\*DATE\*\*\s*([0-9-]+)/)?.[1] ?? null;

// Properties on the map.
const parcels = JSON.parse(readFileSync("public/data/parcels.json", "utf8"));
const onMap = new Set(parcels.map((p) => p.pid));
const pidPan = {}, pidsOfPan = new Map();
for (const [pid, pan] of rows("PIDPAN.tsv")) {
  if (!pan) continue;
  if (!pidsOfPan.has(pan)) pidsOfPan.set(pan, new Set());
  pidsOfPan.get(pan).add(pid);
  if (onMap.has(pid) && !pidPan[pid]) pidPan[pid] = pan;
}
const wanted = new Set(Object.values(pidPan));

// "RESIDENCE & LOT" -> "Residence & lot"; "344 DARLINGS ISLAND RD" -> "344 Darlings Island Rd".
const sentence = (t) => { t = (t ?? "").trim().toLowerCase(); return t ? t[0].toUpperCase() + t.slice(1) : ""; };
const title = (t) => (t ?? "").trim().toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

const pans = {};
const entry = (pan) => (pans[pan] ??= { addr: "", type: "", years: [], sales: [], transfers: 0, pids: pidsOfPan.get(pan)?.size ?? 1 });
for (const [pan, addr, , desc] of rows("Tombstone.tsv")) {
  if (!wanted.has(pan)) continue;
  const e = entry(pan);
  e.addr = title(addr);
  e.type = sentence((desc ?? "").replace(/\s*r#\s*\d+/gi, "")); // drop mobile home registration numbers
}
for (const [pan, yr, val, tax] of rows("Assessment.tsv")) {
  if (!wanted.has(pan)) continue;
  entry(pan).years.push([+yr, Math.round(+val), tax === "" ? null : +(+tax).toFixed(2)]);
}
const rawSales = new Map();
for (const [pan, date, price] of rows("Sales.tsv")) {
  if (!wanted.has(pan)) continue;
  if (!rawSales.has(pan)) rawSales.set(pan, []);
  rawSales.get(pan).push([date.slice(0, 10), Math.round(+price)]);
}
const day = (d) => Date.parse(d) / 86400000;
for (const [pan, list] of rawSales) {
  const e = entry(pan);
  list.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  for (const [date, price] of list) {
    if (price < NOMINAL) { e.transfers++; continue; }
    const last = e.sales[e.sales.length - 1];
    if (last && last[1] === price && day(date) - day(last[0]) <= SAME_SALE_DAYS) continue; // recorded twice
    e.sales.push([date, price]);
  }
  e.sales.reverse(); // newest first
}
for (const e of Object.values(pans)) e.years.sort((a, b) => a[0] - b[0]);

mkdirSync("public/data", { recursive: true });
writeFileSync("public/data/assessment.json", JSON.stringify({ updated, pidPan, pans }));
const list = Object.values(pans);
console.log(`assessment.json: ${Object.keys(pidPan).length} of ${parcels.length} PIDs matched, ${list.length} assessment accounts, ` +
  `${list.filter((e) => e.sales.length).length} with market sales (${list.reduce((s, e) => s + e.sales.length, 0)} sales), ` +
  `${list.reduce((s, e) => s + e.transfers, 0)} nominal transfers left out. Data date ${updated}.`);
