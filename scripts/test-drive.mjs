// Checks drive mode in headless Chrome (server must be running on :8080). Headless Chrome renders
// about 1 frame a second, so the test presses keys and then steps the simulation itself at 60 Hz
// (window.viewer.drive.update). Covers: entering, acceleration and the road speed limit, steering,
// braking and reverse, handbrake, building collision, water, the vehicle choice, cameras, the HUD,
// that map keys don't leak through, and exiting. Saves cache/drive-*.png.
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./config.mjs";
const browser = await puppeteer.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: "new",
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 850 });
const errors = [];
page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("404")) errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(e.message));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (name) => page.screenshot({ path: path.join(ROOT, "cache", `drive-${name}.png`) });
const state = () => page.evaluate(() => window.viewer.drive.state);
const step = (seconds) => page.evaluate((n) => { for (let i = 0; i < n; i++) window.viewer.drive.update(1 / 60); }, Math.round(seconds * 60));
const kmh = (s) => (s.speed * 3.6).toFixed(0);
async function hold(key, seconds) { await page.keyboard.down(key); await step(seconds); await page.keyboard.up(key); }

await page.goto("http://localhost:8080/", { waitUntil: "networkidle0", timeout: 180000 });
await page.waitForFunction(() => document.getElementById("loading").style.display === "none", { timeout: 180000 });

// Start on a long straight-ish paved road with a 50 km/h sign value.
const roads = JSON.parse(fs.readFileSync(path.join(ROOT, "public", "data", "roads.json"), "utf8"));
// Roads come back whole, so some run off the map: start at a point well inside it.
const inside = ([u, v]) => u > 300 && u < 6200 && v > 300 && v < 6700;
const road = roads.filter((r) => r.paved && r.speed && r.pts.filter(inside).length > 4).sort((a, b) => b.pts.length - a.pts.length)[0];
console.log("start road:", road.name, road.speed, "km/h");
const i0 = road.pts.findIndex((p, i) => i > 0 && inside(p) && inside(road.pts[i + 1] ?? [0, 0]));
const [p0, p1] = [road.pts[i0], road.pts[i0 + 1]];
const heading = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
await page.evaluate(([u, v]) => { const { controls } = window.viewer; controls.target.set(u - 3250, controls.target.y, v - 3500); }, p0);
await page.click("#drive-btn");
await wait(1500);
await page.evaluate(([u, v], h) => window.viewer.drive.teleport(u, v, h), p0, heading);
let s = await state();
console.log("entered:", await page.evaluate(() => window.viewer.drive.active), "| panel hidden:", await page.$eval("#panel", (e) => getComputedStyle(e).display === "none"), "| vehicle:", s.vehicle);
const target0 = await page.evaluate(() => window.viewer.controls.target.toArray());

await hold("w", 3);
s = await state();
console.log(`  (blocked at start: ${await page.evaluate(([u, v], h) => window.viewer.drive.blockedAt(u, v, h), p0, heading)})`);
console.log(`W for 3 s: ${kmh(s)} km/h on "${s.surface}", trip ${s.odo.toFixed(0)} m`);
console.log("HUD:", await page.$eval("#drive-road", (e) => e.innerText), "|", await page.$eval("#drive-speed", (e) => e.innerText), "km/h");
const h0 = s.heading;
await page.keyboard.down("w");
await hold("d", 1.5);
await page.keyboard.up("w");
s = await state();
console.log(`W + D 1.5 s: heading changed ${(((s.heading - h0) * 180) / Math.PI).toFixed(0)} deg (positive = right)`);
await hold("s", 4);
s = await state();
console.log(`S 4 s: ${kmh(s)} km/h (negative = reversing)`);
await step(2);
await hold(" ", 1);
s = await state();
console.log(`handbrake: ${kmh(s)} km/h`);

// Map keys must not leak through: Q/E/M do nothing, and the map's own WASD isn't running.
await page.keyboard.press("m");
console.log("M didn't start measuring:", !(await page.evaluate(() => window.viewer.measure.active)));

// Building collision: teleport 12 m from an existing house, facing it, and drive at it.
// The first gable house from the middle of the list with clear ground 14 m in front of it.
const { b, hb, start, free } = await page.evaluate(() => {
  const list = window.viewer.buildingData.filter((x) => x.type === "gable");
  let pick = null;
  for (let k = 0; k < list.length && !pick; k++) {
    const b = list[(Math.floor(list.length / 2) + k) % list.length];
    const hb = Math.atan2(b.axis[0], -b.axis[1]); // face across the house's long side
    const start = [b.center[0] - Math.cos(hb) * (b.halfWid + 14), b.center[1] - Math.sin(hb) * (b.halfWid + 14)];
    const free = window.viewer.drive.blockedAt(start[0], start[1], hb);
    if (!free || k === list.length - 1) pick = { b, hb, start, free };
  }
  return pick;
});
await page.evaluate((u, v, h) => window.viewer.drive.teleport(u, v, h), start[0], start[1], hb);
await page.$eval("#drive-trees", (e) => (e.checked = false));
await hold("w", 4);
s = await state();
const gap = Math.hypot(s.u - b.center[0], s.v - b.center[1]);
console.log(`drove at a house (start ${free ?? "clear"}): stopped ${gap.toFixed(1)} m from its centre (half width ${b.halfWid.toFixed(1)} m), message "${s.message}"`);
await page.$eval("#drive-trees", (e) => (e.checked = true));

