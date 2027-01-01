// Screenshots of the bridge, causeway, marsh and far roads. node scripts/bridge-shots.mjs <label> [view...]
import puppeteer from "puppeteer-core";
import path from "node:path";
import { ROOT } from "./config.mjs";
const label = process.argv[2] ?? "now";
const views = process.argv.length > 3 ? process.argv.slice(3) : ["bridge", "causeway", "marsh", "far"];
const browser = await puppeteer.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: "new",
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-watchdog"],
  protocolTimeout: 900000,
});
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 850 });
const errors = [];
page.on("console", (m) => { if ((m.type() === "error" || m.type() === "warning") && !m.text().includes("404")) errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(e.message));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await page.goto("http://localhost:8080/" + (process.env.MARSH === "0" ? "" : ""), { waitUntil: "networkidle0", timeout: 300000 });
await page.waitForFunction(() => document.getElementById("loading").style.display === "none", { timeout: 300000 });
if (process.env.MARSH === "0") await page.evaluate(() => { const c = document.getElementById("show-marsh"); c.checked = false; c.dispatchEvent(new Event("change")); });
if (process.env.BEACH === "0") await page.evaluate(() => { const c = document.getElementById("show-beach"); c.checked = false; c.dispatchEvent(new Event("change")); });
if (process.env.NOROADS) await page.evaluate(() => { window.viewer.roadSys.group.visible = false; });
console.log("deck", await page.evaluate(() => [window.viewer.roadSys.surfaceAt(2108, 5588), window.viewer.heightAt(2108, 5588)]));
const place = (s) => page.evaluate((s) => {
  const { camera, controls } = window.viewer, W = 6500, H = 7000, g = (u, v) => Math.max(window.viewer.heightAt(u, v), 0.45);
  controls.target.set(s.tu - W / 2, g(s.tu, s.tv) + (s.tlift ?? 0), s.tv - H / 2);
  camera.position.set(s.cu - W / 2, g(s.cu, s.cv) + s.ch, s.cv - H / 2);
  controls.update();
}, s);
const V = {
  bridge: { cu: 2170, cv: 5610, ch: 9, tu: 2100, tv: 5578, tlift: 4 },
  bridge2: { cu: 2040, cv: 5540, ch: 7, tu: 2100, tv: 5580, tlift: 4 },
  causeway: { cu: 2190, cv: 6350, ch: 110, tu: 2060, tv: 5950 },
  marsh: { cu: 2250, cv: 6100, ch: 70, tu: 1500, tv: 5700 },
  top: { cu: 2097, cv: 5590, ch: 75, tu: 2097, tv: 5576 },
  driveway: { cu: 1285, cv: 5680, ch: 12, tu: 1263, tv: 5658 },
  nemarsh: { cu: 5300, cv: 1400, ch: 160, tu: 5000, tv: 600 },
  semarsh: { cu: 2900, cv: 6200, ch: 120, tu: 2700, tv: 5300 },
  beach1: { cu: 3260, cv: 4840, ch: 22, tu: 3110, tv: 4700 },
  beach2: { cu: 3760, cv: 3080, ch: 25, tu: 3650, tv: 2940 },
  far: { cu: 2600, cv: 6900, ch: 600, tu: 3000, tv: 3600 },
};
for (const v of views) {
  await place(V[v]);
  await wait(v === "far" ? 30000 : 25000);
  await page.screenshot({ path: path.join(ROOT, "cache", `b-${label}-${v}.png`) });
  console.log("saved", v);
}
console.log("errors:", errors.length ? errors : "none");
await browser.close();

