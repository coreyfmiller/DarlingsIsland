// Checks vehicle starting spots and the boat in headless Chrome (server on :8080).
//   - Boat from a view centred on land: launched in open water (draft under the hull and 10 m
//     around), then throttle, top speed, steering, reverse, running aground.
//   - Pickup from a view centred in the woods: starts on a road, in the clear.
//   - Switching boat -> pickup while driving moves to a road; pickup -> boat moves to water.
// Saves cache/boat-*.png. Env SHOTS=0 skips the pictures.
import puppeteer from "puppeteer-core";
import path from "node:path";
import { ROOT } from "./config.mjs";
const browser = await puppeteer.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: "new",
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-watchdog"],
  protocolTimeout: 900000,
});
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 850 });
const errors = [];
page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("404")) errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(e.message));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (name) => (process.env.SHOTS === "0" ? null : page.screenshot({ path: path.join(ROOT, "cache", `boat-${name}.png`) }));
const state = () => page.evaluate(() => window.viewer.drive.state);
const step = (seconds) => page.evaluate((n) => { for (let i = 0; i < n; i++) window.viewer.drive.update(1 / 60); }, Math.round(seconds * 60));
const kmh = (s) => (s.speed * 3.6).toFixed(0);
async function hold(key, seconds) { await page.keyboard.down(key); await step(seconds); await page.keyboard.up(key); }
const pick = (v) => page.evaluate((v) => { const sel = document.getElementById("drive-vehicle"); sel.value = v; sel.dispatchEvent(new Event("change")); sel.onchange?.(); }, v);
const lookAt = (u, v) => page.evaluate(([u, v]) => { const { controls } = window.viewer; controls.target.set(u - 3250, controls.target.y, v - 3500); controls.update(); }, [u, v]);
let fails = 0;
const check = (ok, text) => { console.log(`${ok ? "ok  " : "FAIL"} ${text}`); if (!ok) fails++; };

await page.goto("http://localhost:8080/", { waitUntil: "networkidle0", timeout: 300000 });
await page.waitForFunction(() => document.getElementById("loading").style.display === "none", { timeout: 300000 });
const WL = await page.evaluate(() => window.viewer.meta?.waterLevel ?? 0.45);
const terrain = (u, v) => page.evaluate(([u, v]) => window.viewer.heightAt(u, v), [u, v]);

// ---- Boat from the middle of the island (land).
const c = await page.evaluate(() => [window.viewer.islandCentre.x + 3250, window.viewer.islandCentre.z + 3500]);
console.log("view centre (island):", c.map((x) => x.toFixed(0)).join(", "), "ground", (await terrain(...c)).toFixed(1), "m");
await lookAt(...c);
await pick("boat");
await page.click("#drive-btn");
await wait(1500);
let s = await state();
const msg0 = await page.$eval("#drive-msg", (e) => e.textContent);
console.log("message:", msg0);
const under = await terrain(s.u, s.v);
check(s.vehicle.startsWith("Boat"), `vehicle: ${s.vehicle}`);
check(under < WL - 0.3, `launched over water: terrain ${under.toFixed(2)} m under a ${WL} m surface, ${Math.hypot(s.u - c[0], s.v - c[1]).toFixed(0)} m from the view centre`);
check(Math.abs(s.y - WL) < 0.1, `floating at the river level: y ${s.y.toFixed(2)}`);
check(!(await page.evaluate((s) => window.viewer.drive.blockedAt(s.u, s.v, s.heading), s)), "hull clear at the start");
await step(0.5);
await shot("start");
await hold("w", 3);
s = await state();
console.log(`W 3 s: ${kmh(s)} km/h, trip ${s.odo.toFixed(0)} m, message "${s.message}"`);
await hold("w", 10);
s = await state();
check(s.speed * 3.6 > 65 || s.message, `W 13 s: ${kmh(s)} km/h (top 85) or stopped by "${s.message}"`);
await shot("running");
const h0 = s.heading;
await page.keyboard.down("w"); await hold("d", 2); await page.keyboard.up("w");
s = await state();
const turned = (((s.heading - h0) * 180) / Math.PI);
check(turned > 10 || s.message, `W + D 2 s: turned ${turned.toFixed(0)} deg right, drift ${s.side.toFixed(2)} m/s`);
await shot("turn");
await hold("s", 6);
s = await state();
check(s.speed < 0.5, `S 6 s: ${kmh(s)} km/h (stops, then reverses slowly)`);
// Aim at the nearest shore and run at it.
const shore = await page.evaluate(([wl]) => {
  const { drive, heightAt } = window.viewer, st = drive.state;
  let best = null;
  for (let a = 0; a < Math.PI * 2; a += 0.05) for (let r = 5; r < 800; r += 3) {
    if (heightAt(st.u + Math.cos(a) * r, st.v + Math.sin(a) * r) > wl) { if (!best || r < best.r) best = { a, r }; break; }
  }
  return best;
}, [WL]);
if (shore) {
  await page.evaluate((h) => { const d = window.viewer.drive, st = d.state; d.teleport(st.u, st.v, h); }, shore.a);
  await hold("w", Math.min(25, 4 + shore.r / 6));
  s = await state();
  const g = await terrain(s.u, s.v);
  check(g < WL - 0.2, `ran at the shore ${shore.r} m away: stopped with ${(WL - g).toFixed(2)} m of water under it, message "${s.message}"`);
}

