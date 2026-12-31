// Checks the measure tool in headless Chrome (server must be running on :8080). Clicks points a
// known map distance apart and compares the reading, tests finish / remove-last / clear, and checks
// that measuring in edit mode doesn't paint with the brush. Saves cache/measure.png.
import puppeteer from "puppeteer-core";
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
const info = () => page.$eval("#measure-info", (e) => (e.hidden ? "(hidden)" : e.innerText.replace(/\n/g, " | ")));
await page.goto("http://localhost:8080/", { waitUntil: "networkidle0", timeout: 180000 });
await page.waitForFunction(() => document.getElementById("loading").style.display === "none", { timeout: 180000 });
await page.evaluate(() => localStorage.removeItem("darlings-plan-v1"));
await page.type("#pid-search", "00198796");
await page.click("#pid-go");
await wait(8000);
await page.click("#edit-lot");
await wait(500);

// Screen positions of map points offset from the view target, so the expected distance is known.
const screenAt = (dx, dz) => page.evaluate((dx, dz) => {
  const { camera, controls, THREE } = window.viewer;
  const p = new THREE.Vector3(controls.target.x + dx, controls.target.y, controls.target.z + dz).project(camera);
  return [Math.round((p.x + 1) / 2 * innerWidth), Math.round((1 - p.y) / 2 * innerHeight)];
}, dx, dz);
async function click(xy) { await page.mouse.move(...xy); await wait(300); await page.mouse.click(...xy); await wait(800); }

await page.keyboard.press("m");
console.log("M turns it on:", await page.$eval("#measure-btn", (e) => e.classList.contains("active")));
const treesBefore = await page.$eval("#pl-lot-stats", (e) => e.innerText.match(/Trees removed:\s*(\d+)/)?.[1]);
await click(await screenAt(-60, 0));
await click(await screenAt(60, 0));
const pts = await page.evaluate(() => window.viewer.measure.points);
const flat = Math.hypot(pts[1][0] - pts[0][0], pts[1][2] - pts[0][2]);
console.log(`two points ~120 m apart, picked flat distance ${flat.toFixed(1)} m`);
console.log("panel:", await info());
await click(await screenAt(60, 80));
console.log("3 points:", await info());
await page.mouse.move(...(await screenAt(0, 80)));
await wait(1500);
console.log("live tip:", await page.$eval("#measure-tip", (e) => (e.hidden ? "(hidden)" : e.innerText.replace(/\n/g, " | "))));
await page.screenshot({ path: path.join(ROOT, "cache", "measure.png") });
await page.keyboard.press("Backspace");
await wait(500);
console.log("after Backspace, points:", (await page.evaluate(() => window.viewer.measure.points)).length);
await page.keyboard.press("Enter");
await wait(500);
console.log("after Enter:", await info());
const treesAfter = await page.$eval("#pl-lot-stats", (e) => e.innerText.match(/Trees removed:\s*(\d+)/)?.[1]);
console.log("brush did not paint while measuring:", treesBefore === treesAfter, `(${treesBefore} -> ${treesAfter})`);
console.log("planner still in edit mode:", await page.$eval("#planner", (e) => !e.hidden));
await page.keyboard.press("Escape");
await wait(300);
console.log("Esc clears, points:", (await page.evaluate(() => window.viewer.measure.points)).length);
await page.keyboard.press("Escape");
await wait(300);
console.log("second Esc turns it off:", !(await page.$eval("#measure-btn", (e) => e.classList.contains("active"))));
// Right-drag rotates and must keep the line; a plain right-click cancels.
await page.keyboard.press("m");
await click(await screenAt(-60, 0));
await click(await screenAt(60, 0));
const c = await screenAt(0, 40);
await page.mouse.move(...c); await page.mouse.down({ button: "right" });
await page.mouse.move(c[0] + 80, c[1], { steps: 6 }); await wait(500); await page.mouse.up({ button: "right" });
await wait(800);
console.log("right-drag keeps line, points:", (await page.evaluate(() => window.viewer.measure.points)).length,
  "still on:", await page.$eval("#measure-btn", (e) => e.classList.contains("active")));
await page.mouse.click(...c, { button: "right" });
await wait(800);
console.log("right-click cancels, points:", (await page.evaluate(() => window.viewer.measure.points)).length,
  "off:", !(await page.$eval("#measure-btn", (e) => e.classList.contains("active"))), "panel:", await info());
console.log("errors:", errors.length ? errors : "none");
await browser.close();

