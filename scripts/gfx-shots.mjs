// Fixed camera views for comparing graphics changes. Usage: node scripts/gfx-shots.mjs <label> [view ...]
// Saves cache/gfx-<label>-<view>.png. Views: overview, island, lot, road (eye level on Ketchum Road),
// shore (low over the river edge), drive (pickup chase camera), houses (low over island houses),
// field (standing in the hay field on lot 00198796).
// Server must be running on :8080. SwiftShader renders slowly, so each view waits a while.
import puppeteer from "puppeteer-core";
import path from "node:path";
import { ROOT } from "./config.mjs";
const label = process.argv[2] ?? "now";
const all = ["overview", "island", "lot", "houses", "road", "shore", "drive", "field"];
const views = process.argv.length > 3 ? process.argv.slice(3) : all;
const browser = await puppeteer.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: "new",
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-watchdog"],
  protocolTimeout: 600000,
});
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 850 });
const errors = [];
page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("404")) errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(e.message));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await page.goto("http://localhost:8080/" + (process.env.QUALITY ? `?quality=${process.env.QUALITY}` : ""), { waitUntil: "networkidle0", timeout: 300000 });
await page.waitForFunction(() => document.getElementById("loading").style.display === "none", { timeout: 300000 });
await page.evaluate(() => localStorage.removeItem("darlings-plan-v1"));

// Camera placements in data coordinates (u east, v south, metres) with an eye height above ground.
const place = (spec) => page.evaluate((s) => {
  const { camera, controls } = window.viewer;
  const W = 6500, H = 7000;
  const g = (u, v) => window.viewer.heightAt(u, v);
  controls.target.set(s.tu - W / 2, g(s.tu, s.tv) + (s.tlift ?? 0), s.tv - H / 2);
  camera.position.set(s.cu - W / 2, g(s.cu, s.cv) + s.ch, s.cv - H / 2);
  controls.update();
}, spec);

for (const v of views) {
  if (v === "overview" || v === "island") await page.click(`[data-view="${v}"]`);
  else if (v === "lot") {
    await page.click("#pid-search", { clickCount: 3 });
    await page.type("#pid-search", "00198796");
    await page.click("#pid-go");
  } else if (v === "field") {
    // Standing in the hay field on lot 00198796, looking north-east toward the house.
    const at = await page.evaluate(() => {
      const a = window.viewer.grass?.allowAt ?? (() => 1);
      for (let r = 0; r < 300; r += 4) for (let k = 0; k < 16; k++) {
        const u = 2700 + r * Math.cos(k * 0.39), v = 3800 + r * Math.sin(k * 0.39);
        if (a(u, v) >= 1 && a(u + 30, v - 30) >= 1) return [u, v];
      }
      return [2700, 3800];
    });
    await place({ cu: at[0], cv: at[1], ch: 1.7, tu: at[0] + 80, tv: at[1] - 100, tlift: 2 });
  } else if (v === "houses") {
    await place({ tu: 3240, tv: 470, cu: 3330, cv: 600, ch: 45 });
  } else if (v === "road") {
    // Eye level on Ketchum Road looking along it.
    const r = await page.evaluate(() => {
      const inside = ([u, v]) => u > 300 && u < 6200 && v > 300 && v < 6700;
      const road = window.viewer.roads.filter((x) => x.name === "Ketchum Road" && x.pts.some(inside))[0];
      const pts = road.pts.filter(inside);
      return [pts[Math.floor(pts.length / 2)], pts[Math.floor(pts.length / 2) + 2]];
    });
    await place({ cu: r[0][0], cv: r[0][1], ch: 1.8, tu: r[1][0], tv: r[1][1], tlift: 1.5 });
  } else if (v === "shore") {
    await page.click('[data-view="island"]');
    await wait(500);
    await page.evaluate(() => {
      // Low view from just off the island's east shore looking along it.
      const { camera, controls, islandCentre } = window.viewer;
      const d = window.viewer.drive;
      let u = islandCentre.x + 3250, v = islandCentre.z + 3500;
      for (let r = 0; r < 3000; r += 2) if (d.ground(u + r, v) < 0.3) { u += r; break; }
      controls.target.set(u - 3250 - 60, 2, v - 3500 - 200);
      camera.position.set(u - 3250 + 120, 18, v - 3500 + 150);
      controls.update();
    });
  } else if (v === "drive") {
    await page.click('[data-view="island"]');
    await wait(500);
    const r = await page.evaluate(() => {
      const inside = ([u, v]) => u > 300 && u < 6200 && v > 300 && v < 6700;
      const road = window.viewer.roads.filter((x) => x.paved && x.speed && x.pts.filter(inside).length > 4).sort((a, b) => b.pts.length - a.pts.length)[0];
      const pts = road.pts.filter(inside);
      return [pts[2], pts[3]];
    });
    await page.click("#drive-btn");
    await wait(1000);
    await page.evaluate((r) => {
      const d = window.viewer.drive;
      d.teleport(r[0][0], r[0][1], Math.atan2(r[1][1] - r[0][1], r[1][0] - r[0][0]));
      for (let i = 0; i < 90; i++) d.update(1 / 60);
    }, r);
  }
  await wait(v === "overview" ? 15000 : 22000);
  await page.screenshot({ path: path.join(ROOT, "cache", `gfx-${label}-${v}.png`) });
  console.log(`saved gfx-${label}-${v}.png`);
  if (v === "drive") { await page.keyboard.press("Escape"); await wait(1000); }
}
console.log("errors:", errors.length ? errors : "none");
await browser.close();