// ---- Switching to the pickup while on the water moves it to a road.
await pick("pickup");
await step(0.2);
s = await state();
check(/road|Gravel/i.test(s.surface), `boat -> pickup: now on "${s.surface}" ${(await page.$eval("#drive-msg", (e) => e.textContent))}`);
await pick("boat");
await step(0.2);
s = await state();
check((await terrain(s.u, s.v)) < WL - 0.3, `pickup -> boat: back in the water`);
await page.keyboard.press("Escape");
await wait(800);

// ---- Pickup from a view centred in the woods: the densest tree cell on the island, away from roads.
const woods = await page.evaluate(() => {
  const { trees } = window.viewer, c = window.viewer.islandCentre, n = new Map();
  for (let t = 0; t < trees.u.length; t++) {
    const u = trees.u[t], v = trees.v[t];
    if (Math.hypot(u - 3250 - c.x, v - 3500 - c.z) > 1500) continue;
    const k = Math.floor(u / 40) + "," + Math.floor(v / 40);
    n.set(k, (n.get(k) ?? 0) + 1);
  }
  const rs = window.viewer.roadSys;
  const best = [...n.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k.split(",").map((x) => (+x + 0.5) * 40)).find(([u, v]) => !rs.onRoad(u, v));
  return best;
});
console.log("woods view centre:", woods.map((x) => x.toFixed(0)).join(", "));
await lookAt(...woods);
await pick("pickup");
await page.click("#drive-btn");
await wait(1500);
s = await state();
console.log("message:", await page.$eval("#drive-msg", (e) => e.textContent));
await step(0.1);
s = await state();
check(/Paved road|Gravel road/.test(s.surface), `pickup started on "${s.surface}", ${Math.hypot(s.u - woods[0], s.v - woods[1]).toFixed(0)} m from the view centre`);
check(!(await page.evaluate((s) => window.viewer.drive.blockedAt(s.u, s.v, s.heading), s)), "pickup clear at the start");
await step(0.5);
await shot("truck-start");
await hold("w", 3);
s = await state();
check(s.speed * 3.6 > 20, `pickup W 3 s: ${kmh(s)} km/h on "${s.surface}"`);
await page.keyboard.press("Escape");
await wait(800);
console.log(fails ? `${fails} FAILED` : "all ok");
console.log("errors:", errors.length ? errors : "none");
await browser.close();