// Water: from the island's shore, drive toward the river.
const shore = await page.evaluate(() => {
  const d = window.viewer.drive, c = window.viewer.islandCentre;
  for (let a = 0; a < Math.PI * 2; a += 0.3) {
    let u = c.x + 3250, v = c.z + 3500;
    for (let r = 0; r < 2000; r += 2) {
      const pu = u + Math.cos(a) * r, pv = v + Math.sin(a) * r;
      if (d.ground(pu, pv) < 0.2) return { u: pu - Math.cos(a) * 25, v: pv - Math.sin(a) * 25, h: a };
    }
  }
  return null;
});
if (shore) {
  await page.evaluate((s) => window.viewer.drive.teleport(s.u, s.v, s.h), shore);
  await page.$eval("#drive-trees", (e) => (e.checked = false));
  await hold("w", 5);
  s = await state();
  console.log(`drove at the river: ground under vehicle ${(await page.evaluate((s) => window.viewer.drive.ground(s.u, s.v), s)).toFixed(2)} m, message "${s.message}", surface "${s.surface}"`);
  await page.$eval("#drive-trees", (e) => (e.checked = true));
}

// Climbing: find a steep, tree-free bank (about 50-70% over 6 m) and try it with the tractor
// (limit 60%) and the ATV (limit 100%).
const steep = await page.evaluate(() => {
  const d = window.viewer.drive, c = window.viewer.islandCentre;
  for (let r = 50; r < 1500; r += 7) for (let a = 0; a < Math.PI * 2; a += 0.2) {
    const u = c.x + 3250 + Math.cos(a) * r, v = c.z + 3500 + Math.sin(a) * r;
    for (let h = 0; h < Math.PI * 2; h += Math.PI / 8) {
      const g0 = d.ground(u, v), g1 = d.ground(u + Math.cos(h) * 6, v + Math.sin(h) * 6), g2 = d.ground(u + Math.cos(h) * 12, v + Math.sin(h) * 12);
      if ((g1 - g0) / 6 > 0.65 && (g2 - g1) / 6 > 0.65 && (g2 - g0) / 12 < 0.95 && g0 > 2 && !d.blockedAt(u - Math.cos(h) * 4, v - Math.sin(h) * 4, h)) return { u: u - Math.cos(h) * 4, v: v - Math.sin(h) * 4, h, grade: (g2 - g0) / 12 };
    }
  }
  return null;
});
console.log("steep bank found:", !!steep);
if (steep) {
  await page.$eval("#drive-trees", (e) => (e.checked = false));
  for (const v of ["tractor", "atv"]) {
    await page.evaluate((v) => { const sel = document.getElementById("drive-vehicle"); sel.value = v; sel.onchange(); }, v);
    await page.evaluate((s) => window.viewer.drive.teleport(s.u, s.v, s.h), steep);
    const y0 = (await state()).y;
    await hold("w", 6);
    s = await state();
    console.log(`${s.vehicle} up a ${(steep.grade * 100).toFixed(0)}% bank: climbed ${(s.y - y0).toFixed(1)} m, ${kmh(s)} km/h`);
  }
  await page.$eval("#drive-trees", (e) => (e.checked = true));
  await page.evaluate(() => { const sel = document.getElementById("drive-vehicle"); sel.value = "pickup"; sel.onchange(); });
}

// Back to the road for pictures; each camera.
await page.evaluate(([u, v], h) => window.viewer.drive.teleport(u, v, h), p0, heading);
await hold("w", 2);
await step(0.5);
for (const name of ["chase", "driver", "top"]) {
  s = await state();
  if (s.camMode !== name) { await page.keyboard.press("c"); await step(0.5); }
  s = await state();
  await step(1);
  await wait(2500);
  await shot(s.camMode);
}
console.log("cameras cycled to:", (await state()).camMode);

// Other vehicles.
for (const v of ["atv", "tractor"]) {
  await page.evaluate((v) => { const sel = document.getElementById("drive-vehicle"); sel.value = v; sel.onchange(); }, v);
  await page.keyboard.press("c"); await page.keyboard.press("c"); // back to chase from wherever
  while ((await state()).camMode !== "chase") await page.keyboard.press("c");
  await page.evaluate(([u, v], h) => window.viewer.drive.teleport(u, v, h), p0, heading);
  await hold("w", 6);
  s = await state();
  console.log(`${s.vehicle}: ${kmh(s)} km/h after 6 s on "${s.surface}", slope ${(s.grade * 100).toFixed(0)}%, message "${s.message}"`);
  await step(1); await wait(2500);
  await shot(v);
}

await page.keyboard.press("Escape");
await wait(1500);
console.log("Esc exits:", !(await page.evaluate(() => window.viewer.drive.active)), "| panel back:", await page.$eval("#panel", (e) => getComputedStyle(e).display !== "none"),
  "| map controls on:", await page.evaluate(() => window.viewer.controls.enabled));
const t1 = await page.evaluate(() => window.viewer.controls.target.toArray());
console.log(`map view moved to the vehicle: ${Math.hypot(t1[0] - target0[0], t1[2] - target0[2]).toFixed(0)} m from the start`);
console.log("errors:", errors.length ? errors : "none");
await browser.close();
