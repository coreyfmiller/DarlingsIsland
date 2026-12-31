// End-to-end check of the property planner in headless Chrome (server must be running on :8080).
// Selects a PID, enters edit mode, paints with the brush, erases part of it, draws a polygon area,
// places and rotates a barn, draws a goat forest across property lines, checks undo, WASD movement,
// and that the plan survives a reload. Prints panel figures and saves screenshots to cache/.
import puppeteer from "puppeteer-core";
import path from "node:path";
import { ROOT } from "./config.mjs";

const PID = process.argv[2] ?? "00198796";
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
const text = (sel) => page.$eval(sel, (e) => e.innerText.replace(/\n/g, " | "));
const shot = (name) => page.screenshot({ path: path.join(ROOT, "cache", `plan-${name}.png`) });
const lotStats = () => text("#pl-lot-stats");

async function open() {
  await page.goto("http://localhost:8080/", { waitUntil: "networkidle0", timeout: 180000 });
  await page.waitForFunction(() => document.getElementById("loading").style.display === "none", { timeout: 180000 });
}
async function drag(points) {
  await page.mouse.move(...points[0]);
  await wait(300);
  await page.mouse.down();
  for (const p of points.slice(1)) { await page.mouse.move(...p, { steps: 6 }); await wait(120); }
  await wait(300);
  await page.mouse.up();
  await wait(1500);
}

await open();
await page.evaluate(() => localStorage.removeItem("darlings-plan-v1"));
await open();

await page.type("#pid-search", PID);
await page.click("#pid-go");
await wait(8000);
await page.click("#edit-lot");
await wait(500);
console.log("edit mode, active tool:", await page.$eval("[data-tool].active", (e) => e.dataset.tool));

// Brush: paint farmland through the treed slope.
const camBefore = await page.evaluate(() => window.viewer.camera.position.toArray());
await page.$eval("#pl-radius", (e) => { e.value = 15; e.oninput(); });
await drag([[560, 560], [620, 600], [700, 620], [780, 640], [860, 600]]);
const camAfter = await page.evaluate(() => window.viewer.camera.position.toArray());
console.log("map stayed still while brushing:", camBefore.every((v, i) => Math.abs(v - camAfter[i]) < 0.01));
console.log("after brush:", await lotStats());
await shot("brush");

// Eraser over part of the stroke.
await page.click("#pl-erase");
await drag([[760, 630], [860, 600]]);
console.log("after erase:", await lotStats());
await page.click("#pl-erase");

// Polygon farmland.
await page.click('[data-tool="area"]');
const field = [[640, 430], [820, 410], [860, 520], [660, 540]];
for (const [x, y] of field) { await page.mouse.click(x, y); await wait(300); }
await page.mouse.click(...field[0]);
await wait(1500);

// Barn at 30 degrees.
await page.click('[data-tool="structure"]');
await page.select("#pl-structure", "barn");
for (let i = 0; i < 6; i++) await page.keyboard.press("e");
await page.mouse.move(600, 330);
await wait(800);
await page.mouse.click(600, 330);
await wait(1500);

// Goat forest across the lot line, keeping trees.
await page.click('[data-tool="area"]');
await page.select("#pl-area", "goatForest");
console.log("goat forest removes trees by default:", await page.$eval("#pl-clear", (e) => e.checked));
for (const [x, y] of [[880, 560], [1000, 520], [1060, 640], [900, 680]]) { await page.mouse.click(x, y); await wait(300); }
await page.keyboard.press("Enter");
await wait(1500);
console.log("lot:", await lotStats());
console.log("plan:", await text("#pl-plan-stats"));
await shot("edit");

// Select the barn.
await page.click('[data-tool="select"]');
await page.mouse.click(600, 330);
await wait(800);
console.log("selected:", await text("#pl-sel-text"));

// Undo removes the most recent change (the goat forest).
const before = await text("#pl-plan-stats");
await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control");
await wait(1500);
console.log("undo changed plan:", before !== (await text("#pl-plan-stats")));

// WASD: hold W (several seconds, because headless Chrome renders about 1 frame a second).
const t0 = await page.evaluate(() => window.viewer.controls.target.toArray());
await page.evaluate(() => document.activeElement?.blur()); // a focused dropdown keeps the keys
await page.keyboard.down("w"); await wait(4000); await page.keyboard.up("w");
const t1 = await page.evaluate(() => window.viewer.controls.target.toArray());
console.log(`W moved the view ${Math.hypot(t1[0] - t0[0], t1[2] - t0[2]).toFixed(1)} m`);
await page.keyboard.down("s"); await wait(600); await page.keyboard.up("s");

// Reload and confirm the plan was saved.
const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("darlings-plan-v1") ?? "{}").items?.length ?? 0);
await open();
const restored = await page.evaluate(() => JSON.parse(localStorage.getItem("darlings-plan-v1") ?? "{}").items?.length ?? 0);
console.log(`items saved: ${saved}, after reload: ${restored}`);
await page.type("#pid-search", PID);
await page.click("#pid-go");
await wait(8000);
await shot("reloaded");

console.log(errors.length ? `ERRORS:\n${errors.join("\n")}` : "no page errors");
await browser.close();
